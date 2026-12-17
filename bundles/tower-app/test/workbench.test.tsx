// @vitest-environment jsdom
import type {
  EmbedDegradedReason,
  EmbedDetachRequest,
  EmbedErrorCode,
  EmbedEventsRequest,
  EmbedMcpAppSessionHandle,
  EmbedRpcRequest,
  EmbedRpcResponse,
  EmbedSessionOpenRequest,
} from "@ipab/mcp-apps-sdk/view";
import type {
  EditorViewRuntime,
  EmbeddedSessionHostBridge,
  OpenEmbeddedSessionHostBridgeOptions,
  OpenSaveResult,
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTowerShutdownHandler,
  type EmbedBridge,
  type EmbedOpenResult,
} from "../src/server/embed-bridge.js";
import {
  createEmptyLayerMeta,
  hashLayerPrompt,
  hashTowerModel,
  type BlueprintInspection,
  type BlueprintLayer,
  type ConsensusLevel,
  type DeliverableInspection,
  type DeliverablePreviewCard,
  type FocusState,
  type TowerModel,
} from "../src/shared/model.js";
import { reduceTowerState } from "../src/shared/reducer.js";
import {
  createHeteroTowerDemoModel,
  createHeteroTowerReevalModel,
  SLOT_V1,
} from "../src/shared/samples.js";
import {
  buildFocusModelContext,
  createRuntimeTowerClient,
  snapshotFromViewState,
  type TowerClient,
  type TowerSnapshot,
} from "../src/web/api.js";
import {
  buildFullscreenControlParams,
  describeDegradedReason,
  describeEmbedError,
  EmbeddedSessionFrame,
  extractSavedBundleCidFromRpc,
  type HostBridgeFactory,
} from "../src/web/EmbeddedSessionFrame.js";
import { CAPSULE_STATUS_COLORS } from "../src/web/FloatingCapsule.js";
import {
  BLUEPRINT_SLOT_KEY,
  clampCapsulePosition,
  computeFloatingMenuPlacement,
  createEmbedLifecycleGate,
  defaultCapsulePosition,
  layerSlotKey,
} from "../src/web/layout.js";
import { mountTowerWorkbench, startTowerWorkbench } from "../src/web/main.js";
import { createSerialMutationQueue } from "../src/web/mutation-queue.js";
import { Workbench } from "../src/web/Workbench.js";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SCHEMA_NOTE = "bafyreib-note-schema-01";
const SCHEMA_UML = "bafyreib-uml-schema-02";
const SCHEMA_WEEKLY = "bafyreib-weekly-schema-03";
const BP_CID_V1 = "bafy-blueprint-v1";
const BP_CID_V2 = "bafy-blueprint-v2";
const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const DEFAULT_META: OpenSessionMeta = {
  revision: 1,
  confirmedCid: "bafy-tower-v3-init",
  dirty: false,
  readOnly: false,
  status: "open",
  target: null,
  pendingDraft: null,
};

function setViewportSize(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: height,
  });
}

function makePointerEvent(
  type: string,
  init: {
    clientX?: number;
    clientY?: number;
    button?: number;
    pointerId?: number;
  } = {},
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  });
  Object.defineProperty(ev, "pointerId", {
    configurable: true,
    value: init.pointerId ?? 1,
  });
  return ev;
}

function makeMcpHandle(
  embedId: string,
  childSessionId: string,
  frameUrl: string,
  embedShellUrl: string,
  readOnly = false,
): EmbedMcpAppSessionHandle {
  return {
    embedId,
    childSessionId,
    attachMode: "ephemeral_spawn",
    status: "active",
    readOnly,
    uiKind: "mcp-app",
    viewUri: "ui://child/view",
    frameUrl,
    embedShellUrl,
    webUrl: `http://127.0.0.1:4123/s/${childSessionId}`,
    prefersBorder: true,
  };
}

function setInputValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function makeMockBridgeFactory() {
  const calls: Array<{
    readonly options: OpenEmbeddedSessionHostBridgeOptions;
    readonly updateControlParams: ReturnType<typeof vi.fn>;
    readonly teardown: ReturnType<typeof vi.fn>;
    readonly dispose: ReturnType<typeof vi.fn>;
  }> = [];

  const factory: HostBridgeFactory = (options) => {
    if ("iframe" in options) {
      options.iframe.src = options.handle.frameUrl;
    }
    const updateControlParams = vi.fn();
    const teardown = vi.fn(() => Promise.resolve());
    const dispose = vi.fn();
    calls.push({ options, updateControlParams, teardown, dispose });
    return {
      state: { phase: "opening", generation: options.generation ?? 1 },
      controlParams: {
        displayMode: "fullscreen",
        theme: "system",
        readOnly: options.handle.readOnly,
        sizing: {
          mode: "fixed",
          width: { kind: "fill" },
          height: 720,
        },
      },
      hostContext: {
        theme: "light",
        displayMode: "fullscreen",
        containerDimensions: { width: 1280, height: 720 },
        ipab: { embedded: true, readOnly: options.handle.readOnly },
      },
      updateControlParams,
      notifyToolInputPartial: vi.fn(() => false),
      notifyToolInput: vi.fn(() => false),
      notifyToolResult: vi.fn(() => false),
      notifyToolCancelled: vi.fn(() => false),
      teardown,
      dispose,
    } satisfies EmbeddedSessionHostBridge;
  };

  return { factory, calls };
}

function makeMockClient(options?: {
  readonly model?: TowerModel;
  readonly inspections?: Record<string, DeliverableInspection>;
  readonly blueprintInspection?: BlueprintInspection;
  readonly previewCards?: Record<string, DeliverablePreviewCard | null>;
  readonly embedAvailable?: boolean;
  readonly appCid?: string | null;
  readonly initialFocus?: FocusState;
  readonly embedOpenImpl?: (
    req: EmbedSessionOpenRequest,
  ) => Promise<EmbedOpenResult>;
  readonly embedDetachImpl?: (req: EmbedDetachRequest) => Promise<{
    embedId: string;
    childSessionId: string;
    outcome: { kind: "detached" };
  }>;
  readonly saveImpl?: () => Promise<OpenSaveResult>;
}) {
  let model =
    options?.model ??
    createHeteroTowerReevalModel({
      noteSchemaCid: SCHEMA_NOTE,
      umlSchemaCid: SCHEMA_UML,
      weeklySchemaCid: SCHEMA_WEEKLY,
      blueprintBundleCid: BP_CID_V1,
      blueprintV2BundleCid: BP_CID_V2,
      l1BundleCid: "bafy-l1-v1",
      l1V2BundleCid: "bafy-l1-v2",
      l2BundleCid: "bafy-l2-uml",
      l3BundleCid: "bafy-l3-weekly",
    });

  const inspections: Record<string, DeliverableInspection> =
    options?.inspections ?? {
      "l1-brief": {
        bundleCid: model.deliverables["l1-brief"]?.bundleCid ?? "bafy-l1-v2",
        reachable: true,
        actualSchemaCid: SCHEMA_NOTE,
        contentType: "application/json",
        title: "L1 Brief Note",
        description: "Note summary",
        files: [".bundle.yaml", "note.json"],
        inlinedAppCid: "bafy-app-note",
        resolvedAppCid: "bafy-app-note",
        appSource: "inline",
      },
      "l2-architecture": {
        bundleCid: "bafy-l2-uml",
        reachable: true,
        actualSchemaCid: SCHEMA_UML,
        contentType: "application/json",
        title: "L2 Architecture UML",
        description: "Multi-diagram UML",
        preview: {
          cid: "bafy-l2-uml",
          schemaCid: SCHEMA_UML,
          contentType: "application/json",
          title: "Order Checkout UML",
          description: "2 UML diagrams (state, sequence)",
          layout: "large",
          thumbnail: {
            path: "preview/thumbnail.png",
            mimeType: "image/png",
            bytes: 120,
            alt: "UML preview",
            width: 640,
            height: 360,
          },
          source: "preview-file",
          degradedReason: null,
        },
        files: [
          ".bundle.yaml",
          ".bundle-preview.yaml",
          "preview/thumbnail.png",
        ],
        inlinedAppCid: "bafy-app-uml",
        resolvedAppCid: "bafy-app-uml",
        appSource: "inline",
      },
      "l3-delivery": {
        bundleCid: "bafy-l3-weekly",
        reachable: true,
        actualSchemaCid: SCHEMA_WEEKLY,
        contentType: "application/json",
        title: "L3 Weekly Draft",
        description: "Release notes draft",
        files: [".bundle.yaml", "contribution.json"],
        inlinedAppCid: "bafy-app-weekly",
        resolvedAppCid: "bafy-app-weekly",
        appSource: "inline",
      },
    };

  let blueprintInspection: BlueprintInspection =
    options?.blueprintInspection ?? {
      bundleCid: model.blueprintMeta.bundleCid,
      reachable: true,
      title: model.blueprint.title,
      ...(model.blueprint.description
        ? { description: model.blueprint.description }
        : {}),
      files: [".bundle.yaml", "blueprint.yaml"],
      inlinedAppCid: "bafy-app-blueprint-editor",
      resolvedAppCid: "bafy-app-blueprint-editor",
      appSource: "inline",
    };

  const previewCards: Record<string, DeliverablePreviewCard | null> =
    options?.previewCards ?? {
      "bafy-l2-uml": {
        cid: "bafy-l2-uml",
        schemaCid: SCHEMA_UML,
        contentType: "application/json",
        title: "Order Checkout UML",
        description: "2 UML diagrams (state, sequence)",
        layout: "large",
        thumbnail: {
          path: "preview/thumbnail.png",
          mimeType: "image/png",
          bytes: 120,
          alt: "UML preview",
          width: 640,
          height: 360,
          dataUrl: PNG_DATA_URL,
        },
        source: "preview-file",
        degradedReason: null,
      },
    };

  let meta: OpenSessionMeta = { ...DEFAULT_META };
  const embedAvailable = options?.embedAvailable ?? true;
  const appCid = options?.appCid ?? "bafybei-tower-app-v3-test";
  const listeners = new Set<(snap: TowerSnapshot) => void>();
  let currentFocus: FocusState | undefined = options?.initialFocus;

  const buildSnap = (): TowerSnapshot => {
    const reduced = reduceTowerState(model, inspections);
    const focus: FocusState = currentFocus ?? {
      target: "layer",
      layerId: reduced.nextAction.layerId ?? model.blueprint.layers[0]!.id,
    };
    return {
      hash: hashTowerModel(model),
      project: model.project,
      blueprintMeta: model.blueprintMeta,
      blueprint: model.blueprint,
      blueprintInspection,
      deliverables: model.deliverables,
      inspections,
      reduced,
      embedAvailable,
      appCid,
      focus,
      meta,
    };
  };

  let embedSeq = 0;
  const embedOpen = vi.fn(
    options?.embedOpenImpl ??
      ((req: EmbedSessionOpenRequest): Promise<EmbedOpenResult> => {
        if (!embedAvailable) {
          return Promise.resolve({
            available: false,
            reason: "capability_not_granted",
            appCid,
            message: `请配置 IPAB_SESSION_EMBED_ALLOWLIST=${appCid}`,
          });
        }
        const target = req.kind === "target" ? req.target : req.sessionId;
        const seq = ++embedSeq;
        return Promise.resolve({
          available: true,
          ok: true,
          handle: makeMcpHandle(
            `embed-${target}-${String(seq)}`,
            `child-${target}-${String(seq)}`,
            `http://127.0.0.1:4123/ui/r/${target}/?viewGrant=tok-${String(seq)}`,
            `http://127.0.0.1:4123/embed/embed-${target}-${String(seq)}`,
            Boolean(req.readOnly),
          ),
        });
      }),
  );

  const embedRpc = vi.fn((req: EmbedRpcRequest): Promise<EmbedRpcResponse> =>
    Promise.resolve({
      embedId: req.embedId,
      payload: {
        jsonrpc: "2.0",
        id: 1,
        result: { ok: true },
      },
    }),
  );

  const embedEvents = vi.fn((req: EmbedEventsRequest) =>
    Promise.resolve({
      embedId: req.embedId,
      seq: 1,
      snapshot: {
        sessionId: "child",
        mode: "open" as const,
        status: "active" as const,
        target: null,
        bundleCid: null,
        appCid: null,
        readOnly: false,
        confirmedCid: null,
        dirty: false,
        pendingDraft: null,
        webUrl: null,
        viewUri: null,
        preferredViewUri: null,
        views: [],
        updatedAt: "2026-12-15T06:00:00.000Z",
      },
      events: [],
    }),
  );

  const embedDetach = vi.fn(
    options?.embedDetachImpl ??
      ((req: EmbedDetachRequest) =>
        Promise.resolve({
          embedId: req.embedId,
          childSessionId: "child",
          outcome: { kind: "detached" as const },
        })),
  );

  const putDeliverable = vi.fn(
    (input: {
      expectedModelHash: string;
      layerId: string;
      bundleCid: string;
      targetUri?: string;
      swarm?: string;
      title?: string;
      updatedBy: "director" | "supervisor" | "worker" | "embedded_app";
    }) => {
      const next = structuredClone(model);
      const prev =
        next.deliverables[input.layerId] ?? createEmptyLayerMeta(input.layerId);
      next.deliverables[input.layerId] = {
        ...prev,
        bundleCid: input.bundleCid,
        inlined: true,
        ...(input.title ? { title: input.title } : {}),
        updatedBy: input.updatedBy,
        updatedAt: "2026-12-15T07:00:00.000Z",
      };
      const layer = next.blueprint.layers.find((l) => l.id === input.layerId);
      inspections[input.layerId] = {
        ...(inspections[input.layerId] ?? {
          reachable: true,
          files: [".bundle.yaml"],
          resolvedAppCid: "bafy-app-note",
          appSource: "inline" as const,
        }),
        bundleCid: input.bundleCid,
        actualSchemaCid: layer?.expectedSchemaCid ?? SCHEMA_NOTE,
      };
      model = next;
      meta = { ...meta, dirty: true };
      return Promise.resolve(buildSnap());
    },
  );

  const putBlueprint = vi.fn(
    (input: {
      expectedModelHash: string;
      bundleCid: string;
      updatedBy?: "director" | "supervisor" | "embedded_app";
      changeSummary?: string;
    }) => {
      const next = structuredClone(model);
      next.blueprintMeta = {
        ...next.blueprintMeta,
        bundleCid: input.bundleCid,
        activeBundlePath: "blueprint/bundles/v0003-20261215-070000z",
        inlined: true,
        updatedAt: "2026-12-15T07:00:00.000Z",
        updatedBy: input.updatedBy ?? "embedded_app",
      };
      next.project.lastBlueprintChange = {
        actor:
          input.updatedBy === "supervisor"
            ? "supervisor_authorized"
            : input.updatedBy === "director"
              ? "director"
              : "embedded_app",
        summary:
          input.changeSummary ?? `更新 Blueprint Bundle ${input.bundleCid}`,
        at: "2026-12-15T07:00:00.000Z",
      };
      blueprintInspection = {
        ...blueprintInspection,
        bundleCid: input.bundleCid,
      };
      model = next;
      meta = { ...meta, dirty: true };
      return Promise.resolve(buildSnap());
    },
  );

  const confirmConsensus = vi.fn(
    (input: {
      expectedModelHash: string;
      layerId: string;
      level?: ConsensusLevel;
      note?: string;
      resolveOpenFeedback?: boolean;
    }) => {
      const next = structuredClone(model);
      const idx = next.blueprint.layers.findIndex(
        (l) => l.id === input.layerId,
      );
      const layer = next.blueprint.layers[idx]!;
      const metaEntry =
        next.deliverables[layer.id] ?? createEmptyLayerMeta(layer.id);
      const baseSnapshots: Record<string, string> = {};
      for (let i = 0; i < idx; i++) {
        const lower = next.blueprint.layers[i]!;
        const lowerCid =
          inspections[lower.id]?.bundleCid ??
          next.deliverables[lower.id]?.bundleCid;
        if (lowerCid) baseSnapshots[lower.id] = lowerCid;
      }
      metaEntry.consensusEvents.push({
        at: "2026-12-15T07:10:00.000Z",
        deliverableCid: metaEntry.bundleCid ?? "bafy-unknown",
        schemaCid: layer.expectedSchemaCid ?? SCHEMA_NOTE,
        achievedLevel: input.level ?? layer.consensusLevel,
        confirmedBy:
          (input.level ?? layer.consensusLevel) === "stakeholder"
            ? "director_proxy_stakeholder"
            : "director",
        promptHash: hashLayerPrompt(layer),
        promptSnapshot: layer.prompt,
        baseSnapshots,
      });
      if (input.resolveOpenFeedback) {
        for (const fb of metaEntry.feedback) fb.resolved = true;
      }
      delete metaEntry.evaluation;
      next.deliverables[layer.id] = metaEntry;
      model = next;
      meta = { ...meta, dirty: true };
      return Promise.resolve(buildSnap());
    },
  );

  const updateBlueprint = vi.fn(
    (input: {
      expectedModelHash: string;
      title?: string;
      description?: string;
      layers: BlueprintLayer[];
      actor?: "director" | "supervisor_authorized";
      changeSummary: string;
    }) => {
      const next = structuredClone(model);
      next.blueprint.layers = input.layers;
      next.project.lastBlueprintChange = {
        actor: input.actor ?? "director",
        summary: input.changeSummary,
        at: "2026-12-15T07:15:00.000Z",
      };
      model = next;
      meta = { ...meta, dirty: true };
      return Promise.resolve(buildSnap());
    },
  );

  const addFeedback = vi.fn(
    (input: {
      expectedModelHash: string;
      layerId: string;
      message: string;
      anchor?: string;
    }) => {
      const next = structuredClone(model);
      const metaEntry =
        next.deliverables[input.layerId] ?? createEmptyLayerMeta(input.layerId);
      metaEntry.feedback.push({
        id: `fb-${String(metaEntry.feedback.length + 1)}`,
        message: input.message,
        ...(input.anchor ? { anchor: input.anchor } : {}),
        createdAt: "2026-12-15T07:20:00.000Z",
        resolved: false,
      });
      next.deliverables[input.layerId] = metaEntry;
      model = next;
      meta = { ...meta, dirty: true };
      return Promise.resolve(buildSnap());
    },
  );

  const resolveFeedback = vi.fn(
    (input: {
      expectedModelHash: string;
      layerId?: string;
      feedbackId: string;
    }) => {
      const next = structuredClone(model);
      for (const m of Object.values(next.deliverables)) {
        const target = m.feedback.find((f) => f.id === input.feedbackId);
        if (target) target.resolved = true;
      }
      model = next;
      meta = { ...meta, dirty: true };
      return Promise.resolve(buildSnap());
    },
  );

  const setFocus = vi.fn((input: { focus: FocusState }) => {
    currentFocus = input.focus;
    return Promise.resolve();
  });

  const refreshDeliverables = vi.fn(() => Promise.resolve(buildSnap()));
  const refreshSnapshot = vi.fn(() => Promise.resolve(buildSnap()));

  let saveSeq = 1;
  const save = vi.fn(
    options?.saveImpl ??
      (() => {
        saveSeq += 1;
        const nextCid = `bafy-tower-saved-r${String(saveSeq)}`;
        meta = {
          ...meta,
          confirmedCid: nextCid,
          revision: saveSeq,
          dirty: false,
        };
        return Promise.resolve({
          status: "saved" as const,
          bundleCid: nextCid,
          revision: saveSeq,
          uri: null,
        });
      }),
  );

  const closeSession = vi.fn(() => {
    meta = { ...meta, status: "closed" };
    for (const l of listeners) l(buildSnap());
    return Promise.resolve();
  });

  const pushRemoteUpdate = (mutator: (draft: TowerModel) => void) => {
    const next = structuredClone(model);
    mutator(next);
    model = next;
    for (const l of listeners) l(buildSnap());
  };

  const pushSameHashMeta = (patch: Partial<OpenSessionMeta>) => {
    meta = { ...meta, ...patch };
    for (const l of listeners) l(buildSnap());
  };

  const client: TowerClient = {
    get initial() {
      return buildSnap();
    },
    createEmbeddedSessionHostBridge: makeMockBridgeFactory().factory,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refreshSnapshot,
    readLayerPreview: vi.fn((cid: string) =>
      Promise.resolve(previewCards[cid] ?? null),
    ),
    embedOpen,
    embedRpc,
    embedEvents,
    embedDetach,
    putDeliverable,
    putBlueprint,
    refreshDeliverables,
    confirmConsensus,
    updateBlueprint,
    addFeedback,
    resolveFeedback,
    setFocus,
    publishFocusContext: vi.fn(),
    save,
    closeSession,
  };

  return {
    client,
    embedOpen,
    embedRpc,
    embedEvents,
    embedDetach,
    putDeliverable,
    putBlueprint,
    refreshDeliverables,
    refreshSnapshot,
    confirmConsensus,
    updateBlueprint,
    addFeedback,
    resolveFeedback,
    setFocus,
    save,
    closeSession,
    pushRemoteUpdate,
    pushSameHashMeta,
    getSnapshot: buildSnap,
  };
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  setViewportSize(1280, 720);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  vi.useRealTimers();
  if (root) {
    act(() => {
      root?.unmount();
    });
    root = null;
  }
  container.remove();
});

async function flushMicrotasks(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe(
  "TC-08: Zero-chrome full-screen canvas and 3D draggable Floating Capsule",
  { tags: ["mock"] },
  () => {
    it("renders zero chrome with menu collapsed by default, fullscreen control params, and hot-updates height on window resize", async () => {
      const mock = makeMockClient();
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      // Zero legacy chrome
      expect(container.querySelector(".tower-canvas-root")).not.toBeNull();
      expect(container.querySelector(".topbar")).toBeNull();
      expect(container.querySelector(".status-banner")).toBeNull();
      expect(container.querySelector(".tower-spine")).toBeNull();
      expect(container.querySelector(".embed-frame-bar")).toBeNull();
      expect(
        container.querySelector('[data-testid="focus-mode-shell"]'),
      ).toBeNull();
      expect(
        container.querySelector('[data-testid="exit-focus-mode"]'),
      ).toBeNull();

      // Default collapsed menu + default focus = reduced.nextAction.layerId (l2-architecture in reeval model)
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();
      expect(
        container.querySelector('[data-testid="capsule-title"]')?.textContent,
      ).toBe("L2 · 系统架构与交互设计");
      expect(
        container.querySelector('[data-testid="capsule-badge"]')?.textContent,
      ).toBe("1/3");
      expect(
        container.querySelector('[data-testid="capsule-grip"]'),
      ).not.toBeNull();

      // Fullscreen control params & window.resize hot-update without reopening
      expect(bridgeMock.calls).toHaveLength(1);
      expect(bridgeMock.calls[0]!.options.controlParams).toEqual({
        displayMode: "fullscreen",
        readOnly: false,
        sizing: {
          mode: "fixed",
          width: { kind: "fill" },
          height: 720,
        },
      });
      expect(buildFullscreenControlParams(true, 180)).toEqual({
        displayMode: "fullscreen",
        readOnly: true,
        sizing: { mode: "fixed", width: { kind: "fill" }, height: 320 },
      });

      const openCountBefore = mock.embedOpen.mock.calls.length;
      act(() => {
        setViewportSize(1024, 600);
        window.dispatchEvent(new Event("resize"));
      });
      await flushMicrotasks();

      expect(mock.embedOpen.mock.calls.length).toBe(openCountBefore);
      expect(bridgeMock.calls[0]!.updateControlParams).toHaveBeenCalledWith({
        displayMode: "fullscreen",
        readOnly: false,
        sizing: {
          mode: "fixed",
          width: { kind: "fill" },
          height: 600,
        },
      });
    });

    it("maps all 6 focus/status tones accurately and displays saving pulse while mutation queue is in flight", async () => {
      const demo = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      // Add a 4th layer (missing), a 5th layer (invalid), and make L2 needs_reevaluation
      demo.blueprint.layers.push(
        {
          id: "l4-missing",
          name: "缺失层",
          expectedSchemaCid: null,
          typeLabel: "Open",
          prompt: "Missing content",
          consensusLevel: "director",
        },
        {
          id: "l5-invalid",
          name: "异常层",
          expectedSchemaCid: SCHEMA_NOTE,
          typeLabel: "Note",
          prompt: "Wrong schema",
          consensusLevel: "director",
        },
      );
      demo.deliverables["l2-architecture"]!.feedback.push({
        id: "fb-reeval",
        message: "需要重估",
        createdAt: "2026-12-15T07:00:00.000Z",
        resolved: false,
      });
      demo.deliverables["l5-invalid"] = {
        ...createEmptyLayerMeta("l5-invalid"),
        bundleCid: "bafy-invalid-schema",
      };

      const inspections: Record<string, DeliverableInspection> = {
        "l1-brief": {
          bundleCid: "bafy-l1-v1",
          reachable: true,
          actualSchemaCid: SCHEMA_NOTE,
          files: [],
          resolvedAppCid: "bafy-app-note",
          appSource: "inline",
        },
        "l2-architecture": {
          bundleCid: "bafy-l2-uml",
          reachable: true,
          actualSchemaCid: SCHEMA_UML,
          files: [],
          resolvedAppCid: "bafy-app-uml",
          appSource: "inline",
        },
        "l3-delivery": {
          bundleCid: "bafy-l3-weekly",
          reachable: true,
          actualSchemaCid: SCHEMA_WEEKLY,
          files: [],
          resolvedAppCid: "bafy-app-weekly",
          appSource: "inline",
        },
        "l5-invalid": {
          bundleCid: "bafy-invalid-schema",
          reachable: true,
          actualSchemaCid: SCHEMA_WEEKLY, // mismatch!
          files: [],
          resolvedAppCid: null,
          appSource: "swarm_default",
        },
      };

      let resolveSlowSave!: (res: OpenSaveResult) => void;
      const mock = makeMockClient({
        model: demo,
        inspections,
        saveImpl: () =>
          new Promise<OpenSaveResult>((r) => {
            resolveSlowSave = r;
          }),
      });
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      const assertTone = (
        expectedTone: keyof typeof CAPSULE_STATUS_COLORS,
        expectedTitle: string,
        expectedBadge: string,
      ) => {
        const cap = container.querySelector<HTMLButtonElement>(
          '[data-testid="floating-capsule"]',
        )!;
        const dot = container.querySelector<HTMLSpanElement>(
          '[data-testid="capsule-status-dot"]',
        )!;
        expect(cap.getAttribute("data-capsule-tone")).toBe(expectedTone);
        expect(dot.getAttribute("data-status-color")).toBe(
          CAPSULE_STATUS_COLORS[expectedTone],
        );
        expect(
          container.querySelector('[data-testid="capsule-title"]')?.textContent,
        ).toBe(expectedTitle);
        expect(
          container.querySelector('[data-testid="capsule-badge"]')?.textContent,
        ).toBe(expectedBadge);
      };

      // Default is L2 (needs_reevaluation)
      assertTone("needs_reevaluation", "L2 · 系统架构与交互设计", "1/5");

      const pickNav = async (testId: string) => {
        const cap = container.querySelector<HTMLButtonElement>(
          '[data-testid="floating-capsule"]',
        )!;
        act(() => {
          cap.click();
        });
        await flushMicrotasks(2);
        const btn = container.querySelector<HTMLButtonElement>(
          `[data-testid="${testId}"]`,
        )!;
        act(() => {
          btn.click();
        });
        await flushMicrotasks(2);
      };

      await pickNav("nav-layer-l1-brief");
      assertTone("consensus", "L1 · 需求与构思定位", "1/5");

      await pickNav("nav-layer-l3-delivery");
      assertTone("awaiting_consensus", "L3 · 发布周报与交付说明", "1/5");

      await pickNav("nav-layer-l4-missing");
      assertTone("missing", "L4 · 缺失层", "1/5");
      expect(
        container.querySelector('[data-testid="empty-layer-canvas"]'),
      ).not.toBeNull();

      await pickNav("nav-layer-l5-invalid");
      assertTone("invalid", "L5 · 异常层", "1/5");

      await pickNav("nav-blueprint-entry");
      assertTone("blueprint", "Blueprint · 塔结构", "5层");

      // Verify inFlightCount > 0 triggers saving pulse on capsule dot
      await pickNav("nav-layer-l3-delivery");
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="floating-capsule"]')!
          .click();
      });
      await flushMicrotasks(1);
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      await flushMicrotasks(1);
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-confirm-consensus"]',
          )!
          .click();
      });
      await flushMicrotasks(2);

      const dotDuringSave = container.querySelector<HTMLSpanElement>(
        '[data-testid="capsule-status-dot"]',
      )!;
      expect(dotDuringSave.classList.contains("is-saving")).toBe(true);
      expect(
        container
          .querySelector('[data-testid="floating-capsule"]')
          ?.getAttribute("data-saving"),
      ).toBe("true");

      resolveSlowSave({
        status: "saved",
        bundleCid: "bafy-saved-slow",
        revision: 2,
        uri: null,
      });
      await flushMicrotasks();
      expect(dotDuringSave.classList.contains("is-saving")).toBe(false);
    });

    it("enforces default bottom-right anchor, clampCapsulePosition, 5px click/drag threshold, Drag Shield, abort fallbacks, and resize clamp", async () => {
      // Pure boundary unit checks
      expect(
        defaultCapsulePosition(
          { width: 220, height: 40 },
          { width: 1280, height: 720 },
        ),
      ).toEqual({ x: 1040, y: 660 });
      expect(
        clampCapsulePosition(
          { x: -100, y: -50 },
          { width: 220, height: 40 },
          { width: 1280, height: 720 },
        ),
      ).toEqual({ x: 12, y: 12 });
      expect(
        clampCapsulePosition(
          { x: 5000, y: 5000 },
          { width: 220, height: 40 },
          { width: 1280, height: 720 },
        ),
      ).toEqual({ x: 1048, y: 668 });
      // Tiny viewport clamps safely to VIEWPORT_MARGIN
      expect(
        clampCapsulePosition(
          { x: 999, y: 999 },
          { width: 220, height: 40 },
          { width: 180, height: 50 },
        ),
      ).toEqual({ x: 12, y: 12 });

      const mock = makeMockClient();
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      const capsule = container.querySelector<HTMLButtonElement>(
        '[data-testid="floating-capsule"]',
      )!;
      expect(capsule.style.left).toBe("1040px");
      expect(capsule.style.top).toBe("660px");

      // 1. Move < 5px (3px) -> treated as click, toggles menuOpen, no Drag Shield
      act(() => {
        capsule.dispatchEvent(
          makePointerEvent("pointerdown", {
            clientX: 1100,
            clientY: 675,
            button: 0,
            pointerId: 1,
          }),
        );
        capsule.dispatchEvent(
          makePointerEvent("pointermove", {
            clientX: 1103,
            clientY: 675,
            pointerId: 1,
          }),
        );
      });
      expect(
        container.querySelector('[data-testid="capsule-drag-shield"]'),
      ).toBeNull();

      act(() => {
        capsule.dispatchEvent(
          makePointerEvent("pointerup", {
            clientX: 1103,
            clientY: 675,
            pointerId: 1,
          }),
        );
      });
      await flushMicrotasks();
      act(() => {
        // Real browser dispatches synthetic click in a subsequent task after pointerup
        capsule.click();
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).not.toBeNull();

      // 2. While menu is open, drag >= 5px (12px) -> collapses menu, mounts Drag Shield, moves capsule, suppresses synthetic click
      act(() => {
        capsule.dispatchEvent(
          makePointerEvent("pointerdown", {
            clientX: 1100,
            clientY: 675,
            button: 0,
            pointerId: 2,
          }),
        );
        capsule.dispatchEvent(
          makePointerEvent("pointermove", {
            clientX: 1088,
            clientY: 675,
            pointerId: 2,
          }),
        );
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();
      expect(
        container.querySelector('[data-testid="capsule-drag-shield"]'),
      ).not.toBeNull();
      expect(capsule.classList.contains("is-dragging")).toBe(true);

      act(() => {
        capsule.dispatchEvent(
          makePointerEvent("pointermove", {
            clientX: 600,
            clientY: 360,
            pointerId: 2,
          }),
        );
        capsule.dispatchEvent(
          makePointerEvent("pointerup", {
            clientX: 600,
            clientY: 360,
            pointerId: 2,
          }),
        );
        // Synthetic click right after pointerup must be suppressed!
        capsule.click();
      });
      expect(
        container.querySelector('[data-testid="capsule-drag-shield"]'),
      ).toBeNull();
      expect(capsule.classList.contains("is-dragging")).toBe(false);
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();
      expect(capsule.style.left).toBe("540px");
      expect(capsule.style.top).toBe("345px");

      // 3. Interrupt fallbacks: pointercancel, lostpointercapture, window.blur all unmount Drag Shield cleanly
      for (const interrupt of [
        "pointercancel",
        "lostpointercapture",
        "blur",
      ] as const) {
        act(() => {
          capsule.dispatchEvent(
            makePointerEvent("pointerdown", {
              clientX: 600,
              clientY: 360,
              button: 0,
              pointerId: 9,
            }),
          );
          capsule.dispatchEvent(
            makePointerEvent("pointermove", {
              clientX: 620,
              clientY: 360,
              pointerId: 9,
            }),
          );
        });
        expect(
          container.querySelector('[data-testid="capsule-drag-shield"]'),
        ).not.toBeNull();

        act(() => {
          if (interrupt === "blur") {
            window.dispatchEvent(new Event("blur"));
          } else {
            capsule.dispatchEvent(
              makePointerEvent(interrupt, { pointerId: 9 }),
            );
          }
        });
        expect(
          container.querySelector('[data-testid="capsule-drag-shield"]'),
        ).toBeNull();
        expect(capsule.classList.contains("is-dragging")).toBe(false);
      }

      // 4. Drag near bottom-right then shrink viewport to 800 x 500 -> clamped inside [12, 800-220-12] x [12, 500-40-12]
      act(() => {
        capsule.dispatchEvent(
          makePointerEvent("pointerdown", {
            clientX: 600,
            clientY: 360,
            button: 0,
            pointerId: 11,
          }),
        );
        capsule.dispatchEvent(
          makePointerEvent("pointermove", {
            clientX: 1200,
            clientY: 700,
            pointerId: 11,
          }),
        );
        capsule.dispatchEvent(
          makePointerEvent("pointerup", {
            clientX: 1200,
            clientY: 700,
            pointerId: 11,
          }),
        );
      });
      expect(capsule.style.left).toBe("1048px");
      expect(capsule.style.top).toBe("668px");

      act(() => {
        setViewportSize(800, 500);
        window.dispatchEvent(new Event("resize"));
      });
      expect(capsule.style.left).toBe("568px");
      expect(capsule.style.top).toBe("448px");
    });
  },
);

describe(
  "TC-09: Single three-tab Floating Menu four-quadrant placement, close paths, and full Chinese workflows",
  { tags: ["mock"] },
  () => {
    it("computes four-quadrant placement and narrow viewport clamping without overflow", () => {
      // Bottom-right (1280x720) -> above, right-aligned
      const br = computeFloatingMenuPlacement(
        { x: 1040, y: 660, width: 220, height: 40 },
        { width: 1280, height: 720 },
      );
      expect(br).toEqual({
        placement: "above",
        align: "right",
        left: 880,
        bottom: 68,
        width: 380,
        maxHeight: 540,
      });

      // Top-left -> below, left-aligned
      const tl = computeFloatingMenuPlacement(
        { x: 20, y: 20, width: 220, height: 40 },
        { width: 1280, height: 720 },
      );
      expect(tl).toEqual({
        placement: "below",
        align: "left",
        left: 20,
        top: 68,
        width: 380,
        maxHeight: 540,
      });

      // Top-right -> below, right-aligned
      const tr = computeFloatingMenuPlacement(
        { x: 1040, y: 20, width: 220, height: 40 },
        { width: 1280, height: 720 },
      );
      expect(tr).toEqual({
        placement: "below",
        align: "right",
        left: 880,
        top: 68,
        width: 380,
        maxHeight: 540,
      });

      // Bottom-left -> above, left-aligned
      const bl = computeFloatingMenuPlacement(
        { x: 20, y: 660, width: 220, height: 40 },
        { width: 1280, height: 720 },
      );
      expect(bl).toEqual({
        placement: "above",
        align: "left",
        left: 20,
        bottom: 68,
        width: 380,
        maxHeight: 540,
      });

      // Narrow viewport 360x560 -> width = 336, left = 12, maxHeight clamped within [220, 540]
      const narrow = computeFloatingMenuPlacement(
        { x: 120, y: 500, width: 220, height: 40 },
        { width: 360, height: 560 },
      );
      expect(narrow.width).toBe(336);
      expect(narrow.left).toBe(12);
      expect(narrow.placement).toBe("above");
      expect(narrow.maxHeight).toBe(480);
    });

    it("supports all 3 close paths (backdrop, Escape including in input, capsule click) and all 3 tabs end-to-end", async () => {
      const model = createHeteroTowerReevalModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        blueprintV2BundleCid: BP_CID_V2,
        l1BundleCid: "bafy-l1-v1",
        l1V2BundleCid: "bafy-l1-v2",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      // Add open feedback on L2 + an orphaned deliverable
      model.deliverables["l2-architecture"]!.feedback.push({
        id: "fb-existing-1",
        anchor: "时序图",
        message: "请补充降级分支说明",
        createdAt: "2026-12-15T06:40:00.000Z",
        resolved: false,
      });
      model.deliverables["orphan-spec"] = {
        kind: "tower-layer-meta",
        version: 3,
        layerId: "orphan-spec",
        activeBundlePath: `deliverables/orphan-spec/bundles/${SLOT_V1}`,
        bundleCid: "bafy-orphan-spec",
        inlined: true,
        title: "历史设计草案",
        baseRefs: {},
        updatedAt: "2026-12-15T05:00:00.000Z",
        updatedBy: "director",
        consensusEvents: [
          {
            at: "2026-12-15T05:00:00.000Z",
            deliverableCid: "bafy-orphan-spec",
            schemaCid: SCHEMA_NOTE,
            achievedLevel: "director",
            confirmedBy: "director",
            promptHash: "sha256:old",
            promptSnapshot: "old",
            baseSnapshots: {},
          },
        ],
        feedback: [],
      };
      // Set L3 consensusLevel to stakeholder to verify 代理确认 label too
      model.blueprint.layers[2]!.consensusLevel = "stakeholder";

      const mock = makeMockClient({ model });
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      const capsule = () =>
        container.querySelector<HTMLButtonElement>(
          '[data-testid="floating-capsule"]',
        )!;
      const openMenu = async () => {
        act(() => {
          capsule().click();
        });
        await flushMicrotasks(2);
      };

      // Close path 1: backdrop
      await openMenu();
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).not.toBeNull();
      act(() => {
        container
          .querySelector<HTMLDivElement>('[data-testid="menu-backdrop"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();

      // Close path 2: Escape (including while input is focused)
      await openMenu();
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-feedback"]',
          )!
          .click();
      });
      const input = container.querySelector<HTMLInputElement>(
        '[data-testid="inline-feedback-form"] input',
      )!;
      input.focus();
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();

      // Close path 3: click capsule again
      await openMenu();
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).not.toBeNull();
      act(() => {
        capsule().click();
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();

      // Tab 1: 塔导航
      await openMenu();
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-nav"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="nav-blueprint-entry"]')
          ?.textContent,
      ).toContain("Blueprint · 塔结构");
      expect(
        container.querySelector('[data-testid="nav-thumb-l2-architecture"]'),
      ).not.toBeNull();

      // Click Blueprint entry -> set_focus + auto-close menu
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-blueprint-entry"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.setFocus).toHaveBeenCalledWith({
        focus: { target: "blueprint", layerId: null },
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();

      // Blueprint focus in Tab 2「共识与意见」
      await openMenu();
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      const bpOverview = container.querySelector(
        '[data-testid="consensus-blueprint-overview"]',
      );
      expect(bpOverview?.textContent).toContain("切至具体层以审阅共识与意见");
      expect(bpOverview?.textContent).toContain("三层异构数字制品交付蓝图");

      // Switch to L3 (promptDiff + Stakeholder -> 代理确认)
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-nav"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-layer-l3-delivery"]',
          )!
          .click();
      });
      await flushMicrotasks();
      await openMenu();
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-testid="action-confirm-consensus"]')
          ?.textContent,
      ).toBe("代理确认");
      expect(
        container.querySelector('[data-testid="consensus-prompt-diff"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-testid="consensus-evaluation-card"]')
          ?.textContent,
      ).toContain("建议修订");

      // Switch back to L2 (base_changed + reconfirm suggestion + open feedback + 2 history items)
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-nav"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-layer-l2-architecture"]',
          )!
          .click();
      });
      await flushMicrotasks();
      await openMenu();
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-testid="action-confirm-consensus"]')
          ?.textContent,
      ).toBe("重确认");
      expect(
        container.querySelector('[data-testid="consensus-base-links"]')
          ?.textContent,
      ).toContain("↻");
      expect(
        container.querySelector('[data-testid="consensus-evaluation-card"]')
          ?.textContent,
      ).toContain("建议重确认");

      // Expand consensus history (2)
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="toggle-consensus-history"]',
          )!
          .click();
      });
      expect(
        container.querySelectorAll('[data-testid="consensus-history-list"] li'),
      ).toHaveLength(2);

      // Add feedback via inline mini-form
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-feedback"]',
          )!
          .click();
      });
      const fbAnchor = container.querySelector<HTMLInputElement>(
        '[data-testid="inline-feedback-form"] input',
      )!;
      const fbMsg = container.querySelector<HTMLTextAreaElement>(
        '[data-testid="inline-feedback-form"] textarea',
      )!;
      act(() => {
        setInputValue(fbAnchor, "状态图");
        setInputValue(fbMsg, "补充超时回收状态");
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="submit-feedback"]')!
          .click();
      });
      await flushMicrotasks();
      expect(mock.addFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          anchor: "状态图",
          message: "补充超时回收状态",
        }),
      );

      // Resolve existing feedback
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="resolve-feedback-fb-existing-1"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.resolveFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          feedbackId: "fb-existing-1",
        }),
      );

      // Bind new CID via inline mini-form
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-bind"]',
          )!
          .click();
      });
      const bindInputs = container.querySelectorAll<HTMLInputElement>(
        '[data-testid="inline-bind-form"] input',
      );
      act(() => {
        setInputValue(bindInputs[0]!, "bafy-l2-uml-v2");
        setInputValue(bindInputs[1]!, "架构图 v2");
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="submit-bind-cid"]')!
          .click();
      });
      await flushMicrotasks();
      expect(mock.putDeliverable).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          bundleCid: "bafy-l2-uml-v2",
          title: "架构图 v2",
          updatedBy: "director",
        }),
      );

      // Confirm consensus on L2
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-confirm-consensus"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.confirmConsensus).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          resolveOpenFeedback: true,
        }),
      );

      // Reattach orphan from Tab 1
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-nav"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-orphans-toggle"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-testid="orphan-item-orphan-spec"]'),
      ).not.toBeNull();
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="reattach-orphan-orphan-spec"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.updateBlueprint).toHaveBeenCalledTimes(1);
      expect(mock.updateBlueprint.mock.calls[0]?.[0].changeSummary).toContain(
        "orphan-spec",
      );

      // Tab 3「会话」: readOnly toggle, refresh, manual save, close
      await openMenu();
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-session"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="session-meta-card"]')
          ?.textContent,
      ).toContain("跨类型异构共识之塔");

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="toggle-readonly-on"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.embedOpen).toHaveBeenLastCalledWith(
        expect.objectContaining({ readOnly: true }),
      );

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="toggle-readonly-off"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.embedOpen).toHaveBeenLastCalledWith(
        expect.objectContaining({ readOnly: false }),
      );

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="session-action-refresh"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.refreshDeliverables).toHaveBeenCalledWith({
        includeBlueprint: true,
      });

      const saveCallsBeforeManual = mock.save.mock.calls.length;
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="session-action-save"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.save.mock.calls.length).toBe(saveCallsBeforeManual + 1);

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="session-action-close"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(mock.closeSession).toHaveBeenCalledTimes(1);
    });
  },
);

describe(
  "TC-10: Serial auto-save mutation queue, dual-path deduplication, remote sync, and Floating Toast",
  { tags: ["mock"] },
  () => {
    it("deduplicates dual-path save callbacks (tools/call + onStatusChanged) for both deliverable and blueprint embeds", async () => {
      const mock = makeMockClient();
      mock.embedRpc.mockImplementation((req) => {
        const cid = req.embedId.includes(BP_CID_V2)
          ? "bafy-bp-v3"
          : "bafy-d2-v2";
        return Promise.resolve({
          embedId: req.embedId,
          payload: {
            jsonrpc: "2.0",
            id: 1,
            result: {
              structuredContent: {
                status: "saved",
                bundleCid: cid,
                revision: 2,
              },
            },
          },
        });
      });
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      // 1. Deliverable dual-path save (tools/call("save") + onStatusChanged with identical CID)
      const layerBridge = bridgeMock.calls[0]!.options;
      if (!("transport" in layerBridge)) {
        throw new Error("Expected MCP bridge options with transport");
      }
      await act(async () => {
        await layerBridge.transport.rpc({
          embedId: layerBridge.handle.embedId,
          payload: {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "save", arguments: {} },
          },
        });
        layerBridge.onStatusChanged?.({
          sessionId: "c",
          mode: "open",
          status: "active",
          target: null,
          bundleCid: "bafy-d2-v2",
          appCid: null,
          readOnly: false,
          confirmedCid: "bafy-d2-v2",
          retainedBundleCid: "bafy-d2-v2",
          dirty: false,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:00:00.000Z",
        });
      });
      await flushMicrotasks();

      expect(mock.putDeliverable).toHaveBeenCalledTimes(1);
      expect(mock.putDeliverable).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          bundleCid: "bafy-d2-v2",
          updatedBy: "embedded_app",
        }),
      );
      expect(mock.save).toHaveBeenCalledTimes(1);

      // 2. Switch to Blueprint and repeat dual-path save
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="floating-capsule"]')!
          .click();
      });
      await flushMicrotasks(1);
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-blueprint-entry"]',
          )!
          .click();
      });
      await flushMicrotasks();

      const bpBridge = bridgeMock.calls.at(-1)!.options;
      if (!("transport" in bpBridge)) {
        throw new Error("Expected MCP bridge options with transport");
      }
      await act(async () => {
        await bpBridge.transport.rpc({
          embedId: bpBridge.handle.embedId,
          payload: {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "open_save", arguments: {} },
          },
        });
        bpBridge.onStatusChanged?.({
          sessionId: "bp",
          mode: "open",
          status: "active",
          target: null,
          bundleCid: "bafy-bp-v3",
          appCid: null,
          readOnly: false,
          confirmedCid: "bafy-bp-v3",
          retainedBundleCid: "bafy-bp-v3",
          dirty: false,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:05:00.000Z",
        });
      });
      await flushMicrotasks();

      expect(mock.putBlueprint).toHaveBeenCalledTimes(1);
      expect(mock.putBlueprint).toHaveBeenCalledWith(
        expect.objectContaining({
          bundleCid: "bafy-bp-v3",
          updatedBy: "embedded_app",
        }),
      );
      expect(mock.save).toHaveBeenCalledTimes(2);
      expect(
        extractSavedBundleCidFromRpc(
          {
            embedId: "e",
            payload: { jsonrpc: "2.0", method: "tools/list" },
          },
          {},
        ),
      ).toBeNull();
    });

    it("executes concurrent mutations strictly FIFO with Late Hash Binding, handles CAS conflict refresh without poisoning queue", async () => {
      let currentHash = "H1";
      const order: string[] = [];
      const seenHashes: string[] = [];
      const toasts: string[] = [];
      const mock = makeMockClient();
      const baseSnap = mock.getSnapshot();

      let releaseTask1!: () => void;
      const task1Gate = new Promise<void>((r) => {
        releaseTask1 = r;
      });

      const refreshSnapshot = vi.fn(() => {
        currentHash = "H3-refreshed";
        return Promise.resolve({ ...baseSnap, hash: currentHash });
      });

      const queue = createSerialMutationQueue({
        getSnapshotHash: () => currentHash,
        isStopped: () => false,
        applySnapshot: (snap) => {
          currentHash = snap.hash;
        },
        refreshSnapshot,
        save: () =>
          Promise.resolve({
            status: "saved",
            bundleCid: "bafy-saved",
            revision: 2,
            uri: null,
          }),
        onInFlightChange: () => undefined,
        onToast: (t) => {
          toasts.push(`${t.kind}:${t.message}`);
        },
        onRetryableErrorChange: () => undefined,
      });

      const p1 = queue.enqueue({
        kind: "mutate_and_save",
        mutate: async (hash) => {
          order.push("t1-start");
          seenHashes.push(hash);
          await task1Gate;
          order.push("t1-end");
          return { ...baseSnap, hash: "H2" };
        },
        successMessage: "t1 ok",
      });

      // Immediately enqueue task 2 while task 1 is still suspended
      const p2 = queue.enqueue({
        kind: "mutate_and_save",
        mutate: (hash) => {
          order.push("t2-run");
          seenHashes.push(hash);
          return Promise.resolve({ ...baseSnap, hash: "H3" });
        },
        successMessage: "t2 ok",
      });

      // Task 3 throws expectedModelHash conflict -> must trigger refreshSnapshot & NOT lock task 4!
      const p3 = queue.enqueue({
        kind: "mutate_and_save",
        mutate: () =>
          Promise.reject(
            new Error("expectedModelHash mismatch: stale hash detected"),
          ),
      });

      const p4 = queue.enqueue({
        kind: "mutate_and_save",
        mutate: (hash) => {
          order.push("t4-run");
          seenHashes.push(hash);
          return Promise.resolve({ ...baseSnap, hash: "H4" });
        },
        successMessage: "t4 ok",
      });

      expect(queue.getInFlightCount()).toBe(4);
      releaseTask1();
      await Promise.all([p1, p2, p3, p4]);

      expect(order).toEqual(["t1-start", "t1-end", "t2-run", "t4-run"]);
      expect(seenHashes).toEqual(["H1", "H2", "H3-refreshed"]);
      expect(refreshSnapshot).toHaveBeenCalledTimes(1);
      expect(queue.getInFlightCount()).toBe(0);
      expect(toasts).toContain("success:t1 ok");
      expect(toasts).toContain("success:t2 ok");
      expect(toasts).toContain("success:t4 ok");
    });

    it("auto-dismisses success toast after 2500ms, keeps conflict/error toast persistent, retries ONLY save(), and deduplicates remote sync", async () => {
      vi.useFakeTimers();

      let saveAttempt = 0;
      const mock = makeMockClient({
        saveImpl: (): Promise<OpenSaveResult> => {
          saveAttempt += 1;
          if (saveAttempt === 1) {
            return Promise.resolve({
              status: "conflict",
              uri: "ipab://local/tower",
              baseCid: "bafy-tower-v3-init",
              localCid: "bafy-local-dirty",
              remoteCid: "bafy-remote-head",
              revision: 1,
            });
          }
          if (saveAttempt === 2) {
            return Promise.reject(new Error("网络瞬断"));
          }
          return Promise.resolve({
            status: "saved",
            bundleCid: "bafy-saved-after-retry",
            revision: 3,
            uri: null,
          });
        },
      });
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      // Open menu -> Consensus -> Confirm L2 -> first save returns conflict
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="floating-capsule"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-confirm-consensus"]',
          )!
          .click();
      });
      await flushMicrotasks();

      expect(mock.confirmConsensus).toHaveBeenCalledTimes(1);
      expect(mock.save).toHaveBeenCalledTimes(1);

      const errorToast = container.querySelector<HTMLDivElement>(
        '[data-testid="floating-toast"]',
      )!;
      expect(errorToast.getAttribute("role")).toBe("alert");
      expect(errorToast.getAttribute("aria-live")).toBe("assertive");
      expect(errorToast.textContent).toContain("bafy-remote-head");

      // Advance 10000ms -> persistent error toast MUST remain visible
      act(() => {
        vi.advanceTimersByTime(10000);
      });
      expect(
        container.querySelector('[data-testid="floating-toast"]'),
      ).not.toBeNull();

      // Click 重试保存 -> attempt 2 throws network error, still does NOT replay confirmConsensus
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="toast-retry-save"]')!
          .click();
      });
      await flushMicrotasks();
      expect(mock.confirmConsensus).toHaveBeenCalledTimes(1);
      expect(mock.save).toHaveBeenCalledTimes(2);
      expect(
        container.querySelector('[data-testid="floating-toast"]')?.textContent,
      ).toContain("网络瞬断");

      // Click 重试保存 again -> attempt 3 succeeds! Still confirmConsensus called ONLY ONCE
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="toast-retry-save"]')!
          .click();
      });
      await flushMicrotasks();
      expect(mock.confirmConsensus).toHaveBeenCalledTimes(1);
      expect(mock.save).toHaveBeenCalledTimes(3);

      const successToast = container.querySelector<HTMLDivElement>(
        '[data-testid="floating-toast"]',
      )!;
      expect(successToast.getAttribute("role")).toBe("status");
      expect(successToast.getAttribute("aria-live")).toBe("polite");

      // Advance 2500ms + 180ms -> toast fades out and unmounts
      act(() => {
        vi.advanceTimersByTime(2500);
      });
      expect(
        container
          .querySelector('[data-testid="floating-toast"]')
          ?.classList.contains("is-leaving"),
      ).toBe(true);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(
        container.querySelector('[data-testid="floating-toast"]'),
      ).toBeNull();

      // Remote subscribe: same hash silently merges meta with NO toast
      act(() => {
        mock.pushSameHashMeta({ revision: 9 });
      });
      expect(
        container.querySelector('[data-testid="floating-toast"]'),
      ).toBeNull();

      // Remote subscribe: different hash syncs and shows 2500ms info toast
      act(() => {
        mock.pushRemoteUpdate((draft) => {
          draft.project.title = "Supervisor 远端更新标题";
        });
      });
      expect(
        container.querySelector('[data-testid="floating-toast"]')?.textContent,
      ).toContain("已同步最新塔状态");
      act(() => {
        vi.advanceTimersByTime(2700);
      });
      expect(
        container.querySelector('[data-testid="floating-toast"]'),
      ).toBeNull();
    });
  },
);

describe(
  "TC-11: Generic EmbedSlotKey Keep-Alive pool, serial lifecycle gate, shutdown handler, and degraded views",
  { tags: ["mock"] },
  () => {
    it("isolates blueprint vs layer:blueprint slot keys, preserves DOM order, evicts LRU via serial 3->2->3 gate without quota error", async () => {
      expect(BLUEPRINT_SLOT_KEY).toBe("blueprint");
      expect(layerSlotKey("blueprint")).toBe("layer:blueprint");
      expect(BLUEPRINT_SLOT_KEY).not.toBe(layerSlotKey("blueprint"));

      // Strict quota Daemon stub: max 3 active embeds, 40ms detach delay!
      const activeEmbeds = new Set<string>();
      const timeline: string[] = [];
      let peakActive = 0;
      let embedSeq = 0;

      const model = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });

      const mock = makeMockClient({
        model,
        initialFocus: { target: "layer", layerId: "l1-brief" },
        embedOpenImpl: (req) => {
          const target = req.kind === "target" ? req.target : req.sessionId;
          if (activeEmbeds.size >= 3) {
            timeline.push(`QUOTA_EXCEEDED:${target}`);
            return Promise.resolve({
              available: true,
              ok: false,
              code: "EMBED_QUOTA_EXCEEDED",
              message: "maxEmbedsPerParent = 3 exceeded",
            });
          }
          const embedId = `emb-${target}-${String(++embedSeq)}`;
          activeEmbeds.add(embedId);
          peakActive = Math.max(peakActive, activeEmbeds.size);
          timeline.push(`open:${target}:${String(activeEmbeds.size)}`);
          return Promise.resolve({
            available: true,
            ok: true,
            handle: makeMcpHandle(
              embedId,
              `child-${embedId}`,
              `http://127.0.0.1:4123/ui/r/${target}/`,
              `http://127.0.0.1:4123/embed/${embedId}`,
              Boolean(req.readOnly),
            ),
          });
        },
        embedDetachImpl: (req) =>
          new Promise((resolve) => {
            setTimeout(() => {
              activeEmbeds.delete(req.embedId);
              timeline.push(
                `detach:${req.embedId}:${String(activeEmbeds.size)}`,
              );
              resolve({
                embedId: req.embedId,
                childSessionId: "child",
                outcome: { kind: "detached" as const },
              });
            }, 40);
          }),
      });

      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      const navTo = async (testId: string) => {
        act(() => {
          container
            .querySelector<HTMLButtonElement>(
              '[data-testid="floating-capsule"]',
            )!
            .click();
        });
        await flushMicrotasks(1);
        act(() => {
          container
            .querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!
            .click();
        });
        await flushMicrotasks(3);
      };

      // Visit L1 -> L2 -> L3 (reaches quota 3)
      await navTo("nav-layer-l2-architecture");
      await navTo("nav-layer-l3-delivery");

      const panesBefore = Array.from(
        container.querySelectorAll<HTMLDivElement>(
          '[data-testid="embed-slot-pane"]',
        ),
      );
      expect(panesBefore.map((p) => p.getAttribute("data-slot-key"))).toEqual([
        "layer:l1-brief",
        "layer:l2-architecture",
        "layer:l3-delivery",
      ]);
      const iframeRefsBefore = panesBefore.map((p) =>
        p.querySelector("iframe"),
      );

      // Re-visit L1 -> touches L1 (now LRU is L2), DOM nodes must NOT reorder or recreate
      await navTo("nav-layer-l1-brief");
      const panesAfterTouch = Array.from(
        container.querySelectorAll<HTMLDivElement>(
          '[data-testid="embed-slot-pane"]',
        ),
      );
      expect(panesAfterTouch.map((p) => p.querySelector("iframe"))).toEqual(
        iframeRefsBefore,
      );
      expect(panesAfterTouch[0]!.hidden).toBe(false);
      expect(panesAfterTouch[1]!.hidden).toBe(true);
      expect(panesAfterTouch[2]!.hidden).toBe(true);

      // Visit 4th target: Blueprint -> evicts LRU layer:l2-architecture, waits 40ms detach, then opens blueprint
      await navTo("nav-blueprint-entry");
      await new Promise((r) => setTimeout(r, 80));
      await flushMicrotasks();

      const panesAfterEvict = Array.from(
        container.querySelectorAll<HTMLDivElement>(
          '[data-testid="embed-slot-pane"]',
        ),
      );
      expect(
        panesAfterEvict.map((p) => p.getAttribute("data-slot-key")),
      ).toEqual(["layer:l1-brief", "layer:l3-delivery", "blueprint"]);
      expect(peakActive).toBe(3);
      expect(timeline.some((entry) => entry.startsWith("QUOTA_EXCEEDED"))).toBe(
        false,
      );
      // Verify detach of L2 completed (dropping active to 2) BEFORE blueprint opened (back to 3)
      const detachL2Index = timeline.findIndex((entry) =>
        entry.startsWith("detach:emb-bafy-l2-uml"),
      );
      const openBpIndex = timeline.findIndex((entry) =>
        entry.startsWith(`open:${BP_CID_V1}`),
      );
      expect(detachL2Index).toBeGreaterThan(-1);
      expect(openBpIndex).toBeGreaterThan(detachL2Index);
      expect(timeline[detachL2Index]).toMatch(/:2$/);
      expect(timeline[openBpIndex]).toMatch(/:3$/);

      // Deleting layer L3 removes its slot from pool immediately
      act(() => {
        mock.pushRemoteUpdate((draft) => {
          draft.blueprint.layers = draft.blueprint.layers.filter(
            (l) => l.id !== "l3-delivery",
          );
        });
      });
      await new Promise((r) => setTimeout(r, 60));
      await flushMicrotasks();
      const panesAfterDelete = Array.from(
        container.querySelectorAll<HTMLDivElement>(
          '[data-testid="embed-slot-pane"]',
        ),
      );
      expect(
        panesAfterDelete.map((p) => p.getAttribute("data-slot-key")),
      ).toEqual(["layer:l1-brief", "blueprint"]);
    });

    it("shuts down all 3 active embeds via createTowerShutdownHandler", async () => {
      const shutdownAll = vi.fn(() => Promise.resolve());
      const fakeBridge: Pick<EmbedBridge, "shutdownAll"> = { shutdownAll };
      const handler = createTowerShutdownHandler(fakeBridge);
      await handler({ graceMs: 3000 });
      expect(shutdownAll).toHaveBeenCalledWith(3000);
    });

    it("renders full-screen structured degraded views for both deliverable and blueprint targets while keeping Floating Capsule operable", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });

      const mock = makeMockClient({ embedAvailable: false });
      const bridgeMock = makeMockBridgeFactory();
      root = createRoot(container);

      act(() => {
        root!.render(
          <Workbench
            client={mock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      // 1. Deliverable degraded view (L2 UML with Card Preview thumbnail & files)
      const deliverablePanel = container.querySelector<HTMLDivElement>(
        '[data-testid="embed-fallback-panel"]',
      )!;
      expect(deliverablePanel.getAttribute("data-fallback-code")).toBe(
        "capability_not_granted",
      );
      expect(
        container.querySelector('[data-testid="allowlist-instruction"]')
          ?.textContent,
      ).toBe("IPAB_SESSION_EMBED_ALLOWLIST=bafybei-tower-app-v3-test");
      expect(
        container.querySelector('[data-testid="fallback-preview-thumbnail"]'),
      ).not.toBeNull();
      expect(deliverablePanel.textContent).toContain("Order Checkout UML");
      expect(deliverablePanel.textContent).toContain("preview/thumbnail.png");
      expect(
        container.querySelector('[data-testid="fallback-open-command"]')
          ?.textContent,
      ).toBe("ipab open bafy-l2-uml --app bafy-app-uml");

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="copy-allowlist-btn"]',
          )!
          .click();
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="copy-open-cmd-btn"]',
          )!
          .click();
      });
      expect(writeText).toHaveBeenCalledWith(
        "IPAB_SESSION_EMBED_ALLOWLIST=bafybei-tower-app-v3-test",
      );
      expect(writeText).toHaveBeenCalledWith(
        "ipab open bafy-l2-uml --app bafy-app-uml",
      );

      // 2. Switch to Blueprint via Floating Capsule -> renders Blueprint structured read-only layer table
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="floating-capsule"]')!
          .click();
      });
      await flushMicrotasks(1);
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-blueprint-entry"]',
          )!
          .click();
      });
      await flushMicrotasks();

      const bpOverview = container.querySelector(
        '[data-testid="blueprint-fallback-overview"]',
      )!;
      expect(bpOverview.textContent).toContain("三层异构数字制品交付蓝图");
      expect(bpOverview.textContent).toContain(BP_CID_V2);
      const layerRows = container.querySelectorAll(
        '[data-testid="blueprint-fallback-layers"] tbody tr',
      );
      expect(layerRows).toHaveLength(3);
      expect(
        container.querySelector(
          '[data-slot-key="blueprint"] [data-testid="fallback-open-command"]',
        )?.textContent,
      ).toBe(`ipab open ${BP_CID_V2} --app bafy-app-blueprint-editor`);

      // 3. Direct EmbeddedSessionFrame error & degraded code coverage
      const gate = createEmbedLifecycleGate();
      const codes: readonly (EmbedErrorCode | "EMBED_INIT_TIMEOUT")[] = [
        "EMBED_NO_APP_BOUND",
        "EMBED_FORBIDDEN",
        "EMBED_CYCLE_DETECTED",
        "EMBED_SELF_APP_FORBIDDEN",
        "EMBED_QUOTA_EXCEEDED",
        "EMBED_READ_ONLY",
        "EMBED_NO_UI",
        "EMBED_INIT_TIMEOUT",
        "EMBED_REVOKED",
      ];
      for (const code of codes) {
        expect(describeEmbedError(code, "", "deliverable").title).toBeTruthy();
      }
      expect(
        describeEmbedError("EMBED_NO_APP_BOUND", "", "blueprint").detail,
      ).toContain("apps/blueprint/");
      expect(describeEmbedError("UNKNOWN_ERR", "custom").title).toContain(
        "UNKNOWN_ERR",
      );

      const reasons: EmbedDegradedReason[] = [
        {
          kind: "blocked-by-host-csp",
          violatedDirective: "frame-src",
          blockedUri: "http://x",
        },
        { kind: "mount-timeout", elapsedMs: 5000 },
        { kind: "init-timeout", elapsedMs: 5000 },
        { kind: "web-app-only", webUrl: "http://127.0.0.1:8080" },
        { kind: "no-ui" },
        { kind: "child-crashed", status: "crashed", reason: null },
      ];
      for (const reason of reasons) {
        expect(describeDegradedReason(reason).title).toBeTruthy();
      }

      // Render standalone EmbeddedSessionFrame with EMBED_NO_APP_BOUND + web-app + none + crash
      const standaloneTransport = {
        embedOpen: vi
          .fn()
          .mockResolvedValueOnce({
            available: true,
            ok: false,
            code: "EMBED_NO_APP_BOUND",
            message: "no app",
          })
          .mockResolvedValueOnce({
            available: true,
            ok: true,
            handle: {
              embedId: "e-web",
              childSessionId: "c-web",
              attachMode: "ephemeral_spawn" as const,
              status: "active" as const,
              readOnly: true,
              uiKind: "web-app" as const,
              webUrl: "http://127.0.0.1:4123/s/web",
              prefersBorder: true,
            },
          })
          .mockResolvedValueOnce({
            available: true,
            ok: true,
            handle: {
              embedId: "e-none",
              childSessionId: "c-none",
              attachMode: "ephemeral_spawn" as const,
              status: "active" as const,
              readOnly: true,
              uiKind: "none" as const,
              prefersBorder: false,
            },
          }),
        embedRpc: vi.fn(),
        embedEvents: vi.fn(),
        embedDetach: vi.fn(() =>
          Promise.resolve({
            embedId: "e",
            childSessionId: "c",
            outcome: { kind: "detached" as const },
          }),
        ),
      };

      const renderFrame = async (bundleCid: string) => {
        act(() => {
          root!.render(
            <EmbeddedSessionFrame
              slotKey="layer:l1-brief"
              targetKind="deliverable"
              targetLabel="L1"
              bundleCid={bundleCid}
              resolvedAppCid={null}
              appSource="swarm_default"
              readOnly={true}
              viewportHeight={720}
              embedAvailable={true}
              towerAppCid="bafy-tower"
              transportClient={standaloneTransport}
              lifecycleGate={gate}
              createHostBridge={bridgeMock.factory}
              onBundleSaved={vi.fn()}
              expectedSchemaCid={null}
            />,
          );
        });
        await flushMicrotasks();
      };

      await renderFrame("bafy-no-app");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("EMBED_NO_APP_BOUND");

      await renderFrame("bafy-web-app");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("web-app-only");

      await renderFrame("bafy-no-ui");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("no-ui");
    });
  },
);

describe(
  "Web API, focus model context, and main.tsx bootstrap",
  { tags: ["mock"] },
  () => {
    it("builds focus model context for layer and blueprint, wraps runtime client, and mounts cleanly", async () => {
      const model = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      const viewState: OpenSessionViewState<TowerModel> = {
        model,
        meta: DEFAULT_META,
      };
      const snap = snapshotFromViewState(viewState);
      const layerCtx = buildFocusModelContext(snap, {
        target: "layer",
        layerId: "l1-brief",
        menuOpen: false,
        menuTab: "nav",
      });
      expect(
        (layerCtx.structuredContent as Record<string, unknown>)["target"],
      ).toBe("layer");

      const bpCtx = buildFocusModelContext(snap, {
        target: "blueprint",
        layerId: null,
        menuOpen: true,
        menuTab: "consensus",
      });
      expect(
        (bpCtx.structuredContent as Record<string, unknown>)["target"],
      ).toBe("blueprint");

      const listeners = new Set<
        (s: OpenSessionViewState<TowerModel>) => void
      >();
      const fakeRuntime: EditorViewRuntime<TowerModel> = {
        get current() {
          return viewState;
        },
        hostContext: { theme: "light", displayMode: "fullscreen" },
        subscribe(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        subscribeHostContext: () => () => undefined,
        query: vi.fn((name: string) => {
          if (name === "read_layer_preview") {
            return Promise.resolve({
              content: [],
              structuredContent: { preview: null },
            });
          }
          if (name === "read_tower") {
            return Promise.resolve({
              content: [],
              structuredContent: {
                hash: snap.hash,
                project: snap.project,
                blueprintMeta: snap.blueprintMeta,
                blueprint: snap.blueprint,
                blueprintInspection: snap.blueprintInspection,
                deliverables: snap.deliverables,
                inspections: snap.inspections,
                reduced: snap.reduced,
                embedAvailable: false,
                appCid: "bafy-app",
                focus: snap.focus,
              },
            });
          }
          return Promise.resolve({ content: [], structuredContent: {} });
        }),
        apply: vi.fn(() =>
          Promise.resolve({ content: [], structuredContent: {} }),
        ),
        save: vi.fn(() =>
          Promise.resolve({
            status: "unchanged" as const,
            bundleCid: "bafy-tower-v3-init",
            revision: 1,
            uri: null,
          }),
        ),
        close: vi.fn(() => Promise.resolve()),
        scheduleModelContext: vi.fn(() => Promise.resolve()),
        createEmbeddedSessionHostBridge: makeMockBridgeFactory().factory,
      };

      const runtimeClient = createRuntimeTowerClient(fakeRuntime);
      await runtimeClient.refreshSnapshot();
      await runtimeClient.readLayerPreview("bafy-l1-v1");
      await runtimeClient.putBlueprint({
        expectedModelHash: snap.hash,
        bundleCid: BP_CID_V2,
      });
      await runtimeClient.putDeliverable({
        expectedModelHash: snap.hash,
        layerId: "l1-brief",
        bundleCid: "bafy-l1-v2",
        updatedBy: "director",
      });
      await runtimeClient.confirmConsensus({
        expectedModelHash: snap.hash,
        layerId: "l3-delivery",
      });
      await runtimeClient.addFeedback({
        expectedModelHash: snap.hash,
        layerId: "l3-delivery",
        message: "ok",
      });
      await runtimeClient.resolveFeedback({
        expectedModelHash: snap.hash,
        feedbackId: "fb-1",
      });
      await runtimeClient.updateBlueprint({
        expectedModelHash: snap.hash,
        layers: model.blueprint.layers,
        changeSummary: "noop",
      });
      await runtimeClient.refreshDeliverables();
      await runtimeClient.setFocus({
        focus: { target: "blueprint", layerId: null },
      });
      runtimeClient.publishFocusContext(snap, {
        target: "blueprint",
        layerId: null,
      });
      await runtimeClient.save();
      await runtimeClient.closeSession();

      // Test mountTowerWorkbench & startTowerWorkbench missing root error
      const mountHost = document.createElement("div");
      document.body.appendChild(mountHost);
      let unmount!: () => void;
      act(() => {
        unmount = mountTowerWorkbench(mountHost, fakeRuntime);
      });
      await flushMicrotasks();
      expect(
        mountHost.querySelector('[data-testid="floating-capsule"]'),
      ).not.toBeNull();
      act(() => {
        unmount();
      });
      mountHost.remove();

      await expect(startTowerWorkbench(document)).rejects.toThrow(
        "Missing #tower-root mount point.",
      );
    });

    it("covers EmbeddedSessionFrame bridge events, stale open guard, mutation-queue edge branches, and api error/subscribe paths", async () => {
      // 1. EmbeddedSessionFrame stale open detach, bridge callbacks, and error paths
      const gate = createEmbedLifecycleGate();
      const bridgeMock = makeMockBridgeFactory();
      let resolveStale!: (val: EmbedOpenResult) => void;
      const embedDetach = vi.fn(() =>
        Promise.resolve({
          embedId: "e",
          childSessionId: "c",
          outcome: { kind: "detached" as const },
        }),
      );
      const embedEvents = vi.fn(() =>
        Promise.resolve({
          embedId: "e",
          seq: 1,
          snapshot: {
            sessionId: "c",
            mode: "open" as const,
            status: "active" as const,
            target: null,
            bundleCid: null,
            appCid: null,
            readOnly: false,
            confirmedCid: null,
            dirty: false,
            pendingDraft: null,
            webUrl: null,
            viewUri: null,
            preferredViewUri: null,
            views: [],
            updatedAt: "2026-12-15T06:00:00.000Z",
          },
          events: [],
        }),
      );
      const transport = {
        embedOpen: vi
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise<EmbedOpenResult>((r) => {
                resolveStale = r;
              }),
          )
          .mockResolvedValueOnce({
            available: true,
            ok: true,
            handle: makeMcpHandle(
              "e-active",
              "c-active",
              "http://127.0.0.1:4123/ui/r/active/",
              "http://127.0.0.1:4123/embed/e-active",
            ),
          })
          .mockResolvedValueOnce({
            available: false,
            reason: "capability_not_granted" as const,
            appCid: null,
            message: "allowlist needed",
          })
          .mockRejectedValueOnce(new Error("transport exploded")),
        embedRpc: vi.fn((req: EmbedRpcRequest) =>
          Promise.resolve({
            embedId: req.embedId,
            payload: { jsonrpc: "2.0" as const, id: 1, result: {} },
          }),
        ),
        embedEvents,
        embedDetach,
      };

      const onSaved = vi.fn();
      root = createRoot(container);
      const mount = async (cid: string) => {
        act(() => {
          root!.render(
            <EmbeddedSessionFrame
              slotKey="layer:l1-brief"
              targetKind="deliverable"
              targetLabel="L1"
              bundleCid={cid}
              resolvedAppCid={null}
              appSource="swarm_default"
              readOnly={false}
              viewportHeight={720}
              embedAvailable={true}
              towerAppCid={null}
              transportClient={transport}
              lifecycleGate={gate}
              createHostBridge={bridgeMock.factory}
              onBundleSaved={onSaved}
              expectedSchemaCid={null}
            />,
          );
        });
        await flushMicrotasks();
      };

      // Stale open resolves AFTER switching to cid-2 -> detached cleanly
      await mount("cid-stale");
      await mount("cid-active");
      resolveStale({
        available: true,
        ok: true,
        handle: makeMcpHandle(
          "e-stale",
          "c-stale",
          "http://127.0.0.1:4123/ui/r/stale/",
          "http://127.0.0.1:4123/embed/e-stale",
        ),
      });
      await flushMicrotasks();
      expect(embedDetach).toHaveBeenCalledWith(
        expect.objectContaining({ embedId: "e-stale" }),
      );

      // Exercise bridge callbacks (onReady, onStateChange, onClosed, onError, transport.events, onStatusChanged)
      const activeOpts = bridgeMock.calls.at(-1)!.options;
      if (!("transport" in activeOpts)) {
        throw new Error("Expected MCP bridge options");
      }
      await activeOpts.transport.events({
        embedId: "e-active",
        afterSeq: 0,
        timeoutMs: 1000,
      });
      expect(embedEvents).toHaveBeenCalled();

      act(() => {
        activeOpts.onReady?.({
          embedId: "e-active",
          childSessionId: "c-active",
          viewUri: "ui://child/view",
        });
        activeOpts.onStateChange?.({
          phase: "ready",
          generation: 2,
          handle: activeOpts.handle,
          appliedHeightPx: 720,
        });
        activeOpts.onStateChange?.({
          phase: "degraded",
          generation: 2,
          handle: activeOpts.handle,
          reason: { kind: "mount-timeout", elapsedMs: 3000 },
        });
        activeOpts.onStateChange?.({
          phase: "error",
          generation: 2,
          code: "EMBED_FORBIDDEN",
          message: "forbidden",
          handle: activeOpts.handle,
        });
        activeOpts.onClosed?.({
          embedId: "e-active",
          childSessionId: "c-active",
          status: "crashed",
          reason: {
            code: "app_exit_nonzero",
            source: "app_exit",
            observedAt: "2026-12-15T07:00:00.000Z",
          },
        });
        activeOpts.onError?.({
          code: "EMBED_REVOKED",
          message: "revoked",
        });
        activeOpts.onStatusChanged?.({
          sessionId: "c-active",
          mode: "open",
          status: "active",
          target: null,
          bundleCid: "cid-from-status",
          appCid: null,
          readOnly: false,
          confirmedCid: "cid-from-status",
          dirty: false,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:00:00.000Z",
        });
      });
      expect(onSaved).toHaveBeenCalledWith("cid-from-status");

      // available: false from embedOpen, then rejected embedOpen
      await mount("cid-unavail");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("capability_not_granted");

      await mount("cid-throw");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("OPERATION_FAILED");

      expect(describeEmbedError("EMBED_SELF_FORBIDDEN", "").title).toBeTruthy();
      expect(
        extractSavedBundleCidFromRpc(
          {
            embedId: "e",
            payload: {
              jsonrpc: "2.0",
              method: "tools/call",
              params: { name: "other" },
            },
          },
          {},
        ),
      ).toBeNull();
      expect(
        extractSavedBundleCidFromRpc(
          {
            embedId: "e",
            payload: {
              jsonrpc: "2.0",
              method: "tools/call",
              params: { name: "save" },
            },
          },
          null,
        ),
      ).toBeNull();
      expect(
        extractSavedBundleCidFromRpc(
          {
            embedId: "e",
            payload: {
              jsonrpc: "2.0",
              method: "tools/call",
              params: { name: "save" },
            },
          },
          { result: { structuredContent: { status: "unchanged" } } },
        ),
      ).toBeNull();

      // 2. Mutation queue edge cases: stopped, unchanged, conflict without remoteCid, non-Error throw, refreshSnapshot failure
      const mock = makeMockClient();
      const baseSnap = mock.getSnapshot();
      const toasts: string[] = [];
      let stoppedFlag = true;
      const q = createSerialMutationQueue({
        getSnapshotHash: () => "H1",
        isStopped: () => stoppedFlag,
        applySnapshot: () => undefined,
        refreshSnapshot: () => Promise.reject(new Error("refresh boom")),
        save: vi
          .fn<() => Promise<OpenSaveResult>>()
          .mockResolvedValueOnce({
            status: "unchanged",
            bundleCid: "bafy-same",
            revision: 1,
            uri: null,
          })
          .mockResolvedValueOnce({
            status: "unchanged",
            bundleCid: "bafy-same",
            revision: 1,
            uri: null,
          })
          .mockResolvedValueOnce({
            status: "conflict",
            uri: "ipab://local/t",
            baseCid: "b1",
            localCid: "b2",
            remoteCid: null,
            revision: 1,
          })
          .mockRejectedValueOnce("raw-string-error"),
        onInFlightChange: () => undefined,
        onToast: (t) => {
          toasts.push(`${t.kind}:${t.message}`);
        },
        onRetryableErrorChange: () => undefined,
      });
      await q.enqueue({ kind: "save_only" }); // skipped because stopped
      expect(toasts).toHaveLength(0);

      stoppedFlag = false;
      await q.enqueue({ kind: "save_only" }); // unchanged -> info toast
      await q.enqueue({
        kind: "mutate_and_save",
        mutate: () => Promise.resolve(baseSnap),
        successMessage: "无变更也提示",
      });
      await q.enqueue({ kind: "save_only" }); // conflict without remoteCid
      await q.enqueue({ kind: "save_only" }); // non-Error rejection
      await q.enqueue({
        kind: "mutate_and_save",
        mutate: () => Promise.reject(new Error("expectedModelHash stale")),
      });
      expect(toasts).toContain("info:当前无未保存改动");
      expect(toasts).toContain("success:无变更也提示");
      expect(toasts).toContain("error:保存冲突：远端存在更新版本");
      expect(toasts).toContain("error:raw-string-error");

      // 3. Workbench empty-layer button, refresh/close error toasts, cancel buttons, error toast dismiss
      const emptyModel = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      delete emptyModel.deliverables["l3-delivery"];
      const emptyMock = makeMockClient({
        model: emptyModel,
        inspections: {},
        initialFocus: { target: "layer", layerId: "l3-delivery" },
      });
      emptyMock.refreshDeliverables.mockRejectedValueOnce(
        new Error("刷新失败模拟"),
      );
      emptyMock.closeSession.mockRejectedValueOnce(new Error("关闭失败模拟"));

      act(() => {
        root!.render(
          <Workbench
            client={emptyMock.client}
            createHostBridge={bridgeMock.factory}
            initialCapsulePosition={{ x: 40, y: 40 }}
          />,
        );
      });
      await flushMicrotasks();

      // Click empty-layer button -> opens menu on consensus tab (with empty consensus history)
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="empty-layer-open-bind"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-testid="menu-pane-consensus"]'),
      ).not.toBeNull();
      // Open & cancel feedback + bind forms, toggle empty history
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="toggle-consensus-history"]',
          )!
          .click();
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-feedback"]',
          )!
          .click();
      });
      const fbCancel = container.querySelectorAll<HTMLButtonElement>(
        '[data-testid="inline-feedback-form"] button',
      )[1]!;
      act(() => {
        fbCancel.click();
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-bind"]',
          )!
          .click();
      });
      const bindCancel = container.querySelectorAll<HTMLButtonElement>(
        '[data-testid="inline-bind-form"] button',
      )[1]!;
      act(() => {
        bindCancel.click();
      });
      // Empty orphans hint
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-nav"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-orphans-toggle"]',
          )!
          .click();
      });
      expect(container.textContent).toContain("删层后封存的历史产物");

      // Refresh failure toast & dismiss button, then close failure toast
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-session"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="session-action-refresh"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(
        container.querySelector('[data-testid="floating-toast"]')?.textContent,
      ).toContain("刷新失败模拟");
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="toast-dismiss"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="floating-toast"]'),
      ).toBeNull();

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="session-action-close"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(
        container.querySelector('[data-testid="floating-toast"]')?.textContent,
      ).toContain("关闭失败模拟");

      // 4. api.ts subscribe, embed* proxies, and error assertion branches
      const listeners = new Set<
        (s: OpenSessionViewState<TowerModel>) => void
      >();
      const errRuntime: EditorViewRuntime<TowerModel> = {
        current: { model: emptyModel, meta: DEFAULT_META },
        hostContext: { theme: "light", displayMode: "fullscreen" },
        subscribe(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        subscribeHostContext: () => () => undefined,
        query: vi.fn((name: string) => {
          if (name === "read_tower") {
            return Promise.resolve({
              isError: true,
              content: [{ type: "text" as const, text: "query fail" }],
            });
          }
          return Promise.resolve({ content: [], structuredContent: {} });
        }),
        apply: vi.fn(() => Promise.resolve({ isError: true, content: [] })),
        save: vi.fn(() =>
          Promise.resolve({
            status: "unchanged" as const,
            bundleCid: "b",
            revision: 1,
            uri: null,
          }),
        ),
        close: vi.fn(() => Promise.resolve()),
        scheduleModelContext: vi.fn(() => Promise.resolve()),
        createEmbeddedSessionHostBridge: makeMockBridgeFactory().factory,
      };
      const errClient = createRuntimeTowerClient(errRuntime);
      await expect(errClient.refreshSnapshot()).rejects.toThrow("query fail");
      await expect(errClient.refreshDeliverables()).rejects.toThrow(
        /Operator refresh_deliverables failed/,
      );
      await errClient.embedOpen({ kind: "target", target: "b1" });
      await errClient.embedRpc({
        embedId: "e1",
        payload: { jsonrpc: "2.0", method: "ping" },
      });
      await errClient.embedEvents({ embedId: "e1" });
      await errClient.embedDetach({ embedId: "e1" });
      const seenSub: TowerSnapshot[] = [];
      const unsub = errClient.subscribe((s) => {
        seenSub.push(s);
      });
      for (const l of listeners) {
        l({ model: emptyModel, meta: DEFAULT_META });
      }
      await flushMicrotasks();
      expect(seenSub.length).toBeGreaterThanOrEqual(1);
      unsub();

      // buildFocusModelContext with missing layerId
      const missingLayerCtx = buildFocusModelContext(
        snapshotFromViewState({ model: emptyModel, meta: DEFAULT_META }),
        { target: "layer", layerId: "non-existent" },
      );
      expect(missingLayerCtx.content?.[0]?.type).toBe("text");

      // 5. Additional web branch coverage: initial blueprint focus, preview rejection, refreshSnapshot rejection,
      //    non-primary button pointerdown, blueprint fallback with long prompt & external ref, missing/removed baseLinks
      const longPromptModel = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      longPromptModel.blueprintMeta.inlined = false;
      delete longPromptModel.blueprintMeta.activeBundlePath;
      longPromptModel.blueprint.layers[0]!.prompt = "超长蓝图提示语".repeat(40);
      longPromptModel.blueprint.layers[0]!.expectedSchemaCid = null;
      delete longPromptModel.deliverables["l1-brief"]!.bundleCid;
      longPromptModel.deliverables["l2-architecture"]!.baseRefs["removed-l0"] =
        "bafy-removed";

      const bpInitMock = makeMockClient({
        model: longPromptModel,
        embedAvailable: false,
        initialFocus: { target: "blueprint", layerId: null },
        inspections: {
          "l2-architecture": {
            bundleCid: "bafy-l2-uml",
            reachable: true,
            actualSchemaCid: SCHEMA_UML,
            files: [],
            resolvedAppCid: null,
            appSource: "swarm_default",
          },
        },
        blueprintInspection: {
          bundleCid: BP_CID_V1,
          reachable: true,
          title: longPromptModel.blueprint.title,
          files: [],
          resolvedAppCid: null,
          appSource: "swarm_default",
        },
      });
      bpInitMock.refreshSnapshot.mockRejectedValueOnce(new Error("offline"));
      (
        bpInitMock.client.readLayerPreview as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error("preview err"));

      act(() => {
        root!.render(
          <Workbench
            key="bp-init-fresh"
            client={bpInitMock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();

      // Secondary button pointerdown is ignored
      const cap2 = container.querySelector<HTMLButtonElement>(
        '[data-testid="floating-capsule"]',
      )!;
      act(() => {
        cap2.dispatchEvent(
          makePointerEvent("pointerdown", { button: 2, pointerId: 5 }),
        );
      });
      expect(
        container.querySelector('[data-testid="floating-menu"]'),
      ).toBeNull();

      // Switch to L2 to render missing_lower & removed_lower base link icons (!) and submit feedback/bind without optional anchor/title
      act(() => {
        cap2.click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-layer-l2-architecture"]',
          )!
          .click();
      });
      await flushMicrotasks();
      act(() => {
        cap2.click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-testid="consensus-base-links"]')
          ?.textContent,
      ).toContain("!");

      // Submit feedback without anchor, bind without title
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-feedback"]',
          )!
          .click();
      });
      const fbTa = container.querySelector<HTMLTextAreaElement>(
        '[data-testid="inline-feedback-form"] textarea',
      )!;
      act(() => {
        setInputValue(fbTa, "无锚点意见");
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="submit-feedback"]')!
          .click();
      });
      await flushMicrotasks();
      expect(bpInitMock.addFeedback).toHaveBeenCalledWith(
        expect.objectContaining({ message: "无锚点意见" }),
      );

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="action-toggle-bind"]',
          )!
          .click();
      });
      const bindCidOnly = container.querySelector<HTMLInputElement>(
        '[data-testid="inline-bind-form"] input',
      )!;
      act(() => {
        setInputValue(bindCidOnly, "bafy-no-title");
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="submit-bind-cid"]')!
          .click();
      });
      await flushMicrotasks();
      expect(bpInitMock.putDeliverable).toHaveBeenCalledWith(
        expect.objectContaining({ bundleCid: "bafy-no-title" }),
      );

      // 6. Additional Workbench & EmbeddedSessionFrame branch coverage:
      //    real non-zero getBoundingClientRect, non-Escape keydown, default client.createEmbeddedSessionHostBridge,
      //    layer embed.viewUri, mismatched pointerId, extractSavedBundleCidFromRpc edge payloads, blueprint available:false
      expect(
        extractSavedBundleCidFromRpc(
          {
            embedId: "e",
            payload: {
              jsonrpc: "2.0",
              method: "tools/call",
              params: { name: "save" },
            },
          },
          { result: null },
        ),
      ).toBeNull();
      expect(
        extractSavedBundleCidFromRpc(
          {
            embedId: "e",
            payload: {
              jsonrpc: "2.0",
              method: "tools/call",
              params: { name: "save" },
            },
          },
          { result: { structuredContent: null } },
        ),
      ).toBeNull();

      const viewUriModel = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      viewUriModel.blueprint.layers[0]!.embed = { viewUri: "ui://custom/note" };
      const viewUriMock = makeMockClient({
        model: viewUriModel,
        initialFocus: { target: "layer", layerId: "l1-brief" },
      });

      const rectSpy = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockReturnValue({
          width: 210,
          height: 40,
          top: 0,
          left: 0,
          bottom: 40,
          right: 210,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        });
      try {
        act(() => {
          root!.render(
            <Workbench key="view-uri-wb" client={viewUriMock.client} />,
          );
        });
        await flushMicrotasks();

        const cap3 = container.querySelector<HTMLButtonElement>(
          '[data-testid="floating-capsule"]',
        )!;
        act(() => {
          cap3.click();
        });
        // Non-Escape key leaves menu open
        act(() => {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
        });
        expect(
          container.querySelector('[data-testid="floating-menu"]'),
        ).not.toBeNull();

        // Mismatched pointerId during drag is ignored cleanly
        act(() => {
          cap3.dispatchEvent(
            makePointerEvent("pointerdown", {
              clientX: 100,
              clientY: 100,
              button: 0,
              pointerId: 31,
            }),
          );
          cap3.dispatchEvent(
            makePointerEvent("pointermove", {
              clientX: 200,
              clientY: 200,
              pointerId: 99,
            }),
          );
          cap3.dispatchEvent(
            makePointerEvent("pointerup", {
              clientX: 200,
              clientY: 200,
              pointerId: 99,
            }),
          );
          cap3.dispatchEvent(
            makePointerEvent("pointerup", {
              clientX: 100,
              clientY: 100,
              pointerId: 31,
            }),
          );
        });
      } finally {
        rectSpy.mockRestore();
      }

      // EmbeddedSessionFrame blueprint available:false + non-Error rejection + dirty/closed non-crash callbacks
      const bpTransport = {
        embedOpen: vi
          .fn()
          .mockResolvedValueOnce({
            available: false as const,
            reason: "capability_not_granted" as const,
            appCid: "bafy-app-bp",
            message: "bp allowlist required",
          })
          .mockRejectedValueOnce("raw-embed-error")
          .mockResolvedValueOnce({
            available: true as const,
            ok: true as const,
            handle: makeMcpHandle(
              "e-bp-ok",
              "c-bp-ok",
              "http://127.0.0.1:4123/ui/r/bp/",
              "http://127.0.0.1:4123/embed/e-bp-ok",
            ),
          }),
        embedRpc: vi.fn(),
        embedEvents: vi.fn(),
        embedDetach: vi.fn(() =>
          Promise.resolve({
            embedId: "e",
            childSessionId: "c",
            outcome: { kind: "detached" as const },
          }),
        ),
      };
      const bpGate = createEmbedLifecycleGate();
      const renderBpFrame = async (cid: string) => {
        act(() => {
          root!.render(
            <EmbeddedSessionFrame
              slotKey="blueprint"
              targetKind="blueprint"
              targetLabel="Blueprint"
              bundleCid={cid}
              resolvedAppCid={null}
              appSource="swarm_default"
              readOnly={false}
              viewportHeight={720}
              embedAvailable={true}
              towerAppCid="bafy-tower"
              transportClient={bpTransport}
              lifecycleGate={bpGate}
              createHostBridge={bridgeMock.factory}
              onBundleSaved={vi.fn()}
              blueprint={viewUriModel.blueprint}
              blueprintMeta={viewUriModel.blueprintMeta}
            />,
          );
        });
        await flushMicrotasks();
      };
      await renderBpFrame("bp-unavail");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("capability_not_granted");
      await renderBpFrame("bp-raw-err");
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("OPERATION_FAILED");
      await renderBpFrame("bp-ok");
      const bpOpts = bridgeMock.calls.at(-1)!.options;
      act(() => {
        bpOpts.onStateChange?.({ phase: "opening", generation: 1 });
        bpOpts.onClosed?.({
          embedId: "e-bp-ok",
          childSessionId: "c-bp-ok",
          status: "detached",
          reason: null,
        });
        bpOpts.onStatusChanged?.({
          sessionId: "c-bp-ok",
          mode: "open",
          status: "active",
          target: null,
          bundleCid: null,
          appCid: null,
          readOnly: false,
          confirmedCid: null,
          dirty: true,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:00:00.000Z",
        });
        bpOpts.onStatusChanged?.({
          sessionId: "c-bp-ok",
          mode: "open",
          status: "active",
          target: null,
          bundleCid: null,
          appCid: null,
          readOnly: false,
          confirmedCid: null,
          dirty: false,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:00:00.000Z",
        });
      });

      // Test buildFocusModelContext edge fields & readOnly stopped Workbench + dirty/null savedCid FloatingMenu
      const allDoneModel = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        blueprintBundleCid: BP_CID_V1,
        l1BundleCid: "bafy-l1-v1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      allDoneModel.blueprint.layers[0]!.expectedSchemaCid = null;
      delete allDoneModel.blueprint.description;
      delete allDoneModel.blueprintMeta.activeBundlePath;
      allDoneModel.deliverables["l3-delivery"]!.consensusEvents.push({
        at: "2026-12-15T06:10:00.000Z",
        deliverableCid: "bafy-l3-weekly",
        schemaCid: SCHEMA_WEEKLY,
        achievedLevel: "director",
        confirmedBy: "director",
        promptHash: hashLayerPrompt(allDoneModel.blueprint.layers[2]!),
        promptSnapshot: allDoneModel.blueprint.layers[2]!.prompt,
        baseSnapshots: {
          "l1-brief": "bafy-l1-v1",
          "l2-architecture": "bafy-l2-uml",
        },
      });
      const allDoneSnap = snapshotFromViewState({
        model: allDoneModel,
        meta: {
          ...DEFAULT_META,
          confirmedCid: "",
          dirty: true,
          readOnly: true,
        },
      });
      const openLayerCtx = buildFocusModelContext(allDoneSnap, {
        target: "layer",
        layerId: "l1-brief",
      });
      expect(openLayerCtx.content?.[0]?.type).toBe("text");
      const noChangeBpCtx = buildFocusModelContext(allDoneSnap, {
        target: "blueprint",
        layerId: null,
      });
      expect(noChangeBpCtx.content?.[0]?.type).toBe("text");

      // Render Workbench with invalid initialFocus + readOnly/dirty/empty savedCid + window size 0 fallback
      setViewportSize(0, 0);
      const roMock = makeMockClient({
        model: allDoneModel,
        initialFocus: { target: "layer", layerId: "missing-initial-id" },
      });
      roMock.pushSameHashMeta({
        confirmedCid: "",
        dirty: true,
        readOnly: true,
      });
      roMock.refreshDeliverables.mockRejectedValueOnce("raw-refresh-err");
      roMock.closeSession.mockRejectedValueOnce("raw-close-err");
      act(() => {
        root!.render(
          <Workbench
            key="ro-wb"
            client={roMock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      await flushMicrotasks();
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="floating-capsule"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-session"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="session-meta-card"]')
          ?.textContent,
      ).toContain("未保存");
      expect(
        container.querySelector('[data-testid="session-meta-card"]')
          ?.textContent,
      ).toContain("未落盘");
      // Trigger non-Error rejection on close
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="session-action-close"]',
          )!
          .click();
      });
      await flushMicrotasks();
      expect(
        container.querySelector('[data-testid="floating-toast"]')?.textContent,
      ).toContain("raw-close-err");
      // Also cover FloatingMenu on Blueprint focus in Session tab + Consensus tab without lastBlueprintChange,
      // and non-retryable error toast (retryable: false)
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-nav"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="nav-blueprint-entry"]',
          )!
          .click();
      });
      await flushMicrotasks();
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="floating-capsule"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            '[data-testid="menu-tab-consensus"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-testid="consensus-blueprint-overview"]')
          ?.textContent,
      ).toContain("外部引用");
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="menu-tab-session"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="session-readonly-toggle"]')
          ?.textContent,
      ).toContain("Blueprint 编辑器");
      setViewportSize(1280, 720);

      // Mutation queue remaining default fallback messages (no successMessage, empty error message, unchanged without msg)
      const qDefaults = createSerialMutationQueue({
        getSnapshotHash: () => "H1",
        isStopped: () => false,
        applySnapshot: () => undefined,
        refreshSnapshot: () => Promise.resolve(allDoneSnap),
        save: vi
          .fn<() => Promise<OpenSaveResult>>()
          .mockResolvedValueOnce({
            status: "saved",
            bundleCid: "bafy-def",
            revision: 2,
            uri: null,
          })
          .mockResolvedValueOnce({
            status: "unchanged",
            bundleCid: "bafy-def",
            revision: 2,
            uri: null,
          })
          .mockRejectedValueOnce(new Error("")),
        onInFlightChange: () => undefined,
        onToast: () => undefined,
        onRetryableErrorChange: () => undefined,
      });
      await qDefaults.enqueue({
        kind: "mutate_and_save",
        mutate: () => Promise.resolve(allDoneSnap),
      });
      await qDefaults.enqueue({
        kind: "mutate_and_save",
        mutate: () => Promise.resolve(allDoneSnap),
      });
      await qDefaults.enqueue({ kind: "save_only" });

      // Workbench: remote deletion of active focused layer falls back focus + unmount while refresh/preview pending
      let resolvePendingRefresh!: (s: TowerSnapshot) => void;
      let resolvePendingPreview!: (c: DeliverablePreviewCard | null) => void;
      const cancelMock = makeMockClient({
        model: allDoneModel,
        initialFocus: { target: "layer", layerId: "l3-delivery" },
      });
      cancelMock.refreshSnapshot.mockImplementationOnce(
        () =>
          new Promise<TowerSnapshot>((r) => {
            resolvePendingRefresh = r;
          }),
      );
      vi.spyOn(cancelMock.client, "readLayerPreview").mockImplementation(
        () =>
          new Promise<DeliverablePreviewCard | null>((r) => {
            resolvePendingPreview = r;
          }),
      );

      act(() => {
        root!.render(
          <Workbench
            key="cancel-wb"
            client={cancelMock.client}
            createHostBridge={bridgeMock.factory}
          />,
        );
      });
      // Remote update deletes currently focused layer l3-delivery -> focus falls back safely
      act(() => {
        cancelMock.pushRemoteUpdate((draft) => {
          draft.blueprint.layers = draft.blueprint.layers.filter(
            (l) => l.id !== "l3-delivery",
          );
        });
      });
      expect(
        container.querySelector('[data-testid="capsule-title"]')?.textContent,
      ).toContain("L1");

      // Unmount while refresh & preview promises are still pending
      act(() => {
        root!.unmount();
        root = null;
      });
      resolvePendingRefresh(cancelMock.getSnapshot());
      resolvePendingPreview(null);
      await flushMicrotasks();
    });
  },
);
