import type {
  EmbedDetachRequest,
  EmbedDetachResult,
  EmbedEventsRequest,
  EmbedEventsResponse,
  EmbedRpcRequest,
  EmbedRpcResponse,
  EmbedSessionOpenRequest,
} from "@ipab/mcp-apps-sdk/view";
import type {
  CallToolResult,
  EditorViewRuntime,
  EmbeddedSessionHostBridge,
  McpAppModelContextParams,
  OpenEmbeddedSessionHostBridgeOptions,
  OpenSaveResult,
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import type { EmbedOpenResult } from "../server/embed-bridge.js";
import {
  hashTowerModel,
  resolveBlueprintAppCid,
  type BlueprintInspection,
  type BlueprintLayer,
  type BlueprintSlotMeta,
  type ConsensusLevel,
  type DeliverableInspection,
  type DeliverablePreviewCard,
  type FocusState,
  type LayerDeliverableMeta,
  type TowerBlueprint,
  type TowerModel,
  type TowerProjectEntry,
} from "../shared/model.js";
import { reduceTowerState, type ReducedTowerState } from "../shared/reducer.js";

export interface TowerSnapshot {
  readonly hash: string;
  readonly project: TowerProjectEntry;
  readonly blueprintMeta: BlueprintSlotMeta;
  readonly blueprint: TowerBlueprint;
  readonly blueprintInspection: BlueprintInspection;
  readonly deliverables: Readonly<Record<string, LayerDeliverableMeta>>;
  readonly inspections: Readonly<Record<string, DeliverableInspection>>;
  readonly reduced: ReducedTowerState;
  readonly embedAvailable: boolean;
  readonly appCid: string | null;
  readonly focus: FocusState;
  readonly meta: OpenSessionMeta;
}

export interface TowerEmbedTransportClient {
  embedOpen(request: EmbedSessionOpenRequest): Promise<EmbedOpenResult>;
  embedRpc(request: EmbedRpcRequest): Promise<EmbedRpcResponse>;
  embedEvents(request: EmbedEventsRequest): Promise<EmbedEventsResponse>;
  embedDetach(request: EmbedDetachRequest): Promise<EmbedDetachResult>;
}

export interface TowerClient extends TowerEmbedTransportClient {
  readonly initial: TowerSnapshot;
  createEmbeddedSessionHostBridge(
    options: OpenEmbeddedSessionHostBridgeOptions,
  ): EmbeddedSessionHostBridge;
  subscribe(listener: (snapshot: TowerSnapshot) => void): () => void;
  refreshSnapshot(): Promise<TowerSnapshot>;
  readLayerPreview(bundleCid: string): Promise<DeliverablePreviewCard | null>;
  putDeliverable(input: {
    expectedModelHash: string;
    layerId: string;
    bundleCid: string;
    targetUri?: string;
    swarm?: string;
    title?: string;
    updatedBy: "director" | "supervisor" | "worker" | "embedded_app";
  }): Promise<TowerSnapshot>;
  putBlueprint(input: {
    expectedModelHash: string;
    bundleCid: string;
    updatedBy?: "director" | "supervisor" | "embedded_app";
    changeSummary?: string;
  }): Promise<TowerSnapshot>;
  refreshDeliverables(input?: {
    layerId?: string;
    includeBlueprint?: boolean;
  }): Promise<TowerSnapshot>;
  confirmConsensus(input: {
    expectedModelHash: string;
    layerId: string;
    level?: ConsensusLevel;
    note?: string;
    resolveOpenFeedback?: boolean;
  }): Promise<TowerSnapshot>;
  updateBlueprint(input: {
    expectedModelHash: string;
    title?: string;
    description?: string;
    layers: BlueprintLayer[];
    actor?: "director" | "supervisor_authorized";
    changeSummary: string;
  }): Promise<TowerSnapshot>;
  addFeedback(input: {
    expectedModelHash: string;
    layerId: string;
    message: string;
    anchor?: string;
  }): Promise<TowerSnapshot>;
  resolveFeedback(input: {
    expectedModelHash: string;
    layerId?: string;
    feedbackId: string;
  }): Promise<TowerSnapshot>;
  setFocus(input: { focus: FocusState }): Promise<void>;
  publishFocusContext(snapshot: TowerSnapshot, focus: FocusState): void;
  save(): Promise<OpenSaveResult>;
  closeSession(): Promise<void>;
}

interface ServerSnapshotPayload {
  readonly hash: string;
  readonly project: TowerProjectEntry;
  readonly blueprintMeta: BlueprintSlotMeta;
  readonly blueprint: TowerBlueprint;
  readonly blueprintInspection: BlueprintInspection;
  readonly deliverables: Readonly<Record<string, LayerDeliverableMeta>>;
  readonly inspections: Readonly<Record<string, DeliverableInspection>>;
  readonly reduced: ReducedTowerState;
  readonly embedAvailable: boolean;
  readonly appCid: string | null;
  readonly focus: FocusState;
}

function defaultBlueprintInspection(
  model: Readonly<TowerModel>,
): BlueprintInspection {
  const resolved = resolveBlueprintAppCid(model.blueprintMeta);
  return {
    bundleCid: model.blueprintMeta.bundleCid,
    reachable: model.blueprintMeta.inlined,
    title: model.blueprint.title,
    ...(model.blueprint.description
      ? { description: model.blueprint.description }
      : {}),
    files: [],
    resolvedAppCid: resolved.appCid,
    appSource: resolved.source,
  };
}

export function snapshotFromViewState(
  state: OpenSessionViewState<TowerModel>,
  extras?: {
    readonly blueprintInspection?: BlueprintInspection;
    readonly inspections?: Readonly<Record<string, DeliverableInspection>>;
    readonly embedAvailable?: boolean;
    readonly appCid?: string | null;
    readonly focus?: FocusState;
  },
): TowerSnapshot {
  const inspections = extras?.inspections ?? {};
  const reduced = reduceTowerState(state.model, inspections);
  const defaultFocus: FocusState = {
    target: "layer",
    layerId: reduced.nextAction.layerId ?? state.model.blueprint.layers[0]!.id,
  };
  return {
    hash: hashTowerModel(state.model),
    project: state.model.project,
    blueprintMeta: state.model.blueprintMeta,
    blueprint: state.model.blueprint,
    blueprintInspection:
      extras?.blueprintInspection ?? defaultBlueprintInspection(state.model),
    deliverables: state.model.deliverables,
    inspections,
    reduced,
    embedAvailable: extras?.embedAvailable ?? false,
    appCid: extras?.appCid ?? null,
    focus: extras?.focus ?? defaultFocus,
    meta: state.meta,
  };
}

function assertToolOk(result: CallToolResult, fallback: string): void {
  if (!result.isError) return;
  const text = result.content
    .flatMap((block) =>
      block.type === "text" && block.text.trim() ? [block.text.trim()] : [],
    )
    .join(" ");
  throw new Error(text || fallback);
}

function extractServerSnapshot(
  result: CallToolResult,
  meta: OpenSessionMeta,
): TowerSnapshot | null {
  const sc = result.structuredContent as
    Partial<ServerSnapshotPayload> | undefined;
  if (
    !sc ||
    typeof sc.hash !== "string" ||
    !sc.project ||
    !sc.blueprintMeta ||
    !sc.blueprint ||
    !sc.blueprintInspection ||
    !sc.deliverables ||
    !sc.reduced ||
    !sc.focus
  ) {
    return null;
  }
  return {
    hash: sc.hash,
    project: sc.project,
    blueprintMeta: sc.blueprintMeta,
    blueprint: sc.blueprint,
    blueprintInspection: sc.blueprintInspection,
    deliverables: sc.deliverables,
    inspections: sc.inspections ?? {},
    reduced: sc.reduced,
    embedAvailable: Boolean(sc.embedAvailable),
    appCid: sc.appCid ?? null,
    focus: sc.focus,
    meta,
  };
}

export function buildFocusModelContext(
  snapshot: TowerSnapshot,
  focus: FocusState,
): McpAppModelContextParams {
  if (focus.target === "blueprint") {
    const layerCount = snapshot.blueprint.layers.length;
    const summary = `Blueprint · 塔结构（${String(layerCount)} 层）`;
    const details = [
      summary,
      `项目：${snapshot.project.title}`,
      `Blueprint 标题：${snapshot.blueprint.title}`,
      `当前 Blueprint Bundle CID：${snapshot.blueprintMeta.bundleCid}`,
      ...(snapshot.project.lastBlueprintChange
        ? [
            `最近蓝图变更：${snapshot.project.lastBlueprintChange.summary}（${snapshot.project.lastBlueprintChange.actor}）`,
          ]
        : []),
      `下一步建议（非当前选择）：${snapshot.reduced.nextAction.summary}`,
      "修改蓝图或确认共识仍需 Director 明确授权。",
    ].join("\n");

    return {
      content: [{ type: "text", text: details }],
      structuredContent: {
        target: "blueprint",
        projectTitle: snapshot.project.title,
        blueprintTitle: snapshot.blueprint.title,
        layerCount,
        blueprintBundleCid: snapshot.blueprintMeta.bundleCid,
        activeBundlePath: snapshot.blueprintMeta.activeBundlePath ?? null,
        inlined: snapshot.blueprintMeta.inlined,
        lastBlueprintChange: snapshot.project.lastBlueprintChange ?? null,
        menuOpen: focus.menuOpen ?? false,
        menuTab: focus.menuTab ?? "nav",
        nextAction: snapshot.reduced.nextAction,
      },
    };
  }

  const layer = snapshot.reduced.layers.find(
    (item) => item.layerId === focus.layerId,
  );
  const inspection = focus.layerId
    ? snapshot.inspections[focus.layerId]
    : undefined;
  const summary = layer
    ? `L${String(layer.index + 1)} ${layer.layer.name}｜${layer.statusLabel}`
    : "共识之塔｜未选中有效层";
  const details = [
    summary,
    `项目：${snapshot.project.title}`,
    ...(layer
      ? [
          `当前层 ID：${layer.layerId}`,
          `期望 Schema CID：${layer.layer.expectedSchemaCid ?? "开放探索层（不限）"}`,
          ...(inspection?.actualSchemaCid
            ? [`实际 Schema CID：${inspection.actualSchemaCid}`]
            : []),
          ...(layer.currentDeliverableCid
            ? [`当前 Deliverable Bundle CID：${layer.currentDeliverableCid}`]
            : []),
        ]
      : []),
    `下一步建议（非当前选择）：${snapshot.reduced.nextAction.summary}`,
    "修改蓝图或确认共识仍需 Director 明确授权。",
  ].join("\n");

  return {
    content: [{ type: "text", text: details }],
    structuredContent: {
      target: "layer",
      projectTitle: snapshot.project.title,
      layerId: focus.layerId,
      layerIndex: layer?.index ?? null,
      layerName: layer?.layer.name ?? null,
      layerStatus: layer?.status ?? null,
      expectedSchemaCid: layer?.layer.expectedSchemaCid ?? null,
      actualSchemaCid: inspection?.actualSchemaCid ?? null,
      bundleCid: layer?.currentDeliverableCid ?? null,
      menuOpen: focus.menuOpen ?? false,
      menuTab: focus.menuTab ?? "nav",
      nextAction: snapshot.reduced.nextAction,
    },
  };
}

export function createRuntimeTowerClient(
  runtime: EditorViewRuntime<TowerModel>,
): TowerClient {
  let cachedExtras: {
    blueprintInspection?: BlueprintInspection;
    inspections: Readonly<Record<string, DeliverableInspection>>;
    embedAvailable: boolean;
    appCid: string | null;
    focus?: FocusState;
  } = {
    inspections: {},
    embedAvailable: false,
    appCid: null,
  };

  const rememberExtras = (snap: TowerSnapshot): TowerSnapshot => {
    cachedExtras = {
      blueprintInspection: snap.blueprintInspection,
      inspections: snap.inspections,
      embedAvailable: snap.embedAvailable,
      appCid: snap.appCid,
      focus: snap.focus,
    };
    return snap;
  };

  const queryTower = async (): Promise<TowerSnapshot> => {
    const result = await runtime.query("read_tower", {});
    assertToolOk(result, "Query read_tower failed.");
    const parsed = extractServerSnapshot(result, runtime.current.meta);
    if (parsed) {
      return rememberExtras(parsed);
    }
    return snapshotFromViewState(runtime.current, cachedExtras);
  };

  const applyOp = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<TowerSnapshot> => {
    const result = await runtime.apply(name, args);
    assertToolOk(result, `Operator ${name} failed.`);
    const parsed = extractServerSnapshot(result, runtime.current.meta);
    if (parsed) {
      return rememberExtras(parsed);
    }
    return snapshotFromViewState(runtime.current, cachedExtras);
  };

  const queryRaw = async <T>(
    name: string,
    args: Record<string, unknown>,
  ): Promise<T> => {
    const result = await runtime.query(name, args);
    assertToolOk(result, `Query ${name} failed.`);
    return result.structuredContent as T;
  };

  return {
    get initial() {
      return snapshotFromViewState(runtime.current, cachedExtras);
    },
    createEmbeddedSessionHostBridge: (options) =>
      runtime.createEmbeddedSessionHostBridge(options),
    subscribe(listener) {
      return runtime.subscribe((next) => {
        listener(snapshotFromViewState(next, cachedExtras));
        if (next.meta.status === "open") {
          void queryTower()
            .then((fresh) => {
              listener(fresh);
            })
            .catch(() => {
              // Ignore transient refresh failure; local view state is already shown.
            });
        }
      });
    },
    refreshSnapshot: queryTower,
    async readLayerPreview(bundleCid) {
      const payload = await queryRaw<{
        preview?: DeliverablePreviewCard | null;
      }>("read_layer_preview", { bundleCid });
      return payload.preview ?? null;
    },
    embedOpen: (request) =>
      queryRaw<EmbedOpenResult>("embed_open", { ...request }),
    embedRpc: (request) =>
      queryRaw<EmbedRpcResponse>("embed_rpc", { ...request }),
    embedEvents: (request) =>
      queryRaw<EmbedEventsResponse>("embed_events", { ...request }),
    embedDetach: (request) =>
      queryRaw<EmbedDetachResult>("embed_detach", { ...request }),
    putDeliverable: (input) => applyOp("put_deliverable", input),
    putBlueprint: (input) => applyOp("put_blueprint", input),
    refreshDeliverables: (input) =>
      applyOp("refresh_deliverables", input ?? {}),
    confirmConsensus: (input) => applyOp("confirm_consensus", input),
    updateBlueprint: (input) => applyOp("update_blueprint", input),
    addFeedback: (input) => applyOp("add_feedback", input),
    resolveFeedback: (input) => applyOp("resolve_feedback", input),
    setFocus: async (input) => {
      cachedExtras = { ...cachedExtras, focus: input.focus };
      await queryRaw("set_focus", input);
    },
    publishFocusContext(snapshot, focus) {
      void runtime.scheduleModelContext(
        buildFocusModelContext(snapshot, focus),
        { debounceMs: 120 },
      );
    },
    save: () => runtime.save(),
    closeSession: async () => {
      await runtime.close();
    },
  };
}
