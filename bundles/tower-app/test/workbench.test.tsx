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
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmbedOpenResult } from "../src/server/embed-bridge.js";
import {
  createEmptyLayerMeta,
  hashLayerPrompt,
  hashTowerModel,
  type BlueprintLayer,
  type ConsensusLevel,
  type DeliverableInspection,
  type DeliverablePreviewCard,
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
  type TowerClient,
  type TowerSnapshot,
} from "../src/web/api.js";
import {
  describeDegradedReason,
  describeEmbedError,
  EmbeddedDeliverableFrame,
  type HostBridgeFactory,
} from "../src/web/EmbeddedDeliverableFrame.js";
import { mountTowerWorkbench, startTowerWorkbench } from "../src/web/main.js";
import { Workbench } from "../src/web/Workbench.js";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SCHEMA_NOTE = "bafyreib-note-schema-01";
const SCHEMA_UML = "bafyreib-uml-schema-02";
const SCHEMA_WEEKLY = "bafyreib-weekly-schema-03";
const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const DEFAULT_META: OpenSessionMeta = {
  revision: 1,
  confirmedCid: "bafy-tower-v2-init",
  dirty: false,
  readOnly: false,
  status: "open",
  target: null,
  pendingDraft: null,
};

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
        displayMode: "inline",
        theme: "system",
        readOnly: options.handle.readOnly,
        sizing: {
          mode: "auto-height",
          width: { kind: "fill" },
          minHeight: 460,
          maxHeight: 1600,
          initialHeight: 560,
        },
      },
      hostContext: {
        theme: "light",
        displayMode: "inline",
        containerDimensions: { width: 800, maxHeight: 1600 },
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
  readonly previewCards?: Record<string, DeliverablePreviewCard | null>;
  readonly embedAvailable?: boolean;
  readonly appCid?: string | null;
  readonly embedOpenImpl?: (
    req: EmbedSessionOpenRequest,
  ) => Promise<EmbedOpenResult>;
}) {
  let model =
    options?.model ??
    createHeteroTowerReevalModel({
      noteSchemaCid: SCHEMA_NOTE,
      umlSchemaCid: SCHEMA_UML,
      weeklySchemaCid: SCHEMA_WEEKLY,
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
  const appCid = options?.appCid ?? "bafybei-tower-app-test";
  const listeners = new Set<(snap: TowerSnapshot) => void>();

  const buildSnap = (): TowerSnapshot => ({
    hash: hashTowerModel(model),
    project: model.project,
    blueprint: model.blueprint,
    deliverables: model.deliverables,
    inspections,
    reduced: reduceTowerState(model, inspections),
    embedAvailable,
    appCid,
    meta,
  });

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
        return Promise.resolve({
          available: true,
          ok: true,
          handle: makeMcpHandle(
            `embed-${target}`,
            `child-${target}`,
            `http://127.0.0.1:4123/ui/r/${target}/?viewGrant=tok-${target}`,
            `http://127.0.0.1:4123/embed/embed-${target}`,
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

  const embedDetach = vi.fn((req: EmbedDetachRequest) =>
    Promise.resolve({
      embedId: req.embedId,
      childSessionId: "child",
      outcome: { kind: "detached" as const },
    }),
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
        inlined: false,
        ...(input.title ? { title: input.title } : {}),
        updatedBy: input.updatedBy,
        updatedAt: "2026-12-15T07:00:00.000Z",
      };
      const layer = next.blueprint.layers.find((l) => l.id === input.layerId);
      inspections[input.layerId] = {
        ...(inspections[input.layerId] ?? {
          reachable: true,
          files: [".bundle.yaml"],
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

  const setFocus = vi.fn(() => Promise.resolve());

  const save = vi.fn(() => {
    meta = {
      ...meta,
      confirmedCid: "bafy-tower-saved-new",
      revision: 2,
      dirty: false,
    };
    return Promise.resolve({
      status: "saved" as const,
      bundleCid: "bafy-tower-saved-new",
      revision: 2,
      uri: null,
    });
  });

  const closeSession = vi.fn(() => {
    meta = { ...meta, status: "closed" };
    for (const l of listeners) l(buildSnap());
    return Promise.resolve();
  });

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
    refreshSnapshot: vi.fn(() => Promise.resolve(buildSnap())),
    readLayerPreview: vi.fn((cid: string) =>
      Promise.resolve(previewCards[cid] ?? null),
    ),
    embedOpen,
    embedRpc,
    embedEvents,
    embedDetach,
    putDeliverable,
    refreshDeliverables: vi.fn(() => Promise.resolve(buildSnap())),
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
    confirmConsensus,
    updateBlueprint,
    addFeedback,
    resolveFeedback,
    save,
    closeSession,
  };
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
    root = null;
  }
  container.remove();
});

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe(
  "TC-07: EmbeddedDeliverableFrame Mode A mount, fast-switch race guard, focus hot-switch, and readOnly toggle",
  { tags: ["mock"] },
  () => {
    it("mounts frameUrl (never embedShellUrl), discards out-of-order stale opens, hot-switches focusMode, and reopens on readOnly toggle", async () => {
      let resolveL2!: (val: EmbedOpenResult) => void;
      let resolveL3!: (val: EmbedOpenResult) => void;

      const embedOpen = vi.fn(
        (req: EmbedSessionOpenRequest): Promise<EmbedOpenResult> => {
          const target = req.kind === "target" ? req.target : "";
          if (target === "bafy-d1") {
            return Promise.resolve({
              available: true,
              ok: true,
              handle: makeMcpHandle(
                "embed-1",
                "child-1",
                "http://127.0.0.1:4123/ui/r/cidA1/?viewGrant=g1",
                "http://127.0.0.1:4123/embed/e1",
                Boolean(req.readOnly),
              ),
            });
          }
          if (target === "bafy-d2") {
            return new Promise((r) => {
              resolveL2 = r;
            });
          }
          return new Promise((r) => {
            resolveL3 = r;
          });
        },
      );
      const embedDetach = vi.fn((req: EmbedDetachRequest) =>
        Promise.resolve({
          embedId: req.embedId,
          childSessionId: "child",
          outcome: { kind: "detached" as const },
        }),
      );
      const transportClient = {
        embedOpen,
        embedRpc: vi.fn((req: EmbedRpcRequest): Promise<EmbedRpcResponse> =>
          Promise.resolve({
            embedId: req.embedId,
            payload: { jsonrpc: "2.0", id: 1, result: {} },
          }),
        ),
        embedEvents: vi.fn((req: EmbedEventsRequest) =>
          Promise.resolve({
            embedId: req.embedId,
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
        ),
        embedDetach,
      };

      const bridgeMock = makeMockBridgeFactory();
      const onSaved = vi.fn();
      const onToggleReadOnly = vi.fn();

      root = createRoot(container);
      const renderFrame = async (props: {
        layerId: string;
        bundleCid: string;
        appCid: string;
        focusMode: boolean;
        readOnly: boolean;
      }) => {
        act(() => {
          root!.render(
            <EmbeddedDeliverableFrame
              layerId={props.layerId}
              layerName={props.layerId}
              bundleCid={props.bundleCid}
              expectedSchemaCid={SCHEMA_NOTE}
              inspection={{
                bundleCid: props.bundleCid,
                reachable: true,
                actualSchemaCid: SCHEMA_NOTE,
                files: [".bundle.yaml"],
                resolvedAppCid: props.appCid,
                appSource: "inline",
              }}
              readOnly={props.readOnly}
              focusMode={props.focusMode}
              embedAvailable={true}
              towerAppCid="bafy-tower"
              transportClient={transportClient}
              onDeliverableSaved={onSaved}
              onToggleReadOnly={onToggleReadOnly}
              createHostBridge={bridgeMock.factory}
            />,
          );
        });
        await flushMicrotasks();
      };

      // 1. Mount L1 -> strictly Mode A frameUrl, inline + auto-height
      await renderFrame({
        layerId: "L1",
        bundleCid: "bafy-d1",
        appCid: "bafy-a1",
        focusMode: false,
        readOnly: true,
      });
      expect(bridgeMock.calls).toHaveLength(1);
      const iframe = container.querySelector<HTMLIFrameElement>(
        '[data-testid="embedded-app-iframe"]',
      )!;
      expect(iframe.src).toBe("http://127.0.0.1:4123/ui/r/cidA1/?viewGrant=g1");
      expect(iframe.src).not.toContain("/embed/e1");
      expect(bridgeMock.calls[0]!.options.controlParams).toMatchObject({
        displayMode: "inline",
        sizing: {
          mode: "auto-height",
          minHeight: 460,
          maxHeight: 1600,
          initialHeight: 560,
        },
      });

      // Trigger onReady, onStateChange, onError, onClosed callbacks on active bridge
      act(() => {
        bridgeMock.calls[0]!.options.onReady?.({
          embedId: "embed-1",
          childSessionId: "child-1",
          viewUri: "ui://child/view",
        });
      });
      expect(
        container
          .querySelector('[data-testid="embedded-deliverable-frame"]')
          ?.getAttribute("data-embed-phase"),
      ).toBe("ready");

      // 2. Rapidly switch L1 -> L2 -> L3, resolve L3 BEFORE stale L2
      await renderFrame({
        layerId: "L2",
        bundleCid: "bafy-d2",
        appCid: "bafy-a2",
        focusMode: false,
        readOnly: true,
      });
      expect(bridgeMock.calls[0]!.teardown).toHaveBeenCalledWith(
        "embed-replaced",
      );
      expect(bridgeMock.calls[0]!.dispose).not.toHaveBeenCalled();
      expect(embedDetach).toHaveBeenCalledWith({
        embedId: "embed-1",
        dirtyPolicy: "negotiate-close",
      });
      expect(
        container.querySelector<HTMLIFrameElement>(
          '[data-testid="embedded-app-iframe"]',
        ),
      ).not.toBe(iframe);

      await renderFrame({
        layerId: "L3",
        bundleCid: "bafy-d3",
        appCid: "bafy-a3",
        focusMode: false,
        readOnly: true,
      });

      resolveL3({
        available: true,
        ok: true,
        handle: makeMcpHandle(
          "embed-3",
          "child-3",
          "http://127.0.0.1:4123/ui/r/cidA3/?viewGrant=g3",
          "http://127.0.0.1:4123/embed/e3",
          true,
        ),
      });
      await flushMicrotasks();

      resolveL2({
        available: true,
        ok: true,
        handle: makeMcpHandle(
          "embed-2-stale",
          "child-2",
          "http://127.0.0.1:4123/ui/r/cidA2/?viewGrant=g2",
          "http://127.0.0.1:4123/embed/e2",
          true,
        ),
      });
      await flushMicrotasks();

      expect(embedDetach).toHaveBeenCalledWith({
        embedId: "embed-2-stale",
        dirtyPolicy: "negotiate-close",
      });
      expect(bridgeMock.calls).toHaveLength(2);
      const l3Iframe = container.querySelector<HTMLIFrameElement>(
        '[data-testid="embedded-app-iframe"]',
      )!;
      expect(l3Iframe).not.toBe(iframe);
      expect(l3Iframe.src).toBe(
        "http://127.0.0.1:4123/ui/r/cidA3/?viewGrant=g3",
      );

      // 3. Hot-switch focusMode false -> true WITHOUT reopening
      const openCountBeforeFocus = embedOpen.mock.calls.length;
      await renderFrame({
        layerId: "L3",
        bundleCid: "bafy-d3",
        appCid: "bafy-a3",
        focusMode: true,
        readOnly: true,
      });
      expect(embedOpen.mock.calls.length).toBe(openCountBeforeFocus);
      const lastControlCall = bridgeMock.calls[1]!.updateControlParams.mock
        .calls[0]?.[0] as
        { displayMode?: string; sizing?: { mode?: string } } | undefined;
      expect(lastControlCall?.displayMode).toBe("fullscreen");
      expect(lastControlCall?.sizing?.mode).toBe("fixed");

      // 4. Toggle readOnly true -> false reopens child session with readOnly: false
      const toggleBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="toggle-embed-readonly"]',
      )!;
      act(() => {
        toggleBtn.click();
      });
      expect(onToggleReadOnly).toHaveBeenCalledWith(false);
      await renderFrame({
        layerId: "L3",
        bundleCid: "bafy-d3",
        appCid: "bafy-a3",
        focusMode: true,
        readOnly: false,
      });
      resolveL3({
        available: true,
        ok: true,
        handle: makeMcpHandle(
          "embed-3-rw",
          "child-3-rw",
          "http://127.0.0.1:4123/ui/r/cidA3/?viewGrant=g3rw",
          "http://127.0.0.1:4123/embed/e3rw",
          false,
        ),
      });
      await flushMicrotasks();
      expect(embedOpen).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: "target",
          target: "bafy-d3",
          readOnly: false,
        }),
      );

      // Trigger degraded & crashed & error transitions on active bridge
      const activeBridgeOpts = bridgeMock.calls.at(-1)!.options;
      act(() => {
        activeBridgeOpts.onStateChange?.({
          phase: "degraded",
          generation: 4,
          handle: activeBridgeOpts.handle,
          reason: {
            kind: "blocked-by-host-csp",
            violatedDirective: "frame-src",
            blockedUri: "http://127.0.0.1:4123/ui/r/x",
          },
        });
      });
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("blocked-by-host-csp");

      act(() => {
        activeBridgeOpts.onClosed?.({
          embedId: "embed-3",
          childSessionId: "child-3",
          status: "crashed",
          reason: {
            code: "app_exit_nonzero",
            source: "app_exit",
            observedAt: "2026-12-15T07:00:00.000Z",
          },
        });
      });
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("child-crashed");

      act(() => {
        activeBridgeOpts.onError?.({
          code: "EMBED_QUOTA_EXCEEDED",
          message: "too many embeds",
        });
      });
      expect(
        container
          .querySelector('[data-testid="embed-fallback-panel"]')
          ?.getAttribute("data-fallback-code"),
      ).toBe("EMBED_QUOTA_EXCEEDED");
    });
  },
);

describe(
  "TC-08: Bare CID embed save dual-path delegation and cascading re-evaluation",
  { tags: ["mock"] },
  () => {
    it("passes bare bundleCid (never targetUri), captures save via RPC + deduplicates onStatusChanged, and triggers fallback retainedBundleCid", async () => {
      const baseModel = createHeteroTowerDemoModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        l1BundleCid: "bafy-d1",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      baseModel.project.focus = {
        layerId: "l1-brief",
        pane: "deliverable",
        focusMode: false,
      };
      baseModel.deliverables["l1-brief"]!.targetUri =
        "swarm://local/notes/brief";

      const mock = makeMockClient({ model: baseModel });
      mock.embedRpc.mockImplementation((req): Promise<EmbedRpcResponse> => {
        if (
          req.payload.method === "tools/call" &&
          (req.payload.params?.["name"] === "save" ||
            req.payload.params?.["name"] === "open_save")
        ) {
          return Promise.resolve({
            embedId: req.embedId,
            payload: {
              jsonrpc: "2.0",
              id: 10,
              result: {
                structuredContent: {
                  status: "saved",
                  bundleCid: "bafy-d2-from-rpc",
                  uri: null,
                },
              },
            },
          });
        }
        return Promise.resolve({
          embedId: req.embedId,
          payload: { jsonrpc: "2.0", id: 1, result: {} },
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

      // 1. Bare CID iron law: embedOpen receives bafy-d1, NEVER targetUri
      expect(mock.embedOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "target",
          target: "bafy-d1",
        }),
      );
      expect(JSON.stringify(mock.embedOpen.mock.calls)).not.toContain(
        "swarm://local/notes/brief",
      );

      const firstBridgeOpts = bridgeMock.calls[0]!.options;
      if (!("transport" in firstBridgeOpts)) {
        throw new Error("Expected MCP bridge options with transport");
      }
      // 2. Primary path: transport.rpc intercepts tools/call save -> triggers putDeliverable
      await act(async () => {
        await firstBridgeOpts.transport.rpc({
          embedId: "embed-bafy-d1",
          payload: {
            jsonrpc: "2.0",
            id: 10,
            method: "tools/call",
            params: { name: "save" },
          },
        });
      });
      await flushMicrotasks();
      expect(mock.putDeliverable).toHaveBeenCalledTimes(1);
      expect(mock.putDeliverable).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l1-brief",
          bundleCid: "bafy-d2-from-rpc",
          updatedBy: "embedded_app",
        }),
      );

      // 3. Deduplication: subsequent onStatusChanged with SAME CID bafy-d2-from-rpc is ignored
      const latestBridgeOpts = bridgeMock.calls.at(-1)!.options;
      act(() => {
        latestBridgeOpts.onStatusChanged?.({
          sessionId: "child",
          mode: "open",
          status: "active",
          target: "bafy-d2-from-rpc",
          bundleCid: "bafy-d2-from-rpc",
          appCid: "bafy-app-note",
          readOnly: false,
          confirmedCid: "bafy-d2-from-rpc",
          retainedBundleCid: "bafy-d2-from-rpc",
          dirty: false,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:01:00.000Z",
        });
      });
      await flushMicrotasks();
      expect(mock.putDeliverable).toHaveBeenCalledTimes(1);

      // 4. Fallback path: external agent triggers save -> onStatusChanged delivers retainedBundleCid bafy-d3-agent
      act(() => {
        latestBridgeOpts.onStatusChanged?.({
          sessionId: "child",
          mode: "open",
          status: "active",
          target: "bafy-d2-from-rpc",
          bundleCid: "bafy-d2-from-rpc",
          appCid: "bafy-app-note",
          readOnly: false,
          confirmedCid: "bafy-d3-agent",
          retainedBundleCid: "bafy-d3-agent",
          dirty: false,
          pendingDraft: null,
          webUrl: null,
          viewUri: null,
          preferredViewUri: null,
          views: [],
          updatedAt: "2026-12-15T07:02:00.000Z",
        });
      });
      await flushMicrotasks();
      expect(mock.putDeliverable).toHaveBeenCalledTimes(2);
      expect(mock.putDeliverable).toHaveBeenLastCalledWith(
        expect.objectContaining({
          layerId: "l1-brief",
          bundleCid: "bafy-d3-agent",
          updatedBy: "embedded_app",
        }),
      );

      const l2Card = container.querySelector(
        '[data-testid="spine-layer-l2-architecture"]',
      )!;
      expect(l2Card.textContent).toContain("下层已更新");
    });
  },
);

describe(
  "TC-09: Card Preview reuse in 3 places, consensus history timeline, unified fallback views, and Workbench workflows",
  { tags: ["mock"] },
  () => {
    it("renders spine thumbnail, orphan drawer preview & reattach, consensus history timeline, capability_not_granted allowlist hint, rule editing, feedback, bind CID, and focus mode", async () => {
      const model = createHeteroTowerReevalModel({
        noteSchemaCid: SCHEMA_NOTE,
        umlSchemaCid: SCHEMA_UML,
        weeklySchemaCid: SCHEMA_WEEKLY,
        l1BundleCid: "bafy-l1-v1",
        l1V2BundleCid: "bafy-l1-v2",
        l2BundleCid: "bafy-l2-uml",
        l3BundleCid: "bafy-l3-weekly",
      });
      model.deliverables["l-orphan"] = {
        ...createEmptyLayerMeta("l-orphan"),
        activeBundlePath: `deliverables/l-orphan/bundles/${SLOT_V1}`,
        bundleCid: "bafy-l2-uml",
        inlined: true,
        title: "已删除架构草案",
        consensusEvents: [
          ...model.deliverables["l2-architecture"]!.consensusEvents,
        ],
      };

      const mock = makeMockClient({
        model,
        embedAvailable: false,
        appCid: "bafybei-tower-allowlist-demo",
      });

      root = createRoot(container);
      act(() => {
        root!.render(<Workbench client={mock.client} />);
      });
      await flushMicrotasks();

      // 1. Spine shows Card Preview thumbnail + inline badge for L2
      const spineThumb = container.querySelector<HTMLImageElement>(
        '[data-testid="spine-thumb-l2-architecture"]',
      );
      expect(spineThumb?.src).toBe(PNG_DATA_URL);
      expect(
        container.querySelector('[data-testid="spine-layer-l2-architecture"]')
          ?.textContent,
      ).toContain("自闭环内联");

      // 2. Fallback panel shows capability_not_granted + exact IPAB_SESSION_EMBED_ALLOWLIST + Card Preview + ipab open
      const fallbackPanel = container.querySelector(
        '[data-testid="embed-fallback-panel"]',
      );
      expect(fallbackPanel?.getAttribute("data-fallback-code")).toBe(
        "capability_not_granted",
      );
      expect(
        container.querySelector('[data-testid="allowlist-instruction"]')
          ?.textContent,
      ).toContain("IPAB_SESSION_EMBED_ALLOWLIST=bafybei-tower-allowlist-demo");
      expect(
        container.querySelector<HTMLImageElement>(
          '[data-testid="fallback-preview-thumbnail"]',
        )?.src,
      ).toBe(PNG_DATA_URL);
      expect(
        container.querySelector('[data-testid="fallback-open-command"]')
          ?.textContent,
      ).toContain("ipab open bafy-l2-uml");

      // 3. Consensus History timeline & Signal detail expand cleanly
      const historyBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="toggle-consensus-history"]',
      )!;
      expect(historyBtn.textContent).toContain("2 条");
      act(() => {
        historyBtn.click();
      });
      const historyPanel = container.querySelector(
        '[data-testid="consensus-history-panel"]',
      )!;
      expect(historyPanel.textContent).toContain("2026-12-15T06:00:00.000Z");

      const sigBtn =
        container.querySelector<HTMLButtonElement>(".signal-pill-btn");
      act(() => {
        sigBtn?.click();
      });
      expect(container.querySelector(".signal-details")).not.toBeNull();

      // 4. Orphan drawer displays Card Preview + 2 historical consensus events + 1-click reattach
      const orphanToggle = container.querySelector<HTMLButtonElement>(
        '[data-testid="toggle-orphan-drawer"]',
      )!;
      act(() => {
        orphanToggle.click();
      });
      const orphanItem = container.querySelector(
        '[data-testid="orphan-item-l-orphan"]',
      )!;
      expect(orphanItem.textContent).toContain("过往共识 2 次");
      const reattachBtn =
        orphanItem.querySelector<HTMLButtonElement>("button")!;
      act(() => {
        reattachBtn.click();
      });
      await flushMicrotasks();
      expect(mock.updateBlueprint).toHaveBeenCalled();

      // 5. Switch back to L2, add feedback with generic anchor, resolve feedback, bind CID, confirm consensus
      const l2SpineBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="spine-layer-l2-architecture"] .spine-card-main',
      )!;
      act(() => {
        l2SpineBtn.click();
      });
      await flushMicrotasks();

      const findBtn = (label: string) =>
        [...container.querySelectorAll<HTMLButtonElement>("button")].find(
          (b) => b.textContent.trim() === label,
        );

      act(() => {
        findBtn("留意见")?.click();
      });
      const fbInputs = container.querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >(".feedback-compose input, .feedback-compose textarea");
      act(() => {
        setInputValue(fbInputs[0]!, "sequence-diagram");
        setInputValue(fbInputs[1]!, "请补充降级时序箭头");
      });
      act(() => {
        findBtn("提交修订意见")?.click();
      });
      await flushMicrotasks();
      expect(mock.addFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          anchor: "sequence-diagram",
          message: "请补充降级时序箭头",
        }),
      );

      act(() => {
        findBtn("已解决")?.click();
      });
      await flushMicrotasks();
      expect(mock.resolveFeedback).toHaveBeenCalled();

      act(() => {
        findBtn("绑定 CID")?.click();
      });
      const bindInputs = container.querySelectorAll<HTMLInputElement>(
        '[data-testid="bind-cid-drawer"] input',
      );
      act(() => {
        setInputValue(bindInputs[0]!, "bafy-l2-uml-v2");
        setInputValue(bindInputs[1]!, "UML v2");
      });
      act(() => {
        findBtn("绑定到此层")?.click();
      });
      await flushMicrotasks();
      expect(mock.putDeliverable).toHaveBeenCalledWith(
        expect.objectContaining({
          layerId: "l2-architecture",
          bundleCid: "bafy-l2-uml-v2",
          updatedBy: "director",
        }),
      );

      const confirmBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="confirm-consensus-btn"]',
      )!;
      act(() => {
        confirmBtn.click();
      });
      await flushMicrotasks();
      expect(mock.confirmConsensus).toHaveBeenCalledWith(
        expect.objectContaining({ layerId: "l2-architecture" }),
      );

      // 6. Insert new layer in spine & move layer
      act(() => {
        findBtn("+ 增层")?.click();
      });
      const insertFields = container.querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >(
        '[data-testid="insert-layer-form"] input, [data-testid="insert-layer-form"] textarea',
      );
      act(() => {
        setInputValue(insertFields[0]!, "Acceptance Plan");
        setInputValue(insertFields[3]!, "Write acceptance checklist");
      });
      act(() => {
        findBtn("确认添加")?.click();
      });
      await flushMicrotasks();
      expect(mock.updateBlueprint).toHaveBeenCalledTimes(2);

      // 7. Enter & exit Focus Mode
      const enterFocus = container.querySelector<HTMLButtonElement>(
        '[data-testid="enter-focus-mode"]',
      )!;
      act(() => {
        enterFocus.click();
      });
      expect(
        container.querySelector('[data-testid="focus-mode-shell"]'),
      ).not.toBeNull();
      const exitFocus = container.querySelector<HTMLButtonElement>(
        '[data-testid="exit-focus-mode"]',
      )!;
      act(() => {
        exitFocus.click();
      });

      // 8. Switch to Rule Pane, edit schema/typeLabel/embed/prompt & submit
      const tabs = [
        ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ];
      const ruleTab = tabs.find((t) => t.textContent.includes("规则面"))!;
      act(() => {
        ruleTab.click();
      });
      const ruleForm =
        container.querySelector<HTMLFormElement>("form.rule-pane")!;
      const ruleInputs = ruleForm.querySelectorAll<HTMLInputElement>("input");
      act(() => {
        setInputValue(ruleInputs[0]!, "Updated Layer Name");
        setInputValue(ruleInputs[3]!, "Updated Type Label");
      });
      act(() => {
        ruleForm.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
      await flushMicrotasks();
      expect(mock.updateBlueprint).toHaveBeenCalledTimes(3);

      // 9. Save & Close
      act(() => {
        findBtn("保存")?.click();
      });
      await flushMicrotasks();
      expect(mock.save).toHaveBeenCalled();

      act(() => {
        findBtn("关闭会话")?.click();
      });
      await flushMicrotasks();
      expect(mock.closeSession).toHaveBeenCalled();

      // 10. All EmbedDegradedReason & EmbedErrorCode Chinese messages
      const reasons: EmbedDegradedReason[] = [
        {
          kind: "blocked-by-host-csp",
          violatedDirective: "frame-src",
          blockedUri: "http://127.0.0.1:4123/ui/r/x",
        },
        { kind: "mount-timeout", elapsedMs: 3000 },
        { kind: "init-timeout", elapsedMs: 8000 },
        { kind: "web-app-only", webUrl: "http://127.0.0.1:4123/s/w1" },
        { kind: "no-ui" },
        {
          kind: "child-crashed",
          status: "crashed",
          reason: {
            code: "app_exit_nonzero",
            source: "app_exit",
            observedAt: "2026-12-15T07:00:00.000Z",
          },
        },
      ];
      for (const r of reasons) {
        const info = describeDegradedReason(r);
        expect(info.title.length).toBeGreaterThan(4);
        expect(info.detail.length).toBeGreaterThan(4);
      }

      const codes: EmbedErrorCode[] = [
        "EMBED_NO_APP_BOUND",
        "EMBED_FORBIDDEN",
        "EMBED_CYCLE_DETECTED",
        "EMBED_SELF_APP_FORBIDDEN",
        "EMBED_QUOTA_EXCEEDED",
        "EMBED_READ_ONLY",
        "EMBED_NO_UI",
        "EMBED_REVOKED",
        "EMBED_SAVE_FAILED",
      ];
      for (const c of codes) {
        const info = describeEmbedError(c, "fallback detail");
        expect(info.title.length).toBeGreaterThan(4);
        expect(info.detail.length).toBeGreaterThan(4);
      }

      // 11. buildFocusModelContext, createRuntimeTowerClient, mountTowerWorkbench, startTowerWorkbench
      const snap = mock.client.initial;
      const ctxPayload = buildFocusModelContext(snap, {
        layerId: "l2-architecture",
        pane: "deliverable",
        focusMode: true,
      });
      expect(ctxPayload.structuredContent).toMatchObject({
        layerId: "l2-architecture",
        expectedSchemaCid: SCHEMA_UML,
        focusMode: true,
      });

      const scheduleModelContext = vi.fn(() => Promise.resolve());
      const createEmbeddedSessionHostBridge = vi.fn(
        makeMockBridgeFactory().factory,
      );
      const mockRuntime: EditorViewRuntime<TowerModel> = {
        current: {
          model,
          meta: DEFAULT_META,
        } satisfies OpenSessionViewState<TowerModel>,
        hostContext: {},
        subscribe: () => () => undefined,
        subscribeHostContext: () => () => undefined,
        scheduleModelContext,
        createEmbeddedSessionHostBridge,
        query: vi.fn(() =>
          Promise.resolve({
            content: [],
            structuredContent: {
              hash: snap.hash,
              project: snap.project,
              blueprint: snap.blueprint,
              deliverables: snap.deliverables,
              inspections: snap.inspections,
              reduced: snap.reduced,
              embedAvailable: false,
              appCid: "bafy-app",
              preview: null,
            },
          }),
        ),
        apply: vi.fn(() =>
          Promise.resolve({
            content: [],
            structuredContent: {
              hash: snap.hash,
              project: snap.project,
              blueprint: snap.blueprint,
              deliverables: snap.deliverables,
              inspections: snap.inspections,
              reduced: snap.reduced,
              embedAvailable: false,
              appCid: "bafy-app",
            },
          }),
        ),
        save: vi.fn(() =>
          Promise.resolve({
            status: "unchanged" as const,
            bundleCid: "bafy-tower-v2-init",
            revision: 1,
            uri: null,
          }),
        ),
        close: vi.fn(() => Promise.resolve()),
      };
      const runtimeClient = createRuntimeTowerClient(mockRuntime);
      await runtimeClient.refreshSnapshot();
      await runtimeClient.readLayerPreview("bafy-l2-uml");
      await runtimeClient.refreshDeliverables();
      runtimeClient.publishFocusContext(snap, {
        layerId: "l2-architecture",
        pane: "rule",
        focusMode: false,
      });
      expect(scheduleModelContext).toHaveBeenCalled();

      const mountHost = document.createElement("div");
      let unmount!: () => void;
      act(() => {
        unmount = mountTowerWorkbench(mountHost, mockRuntime);
      });
      act(() => {
        unmount();
      });

      await expect(startTowerWorkbench(document)).rejects.toThrow(
        /Missing #tower-root/,
      );
    });
  },
);
