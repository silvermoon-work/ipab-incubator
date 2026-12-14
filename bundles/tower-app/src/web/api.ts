import type {
  CallToolResult,
  EditorViewRuntime,
  McpAppModelContextParams,
  OpenSaveResult,
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import {
  hashTowerModel,
  validateDeliverableContent,
  type BlueprintLayer,
  type ConsensusLevel,
  type DeliverableType,
  type FocusState,
  type LayerDeliverable,
  type TowerBlueprint,
  type TowerModel,
  type TowerProjectEntry,
} from "../shared/model.js";
import { reduceTowerState, type ReducedTowerState } from "../shared/reducer.js";

export interface TowerSnapshot {
  readonly hash: string;
  readonly project: TowerProjectEntry;
  readonly blueprint: TowerBlueprint;
  readonly deliverables: Readonly<Record<string, LayerDeliverable>>;
  readonly reduced: ReducedTowerState;
  readonly meta: OpenSessionMeta;
}

export interface TowerClient {
  readonly initial: TowerSnapshot;
  subscribe(listener: (snapshot: TowerSnapshot) => void): () => void;
  putDeliverable(input: {
    expectedModelHash: string;
    layerId: string;
    deliverableType: DeliverableType;
    title: string;
    content: string;
    updatedBy: "director" | "supervisor" | "worker";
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
    slideIndex?: number;
  }): Promise<TowerSnapshot>;
  resolveFeedback(input: {
    expectedModelHash: string;
    feedbackId: string;
  }): Promise<TowerSnapshot>;
  setFocus(input: { focus: FocusState }): Promise<TowerSnapshot>;
  publishFocusContext(model: TowerModel, focus: FocusState): void;
  save(): Promise<OpenSaveResult>;
  closeSession(): Promise<void>;
}

export function snapshotFromViewState(
  state: OpenSessionViewState<TowerModel>,
): TowerSnapshot {
  return {
    hash: hashTowerModel(state.model),
    project: state.model.project,
    blueprint: state.model.blueprint,
    deliverables: state.model.deliverables,
    reduced: reduceTowerState(state.model),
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

export function buildFocusModelContext(
  model: TowerModel,
  focus: FocusState,
): McpAppModelContextParams {
  const reduced = reduceTowerState(model);
  const layer = reduced.layers.find((item) => item.layerId === focus.layerId);
  const deliverable = focus.layerId
    ? model.deliverables[focus.layerId]
    : undefined;
  let slidePosition = "";
  let activeSlideId: string | undefined;
  let activeSlideTitle: string | undefined;
  if (
    layer &&
    focus.pane === "deliverable" &&
    deliverable &&
    deliverable.deliverableType === "slides" &&
    focus.slideIndex !== undefined
  ) {
    const check = validateDeliverableContent(deliverable, "slides");
    const parsedSlides = check.parsedSlides;
    if (check.valid && parsedSlides) {
      const slide = parsedSlides.slides[focus.slideIndex];
      if (slide) {
        activeSlideId = slide.id;
        activeSlideTitle = slide.title;
        slidePosition = `${focus.slideIndex + 1}/${parsedSlides.slides.length}`;
      }
    }
  }
  const paneLabel = focus.pane === "rule" ? "规则面" : "交付物面";
  const summary = layer
    ? `L${layer.index + 1}${slidePosition ? ` · ${slidePosition} 页` : ""} ${layer.layer.name}｜${layer.statusLabel} · ${paneLabel}${focus.focusMode ? " · 聚焦预览" : ""}`
    : "共识之塔｜未选中有效层";
  const conversationHint = !layer
    ? "解释当前塔的下一步建议"
    : focus.pane === "rule"
      ? "解释当前层规则；比较本层规则与已有交付物"
      : activeSlideId
        ? "解释当前页；按以下意见修改当前页备注：……"
        : "解释当前层状态；对照规则审阅当前交付物";
  const details = [
    summary,
    `项目：${model.project.title}`,
    ...(layer ? [`当前层 ID：${layer.layerId}`] : []),
    ...(activeSlideId
      ? [`当前页：${activeSlideTitle}（${activeSlideId}）`]
      : []),
    `下一步建议（非当前选择）：${reduced.nextAction.summary}`,
    `对话示例：${conversationHint}`,
    "修改蓝图或确认共识仍需 Director 明确授权。",
  ].join("\n");
  return {
    content: [{ type: "text", text: details }],
    structuredContent: {
      projectTitle: model.project.title,
      layerId: focus.layerId ?? null,
      layerIndex: layer?.index ?? null,
      layerName: layer?.layer.name ?? null,
      layerStatus: layer?.status ?? null,
      pane: focus.pane,
      focusMode: focus.focusMode,
      slideIndex: focus.slideIndex ?? null,
      activeSlideId: activeSlideId ?? null,
      activeSlideTitle: activeSlideTitle ?? null,
      nextAction: reduced.nextAction,
    },
  };
}

export function createRuntimeTowerClient(
  runtime: EditorViewRuntime<TowerModel>,
): TowerClient {
  const applyOp = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<TowerSnapshot> => {
    const result = await runtime.apply(name, args);
    assertToolOk(result, `Operator ${name} failed.`);
    return snapshotFromViewState(runtime.current);
  };

  return {
    get initial() {
      return snapshotFromViewState(runtime.current);
    },
    subscribe(listener) {
      return runtime.subscribe((next) => {
        listener(snapshotFromViewState(next));
      });
    },
    putDeliverable: (input) => applyOp("put_deliverable", input),
    confirmConsensus: (input) => applyOp("confirm_consensus", input),
    updateBlueprint: (input) => applyOp("update_blueprint", input),
    addFeedback: (input) => applyOp("add_feedback", input),
    resolveFeedback: (input) => applyOp("resolve_feedback", input),
    setFocus: (input) => applyOp("set_focus", input),
    publishFocusContext(model, focus) {
      void runtime.scheduleModelContext(buildFocusModelContext(model, focus), {
        debounceMs: 120,
      });
    },
    save: () => runtime.save(),
    closeSession: async () => {
      await runtime.close();
    },
  };
}
