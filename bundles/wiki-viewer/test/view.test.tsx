// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CallToolResult,
  McpAppHostContext,
  ViewerRuntime,
  ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type { WikiModel } from "../src/shared/model.js";
import { buildWikiModel, toLightWikiModel } from "../src/shared/wiki-index.js";
import { WikiApp } from "../src/web/WikiApp.js";
import { wikiTarget } from "../src/web/citations.js";

function model(cid = "bundle-a", content = "Original body") {
  const full = buildWikiModel({
    contentKey: cid,
    manifest: {
      title: "Test wiki",
      home: "home.md",
      nav: [
        { title: "Main", items: [{ title: "Home", path: "home.md" }] },
        {
          title: "Hidden",
          collapsed: true,
          items: [{ title: "Other", path: "other.md" }],
        },
      ],
    },
    files: [
      {
        path: "home.md",
        content: `# Home\n\n## Summary\n\n${content}\n\n> Quote\n\n- Item\n\n\`\`\`js\ncode\n\`\`\``,
        sizeBytes: 100,
      },
      {
        path: "other.md",
        content: "# Other\n\n## Details\n\nSee [Home](home.md).",
        sizeBytes: 60,
      },
    ],
  });
  return { full, light: toLightWikiModel(full) };
}

function harness(initial = model(), hostContext: McpAppHostContext = {}) {
  let state: ViewerSessionState<WikiModel> = {
    model: initial.light,
    meta: {
      revision: 0,
      confirmedCid: "bundle-a",
      dirty: false,
      readOnly: true,
      status: "open",
      bundle: { cid: "bundle-a", typeCid: "wiki-type" },
      target: null,
      pendingDraft: null,
    },
  };
  const listeners = new Set<(next: ViewerSessionState<WikiModel>) => void>();
  const scheduleModelContext = vi.fn(() => Promise.resolve());
  const hostListeners = new Set<(next: McpAppHostContext) => void>();
  const query = vi.fn(
    (name: string, input?: Record<string, unknown>): Promise<CallToolResult> =>
      Promise.resolve({
        content: [],
        structuredContent:
          name === "get_wiki_overview"
            ? { activePath: "home.md", activeSeq: 0 }
            : name === "search_wiki"
              ? { hits: [] }
              : { ...initial.full.pages[String(input?.path)] },
      }),
  );
  const setViewState = vi.fn(
    (nextViewState: unknown): Promise<ViewerSessionState<WikiModel>> => {
      state = {
        ...state,
        meta: {
          ...state.meta,
          viewState: nextViewState,
          viewStateSeq: (state.meta.viewStateSeq ?? 0) + 1,
        },
      };
      return Promise.resolve(state);
    },
  );
  const close = vi.fn(() => Promise.resolve());
  const runtime: ViewerRuntime<WikiModel> = {
    get current() {
      return state;
    },
    hostContext,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeHostContext(listener) {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    scheduleModelContext,
    sendMessage: vi.fn(() => Promise.resolve()),
    createEmbeddedSessionHostBridge() {
      throw new Error("Not used in wiki");
    },
    query,
    setViewState,
    close,
  };
  return {
    runtime,
    scheduleModelContext,
    query,
    setViewState,
    close,
    host(next: McpAppHostContext) {
      for (const listener of hostListeners) listener(next);
    },
    emit(next: ViewerSessionState<WikiModel>) {
      state = next;
      for (const listener of listeners) listener(next);
    },
    listeners,
  };
}

let root: Root;
let container: HTMLDivElement;
const scrollIntoView = vi.fn();

async function flush(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
  });
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1200,
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => {
      callback(0);
    }, 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    window.clearTimeout(id);
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await flush(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

function element(selector: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
}

async function click(selector: string) {
  await flush(() => {
    element(selector).click();
  });
}

async function button(label: string) {
  await flush(() => {
    const found = Array.from(container.querySelectorAll("button")).find(
      (item) => item.textContent.trim() === label,
    );
    if (!found) throw new Error(`Missing button ${label}`);
    found.click();
  });
}

async function key(key: string, options: KeyboardEventInit = {}) {
  await flush(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
  });
}

async function search(value: string) {
  await flush(() => {
    const input = element("input");
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("wiki citations", { tags: ["unit"] }, () => {
  it("renders metadata, attachment languages, severity badges and ungrouped backlinks", async () => {
    const full = buildWikiModel({
      contentKey: "attachments",
      manifest: {
        title: "Attachments",
        home: "home.md",
        nav: [
          {
            title: "Files",
            items: [
              { path: "home.md", title: "Home", badge: "P0" },
              { path: "a.json", title: "JSON", badge: "P1" },
              { path: "b.txt", title: "Text", badge: "P2" },
              { path: "c.md", title: "More", badge: "P3" },
              { path: "d.md", title: "Release", badge: "GA" },
              { path: "e.md", title: "Blocked", badge: "BLOCKER" },
              { path: "f.md", title: "Custom", badge: "CUSTOM" },
            ],
          },
        ],
      },
      files: [
        {
          path: "home.md",
          content:
            "---\ntitle: Home\n---\n# **Home**\n\n[No URL]() ![](image.png)\n\n[Missing](#absent)",
          sizeBytes: 40,
        },
        ...["a.json", "b.txt", "c.md", "d.md", "e.md", "f.md"].map((path) => ({
          path,
          content: "body",
          sizeBytes: 4,
        })),
      ],
    });
    const home = full.pages["home.md"];
    if (!home) throw new Error("Missing fixture home");
    const rich = {
      ...full,
      pages: {
        ...full.pages,
        "home.md": {
          ...home,
          backlinks: [
            { path: "c.md", title: "More", badge: "P3" },
            { path: "d.md", title: "Release", groupTitle: "Files" },
          ],
        },
      },
    };
    const app = harness({ full: rich, light: toLightWikiModel(rich) });
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    expect(element("details").textContent).toContain("title: Home");
    expect(element(".wiki-page-meta").textContent).toContain("2 backlinks");
    for (const [label, tone] of [
      ["P0", "p0"],
      ["P1", "p1"],
      ["P2", "p2"],
      ["P3", "p3"],
      ["GA", "p1"],
      ["BLOCKER", "p0"],
      ["CUSTOM", "default"],
    ]) {
      expect(
        Array.from(container.querySelectorAll(".wiki-badge")).some(
          (item) =>
            item.textContent === label &&
            item.getAttribute("data-tone") === tone,
        ),
      ).toBe(true);
    }
    expect(element(".wiki-prose").textContent).toContain("Image");
    await click("a[href='#home.md#absent']");
    await click(".wiki-nav-item-btn[data-ipab-label='JSON']");
    expect(element(".wiki-code-header").textContent).toContain("json");
    expect(element(".wiki-code-pre").textContent).toBe("body");
    expect(element(".wiki-toc-empty").textContent).toBe("No headings");
    await click(".wiki-nav-item-btn[data-ipab-label='Text']");
    expect(element(".wiki-code-header").textContent).toContain("1 lines");
    expect(element(".wiki-code-header").textContent).not.toContain("json");
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          citations: {
            seq: 1,
            focus: "wiki/home.md/metadata/frontmatter",
            panelOpen: true,
          },
        },
      });
    });
    expect(element("details").textContent).toContain("title: Home");
  });

  it("reports invalid initial and subsequent payloads and recovers after a valid load", async () => {
    const app = harness();
    Object.assign(app.runtime.current.model, { contentKey: null });
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    expect(element("[role='alert']").textContent).toContain("Invalid wiki");
    expect(element(".wiki-shell").dataset.theme).toBe("dark");
    await flush(() => {
      app.emit(app.runtime.current);
    });
    expect(element("[role='alert']").textContent).toContain("Invalid wiki");
    const updated = model("recovered");
    await flush(() => {
      app.emit({
        model: updated.light,
        meta: { ...app.runtime.current.meta, revision: 1 },
      });
    });
    expect(element("h1").textContent).toBe("Home");
    await key("Escape");
  });

  it("keeps a cached page readable after a failed navigation acknowledgement", async () => {
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    app.query.mockResolvedValueOnce({
      content: [],
      structuredContent: { ...model().full.pages["other.md"], activeSeq: 4 },
    });
    await click(".wiki-pager-btn[data-dir='next']");
    app.query.mockRejectedValueOnce(new Error("acknowledgement lost"));
    await click("[aria-label='Back']");
    expect(element(".wiki-prose").textContent).toContain("Home");
    app.query.mockResolvedValueOnce({
      content: [],
      structuredContent: { unexpected: true },
    });
    await click(".wiki-title-btn");
    expect(element(".wiki-prose").textContent).toContain("Home");
  });

  it("browses grouped pages, backlinks, TOC, history and attachment pages", async () => {
    const initial = model(
      "browse",
      "---\ntitle: Metadata\n---\n### Detail\n#### Four\n##### Five\n###### Six\n\n[Other](other.md#details) [External](https://example.com)\n\n![Diagram](image.png)\n\n| A | B |\n| - | - |\n| 1 | 2 |",
    );
    const app = harness(initial, { theme: "dark" });
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    expect(element(".wiki-shell").dataset.theme).toBe("dark");
    await flush(() => {
      app.host({ theme: "light" });
    });
    expect(element(".wiki-shell").dataset.theme).toBe("light");
    await flush(() => {
      app.host({});
    });
    expect(element(".wiki-shell").dataset.theme).toBe("light");
    expect(element("table").textContent).toContain("12");
    expect(element("a[target='_blank']").getAttribute("rel")).toBe(
      "noopener noreferrer",
    );
    await button("TOC (2)");
    expect(container.querySelector(".wiki-toc")).toBeNull();
    await button("TOC (2)");
    await click(".wiki-toc-btn");
    expect(scrollIntoView).toHaveBeenCalled();
    await click(".wiki-prose a");
    expect(element(".wiki-prose").textContent).toContain("Other");
    await click("[aria-label='Back']");
    expect(element(".wiki-prose").textContent).toContain("Home");
    await click("[aria-label='Forward']");
    expect(element(".wiki-prose").textContent).toContain("Other");
    await click(".wiki-backlink-card");
  });

  it("navigates with pager, title, keyboard and mouse shortcuts on mobile", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 500,
    });
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    expect(container.querySelector(".wiki-sidebar")).toBeNull();
    await button("Index");
    await click(".wiki-nav-group-btn");
    await click(".wiki-nav-group-btn");
    await key("ArrowLeft", { altKey: true }); // Bound: no back entry.
    await click(".wiki-pager-btn[data-dir='next']");
    expect(element(".wiki-prose").textContent).toContain("Other");
    await key("ArrowLeft", { altKey: true });
    expect(element(".wiki-prose").textContent).toContain("Home");
    await key("ArrowRight", { altKey: true });
    await flush(() => {
      window.dispatchEvent(new MouseEvent("mouseup", { button: 3 }));
    });
    await flush(() => {
      window.dispatchEvent(new MouseEvent("mouseup", { button: 4 }));
    });
    await flush(() => {
      window.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
    });
    await click(".wiki-pager-btn[data-dir='prev']");
    await key("k", { metaKey: true });
    expect(document.activeElement).toBe(element("input"));
    await click(".wiki-title-btn");
    await key("/");
    await key("Escape");
    expect(container.querySelector(".wiki-sidebar")).toBeNull();
    await button("Close");
    expect(app.close).toHaveBeenCalledOnce();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1200,
    });
  });

  it("debounces full-text search, ignores stale replies and supports clear shortcuts", async () => {
    vi.useFakeTimers();
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    await search("Other");
    expect(element(".wiki-search-meta").textContent).toContain("1 result");
    app.query.mockResolvedValueOnce({
      content: [],
      structuredContent: {
        hits: [
          {
            path: "other.md",
            title: "Remote other",
            snippet: "full-text match",
            score: 2,
            matchedInTitle: true,
            badge: "P0",
          },
          { invalid: true },
        ],
      },
    });
    await tick(120);
    expect(element(".wiki-search-hit").textContent).toContain("Remote other");
    await click(".wiki-search-hit");
    expect(element(".wiki-prose").textContent).toContain("Other");
    await key("Escape");
    expect(element("input").getAttribute("value")).toBe("");
    await search("absent");
    await tick(120);
    expect(element(".wiki-search-meta").textContent).toContain("0 results");
    await click(".wiki-search-clear");
    expect(container.querySelector(".wiki-search-meta")).toBeNull();
    let resolve: ((result: CallToolResult) => void) | undefined;
    app.query.mockImplementationOnce(
      () =>
        new Promise<CallToolResult>((done) => {
          resolve = done;
        }),
    );
    await search("first");
    await tick(120);
    await search("second");
    await flush(() => {
      resolve?.({ content: [], structuredContent: { hits: [] } });
    });
    expect(element("input").getAttribute("value")).toBe("second");
    app.query.mockRejectedValueOnce(new Error("Search offline"));
    await tick(120);
    await key("Escape");
  });

  it("shows loading and errors for uncached pages and discards obsolete responses after replacement", async () => {
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    let reject: ((error: Error) => void) | undefined;
    app.query.mockImplementationOnce(
      () =>
        new Promise<CallToolResult>((_resolve, fail) => {
          reject = fail;
        }),
    );
    await click(".wiki-pager-btn[data-dir='next']");
    expect(element("[role='status']").textContent).toContain("revision");
    expect(container.textContent).toContain("Loading page");
    await flush(() => {
      reject?.(new Error("Page offline"));
    });
    expect(element("[role='alert']").textContent).toBe("Page offline");
    await click("[aria-label='Back']");
    app.query.mockRejectedValueOnce("unknown failure");
    await click(".wiki-pager-btn[data-dir='next']");
    expect(element("[role='alert']").textContent).toContain(
      "Failed to load page",
    );
    const updated = model("bundle-new", "Fresh content");
    await flush(() => {
      app.emit({
        model: updated.light,
        meta: {
          ...app.runtime.current.meta,
          revision: 1,
          bundle: { cid: "bundle-new", typeCid: "type" },
        },
      });
    });
    expect(element(".wiki-prose").textContent).toContain("Fresh content");
    let resolve: ((result: CallToolResult) => void) | undefined;
    app.query.mockImplementationOnce(
      () =>
        new Promise<CallToolResult>((done) => {
          resolve = done;
        }),
    );
    await click(".wiki-pager-btn[data-dir='next']");
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: { ...app.runtime.current.meta, revision: 2 },
      });
    });
    await flush(() => {
      resolve?.({
        content: [],
        structuredContent: {
          ...model().full.pages["other.md"],
          content: "Obsolete page response",
        },
      });
    });
    expect(element(".wiki-prose").textContent).toContain("Details");
    expect(container.textContent).not.toContain("Obsolete page response");
  });

  it("refreshes the active non-home page after an Agent edit without exposing browser editing", async () => {
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    await click(".wiki-pager-btn[data-dir='next']");
    expect(element(".wiki-prose").textContent).toContain("Details");
    const updated = model("edited");
    const freshPage = {
      ...updated.full.pages["other.md"],
      content: "# Other\n\n## Updated heading\n\nAgent edited body.",
      headings: [{ level: 2, text: "Updated heading", id: "updated-heading" }],
    };
    app.query.mockResolvedValueOnce({
      content: [],
      structuredContent: freshPage,
    });
    await flush(() => {
      app.emit({
        model: updated.light,
        meta: {
          ...app.runtime.current.meta,
          revision: 1,
          dirty: true,
          readOnly: false,
        },
      });
    });
    expect(app.query).toHaveBeenLastCalledWith("navigate_page", {
      path: "other.md",
    });
    expect(element(".wiki-prose").textContent).toContain("Agent edited body.");
    expect(element(".wiki-toc").textContent).toContain("Updated heading");
    expect(container.textContent).toContain("revision 1 · dirty true");
    expect(element("[aria-label='Back']").hasAttribute("disabled")).toBe(false);
    expect(
      container.querySelector("textarea, [contenteditable='true']"),
    ).toBeNull();
    await click("[aria-label='Back']");
    expect(element(".wiki-prose").textContent).toContain("Home");
  });

  it("polls agent navigation only for newer sequences and visible documents", async () => {
    vi.useFakeTimers();
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    app.query.mockResolvedValueOnce({
      content: [],
      structuredContent: { activePath: "other.md", activeSeq: 2 },
    });
    await tick(2500);
    expect(element(".wiki-prose").textContent).toContain("Other");
    app.query.mockResolvedValueOnce({ content: [] });
    await flush(() => {
      window.dispatchEvent(new Event("focus"));
    });
    app.query.mockRejectedValueOnce(new Error("temporarily offline"));
    await flush(() => {
      window.dispatchEvent(new Event("focus"));
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    const count = app.query.mock.calls.length;
    await tick(2500);
    expect(app.query).toHaveBeenCalledTimes(count);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  it("annotates readable DOM and syncs two picked references to model context", async () => {
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    for (const selector of [
      ".wiki-nav-item-btn",
      ".wiki-article-wrap",
      ".wiki-prose h1",
      ".wiki-prose p",
      ".wiki-prose blockquote",
      ".wiki-prose li",
      ".wiki-prose pre",
      ".wiki-backlink-card",
    ]) {
      const element = container.querySelector(selector);
      expect(element, selector).not.toBeNull();
      for (const attr of ["target", "label", "kind", "excerpt"]) {
        expect(
          element?.getAttribute(`data-ipab-${attr}`),
          `${selector}: ${attr}`,
        ).toBeTruthy();
      }
    }
    expect(container.textContent).toContain(
      "revision 0 · dirty false · confirmedCid bundle-a",
    );
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )?.shadowRoot;
    expect(shadow).toBeTruthy();
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          citations: { seq: 1, picking: true, panelOpen: true },
        },
      });
    });
    await flush(() => {
      container.querySelector<HTMLElement>(".wiki-prose h1")?.click();
      container.querySelector<HTMLElement>(".wiki-prose p")?.click();
    });
    expect(shadow?.querySelector(".list")?.textContent).toContain("[1]");
    expect(shadow?.querySelector(".list")?.textContent).toContain("[2]");
    expect(JSON.stringify(app.scheduleModelContext.mock.calls)).toContain(
      "wiki/home.md/heading/home",
    );
    expect(JSON.stringify(app.scheduleModelContext.mock.calls)).toContain(
      "[2]",
    );
    await flush(() => {
      root.unmount();
    });
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
    expect(app.listeners.size).toBe(0);
  });

  it("opens a cited hidden page before applying Agent focus, and clears stale content on load", async () => {
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    const locator = wikiTarget("other.md", "heading", "details", "Details")[
      "data-ipab-target"
    ];
    await act(async () => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          citations: {
            seq: 1,
            citations: [
              { locator: "wiki/home.md/heading/home", ref: 1 },
              { locator },
            ],
            panelOpen: true,
            picking: true,
            focus: 2,
          },
        },
      });
      await Promise.resolve();
    });
    expect(container.querySelector(".wiki-prose")?.textContent).toContain(
      "Details",
    );
    expect(
      container
        .querySelector(".wiki-toc-btn")
        ?.getAttribute("data-ipab-target"),
    ).toContain("/toc/details");
    expect(
      container.querySelector(".wiki-nav-item-btn[data-active='true']")
        ?.textContent,
    ).toContain("Other");
    expect(
      scrollIntoView.mock.contexts.some(
        (element) => element instanceof HTMLElement && element.id === "details",
      ),
    ).toBe(true);
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )?.shadowRoot;
    expect(shadow?.querySelector(".list")?.textContent).toContain("[2]");
    const updated = model("bundle-b", "Replacement body");
    await flush(() => {
      app.emit({
        model: updated.light,
        meta: {
          ...app.runtime.current.meta,
          revision: 1,
          confirmedCid: "bundle-b",
          bundle: { cid: "bundle-b", typeCid: "wiki-type" },
          citations: null,
        },
      });
    });
    expect(container.querySelector(".wiki-prose")?.textContent).toContain(
      "Replacement body",
    );
    expect(container.querySelector(".wiki-prose")?.textContent).not.toContain(
      "Original body",
    );
    expect(shadow?.querySelectorAll(".item")).toHaveLength(0);
    expect(container.textContent).toContain(
      "revision 1 · dirty false · confirmedCid bundle-b",
    );
  });

  it("preserves cross-page citations across navigation, restores overlay on return, and navigates on panel Locate or scroll:false focus", async () => {
    const app = harness();
    await flush(() => {
      root.render(<WikiApp runtime={app.runtime} />);
    });
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )?.shadowRoot;
    expect(shadow).toBeTruthy();

    // Pick two citations on home.md
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          citations: { seq: 1, picking: true, panelOpen: true },
        },
      });
    });
    await flush(() => {
      container.querySelector<HTMLElement>(".wiki-prose h1")?.click();
      container.querySelector<HTMLElement>(".wiki-prose p")?.click();
    });
    expect(shadow?.querySelectorAll(".item")).toHaveLength(2);
    expect(shadow?.querySelector(".list")?.textContent).toContain("[1]");
    expect(shadow?.querySelector(".list")?.textContent).toContain("[2]");

    // Stop picking and navigate to other.md
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          citations: { seq: 2, picking: false, panelOpen: true },
        },
      });
    });
    await click(".wiki-pager-btn[data-dir='next']");
    expect(element(".wiki-prose").textContent).toContain("Other");
    expect(app.setViewState).toHaveBeenCalledWith({ activePage: "other.md" });

    // Previous page's citations must be preserved!
    expect(shadow?.querySelectorAll(".item")).toHaveLength(2);
    expect(shadow?.querySelector(".list")?.textContent).toContain("[1]");
    expect(shadow?.querySelector(".list")?.textContent).toContain("[2]");

    // Clicking Locate on [1] (which belongs to home.md) navigates back via onFocusTarget
    scrollIntoView.mockClear();
    await flush(() => {
      const locateBtn = shadow?.querySelector<HTMLButtonElement>(
        ".item button[title*='Locate'], .item .locate, .item button",
      );
      const buttons = Array.from(
        shadow?.querySelectorAll<HTMLButtonElement>(".item button") ?? [],
      );
      const focusBtn =
        buttons.find((btn) =>
          (btn.getAttribute("aria-label") ?? btn.title)
            .toLowerCase()
            .includes("locate"),
        ) ?? locateBtn;
      focusBtn?.click();
    });
    expect(element(".wiki-prose").textContent).toContain("Original body");
    expect(shadow?.querySelectorAll(".item")).toHaveLength(2);

    // Agent set_citations with scroll: false still navigates across pages without scrolling,
    // and invalid locators are pruned by isTargetValid.
    scrollIntoView.mockClear();
    const otherHeading = wikiTarget(
      "other.md",
      "heading",
      "details",
      "Details",
    )["data-ipab-target"];
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          citations: {
            seq: 3,
            citations: [
              { locator: otherHeading, ref: 1 },
              { locator: "wiki/nonexistent.md/heading/gone", ref: 2 },
            ],
            focus: 1,
            scroll: false,
            panelOpen: true,
          },
        },
      });
    });
    expect(element(".wiki-prose").textContent).toContain("Details");
    expect(
      scrollIntoView.mock.contexts.some(
        (el) => el instanceof HTMLElement && el.id === "details",
      ),
    ).toBe(false);
    expect(shadow?.querySelectorAll(".item")).toHaveLength(1);
    expect(shadow?.querySelector(".list")?.textContent).toContain("[1]");

    // Agent viewState update navigates without polling
    await flush(() => {
      app.emit({
        ...app.runtime.current,
        meta: {
          ...app.runtime.current.meta,
          viewState: { activePage: "home.md" },
          viewStateSeq: (app.runtime.current.meta.viewStateSeq ?? 0) + 1,
        },
      });
    });
    expect(element(".wiki-prose").textContent).toContain("Original body");
  });
});
