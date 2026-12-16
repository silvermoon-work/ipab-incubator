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
  type BlueprintLayer,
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
  readonly blueprint: TowerBlueprint;
  readonly deliverables: Readonly<Record<string, LayerDeliverableMeta>>;
  readonly inspections: Readonly<Record<string, DeliverableInspection>>;
  readonly reduced: ReducedTowerState;
  readonly embedAvailable: boolean;
  readonly appCid: string | null;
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
  refreshDeliverables(input?: { layerId?: string }): Promise<TowerSnapshot>;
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
  readonly blueprint: TowerBlueprint;
  readonly deliverables: Readonly<Record<string, LayerDeliverableMeta>>;
  readonly inspections: Readonly<Record<string, DeliverableInspection>>;
  readonly reduced: ReducedTowerState;
  readonly embedAvailable: boolean;
  readonly appCid: string | null;
}

export function snapshotFromViewState(
  state: OpenSessionViewState<TowerModel>,
  extras?: {
    readonly inspections?: Readonly<Record<string, DeliverableInspection>>;
    readonly embedAvailable?: boolean;
    readonly appCid?: string | null;
  },
): TowerSnapshot {
  const inspections = extras?.inspections ?? {};
  return {
    hash: hashTowerModel(state.model),
    project: state.model.project,
    blueprint: state.model.blueprint,
    deliverables: state.model.deliverables,
    inspections,
    reduced: reduceTowerState(state.model, inspections),
    embedAvailable: extras?.embedAvailable ?? false,
    appCid: extras?.appCid ?? null,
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
    !sc.blueprint ||
    !sc.deliverables ||
    !sc.reduced
  ) {
    return null;
  }
  return {
    hash: sc.hash,
    project: sc.project,
    blueprint: sc.blueprint,
    deliverables: sc.deliverables,
    inspections: sc.inspections ?? {},
    reduced: sc.reduced,
    embedAvailable: Boolean(sc.embedAvailable),
    appCid: sc.appCid ?? null,
    meta,
  };
}

export function buildFocusModelContext(
  snapshot: TowerSnapshot,
  focus: FocusState,
): McpAppModelContextParams {
  const layer = snapshot.reduced.layers.find(
    (item) => item.layerId === focus.layerId,
  );
  const inspection = focus.layerId
    ? snapshot.inspections[focus.layerId]
    : undefined;
  const paneLabel = focus.pane === "rule" ? "规则面" : "交付物面";
  const summary = layer
    ? `L${String(layer.index + 1)} ${layer.layer.name}｜${layer.statusLabel} · ${paneLabel}${focus.focusMode ? " · 聚焦预览" : ""}`
    : "共识之塔｜未选中有效层";
  const conversationHint = !layer
    ? "解释当前塔的下一步建议"
    : focus.pane === "rule"
      ? "解释当前层精确 Schema 契约与规则；对比已有交付物"
      : "解释当前层交付物状态；对照蓝图规则审阅或提出修改建议";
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
            ? [`当前 Bundle CID：${layer.currentDeliverableCid}`]
            : []),
        ]
      : []),
    `下一步建议（非当前选择）：${snapshot.reduced.nextAction.summary}`,
    `对话示例：${conversationHint}`,
    "修改蓝图或确认共识仍需 Director 明确授权。",
  ].join("\n");

  return {
    content: [{ type: "text", text: details }],
    structuredContent: {
      projectTitle: snapshot.project.title,
      layerId: focus.layerId ?? null,
      layerIndex: layer?.index ?? null,
      layerName: layer?.layer.name ?? null,
      layerStatus: layer?.status ?? null,
      expectedSchemaCid: layer?.layer.expectedSchemaCid ?? null,
      actualSchemaCid: inspection?.actualSchemaCid ?? null,
      bundleCid: layer?.currentDeliverableCid ?? null,
      pane: focus.pane,
      focusMode: focus.focusMode,
      nextAction: snapshot.reduced.nextAction,
    },
  };
}

export function createRuntimeTowerClient(
  runtime: EditorViewRuntime<TowerModel>,
): TowerClient {
  let cachedExtras: {
    inspections: Readonly<Record<string, DeliverableInspection>>;
    embedAvailable: boolean;
    appCid: string | null;
  } = {
    inspections: {},
    embedAvailable: false,
    appCid: null,
  };

  const rememberExtras = (snap: TowerSnapshot): TowerSnapshot => {
    cachedExtras = {
      inspections: snap.inspections,
      embedAvailable: snap.embedAvailable,
      appCid: snap.appCid,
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
    refreshDeliverables: (input) =>
      applyOp("refresh_deliverables", input ?? {}),
    confirmConsensus: (input) => applyOp("confirm_consensus", input),
    updateBlueprint: (input) => applyOp("update_blueprint", input),
    addFeedback: (input) => applyOp("add_feedback", input),
    resolveFeedback: (input) => applyOp("resolve_feedback", input),
    setFocus: async (input) => {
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
