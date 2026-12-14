import {
  bootEditorView,
  type CallToolResult,
  type EditorViewRuntime,
  type OpenSessionMeta,
} from "@ipab/open-sdk/editor/view";
import { z } from "zod";
import type { Draft } from "./model.js";

function assertToolOk(
  result: CallToolResult,
  fallback: string,
): CallToolResult {
  if (!result.isError) return result;
  const text = result.content
    .flatMap((block) =>
      block.type === "text" && block.text.trim() ? [block.text.trim()] : [],
    )
    .join(" ");
  throw new Error(text || fallback);
}

const checksSchema = z.object({
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  lengths: z.object({ title: z.number(), body: z.number() }),
});

const snapshotSchema = z.object({
  draft: z.custom<Draft>(
    (value) =>
      value !== null &&
      typeof value === "object" &&
      "title" in value &&
      "body" in value,
  ),
  hash: z.string(),
});

export function mountWeeklyEditor(
  container: HTMLElement,
  runtime: EditorViewRuntime<Draft>,
  win: Pick<Window, "confirm"> = window,
): () => void {
  const element = <T extends HTMLElement>(id: string): T => {
    const found = container.querySelector<T>(`#${id}`);
    if (!found) throw new Error(`Missing editor element: ${id}`);
    return found;
  };
  const title = element<HTMLInputElement>("title");
  const body = element<HTMLTextAreaElement>("body");
  const authors = element<HTMLTextAreaElement>("authors");
  const mode = element<HTMLSelectElement>("author-mode");
  const link = element<HTMLInputElement>("link");
  const status = element("status");
  const bundleCid = element("bundle-cid");
  const sessionMeta = element("session-meta");
  const form = element<HTMLFormElement>("draft");

  let sharedDraft: Draft = runtime.current.model;
  let sharedHash: string | undefined;
  let dirty = false;
  let epoch = 0;
  let busy = false;
  let stopped = false;
  const cleanups: Array<() => void> = [];
  const listen = (
    target: EventTarget,
    type: string,
    handler: EventListener,
  ) => {
    target.addEventListener(type, handler);
    cleanups.push(() => {
      target.removeEventListener(type, handler);
    });
  };

  const message = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle("error", error);
  };

  const disableAll = () => {
    for (const control of container.querySelectorAll<
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | HTMLButtonElement
    >("button,input,textarea,select")) {
      control.disabled = true;
    }
  };

  const updateMeta = (meta: OpenSessionMeta) => {
    bundleCid.textContent = meta.confirmedCid;
    sessionMeta.textContent = `Revision ${meta.revision}${meta.dirty ? " · Unsaved changes" : " · Saved"} · Not a publish button.`;
  };

  const showChecks = (raw: unknown) => {
    const result = checksSchema.parse(raw);
    element("checks").textContent = [
      `Title: ${result.lengths.title} / 2,000 characters\nBody: ${result.lengths.body} / 200,000 characters`,
      ...(result.errors.length
        ? result.errors
        : ["Required fields are complete."]),
      ...result.warnings,
    ].join("\n\n");
  };

  const preview = () => {
    element("preview").textContent = `${title.value}\n\n${body.value}`;
  };

  const show = (draft: Draft) => {
    sharedDraft = draft;
    title.value = draft.title;
    body.value = draft.body;
    link.value = draft.externalLink ?? "";
    mode.value =
      draft.authors === undefined
        ? "unspecified"
        : draft.authors.length
          ? "named"
          : "clear";
    authors.value = draft.authors?.join("\n") ?? "";
    authors.disabled = mode.value !== "named";
    const files = element("attachments");
    files.replaceChildren();
    for (const file of draft.attachments ?? []) {
      const item = container.ownerDocument.createElement("li");
      item.textContent = `${file.path} (${file.mediaType})${file.alt ? `: ${file.alt}` : ""}`;
      files.append(item);
    }
    if (!files.childElementCount) files.textContent = "No attachments.";
    dirty = false;
    preview();
  };

  const syncSnapshot = async (discard = false) => {
    const before = epoch;
    const response = assertToolOk(
      await runtime.query("read_draft", {}),
      "Could not read the shared draft.",
    );
    const snapshot = snapshotSchema.parse(response.structuredContent);
    sharedHash = snapshot.hash;
    if (before !== epoch) return;
    if (dirty && !discard) {
      if (JSON.stringify(sharedDraft) !== JSON.stringify(snapshot.draft)) {
        message(
          "An Agent changed the shared draft. Your local text is preserved; reload before applying.",
          true,
        );
      }
    } else {
      show(snapshot.draft);
    }
  };

  const execute = async (operation: () => Promise<void>) => {
    if (busy || stopped) return;
    busy = true;
    try {
      await operation();
    } catch (error) {
      message(error instanceof Error ? error.message : String(error), true);
    } finally {
      busy = false;
    }
  };

  const unsubscribe = runtime.subscribe((state) => {
    updateMeta(state.meta);
    if (state.meta.status !== "open") {
      stopped = true;
      disableAll();
      message("Session closed. Nothing was submitted to Weekly.");
      return;
    }
    const changed = JSON.stringify(state.model) !== JSON.stringify(sharedDraft);
    if (dirty) {
      if (changed) {
        message(
          "An Agent changed the shared draft. Your local text is preserved; reload before applying.",
          true,
        );
      }
      return;
    }
    if (changed) {
      show(state.model);
      void runtime
        .query("read_draft", {})
        .then((raw) => {
          const response = assertToolOk(
            raw,
            "Could not read the shared draft.",
          );
          sharedHash = snapshotSchema.parse(response.structuredContent).hash;
        })
        .catch((error: unknown) => {
          message(error instanceof Error ? error.message : String(error), true);
        });
    }
  });

  listen(form, "input", () => {
    epoch++;
    dirty = true;
    element("checks").textContent =
      "Checks need refreshing after your changes are applied.";
    authors.disabled = mode.value !== "named";
    preview();
    message("Local changes have not been applied to the shared draft.");
  });

  listen(form, "submit", (event) => {
    event.preventDefault();
    void execute(async () => {
      if (!sharedHash) throw new Error("Wait for the shared draft to load.");
      const value: Draft = {
        ...sharedDraft,
        title: title.value,
        body: body.value,
      };
      delete value.authors;
      delete value.externalLink;
      if (mode.value === "named") {
        value.authors = authors.value
          .split("\n")
          .map((author) => author.trim())
          .filter(Boolean);
        if (!value.authors.length) {
          throw new Error(
            "Enter at least one author or choose a different attribution option.",
          );
        }
      }
      if (mode.value === "clear") value.authors = [];
      if (link.value.trim()) value.externalLink = link.value.trim();
      const submittedEpoch = epoch;
      assertToolOk(
        await runtime.apply("update_draft", {
          expectedModelHash: sharedHash,
          draft: value,
        }),
        "Could not apply draft changes.",
      );
      sharedDraft = runtime.current.model;
      updateMeta(runtime.current.meta);
      await syncSnapshot(submittedEpoch === epoch);
      message(
        submittedEpoch === epoch
          ? "Changes applied. Save a snapshot to keep them."
          : "Earlier changes applied; newer local edits remain. Reload and merge before applying again.",
      );
    });
  });

  listen(element("reload"), "click", () => {
    void execute(async () => {
      if (dirty && !win.confirm("Discard your unapplied local changes?"))
        return;
      await syncSnapshot(true);
      message("Shared draft loaded.");
    });
  });

  listen(element("validate"), "click", () => {
    void execute(async () => {
      if (dirty) throw new Error("Apply local changes first.");
      showChecks(
        assertToolOk(
          await runtime.query("validate_submission", {}),
          "Could not validate the draft.",
        ).structuredContent,
      );
      message("Draft checked.");
    });
  });

  listen(element("prepare"), "click", () => {
    void execute(async () => {
      if (dirty) throw new Error("Apply local changes first.");
      const prepared = assertToolOk(
        await runtime.query("prepare_contribution", {}),
        "Could not prepare the contribution handoff.",
      ).structuredContent;
      element("handoff").textContent = JSON.stringify(prepared);
      message("Working-copy handoff prepared; nothing was uploaded.");
    });
  });

  listen(element("save"), "click", () => {
    void execute(async () => {
      if (dirty) throw new Error("Apply local changes first.");
      const result = await runtime.save();
      element("saved").textContent = JSON.stringify(result);
      updateMeta(runtime.current.meta);
      if (result.status === "saved") {
        message(
          result.uri
            ? `Saved to ${result.uri}.`
            : "Snapshot saved. Retain its CID before exiting: ipab --swarm local fs set snapshots/draft CID",
        );
      } else if (result.status === "unchanged") {
        message("No changes to save.");
      } else {
        message(
          `Save conflict on ${result.uri}: remote changed (remoteCid=${result.remoteCid ?? "null"}). Reload or resolve before retrying.`,
          true,
        );
      }
    });
  });

  listen(element("close"), "click", () => {
    void execute(async () => {
      if (
        (dirty || runtime.current.meta.dirty) &&
        !win.confirm(
          "Close without saving your latest changes? Unsaved edits will not be submitted. Retain a saved CID first with: ipab --swarm local fs set snapshots/draft CID",
        )
      ) {
        return;
      }
      await runtime.close();
      stopped = true;
      disableAll();
      message("Session closed. Nothing was submitted to Weekly.");
    });
  });

  show(runtime.current.model);
  updateMeta(runtime.current.meta);
  void execute(async () => {
    await syncSnapshot(true);
    showChecks(
      assertToolOk(
        await runtime.query("validate_submission", {}),
        "Could not validate the draft.",
      ).structuredContent,
    );
    message("Connected. Web and MCP share this draft.");
  });

  return () => {
    stopped = true;
    for (const cleanup of cleanups) cleanup();
    unsubscribe();
  };
}

export async function startWeeklyEditor(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("app");
  if (!container) throw new Error("Missing editor root element: #app");
  return bootEditorView<Draft, HTMLElement>({
    appInfo: { name: "ipab-weekly-draft", version: "1.0.0" },
    container,
    mount: mountWeeklyEditor,
  });
}

if (typeof document !== "undefined") {
  void startWeeklyEditor(document).catch((error: unknown) => {
    const status = document.getElementById("status");
    if (status) {
      status.textContent =
        error instanceof Error ? error.message : String(error);
      status.classList.add("error");
    }
  });
}
