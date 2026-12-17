// @vitest-environment jsdom
import type { ViewerRuntime, ViewerSessionState } from "@ipab/viewer-sdk/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountNoteView, mountMcpNoteView } from "../src/mcp-view.js";
import type { NoteModel } from "../src/model.js";

const initialState: ViewerSessionState<NoteModel> = {
  model: {
    title: "Spec Note",
    text: "# Intro\n\nFirst paragraph.\n\nSecond paragraph.",
  },
  meta: {
    revision: 0,
    confirmedCid: "bundle-one",
    bundle: { cid: "bundle-one", typeCid: "type-one" },
    dirty: false,
    readOnly: false,
    status: "open",
    target: null,
    pendingDraft: null,
  },
};
const scrollIntoView = vi.fn();

function mount(state = initialState) {
  let current = state;
  const listeners = new Set<(value: ViewerSessionState<NoteModel>) => void>();
  const scheduleModelContext = vi.fn(() => Promise.resolve());
  const query = vi.fn(() => Promise.resolve({ content: [] }));
  const runtime: ViewerRuntime<NoteModel> = {
    get current() {
      return current;
    },
    hostContext: {},
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeHostContext: () => () => {},
    scheduleModelContext,
    sendMessage: vi.fn(() => Promise.resolve()),
    createEmbeddedSessionHostBridge: vi.fn(),
    query,
    close: vi.fn(() => Promise.resolve()),
  };
  const root = document.createElement("div");
  document.body.appendChild(root);
  const cleanup = mountNoteView(root, runtime);
  return {
    root,
    runtime,
    scheduleModelContext,
    query,
    shadow: document.querySelector("[data-ipab-selection-host]")!.shadowRoot!,
    update(next: ViewerSessionState<NoteModel>) {
      current = next;
      for (const listener of listeners) listener(next);
    },
    dispose() {
      if (typeof cleanup === "function") cleanup();
      expect(listeners.size).toBe(0);
    },
  };
}

describe("read-only Open Note citations view", { tags: ["unit"] }, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.replaceChildren();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 20, 300, 50),
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView.mockClear(),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("renders escaped content, citation metadata and authoritative Agent updates without edit/save controls", () => {
    const view = mount({
      ...initialState,
      model: {
        title: "<img src=x onerror=alert(1)>",
        text: "# Section\n\n<script>not executable</script>\n\n- Item\n\n> Quote\n\n```ts\nconst x = 1;\n```",
      },
    });
    expect(
      view.root.querySelector("input,textarea,form,button,[contenteditable]"),
    ).toBeNull();
    expect(view.root.querySelector("script,img")).toBeNull();
    expect(view.root.textContent).toContain("<script>not executable</script>");
    expect(view.root.querySelector("#revision")?.textContent).toBe("rev 0");
    expect(view.root.querySelector("#dirty-badge")?.textContent).toBe("clean");
    expect(view.root.querySelector("#confirmed-cid")?.textContent).toContain(
      "bundle-one",
    );
    const targets = [
      ...view.root.querySelectorAll<HTMLElement>("[data-ipab-target]"),
    ];
    expect(targets.map((target) => target.dataset["ipabKind"])).toEqual([
      "metadata",
      "metadata",
      "metadata",
      "title",
      "heading",
      "paragraph",
      "list",
      "quote",
      "code",
    ]);
    for (const target of targets) {
      for (const name of ["target", "label", "kind", "excerpt"]) {
        expect(target.getAttribute(`data-ipab-${name}`)).toBeTruthy();
      }
    }
    const styles = view.shadow.querySelector("style")!.textContent;
    expect(styles).toContain("z-index: 10");
    expect(styles).toContain("z-index: 30");
    view.update({
      model: { title: "Agent edit", text: "New body" },
      meta: { ...initialState.meta, revision: 1, dirty: true },
    });
    expect(view.root.textContent).toContain("Agent edit");
    expect(view.root.textContent).toContain("New body");
    expect(view.root.querySelector("#revision")?.textContent).toBe("rev 1");
    expect(view.root.querySelector("#dirty-badge")?.textContent).toBe("dirty");
    view.update({
      ...initialState,
      meta: {
        ...initialState.meta,
        confirmedCid: "saved-cid",
        status: "closed",
      },
    });
    expect(view.root.querySelector("#confirmed-cid")?.textContent).toContain(
      "saved-cid",
    );
    expect(view.root.querySelector("#status")?.textContent).toContain(
      "Session ended",
    );
    expect(view.query).not.toHaveBeenCalled();
    view.dispose();
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });

  it("syncs picked [1]/[2] references to model context and reconciles citations after DOM/bundle changes", () => {
    const view = mount();
    view.shadow
      .querySelector<HTMLButtonElement>('[data-action="toggle-panel"]')!
      .click();
    view.root.querySelector<HTMLElement>('[data-ipab-target="title"]')!.click();
    view.root
      .querySelector<HTMLElement>('[data-ipab-target="block-1"]')!
      .click();
    expect(
      [...view.shadow.querySelectorAll(".ref-badge")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["[1]", "[2]"]);
    expect(view.scheduleModelContext).toHaveBeenLastCalledWith(
      expect.objectContaining({
        structuredContent: {
          revision: 0,
          bundleCid: "bundle-one",
          citations: [
            expect.objectContaining({ ref: 1, tag: "[1]", locator: "title" }),
            expect.objectContaining({ ref: 2, tag: "[2]", locator: "block-1" }),
          ],
        },
      }),
      undefined,
    );
    view.shadow
      .querySelector<HTMLButtonElement>(
        '[data-locator="block-1"] [data-action="focus"]',
      )!
      .click();
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    view.update({
      ...initialState,
      model: { title: "New title", text: "# Intro\n\nUpdated paragraph." },
      meta: { ...initialState.meta, revision: 1, dirty: true },
    });
    expect(
      view.shadow.querySelector('[data-locator="title"] .item-label')
        ?.textContent,
    ).toBe("New title");
    expect(view.scheduleModelContext).toHaveBeenLastCalledWith(
      expect.objectContaining({
        structuredContent: expect.objectContaining({ revision: 1 }) as unknown,
      }),
      undefined,
    );
    view.update({
      ...initialState,
      model: { title: "New title", text: "" },
      meta: { ...initialState.meta, revision: 2 },
    });
    expect(view.shadow.querySelectorAll(".item")).toHaveLength(1);
    view.update({
      ...initialState,
      meta: {
        ...initialState.meta,
        revision: 3,
        bundle: { cid: "bundle-two", typeCid: "type-one" },
      },
    });
    expect(view.shadow.querySelectorAll(".item")).toHaveLength(0);
    view.dispose();
  });

  it("applies Agent citations, panel/picking/focus directives to freshly rendered DOM and cleans up", () => {
    const view = mount();
    view.update({
      ...initialState,
      model: { title: "Agent", text: "# Intro\n\nBody\n\nNew target" },
      meta: {
        ...initialState.meta,
        revision: 1,
        dirty: true,
        citations: {
          seq: 1,
          citations: [
            { locator: "title", ref: 1 },
            { locator: "block-2", ref: 2 },
          ],
          panelOpen: true,
          picking: true,
          focus: 2,
        },
      },
    });
    expect(view.shadow.querySelector<HTMLElement>(".panel")!.hidden).toBe(
      false,
    );
    expect(
      view.shadow
        .querySelector('[data-action="pick"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      view.shadow.querySelector('[data-ref="2"]')?.getAttribute("data-focused"),
    ).toBe("true");
    expect(view.shadow.querySelectorAll(".box-ref-badge")).toHaveLength(2);
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    view.root
      .querySelector<HTMLElement>('[data-ipab-target="block-1"]')!
      .click();
    expect(view.shadow.querySelector('[data-ref="3"]')).not.toBeNull();
    vi.mocked(scrollIntoView).mockClear();
    view.update({
      ...initialState,
      meta: {
        ...initialState.meta,
        citations: { seq: 2, focus: "title", scroll: false },
      },
    });
    expect(
      view.shadow.querySelector('[data-ref="1"]')?.getAttribute("data-focused"),
    ).toBe("true");
    expect(scrollIntoView).not.toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    view.update({
      ...initialState,
      meta: {
        ...initialState.meta,
        citations: { seq: 3, citations: [], panelOpen: false, picking: false },
      },
    });
    expect(view.shadow.querySelectorAll(".item")).toHaveLength(0);
    expect(view.shadow.querySelector<HTMLElement>(".panel")!.hidden).toBe(true);
    view.dispose();
    const calls = vi.mocked(view.scheduleModelContext).mock.calls.length;
    view.root.querySelector<HTMLElement>('[data-ipab-target="title"]')!.click();
    expect(view.scheduleModelContext).toHaveBeenCalledTimes(calls);
  });

  it("hydrates through bootViewer using only the app-visible session_state tool", async () => {
    const calls: string[] = [];
    const parent = {
      postMessage(message: {
        id?: number;
        method?: string;
        params?: { name?: string };
      }) {
        if (message.id === undefined) return;
        let result: unknown;
        if (message.method === "ui/initialize") {
          result = { protocolVersion: "2026-01-26", hostContext: {} };
        } else if (message.method === "tools/call") {
          calls.push(message.params?.name ?? "");
          result = { content: [], structuredContent: initialState };
        } else {
          result = {};
        }
        queueMicrotask(() =>
          window.dispatchEvent(
            new MessageEvent("message", {
              data: { jsonrpc: "2.0", id: message.id, result },
              source: parent as unknown as MessageEventSource,
            }),
          ),
        );
      },
    };
    vi.spyOn(window, "parent", "get").mockReturnValue(parent as Window);
    const root = document.createElement("div");
    document.body.appendChild(root);
    const view = await mountMcpNoteView({
      root,
      document,
      window,
      pollIntervalMs: 1500,
    });
    expect(root.textContent).toContain("Spec Note");
    expect(root.querySelector("input,textarea,#save")).toBeNull();
    expect(calls).toEqual(["session_state"]);
    view.dispose();
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });

  it("shows host handshake failures as an alert when the page boots automatically", async () => {
    const root = document.createElement("div");
    root.id = "open-note-root";
    document.body.appendChild(root);
    const parent = {
      postMessage(message: { id?: number; method?: string }) {
        if (message.method !== "ui/initialize") return;
        queueMicrotask(() =>
          window.dispatchEvent(
            new MessageEvent("message", {
              data: {
                jsonrpc: "2.0",
                id: message.id,
                error: { code: -32000, message: "Host denied view access" },
              },
              source: parent as unknown as MessageEventSource,
            }),
          ),
        );
      },
    };
    vi.spyOn(window, "parent", "get").mockReturnValue(parent as Window);
    vi.resetModules();

    await import("../src/mcp-view.js");

    await vi.waitFor(() => {
      expect(root.getAttribute("role")).toBe("alert");
      expect(root.textContent).toContain("Host denied view access");
    });
    expect(root.querySelector("input,textarea,#save")).toBeNull();
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });
});
