import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSessionMeta,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type * as ViewerView from "@ipab/viewer-sdk/view";
import type { Draft } from "../src/model.js";
import { mountWeeklyViewer, startWeeklyViewer } from "../src/browser.js";

vi.mock("@ipab/viewer-sdk/view", async (original) => {
  const sdk = await original<typeof ViewerView>();
  return {
    ...sdk,
    bootViewer: vi.fn(),
    mountViewerSelection: vi.fn(sdk.mountViewerSelection),
  };
});

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const initial: Draft = {
  kind: "weekly-contribution",
  version: 1,
  title: "Initial",
  body: "What happened.\n\nWhy it matters.",
};
const cleanups: Array<() => void> = [];

function setup(draft: Draft = initial, meta: Partial<ViewerSessionMeta> = {}) {
  const dom = new JSDOM(html, { url: "http://localhost/" });
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("Element", dom.window.Element);
  let state: ViewerSessionState<Draft> = {
    model: draft,
    meta: {
      revision: 0,
      confirmedCid: "bafy-initial",
      dirty: false,
      readOnly: false,
      status: "open",
      bundle: { cid: "bafy-initial", typeCid: "bafy-type" },
      target: null,
      pendingDraft: null,
      ...meta,
    },
  };
  const listeners = new Set<(next: ViewerSessionState<Draft>) => void>();
  const scheduleModelContext = vi.fn<
    ViewerRuntime<Draft>["scheduleModelContext"]
  >(() => Promise.resolve());
  const query = vi.fn<ViewerRuntime<Draft>["query"]>(() =>
    Promise.resolve({ content: [] }),
  );
  const runtime: ViewerRuntime<Draft> = {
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
    scheduleModelContext,
    sendMessage: () => Promise.resolve(),
    createEmbeddedSessionHostBridge: () => {
      throw new Error("Not used");
    },
    query,
    setViewState: () => Promise.resolve(state),
    close: () => Promise.resolve(),
  };
  const container = dom.window.document.getElementById("app")!;
  const unmount = mountWeeklyViewer(container, runtime);
  const mounted = vi.mocked(mountViewerSelection).mock.results.at(-1);
  if (mounted?.type !== "return") throw new Error("Selection did not mount");
  const selection = mounted.value;
  const shadow = dom.window.document.querySelector(
    "[data-ipab-selection-host]",
  )!.shadowRoot!;
  const byId = (id: string) => dom.window.document.getElementById(id)!;
  const target = (locator: string) =>
    container.querySelector<HTMLElement>(`[data-ipab-target="${locator}"]`)!;
  const click = (node: Element) =>
    node.dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  cleanups.push(() => {
    unmount();
    dom.window.close();
  });
  return {
    dom,
    runtime,
    selection,
    shadow,
    byId,
    target,
    click,
    query,
    scheduleModelContext,
    listeners,
    unmount,
    update(model: Draft, nextMeta: Partial<ViewerSessionMeta> = {}) {
      state = { model, meta: { ...state.meta, ...nextMeta } };
      for (const listener of listeners) listener(state);
    },
  };
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Weekly read-only viewer", { tags: ["mock"] }, () => {
  it("renders text safely without edit forms or save controls, annotating content and metadata", () => {
    const ui = setup({
      ...initial,
      title: "<img src=x onerror=alert(1)>",
      authors: ["Second", "First"],
      externalLink: "https://example.com/source",
      attachments: [
        {
          id: "cover/one",
          path: "assets/cover.png",
          mediaType: "image/png",
          alt: "Cover",
        },
      ],
    });
    expect(
      ui.dom.window.document.querySelector(
        "form,input,textarea,select,button,[contenteditable]",
      ),
    ).toBeNull();
    expect(ui.byId("title").textContent).toBe("<img src=x onerror=alert(1)>");
    expect(ui.byId("title").children).toHaveLength(0);
    expect(ui.target("draft.body.1").textContent).toBe("What happened.");
    expect(ui.target("draft.body.2").textContent).toBe("Why it matters.");
    expect(ui.target("draft.authors.1").textContent).toBe("Second");
    expect(ui.target("draft.authors.2").textContent).toBe("First");
    expect(ui.target("draft.attachments.cover%2Fone").textContent).toContain(
      "Cover",
    );
    expect(ui.byId("link").textContent).toBe("https://example.com/source");
    expect(ui.byId("session-meta").textContent).toBe(
      "Revision 0 · dirty: false",
    );
    expect(ui.byId("bundle-cid").textContent).toBe("bafy-initial");
    for (const node of ui.dom.window.document.querySelectorAll<HTMLElement>(
      "[data-ipab-target]",
    )) {
      expect(node.dataset.ipabLabel).toBeTruthy();
      expect(node.dataset.ipabKind).toBeTruthy();
      expect(node.dataset.ipabExcerpt).toBe(node.textContent);
    }
    expect(ui.query).not.toHaveBeenCalled();
    expect(ui.runtime).not.toHaveProperty("apply");
    expect(ui.runtime).not.toHaveProperty("save");
    const lastCall = vi.mocked(mountViewerSelection).mock.lastCall;
    expect(lastCall?.[0]).toBe(ui.runtime);
    expect(lastCall?.[1]?.strategy).toMatchObject({
      type: "dom",
      root: ui.byId("app"),
    });
    expect(
      lastCall?.[1]?.strategy.type === "dom"
        ? typeof lastCall[1].strategy.isTargetValid
        : undefined,
    ).toBe("function");
    expect(lastCall?.[1]?.zIndex).toEqual({ overlay: 20, dock: 30 });
  });

  it("renders blank and cleared attribution states, refreshes after Agent writes, save and close", () => {
    const ui = setup({ ...initial, title: "", body: "" });
    expect(ui.byId("title").textContent).toBe("Untitled draft");
    expect(ui.byId("body").textContent).toBe("No article body.");
    expect(ui.byId("authors").textContent).toContain("Unspecified");
    expect(ui.byId("link").textContent).toBe("No source link.");
    expect(ui.byId("attachments").textContent).toBe("No attachments.");
    const sync = vi.spyOn(ui.selection, "syncDom");
    ui.update(
      {
        ...initial,
        authors: [],
        attachments: [
          { id: "clip", path: "assets/clip.mp4", mediaType: "video/mp4" },
        ],
      },
      { revision: 1, dirty: true },
    );
    expect(sync).toHaveBeenCalledOnce();
    expect(ui.byId("title").textContent).toBe("Initial");
    expect(ui.byId("authors").textContent).toBe("Authors explicitly cleared.");
    expect(ui.target("draft.attachments.clip").dataset.ipabLabel).toBe(
      "assets/clip.mp4",
    );
    expect(ui.byId("session-meta").textContent).toBe(
      "Revision 1 · dirty: true",
    );
    ui.update(initial, { confirmedCid: "bafy-saved", dirty: false });
    expect(ui.byId("bundle-cid").textContent).toBe("bafy-saved");
    expect(ui.byId("session-meta").textContent).toContain("dirty: false");
    ui.update(initial, { status: "closed" });
    expect(ui.byId("status").textContent).toContain("Session closed");
  });

  it("uses the real selection dock to synchronize [1]/[2] picks, refresh excerpts and prune removed targets", async () => {
    const ui = setup();
    ui.click(ui.shadow.querySelector('[data-action="toggle-panel"]')!);
    ui.click(ui.byId("title"));
    ui.click(ui.target("draft.body.2"));
    expect(ui.selection.getSnapshot()).toMatchObject({
      expanded: true,
      picking: true,
      items: [
        { ref: 1, locator: "draft.title" },
        { ref: 2, locator: "draft.body.2" },
      ],
    });
    expect(ui.shadow.querySelectorAll(".box-selected")).toHaveLength(2);
    expect(
      [...ui.shadow.querySelectorAll(".box-ref-badge")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["[1]", "[2]"]);
    await Promise.resolve();
    const context = JSON.stringify(ui.scheduleModelContext.mock.calls);
    expect(context).toContain("[1]");
    expect(context).toContain("[2]");
    expect(context).toContain("draft.title");
    expect(context).toContain("Why it matters.");
    ui.update(
      { ...initial, title: "Agent changed title", body: "Only one paragraph." },
      { revision: 1, dirty: true },
    );
    expect(ui.selection.getSnapshot().items).toMatchObject([
      { ref: 1, locator: "draft.title", excerpt: "Agent changed title" },
    ]);
    ui.update(initial, {
      revision: 2,
      bundle: { cid: "bafy-other", typeCid: "bafy-type" },
      confirmedCid: "bafy-other",
      dirty: false,
    });
    expect(ui.selection.getSnapshot().items).toEqual([]);
  });

  it("applies initial and subsequent Agent citations with panel, picking and focus controls after rendering", () => {
    const ui = setup(initial, {
      citations: {
        seq: 1,
        citations: [{ locator: "draft.title" }],
        panelOpen: true,
      },
    });
    expect(ui.selection.getSnapshot()).toMatchObject({
      expanded: true,
      items: [{ locator: "draft.title", ref: 1 }],
    });
    const scrollIntoView = vi.fn();
    Object.defineProperty(
      ui.dom.window.HTMLElement.prototype,
      "scrollIntoView",
      {
        value: scrollIntoView,
        configurable: true,
      },
    );
    ui.update(
      { ...initial, authors: ["New author"] },
      {
        revision: 1,
        dirty: true,
        citations: {
          seq: 2,
          citations: [
            { locator: "draft.title" },
            { locator: "draft.authors.1" },
          ],
          panelOpen: true,
          picking: true,
          focus: 2,
          scroll: false,
        },
      },
    );
    expect(ui.selection.getSnapshot()).toMatchObject({
      expanded: true,
      picking: true,
      items: [
        { locator: "draft.title", ref: 1 },
        { locator: "draft.authors.1", ref: 2, excerpt: "New author" },
      ],
    });
    expect(
      ui.shadow
        .querySelector('[data-locator="draft.authors.1"]')
        ?.getAttribute("data-focused"),
    ).toBe("true");
    expect(ui.shadow.querySelectorAll(".box-selected")).toHaveLength(2);
    expect(ui.shadow.querySelector(".box-pulse")).not.toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    ui.update(ui.runtime.current.model, {
      citations: {
        seq: 3,
        panelOpen: false,
        picking: false,
        focus: "draft.title",
      },
    });
    expect(ui.selection.getSnapshot()).toMatchObject({
      expanded: false,
      picking: false,
    });
    expect(
      ui.shadow
        .querySelector('[data-locator="draft.title"]')
        ?.getAttribute("data-focused"),
    ).toBe("true");
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    ui.update(initial, { citations: { seq: 4, citations: [] } });
    expect(ui.selection.getSnapshot().items).toEqual([]);
  });

  it("disposes the selection UI and both subscriptions on unmount", () => {
    const ui = setup();
    const dispose = vi.spyOn(ui.selection, "dispose");
    expect(ui.listeners.size).toBe(2);
    ui.unmount();
    expect(dispose).toHaveBeenCalledOnce();
    expect(ui.listeners.size).toBe(0);
    expect(
      ui.dom.window.document.querySelector("[data-ipab-selection-host]"),
    ).toBeNull();
    ui.update({ ...initial, title: "After unmount" });
    expect(ui.byId("title").textContent).toBe("Initial");
  });

  it("boots the read-only viewer and rejects a missing root", async () => {
    const dom = new JSDOM(html);
    const dispose = vi.fn();
    vi.mocked(bootViewer).mockResolvedValueOnce({ dispose });
    try {
      expect(await startWeeklyViewer(dom.window.document)).toEqual({ dispose });
      expect(bootViewer).toHaveBeenLastCalledWith({
        appInfo: { name: "ipab-weekly-draft-viewer", version: "1.0.0" },
        container: dom.window.document.getElementById("app"),
        mount: mountWeeklyViewer,
      });
      dom.window.document.getElementById("app")!.remove();
      await expect(startWeeklyViewer(dom.window.document)).rejects.toThrow(
        "Missing viewer root",
      );
    } finally {
      dom.window.close();
    }
  });

  it("reports a missing content element instead of silently mounting", () => {
    const ui = setup();
    ui.byId("body").remove();
    expect(() => mountWeeklyViewer(ui.byId("app"), ui.runtime)).toThrow(
      "Missing viewer element: body",
    );
  });

  it.each([new Error("Host offline"), "Host unavailable"])(
    "surfaces auto-boot errors (%j)",
    async (failure) => {
      const dom = new JSDOM(html);
      vi.stubGlobal("document", dom.window.document);
      vi.mocked(bootViewer).mockRejectedValueOnce(failure);
      try {
        vi.resetModules();
        await import("../src/browser.js");
        await vi.waitFor(() => {
          expect(
            dom.window.document.getElementById("status")?.textContent,
          ).toBe(failure instanceof Error ? failure.message : failure);
        });
        expect(
          dom.window.document
            .getElementById("status")
            ?.classList.contains("error"),
        ).toBe(true);
      } finally {
        dom.window.close();
      }
    },
  );
});
