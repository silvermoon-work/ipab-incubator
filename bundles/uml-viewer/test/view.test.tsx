// @vitest-environment jsdom
import {
  bootViewerView,
  type McpAppHostContext,
  type ViewerViewRuntime,
  type ViewerViewState,
} from "@ipab/open-sdk/viewer/view";
import type * as OpenSdkViewerView from "@ipab/open-sdk/viewer/view";
import {
  createOrderCheckoutSampleDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@ipab/open-sdk/viewer/view", async (original) => ({
  ...(await original<typeof OpenSdkViewerView>()),
  bootViewerView: vi.fn(),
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

function createMockViewerRuntime(
  doc: UmlDocument,
): ViewerViewRuntime<UmlDocument> {
  const state: ViewerViewState<UmlDocument> = {
    model: doc,
    meta: {
      status: "open",
      bundle: {
        cid: "bafy-viewer-cid",
        typeCid: "bafy-uml-type",
        title: doc.title,
      },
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
    close: vi.fn(() => Promise.resolve()),
  };
}

describe("UML Viewer browser entry", { tags: ["mock"] }, () => {
  it("mounts UmlStudioApp in strictly read-only viewer mode and unmounts cleanly", async () => {
    const { mountUmlViewer, startUmlViewer } =
      await import("../src/view/main.js");

    const container = document.createElement("div");
    container.id = "app";
    document.body.append(container);

    const runtime = createMockViewerRuntime(
      createOrderCheckoutSampleDocument(),
    );
    let unmount!: () => void;
    act(() => {
      unmount = mountUmlViewer(container, runtime);
    });

    expect(container.textContent).toContain("Order Checkout System");
    expect(container.textContent).toContain("View");
    expect(container.querySelector('[data-mode="viewer"]')).not.toBeNull();
    // No Save or Import Mermaid buttons in viewer mode
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.some((b) => b.textContent.includes("Save"))).toBe(false);
    expect(
      container.querySelector('button[aria-label="Import Mermaid"]'),
    ).toBeNull();

    act(() => {
      unmount();
    });
    expect(container.innerHTML).toBe("");

    // Verify startUmlViewer wires bootViewerView
    vi.mocked(bootViewerView).mockResolvedValue({ dispose: vi.fn() });
    await startUmlViewer(document);
    expect(bootViewerView).toHaveBeenCalledWith({
      appInfo: { name: "ipab-uml-viewer", version: "1.0.0" },
      container,
      mount: mountUmlViewer,
    });
  });

  it("throws when #app container is missing", async () => {
    const { startUmlViewer } = await import("../src/view/main.js");
    await expect(startUmlViewer(document)).rejects.toThrow(
      "Missing viewer root element: #app",
    );
  });

  it.each([new Error("Boot failed"), "non-error boot failure"])(
    "auto-boots when #app exists and surfaces boot errors (%j)",
    async (failure) => {
      const container = document.createElement("div");
      container.id = "app";
      document.body.append(container);
      vi.mocked(bootViewerView).mockRejectedValue(failure);

      await import("../src/view/main.js");
      await vi.waitFor(() => {
        expect(container.textContent).toBe(
          failure instanceof Error ? failure.message : String(failure),
        );
      });
    },
  );
});
