// @vitest-environment jsdom
import {
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSessionState,
  type ViewerEmbeddedSessionHostBridgeOptions,
  type EmbeddedSessionHostBridge,
} from "@ipab/viewer-sdk/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  focusStateSchema,
  type FocusState,
  type TowerModel,
} from "../src/shared/model.js";
import {
  createHeteroTowerDemoModel,
  createHeteroTowerReevalModel,
} from "../src/shared/samples.js";
import {
  buildFocusModelContext,
  createRuntimeTowerClient,
  snapshotFromViewState,
} from "../src/web/api.js";
import {
  buildFullscreenControlParams,
  describeDegradedReason,
  describeEmbedError,
  EmbeddedSessionFrame,
  type EmbeddedSessionFrameProps,
  type HostBridgeFactory,
} from "../src/web/EmbeddedSessionFrame.js";
import { CAPSULE_STATUS_COLORS } from "../src/web/FloatingCapsule.js";
import {
  clampCapsulePosition,
  computeFloatingMenuPlacement,
  createEmbedLifecycleGate,
  defaultCapsulePosition,
  layerSlotKey,
} from "../src/web/layout.js";
import { mountTowerWorkbench, startTowerWorkbench } from "../src/web/main.js";
import {
  isTowerTargetValid,
  Workbench,
  type WorkbenchTargetBridge,
} from "../src/web/Workbench.js";
import type { EmbedOpenResult } from "../src/server/embed-bridge.js";
import type {
  EmbedDegradedReason,
  EmbedMcpAppSessionHandle,
} from "@ipab/mcp-apps-sdk/view";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function makeRuntime() {
  let state: ViewerSessionState<TowerModel> = {
    model: createHeteroTowerDemoModel({
      wikiSchemaCid: "schema-wiki",
      umlSchemaCid: "schema-uml",
      weeklySchemaCid: "schema-weekly",
      blueprintBundleCid: "blueprint-v1",
      l1BundleCid: "deliverable-1",
      l2BundleCid: "deliverable-2",
      l3BundleCid: "deliverable-3",
    }),
    meta: {
      revision: 1,
      confirmedCid: "tower-v1",
      dirty: false,
      readOnly: false,
      status: "open",
      bundle: { cid: "tower-v1", typeCid: "schema-tower" },
      target: null,
      pendingDraft: null,
    },
  };
  const listeners = new Set<(next: ViewerSessionState<TowerModel>) => void>();
  const bridges: ViewerEmbeddedSessionHostBridgeOptions[] = [];
  const bridgeTeardown = vi.fn(() => Promise.resolve());
  const updateControlParams = vi.fn();
  const bridgeFactory: HostBridgeFactory = (options) => {
    bridges.push(options);
    if ("iframe" in options) options.iframe.src = options.handle.frameUrl;
    return {
      state: { phase: "opening", generation: options.generation ?? 1 },
      controlParams: {
        displayMode: "fullscreen",
        theme: "system",
        readOnly: true,
        sizing: { mode: "fixed", width: { kind: "fill" }, height: 720 },
      },
      hostContext: {
        theme: "light",
        displayMode: "fullscreen",
        containerDimensions: { width: 1280, height: 720 },
        ipab: { embedded: true, readOnly: true },
      },
      updateControlParams,
      teardown: bridgeTeardown,
      dispose: vi.fn(),
      notifyToolInputPartial: () => false,
      notifyToolInput: () => false,
      notifyToolResult: () => false,
      notifyToolCancelled: () => false,
    } satisfies EmbeddedSessionHostBridge;
  };
  let embedAvailable = false;
  let focus: FocusState | undefined;
  let embedSeq = 0;
  const query = vi.fn<ViewerRuntime<TowerModel>["query"]>((name, input) => {
    if (name === "read_tower") {
      const snapshot = snapshotFromViewState(state, {
        embedAvailable,
        appCid: "tower-viewer",
        ...(focus ? { focus } : {}),
      });
      return Promise.resolve({ content: [], structuredContent: snapshot });
    }
    if (name === "read_layer_preview")
      return Promise.resolve({
        content: [],
        structuredContent: { preview: null },
      });
    if (name === "set_focus") {
      focus = focusStateSchema.parse(input?.["focus"]);
      return Promise.resolve({ content: [] });
    }
    if (name === "embed_open")
      return Promise.resolve({
        content: [],
        structuredContent: {
          available: true,
          ok: true,
          handle: {
            embedId: `embed-${String(++embedSeq)}`,
            childSessionId: `child-${String(embedSeq)}`,
            attachMode: "ephemeral_spawn",
            status: "active",
            readOnly: input?.["readOnly"],
            uiKind: "mcp-app",
            viewUri: "ui://child/view",
            frameUrl: "http://localhost/child",
            prefersBorder: true,
          },
        },
      });
    if (name === "embed_detach")
      return Promise.resolve({
        content: [],
        structuredContent: { embedId: input?.["embedId"], outcome: "closed" },
      });
    if (name === "embed_rpc" || name === "embed_events")
      return Promise.resolve({
        content: [],
        structuredContent: { embedId: input?.["embedId"], payload: {} },
      });
    return Promise.reject(new Error(`Unexpected query: ${name}`));
  });
  const scheduleModelContext = vi.fn<
    ViewerRuntime<TowerModel>["scheduleModelContext"]
  >(() => Promise.resolve());
  const close = vi.fn(() => Promise.resolve());
  const runtime: ViewerRuntime<TowerModel> = {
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
    subscribeHostContext: () => () => undefined,
    scheduleModelContext,
    sendMessage: vi.fn(() => Promise.resolve()),
    createEmbeddedSessionHostBridge: vi.fn(bridgeFactory),
    query,
    setViewState: vi.fn(() => Promise.resolve(state)),
    close,
  };
  return {
    runtime,
    query,
    bridges,
    bridgeTeardown,
    updateControlParams,
    listeners,
    scheduleModelContext,
    close,
    enableEmbeds() {
      embedAvailable = true;
    },
    update(next: ViewerSessionState<TowerModel>) {
      state = next;
      for (const listener of listeners) listener(next);
    },
  };
}

let container: HTMLDivElement;
let root: Root | undefined;
let dispose: (() => void) | undefined;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 720,
  });
});
afterEach(() => {
  act(() => {
    dispose?.();
    root?.unmount();
  });
  dispose = undefined;
  root = undefined;
  container.remove();
  vi.useRealTimers();
});
async function flush() {
  for (let index = 0; index < 8; index++)
    await act(async () => {
      await Promise.resolve();
    });
}
function button(text: string): HTMLButtonElement {
  const result = Array.from(container.querySelectorAll("button")).find((node) =>
    node.textContent.includes(text),
  );
  if (!result) throw new Error(`Missing button: ${text}`);
  return result;
}
function click(node: HTMLElement) {
  act(() => {
    node.click();
  });
}
function pointer(type: string, x: number, y: number) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event;
}

function mcpHandle(embedId = "frame-1"): EmbedMcpAppSessionHandle {
  return {
    embedId,
    childSessionId: `child-${embedId}`,
    attachMode: "ephemeral_spawn",
    status: "active",
    readOnly: true,
    uiKind: "mcp-app",
    viewUri: "ui://child/view",
    frameUrl: "http://localhost/child",
    embedShellUrl: "http://localhost/embed",
    webUrl: "http://localhost/session",
    prefersBorder: true,
  };
}
function makeFrame() {
  const mock = makeRuntime();
  const client = createRuntimeTowerClient(mock.runtime);
  const embedOpen = vi.fn<
    EmbeddedSessionFrameProps["transportClient"]["embedOpen"]
  >(() => Promise.resolve({ available: true, ok: true, handle: mcpHandle() }));
  const embedDetach = vi.fn<
    EmbeddedSessionFrameProps["transportClient"]["embedDetach"]
  >((input) =>
    Promise.resolve({
      embedId: input.embedId,
      childSessionId: "child-1",
      outcome: { kind: "detached" },
    }),
  );
  const props: EmbeddedSessionFrameProps = {
    slotKey: "layer:l1-brief",
    targetKind: "deliverable",
    targetLabel: "L1",
    bundleCid: "deliverable-1",
    resolvedAppCid: null,
    appSource: "swarm_default",
    readOnly: true,
    viewportHeight: 720,
    embedAvailable: true,
    towerViewerCid: null,
    transportClient: { ...client, embedOpen, embedDetach },
    lifecycleGate: createEmbedLifecycleGate(),
    createHostBridge: (options) =>
      mock.runtime.createEmbeddedSessionHostBridge(options),
  };
  root = createRoot(container);
  const render = async (overrides: Partial<EmbeddedSessionFrameProps> = {}) => {
    act(() => {
      root!.render(<EmbeddedSessionFrame {...props} {...overrides} />);
    });
    await flush();
  };
  return { ...mock, props, embedOpen, embedDetach, render };
}

describe("read-only Tower Viewer", { tags: ["mock"] }, () => {
  it("renders a zero-chrome read-only workbench, browsing and authoritative session metadata without writes", async () => {
    const mock = makeRuntime();
    act(() => {
      dispose = mountTowerWorkbench(container, mock.runtime);
    });
    await flush();
    expect(container.querySelector(".tower-canvas-root")).not.toBeNull();
    expect(container.querySelector(".topbar")).toBeNull();
    expect(container.querySelector("input, textarea, select, form")).toBeNull();
    const capsule =
      container.querySelector<HTMLButtonElement>(".floating-capsule")!;
    expect(capsule.getAttribute("aria-expanded")).toBe("false");
    click(capsule);
    click(button("会话"));
    expect(container.textContent).toContain("revision: 1");
    expect(container.textContent).toContain("dirty: false");
    expect(container.textContent).toContain("confirmedCid: tower-v1");
    expect(container.textContent).not.toMatch(
      /重试保存|可编辑|手动绑定|确认并保存/,
    );
    expect(
      Array.from(container.querySelectorAll("button")).some((node) =>
        /保存|确认|解决|绑定|挂回/.test(node.textContent),
      ),
    ).toBe(false);
    click(button("刷新"));
    await flush();
    expect(mock.query).toHaveBeenCalledWith("read_tower", {});
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )!.shadowRoot!;
    click(shadow.querySelector<HTMLButtonElement>(".fab")!);
    const pick = shadow.querySelector<HTMLButtonElement>(
      'button[aria-label="完成"]',
    )!;
    click(
      container.querySelector<HTMLElement>('[data-ipab-target="session"]')!,
    );
    expect(shadow.textContent).toContain("1 项引用");
    click(pick);
    act(() => {
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          revision: 2,
          dirty: true,
          confirmedCid: "tower-saved",
        },
      });
    });
    await flush();
    expect(container.textContent).toContain("revision: 2");
    expect(container.textContent).toContain("dirty: true");
    expect(container.textContent).toContain("confirmedCid: tower-saved");
    expect(
      mock.query.mock.calls.every(([name]) =>
        ["read_tower", "read_layer_preview", "set_focus"].includes(name),
      ),
    ).toBe(true);
    act(() => {
      dispose?.();
    });
    dispose = undefined;
    expect(mock.listeners.size).toBe(0);
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });

  it("keeps all citation targets annotated, syncs [1]/[2] picking, and applies Agent panel/picking/focus directives", async () => {
    const mock = makeRuntime();
    const client = createRuntimeTowerClient(mock.runtime);
    const targetBridge: WorkbenchTargetBridge = {};
    const selection = mountViewerSelection(mock.runtime, {
      strategy: {
        type: "dom",
        root: container,
        onFocusTarget: (locator, options) =>
          targetBridge.onFocusTarget?.(locator, options),
        isTargetValid: (locator) =>
          targetBridge.isTargetValid
            ? targetBridge.isTargetValid(locator)
            : true,
      },
      document,
      zIndex: { overlay: 350, dock: 400 },
      debounceMs: 0,
    });
    const sync = vi.spyOn(selection, "syncDom");
    root = createRoot(container);
    act(() => {
      root!.render(
        <Workbench
          client={client}
          selection={selection}
          targetBridge={targetBridge}
        />,
      );
    });
    dispose = () => {
      selection.dispose();
    };
    await flush();
    const targets =
      container.querySelectorAll<HTMLElement>("[data-ipab-target]");
    expect(targets.length).toBeGreaterThan(10);
    for (const target of targets) {
      for (const attr of [
        "data-ipab-label",
        "data-ipab-kind",
        "data-ipab-excerpt",
      ]) {
        expect(target.getAttribute(attr)).toBeTruthy();
      }
    }
    click(container.querySelector<HTMLButtonElement>(".floating-capsule")!);
    selection.setPicking(true);
    const layer = container.querySelector<HTMLElement>(
      '[data-ipab-target="layer:l1-brief"]',
    )!;
    const blueprint = container.querySelector<HTMLElement>(
      '[data-ipab-target="blueprint"]',
    )!;
    act(() => {
      layer.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
      blueprint.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
    expect(
      selection.getSnapshot().items.map((item) => [item.ref, item.locator]),
    ).toEqual([
      [1, "layer:l1-brief"],
      [2, "blueprint"],
    ]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const context = mock.scheduleModelContext.mock.calls
      .filter(([params]) =>
        Array.isArray(params?.structuredContent?.["citations"]),
      )
      .at(-1)?.[0];
    expect(context?.structuredContent?.["citations"]).toMatchObject([
      { ref: 1, tag: "[1]", locator: "layer:l1-brief" },
      { ref: 2, tag: "[2]", locator: "blueprint" },
    ]);
    selection.setPicking(false);
    click(container.querySelector<HTMLButtonElement>(".floating-capsule")!);
    act(() => {
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: {
            seq: 1,
            citations: [
              { locator: "layer:l2-architecture:status", ref: 1 },
              { locator: "session", ref: 2 },
            ],
            panelOpen: true,
            picking: true,
            focus: 1,
          },
        },
      });
    });
    await flush();
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(selection.getSnapshot()).toMatchObject({
      expanded: true,
      picking: true,
    });
    expect(selection.getSnapshot().items.map((item) => item.locator)).toEqual([
      "layer:l2-architecture:status",
      "session",
    ]);
    expect(
      container
        .querySelector(".floating-capsule")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-menu-tab="consensus"]')
        ?.hasAttribute("hidden"),
    ).toBe(false);
    expect(document.activeElement?.getAttribute("data-ipab-target")).toBe(
      "layer:l2-architecture:status",
    );
    expect(sync).toHaveBeenCalled();
    act(() => {
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: { seq: 2, focus: 2, picking: false },
        },
      });
    });
    await flush();
    expect(
      container
        .querySelector('[data-menu-tab="session"]')
        ?.hasAttribute("hidden"),
    ).toBe(false);
    act(() => {
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          bundle: { cid: "tower-v2", typeCid: "schema-tower" },
          citations: null,
        },
      });
    });
    await flush();
    expect(selection.getSnapshot().items).toEqual([]);
  });

  it("forces read-only embedded bridge control, resizes without reopening and preserves a bounded keep-alive pool", async () => {
    const mock = makeRuntime();
    mock.enableEmbeds();
    root = createRoot(container);
    act(() => {
      root!.render(
        <Workbench
          client={createRuntimeTowerClient(mock.runtime)}
          lifecycleGate={createEmbedLifecycleGate()}
          createHostBridge={(options) =>
            mock.runtime.createEmbeddedSessionHostBridge(options)
          }
        />,
      );
    });
    await flush();
    expect(mock.bridges.length).toBe(1);
    expect(mock.bridges[0]?.controlParams).toMatchObject({
      readOnly: true,
      displayMode: "fullscreen",
    });
    expect(mock.query).toHaveBeenCalledWith(
      "embed_open",
      expect.objectContaining({ readOnly: true }),
    );
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 900,
    });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(mock.updateControlParams).toHaveBeenCalledWith(
      expect.objectContaining({
        readOnly: true,
        sizing: { mode: "fixed", width: { kind: "fill" }, height: 900 },
      }),
    );
    expect(mock.bridges.length).toBe(1);
    click(container.querySelector<HTMLButtonElement>(".floating-capsule")!);
    for (const title of ["Blueprint ·", "L1 ·", "L2 ·", "L3 ·"]) {
      click(button(title));
      await flush();
      expect(
        container.querySelectorAll(".embed-slot-pane").length,
      ).toBeLessThanOrEqual(3);
    }
    expect(mock.query).toHaveBeenCalledWith("embed_detach", expect.anything());
    expect(mock.bridgeTeardown).toHaveBeenCalled();
    expect(
      mock.bridges.every((options) => options.controlParams?.readOnly === true),
    ).toBe(true);
    const options = mock.bridges.at(-1)!;
    if (!("transport" in options))
      throw new Error("Expected MCP bridge transport");
    await options.transport.rpc({
      embedId: options.handle.embedId,
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(mock.query).toHaveBeenCalledWith("embed_rpc", expect.anything());
    await options.transport.events({
      embedId: options.handle.embedId,
      afterSeq: 0,
      timeoutMs: 100,
    });
    expect(mock.query).toHaveBeenCalledWith("embed_events", expect.anything());
  });

  it("preserves capsule drag, viewport clamping and the three menu close paths", async () => {
    const mock = makeRuntime();
    root = createRoot(container);
    act(() => {
      root!.render(
        <Workbench client={createRuntimeTowerClient(mock.runtime)} />,
      );
    });
    await flush();
    const capsule =
      container.querySelector<HTMLButtonElement>(".floating-capsule")!;
    capsule.setPointerCapture = vi.fn();
    expect(capsule.style.left).toBe("1040px");
    click(capsule);
    expect(capsule.getAttribute("aria-expanded")).toBe("true");
    click(container.querySelector<HTMLElement>(".menu-backdrop")!);
    expect(capsule.getAttribute("aria-expanded")).toBe("false");
    click(capsule);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(capsule.getAttribute("aria-expanded")).toBe("false");
    click(capsule);
    click(capsule);
    expect(capsule.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      capsule.dispatchEvent(pointer("pointerdown", 1040, 660));
      window.dispatchEvent(pointer("pointermove", 800, 500));
    });
    expect(container.querySelector(".drag-shield")).not.toBeNull();
    expect(capsule.style.left).toBe("800px");
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(container.querySelector(".drag-shield")).toBeNull();
    act(() => {
      capsule.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 2 }),
      );
    });
    click(capsule);
    expect(capsule.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      capsule.dispatchEvent(pointer("pointerdown", 800, 500));
      window.dispatchEvent(pointer("pointermove", 802, 501));
    });
    expect(container.querySelector(".drag-shield")).toBeNull();
    act(() => {
      capsule.dispatchEvent(pointer("pointerup", 802, 501));
      capsule.dispatchEvent(pointer("pointercancel", 802, 501));
      capsule.dispatchEvent(new Event("lostpointercapture", { bubbles: true }));
    });
  });

  it("does not revive an unmounted read-only workbench from pending snapshot or preview queries", async () => {
    const mock = makeRuntime();
    let resolveSnapshot!: (
      snapshot: ReturnType<typeof snapshotFromViewState>,
    ) => void;
    let resolvePreview!: (preview: null) => void;
    const client = {
      ...createRuntimeTowerClient(mock.runtime),
      refreshSnapshot: () =>
        new Promise<ReturnType<typeof snapshotFromViewState>>((resolve) => {
          resolveSnapshot = resolve;
        }),
      readLayerPreview: () =>
        new Promise<null>((resolve) => {
          resolvePreview = resolve;
        }),
    };
    root = createRoot(container);
    act(() => {
      root!.render(<Workbench client={client} />);
    });
    await flush();
    act(() => {
      root!.unmount();
    });
    root = undefined;
    resolveSnapshot(snapshotFromViewState(mock.runtime.current));
    resolvePreview(null);
    await flush();
    expect(container.children).toHaveLength(0);
    expect(mock.listeners.size).toBe(0);
  });

  it("surfaces query failures instead of reporting a successful refresh", async () => {
    const mock = makeRuntime();
    mock.query.mockRejectedValue(new Error("offline"));
    root = createRoot(container);
    act(() => {
      root!.render(
        <Workbench client={createRuntimeTowerClient(mock.runtime)} />,
      );
    });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "offline",
    );
    const healthy = makeRuntime();
    const client = {
      ...createRuntimeTowerClient(healthy.runtime),
      readLayerPreview: () => Promise.reject(new Error("preview unavailable")),
      setFocus: vi
        .fn(() => Promise.resolve())
        .mockRejectedValue("focus unavailable"),
    };
    act(() => {
      root!.render(<Workbench key="preview-errors" client={client} />);
    });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "preview unavailable",
    );
    click(button("Blueprint ·"));
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "focus unavailable",
    );
  });

  it("exposes only read queries and navigation through the browser adapter", async () => {
    const mock = makeRuntime();
    const client = createRuntimeTowerClient(mock.runtime);
    expect(client).not.toHaveProperty("save");
    expect(client).not.toHaveProperty("putDeliverable");
    const snapshot = await client.refreshSnapshot();
    expect(
      buildFocusModelContext(snapshot, { target: "blueprint", layerId: null })
        .structuredContent,
    ).toMatchObject({ target: "blueprint" });
    expect(
      buildFocusModelContext(snapshot, snapshot.focus).structuredContent,
    ).toMatchObject({ target: "layer" });
    await client.setFocus({ focus: { target: "blueprint", layerId: null } });
    await client.closeSession();
    expect(mock.close).toHaveBeenCalledOnce();
    mock.query.mockResolvedValue({
      isError: true,
      content: [{ type: "text", text: "Query denied" }],
    });
    await expect(client.refreshSnapshot()).rejects.toThrow("Query denied");
    mock.query.mockResolvedValue({
      isError: true,
      content: [
        { type: "text", text: "   " },
        { type: "image", mimeType: "image/png", data: "AA==" },
      ],
    });
    await expect(client.refreshSnapshot()).rejects.toThrow(
      "Query read_tower failed.",
    );
  });

  it("reveals Agent and panel citations via onFocusTarget across hidden embeds and tabs, honors scroll:false, validates targets, and cancels focus on unmount", async () => {
    const mock = makeRuntime();
    act(() => {
      dispose = mountTowerWorkbench(container, mock.runtime);
    });
    await flush();
    click(button("Blueprint ·"));
    await flush();
    const scroll = vi.fn();
    for (const target of container.querySelectorAll<HTMLElement>(
      "[data-ipab-target]",
    )) {
      target.scrollIntoView = scroll;
    }
    let seq = 0;
    const direct = async (
      fields: Omit<
        NonNullable<ViewerSessionState<TowerModel>["meta"]["citations"]>,
        "seq"
      >,
    ) => {
      act(() => {
        mock.update({
          ...mock.runtime.current,
          meta: {
            ...mock.runtime.current.meta,
            citations: { seq: ++seq, ...fields },
          },
        });
      });
      await flush();
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await flush();
    };
    await direct({ citations: [{ locator: "blueprint" }], focus: "blueprint" });
    expect(
      container
        .querySelector(".floating-capsule")
        ?.getAttribute("data-capsule-tone"),
    ).toBe("blueprint");
    expect(document.activeElement?.getAttribute("data-ipab-target")).toBe(
      "blueprint",
    );
    expect(scroll).toHaveBeenCalled();
    scroll.mockClear();
    await direct({
      citations: [{ locator: "embed:layer:l1-brief:status" }],
      focus: "embed:layer:l1-brief:status",
      scroll: false,
    });
    expect(
      container
        .querySelector('[data-slot-key="layer:l1-brief"]')
        ?.hasAttribute("hidden"),
    ).toBe(false);
    expect(scroll).not.toHaveBeenCalled();
    await direct({ focus: "embed:blueprint:status" });
    expect(
      container
        .querySelector('[data-slot-key="blueprint"]')
        ?.hasAttribute("hidden"),
    ).toBe(false);
    await direct({
      citations: [
        { locator: "session" },
        { locator: "layer:l1-brief:card" },
        { locator: "orphan:l0-old" },
      ],
      panelOpen: true,
      focus: 1,
    });
    expect(
      container
        .querySelector('[data-menu-tab="session"]')
        ?.hasAttribute("hidden"),
    ).toBe(false);
    // Clicking Locate in the Citations panel also invokes onFocusTarget
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )!.shadowRoot!;
    const layerCardLocate = shadow.querySelector<HTMLButtonElement>(
      '.item[data-locator="layer:l1-brief:card"] button[data-action="focus"]',
    )!;
    click(layerCardLocate);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    await flush();
    expect(
      container.querySelector('[data-menu-tab="nav"]')?.hasAttribute("hidden"),
    ).toBe(false);
    await direct({ focus: "orphan:l0-old" });
    await direct({ focus: "layer:l1-brief:empty" });
    await direct({ focus: "missing-target" });
    await direct({ focus: 99 });
    await direct({ panelOpen: true });
    // Rapid consecutive focus supersedes pending animation frame
    act(() => {
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: { seq: ++seq, focus: "embed:blueprint" },
        },
      });
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: { seq: ++seq, focus: "tower" },
        },
      });
    });
    await flush();
    // Validate isTowerTargetValid across all locator kinds
    const reevalModel = createHeteroTowerReevalModel({
      wikiSchemaCid: "schema-wiki",
      umlSchemaCid: "schema-uml",
      weeklySchemaCid: "schema-weekly",
      blueprintBundleCid: "blueprint-v1",
      blueprintV2BundleCid: "blueprint-v2",
      l1BundleCid: "deliverable-1",
      l1V2BundleCid: "deliverable-1-v2",
      l2BundleCid: "deliverable-2",
      l3BundleCid: "deliverable-3",
    });
    reevalModel.blueprint.layers[1]!.prompt = "Updated L2 prompt";
    reevalModel.deliverables["l1-brief"]!.feedback.push({
      id: "fb-1",
      createdAt: "2026-12-17T00:00:00.000Z",
      message: "needs update",
      resolved: false,
    });
    reevalModel.deliverables["orphan-legacy"] = {
      kind: "tower-layer-meta",
      version: 3,
      layerId: "orphan-legacy",
      title: "Archived",
      bundleCid: "bafy-old",
      inlined: false,
      baseRefs: {},
      consensusEvents: [],
      feedback: [],
    };
    const reevalSnap = snapshotFromViewState(
      {
        model: reevalModel,
        meta: mock.runtime.current.meta,
      },
      {
        inspections: {
          "l1-brief": {
            bundleCid: "deliverable-1-v2",
            reachable: true,
            files: [],
            actualSchemaCid: "schema-wiki",
            resolvedAppCid: null,
            appSource: "swarm_default",
          },
          "l2-architecture": {
            bundleCid: "deliverable-2",
            reachable: true,
            files: [],
            actualSchemaCid: "schema-uml",
            resolvedAppCid: null,
            appSource: "swarm_default",
          },
          "l3-delivery": {
            bundleCid: "deliverable-3",
            reachable: true,
            files: [],
            actualSchemaCid: "schema-weekly",
            resolvedAppCid: null,
            appSource: "swarm_default",
          },
        },
      },
    );
    expect(isTowerTargetValid(reevalSnap, "tower")).toBe(true);
    expect(isTowerTargetValid(reevalSnap, "embed:blueprint:status")).toBe(true);
    expect(
      isTowerTargetValid(reevalSnap, "embed:blueprint:layer:l1-brief"),
    ).toBe(true);
    expect(
      isTowerTargetValid(reevalSnap, "embed:blueprint:layer:missing"),
    ).toBe(false);
    expect(isTowerTargetValid(reevalSnap, "orphan:orphan-legacy")).toBe(true);
    expect(isTowerTargetValid(reevalSnap, "orphan:missing")).toBe(false);
    expect(isTowerTargetValid(reevalSnap, "embed:layer:l1-brief:status")).toBe(
      true,
    );
    expect(isTowerTargetValid(reevalSnap, "layer:l1-brief:card")).toBe(true);
    expect(isTowerTargetValid(reevalSnap, "layer:l1-brief:empty")).toBe(false);
    expect(isTowerTargetValid(reevalSnap, "layer:l1-brief:prompt-diff")).toBe(
      false,
    );
    expect(
      isTowerTargetValid(reevalSnap, "layer:l2-architecture:prompt-diff"),
    ).toBe(true);
    expect(isTowerTargetValid(reevalSnap, "layer:l3-delivery:evaluation")).toBe(
      true,
    );
    expect(
      isTowerTargetValid(reevalSnap, "layer:l2-architecture:base:l1-brief"),
    ).toBe(true);
    expect(isTowerTargetValid(reevalSnap, "layer:l1-brief:feedback:fb-1")).toBe(
      true,
    );
    expect(isTowerTargetValid(reevalSnap, "layer:l1-brief:consensus:0")).toBe(
      true,
    );
    expect(isTowerTargetValid(reevalSnap, "layer:l1-brief:consensus:99")).toBe(
      false,
    );
    expect(isTowerTargetValid(reevalSnap, "layer:missing")).toBe(false);
    expect(isTowerTargetValid(reevalSnap, "unknown-locator")).toBe(false);
    act(() => {
      mock.update({
        ...mock.runtime.current,
        meta: {
          ...mock.runtime.current.meta,
          citations: { seq: ++seq, focus: "tower" },
        },
      });
    });
    await flush();
    act(() => {
      dispose?.();
    });
    dispose = undefined;
    expect(mock.listeners.size).toBe(0);
  });

  it("handles Agent load/update removing the current layer and represents missing deliverables without edit controls", async () => {
    const mock = makeRuntime();
    const initial = snapshotFromViewState(mock.runtime.current, {
      focus: { target: "layer", layerId: "missing-layer" },
    });
    let listener:
      | ((snapshot: ReturnType<typeof snapshotFromViewState>) => void)
      | undefined;
    let snapshot = initial;
    const client = {
      ...createRuntimeTowerClient(mock.runtime),
      initial,
      refreshSnapshot: () => Promise.resolve(snapshot),
      subscribe(next: typeof listener) {
        listener = next;
        return () => {
          listener = undefined;
        };
      },
    };
    root = createRoot(container);
    act(() => {
      root!.render(
        <Workbench client={client} initialCapsulePosition={{ x: 20, y: 30 }} />,
      );
    });
    await flush();
    const model = structuredClone(mock.runtime.current.model);
    model.blueprint.layers = model.blueprint.layers.slice(1);
    delete model.project.description;
    delete model.blueprint.description;
    for (const layer of model.blueprint.layers)
      delete model.deliverables[layer.id]!.bundleCid;
    snapshot = snapshotFromViewState(
      {
        model,
        meta: { ...mock.runtime.current.meta, revision: 3, dirty: true },
      },
      { focus: initial.focus },
    );
    act(() => {
      listener?.(snapshot);
    });
    await flush();
    expect(
      container.querySelector('[data-testid="empty-layer-canvas"]'),
    ).not.toBeNull();
    expect(container.querySelector("input,textarea,form")).toBeNull();
    expect(container.textContent).toContain("请通过 Agent 写入");
    snapshot = { ...snapshot, focus: { target: "blueprint", layerId: null } };
    act(() => {
      listener?.(snapshot);
    });
    await flush();
    expect(
      container
        .querySelector(".floating-capsule")
        ?.getAttribute("data-capsule-tone"),
    ).toBe("blueprint");
    snapshot = { ...snapshot, meta: { ...snapshot.meta, status: "closed" } };
    act(() => {
      listener?.(snapshot);
    });
    await flush();
    expect(container.textContent).toContain("closed");
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 0,
    });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(
      container.querySelector<HTMLElement>(".floating-capsule")?.style.left,
    ).toBe("20px");
  });

  it("does not deliver stale snapshot queries after Agent reload or unmount and surfaces malformed responses", async () => {
    const mock = makeRuntime();
    const client = createRuntimeTowerClient(mock.runtime);
    let resolveQuery!: (
      result: Awaited<ReturnType<ViewerRuntime<TowerModel>["query"]>>,
    ) => void;
    mock.query.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve;
        }),
    );
    const pending = client.refreshSnapshot();
    const current = mock.runtime.current;
    mock.update({
      ...current,
      meta: {
        ...current.meta,
        revision: 5,
        bundle: { ...current.meta.bundle, cid: "tower-new" },
      },
    });
    resolveQuery({ content: [], structuredContent: { invalid: true } });
    expect((await pending).meta.revision).toBe(5);
    mock.query.mockResolvedValueOnce({ content: [], structuredContent: {} });
    await expect(client.refreshSnapshot()).rejects.toThrow(
      "Invalid read_tower",
    );
    const seen = vi.fn();
    const unsubscribe = client.subscribe(seen);
    mock.query.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve;
        }),
    );
    mock.update(mock.runtime.current);
    unsubscribe();
    const count = seen.mock.calls.length;
    resolveQuery({
      content: [],
      structuredContent: { ...snapshotFromViewState(mock.runtime.current) },
    });
    await flush();
    expect(seen).toHaveBeenCalledTimes(count);
    const logger = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      const unsub = client.subscribe(() => undefined);
      mock.query.mockRejectedValueOnce(new Error("refresh failed"));
      mock.update(mock.runtime.current);
      await flush();
      expect(logger).toHaveBeenCalledWith(
        "Tower snapshot refresh failed",
        expect.any(Error),
      );
      mock.update({
        ...mock.runtime.current,
        meta: { ...mock.runtime.current.meta, status: "closed" },
      });
      unsub();
      mock.scheduleModelContext.mockRejectedValueOnce(
        new Error("context failed"),
      );
      client.publishFocusContext(client.initial, {
        target: "layer",
        layerId: "missing",
      });
      await flush();
      expect(logger).toHaveBeenCalledWith(
        "Tower focus context failed",
        expect.any(Error),
      );
    } finally {
      logger.mockRestore();
    }
    await expect(startTowerWorkbench(document)).rejects.toThrow(
      "Missing #tower-root",
    );
  });

  it("preserves bridge readiness, degradation, revocation and stale-callback isolation in read-only embeds", async () => {
    const frame = makeFrame();
    await frame.render();
    const options = frame.bridges[0]!;
    if (options.handle.uiKind !== "mcp-app")
      throw new Error("Expected MCP handle");
    const handle = options.handle;
    act(() => {
      options.onReady?.({
        embedId: options.handle.embedId,
        childSessionId: options.handle.childSessionId,
        viewUri: "ui://child/view",
      });
    });
    expect(
      container
        .querySelector("[data-embed-phase]")
        ?.getAttribute("data-embed-phase"),
    ).toBe("ready");
    const reasons: EmbedDegradedReason[] = [
      {
        kind: "blocked-by-host-csp",
        violatedDirective: "frame-src",
        blockedUri: "https://blocked.invalid",
      },
      { kind: "mount-timeout", elapsedMs: 3000 },
      { kind: "init-timeout", elapsedMs: 4000 },
      { kind: "web-app-only", webUrl: "https://example.invalid" },
      { kind: "no-ui" },
      { kind: "child-crashed", status: "crashed", reason: null },
    ];
    for (const reason of reasons) {
      act(() => {
        options.onStateChange?.({
          phase: "degraded",
          generation: 1,
          handle: options.handle,
          reason,
        });
      });
      expect(
        container
          .querySelector("[data-fallback-code]")
          ?.getAttribute("data-fallback-code"),
      ).toBe(reason.kind);
    }
    act(() => {
      options.onStateChange?.({
        phase: "error",
        generation: 1,
        code: "EMBED_FORBIDDEN",
        message: "denied",
        handle: options.handle,
      });
    });
    expect(container.textContent).toContain("EMBED_FORBIDDEN");
    act(() => {
      options.onStateChange?.({
        phase: "ready",
        generation: 1,
        handle,
        appliedHeightPx: 720,
      });
    });
    expect(
      container
        .querySelector("[data-embed-phase]")
        ?.getAttribute("data-embed-phase"),
    ).toBe("ready");
    act(() => {
      options.onClosed?.({
        embedId: options.handle.embedId,
        childSessionId: options.handle.childSessionId,
        status: "interrupted",
        reason: {
          code: "app_exit_nonzero",
          source: "app_exit",
          observedAt: "2026-12-17T00:00:00Z",
        },
      });
    });
    expect(container.textContent).toContain("app_exit_nonzero");
    act(() => {
      options.onError?.({ code: "EMBED_REVOKED", message: "revoked" });
    });
    expect(container.textContent).toContain("EMBED_REVOKED");
    await frame.render({ bundleCid: "deliverable-2" });
    act(() => {
      options.onReady?.({
        embedId: "stale",
        childSessionId: "stale",
        viewUri: "ui://child/view",
      });
      options.onStateChange?.({ phase: "opening", generation: 1 });
      options.onClosed?.({
        embedId: "stale",
        childSessionId: "stale",
        status: "detached",
        reason: null,
      });
      options.onError?.({ code: "EMBED_REVOKED", message: "stale" });
    });
    expect(
      container
        .querySelector("[data-embed-phase]")
        ?.getAttribute("data-embed-phase"),
    ).toBe("mounting");
    expect(frame.embedDetach).toHaveBeenCalled();
  });

  it("detaches a stale asynchronous embed open and presents structured transport/permission failures", async () => {
    const frame = makeFrame();
    let resolveOpen!: (result: EmbedOpenResult) => void;
    frame.embedOpen.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
    );
    await frame.render();
    await frame.render({ bundleCid: "deliverable-new" });
    resolveOpen({ available: true, ok: true, handle: mcpHandle("stale") });
    await flush();
    expect(frame.embedDetach).toHaveBeenCalledWith({
      embedId: "stale",
      dirtyPolicy: "negotiate-close",
    });
    frame.embedOpen.mockResolvedValueOnce({
      available: false,
      reason: "capability_not_granted",
      appCid: null,
      message: "allowlist required",
    });
    await frame.render({ bundleCid: "no-capability" });
    expect(container.textContent).toContain("allowlist required");
    frame.embedOpen.mockRejectedValueOnce(new Error("network down"));
    await frame.render({ bundleCid: "transport-error" });
    expect(container.textContent).toContain("network down");
    frame.embedOpen.mockRejectedValueOnce("raw transport failure");
    await frame.render({ bundleCid: "raw-error" });
    expect(container.textContent).toContain("raw transport failure");
    for (const code of [
      "EMBED_NO_APP_BOUND",
      "EMBED_FORBIDDEN",
      "EMBED_CYCLE_DETECTED",
      "EMBED_SELF_FORBIDDEN",
      "EMBED_SELF_APP_FORBIDDEN",
      "EMBED_QUOTA_EXCEEDED",
      "EMBED_READ_ONLY",
      "EMBED_NO_UI",
      "EMBED_INIT_TIMEOUT",
      "EMBED_REVOKED",
      "UNKNOWN",
    ]) {
      frame.embedOpen.mockResolvedValueOnce({
        available: true,
        ok: false,
        code,
        message: "",
      });
      await frame.render({ bundleCid: code });
      expect(
        container
          .querySelector("[data-fallback-code]")
          ?.getAttribute("data-fallback-code"),
      ).toBe(code);
      expect(container.textContent.length).toBeGreaterThan(20);
    }
    frame.embedOpen.mockResolvedValueOnce({
      available: true,
      ok: true,
      handle: {
        embedId: "web",
        childSessionId: "web",
        attachMode: "ephemeral_spawn",
        status: "active",
        readOnly: true,
        uiKind: "web-app",
        webUrl: "https://example.invalid",
      },
    });
    await frame.render({ bundleCid: "web" });
    expect(container.textContent).toContain("https://example.invalid");
    frame.embedOpen.mockResolvedValueOnce({
      available: true,
      ok: true,
      handle: {
        embedId: "none",
        childSessionId: "none",
        attachMode: "ephemeral_spawn",
        status: "active",
        readOnly: true,
        uiKind: "none",
      },
    });
    await frame.render({ bundleCid: "none" });
    expect(
      container
        .querySelector("[data-fallback-code]")
        ?.getAttribute("data-fallback-code"),
    ).toBe("no-ui");
  });

  it("annotates read-only fallback previews, files and Blueprint rules without enabling child editing", async () => {
    const frame = makeFrame();
    await frame.render({
      embedAvailable: false,
      resolvedAppCid: "app-note",
      deliverableInspection: {
        bundleCid: "deliverable-1",
        reachable: true,
        title: "Note",
        description: "Note description",
        actualSchemaCid: "schema-note",
        files: ["note.yaml"],
        resolvedAppCid: "app-note",
        appSource: "inline",
      },
      previewCard: {
        cid: "deliverable-1",
        schemaCid: "schema-note",
        contentType: "application/yaml",
        title: "Preview",
        description: "Preview description",
        layout: "large",
        source: "preview-file",
        degradedReason: null,
        thumbnail: {
          path: "preview.png",
          mimeType: "image/png",
          dataUrl: "data:image/png;base64,AA==",
          alt: "Note thumbnail",
          width: 1,
          height: 1,
          bytes: 1,
        },
      },
    });
    expect(container.querySelector("img")?.getAttribute("alt")).toBe(
      "Note thumbnail",
    );
    expect(
      container.querySelector('[data-ipab-kind="file"]')?.textContent,
    ).toContain("note.yaml");
    expect(
      container
        .querySelector('[data-ipab-kind="card"]')
        ?.getAttribute("data-ipab-excerpt"),
    ).toBe("Preview description");
    expect(container.textContent).toContain(
      "ipab open deliverable-1 --app app-note",
    );
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    click(button("复制配置"));
    click(button("复制命令"));
    await flush();
    expect(writeText.mock.calls).toHaveLength(2);
    expect(container.textContent).toContain("已复制");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    const model = frame.runtime.current.model;
    model.blueprint.layers[0]!.prompt = "Long rule ".repeat(100);
    model.blueprint.layers[0]!.expectedSchemaCid = null;
    delete model.blueprint.description;
    await frame.render({
      slotKey: "blueprint",
      targetKind: "blueprint",
      bundleCid: "blueprint-new",
      embedAvailable: false,
      blueprint: model.blueprint,
      blueprintMeta: {
        ...model.blueprintMeta,
        inlined: false,
        activeBundlePath: "blueprint/bundles/v0001",
      },
      lastBlueprintChange: {
        actor: "director",
        summary: "Approved revision",
        at: "2026-12-17T00:00:00Z",
      },
    });
    expect(container.textContent).toContain("Approved revision");
    expect(container.textContent).toContain("开放探索层");
    expect(
      container.querySelectorAll('tr[data-ipab-kind="layer"]'),
    ).toHaveLength(3);
    expect(container.textContent).toContain("…");
    expect(frame.embedOpen).not.toHaveBeenCalled();
  });

  it("keeps read-only embeds usable after teardown failure and ignores clean child closure", async () => {
    const frame = makeFrame();
    await frame.render();
    frame.bridgeTeardown.mockRejectedValueOnce(new Error("teardown failed"));
    await frame.render({ bundleCid: "after-teardown-failure" });
    expect(frame.embedDetach).toHaveBeenCalled();
    expect(frame.bridges).toHaveLength(2);
    const options = frame.bridges[1]!;
    act(() => {
      options.onStateChange?.({ phase: "opening", generation: 2 });
      options.onClosed?.({
        embedId: options.handle.embedId,
        childSessionId: options.handle.childSessionId,
        status: "detached",
        reason: null,
      });
    });
    expect(
      container
        .querySelector("[data-embed-phase]")
        ?.getAttribute("data-embed-phase"),
    ).toBe("mounting");
    const gate = createEmbedLifecycleGate();
    await gate.enqueueCleanup(() =>
      Promise.reject(new Error("cleanup failed")),
    );
    await gate.waitForPendingCleanups();
  });

  it("renders Agent-edited rule diffs, feedback, evaluations and archived deliverables with stable citations", async () => {
    const mock = makeRuntime();
    const model = createHeteroTowerReevalModel({
      wikiSchemaCid: "schema-wiki",
      umlSchemaCid: "schema-uml",
      weeklySchemaCid: "schema-weekly",
      blueprintBundleCid: "blueprint-v1",
      l1BundleCid: "deliverable-1",
      l2BundleCid: "deliverable-2",
      l3BundleCid: "deliverable-3",
      blueprintV2BundleCid: "blueprint-v2",
      l1V2BundleCid: "deliverable-v2",
    });
    model.deliverables["orphan-old"] = structuredClone(
      model.deliverables["l1-brief"]!,
    );
    model.deliverables["orphan-old"].layerId = "orphan-old";
    delete model.deliverables["orphan-old"].bundleCid;
    model.deliverables["l1-brief"]!.feedback.push({
      id: "agent-note",
      message: "Review this node",
      createdAt: "2026-12-17T00:00:00Z",
      resolved: false,
      anchor: "paragraph-1",
    });
    delete model.deliverables["l1-brief"]!.consensusEvents[0]!.note;
    const layer = model.blueprint.layers[0]!;
    layer.embed = { viewUri: "ui://custom/note" };
    const state = { model, meta: mock.runtime.current.meta };
    mock.update(state);
    const snapshot = snapshotFromViewState(state, {
      focus: { target: "blueprint", layerId: null },
      inspections: Object.fromEntries(
        model.blueprint.layers.map((item) => [
          item.id,
          {
            bundleCid: model.deliverables[item.id]!.bundleCid!,
            reachable: true,
            actualSchemaCid: item.expectedSchemaCid!,
            files: [],
            resolvedAppCid: null,
            appSource: "swarm_default" as const,
          },
        ]),
      ),
    });
    const client = {
      ...createRuntimeTowerClient(mock.runtime),
      initial: snapshot,
      refreshSnapshot: () => Promise.resolve(snapshot),
      readLayerPreview: () =>
        Promise.resolve({
          cid: "deliverable-1",
          schemaCid: "schema-note",
          contentType: "application/yaml",
          title: "Agent preview",
          description: "Read-only summary",
          layout: "compact" as const,
          thumbnail: {
            path: "preview.png",
            mimeType: "image/png" as const,
            bytes: 1,
            alt: "Preview",
            width: 1,
            height: 1,
            dataUrl: "data:image/png;base64,AA==",
          },
          source: "preview-file" as const,
          degradedReason: null,
        }),
    };
    root = createRoot(container);
    act(() => {
      root!.render(<Workbench client={client} />);
    });
    await flush();
    expect(
      container
        .querySelector(".floating-capsule")
        ?.getAttribute("data-capsule-tone"),
    ).toBe("blueprint");
    expect(
      container.querySelector('[data-ipab-kind="archive"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-ipab-kind="evaluation"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-ipab-kind="feedback"]')?.textContent,
    ).toContain("Review this node");
    expect(container.querySelector(".menu-body img")?.getAttribute("alt")).toBe(
      "Agent preview",
    );
    expect(container.querySelector('[data-ipab-kind="diff"]')).not.toBeNull();
    click(button("L1 ·"));
    await flush();
    click(button("共识与意见"));
    expect(container.querySelector("form, input, textarea")).toBeNull();
    expect(
      buildFocusModelContext(snapshot, { target: "layer", layerId: "l1-brief" })
        .structuredContent,
    ).toMatchObject({
      actualSchemaCid: "schema-wiki",
      bundleCid: "deliverable-v2",
    });
  });

  it("retains safe degraded views and stable fullscreen layout helpers", async () => {
    expect(buildFullscreenControlParams(true, 200)).toEqual({
      displayMode: "fullscreen",
      readOnly: true,
      sizing: { mode: "fixed", width: { kind: "fill" }, height: 320 },
    });
    expect(layerSlotKey("blueprint")).not.toBe("blueprint");
    expect(
      defaultCapsulePosition(
        { width: 220, height: 40 },
        { width: 1280, height: 720 },
      ),
    ).toEqual({ x: 1040, y: 660 });
    expect(
      clampCapsulePosition(
        { x: 900, y: -2 },
        { width: 220, height: 40 },
        { width: 800, height: 500 },
      ),
    ).toEqual({ x: 568, y: 12 });
    for (const rect of [
      { x: 1040, y: 660 },
      { x: 20, y: 20 },
      { x: 1040, y: 20 },
      { x: 20, y: 660 },
    ]) {
      const placement = computeFloatingMenuPlacement(
        { ...rect, width: 220, height: 40 },
        { width: 1280, height: 720 },
      );
      expect(placement.left).toBeGreaterThanOrEqual(12);
      expect(placement.left + placement.width).toBeLessThanOrEqual(1268);
    }
    const gate = createEmbedLifecycleGate();
    const order: string[] = [];
    await Promise.all([
      gate.enqueueCleanup(() => {
        order.push("detach");
        return Promise.resolve();
      }),
      gate.waitForPendingCleanups().then(() => {
        order.push("open");
      }),
    ]);
    expect(order).toEqual(["detach", "open"]);
    expect(Object.keys(CAPSULE_STATUS_COLORS)).toHaveLength(6);
    expect(describeEmbedError("EMBED_READ_ONLY", "").detail).toContain("Agent");
    expect(
      describeEmbedError("EMBED_NO_APP_BOUND", "", "blueprint").detail,
    ).toContain("只读");
    expect(describeDegradedReason({ kind: "no-ui" })).toMatchObject({
      code: "no-ui",
    });
    const mock = makeRuntime();
    root = createRoot(container);
    act(() => {
      root!.render(
        <Workbench client={createRuntimeTowerClient(mock.runtime)} />,
      );
    });
    await flush();
    expect(container.textContent).toContain("session.embed");
    click(container.querySelector<HTMLButtonElement>(".floating-capsule")!);
    click(button("Blueprint ·"));
    await flush();
    expect(container.textContent).toContain("Blueprint");
    expect(container.querySelector("iframe")?.style.display).not.toBe("block");
  });
});
