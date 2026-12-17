// @vitest-environment jsdom
import {
  createOrderCheckoutSampleDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import {
  bootViewer,
  type McpAppHostContext,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type * as ViewerSdkView from "@ipab/viewer-sdk/view";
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
  Element.prototype.scrollIntoView = vi.fn();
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

function createMockViewerRuntime(doc: UmlDocument) {
  let state: ViewerSessionState<UmlDocument> = {
    model: doc,
    meta: {
      revision: 0,
      confirmedCid: "bafy-viewer-cid",
      dirty: false,
      readOnly: false,
      status: "open",
      bundle: {
        cid: "bafy-viewer-cid",
        typeCid: "bafy-uml-type-cid",
        title: doc.title,
      },
      target: null,
      pendingDraft: null,
      citations: null,
    },
  };
  const listeners = new Set<(next: ViewerSessionState<UmlDocument>) => void>();
  const hostContext: McpAppHostContext = { theme: "light" };
  const scheduleModelContext = vi.fn(() => Promise.resolve());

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
    sendMessage: vi.fn(() => Promise.resolve()),
    createEmbeddedSessionHostBridge: () => {
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query: vi.fn(() => Promise.resolve({ content: [] })),
    setViewState: vi.fn(() => Promise.resolve(state)),
    close: vi.fn(() => Promise.resolve()),
  };

  return {
    runtime,
    scheduleModelContext,
    emit: (next: ViewerSessionState<UmlDocument>) => {
      state = next;
      for (const listener of listeners) {
        listener(next);
      }
    },
  };
}

describe("UML Viewer browser entry", { tags: ["mock"] }, () => {
  it("mounts read-only UmlStudioApp with revision/dirty/confirmedCid status, no browser edit/save controls, and bidirectional citations", async () => {
    const { mountUmlViewer, startUmlViewer } =
      await import("../src/view/main.js");

    const container = document.createElement("div");
    container.id = "app";
    document.body.append(container);

    const doc = createOrderCheckoutSampleDocument();
    const { runtime, scheduleModelContext, emit } =
      createMockViewerRuntime(doc);
    let unmount!: () => void;
    act(() => {
      unmount = mountUmlViewer(container, runtime);
    });

    // Read-only viewer mode without manual edit or save buttons
    expect(container.textContent).toContain("Order Checkout System");
    expect(container.textContent).toContain(
      "revision: 0 · dirty: false · confirmedCid: bafy-viewer-cid",
    );
    expect(container.querySelector('[data-mode="viewer"]')).not.toBeNull();
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.some((b) => /\bSave\b/i.test(b.textContent))).toBe(false);
    expect(
      container.querySelector('button[aria-label="Import Mermaid"]'),
    ).toBeNull();

    // Agent-driven state update reflects revision/dirty/confirmedCid and set_citations directive
    const pendingLocator = "uml/view/view-order-state/state/pending";
    const msgLocator =
      "uml/view/view-checkout-seq/message/msg-authorize-payment";
    act(() => {
      emit({
        model: doc,
        meta: {
          ...runtime.current.meta,
          revision: 2,
          dirty: true,
          confirmedCid: "bafy-confirmed-v2",
          citations: {
            seq: 1,
            citations: [
              { locator: pendingLocator, ref: 1, label: "Pending" },
              { locator: msgLocator, ref: 2, label: "authorizePayment()" },
            ],
            panelOpen: true,
            picking: true,
            focus: 2,
            scroll: false,
          },
        },
      });
    });

    expect(container.textContent).toContain(
      "revision: 2 · dirty: true · confirmedCid: bafy-confirmed-v2",
    );
    expect(
      container
        .querySelector('[data-mode="viewer"]')
        ?.getAttribute("data-active-view"),
    ).toBe("view-checkout-seq");
    expect(
      container.querySelector(
        `[data-ipab-target="${msgLocator}"][data-cited="true"]`,
      ),
    ).not.toBeNull();
    const shadowText = [...document.body.querySelectorAll("*")]
      .map((el) => el.shadowRoot?.textContent ?? "")
      .join("\n");
    expect(shadowText).toContain("[1]");
    expect(shadowText).toContain("[2]");

    // Browser click in picking mode toggles citation and syncs model context
    scheduleModelContext.mockClear();
    const targetEl = container.querySelector<HTMLElement>(
      `[data-ipab-target="${pendingLocator}"]`,
    );
    expect(targetEl).not.toBeNull();
    act(() => {
      targetEl!.click();
    });
    expect(scheduleModelContext).toHaveBeenCalled();

    act(() => {
      unmount();
    });
    expect(container.innerHTML).toBe("");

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

  it.each([new Error("Viewer boot failed"), "non-error viewer boot failure"])(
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
