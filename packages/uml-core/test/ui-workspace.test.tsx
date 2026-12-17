// @vitest-environment jsdom
import type {
  McpAppHostContext,
  ViewerRuntime,
  ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createOrderCheckoutSampleDocument,
  type UmlDocument,
} from "../src/index.js";
import { UmlStudioApp } from "../src/ui/UmlStudioApp.js";
import { elementLocator, viewLocator } from "../src/ui/citations.js";
import { createTranslator, resolveLocale } from "../src/ui/i18n.js";

vi.mock("../src/ui/StateDiagramCanvas.js", () => ({
  StateDiagramCanvas: () => <div data-canvas-kind="state" />,
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const createObjectURL = vi.fn(() => "blob:uml-test");

beforeAll(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  SVGElement.prototype.scrollIntoView = vi.fn();
  Element.prototype.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1000,
    bottom: 800,
    width: 1000,
    height: 800,
    toJSON: () => ({}),
  });
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});

function createRuntime(doc = createOrderCheckoutSampleDocument()) {
  let state: ViewerSessionState<UmlDocument> = {
    model: doc,
    meta: {
      revision: 1,
      confirmedCid: "bafyconfirmed",
      dirty: false,
      readOnly: false,
      status: "open",
      bundle: { cid: "bafybundle", typeCid: "bafytype" },
      target: null,
      pendingDraft: null,
    },
  };
  let host: McpAppHostContext = { theme: "light", locale: "en" };
  const listeners = new Set<(next: ViewerSessionState<UmlDocument>) => void>();
  const hostListeners = new Set<(next: McpAppHostContext) => void>();
  const scheduleModelContext = vi.fn<
    ViewerRuntime<UmlDocument>["scheduleModelContext"]
  >(() => Promise.resolve());
  const close = vi.fn(() => Promise.resolve());
  const runtime: ViewerRuntime<UmlDocument> = {
    get current() {
      return state;
    },
    get hostContext() {
      return host;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeHostContext(listener) {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    scheduleModelContext,
    close,
    sendMessage: vi.fn(() => Promise.resolve()),
    query: vi.fn(() => Promise.resolve({ content: [] })),
    setViewState: vi.fn(() => Promise.resolve(state)),
    createEmbeddedSessionHostBridge() {
      throw new Error("Not used by UML viewer");
    },
  };
  return {
    runtime,
    close,
    scheduleModelContext,
    listeners,
    hostListeners,
    emit(next: ViewerSessionState<UmlDocument>) {
      state = next;
      for (const listener of listeners) listener(next);
    },
    emitHost(next: McpAppHostContext) {
      host = next;
      for (const listener of hostListeners) listener(next);
    },
  };
}

let root: Root | null = null;
let container: HTMLDivElement;

async function update(fn: () => void): Promise<void> {
  await act(async () => {
    fn();
    await Promise.resolve();
  });
}

async function mount(mock = createRuntime()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await update(() => {
    root?.render(<UmlStudioApp runtime={mock.runtime} />);
  });
  return mock;
}

function required<T extends Element = HTMLElement>(
  selector: string,
  parent: ParentNode = container,
): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

function dock(): ShadowRoot {
  const shadow = document.querySelector(
    "[data-ipab-selection-host]",
  )?.shadowRoot;
  if (!shadow) throw new Error("Missing SDK citation dock");
  return shadow;
}

async function click(element: Element): Promise<void> {
  await update(() => {
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
  });
}

async function showSequence(): Promise<void> {
  await click(required('[role="tablist"] button:nth-child(2)'));
}

afterEach(async () => {
  await update(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.clearAllMocks();
});

describe("Read-only UML viewer", { tags: ["mock"] }, () => {
  it("selects every rendered sequence element, clears selection on the paper and follows semantic links", async () => {
    await mount();
    await showSequence();
    for (const element of [
      ...container.querySelectorAll("main [data-uml-id]"),
    ]) {
      await click(element);
      expect(element.getAttribute("data-selected")).toBe("true");
      await click(required('main [data-uml-background="true"]'));
      expect(element.getAttribute("data-selected")).toBe("false");
    }
    await click(required('main [data-uml-id="p-customer"]'));
    expect(
      required('main [data-uml-id="p-customer"]').getAttribute("data-selected"),
    ).toBe("true");
    await click(required("main svg.uml-seq-svg"));
    expect(
      required('main [data-uml-id="p-customer"]').getAttribute("data-selected"),
    ).toBe("false");
    for (const id of ["inv-confirmed", "msg-submit-order"]) {
      await showSequence();
      await update(() => {
        required(`main [data-uml-id="${id}"]`).dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true }),
        );
      });
      expect(
        required('[role="tab"][aria-selected="true"]').textContent,
      ).toContain("Order");
    }
    await showSequence();
    await update(() => {
      required('main [data-uml-id="msg-create-order"]').dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true }),
      );
    });
    expect(
      required('[role="tab"][aria-selected="true"]').textContent,
    ).toContain("Checkout");
    await click(required('button[aria-label="Zoom out"]'));
    expect(required('button[aria-label="Reset zoom"]').textContent).toBe("90%");
  });

  it("renders creation/destruction, self-linked messages, unlinked invariants and unguarded fragments", async () => {
    const doc = createOrderCheckoutSampleDocument();
    const interaction = doc.backbone.interactions[0]!;
    interaction.messages.push(
      {
        id: "created",
        order: 9,
        fromParticipantId: "p-order-service",
        toParticipantId: "p-payment-gateway",
        kind: "create",
        label: "Create gateway",
      },
      {
        id: "destroyed",
        order: 10,
        fromParticipantId: "p-order-service",
        toParticipantId: "p-payment-gateway",
        kind: "destroy",
        label: "Destroy gateway",
      },
    );
    interaction.messages.find(
      (message) => message.id === "msg-validate-totals",
    )!.triggersTransition = {
      stateMachineId: "order-lifecycle",
      transitionId: "tr-submit",
    };
    interaction.stateInvariants.forEach((invariant) => {
      delete invariant.stateRef;
    });
    interaction.fragments.forEach((fragment, index) => {
      fragment.label = index === 0 ? "" : "Optional";
      fragment.operands.forEach((operand) => {
        delete operand.guard;
      });
    });
    doc.backbone.entities.forEach((entity) => {
      delete entity.stereotype;
    });
    await mount(createRuntime(doc));
    await showSequence();
    for (const id of [
      "created",
      "destroyed",
      "msg-validate-totals",
      "inv-confirmed",
      "frag-payment-outcome",
      "p-payment-gateway",
    ]) {
      await click(required(`main [data-uml-id="${id}"]`));
      expect(
        required(`main [data-uml-id="${id}"]`).getAttribute("data-selected"),
      ).toBe("true");
    }
    await update(() => {
      required('main [data-uml-id="inv-confirmed"]').dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true }),
      );
    });
    expect(
      required('[role="tab"][aria-selected="true"]').textContent,
    ).toContain("Checkout");
    expect(required('main [data-uml-id="destroyed"]').textContent).toContain(
      "Destroy gateway",
    );
    expect(
      required('main [data-uml-id="p-payment-gateway"]').querySelector(
        'line[stroke="#dc2626"]',
      ),
    ).not.toBeNull();
  });

  it("copies Mermaid exports and reports clipboard rejection without pretending to succeed", async () => {
    await mount();
    await click(required('button[aria-label="Export Mermaid"]'));
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const copy = required('[role="dialog"] .uml-modal-footer button');
    await click(copy);
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("stateDiagram-v2"),
    );
    expect(copy.textContent).toContain("Copied");
    writeText.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    await click(copy);
    expect(required('[role="dialog"] [role="alert"]').textContent).toBe(
      "Clipboard permission denied",
    );
    writeText.mockRejectedValueOnce("Clipboard unavailable");
    await click(copy);
    expect(required('[role="dialog"] [role="alert"]').textContent).toBe(
      "Clipboard unavailable",
    );
  });

  it("uses browser locale fallbacks and preserves unknown interpolation tokens", async () => {
    expect(resolveLocale(null, "zh-TW")).toBe("zh-CN");
    expect(resolveLocale(" ", "en-GB")).toBe("en");
    expect(resolveLocale(undefined)).toBe(resolveLocale(navigator.language));
    expect(createTranslator("en")("state.statsShort", { states: 3 })).toBe(
      "3S · {transitions}T",
    );
    await mount();
    await click(required('button[aria-label="Switch to 中文"]'));
    expect(required(".uml-studio").dataset.locale).toBe("zh-CN");
  });
  it("renders session metadata, live Agent edits, browser controls and no manual mutation inputs", async () => {
    const mock = await mount();
    expect(
      container.querySelector('[data-mode="editor"], form, input, select'),
    ).toBeNull();
    expect(container.textContent).not.toContain("Save");
    const status = required("[data-session-status]");
    expect(status.textContent).toContain("revision: 1");
    expect(status.textContent).toContain("dirty: false");
    expect(status.textContent).toContain("confirmedCid: bafyconfirmed");
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        model: { ...mock.runtime.current.model, title: "Agent changed this" },
        meta: {
          ...mock.runtime.current.meta,
          revision: 7,
          dirty: true,
          confirmedCid: "bafycheckpoint",
        },
      });
    });
    expect(status.textContent).toContain("revision: 7");
    expect(status.textContent).toContain("dirty: true");
    expect(status.textContent).toContain("bafycheckpoint");
    expect(container.textContent).toContain("Agent changed this");
    await showSequence();
    const svg = required("main svg.uml-seq-svg");
    const width = Number(svg.getAttribute("width"));
    await click(required('button[aria-label="Zoom in"]'));
    expect(Number(svg.getAttribute("width"))).toBeGreaterThan(width);
    await click(required('button[aria-label="Reset zoom"]'));
    expect(Number(svg.getAttribute("width"))).toBe(width);
    expect(container.querySelector("#uml-sidebar-pane")).toBeNull();
    expect(container.querySelector("#uml-inspector-pane")).toBeNull();
    await click(required('button[aria-label="Close"]'));
    expect(mock.close).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("publishes standard SDK citations without extra context bubbles and keeps citations across diagram switches", async () => {
    const mock = await mount();
    await showSequence();
    await click(required('[data-action="toggle-panel"]', dock()));
    const message = required('main [data-uml-id="msg-submit-order"]');
    expect(message.getAttribute("data-ipab-target")).toBe(
      elementLocator("view-checkout-seq", "message", "msg-submit-order"),
    );
    for (const attribute of [
      "data-ipab-label",
      "data-ipab-kind",
      "data-ipab-excerpt",
    ]) {
      expect(message.getAttribute(attribute)).toBeTruthy();
    }
    await click(message);
    expect(dock().querySelectorAll(".item")).toHaveLength(1);
    expect(message.getAttribute("data-cited")).toBe("true");
    const context = mock.scheduleModelContext.mock.calls.at(-1)?.[0];
    expect(context?.content).toHaveLength(1);
    expect(context?.structuredContent).toEqual({
      revision: 1,
      bundleCid: "bafybundle",
      citations: [
        {
          ref: 1,
          tag: "[1]",
          locator: elementLocator(
            "view-checkout-seq",
            "message",
            "msg-submit-order",
          ),
          label: "Submit Order",
          kind: "message",
          excerpt: "Submit Order",
        },
      ],
    });
    await click(required('[data-action="pick"]', dock()));
    await click(required('[role="tablist"] button:first-child'));
    expect(dock().querySelectorAll(".item")).toHaveLength(1);
    await showSequence();
    expect(
      required('main [data-uml-id="msg-submit-order"]').getAttribute(
        "data-cited",
      ),
    ).toBe("true");
  });

  it("applies Agent citations, region, numeric focus, panel and picking directives across views", async () => {
    const mock = await mount();
    const locator = elementLocator(
      "view-checkout-seq",
      "message",
      "msg-submit-order",
    );
    const region = {
      x: 0.1,
      y: 0.2,
      width: 0.4,
      height: 0.3,
      unit: "ratio" as const,
    };
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 1,
            citations: [{ locator, ref: 8, region }],
            focus: 8,
            panelOpen: true,
            picking: true,
          },
        },
      });
    });
    expect(
      required('[role="tab"][aria-selected="true"]').textContent,
    ).toContain("Checkout");
    expect(
      required('main [data-uml-id="msg-submit-order"]').getAttribute(
        "data-selected",
      ),
    ).toBe("true");
    expect(required(".item", dock()).getAttribute("data-focused")).toBe("true");
    expect(required(".panel", dock()).hasAttribute("hidden")).toBe(false);
    expect(
      mock.scheduleModelContext.mock.calls.at(-1)?.[0]?.structuredContent,
    ).toMatchObject({
      citations: [{ locator, ref: 8, region }],
    });
    expect(required(".overlay", dock()).textContent).toContain("8");
    const scroll = vi.spyOn(SVGElement.prototype, "scrollIntoView");
    scroll.mockClear();
    const pixelRegion = {
      x: 10,
      y: 20,
      width: 120,
      height: 40,
      unit: "px" as const,
    };
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 2,
            citations: [{ locator, region: pixelRegion }],
            focus: locator,
            scroll: false,
          },
        },
      });
    });
    expect(scroll).not.toHaveBeenCalled();
    expect(
      mock.scheduleModelContext.mock.calls.at(-1)?.[0]?.structuredContent,
    ).toMatchObject({
      citations: [{ locator, region: pixelRegion }],
    });
    scroll.mockRestore();
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 3,
            citations: [],
            panelOpen: false,
            picking: false,
          },
        },
      });
    });
    expect(dock().querySelectorAll(".item")).toHaveLength(0);
    expect(required(".panel", dock()).hasAttribute("hidden")).toBe(true);
    expect(
      required('main [data-uml-id="msg-submit-order"]').getAttribute(
        "data-cited",
      ),
    ).toBe("false");
  });

  it("creates clamped ratio regions from Shift-drag without changing the model", async () => {
    const mock = await mount();
    await showSequence();
    const original = JSON.stringify(mock.runtime.current.model);
    await click(required('[data-action="toggle-panel"]', dock()));
    const svg = required("main svg.uml-seq-svg");
    await update(() => {
      svg.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          shiftKey: true,
          button: 0,
          clientX: 100,
          clientY: 160,
        }),
      );
      svg.dispatchEvent(
        new MouseEvent("pointerup", {
          bubbles: true,
          shiftKey: true,
          button: 0,
          clientX: 1500,
          clientY: 400,
        }),
      );
      svg.dispatchEvent(
        new MouseEvent("click", { bubbles: true, shiftKey: true }),
      );
    });
    expect(
      mock.scheduleModelContext.mock.calls.at(-1)?.[0]?.structuredContent,
    ).toMatchObject({
      citations: [
        {
          locator: viewLocator("view-checkout-seq"),
          region: { x: 0.1, y: 0.2, width: 0.9, height: 0.3, unit: "ratio" },
        },
      ],
    });
    expect(JSON.stringify(mock.runtime.current.model)).toBe(original);
    expect(dock().querySelectorAll(".item")).toHaveLength(1);
  });

  it("synchronizes changed labels, prunes removed targets, clears bundle citations and disposes subscriptions", async () => {
    const mock = await mount();
    const locator = elementLocator(
      "view-checkout-seq",
      "message",
      "msg-submit-order",
    );
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: { seq: 1, citations: [{ locator }], panelOpen: true },
        },
      });
    });
    const model = mock.runtime.current.model;
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        model: {
          ...model,
          backbone: {
            ...model.backbone,
            interactions: model.backbone.interactions.map((interaction) => ({
              ...interaction,
              messages: interaction.messages.map((message) =>
                message.id === "msg-submit-order"
                  ? { ...message, label: "Renamed by Agent" }
                  : message,
              ),
            })),
          },
        },
        meta: { ...mock.runtime.current.meta, revision: 2 },
      });
    });
    expect(required(".item", dock()).textContent).toContain("Renamed by Agent");
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        model: { ...mock.runtime.current.model, views: [] },
        meta: { ...mock.runtime.current.meta, revision: 3 },
      });
    });
    expect(dock().querySelectorAll(".item")).toHaveLength(0);
    expect(container.textContent).toContain("No views");
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        model,
        meta: {
          ...mock.runtime.current.meta,
          revision: 4,
          citations: { seq: 2, citations: [{ locator }], panelOpen: true },
        },
      });
    });
    expect(dock().querySelectorAll(".item")).toHaveLength(1);
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        model,
        meta: {
          ...mock.runtime.current.meta,
          bundle: { cid: "bafynew", typeCid: "bafytype" },
          revision: 1,
          citations: null,
        },
      });
    });
    expect(dock().querySelectorAll(".item")).toHaveLength(0);
    await update(() => {
      root?.unmount();
    });
    root = null;
    expect(mock.listeners.size).toBe(0);
    expect(mock.hostListeners.size).toBe(0);
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });

  it("preserves read-only exports, cross-view navigation, locale and explicit close errors", async () => {
    const mock = await mount();
    await showSequence();
    await update(() => {
      required('main [data-uml-id="msg-submit-order"]').dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true }),
      );
    });
    expect(
      required('[role="tab"][aria-selected="true"]').textContent,
    ).toContain("Order");
    await click(required('button[aria-label="Export SVG"]'));
    expect(createObjectURL).toHaveBeenCalled();
    await click(required('button[aria-label="Export Mermaid"]'));
    expect(required<HTMLTextAreaElement>("textarea").readOnly).toBe(true);
    expect(container.querySelector("input, form")).toBeNull();
    await click(required('[role="dialog"] button[aria-label="Close"]'));
    await update(() => {
      mock.emitHost({ theme: "dark", locale: "zh-CN" });
    });
    expect(required(".uml-studio").dataset.theme).toBe("dark");
    expect(required(".uml-studio").dataset.locale).toBe("zh-CN");
    await click(required('button[aria-label="Switch to English"]'));
    mock.close.mockRejectedValueOnce(new Error("Host close failed"));
    await click(required('button[aria-label="Close"]'));
    expect(required('[role="alert"]').textContent).toContain(
      "Host close failed",
    );
  });

  it("repositions citation overlays when the canvas viewport style or size changes", async () => {
    const mock = await mount();
    await showSequence();
    const message = required('main [data-uml-id="msg-submit-order"]');
    let offsetX = 120;
    const rect = (): DOMRect => ({
      x: offsetX,
      y: 80,
      top: 80,
      left: offsetX,
      right: offsetX + 180,
      bottom: 120,
      width: 180,
      height: 40,
      toJSON: () => ({}),
    });
    message.getBoundingClientRect = rect;
    const locator = elementLocator(
      "view-checkout-seq",
      "message",
      "msg-submit-order",
    );
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 1,
            citations: [{ locator, ref: 1 }],
            panelOpen: true,
            scroll: false,
          },
        },
      });
    });
    const overlayBox = () =>
      required<HTMLElement>(".overlay .box-selected", dock()).style.left;
    expect(overlayBox()).toBe("120px");

    offsetX = 340;
    await update(() => {
      required<HTMLElement>("main .uml-canvas-stage").style.transform =
        "translate(220px, 0px)";
    });
    expect(overlayBox()).toBe("340px");
  });

  it("navigates across views and scrolls to the target when clicking Go to in the citations dock", async () => {
    const mock = await mount();
    const seqLocator = elementLocator(
      "view-checkout-seq",
      "message",
      "msg-submit-order",
    );
    const stateLocator = elementLocator(
      "view-order-state",
      "state",
      "reserving-stock",
    );
    await update(() => {
      mock.emit({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 1,
            citations: [
              { locator: stateLocator, ref: 1 },
              { locator: seqLocator, ref: 2 },
            ],
            panelOpen: true,
            scroll: false,
          },
        },
      });
    });
    expect(
      required('[role="tab"][aria-selected="true"]').textContent,
    ).toContain("Order");
    const scroll = vi.spyOn(SVGElement.prototype, "scrollIntoView");
    scroll.mockClear();
    await click(
      required(
        `.item[data-locator="${seqLocator}"] [data-action="focus"]`,
        dock(),
      ),
    );
    expect(
      required('[role="tab"][aria-selected="true"]').textContent,
    ).toContain("Checkout");
    expect(
      required('main [data-uml-id="msg-submit-order"]').getAttribute(
        "data-selected",
      ),
    ).toBe("true");
    expect(scroll).toHaveBeenCalled();
    scroll.mockRestore();
  });
});
