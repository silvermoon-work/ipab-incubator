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
  let slideNote = "";
  let activeSlideId: string | undefined;
  let activeSlideTitle: string | undefined;
  if (
    deliverable &&
    deliverable.deliverableType === "slides" &&
    focus.slideIndex !== undefined
  ) {
    const check = validateDeliverableContent(deliverable, "slides");
    const parsedSlides = check.parsedSlides;
    if (parsedSlides) {
      const slide = parsedSlides.slides[focus.slideIndex];
      if (slide) {
        activeSlideId = slide.id;
        activeSlideTitle = slide.title;
        slideNote = `, viewing Slide ${focus.slideIndex + 1}/${parsedSlides.slides.length} ("${slide.title}")`;
      }
    }
  }
  const summary = layer
    ? `Director is inspecting L${layer.index + 1} "${layer.layer.name}" (${layer.layerId}, status=${layer.status}, pane=${focus.pane}, focusMode=${String(focus.focusMode)}${slideNote}).`
    : `Director is inspecting Tower "${model.project.title}" (nextAction=${reduced.nextAction.summary}).`;
  return {
    content: [{ type: "text", text: summary }],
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
