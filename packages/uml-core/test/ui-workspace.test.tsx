// @vitest-environment jsdom
import type {
  EditorViewRuntime,
  McpAppHostContext,
  McpAppModelContextParams,
  OpenSaveResult,
  OpenSessionViewState,
  ViewerViewRuntime,
  ViewerViewState,
} from "@ipab/open-sdk/editor/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  autoLayoutStateView,
  buildSelectionModelContext,
  createOrderCheckoutSampleDocument,
  deleteFragment,
  deleteMessage,
  deleteNote,
  deleteParticipant,
  deleteState,
  deleteStateInvariant,
  deleteTransition,
  importMermaidIntoDocument,
  reorderMessages,
  reorderParticipants,
  updateStateLayout,
  upsertFragment,
  upsertMessage,
  upsertNote,
  upsertParticipant,
  upsertState,
  upsertStateInvariant,
  upsertTransition,
  type SelectionModelContextPayload,
  type UmlDocument,
} from "../src/index.js";
import {
  createTranslator,
  resolveLocale,
  UmlStudioApp,
} from "../src/ui/index.js";

// Enable React 19 act environment in jsdom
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
      m22 = 1;
      m11 = 1;
    } as unknown as typeof DOMMatrixReadOnly;
  }
  // Provide non-zero container dimensions for React Flow in jsdom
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
  HTMLAnchorElement.prototype.click = vi.fn();
  if (typeof URL.createObjectURL !== "function") {
    URL.createObjectURL = vi.fn(() => "blob:uml-test");
  }
  if (typeof URL.revokeObjectURL !== "function") {
    URL.revokeObjectURL = vi.fn();
  }
});

async function flushAct(fn: () => void): Promise<void> {
  await act(async () => {
    fn();
    await Promise.resolve();
  });
}

function setControlValue(
  el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  val: string,
): void {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  act(() => {
    const desc = Object.getOwnPropertyDescriptor(proto, "value") as {
      set?: (this: HTMLElement, v: string) => void;
    };
    desc.set?.call(el, val);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function createMockViewerRuntime(doc: UmlDocument) {
  const stateListeners = new Set<(s: ViewerViewState<UmlDocument>) => void>();
  const hostListeners = new Set<(c: McpAppHostContext) => void>();
  const state: ViewerViewState<UmlDocument> = {
    model: doc,
    meta: {
      status: "open",
      bundle: { cid: "bafyreiexampleviewer12345", typeCid: "bafytype" },
    },
  };
  let hostCtx: McpAppHostContext = { theme: "light" };

  const scheduleModelContext = vi.fn(
    (
      ...args: [
        McpAppModelContextParams | null,
        { readonly debounceMs?: number }?,
      ]
    ) => {
      void args;
      return Promise.resolve();
    },
  );
  const close = vi.fn(() => Promise.resolve());
  const query = vi.fn(() => Promise.resolve({ content: [] }));

  const runtime: ViewerViewRuntime<UmlDocument> = {
    get current() {
      return state;
    },
    get hostContext() {
      return hostCtx;
    },
    subscribe(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    subscribeHostContext(listener) {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    scheduleModelContext,
    createEmbeddedSessionHostBridge: () => {
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query,
    close,
  };

  return {
    runtime,
    scheduleModelContext,
    close,
    stateListeners,
    hostListeners,
    emitHostContext(next: McpAppHostContext) {
      hostCtx = next;
      for (const l of hostListeners) l(next);
    },
  };
}

function createMockEditorRuntime(
  initialDoc: UmlDocument,
  saveResult: OpenSaveResult = {
    status: "saved",
    bundleCid: "bafyreisavedcheckpoint999",
    revision: 2,
    uri: null,
  },
) {
  const stateListeners = new Set<
    (s: OpenSessionViewState<UmlDocument>) => void
  >();
  const hostListeners = new Set<(c: McpAppHostContext) => void>();
  let state: OpenSessionViewState<UmlDocument> = {
    model: initialDoc,
    meta: {
      revision: 1,
      confirmedCid: "bafyreiconfirmed000",
      dirty: false,
      readOnly: false,
      status: "open",
      target: null,
      pendingDraft: null,
    },
  };
  let hostCtx: McpAppHostContext = { theme: "light" };
  let nextSaveResult: OpenSaveResult = saveResult;

  const scheduleModelContext = vi.fn(
    (
      ...args: [
        McpAppModelContextParams | null,
        { readonly debounceMs?: number }?,
      ]
    ) => {
      void args;
      return Promise.resolve();
    },
  );
  const close = vi.fn(() => Promise.resolve());
  const query = vi.fn(() => Promise.resolve({ content: [] }));

  const apply = vi.fn(
    async (operator: string, input: Record<string, unknown>) => {
      const inp = input;
      let nextModel = state.model;
      switch (operator) {
        case "auto_layout_state_view":
          nextModel = await autoLayoutStateView(
            nextModel,
            inp as Parameters<typeof autoLayoutStateView>[1],
          );
          break;
        case "update_state_layout":
          nextModel = updateStateLayout(
            nextModel,
            inp as Parameters<typeof updateStateLayout>[1],
          );
          break;
        case "upsert_state":
          nextModel = upsertState(
            nextModel,
            inp as Parameters<typeof upsertState>[1],
          );
          break;
        case "delete_state":
          nextModel = deleteState(
            nextModel,
            inp as Parameters<typeof deleteState>[1],
          );
          break;
        case "upsert_transition":
          nextModel = upsertTransition(
            nextModel,
            inp as Parameters<typeof upsertTransition>[1],
          );
          break;
        case "delete_transition":
          nextModel = deleteTransition(
            nextModel,
            inp as Parameters<typeof deleteTransition>[1],
          );
          break;
        case "reorder_participants":
          nextModel = reorderParticipants(
            nextModel,
            inp as Parameters<typeof reorderParticipants>[1],
          );
          break;
        case "upsert_participant":
          nextModel = upsertParticipant(
            nextModel,
            inp as Parameters<typeof upsertParticipant>[1],
          );
          break;
        case "delete_participant":
          nextModel = deleteParticipant(
            nextModel,
            inp as Parameters<typeof deleteParticipant>[1],
          );
          break;
        case "reorder_messages":
          nextModel = reorderMessages(
            nextModel,
            inp as Parameters<typeof reorderMessages>[1],
          );
          break;
        case "upsert_message":
          nextModel = upsertMessage(
            nextModel,
            inp as Parameters<typeof upsertMessage>[1],
          );
          break;
        case "delete_message":
          nextModel = deleteMessage(
            nextModel,
            inp as Parameters<typeof deleteMessage>[1],
          );
          break;
        case "upsert_fragment":
          nextModel = upsertFragment(
            nextModel,
            inp as Parameters<typeof upsertFragment>[1],
          );
          break;
        case "delete_fragment":
          nextModel = deleteFragment(
            nextModel,
            inp as Parameters<typeof deleteFragment>[1],
          );
          break;
        case "upsert_state_invariant":
          nextModel = upsertStateInvariant(
            nextModel,
            inp as Parameters<typeof upsertStateInvariant>[1],
          );
          break;
        case "delete_state_invariant":
          nextModel = deleteStateInvariant(
            nextModel,
            inp as Parameters<typeof deleteStateInvariant>[1],
          );
          break;
        case "upsert_note":
          nextModel = upsertNote(
            nextModel,
            inp as Parameters<typeof upsertNote>[1],
          );
          break;
        case "delete_note":
          nextModel = deleteNote(
            nextModel,
            inp as Parameters<typeof deleteNote>[1],
          );
          break;
        case "import_mermaid": {
          const res = await importMermaidIntoDocument(
            nextModel,
            inp as Parameters<typeof importMermaidIntoDocument>[1],
          );
          nextModel = res.document;
          break;
        }
        default:
          throw new Error(`Unknown operator ${operator}`);
      }
      state = {
        model: nextModel,
        meta: {
          ...state.meta,
          revision: state.meta.revision + 1,
          dirty: true,
        },
      };
      for (const l of stateListeners) l(state);
      return { content: [] };
    },
  );

  const save = vi.fn(() => Promise.resolve(nextSaveResult));

  const runtime: EditorViewRuntime<UmlDocument> = {
    get current() {
      return state;
    },
    get hostContext() {
      return hostCtx;
    },
    subscribe(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    subscribeHostContext(listener) {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    scheduleModelContext,
    createEmbeddedSessionHostBridge: () => {
      throw new Error("createEmbeddedSessionHostBridge not mocked");
    },
    query,
    close,
    apply,
    save,
  };

  return {
    runtime,
    apply,
    save,
    scheduleModelContext,
    close,
    setSaveResult(res: OpenSaveResult) {
      nextSaveResult = res;
    },
    emitHostContext(next: McpAppHostContext) {
      hostCtx = next;
      for (const l of hostListeners) l(next);
    },
  };
}

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function mountApp(element: React.ReactElement): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  mountedRoot = root;
  mountedContainer = container;
  return container;
}

afterEach(() => {
  if (mountedRoot) {
    act(() => {
      mountedRoot!.unmount();
    });
    mountedRoot = null;
  }
  if (mountedContainer) {
    mountedContainer.remove();
    mountedContainer = null;
  }
});

function clickButtonByText(container: HTMLElement, text: string): void {
  const buttons = [...container.querySelectorAll("button")];
  const btn =
    buttons.find((b) => b.getAttribute("aria-label") === text) ??
    buttons.find((b) => b.textContent.trim() === text) ??
    buttons.find((b) => b.textContent.includes(text));
  if (!btn) {
    throw new Error(`Button matching "${text}" not found.`);
  }
  act(() => {
    btn.click();
  });
}

describe(
  "TC-008: State Diagram canvas in Viewer & Editor modes",
  { tags: ["mock"] },
  () => {
    it("enforces strict read-only boundary in Viewer mode and supports cross-view jump", () => {
      const mock = createMockViewerRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="viewer" runtime={mock.runtime} />,
      );

      expect(
        container.querySelector('button[aria-label="Auto-layout"]'),
      ).toBeNull();
      expect(
        container.querySelector('button[aria-label="Import Mermaid"]'),
      ).toBeNull();
      expect(
        [...container.querySelectorAll("button")].some((b) =>
          b.textContent.includes("Save"),
        ),
      ).toBe(false);
      expect(container.querySelector("form")).toBeNull();

      // Select a state with cross-view link ("confirmed") and jump to Sequence View
      const confirmedBtn = container.querySelector<HTMLButtonElement>(
        'button[data-uml-id="confirmed"]',
      )!;
      act(() => {
        confirmedBtn.click();
      });
      expect(container.textContent).toContain("observedByInvariant");
      clickButtonByText(container, "Open sequence view");
      expect(
        container.querySelector('[data-canvas-kind="sequence"]'),
      ).not.toBeNull();

      // Theme updates via subscribeHostContext: outer shell follows host dark theme,
      // while both Sequence and State canvases keep the light paper surface matching SVG/PNG.
      act(() => {
        mock.emitHostContext({ theme: "dark" });
      });
      expect(
        container.querySelector(".uml-studio")?.getAttribute("data-theme"),
      ).toBe("dark");
      expect(
        container
          .querySelector(".uml-seq-scroll")
          ?.getAttribute("data-canvas-surface"),
      ).toBe("light");
      clickButtonByText(container, "Order Lifecycle");
      expect(
        container
          .querySelector(".uml-flow-wrapper")
          ?.getAttribute("data-canvas-surface"),
      ).toBe("light");
    });

    it("supports Auto-Layout, Alignment, Add State, Inspector editing, Mermaid import, and Save in Editor mode", async () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      // Auto-Layout
      await flushAct(() => {
        clickButtonByText(container, "Auto-layout");
      });
      expect(mock.apply).toHaveBeenCalledWith(
        "auto_layout_state_view",
        expect.objectContaining({ viewId: "view-order-state" }),
      );

      // Alignment
      await flushAct(() => {
        clickButtonByText(container, "Align left");
      });
      expect(mock.apply).toHaveBeenCalledWith(
        "update_state_layout",
        expect.objectContaining({ viewId: "view-order-state" }),
      );

      // Add State
      await flushAct(() => {
        clickButtonByText(container, "Add state");
      });
      expect(mock.apply).toHaveBeenCalledWith(
        "upsert_state",
        expect.objectContaining({ stateMachineId: "order-lifecycle" }),
      );

      // Select state and submit Inspector edit form
      const pendingBtn = container.querySelector<HTMLButtonElement>(
        'button[data-uml-id="pending"]',
      )!;
      act(() => {
        pendingBtn.click();
      });
      const form = container.querySelector("form")!;
      await flushAct(() => {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
      const upsertCall = mock.apply.mock.calls.at(-1)!;
      expect(upsertCall[0]).toBe("upsert_state");
      expect(
        (upsertCall[1] as { stateMachineId: string; state: { id: string } })
          .state.id,
      ).toBe("pending");

      // Export SVG & Mermaid Dialog (Export + Import)
      clickButtonByText(container, "Export SVG");
      expect(container.textContent).toContain("SVG exported");

      clickButtonByText(container, "Export Mermaid");
      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog).not.toBeNull();
      clickButtonByText(dialog, "Copy");
      clickButtonByText(dialog, "Import");

      const sourceArea = dialog.querySelector<HTMLTextAreaElement>(
        "#uml-mermaid-source",
      )!;
      setControlValue(sourceArea, "stateDiagram-v2\n  [*] --> Live");
      await flushAct(() => {
        const importSubmit = dialog.querySelector<HTMLButtonElement>(
          ".uml-modal-footer .uml-btn--primary",
        )!;
        importSubmit.click();
      });
      expect(mock.apply).toHaveBeenCalledWith(
        "import_mermaid",
        expect.objectContaining({ source: "stateDiagram-v2\n  [*] --> Live" }),
      );

      // Save outcomes: saved, unchanged, conflict
      await flushAct(() => {
        clickButtonByText(container, "Save");
      });
      expect(mock.save).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("Saved r2");

      mock.setSaveResult({
        status: "unchanged",
        bundleCid: "bafyreiconfirmed000",
        revision: 2,
        uri: null,
      });
      await flushAct(() => {
        clickButtonByText(container, "Save");
      });
      expect(container.textContent).toContain("No changes");

      mock.setSaveResult({
        status: "conflict",
        uri: "ipab://local/samples/order-checkout",
        baseCid: "bafy1",
        localCid: "bafy2",
        remoteCid: "bafy3",
        revision: 2,
      });
      await flushAct(() => {
        clickButtonByText(container, "Save");
      });
      expect(container.textContent).toContain("Conflict on");
    });
  },
);

describe(
  "TC-009: Sequence Diagram canvas in Viewer & Editor modes",
  { tags: ["mock"] },
  () => {
    it("renders all sequence elements in Viewer mode and jumps cross-view from invariant & message", () => {
      const mock = createMockViewerRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="viewer" runtime={mock.runtime} />,
      );

      clickButtonByText(container, "Checkout & Payment Flow");
      expect(
        container.querySelectorAll('g[data-uml-kind="participant"]').length,
      ).toBe(4);
      expect(
        container.querySelectorAll('g[data-uml-kind="message"]').length,
      ).toBe(8);
      expect(
        container.querySelectorAll('g[data-uml-kind="fragment"]').length,
      ).toBe(2);
      expect(
        container.querySelectorAll('g[data-uml-kind="stateInvariant"]').length,
      ).toBe(2);
      expect(container.querySelectorAll('g[data-uml-kind="note"]').length).toBe(
        1,
      );
      expect(
        container.querySelectorAll('rect[data-uml-kind="activation"]').length,
      ).toBeGreaterThan(0);

      // Click state invariant -> cross-view link -> jump to State View
      const invEl = container.querySelector<SVGGElement>(
        'g[data-uml-id="inv-confirmed"]',
      )!;
      act(() => {
        invEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(container.textContent).toContain("stateInvariantRef");
      clickButtonByText(container, "Open state view");
      expect(
        container.querySelector('[data-canvas-kind="state"]'),
      ).not.toBeNull();
    });

    it("reorders participants and messages and edits message triggersTransition in Editor mode", async () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      clickButtonByText(container, "Checkout & Payment Flow");

      // Select participant and move right
      const partEl = container.querySelector<SVGGElement>(
        'g[data-uml-id="p-customer"]',
      )!;
      act(() => {
        partEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await flushAct(() => {
        clickButtonByText(container, "Move right");
      });
      expect(mock.apply).toHaveBeenCalledWith(
        "reorder_participants",
        expect.objectContaining({
          interactionId: "checkout-payment-flow",
          participantIds: [
            "p-checkout-ui",
            "p-customer",
            "p-order-service",
            "p-payment-gateway",
          ],
        }),
      );

      // Select message, move down, and edit via Inspector
      const msgEl = container.querySelector<SVGGElement>(
        'g[data-uml-id="msg-submit-order"]',
      )!;
      act(() => {
        msgEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await flushAct(() => {
        clickButtonByText(container, "Move down");
      });
      expect(mock.apply).toHaveBeenCalledWith(
        "reorder_messages",
        expect.objectContaining({ interactionId: "checkout-payment-flow" }),
      );

      const form = container.querySelector("form")!;
      await flushAct(() => {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
      const msgCall = mock.apply.mock.calls.at(-1)!;
      expect(msgCall[0]).toBe("upsert_message");
      expect((msgCall[1] as { message: { id: string } }).message.id).toBe(
        "msg-submit-order",
      );

      // Add message & zoom controls (including reset)
      await flushAct(() => {
        clickButtonByText(container, "Add message");
      });
      const zoomIn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Zoom in"]',
      )!;
      const zoomOut = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Zoom out"]',
      )!;
      const zoomReset = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Reset zoom"]',
      )!;
      act(() => {
        zoomIn.click();
        zoomIn.click();
      });
      expect(container.textContent).toContain("120%");
      act(() => {
        zoomReset.click();
      });
      expect(container.textContent).toContain("100%");
      act(() => {
        zoomOut.click();
        zoomIn.click();
      });
      expect(container.textContent).toContain("100%");
    });
  },
);

describe(
  "TC-010 & TC-011: Selection context push, background clear, view switch, and unmount",
  { tags: ["mock"] },
  () => {
    it("pushes structured Backbone + bidirectional crossViewLinks via scheduleModelContext with debounceMs: 150", () => {
      const doc = createOrderCheckoutSampleDocument();

      // Direct unit check on buildSelectionModelContext
      const directMsgCtx = buildSelectionModelContext(
        doc,
        "view-checkout-seq",
        {
          elementKind: "message",
          elementId: "msg-payment-approved",
        },
      );
      const directPayload =
        directMsgCtx.structuredContent as unknown as SelectionModelContextPayload;
      expect(directMsgCtx.content?.[0]?.text).toMatch(
        /^Message: Payment Approved \(msg-payment-approved\)/,
      );
      expect(directPayload.selection?.elementId).toBe("msg-payment-approved");
      const emptySelCtx = buildSelectionModelContext(
        doc,
        "view-order-state",
        null,
      );
      expect(emptySelCtx.content?.[0]?.text).toMatch(
        /^View: Order Lifecycle \(state\)/,
      );
      expect(
        directPayload.crossViewLinks.some(
          (l) =>
            l.relation === "triggersTransition" &&
            l.targetElementId === "tr-approved",
        ),
      ).toBe(true);

      const mock = createMockViewerRuntime(doc);
      const container = mountApp(
        <UmlStudioApp mode="viewer" runtime={mock.runtime} />,
      );

      // Switch to Sequence View & click "Payment Approved" message
      clickButtonByText(container, "Checkout & Payment Flow");
      const approvedEl = container.querySelector<SVGGElement>(
        'g[data-uml-id="msg-payment-approved"]',
      )!;
      act(() => {
        approvedEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      const lastCall = mock.scheduleModelContext.mock.calls.at(-1)!;
      expect(lastCall[1]).toEqual({ debounceMs: 150 });
      const msgParams = lastCall[0]!;
      expect(msgParams.content?.[0]?.text).toContain("Payment Approved");
      const msgStructured =
        msgParams.structuredContent as unknown as SelectionModelContextPayload;
      expect(msgStructured.crossViewLinks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            relation: "triggersTransition",
            targetViewId: "view-order-state",
            targetElementId: "tr-approved",
          }),
        ]),
      );

      // Click background -> selection resets to null (TC-011)
      const bgRect = container.querySelector<SVGRectElement>(
        'rect[data-uml-background="true"]',
      )!;
      act(() => {
        bgRect.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const clearedPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(clearedPayload.selection).toBeNull();
      expect(clearedPayload.activeView.id).toBe("view-checkout-seq");

      // Select message again, then switch to State View -> selection resets & activeView updates (TC-011)
      act(() => {
        approvedEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      clickButtonByText(container, "Order Lifecycle");
      const switchedPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(switchedPayload.activeView.id).toBe("view-order-state");
      expect(switchedPayload.selection).toBeNull();

      // Select transition tr-approved and state confirmed -> reverse crossViewLinks (TC-010)
      const trBtn = container.querySelector<HTMLButtonElement>(
        'button[data-uml-id="tr-approved"]',
      )!;
      act(() => {
        trBtn.click();
      });
      const trPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(trPayload.crossViewLinks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            relation: "triggeredByMessage",
            targetViewId: "view-checkout-seq",
            targetElementId: "msg-payment-approved",
          }),
        ]),
      );

      const confBtn = container.querySelector<HTMLButtonElement>(
        'button[data-uml-id="confirmed"]',
      )!;
      act(() => {
        confBtn.click();
      });
      const confPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(confPayload.crossViewLinks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            relation: "observedByInvariant",
            targetElementId: "inv-confirmed",
          }),
        ]),
      );

      // Close button invokes runtime.close(), and unmount cleans up listeners (TC-011)
      clickButtonByText(container, "Close");
      expect(mock.close).toHaveBeenCalledTimes(1);

      act(() => {
        mountedRoot!.unmount();
        mountedRoot = null;
      });
      expect(mock.stateListeners.size).toBe(0);
      expect(mock.hostListeners.size).toBe(0);
    });

    it("covers Inspector editing/deletion across all element kinds, Sequence double-click jump, Mermaid errors, and empty/error states", async () => {
      const setInputValue = setControlValue;

      // 1. Viewer mode: inspect all 7 element kinds + Mermaid viewer modal
      const viewerMock = createMockViewerRuntime(
        createOrderCheckoutSampleDocument(),
      );
      const vContainer = mountApp(
        <UmlStudioApp mode="viewer" runtime={viewerMock.runtime} />,
      );
      // Select transition in State view
      act(() => {
        vContainer
          .querySelector<HTMLButtonElement>('button[data-uml-id="tr-submit"]')!
          .click();
      });
      expect(vContainer.textContent).toContain("pending → processing");

      // Switch via left sidebar to Sequence View
      const seqSidebarBtn = [
        ...vContainer.querySelectorAll(".uml-sidebar button"),
      ].find((b) => b.textContent.includes("Checkout & Payment Flow"))!;
      act(() => {
        (seqSidebarBtn as HTMLButtonElement).click();
      });

      // Click participant, self-message, fragment, note, and double-click linked message
      for (const sel of [
        'g[data-uml-id="p-order-service"]',
        'g[data-uml-id="msg-validate-totals"]',
        'g[data-uml-id="frag-payment-outcome"]',
        'g[data-uml-id="note-idempotency"]',
        'g[data-uml-id="msg-payment-approved"]',
      ]) {
        const el = vContainer.querySelector<SVGGElement>(sel)!;
        act(() => {
          el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
      }
      const msgEl = vContainer.querySelector<SVGGElement>(
        'g[data-uml-id="msg-payment-approved"]',
      )!;
      act(() => {
        msgEl.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });
      expect(
        vContainer.querySelector('[data-canvas-kind="state"]'),
      ).not.toBeNull();

      // Double-click linked invariant jumps to State View
      const invEl2 = vContainer.querySelector<SVGGElement>(
        'g[data-uml-id="inv-confirmed"]',
      )!;
      // Wait: we're back on state view after msg dblclick, switch to sequence again to test invariant dblclick + svg click
      clickButtonByText(vContainer, "Checkout & Payment Flow");
      const seqSvg =
        vContainer.querySelector<SVGSVGElement>("svg.uml-seq-svg")!;
      act(() => {
        seqSvg.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const invDbl = vContainer.querySelector<SVGGElement>(
        'g[data-uml-id="inv-confirmed"]',
      )!;
      act(() => {
        invDbl.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });
      expect(
        vContainer.querySelector('[data-canvas-kind="state"]'),
      ).not.toBeNull();
      void invEl2;

      // Open Mermaid modal in Viewer mode (no Import tab) and close it
      clickButtonByText(vContainer, "Export Mermaid");
      const vDialog = vContainer.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(vDialog.querySelectorAll('[role="tab"]')).toHaveLength(1);
      clickButtonByText(vDialog, "Close");

      // Unmount viewer before mounting editor
      act(() => {
        mountedRoot!.unmount();
        mountedRoot = null;
      });
      mountedContainer!.remove();
      mountedContainer = null;

      // 2. Editor mode: edit & delete every element kind in Inspector + Mermaid import error + Dismiss banner
      const edMock = createMockEditorRuntime(
        createOrderCheckoutSampleDocument(),
      );
      const eContainer = mountApp(
        <UmlStudioApp mode="editor" runtime={edMock.runtime} />,
      );

      // Clicking already-active tab is a no-op; clearing optional state fields works
      clickButtonByText(eContainer, "Order Lifecycle");
      act(() => {
        eContainer
          .querySelector<HTMLButtonElement>('button[data-uml-id="pending"]')!
          .click();
      });
      setInputValue(eContainer.querySelector("#insp-state-name")!, "   ");
      setInputValue(eContainer.querySelector("#insp-state-entry")!, "");
      setInputValue(eContainer.querySelector("#insp-state-do")!, "");
      setInputValue(eContainer.querySelector("#insp-state-exit")!, "");
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      setInputValue(
        eContainer.querySelector("#insp-state-name")!,
        "Pending v2",
      );
      setInputValue(eContainer.querySelector("#insp-state-kind")!, "normal");
      setInputValue(eContainer.querySelector("#insp-state-entry")!, "enter()");
      setInputValue(eContainer.querySelector("#insp-state-do")!, "work()");
      setInputValue(eContainer.querySelector("#insp-state-exit")!, "leave()");
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });

      // Edit & delete transition
      act(() => {
        eContainer
          .querySelector<HTMLButtonElement>('button[data-uml-id="tr-ship"]')!
          .click();
      });
      setInputValue(eContainer.querySelector("#insp-tr-trigger")!, "dispatch");
      setInputValue(eContainer.querySelector("#insp-tr-guard")!, "packed");
      setInputValue(eContainer.querySelector("#insp-tr-action")!, "send()");
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });
      expect(edMock.apply).toHaveBeenCalledWith(
        "delete_transition",
        expect.objectContaining({ transitionId: "tr-ship" }),
      );

      // Delete state
      act(() => {
        eContainer
          .querySelector<HTMLButtonElement>('button[data-uml-id="shipped"]')!
          .click();
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });
      expect(edMock.apply).toHaveBeenCalledWith(
        "delete_state",
        expect.objectContaining({ stateId: "shipped" }),
      );

      // Switch to Sequence View & edit participant, message (with link), fragment, invariant (with stateRef), note + delete
      clickButtonByText(eContainer, "Checkout & Payment Flow");

      // Participant move left + edit alias
      act(() => {
        eContainer
          .querySelector<SVGGElement>('g[data-uml-id="p-checkout-ui"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Move left");
      });
      setInputValue(
        eContainer.querySelector("#insp-part-alias")!,
        "Storefront",
      );
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });

      // Message move up + edit label/kind/link + delete
      act(() => {
        eContainer
          .querySelector<SVGGElement>('g[data-uml-id="msg-create-order"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Move up");
      });
      setInputValue(
        eContainer.querySelector("#insp-msg-label")!,
        "createOrderV2",
      );
      setInputValue(eContainer.querySelector("#insp-msg-kind")!, "sync");
      setInputValue(
        eContainer.querySelector("#insp-msg-link")!,
        "order-lifecycle::tr-submit",
      );
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });

      // Fragment edit & delete
      act(() => {
        eContainer
          .querySelector<SVGGElement>('g[data-uml-id="frag-reserve-stock"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      setInputValue(
        eContainer.querySelector("#insp-frag-label")!,
        "Reserve Opt",
      );
      setInputValue(eContainer.querySelector("#insp-frag-kind")!, "opt");
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });

      // StateInvariant edit & delete
      act(() => {
        eContainer
          .querySelector<SVGGElement>('g[data-uml-id="inv-processing"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      setInputValue(
        eContainer.querySelector("#insp-inv-label")!,
        "In Processing",
      );
      setInputValue(
        eContainer.querySelector("#insp-inv-ref")!,
        "order-lifecycle::processing",
      );
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });

      // Note edit & delete
      act(() => {
        eContainer
          .querySelector<SVGGElement>('g[data-uml-id="note-idempotency"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      setInputValue(
        eContainer.querySelector("#insp-note-text")!,
        "Updated note",
      );
      await flushAct(() => {
        eContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });

      // Participant delete
      act(() => {
        eContainer
          .querySelector<SVGGElement>('g[data-uml-id="p-payment-gateway"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await flushAct(() => {
        clickButtonByText(eContainer, "Delete");
      });

      // Mermaid dialog: invalid source triggers inline error alert inside dialog, then Cancel closes it
      clickButtonByText(eContainer, "Import Mermaid");
      const eDialog = eContainer.querySelector<HTMLElement>('[role="dialog"]')!;
      setInputValue(eDialog.querySelector("#uml-mermaid-title")!, "Bad Import");
      setInputValue(
        eDialog.querySelector("#uml-mermaid-source")!,
        "graph TD\n A-->B",
      );
      await flushAct(() => {
        const importSubmit = eDialog.querySelector<HTMLButtonElement>(
          ".uml-modal-footer .uml-btn--primary",
        )!;
        importSubmit.click();
      });
      expect(eDialog.querySelector('[role="alert"]')?.textContent).toContain(
        "Line 1",
      );
      clickButtonByText(eDialog, "Cancel");
      expect(eContainer.querySelector('[role="dialog"]')).toBeNull();

      // Operator failure triggers top error banner + Dismiss clears it
      edMock.apply.mockRejectedValueOnce(new Error("Operator failed"));
      await flushAct(() => {
        clickButtonByText(eContainer, "Add message");
      });
      expect(eContainer.querySelector('[role="alert"]')?.textContent).toContain(
        "Operator failed",
      );
      clickButtonByText(eContainer, "Dismiss");
      expect(eContainer.querySelector('[role="alert"]')).toBeNull();

      // Save error catch displays error banner
      edMock.save.mockRejectedValueOnce(new Error("Network error during save"));
      await flushAct(() => {
        clickButtonByText(eContainer, "Save");
      });
      expect(eContainer.textContent).toContain("Network error during save");
      clickButtonByText(eContainer, "Dismiss");

      // Export tab switch inside dialog as well
      clickButtonByText(eContainer, "Import Mermaid");
      const eDialogTab =
        eContainer.querySelector<HTMLElement>('[role="dialog"]')!;
      clickButtonByText(eDialogTab, "Export");
      clickButtonByText(eDialogTab, "Close");

      // Unmount and verify empty-views document & readOnly editor mode render gracefully
      act(() => {
        mountedRoot!.unmount();
        mountedRoot = null;
      });
      mountedContainer!.remove();
      mountedContainer = null;

      const emptyDoc = { ...createOrderCheckoutSampleDocument(), views: [] };
      const emptyMock = createMockViewerRuntime(emptyDoc);
      const emptyContainer = mountApp(
        <UmlStudioApp mode="viewer" runtime={emptyMock.runtime} />,
      );
      expect(emptyContainer.textContent).toContain("No views");

      // Read-only editor mode falls back to viewer read-only UI
      act(() => {
        mountedRoot!.unmount();
        mountedRoot = null;
      });
      mountedContainer!.remove();
      mountedContainer = null;

      const roMock = createMockEditorRuntime(
        createOrderCheckoutSampleDocument(),
      );
      (roMock.runtime.current.meta as { readOnly: boolean }).readOnly = true;
      const roContainer = mountApp(
        <UmlStudioApp mode="editor" runtime={roMock.runtime} />,
      );
      expect(
        roContainer.querySelector(".uml-studio")?.getAttribute("data-mode"),
      ).toBe("viewer");

      // Sequence view with a single participant creates a self message on Add message
      act(() => {
        mountedRoot!.unmount();
        mountedRoot = null;
      });
      mountedContainer!.remove();
      mountedContainer = null;

      const singleP = createOrderCheckoutSampleDocument();
      singleP.backbone.interactions[0]!.participants = [
        singleP.backbone.interactions[0]!.participants[0]!,
      ];
      singleP.backbone.interactions[0]!.messages = [];
      singleP.backbone.interactions[0]!.fragments = [];
      singleP.backbone.interactions[0]!.stateInvariants = [];
      singleP.backbone.interactions[0]!.notes = [];
      const spMock = createMockEditorRuntime(singleP);
      const spContainer = mountApp(
        <UmlStudioApp mode="editor" runtime={spMock.runtime} />,
      );
      clickButtonByText(spContainer, "Checkout & Payment Flow");
      await flushAct(() => {
        clickButtonByText(spContainer, "Add message");
      });
      const selfCall = spMock.apply.mock.calls.at(-1)!;
      expect(selfCall[0]).toBe("upsert_message");
      expect((selfCall[1] as { message: { kind: string } }).message.kind).toBe(
        "self",
      );
    });
  },
);

describe(
  "Regression fixes: unique IDs, clearing state actions, preserving descriptions, and 0-view Mermaid import",
  { tags: ["mock"] },
  () => {
    it("requires an explicit dirty-close decision and keeps the editor open after save conflict", async () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );
      await flushAct(() => {
        clickButtonByText(container, "Add state");
      });
      clickButtonByText(container, "Close");
      expect(mock.close).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
      clickButtonByText(container, "Cancel");
      expect(container.querySelector('[role="alertdialog"]')).toBeNull();
      clickButtonByText(container, "Close");
      mock.setSaveResult({
        status: "conflict",
        uri: "ipab://local/test",
        baseCid: "a",
        localCid: "b",
        remoteCid: "c",
        revision: 2,
      });
      await flushAct(() => {
        clickButtonByText(container, "Save & close");
      });
      expect(mock.close).not.toHaveBeenCalled();
      expect(container.textContent).toContain("Conflict on");
      mock.setSaveResult({
        status: "saved",
        bundleCid: "saved",
        revision: 2,
        uri: null,
      });
      await flushAct(() => {
        clickButtonByText(container, "Save & close");
      });
      expect(mock.close).toHaveBeenCalledOnce();
    });

    it("surfaces discard-close failures instead of silently losing the editing session", async () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );
      await flushAct(() => {
        clickButtonByText(container, "Add state");
      });
      clickButtonByText(container, "Close");
      mock.close.mockRejectedValueOnce(new Error("Host close failed"));
      await flushAct(() => {
        clickButtonByText(container, "Discard");
      });
      expect(container.textContent).toContain("Host close failed");
      expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(mock.save).not.toHaveBeenCalled();
    });

    it("generates non-colliding IDs in + Add State and + Add Message after deletions", async () => {
      const doc = createOrderCheckoutSampleDocument();
      // Keep only state-1 and state-3 so states.length + 1 === 3 would collide with state-3
      const sm = doc.backbone.stateMachines[0]!;
      sm.states = [
        { id: "state-1", name: "State 1", kind: "normal" },
        { id: "state-3", name: "State 3", kind: "normal" },
      ];
      sm.transitions = [];

      // Keep only msg-2 with order 1 so nextOrder === 2 would collide with msg-2
      const interaction = doc.backbone.interactions[0]!;
      const p0 = interaction.participants[0]!;
      const p1 = interaction.participants[1]!;
      interaction.messages = [
        {
          id: "msg-2",
          order: 1,
          fromParticipantId: p0.id,
          toParticipantId: p1.id,
          kind: "sync",
          label: "existing()",
        },
      ];
      interaction.fragments = [];
      interaction.stateInvariants = [];
      interaction.notes = [];

      const mock = createMockEditorRuntime(doc);
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      await flushAct(() => {
        clickButtonByText(container, "Add state");
      });
      const updatedSm = mock.runtime.current.model.backbone.stateMachines[0]!;
      expect(updatedSm.states.map((s) => s.id)).toEqual([
        "state-1",
        "state-3",
        "state-4",
      ]);

      clickButtonByText(container, "Checkout & Payment Flow");
      await flushAct(() => {
        clickButtonByText(container, "Add message");
      });
      const updatedInt = mock.runtime.current.model.backbone.interactions[0]!;
      expect(updatedInt.messages.map((m) => m.id)).toEqual(["msg-2", "msg-3"]);
      expect(updatedInt.messages.find((m) => m.id === "msg-2")?.label).toBe(
        "existing()",
      );
    });

    it("clears entryAction/doActivity/exitAction on State while preserving parentStateId and description, and preserves Transition & Message descriptions", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const sm = doc.backbone.stateMachines[0]!;
      const subState = sm.states.find((s) => s.id === "payment-pending")!;
      subState.entryAction = "startTimer()";
      subState.doActivity = "pollGateway()";
      subState.exitAction = "stopTimer()";
      subState.description = "Awaiting payment settlement";

      const tr = sm.transitions.find((t) => t.id === "tr-submit")!;
      tr.description = "Triggered when customer submits checkout";

      const msg = doc.backbone.interactions[0]!.messages.find(
        (m) => m.id === "msg-submit-order",
      )!;
      msg.description = "Initial checkout submission from browser";

      const mock = createMockEditorRuntime(doc);
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      // Clear entryAction, doActivity, exitAction on payment-pending
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            'button[data-uml-id="payment-pending"]',
          )!
          .click();
      });
      setControlValue(container.querySelector("#insp-state-entry")!, "");
      setControlValue(container.querySelector("#insp-state-do")!, "   ");
      setControlValue(container.querySelector("#insp-state-exit")!, "");
      await flushAct(() => {
        container
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });

      const savedState =
        mock.runtime.current.model.backbone.stateMachines[0]!.states.find(
          (s) => s.id === "payment-pending",
        )!;
      expect(savedState.entryAction).toBeUndefined();
      expect(savedState.doActivity).toBeUndefined();
      expect(savedState.exitAction).toBeUndefined();
      expect(savedState.parentStateId).toBe("processing");
      expect(savedState.description).toBe("Awaiting payment settlement");

      // Edit transition and verify description is preserved
      act(() => {
        container
          .querySelector<HTMLButtonElement>('button[data-uml-id="tr-submit"]')!
          .click();
      });
      setControlValue(
        container.querySelector("#insp-tr-trigger")!,
        "submitCheckout",
      );
      await flushAct(() => {
        container
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      const savedTr =
        mock.runtime.current.model.backbone.stateMachines[0]!.transitions.find(
          (t) => t.id === "tr-submit",
        )!;
      expect(savedTr.trigger).toBe("submitCheckout");
      expect(savedTr.description).toBe(
        "Triggered when customer submits checkout",
      );

      // Edit message in Sequence View and verify description is preserved
      clickButtonByText(container, "Checkout & Payment Flow");
      act(() => {
        container
          .querySelector<SVGGElement>('g[data-uml-id="msg-submit-order"]')!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      setControlValue(
        container.querySelector("#insp-msg-label")!,
        "Submit Order v2",
      );
      await flushAct(() => {
        container
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          );
      });
      const savedMsg =
        mock.runtime.current.model.backbone.interactions[0]!.messages.find(
          (m) => m.id === "msg-submit-order",
        )!;
      expect(savedMsg.label).toBe("Submit Order v2");
      expect(savedMsg.description).toBe(
        "Initial checkout submission from browser",
      );
    });

    it("supports Import Mermaid on a 0-view document while disabling Export SVG and Export Mermaid", async () => {
      const emptyDoc: UmlDocument = {
        ...createOrderCheckoutSampleDocument(),
        views: [],
      };
      const mock = createMockEditorRuntime(emptyDoc);
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      const exportSvgBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Export SVG"]',
      )!;
      const exportMermaidBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Export Mermaid"]',
      )!;
      expect(exportSvgBtn.disabled).toBe(true);
      expect(exportMermaidBtn.disabled).toBe(true);

      // Open Import Mermaid dialog on 0-view doc
      clickButtonByText(container, "Import Mermaid");
      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog).not.toBeNull();

      const dialogExportTab = [...dialog.querySelectorAll('[role="tab"]')].find(
        (b) => b.textContent === "Export",
      ) as HTMLButtonElement;
      expect(dialogExportTab.disabled).toBe(true);

      const sourceArea = dialog.querySelector<HTMLTextAreaElement>(
        "#uml-mermaid-source",
      )!;
      setControlValue(sourceArea, "stateDiagram-v2\n  [*] --> Booted");
      await act(async () => {
        const importSubmit = dialog.querySelector<HTMLButtonElement>(
          ".uml-modal-footer .uml-btn--primary",
        )!;
        importSubmit.click();
        await Promise.all(
          mock.apply.mock.results.map((r) => Promise.resolve(r.value)),
        );
      });

      expect(mock.apply).toHaveBeenCalledWith(
        "import_mermaid",
        expect.objectContaining({
          source: "stateDiagram-v2\n  [*] --> Booted",
        }),
      );
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(mock.runtime.current.model.views).toHaveLength(1);
      expect(exportSvgBtn.disabled).toBe(false);
      expect(exportMermaidBtn.disabled).toBe(false);
    });

    it("removes the top state bubble strip and renders interactive State and Sequence Outlines in the collapsible left sidebar", () => {
      const mock = createMockViewerRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="viewer" runtime={mock.runtime} />,
      );

      // State canvas keeps only its single compact top bar (no bubble strip)
      const stateCanvas = container.querySelector('[data-canvas-kind="state"]');
      expect(stateCanvas).not.toBeNull();
      expect(
        container.querySelector('[aria-label="State Diagram Elements"]'),
      ).toBeNull();
      expect(stateCanvas!.querySelectorAll(".uml-canvas-subbar")).toHaveLength(
        1,
      );

      // Left sidebar Outline lists States and Transitions and selects them
      const outline = container.querySelector<HTMLDetailsElement>(
        '.uml-sidebar details[aria-label="Outline"]',
      );
      expect(outline).not.toBeNull();
      expect(outline!.open).toBe(true);

      const stateOutlineBtn = outline!.querySelector<HTMLButtonElement>(
        'button[data-uml-kind="state"][data-uml-id="confirmed"]',
      )!;
      expect(stateOutlineBtn).not.toBeNull();
      act(() => {
        stateOutlineBtn.click();
      });
      expect(stateOutlineBtn.classList.contains("uml-tree-item--active")).toBe(
        true,
      );
      expect(container.querySelector(".uml-inspector")?.textContent).toContain(
        "Confirmed",
      );
      const statePayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(statePayload.selection).toMatchObject({
        elementKind: "state",
        elementId: "confirmed",
      });

      const trOutlineBtn = outline!.querySelector<HTMLButtonElement>(
        'button[data-uml-kind="transition"][data-uml-id="tr-approved"]',
      )!;
      expect(trOutlineBtn).not.toBeNull();
      act(() => {
        trOutlineBtn.click();
      });
      expect(trOutlineBtn.classList.contains("uml-tree-item--active")).toBe(
        true,
      );
      const trPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(trPayload.selection).toMatchObject({
        elementKind: "transition",
        elementId: "tr-approved",
      });

      // Switch to Sequence View -> Outline updates to Participants, Messages, Fragments, and Invariants
      clickButtonByText(container, "Checkout & Payment Flow");

      const partOutlineBtn = outline!.querySelector<HTMLButtonElement>(
        'button[data-uml-kind="participant"][data-uml-id="p-order-service"]',
      )!;
      expect(partOutlineBtn).not.toBeNull();
      act(() => {
        partOutlineBtn.click();
      });
      expect(partOutlineBtn.classList.contains("uml-tree-item--active")).toBe(
        true,
      );
      const partPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(partPayload.selection).toMatchObject({
        elementKind: "participant",
        elementId: "p-order-service",
      });

      const msgOutlineBtn = outline!.querySelector<HTMLButtonElement>(
        'button[data-uml-kind="message"][data-uml-id="msg-payment-approved"]',
      )!;
      expect(msgOutlineBtn).not.toBeNull();
      act(() => {
        msgOutlineBtn.click();
      });
      expect(msgOutlineBtn.classList.contains("uml-tree-item--active")).toBe(
        true,
      );
      expect(container.querySelector(".uml-inspector")?.textContent).toContain(
        "Payment Approved",
      );
      const msgPayload = mock.scheduleModelContext.mock.calls.at(-1)![0]!
        .structuredContent as unknown as SelectionModelContextPayload;
      expect(msgPayload.selection).toMatchObject({
        elementKind: "message",
        elementId: "msg-payment-approved",
      });

      const fragOutlineBtn = outline!.querySelector<HTMLButtonElement>(
        'button[data-uml-kind="fragment"][data-uml-id="frag-payment-outcome"]',
      )!;
      expect(fragOutlineBtn).not.toBeNull();
      act(() => {
        fragOutlineBtn.click();
      });
      expect(fragOutlineBtn.classList.contains("uml-tree-item--active")).toBe(
        true,
      );

      const invOutlineBtn = outline!.querySelector<HTMLButtonElement>(
        'button[data-uml-kind="stateInvariant"][data-uml-id="inv-confirmed"]',
      )!;
      expect(invOutlineBtn).not.toBeNull();
      act(() => {
        invOutlineBtn.click();
      });
      expect(invOutlineBtn.classList.contains("uml-tree-item--active")).toBe(
        true,
      );
    });
  },
);

describe(
  "UI ergonomics: collapsible side panes, i18n (en/zh-CN), concise copy, and glyph icon accessibility",
  { tags: ["mock"] },
  () => {
    it("independently collapses and expands left sidebar and right inspector panes", () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      const body = container.querySelector<HTMLElement>(".uml-body")!;
      const sidebar = container.querySelector<HTMLElement>(".uml-sidebar")!;
      const inspector = container.querySelector<HTMLElement>(".uml-inspector")!;

      const leftToggle = container.querySelector<HTMLButtonElement>(
        'button[aria-controls="uml-sidebar-pane"]',
      )!;
      const rightToggle = container.querySelector<HTMLButtonElement>(
        'button[aria-controls="uml-inspector-pane"]',
      )!;

      expect(leftToggle.getAttribute("aria-expanded")).toBe("true");
      expect(rightToggle.getAttribute("aria-expanded")).toBe("true");
      expect(body.getAttribute("data-left-collapsed")).toBe("false");
      expect(body.getAttribute("data-right-collapsed")).toBe("false");

      // Collapse left only
      act(() => {
        leftToggle.click();
      });
      expect(leftToggle.getAttribute("aria-expanded")).toBe("false");
      expect(leftToggle.getAttribute("aria-label")).toBe("Show outline");
      expect(body.getAttribute("data-left-collapsed")).toBe("true");
      expect(sidebar.getAttribute("data-collapsed")).toBe("true");
      expect(sidebar.getAttribute("aria-hidden")).toBe("true");
      expect(body.getAttribute("data-right-collapsed")).toBe("false");

      // Collapse right as well
      act(() => {
        rightToggle.click();
      });
      expect(rightToggle.getAttribute("aria-expanded")).toBe("false");
      expect(rightToggle.getAttribute("aria-label")).toBe("Show inspector");
      expect(body.getAttribute("data-right-collapsed")).toBe("true");
      expect(inspector.getAttribute("data-collapsed")).toBe("true");
      expect(inspector.getAttribute("aria-hidden")).toBe("true");

      // Re-expand both
      act(() => {
        leftToggle.click();
        rightToggle.click();
      });
      expect(body.getAttribute("data-left-collapsed")).toBe("false");
      expect(body.getAttribute("data-right-collapsed")).toBe("false");
      expect(sidebar.getAttribute("aria-hidden")).toBeNull();
      expect(inspector.getAttribute("aria-hidden")).toBeNull();

      // In-pane Explorer / Inspector header collapse buttons also work immediately
      const sidebarHeader = sidebar.querySelector(".uml-sidebar-header")!;
      expect(sidebarHeader.textContent).toContain("Explorer");
      const sidebarCollapseBtn = sidebarHeader.querySelector<HTMLButtonElement>(
        'button[aria-label="Hide outline"]',
      )!;
      act(() => {
        sidebarCollapseBtn.click();
      });
      expect(body.getAttribute("data-left-collapsed")).toBe("true");
      expect(sidebar.getAttribute("data-collapsed")).toBe("true");

      const inspectorCollapseBtn = inspector.querySelector<HTMLButtonElement>(
        '.uml-inspector-header button[aria-label="Hide inspector"]',
      )!;
      act(() => {
        inspectorCollapseBtn.click();
      });
      expect(body.getAttribute("data-right-collapsed")).toBe("true");
      expect(inspector.getAttribute("data-collapsed")).toBe("true");
    });

    it("organizes toolbar actions by logical groups with dividers and places Auto-layout in State subbar", () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      // Auto-layout lives inside StateDiagramCanvas subbar, not in top toolbar
      const topToolbar = container.querySelector<HTMLElement>(".uml-toolbar")!;
      expect(
        topToolbar.querySelector('button[aria-label="Auto-layout"]'),
      ).toBeNull();
      expect(
        container.querySelector(
          '.uml-canvas-subbar button[aria-label="Auto-layout"]',
        ),
      ).not.toBeNull();

      // Right toolbar section follows: Interop | UI Controls | Session Actions
      const actionsGroup = topToolbar.querySelector<HTMLElement>(
        '[data-toolbar-section="actions"]',
      )!;
      const children = [...actionsGroup.children].map((el) =>
        el.classList.contains("uml-toolbar-divider")
          ? "|"
          : el.getAttribute("aria-label") || el.textContent.trim(),
      );
      expect(children).toEqual([
        "Import Mermaid",
        "Export Mermaid",
        "Export SVG",
        "|",
        "Switch to 中文",
        "Hide inspector",
        "|",
        "Save",
        "Close",
      ]);

      // Left toolbar section has PanelLeft toggle followed by divider
      const identityGroup = topToolbar.querySelector<HTMLElement>(
        '[data-toolbar-section="identity"]',
      )!;
      expect(identityGroup.children[0]?.getAttribute("aria-controls")).toBe(
        "uml-sidebar-pane",
      );
      expect(
        identityGroup.children[1]?.classList.contains("uml-toolbar-divider"),
      ).toBe(true);
    });

    it("resolves locale from hostContext/navigator and switches consistently between en and zh-CN", () => {
      expect(resolveLocale("zh-CN", "en-US")).toBe("zh-CN");
      expect(resolveLocale("zh-TW", "en-US")).toBe("zh-CN");
      expect(resolveLocale("en-US", "zh-CN")).toBe("en");
      expect(resolveLocale(undefined, "zh-Hans")).toBe("zh-CN");
      expect(resolveLocale("", "fr-FR")).toBe("en");

      const trEn = createTranslator("en");
      expect(trEn("status.saved", { rev: 3, cid: "bafy123" })).toBe(
        "Saved r3 (bafy123…)",
      );
      expect(trEn("status.saved", { rev: 3 })).toBe("Saved r3 ({cid}…)");

      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      const studio = container.querySelector<HTMLElement>(".uml-studio")!;
      expect(studio.getAttribute("data-locale")).toBe("en");
      expect(container.querySelector(".uml-inspector")?.textContent).toContain(
        "Inspector",
      );

      // Host context locale change updates UI when not manually overridden
      act(() => {
        mock.emitHostContext({ theme: "light", locale: "zh-CN" });
      });
      expect(studio.getAttribute("data-locale")).toBe("zh-CN");
      expect(container.querySelector(".uml-inspector")?.textContent).toContain(
        "属性",
      );
      expect(
        container.querySelector('button[aria-label="自动排版"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('button[aria-label="导出 SVG"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('button[aria-label="折叠大纲"]'),
      ).not.toBeNull();

      // Manual toggle switches back to English and overrides host locale
      const localeBtn = container.querySelector<HTMLButtonElement>(
        "button.uml-btn--locale",
      )!;
      expect(localeBtn.textContent).toBe("EN");
      act(() => {
        localeBtn.click();
      });
      expect(studio.getAttribute("data-locale")).toBe("en");
      expect(localeBtn.textContent).toBe("中");
      expect(
        container.querySelector('button[aria-label="Auto-layout"]'),
      ).not.toBeNull();

      // Toggle again to zh-CN
      act(() => {
        localeBtn.click();
      });
      expect(studio.getAttribute("data-locale")).toBe("zh-CN");
      expect(container.textContent).toContain("保存");
    });

    it("provides accessible aria-label, title, and decorative SVG glyph icons on all icon buttons", () => {
      const mock = createMockEditorRuntime(createOrderCheckoutSampleDocument());
      const container = mountApp(
        <UmlStudioApp mode="editor" runtime={mock.runtime} />,
      );

      const iconButtons = container.querySelectorAll<HTMLButtonElement>(
        "button.uml-btn--icon",
      );
      expect(iconButtons.length).toBeGreaterThanOrEqual(8);
      for (const btn of iconButtons) {
        expect(btn.getAttribute("aria-label")?.trim().length).toBeGreaterThan(
          0,
        );
        expect(btn.getAttribute("title")?.trim().length).toBeGreaterThan(0);
        const svg = btn.querySelector("svg.uml-icon");
        expect(svg).not.toBeNull();
        expect(svg?.getAttribute("aria-hidden")).toBe("true");
      }
    });
  },
);
