import {
  bootEditorView,
  type CallToolResult,
  type EditorViewRuntime,
  type OpenSessionMeta,
} from "@ipab/open-sdk/editor/view";
import { z } from "zod";
import {
  CHUNK_SIZE,
  MEDIA_LIMIT,
  bugSchema,
  contentTypes,
  decodeBase64,
  parseBug,
} from "./model.js";
import type { Bug, BugModel, Media, Section } from "./model.js";
import "./style.css";

function extractToolData(result: CallToolResult): unknown {
  if (result.isError) {
    const textBlock = result.content.find((block) => block.type === "text");
    throw new Error(textBlock ? textBlock.text : "Operation failed.");
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const textBlock = result.content.find((block) => block.type === "text");
  if (textBlock) {
    return JSON.parse(textBlock.text) as unknown;
  }
  return undefined;
}

async function encodeFileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + CHUNK_SIZE);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function mountBug(
  container: HTMLElement,
  runtime: EditorViewRuntime<BugModel>,
  win: Pick<Window, "confirm"> = window,
): () => void {
  const doc = container.ownerDocument;
  const status = container.querySelector<HTMLElement>("#status")!;
  const fields = container.querySelector<HTMLFieldSetElement>("#fields")!;
  const form = container.querySelector<HTMLFormElement>("#bug")!;
  const query = (id: string) =>
    container.querySelector<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >(`#${id}`)!;
  let original: Bug = parseBug(runtime.current.model.bug);
  let draft: Bug = structuredClone(original);
  let dirty = false;
  let busy = false;
  let stopped = false;
  let generation = 0;
  const urls = new Set<string>();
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
    status.dataset.error = String(error);
  };

  const updateMeta = (meta: OpenSessionMeta) => {
    container.querySelector("#revision")!.textContent =
      `Shared revision ${meta.revision}${meta.dirty ? " (unsaved)" : ""}`;
    container.querySelector("#bundle-cid")!.textContent = meta.confirmedCid;
  };

  const releaseMedia = () => {
    generation++;
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  };

  async function preview(media: Media, target: HTMLElement, epoch: number) {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let offset = 0;
    let total: number;
    const obsolete = () => epoch !== generation || stopped;
    do {
      if (obsolete()) return;
      const next = z
        .object({
          data: z.string(),
          size: z.number().int().positive().max(MEDIA_LIMIT),
        })
        .parse(
          extractToolData(
            await runtime.query("read_media", { path: media.path, offset }),
          ),
        );
      if (obsolete()) return;
      const bytes = new Uint8Array(decodeBase64(next.data));
      total = next.size;
      if (
        !bytes.length ||
        bytes.length > CHUNK_SIZE ||
        offset + bytes.length > total
      ) {
        throw new Error("Invalid media chunk response.");
      }
      chunks.push(bytes);
      offset += bytes.length;
    } while (offset < total);
    const url = URL.createObjectURL(
      new Blob(chunks, { type: media.contentType }),
    );
    urls.add(url);
    const element = (() => {
      if (media.contentType.startsWith("image/")) {
        const image = doc.createElement("img");
        image.alt = media.alt;
        return image;
      }
      const video = doc.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.setAttribute("aria-label", media.alt);
      return video;
    })();
    element.src = url;
    element.addEventListener("error", () => {
      target.textContent =
        "The browser cannot decode this media. Check the file format and codec.";
      URL.revokeObjectURL(url);
      urls.delete(url);
    });
    target.replaceChildren(element);
  }

  const markDirty = () => {
    dirty = true;
    message(
      "Local changes. Apply to share this session; save to create a Bundle.",
    );
  };

  function renderSection(section: Section, index: number, target: HTMLElement) {
    const text = doc.createElement("textarea");
    text.rows = 4;
    text.maxLength = 4000;
    text.required = true;
    text.value = section.text;
    text.setAttribute(
      "aria-label",
      index < draft.reproSteps.length
        ? `Reproduction step ${index + 1}`
        : index === draft.reproSteps.length
          ? "Expected result"
          : "Actual result",
    );
    text.addEventListener("input", () => {
      section.text = text.value;
    });
    target.append(text);
    for (const media of section.media) {
      const figure = doc.createElement("figure");
      const display = doc.createElement("div");
      display.className = "media";
      const load = doc.createElement("button");
      load.type = "button";
      load.className = "secondary";
      load.textContent = `Load ${media.contentType.startsWith("image/") ? "image" : "video"}: ${media.alt}`;
      load.addEventListener("click", () => {
        load.disabled = true;
        const epoch = generation;
        void preview(media, display, epoch).catch((error: unknown) => {
          if (epoch !== generation || stopped) return;
          display.replaceChildren(load);
          load.disabled = false;
          message(
            error instanceof Error
              ? error.message
              : "Media could not be loaded.",
            true,
          );
        });
      });
      display.append(load);
      const label = doc.createElement("label");
      label.textContent = "Accessible description";
      const alt = doc.createElement("input");
      alt.value = media.alt;
      alt.maxLength = 500;
      alt.required = true;
      alt.addEventListener("input", () => {
        media.alt = alt.value;
      });
      label.append(alt);
      const captionLabel = doc.createElement("label");
      captionLabel.textContent = "Caption";
      const caption = doc.createElement("input");
      caption.value = media.caption ?? "";
      caption.maxLength = 1000;
      caption.addEventListener("input", () => {
        media.caption = caption.value;
      });
      captionLabel.append(caption);
      const remove = doc.createElement("button");
      remove.type = "button";
      remove.className = "secondary";
      remove.textContent = "Remove attachment";
      remove.addEventListener("click", () => {
        section.media.splice(section.media.indexOf(media), 1);
        markDirty();
        render();
      });
      figure.append(display, label, captionLabel, remove);
      target.append(figure);
    }
    const label = doc.createElement("label");
    label.className = "attach";
    label.textContent = "Attach image or video";
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = contentTypes.join(",");
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) void execute(() => upload(file, index));
    });
    label.append(input);
    target.append(label);
  }

  function render() {
    releaseMedia();
    query("title").value = draft.title;
    query("product").value = draft.product?.name ?? "";
    query("product-version").value = draft.product?.version ?? "";
    query("priority").value = draft.priority ?? "";
    query("severity").value = draft.severity ?? "";
    query("environment").value = draft.environment ?? "";
    container.querySelector("h1")!.textContent = draft.title;
    doc.title = `${draft.title} | Bug desk`;
    const steps = container.querySelector("#steps")!;
    steps.replaceChildren();
    draft.reproSteps.forEach((section, index) => {
      const item = doc.createElement("li");
      renderSection(section, index, item);
      if (draft.reproSteps.length > 1) {
        const remove = doc.createElement("button");
        remove.type = "button";
        remove.className = "secondary";
        remove.textContent = "Remove step";
        remove.addEventListener("click", () => {
          draft.reproSteps.splice(index, 1);
          markDirty();
          render();
        });
        item.append(remove);
      }
      steps.append(item);
    });
    for (const [id, section, index] of [
      ["expected", draft.expected, draft.reproSteps.length],
      ["actual", draft.actual, draft.reproSteps.length + 1],
    ] as const) {
      const target = container.querySelector<HTMLElement>(`#${id}`)!;
      target.replaceChildren();
      renderSection(section, index, target);
    }
    container.querySelector<HTMLButtonElement>("#add-step")!.disabled =
      draft.reproSteps.length >= 24;
  }

  function collect(): Bug {
    const name = query("product").value;
    const version = query("product-version").value;
    if (!name.trim() && version.trim())
      throw new Error("Enter a product name with its version.");
    return parseBug(
      JSON.parse(
        JSON.stringify({
          ...draft,
          title: query("title").value,
          product: name.trim()
            ? { name, ...(version.trim() ? { version } : {}) }
            : undefined,
          priority: query("priority").value || undefined,
          severity: query("severity").value || undefined,
          environment: query("environment").value || undefined,
        }),
      ) as unknown,
    );
  }

  function syncFromRuntime() {
    original = parseBug(runtime.current.model.bug);
    draft = structuredClone(original);
    dirty = false;
    updateMeta(runtime.current.meta);
    render();
  }

  async function applyChanges() {
    if (!dirty) return;
    if (!form.checkValidity())
      throw new Error("Complete the required fields before applying.");
    const next = collect();
    extractToolData(
      await runtime.apply("update_bug", { previous: original, bug: next }),
    );
    syncFromRuntime();
  }

  async function upload(file: File, section: number) {
    if (!contentTypes.some((type) => type === file.type))
      throw new Error("Choose PNG, JPEG, GIF, WebP, MP4 or WebM media.");
    if (!file.size || file.size > MEDIA_LIMIT)
      throw new Error("Choose a nonempty file no larger than 32 MiB.");
    await applyChanges();
    message(`Uploading ${file.name}...`);
    const data = await encodeFileBase64(file);
    extractToolData(
      await runtime.apply("attach_media", {
        previous: original,
        section,
        media: { contentType: file.type, alt: file.name.slice(0, 500) },
        data,
      }),
    );
    syncFromRuntime();
    message("Attachment added to this session. Save to persist it.");
  }

  async function execute(operation: () => Promise<void>) {
    if (busy || stopped) return;
    busy = true;
    fields.disabled = true;
    try {
      await operation();
    } catch (error) {
      message(
        error instanceof Error ? error.message : "Operation failed.",
        true,
      );
    } finally {
      busy = false;
      fields.disabled = stopped;
    }
  }

  function collectLoose(value: Bug): Bug {
    return {
      ...value,
      title: query("title").value,
      product: {
        name: query("product").value,
        version: query("product-version").value,
      },
      environment: query("environment").value,
      priority: bugSchema.shape.priority.parse(
        query("priority").value || undefined,
      ),
      severity: bugSchema.shape.severity.parse(
        query("severity").value || undefined,
      ),
    };
  }

  const unsubscribe = runtime.subscribe((state) => {
    updateMeta(state.meta);
    if (state.meta.status !== "open") {
      stopped = true;
      fields.disabled = true;
      releaseMedia();
      message("Session closed.");
      return;
    }
    const changed =
      JSON.stringify(state.model.bug) !== JSON.stringify(original);
    if (dirty) {
      if (changed) {
        message(
          "This Bug changed in another tab or by an Agent. Your local edits are preserved; reload before applying.",
          true,
        );
      }
      return;
    }
    if (changed) {
      syncFromRuntime();
    }
  });

  listen(form, "input", markDirty);
  for (const id of [
    "title",
    "product",
    "product-version",
    "priority",
    "severity",
    "environment",
  ]) {
    listen(query(id), "input", () => {
      draft = collectLoose(draft);
    });
  }

  listen(form, "submit", (event) => {
    event.preventDefault();
    void execute(async () => {
      await applyChanges();
      message("Changes applied. Save to persist a Bundle.");
    });
  });

  listen(container.querySelector("#add-step")!, "click", () => {
    if (draft.reproSteps.length >= 24) return;
    draft.reproSteps.push({ text: "", media: [] });
    markDirty();
    render();
    container
      .querySelector<HTMLTextAreaElement>("#steps li:last-child textarea")!
      .focus();
  });

  listen(container.querySelector("#reload")!, "click", () => {
    void execute(() => {
      if (
        dirty &&
        !win.confirm("Discard your local changes and reload the shared report?")
      ) {
        return Promise.resolve();
      }
      syncFromRuntime();
      message("Loaded the shared report.");
      return Promise.resolve();
    });
  });

  listen(container.querySelector("#save")!, "click", () => {
    void execute(async () => {
      await applyChanges();
      const result = await runtime.save();
      updateMeta(runtime.current.meta);
      if (result.status === "conflict") {
        message(
          `Save conflict on ${result.uri}: remote changed (remoteCid=${result.remoteCid ?? "null"}). Reload or resolve before retrying.`,
          true,
        );
        return;
      }
      query("saved").value = result.bundleCid;
      container.querySelector<HTMLElement>("#saved-label")!.hidden = false;
      message(
        result.status === "unchanged"
          ? "No changes to save."
          : result.uri
            ? `Saved to ${result.uri}.`
            : "Checkpoint saved. Retain the CID under a local Swarm path before closing to keep it independently.",
      );
    });
  });

  listen(container.querySelector("#close")!, "click", () => {
    void execute(async () => {
      if (
        (dirty || runtime.current.meta.dirty) &&
        !win.confirm(
          "Close without saving your latest changes? Retain checkpoints under a local Swarm path before closing if you need to keep them.",
        )
      ) {
        return;
      }
      await runtime.close();
      stopped = true;
      fields.disabled = true;
      releaseMedia();
      message("Session closed.");
    });
  });

  syncFromRuntime();
  fields.disabled = false;
  message(
    "Ready. Text and attachments stay together in one portable Bug Bundle.",
  );

  return () => {
    stopped = true;
    for (const cleanup of cleanups) cleanup();
    unsubscribe();
    releaseMedia();
  };
}

export async function startBugEditor(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("app");
  if (!container) throw new Error("Missing Bug editor root element: #app");
  return bootEditorView<BugModel, HTMLElement>({
    appInfo: { name: "ipab-bug-editor", version: "1.0.0" },
    container,
    mount: mountBug,
  });
}

if (typeof document !== "undefined") {
  void startBugEditor(document).catch((error: unknown) => {
    const status = document.querySelector("#status");
    if (status) {
      status.textContent =
        error instanceof Error
          ? error.message
          : "Could not connect to Bug App.";
    }
  });
}
