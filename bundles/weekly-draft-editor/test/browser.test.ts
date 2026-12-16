import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootEditorView,
  type CallToolResult,
  type EditorViewRuntime,
  type OpenSaveResult,
  type OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import type * as OpenSdkEditorView from "@ipab/open-sdk/editor/view";
import type { Draft } from "../src/model.js";
import { mountWeeklyEditor, startWeeklyEditor } from "../src/browser.js";

vi.mock("@ipab/open-sdk/editor/view", async (original) => ({
  ...(await original<typeof OpenSdkEditorView>()),
  bootEditorView: vi.fn(),
}));

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function createRuntime(initialDraft?: Draft) {
  let state: OpenSessionViewState<Draft> = {
    model: initialDraft ?? {
      kind: "weekly-contribution",
      version: 1,
      title: "Initial",
      body: "Body",
    },
    meta: {
      revision: 0,
      confirmedCid: "bafy-initial",
      dirty: false,
      readOnly: false,
      status: "open",
      target: null,
      pendingDraft: null,
    },
  };
  let hash = "hash-0";
  const listeners = new Set<(next: OpenSessionViewState<Draft>) => void>();
  const notify = () => {
    for (const listener of listeners) listener(state);
  };

  const query = vi.fn((name: string): Promise<CallToolResult> => {
    if (name === "read_draft") {
      return Promise.resolve({
        content: [],
        structuredContent: { draft: state.model, hash },
      });
    }
    if (name === "validate_submission") {
      return Promise.resolve({
        content: [],
        structuredContent: {
          errors: state.model.title.trim() ? [] : ["Add an article title."],
          warnings: ["Plain-text local preview."],
          lengths: {
            title: state.model.title.length,
            body: state.model.body.length,
          },
        },
      });
    }
    if (name === "prepare_contribution") {
      return Promise.resolve({
        content: [],
        structuredContent: {
          fields: { title: state.model.title, body: state.model.body },
          attachments: state.model.attachments ?? [],
          warnings: [],
        },
      });
    }
    return Promise.reject(new Error(`Unknown query: ${name}`));
  });

  const apply = vi.fn(
    (
      operator: string,
      input: Record<string, unknown>,
    ): Promise<CallToolResult> => {
      if (operator !== "update_draft") {
        return Promise.reject(new Error(`Unknown operator: ${operator}`));
      }
      const update = input as { expectedModelHash: string; draft: Draft };
      if (update.expectedModelHash !== hash) {
        return Promise.reject(
          new Error(
            "Draft conflict: reload the shared draft before applying changes.",
          ),
        );
      }
      hash += "x";
      state = {
        model: structuredClone(update.draft),
        meta: {
          ...state.meta,
          revision: state.meta.revision + 1,
          dirty: true,
        },
      };
      notify();
      return Promise.resolve({ content: [] });
    },
  );

  const save = vi.fn<EditorViewRuntime<Draft>["save"]>(() => {
    const result: OpenSaveResult = state.meta.dirty
      ? {
          status: "saved",
          bundleCid: "bafy-saved",
          revision: state.meta.revision,
          uri: null,
        }
      : {
          status: "unchanged",
          bundleCid: state.meta.confirmedCid,
          revision: state.meta.revision,
          uri: null,
        };
    if (result.status === "saved") {
      state = {
        ...state,
        meta: { ...state.meta, confirmedCid: result.bundleCid, dirty: false },
      };
      notify();
    }
    return Promise.resolve(result);
  });

  const close = vi.fn<EditorViewRuntime<Draft>["close"]>(() => {
    state = { ...state, meta: { ...state.meta, status: "closed" } };
    notify();
    return Promise.resolve();
  });

  const runtime: EditorViewRuntime<Draft> = {
    get current() {
      return state;
    },
    hostContext: {},
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeHostContext: () => () => {},
    scheduleModelContext: () => Promise.resolve(),
    createEmbeddedSessionHostBridge: () => {
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query,
    apply,
    save,
    close,
  };

  return {
    runtime,
    query,
    apply,
    save,
    close,
    remoteUpdate(nextDraft: Draft) {
      hash += "-agent";
      state = {
        model: nextDraft,
        meta: {
          ...state.meta,
          revision: state.meta.revision + 1,
          dirty: true,
        },
      };
      notify();
    },
    remoteClose() {
      state = { ...state, meta: { ...state.meta, status: "closed" } };
      notify();
    },
  };
}

async function flush() {
  for (let count = 0; count < 20; count++) await Promise.resolve();
}

function setup(initialDraft?: Draft) {
  const dom = new JSDOM(html);
  const confirm = vi.spyOn(dom.window, "confirm").mockReturnValue(true);
  const mock = createRuntime(initialDraft);
  const container = dom.window.document.getElementById("app")!;
  const unmount = mountWeeklyEditor(container, mock.runtime, dom.window);
  const byId = <T extends HTMLElement>(id: string) =>
    dom.window.document.getElementById(id) as T;
  return {
    dom,
    confirm,
    unmount,
    byId,
    ...mock,
    async dispatch(id: string, type = "click") {
      byId(id).dispatchEvent(
        new dom.window.Event(type, { bubbles: true, cancelable: true }),
      );
      await flush();
    },
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("Weekly browser editor", { tags: ["mock"] }, () => {
  it("renders initial draft and preserved read-only attachments, then applies edits", async () => {
    const ui = setup({
      kind: "weekly-contribution",
      version: 1,
      title: "With files",
      body: "Body",
      authors: ["Author"],
      attachments: [
        {
          id: "image",
          path: "assets/image.png",
          mediaType: "image/png",
          alt: "Screenshot",
        },
      ],
    });
    try {
      await flush();
      expect(ui.byId<HTMLInputElement>("title").value).toBe("With files");
      expect(ui.byId<HTMLSelectElement>("author-mode").value).toBe("named");
      expect(ui.byId("attachments").childElementCount).toBe(1);
      expect(ui.byId("bundle-cid").textContent).toBe("bafy-initial");
      await ui.dispatch("draft", "input");
      await ui.dispatch("draft", "submit");
      expect(ui.apply).toHaveBeenCalledWith(
        "update_draft",
        expect.objectContaining({
          draft: expect.objectContaining({
            attachments: [
              expect.objectContaining({ path: "assets/image.png" }),
            ],
          }) as unknown,
        }),
      );
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("shares edits via runtime.subscribe, preserves dirty forms on Agent changes, saves, handles conflicts, and closes", async () => {
    const ui = setup();
    try {
      await flush();
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Initial");

      // Remote update while clean syncs automatically
      ui.remoteUpdate({
        kind: "weekly-contribution",
        version: 1,
        title: "Remote clean",
        body: "Body",
      });
      await flush();
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Remote clean");

      // Local dirty edit blocks save/validate/prepare and is preserved on Agent change
      ui.byId<HTMLInputElement>("title").value = "Local";
      await ui.dispatch("draft", "input");
      await ui.dispatch("save");
      expect(ui.byId("status").textContent).toContain("Apply local");

      ui.remoteUpdate({
        kind: "weekly-contribution",
        version: 1,
        title: "Agent",
        body: "Body",
      });
      await flush();
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Local");
      expect(ui.byId("status").textContent).toContain("preserved");

      // Stale submit reports conflict
      await ui.dispatch("draft", "submit");
      expect(ui.byId("status").textContent).toContain("conflict");

      // Reload confirmation
      ui.confirm.mockReturnValueOnce(false);
      await ui.dispatch("reload");
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Local");
      ui.confirm.mockReturnValueOnce(true);
      await ui.dispatch("reload");
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Agent");

      // Named authors + external link + submit + validate + prepare
      ui.byId<HTMLSelectElement>("author-mode").value = "named";
      ui.byId<HTMLTextAreaElement>("authors").value = "Author One\nAuthor Two";
      ui.byId<HTMLInputElement>("link").value = "https://example.com";
      await ui.dispatch("draft", "input");
      await ui.dispatch("draft", "submit");
      expect(ui.apply).toHaveBeenLastCalledWith(
        "update_draft",
        expect.objectContaining({
          draft: expect.objectContaining({
            authors: ["Author One", "Author Two"],
            externalLink: "https://example.com",
          }) as unknown,
        }),
      );
      await ui.dispatch("validate");
      expect(ui.byId("status").textContent).toBe("Draft checked.");
      await ui.dispatch("prepare");
      expect(ui.byId("handoff").textContent).toContain("Agent");

      // Save statuses: conflict, saved with target uri, local checkpoint, unchanged
      ui.save.mockResolvedValueOnce({
        status: "conflict",
        uri: "ipab://local/draft",
        baseCid: "bafy-a",
        localCid: "bafy-b",
        remoteCid: "bafy-c",
        revision: 3,
      });
      await ui.dispatch("save");
      expect(ui.byId("status").textContent).toContain("Save conflict");
      expect(ui.byId("status").classList.contains("error")).toBe(true);

      ui.save.mockResolvedValueOnce({
        status: "saved",
        bundleCid: "bafy-target",
        revision: 3,
        uri: "ipab://local/draft",
      });
      await ui.dispatch("save");
      expect(ui.byId("status").textContent).toContain(
        "Saved to ipab://local/draft",
      );

      await ui.dispatch("save");
      expect(ui.byId("status").textContent).toContain(
        "ipab --swarm local fs set snapshots/draft CID",
      );
      expect(ui.byId("saved").textContent).toContain("bafy-saved");

      await ui.dispatch("save");
      expect(ui.byId("status").textContent).toBe("No changes to save.");

      // Close session
      await ui.dispatch("close");
      expect(ui.close).toHaveBeenCalledOnce();
      expect(ui.byId<HTMLButtonElement>("close").disabled).toBe(true);
      await ui.dispatch("save");
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("requires explicit authors or explicit clearing, confirms unsaved close, and handles remote close", async () => {
    const ui = setup();
    try {
      await flush();
      ui.byId<HTMLSelectElement>("author-mode").value = "named";
      await ui.dispatch("draft", "input");
      await ui.dispatch("draft", "submit");
      expect(ui.byId("status").textContent).toContain("at least one author");

      ui.byId<HTMLSelectElement>("author-mode").value = "clear";
      await ui.dispatch("draft", "submit");
      expect(ui.apply).toHaveBeenLastCalledWith(
        "update_draft",
        expect.objectContaining({
          draft: expect.objectContaining({ authors: [] }) as unknown,
        }),
      );

      // Confirm close when session has unsaved changes (meta.dirty === true)
      ui.confirm.mockReturnValueOnce(false);
      await ui.dispatch("close");
      expect(ui.close).not.toHaveBeenCalled();

      // Remote session close disables UI
      ui.remoteClose();
      expect(ui.byId<HTMLButtonElement>("save").disabled).toBe(true);
      expect(ui.byId("status").textContent).toContain("Session closed");
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("retains edits typed during an in-flight apply", async () => {
    const ui = setup();
    try {
      await flush();
      await ui.dispatch("draft", "input");
      let resolveApply!: (value: CallToolResult) => void;
      ui.apply.mockImplementationOnce(
        () =>
          new Promise<CallToolResult>((done) => {
            resolveApply = done;
          }),
      );
      await ui.dispatch("draft", "submit");
      ui.byId<HTMLInputElement>("title").value = "Newer";
      await ui.dispatch("draft", "input");
      resolveApply({ content: [] });
      await flush();
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Newer");
      expect(ui.byId("status").textContent).toContain("newer local edits");
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("boots via bootEditorView and reports missing container", async () => {
    const dom = new JSDOM(html);
    try {
      const dispose = vi.fn();
      vi.mocked(bootEditorView).mockResolvedValueOnce({ dispose });
      const handle = await startWeeklyEditor(dom.window.document);
      expect(bootEditorView).toHaveBeenCalledWith(
        expect.objectContaining({
          appInfo: { name: "ipab-weekly-draft", version: "1.0.0" },
          mount: mountWeeklyEditor,
        }),
      );
      handle.dispose();
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      dom.window.close();
    }

    const emptyDom = new JSDOM("<!doctype html><body></body>");
    try {
      await expect(startWeeklyEditor(emptyDom.window.document)).rejects.toThrow(
        "Missing editor root element",
      );
      expect(() =>
        mountWeeklyEditor(
          emptyDom.window.document.body,
          createRuntime().runtime,
          emptyDom.window,
        ),
      ).toThrow("Missing editor element");
    } finally {
      emptyDom.window.close();
    }
  });

  it("handles validation errors, dirty tool guards, null remoteCid conflicts, and remote refresh failures", async () => {
    const ui = setup({
      kind: "weekly-contribution",
      version: 1,
      title: "",
      body: "",
      attachments: [
        { id: "clip", path: "assets/clip.mp4", mediaType: "video/mp4" },
      ],
    });
    try {
      await flush();
      expect(ui.byId("checks").textContent).toContain("Add an article title.");
      expect(ui.byId("attachments").textContent).toBe(
        "assets/clip.mp4 (video/mp4)",
      );

      await ui.dispatch("draft", "input");
      await ui.dispatch("validate");
      expect(ui.byId("status").textContent).toContain("Apply local");
      await ui.dispatch("prepare");
      expect(ui.byId("status").textContent).toContain("Apply local");
      await ui.dispatch("reload");

      ui.save.mockResolvedValueOnce({
        status: "conflict",
        uri: "ipab://local/draft",
        baseCid: "bafy-a",
        localCid: "bafy-b",
        remoteCid: null,
        revision: 1,
      });
      await ui.dispatch("save");
      expect(ui.byId("status").textContent).toContain("remoteCid=null");

      ui.query.mockRejectedValueOnce("opaque-error");
      ui.remoteUpdate({
        kind: "weekly-contribution",
        version: 1,
        title: "Updated remotely",
        body: "Body",
      });
      await flush();
      expect(ui.byId("status").textContent).toBe("opaque-error");
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("surfaces MCP isError tool results on apply and query without losing local edits", async () => {
    const ui = setup();
    try {
      await flush();

      // update_draft isError preserves local edits & dirty state
      ui.byId<HTMLInputElement>("title").value = "Local unsaved";
      await ui.dispatch("draft", "input");
      ui.apply.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "Draft rejected by server." }],
      });
      await ui.dispatch("draft", "submit");
      expect(ui.byId("status").textContent).toBe("Draft rejected by server.");
      expect(ui.byId("status").classList.contains("error")).toBe(true);
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Local unsaved");
      // Still dirty after failed apply
      await ui.dispatch("validate");
      expect(ui.byId("status").textContent).toContain("Apply local");

      // Reload back to clean state
      await ui.dispatch("reload");
      expect(ui.byId<HTMLInputElement>("title").value).toBe("Initial");

      // prepare_contribution isError surfaces tool error message
      const initialHandoff = ui.byId("handoff").textContent;
      ui.query.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "Cannot prepare empty handoff." }],
      });
      await ui.dispatch("prepare");
      expect(ui.byId("status").textContent).toBe(
        "Cannot prepare empty handoff.",
      );
      expect(ui.byId("status").classList.contains("error")).toBe(true);
      expect(ui.byId("handoff").textContent).toBe(initialHandoff);

      // validate_submission isError surfaces tool error message
      ui.query.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "Validation service unavailable." }],
      });
      await ui.dispatch("validate");
      expect(ui.byId("status").textContent).toBe(
        "Validation service unavailable.",
      );
      expect(ui.byId("status").classList.contains("error")).toBe(true);

      // read_draft isError on reload surfaces fallback when content is empty
      ui.query.mockResolvedValueOnce({
        isError: true,
        content: [],
      });
      await ui.dispatch("reload");
      expect(ui.byId("status").textContent).toBe(
        "Could not read the shared draft.",
      );
      expect(ui.byId("status").classList.contains("error")).toBe(true);
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("auto-boots when global document is present and reports boot errors", async () => {
    const dom = new JSDOM(html);
    vi.stubGlobal("document", dom.window.document);
    vi.mocked(bootEditorView).mockRejectedValueOnce(new Error("Host offline"));
    try {
      vi.resetModules();
      await import("../src/browser.js");
      await flush();
      expect(
        dom.window.document.getElementById("status")?.textContent,
      ).toContain("Host offline");
    } finally {
      vi.unstubAllGlobals();
      dom.window.close();
    }
  });
});
