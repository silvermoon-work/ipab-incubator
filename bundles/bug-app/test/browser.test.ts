import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootEditorView,
  type EditorViewRuntime,
  type OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import type * as OpenSdkEditorView from "@ipab/open-sdk/editor/view";
import type { BugModel } from "../src/model.js";
import { mountBug, startBugEditor } from "../src/browser.js";
import { sessionFixture } from "./fixtures.js";

vi.mock("@ipab/open-sdk/editor/view", async (original) => ({
  ...(await original<typeof OpenSdkEditorView>()),
  bootEditorView: vi.fn(),
}));

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function setup() {
  const fixture = await sessionFixture();
  const { session } = fixture;
  const querySpy = vi.fn((name: string, input?: Record<string, unknown>) =>
    session.query(name, input ?? {}),
  );
  const applySpy = vi.fn(
    async (operator: string, input: Record<string, unknown>) =>
      (await session.apply(operator, input)).result,
  );
  const saveSpy = vi.fn<EditorViewRuntime<BugModel>["save"]>((options) =>
    session.save(options),
  );
  const closeSpy = vi.fn<EditorViewRuntime<BugModel>["close"]>(async () => {
    await session.close();
  });
  const listeners = new Set<(state: OpenSessionViewState<BugModel>) => void>();
  const unsubSession = session.subscribe((next) => {
    for (const listener of listeners) listener(next);
  });
  const runtime: EditorViewRuntime<BugModel> = {
    get current(): OpenSessionViewState<BugModel> {
      return session.state();
    },
    hostContext: {},
    subscribe: (listener) => {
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
    query: querySpy,
    apply: applySpy,
    save: saveSpy,
    close: closeSpy,
  };
  const dom = new JSDOM(html);
  const document = dom.window.document;
  const confirm = vi.spyOn(dom.window, "confirm").mockReturnValue(true);
  const container = document.getElementById("app")!;
  const unmountView = mountBug(container, runtime, dom.window);
  const unmount = () => {
    unmountView();
    unsubSession();
  };
  const text = () => document.querySelector("#status")!.textContent;
  const click = (id: string) => {
    document.querySelector<HTMLButtonElement>(`#${id}`)!.click();
  };
  function edit(selector: string, value: string) {
    const input = document.querySelector<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >(selector)!;
    input.value = value;
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  }
  async function settled(message: string) {
    await vi.waitFor(() => {
      expect(
        document.querySelector<HTMLFieldSetElement>("#fields")!.disabled,
      ).toBe(false);
      expect(text()).toContain(message);
    });
  }
  const submit = () =>
    document
      .querySelector("form")!
      .dispatchEvent(
        new dom.window.Event("submit", { bubbles: true, cancelable: true }),
      );
  async function upload(file: File, selector = "#actual input[type=file]") {
    const input = document.querySelector<HTMLInputElement>(selector)!;
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    await vi.waitFor(() => {
      expect(
        document.querySelector<HTMLFieldSetElement>("#fields")!.disabled,
      ).toBe(false);
    });
  }
  return {
    ...fixture,
    dom,
    document,
    confirm,
    unmount,
    runtime,
    querySpy,
    applySpy,
    saveSpy,
    closeSpy,
    text,
    click,
    edit,
    settled,
    submit,
    upload,
    notifyEnded() {
      const closed = session.state();
      for (const listener of listeners) {
        listener({ ...closed, meta: { ...closed.meta, status: "closed" } });
      }
    },
  };
}

describe("Bug desk editing", { tags: ["mock"] }, () => {
  it("unmounts cleanly without closing the shared session", async () => {
    const ui = await setup();
    try {
      ui.unmount();
      expect(ui.session.status).toBe("open");
      expect(ui.submitted).toHaveLength(0);
    } finally {
      ui.dom.window.close();
    }
  });

  it("edits all metadata and sections, preserves choices across step changes, saves, and handles conflicts", async () => {
    const ui = await setup();
    try {
      ui.edit("#title", "Mobile report");
      ui.edit("#product", "IPAB");
      ui.edit("#product-version", "rc.7");
      ui.edit("#priority", "P1");
      ui.edit("#severity", "critical");
      ui.edit("#environment", "Mobile Chrome");
      ui.edit("#expected textarea", "Expected on mobile");
      ui.edit("#actual textarea", "Actual on mobile");
      ui.click("add-step");
      expect(
        ui.document.querySelector<HTMLSelectElement>("#priority")!.value,
      ).toBe("P1");
      ui.edit("#steps li:last-child textarea", "Third action");
      ui.click("save");
      await ui.settled("Checkpoint saved");
      expect(ui.session.model.bug).toMatchObject({
        title: "Mobile report",
        product: { name: "IPAB", version: "rc.7" },
        priority: "P1",
        severity: "critical",
        environment: "Mobile Chrome",
        expected: { text: "Expected on mobile" },
        actual: { text: "Actual on mobile" },
      });
      expect(ui.session.model.bug.reproSteps).toHaveLength(3);
      expect(
        ui.document.querySelector<HTMLElement>("#saved-label")!.hidden,
      ).toBe(false);

      // Unchanged save
      ui.click("save");
      await ui.settled("No changes to save.");

      // Target URI save and CAS conflict messages
      ui.saveSpy.mockResolvedValueOnce({
        status: "saved",
        bundleCid: "bafy-target",
        revision: 1,
        uri: "ipab://local/bugs/1",
      });
      ui.click("save");
      await ui.settled("Saved to ipab://local/bugs/1.");

      ui.saveSpy.mockResolvedValueOnce({
        status: "conflict",
        uri: "ipab://local/bugs/1",
        baseCid: "bafy-a",
        localCid: "bafy-b",
        remoteCid: null,
        revision: 1,
      });
      ui.click("save");
      await ui.settled("Save conflict");

      const step = ui.document.querySelector("#steps li:last-child")!;
      [...step.querySelectorAll("button")]
        .find((button) => button.textContent === "Remove step")!
        .click();
      ui.submit();
      await ui.settled("Changes applied");
      expect(ui.session.model.bug.reproSteps).toHaveLength(2);
      ui.click("reload");
      await ui.settled("Loaded");
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("syncs clean remote updates, preserves dirty local edits on conflict, requires confirmed reload, and saves before close", async () => {
    const ui = await setup();
    try {
      // Remote update while clean auto-syncs
      const initial = ui.session.model.bug;
      await ui.session.apply("update_bug", {
        previous: initial,
        bug: { ...initial, title: "Clean remote sync" },
      });
      expect(ui.document.querySelector<HTMLInputElement>("#title")!.value).toBe(
        "Clean remote sync",
      );

      // Dirty local edit preserved when Agent changes shared model
      ui.edit("#title", "Local edit");
      const previous = ui.session.model.bug;
      await ui.session.apply("update_bug", {
        previous,
        bug: { ...previous, title: "Another tab" },
      });
      expect(ui.text()).toContain("local edits are preserved");
      expect(ui.document.querySelector<HTMLInputElement>("#title")!.value).toBe(
        "Local edit",
      );

      ui.submit();
      await ui.settled("another tab");
      ui.confirm.mockReturnValueOnce(false);
      ui.click("reload");
      await ui.settled("another tab");
      expect(ui.document.querySelector<HTMLInputElement>("#title")!.value).toBe(
        "Local edit",
      );
      ui.click("reload");
      await ui.settled("Loaded");
      expect(ui.document.querySelector<HTMLInputElement>("#title")!.value).toBe(
        "Another tab",
      );

      ui.edit("#title", "Final title");
      ui.click("save");
      await ui.settled("Checkpoint saved");
      ui.click("close");
      await vi.waitFor(() => {
        expect(ui.text()).toContain("Session closed");
      });
      expect(ui.session.model.bug.title).toBe("Final title");
      expect(ui.submitted).toHaveLength(1);
      expect(
        ui.document.querySelector<HTMLFieldSetElement>("#fields")!.disabled,
      ).toBe(true);
      ui.click("save");
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("handles optional product fields, validation failures, and confirmed unsaved close", async () => {
    const ui = await setup();
    try {
      ui.edit("#product", "");
      ui.submit();
      await ui.settled("product name");
      ui.edit("#product-version", "");
      ui.edit("#priority", "");
      ui.edit("#severity", "");
      ui.edit("#environment", "");
      ui.submit();
      await ui.settled("Changes applied");
      expect(ui.session.model.bug.product).toBeUndefined();
      expect(ui.session.model.bug.priority).toBeUndefined();
      ui.edit("#title", "  ");
      ui.submit();
      await ui.settled("pattern");
      ui.edit("#title", "Recovered title");
      ui.submit();
      await ui.settled("Changes applied");
      ui.confirm.mockReturnValueOnce(false);
      ui.click("close");
      await ui.settled("Changes applied");
      ui.click("close");
      await vi.waitFor(() => {
        expect(ui.text()).toContain("Session closed");
      });
      // Unsaved edits are not submitted; original inputCid is submitted
      expect(ui.submitted).toEqual([ui.original.bundle.cid]);
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("uploads image/video evidence, edits descriptions, previews chunks, surfaces decode errors and removes attachments", async () => {
    const ui = await setup();
    const createUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:bug-media");
    const revokeUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    try {
      await ui.upload(
        new File([new Uint8Array([1, 2, 3])], "screenshot.png", {
          type: "image/png",
        }),
      );
      expect(ui.text()).toContain("Attachment added");
      const preview = ui.document.querySelector<HTMLButtonElement>(
        "#actual .media button",
      )!;
      preview.click();
      await vi.waitFor(() => {
        expect(ui.document.querySelector("#actual img")).not.toBeNull();
      });
      expect(ui.document.querySelector("img")!.alt).toBe("screenshot.png");
      expect(createUrl).toHaveBeenCalled();
      ui.edit("#actual figure label input", "The failure after submit");
      ui.edit(
        "#actual figure label:nth-of-type(2) input",
        "Captured on Windows",
      );
      ui.submit();
      await ui.settled("Changes applied");
      await ui.upload(
        new File([new Uint8Array([4])], "recording.webm", {
          type: "video/webm",
        }),
        "#expected input[type=file]",
      );
      const videoPreview = ui.document.querySelector<HTMLButtonElement>(
        "#expected .media button",
      )!;
      videoPreview.click();
      await vi.waitFor(() => {
        expect(ui.document.querySelector("video")).not.toBeNull();
      });
      expect(ui.document.querySelector("video")!.controls).toBe(true);
      ui.document
        .querySelector("video")!
        .dispatchEvent(new ui.dom.window.Event("error"));
      expect(
        ui.document.querySelector("#expected .media")!.textContent,
      ).toContain("cannot decode");
      const remove = [
        ...ui.document.querySelectorAll<HTMLButtonElement>(
          "#actual figure button",
        ),
      ].find((button) => button.textContent === "Remove attachment")!;
      remove.click();
      ui.submit();
      await ui.settled("Changes applied");
      expect(ui.session.model.bug.actual.media).toEqual([]);
      expect(ui.session.model.bug.expected.media).toHaveLength(1);
      expect(revokeUrl).toHaveBeenCalled();
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("rejects unsupported, empty and oversized files and reports failed media reads with retry", async () => {
    const ui = await setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:retry");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    try {
      for (const file of [
        new File(["svg"], "x.svg", { type: "image/svg+xml" }),
        new File([], "x.png", { type: "image/png" }),
      ]) {
        await ui.upload(file);
        expect(
          ui.document.querySelector<HTMLElement>("#status")!.dataset.error,
        ).toBe("true");
      }
      const oversized = new File(["x"], "large.mp4", { type: "video/mp4" });
      Object.defineProperty(oversized, "size", { value: 32 * 1024 * 1024 + 1 });
      await ui.upload(oversized);
      expect(ui.text()).toContain("32 MiB");

      await ui.upload(new File(["x"], "image.png", { type: "image/png" }));
      ui.querySpy.mockRejectedValueOnce(new Error("Media read interrupted"));
      ui.document
        .querySelector<HTMLButtonElement>("#actual .media button")!
        .click();
      await vi.waitFor(() => {
        expect(ui.text()).toContain("Media read interrupted");
      });
      ui.querySpy.mockResolvedValueOnce({
        content: [],
        structuredContent: { data: "", size: 1 },
      });
      ui.document
        .querySelector<HTMLButtonElement>("#actual .media button")!
        .click();
      await vi.waitFor(() => {
        expect(ui.text()).toContain("Invalid media chunk");
      });
      ui.document
        .querySelector<HTMLButtonElement>("#actual .media button")!
        .click();
      await vi.waitFor(() => {
        expect(ui.document.querySelector("#actual img")).not.toBeNull();
      });

      // Remote close disables form
      await ui.session.close();
      ui.notifyEnded();
      expect(
        ui.document.querySelector<HTMLFieldSetElement>("#fields")!.disabled,
      ).toBe(true);
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("surfaces MCP isError tool results on apply and query without discarding local edits", async () => {
    const ui = await setup();
    try {
      const originalTitle = ui.session.model.bug.title;
      ui.edit("#title", "Unsaved local title");
      ui.applySpy.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "Bug version conflict on update." }],
      });
      ui.submit();
      await ui.settled("Bug version conflict on update.");
      expect(
        ui.document.querySelector<HTMLElement>("#status")!.dataset.error,
      ).toBe("true");
      expect(ui.document.querySelector<HTMLInputElement>("#title")!.value).toBe(
        "Unsaved local title",
      );
      expect(ui.session.model.bug.title).toBe(originalTitle);
      // Local draft remains dirty (reload asks for confirmation)
      ui.confirm.mockReturnValueOnce(false);
      ui.click("reload");
      await ui.settled("Bug version conflict on update.");
      expect(ui.confirm).toHaveBeenCalled();

      // Reload clean, then test attach_media isError with empty content fallback
      ui.confirm.mockReturnValueOnce(true);
      ui.click("reload");
      await ui.settled("Loaded");
      ui.applySpy.mockResolvedValueOnce({
        isError: true,
        content: [],
      });
      await ui.upload(
        new File([new Uint8Array([1, 2])], "fail.png", { type: "image/png" }),
      );
      expect(ui.text()).toContain("Could not attach media.");
      expect(
        ui.document.querySelector<HTMLElement>("#status")!.dataset.error,
      ).toBe("true");

      // Attach real media, then test read_media isError text surfacing
      await ui.upload(
        new File([new Uint8Array([3, 4])], "ok.png", { type: "image/png" }),
      );
      expect(ui.text()).toContain("Attachment added");
      ui.querySpy.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "Attachment blob unavailable." }],
      });
      const loadButton = ui.document.querySelector<HTMLButtonElement>(
        "#actual .media button",
      )!;
      loadButton.click();
      await vi.waitFor(() => {
        expect(ui.text()).toContain("Attachment blob unavailable.");
      });
      expect(
        ui.document.querySelector<HTMLElement>("#status")!.dataset.error,
      ).toBe("true");
      expect(loadButton.disabled).toBe(false);
    } finally {
      ui.unmount();
      ui.dom.window.close();
    }
  });

  it("boots via bootEditorView, rejects missing root, and surfaces auto-boot errors", async () => {
    const dom = new JSDOM(html);
    try {
      const dispose = vi.fn();
      vi.mocked(bootEditorView).mockResolvedValueOnce({ dispose });
      const handle = await startBugEditor(dom.window.document);
      expect(bootEditorView).toHaveBeenCalledWith(
        expect.objectContaining({
          appInfo: { name: "ipab-bug-editor", version: "1.0.0" },
          mount: mountBug,
        }),
      );
      handle.dispose();
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      dom.window.close();
    }

    const emptyDom = new JSDOM("<!doctype html><body></body>");
    try {
      await expect(startBugEditor(emptyDom.window.document)).rejects.toThrow(
        "Missing Bug editor root element",
      );
    } finally {
      emptyDom.window.close();
    }

    const errorDom = new JSDOM(html);
    vi.stubGlobal("document", errorDom.window.document);
    vi.mocked(bootEditorView).mockRejectedValueOnce(new Error("Host offline"));
    try {
      vi.resetModules();
      await import("../src/browser.js");
      await vi.waitFor(() => {
        expect(
          errorDom.window.document.querySelector("#status")?.textContent,
        ).toContain("Host offline");
      });
    } finally {
      vi.unstubAllGlobals();
      errorDom.window.close();
    }
  });
});
