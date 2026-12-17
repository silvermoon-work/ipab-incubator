import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootViewer,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type * as ViewerView from "@ipab/viewer-sdk/view";
import type { BugModel } from "../src/model.js";
import { CHUNK_SIZE } from "../src/model.js";
import { mountBug, startBugViewer } from "../src/browser.js";
import { sessionFixture } from "./fixtures.js";

vi.mock("@ipab/viewer-sdk/view", async (original) => ({
  ...(await original<typeof ViewerView>()),
  bootViewer: vi.fn(),
}));

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function setup() {
  const fixture = await sessionFixture();
  const { session } = fixture;
  const query = vi.fn((name: string, input?: Record<string, unknown>) =>
    session.query(name, input ?? {}),
  );
  const scheduleModelContext = vi.fn<
    ViewerRuntime<BugModel>["scheduleModelContext"]
  >(() => Promise.resolve());
  const listeners = new Set<(state: ViewerSessionState<BugModel>) => void>();
  const unsubSession = session.subscribe((state) => {
    for (const listener of listeners) listener(state);
  });
  const close = vi.fn(async () => {
    await session.close();
  });
  const runtime: ViewerRuntime<BugModel> = {
    get current() {
      return session.state();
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
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query,
    setViewState: () => Promise.resolve(session.state()),
    close,
  };
  const dom = new JSDOM(html, { url: "http://localhost/" });
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("Element", dom.window.Element);
  const document = dom.window.document;
  const container = document.getElementById("app")!;
  const unmount = mountBug(container, runtime);
  cleanups.push(() => {
    unmount();
    unsubSession();
    dom.window.close();
  });
  const shadow = document.querySelector(
    "[data-ipab-selection-host]",
  )!.shadowRoot!;
  const target = (locator: string) =>
    document.querySelector<HTMLElement>(`[data-ipab-target="${locator}"]`)!;
  const clickShadow = (selector: string) => {
    shadow.querySelector<HTMLButtonElement>(selector)!.click();
  };
  return {
    ...fixture,
    dom,
    document,
    container,
    runtime,
    close,
    query,
    scheduleModelContext,
    unmount,
    shadow,
    target,
    clickShadow,
    notifySessionEnded() {
      for (const listener of listeners) listener(session.state());
    },
  };
}

describe("read-only Bug Viewer", { tags: ["mock"] }, () => {
  it("renders metadata and sections as plain text with complete, unique citation targets", async () => {
    const ui = await setup();
    expect(ui.document.querySelector("h1")!.textContent).toBe(
      ui.session.model.bug.title,
    );
    expect(
      ui.container.querySelector(
        "form, input, textarea, select, [contenteditable], #save, #close",
      ),
    ).toBeNull();
    expect(ui.container.querySelectorAll("button")).toHaveLength(0);
    for (const locator of [
      "bug.title",
      "bug.product",
      "bug.product.version",
      "bug.priority",
      "bug.severity",
      "bug.environment",
      "bug.reproSteps",
      "bug.reproSteps.0",
      "bug.expected",
      "bug.actual",
    ]) {
      expect(ui.target(locator)).not.toBeNull();
      expect(ui.target(locator).dataset.ipabLabel).toBeTruthy();
      expect(ui.target(locator).dataset.ipabKind).toBeTruthy();
      expect(ui.target(locator).dataset.ipabExcerpt).toBeTruthy();
    }
    const nodes = [
      ...ui.container.querySelectorAll<HTMLElement>("[data-ipab-target]"),
    ];
    expect(new Set(nodes.map((node) => node.dataset.ipabTarget)).size).toBe(
      nodes.length,
    );
    const previous = ui.session.model.bug;
    await ui.session.apply("update_bug", {
      previous,
      bug: { ...previous, title: "<img src=x onerror=alert(1)>" },
    });
    expect(ui.target("bug.title").textContent).toBe(
      "<img src=x onerror=alert(1)>",
    );
    expect(ui.target("bug.title").querySelector("img")).toBeNull();
    expect(ui.document.querySelector("#revision")!.textContent).toContain(
      "Revision 1",
    );
    expect(ui.document.querySelector("#revision")!.textContent).toContain(
      "dirty: true",
    );
    const saved = await ui.session.save();
    if (saved.status === "conflict")
      throw new Error("Unexpected save conflict");
    expect(ui.document.querySelector("#bundle-cid")!.textContent).toBe(
      saved.bundleCid,
    );
    expect(ui.document.querySelector("#revision")!.textContent).toContain(
      "dirty: false",
    );
    await ui.session.loadBundle(ui.original.bundle.cid);
    expect(ui.target("bug.title").textContent).toBe(ui.original.bug.title);
    expect(ui.document.querySelector("#bundle-cid")!.textContent).toBe(
      ui.original.bundle.cid,
    );
  });

  it("renders absent metadata explicitly and follows session shutdown", async () => {
    const ui = await setup();
    const previous = ui.session.model.bug;
    await ui.session.apply("update_bug", {
      previous,
      bug: {
        version: 1,
        title: "Minimal report",
        reproSteps: previous.reproSteps,
        expected: previous.expected,
        actual: previous.actual,
      },
    });
    expect(ui.target("bug.product").textContent).toContain("Not specified");
    expect(ui.target("bug.product.version").textContent).toContain(
      "Not specified",
    );
    expect(ui.target("bug.priority").textContent).toContain("Not triaged");
    expect(ui.target("bug.severity").textContent).toContain("Not assessed");
    expect(ui.target("bug.environment").textContent).toContain("Not specified");
    await ui.session.close();
    ui.notifySessionEnded();
    expect(ui.document.querySelector("#status")!.textContent).toBe(
      "Session closed.",
    );
  });

  it("syncs [1]/[2] picks, Agent citations/panel/picking/focus, updates and Bundle clearing", async () => {
    const ui = await setup();
    ui.clickShadow('[data-action="toggle-panel"]');
    ui.target("bug.title").click();
    ui.target("bug.actual").click();
    expect(
      ui.shadow.querySelector('[data-locator="bug.title"] .ref-badge')!
        .textContent,
    ).toBe("[1]");
    expect(
      ui.shadow.querySelector('[data-locator="bug.actual"] .ref-badge')!
        .textContent,
    ).toBe("[2]");
    expect(
      ui.scheduleModelContext.mock.lastCall?.[0]?.structuredContent,
    ).toMatchObject({
      citations: [
        { ref: 1, locator: "bug.title" },
        { ref: 2, locator: "bug.actual" },
      ],
    });
    const scroll = vi.fn();
    ui.target("bug.actual").scrollIntoView = scroll;
    ui.session.setCitations({
      citations: [
        { locator: "bug.title", ref: 1 },
        { locator: "bug.actual", ref: 2 },
      ],
      panelOpen: true,
      picking: false,
      focus: 2,
    });
    expect(ui.shadow.querySelector<HTMLElement>(".panel")!.hidden).toBe(false);
    expect(
      ui.shadow
        .querySelector('[data-action="pick"]')!
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(
      ui.shadow
        .querySelector('[data-locator="bug.actual"]')!
        .getAttribute("data-focused"),
    ).toBe("true");
    expect(scroll).toHaveBeenCalledOnce();
    expect(ui.session.revision).toBe(0);
    expect(ui.session.dirty).toBe(false);
    ui.session.setCitations({
      panelOpen: false,
      picking: true,
      focus: "bug.title",
      scroll: false,
    });
    expect(ui.shadow.querySelector<HTMLElement>(".panel")!.hidden).toBe(true);
    expect(
      ui.shadow
        .querySelector('[data-action="pick"]')!
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const previous = ui.session.model.bug;
    await ui.session.apply("update_bug", {
      previous,
      bug: { ...previous, title: "Agent changed this" },
    });
    expect(ui.shadow.querySelectorAll(".item")).toHaveLength(2);
    expect(ui.target("bug.title").textContent).toBe("Agent changed this");
    await ui.session.apply("attach_media", {
      previous: ui.session.model.bug,
      section: 0,
      media: { contentType: "image/png", alt: "Screenshot" },
      data: "AQID",
    });
    ui.session.setCitations({
      citations: [{ locator: "bug.reproSteps.0.media.0" }],
      panelOpen: true,
    });
    expect(
      ui.shadow.querySelector('[data-locator="bug.reproSteps.0.media.0"]'),
    ).not.toBeNull();
    await ui.session.apply("update_bug", {
      previous: ui.session.model.bug,
      bug: previous,
    });
    expect(ui.shadow.querySelectorAll(".item")).toHaveLength(0);
    await ui.session.apply("update_bug", {
      previous: ui.session.model.bug,
      bug: { ...ui.session.model.bug, title: "New snapshot" },
    });
    const saved = await ui.session.save();
    if (saved.status === "conflict")
      throw new Error("Unexpected save conflict");
    await ui.session.loadBundle(saved.bundleCid);
    ui.session.setCitations({ citations: [{ locator: "bug.title" }] });
    expect(ui.shadow.querySelectorAll(".item")).toHaveLength(1);
    await ui.session.loadBundle(ui.original.bundle.cid);
    expect(saved.bundleCid).not.toBe(ui.original.bundle.cid);
    expect(ui.shadow.querySelectorAll(".item")).toHaveLength(0);
    expect(ui.scheduleModelContext).toHaveBeenLastCalledWith(null, {
      debounceMs: 0,
    });
  });

  it("allows picking either the entire reproduction steps section or an individual step", async () => {
    const ui = await setup();
    ui.clickShadow('[data-action="toggle-panel"]');
    ui.container.querySelector<HTMLElement>(".repro h2")!.click();
    ui.target("bug.reproSteps.0").click();
    expect(
      ui.shadow.querySelector('[data-locator="bug.reproSteps"] .ref-badge')!
        .textContent,
    ).toBe("[1]");
    expect(
      ui.shadow.querySelector('[data-locator="bug.reproSteps.0"] .ref-badge')!
        .textContent,
    ).toBe("[2]");
  });

  it("loads bounded image/video evidence on demand and releases URLs on update and disposal", async () => {
    const ui = await setup();
    const createUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:test");
    const revokeUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    for (const [contentType, alt] of [
      ["image/png", "Screenshot"],
      ["video/webm", "Recording"],
    ]) {
      await ui.session.apply("attach_media", {
        previous: ui.session.model.bug,
        section: ui.session.model.bug.reproSteps.length + 1,
        media: { contentType, alt, caption: "Evidence" },
        data: Buffer.alloc(CHUNK_SIZE + 1, 2).toString("base64"),
      });
    }
    expect(ui.query).not.toHaveBeenCalled();
    expect(ui.target("bug.actual.media.0").dataset.ipabKind).toBe("image");
    expect(ui.target("bug.actual.media.1").dataset.ipabKind).toBe("video");
    for (const button of ui.container.querySelectorAll<HTMLButtonElement>(
      "figure button",
    ))
      button.click();
    await vi.waitFor(() => {
      expect(ui.container.querySelector("img")!.alt).toBe("Screenshot");
      expect(ui.container.querySelector("video")!.controls).toBe(true);
    });
    expect(ui.query.mock.calls.every(([name]) => name === "read_media")).toBe(
      true,
    );
    expect(
      ui.query.mock.calls.some(([, input]) => input?.offset === CHUNK_SIZE),
    ).toBe(true);
    expect(createUrl).toHaveBeenCalledTimes(2);
    const image = ui.container.querySelector("img")!;
    ui.session.setCitations({ citations: [{ locator: "bug.actual.media.0" }] });
    expect(ui.container.querySelector("img")).toBe(image);
    image.dispatchEvent(new ui.dom.window.Event("error"));
    expect(ui.target("bug.actual.media.0").textContent).toContain(
      "cannot decode",
    );
    ui.unmount();
    expect(revokeUrl).toHaveBeenCalledWith("blob:test");
    expect(ui.document.querySelector("[data-ipab-selection-host]")).toBeNull();
    expect(ui.close).not.toHaveBeenCalled();
    expect(ui.session.status).toBe("open");
  });

  it("surfaces query and malformed chunk errors and ignores in-flight media after replacement", async () => {
    const ui = await setup();
    const createUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:test");
    await ui.session.apply("attach_media", {
      previous: ui.session.model.bug,
      section: 0,
      media: { contentType: "image/png", alt: "Shot" },
      data: "AQID",
    });
    for (const response of [
      {
        isError: true,
        content: [{ type: "text" as const, text: "Read failed" }],
      },
      {
        content: [],
        structuredContent: { data: "AQ==", size: CHUNK_SIZE + 2 },
      },
      { content: [], structuredContent: { data: "!!!!", size: 3 } },
      { isError: true, content: [{ type: "text" as const, text: " " }] },
    ]) {
      ui.query.mockResolvedValueOnce(response);
      ui.container.querySelector<HTMLButtonElement>("figure button")!.click();
      await vi.waitFor(() => {
        expect(
          ui.document.querySelector<HTMLElement>("#status")!.dataset.error,
        ).toBe("true");
        expect(
          ui.container.querySelector<HTMLButtonElement>("figure button")!
            .disabled,
        ).toBe(false);
      });
    }
    let finish!: (result: {
      content: [];
      structuredContent: { data: string; size: number };
    }) => void;
    ui.query.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    ui.container.querySelector<HTMLButtonElement>("figure button")!.click();
    await ui.session.loadBundle(ui.original.bundle.cid, { force: true });
    finish({ content: [], structuredContent: { data: "AQID", size: 3 } });
    await Promise.resolve();
    expect(createUrl).not.toHaveBeenCalled();
    expect(ui.container.querySelector("figure")).toBeNull();
  });

  it("boots a read-only Viewer and rejects missing roots", async () => {
    const dom = new JSDOM(html);
    try {
      await startBugViewer(dom.window.document);
      expect(bootViewer).toHaveBeenCalledWith(
        expect.objectContaining({
          appInfo: { name: "ipab-bug-viewer", version: "1.0.0" },
          mount: mountBug,
        }),
      );
      dom.window.document.getElementById("app")!.remove();
      await expect(startBugViewer(dom.window.document)).rejects.toThrow(
        "Missing Bug Viewer root",
      );
    } finally {
      dom.window.close();
    }
  });

  it("reports browser handshake failures instead of showing a ready viewer", async () => {
    for (const failure of [new Error("Handshake failed"), "unavailable"]) {
      const dom = new JSDOM(html);
      vi.stubGlobal("document", dom.window.document);
      vi.mocked(bootViewer).mockRejectedValueOnce(failure);
      try {
        vi.resetModules();
        await import("../src/browser.js");
        await vi.waitFor(() => {
          expect(
            dom.window.document.querySelector<HTMLElement>("#status")!.dataset
              .error,
          ).toBe("true");
        });
        expect(dom.window.document.querySelector("#status")!.textContent).toBe(
          failure instanceof Error
            ? failure.message
            : "Could not connect to Bug Viewer.",
        );
      } finally {
        dom.window.close();
        vi.unstubAllGlobals();
      }
    }
  });
});
