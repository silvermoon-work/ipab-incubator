// @vitest-environment jsdom
import {
  bootViewer,
  type McpAppHostContext,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type * as ViewerSdkView from "@ipab/viewer-sdk/view";
import {
  createOrderCheckoutSampleDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@ipab/viewer-sdk/view", async (original) => ({
  ...(await original<typeof ViewerSdkView>()),
  bootViewer: vi.fn(),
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
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.resetModules();
});

function createMockViewerRuntime(doc: UmlDocument) {
  let state: ViewerSessionState<UmlDocument> = {
    model: doc,
    meta: {
      revision: 0,
      confirmedCid: "bafy-viewer-cid",
      dirty: false,
      readOnly: true,
      status: "open",
      bundle: {
        cid: "bafy-viewer-cid",
        typeCid: "bafy-uml-type",
        title: doc.title,
      },
      target: null,
      pendingDraft: null,
      citations: null,
    },
  };
  const hostContext: McpAppHostContext = { theme: "light" };
  const listeners = new Set<(next: ViewerSessionState<UmlDocument>) => void>();
  const scheduleModelContext = vi.fn(() => Promise.resolve());
  const sendMessage = vi.fn(() => Promise.resolve());

  const runtime: ViewerRuntime<UmlDocument> = {
    get current() {
      return state;
    },
    get hostContext() {
      return hostContext;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeHostContext: () => () => {},
    scheduleModelContext,
    sendMessage,
    createEmbeddedSessionHostBridge: () => {
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query: vi.fn(() => Promise.resolve({ content: [] })),
    close: vi.fn(() => Promise.resolve()),
  };

  return {
    runtime,
    scheduleModelContext,
    sendMessage,
    emit(next: ViewerSessionState<UmlDocument>) {
      state = next;
      for (const listener of listeners) {
        listener(next);
      }
    },
    listenerCount: () => listeners.size,
  };
}

describe("UML Viewer browser entry", { tags: ["mock"] }, () => {
  it("mounts UmlStudioApp in read-only viewer mode, supports bidirectional citations, and unmounts cleanly", async () => {
    const { mountUmlViewer, startUmlViewer } =
      await import("../src/view/main.js");

    const container = document.createElement("div");
    container.id = "app";
    document.body.append(container);

    const doc = createOrderCheckoutSampleDocument();
    const mock = createMockViewerRuntime(doc);
    let unmount!: () => void;
    act(() => {
      unmount = mountUmlViewer(container, mock.runtime);
    });

    expect(container.textContent).toContain("Order Checkout System");
    expect(container.textContent).toContain("View");
    expect(container.querySelector('[data-mode="viewer"]')).not.toBeNull();
    expect(
      container.querySelector("[data-session-status]")?.textContent,
    ).toContain("revision: 0 · dirty: false · confirmedCid: bafy-viewer-cid");

    // No Save or Import Mermaid buttons in viewer mode
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.some((b) => b.textContent.includes("Save"))).toBe(false);
    expect(
      container.querySelector('button[aria-label="Import Mermaid"]'),
    ).toBeNull();

    // Agent -> View: push a set_citations directive targeting a sequence message
    const seqLocator =
      "uml/view/view-checkout-seq/message/msg-authorize-payment";
    act(() => {
      mock.emit({
        model: doc,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 1,
            panelOpen: true,
            focus: seqLocator,
            citations: [
              {
                locator: seqLocator,
                label: "authorizePayment(orderId, total)",
                kind: "message",
              },
            ],
          },
        },
      });
    });

    expect(
      container
        .querySelector('[data-mode="viewer"]')
        ?.getAttribute("data-active-view"),
    ).toBe("view-checkout-seq");
    expect(
      container
        .querySelector(`[data-ipab-target="${seqLocator}"]`)
        ?.getAttribute("data-cited"),
    ).toBe("true");
    // Outbound View -> Agent model context sync includes citations snapshot
    expect(mock.scheduleModelContext).toHaveBeenCalled();

    act(() => {
      unmount();
    });
    expect(container.innerHTML).toBe("");
    expect(mock.listenerCount()).toBe(0);

    // Verify startUmlViewer wires bootViewer
    vi.mocked(bootViewer).mockResolvedValue({ dispose: vi.fn() });
    await startUmlViewer(document);
    expect(bootViewer).toHaveBeenCalledWith({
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
      vi.mocked(bootViewer).mockRejectedValue(failure);

      await import("../src/view/main.js");
      await vi.waitFor(() => {
        expect(container.textContent).toBe(
          failure instanceof Error ? failure.message : String(failure),
        );
      });
    },
  );
});
