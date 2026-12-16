// @vitest-environment jsdom
import {
  bootEditorView,
  type EditorViewRuntime,
  type McpAppHostContext,
  type OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import type * as OpenSdkEditorView from "@ipab/open-sdk/editor/view";
import {
  createOrderCheckoutSampleDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@ipab/open-sdk/editor/view", async (original) => ({
  ...(await original<typeof OpenSdkEditorView>()),
  bootEditorView: vi.fn(),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
    globalThis.DOMMatrixReadOnly = class DOMMatrixReadOnly {
      m11 = 1;
      m22 = 1;
    } as unknown as typeof DOMMatrixReadOnly;
  }
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    value: 960,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    value: 640,
  });
  HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 960,
    bottom: 640,
    width: 960,
    height: 640,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.resetModules();
});

function createMockEditorRuntime(
  doc: UmlDocument,
): EditorViewRuntime<UmlDocument> {
  const state: OpenSessionViewState<UmlDocument> = {
    model: doc,
    meta: {
      revision: 0,
      confirmedCid: "bafy-editor-cid",
      dirty: false,
      readOnly: false,
      status: "open",
      target: null,
      pendingDraft: null,
    },
  };
  const hostContext: McpAppHostContext = { theme: "light" };
  return {
    get current() {
      return state;
    },
    get hostContext() {
      return hostContext;
    },
    subscribe: () => () => {},
    subscribeHostContext: () => () => {},
    scheduleModelContext: vi.fn(() => Promise.resolve()),
    createEmbeddedSessionHostBridge: () => {
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query: vi.fn(() => Promise.resolve({ content: [] })),
    apply: vi.fn(() => Promise.resolve({ content: [] })),
    save: vi.fn(() =>
      Promise.resolve({
        status: "unchanged" as const,
        bundleCid: "bafy-editor-cid",
        revision: 0,
        uri: null,
      }),
    ),
    close: vi.fn(() => Promise.resolve()),
  };
}

describe("UML Editor browser entry", { tags: ["mock"] }, () => {
  it("mounts UmlStudioApp in writable editor mode and unmounts cleanly", async () => {
    const { mountUmlEditor, startUmlEditor } =
      await import("../src/view/main.js");

    const container = document.createElement("div");
    container.id = "app";
    document.body.append(container);

    const runtime = createMockEditorRuntime(
      createOrderCheckoutSampleDocument(),
    );
    let unmount!: () => void;
    act(() => {
      unmount = mountUmlEditor(container, runtime);
    });

    expect(container.textContent).toContain("Order Checkout System");
    expect(container.textContent).toContain("r0");
    expect(container.querySelector('[data-mode="editor"]')).not.toBeNull();
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.some((b) => b.textContent.includes("Save"))).toBe(true);
    expect(
      container.querySelector('button[aria-label="Import Mermaid"]'),
    ).not.toBeNull();

    act(() => {
      unmount();
    });
    expect(container.innerHTML).toBe("");

    vi.mocked(bootEditorView).mockResolvedValue({ dispose: vi.fn() });
    await startUmlEditor(document);
    expect(bootEditorView).toHaveBeenCalledWith({
      appInfo: { name: "ipab-uml-editor", version: "1.0.0" },
      container,
      mount: mountUmlEditor,
    });
  });

  it("throws when #app container is missing", async () => {
    const { startUmlEditor } = await import("../src/view/main.js");
    await expect(startUmlEditor(document)).rejects.toThrow(
      "Missing editor root element: #app",
    );
  });

  it.each([new Error("Editor boot failed"), "non-error editor boot failure"])(
    "auto-boots when #app exists and surfaces boot errors (%j)",
    async (failure) => {
      const container = document.createElement("div");
      container.id = "app";
      document.body.append(container);
      vi.mocked(bootEditorView).mockRejectedValue(failure);

      await import("../src/view/main.js");
      await vi.waitFor(() => {
        expect(container.textContent).toBe(
          failure instanceof Error ? failure.message : String(failure),
        );
      });
    },
  );
});
