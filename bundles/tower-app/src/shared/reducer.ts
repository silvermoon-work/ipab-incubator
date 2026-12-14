import {
  CONSENSUS_LEVEL_LABEL,
  CONSENSUS_RANK,
  hashDeliverableContent,
  hashLayerPrompt,
  validateDeliverableContent,
  type BlueprintLayer,
  type ConsensusLevel,
  type ConsensusRecord,
  type DeliverableType,
  type EvaluationRecord,
  type FeedbackItem,
  type LayerDeliverable,
  type TowerModel,
} from "./model.js";

export type LayerReducedStatus =
  | "missing"
  | "invalid"
  | "needs_reevaluation"
  | "awaiting_consensus"
  | "consensus";

export type SignalCode =
  | "missing_content"
  | "type_mismatch"
  | "prompt_changed"
  | "base_changed"
  | "content_changed"
  | "revision_requested"
  | "level_insufficient";

export interface ReducedSignal {
  readonly code: SignalCode;
  readonly label: string;
  readonly detail: string;
}

export interface BaseLinkStatus {
  readonly layerId: string;
  readonly layerName: string;
  readonly status: "aligned" | "changed" | "missing_lower" | "removed_lower";
  readonly recordedHash?: string;
  readonly currentHash?: string;
}

export interface ReducedLayerState {
  readonly layerId: string;
  readonly index: number;
  readonly layer: BlueprintLayer;
  readonly status: LayerReducedStatus;
  readonly statusLabel: string;
  readonly signals: readonly ReducedSignal[];
  readonly currentPromptHash: string;
  readonly currentDeliverableHash?: string;
  readonly achievedLevel?: ConsensusLevel;
  readonly consensusRecord?: ConsensusRecord;
  readonly promptDiff?: {
    readonly previous: string;
    readonly current: string;
  };
  readonly baseLinks: readonly BaseLinkStatus[];
  readonly evaluation?: EvaluationRecord;
  readonly openFeedback: readonly FeedbackItem[];
  readonly canConfirmConsensus: boolean;
  readonly confirmActionLabel: string;
}

export interface OrphanedDeliverable {
  readonly layerId: string;
  readonly deliverableType: DeliverableType;
  readonly title: string;
  readonly updatedAt: string;
  readonly contentHash: string;
  readonly deliverable: LayerDeliverable;
}

export interface ReducedTowerState {
  readonly layers: readonly ReducedLayerState[];
  readonly orphanedDeliverables: readonly OrphanedDeliverable[];
  readonly consensusCount: number;
  readonly totalCount: number;
  readonly reevaluationCount: number;
  readonly nextAction: {
    readonly layerId?: string;
    readonly summary: string;
    readonly status: LayerReducedStatus | "complete";
  };
}

export function currentLowerBaseSnapshots(
  model: TowerModel,
  layerIndex: number,
): Record<string, string> {
  const snapshots: Record<string, string> = {};
  for (let i = 0; i < layerIndex; i++) {
    const lower = model.blueprint.layers[i]!;
    const deliverable = model.deliverables[lower.id];
    if (deliverable && deliverable.content.trim()) {
      snapshots[lower.id] = hashDeliverableContent(deliverable);
    }
  }
  return snapshots;
}

function evaluateBaseLinks(
  model: TowerModel,
  layerIndex: number,
  deliverable: LayerDeliverable | undefined,
  consensus: ConsensusRecord | undefined,
): {
  readonly links: BaseLinkStatus[];
  readonly driftedNames: string[];
  readonly removedIds: string[];
} {
  const links: BaseLinkStatus[] = [];
  const driftedNames: string[] = [];
  const removedIds: string[] = [];
  const referenceMap = consensus?.baseSnapshots ?? deliverable?.baseRefs ?? {};
  const activeLowerIds = new Set<string>();

  for (let i = 0; i < layerIndex; i++) {
    const lower = model.blueprint.layers[i]!;
    activeLowerIds.add(lower.id);
    const lowerDeliverable = model.deliverables[lower.id];
    const currentHash =
      lowerDeliverable && lowerDeliverable.content.trim()
        ? hashDeliverableContent(lowerDeliverable)
        : undefined;
    const recordedHash =
      referenceMap[lower.id] ?? deliverable?.baseRefs[lower.id];

    if (!currentHash) {
      links.push({
        layerId: lower.id,
        layerName: lower.name,
        status: "missing_lower",
        ...(recordedHash ? { recordedHash } : {}),
      });
      if (recordedHash || consensus) {
        driftedNames.push(`L${i + 1} ${lower.name}`);
      }
      continue;
    }

    if (!recordedHash || recordedHash !== currentHash) {
      links.push({
        layerId: lower.id,
        layerName: lower.name,
        status: "changed",
        ...(recordedHash ? { recordedHash } : {}),
        currentHash,
      });
      driftedNames.push(`L${i + 1} ${lower.name}`);
      continue;
    }

    links.push({
      layerId: lower.id,
      layerName: lower.name,
      status: "aligned",
      recordedHash,
      currentHash,
    });
  }

  for (const [recordedId, recordedHash] of Object.entries(referenceMap)) {
    if (!activeLowerIds.has(recordedId)) {
      removedIds.push(recordedId);
      links.push({
        layerId: recordedId,
        layerName: recordedId,
        status: "removed_lower",
        recordedHash,
      });
    }
  }

  return { links, driftedNames, removedIds };
}

function confirmLabelFor(layer: BlueprintLayer, needsReeval: boolean): string {
  if (layer.consensusLevel === "stakeholder") {
    return needsReeval
      ? "代理重确认 Stakeholder 共识"
      : "代理记录 Stakeholder 确认";
  }
  if (layer.consensusLevel === "supervisor") {
    return needsReeval ? "直接重确认本层" : "确认达成共识";
  }
  return needsReeval ? "直接重确认共识" : "确认达成共识";
}

export function reduceTowerState(model: TowerModel): ReducedTowerState {
  const activeLayerIds = new Set(
    model.blueprint.layers.map((layer) => layer.id),
  );
  const reducedLayers: ReducedLayerState[] = model.blueprint.layers.map(
    (layer, index) => {
      const deliverable = model.deliverables[layer.id];
      const consensus = model.project.state.consensus[layer.id];
      const currentPromptHash = hashLayerPrompt(layer);
      const currentDeliverableHash = deliverable
        ? hashDeliverableContent(deliverable)
        : undefined;
      const openFeedback = model.project.state.feedback.filter(
        (item) => item.layerId === layer.id && !item.resolved,
      );
      const rawEval = model.project.state.evaluations[layer.id];
      const evaluation =
        rawEval &&
        rawEval.deliverableHash === currentDeliverableHash &&
        rawEval.promptHash === currentPromptHash
          ? rawEval
          : undefined;

      const {
        links: baseLinks,
        driftedNames,
        removedIds,
      } = evaluateBaseLinks(model, index, deliverable, consensus);

      // 1. Precondition 1: content exists
      if (!deliverable || !deliverable.content.trim()) {
        return {
          layerId: layer.id,
          index,
          layer,
          status: "missing",
          statusLabel: "缺内容",
          signals: [
            {
              code: "missing_content",
              label: "缺内容",
              detail:
                "本层尚未产出交付物，可由 Supervisor 生成或手动填入初始输入。",
            },
          ],
          currentPromptHash,
          ...(consensus ? { consensusRecord: consensus } : {}),
          baseLinks,
          openFeedback,
          canConfirmConsensus: false,
          confirmActionLabel: confirmLabelFor(layer, false),
        };
      }

      const deliverableHash = hashDeliverableContent(deliverable);

      // 2. Precondition 2: deliverable type compliance
      const validation = validateDeliverableContent(
        deliverable,
        layer.deliverableType,
      );
      if (!validation.valid) {
        return {
          layerId: layer.id,
          index,
          layer,
          status: "invalid",
          statusLabel: "类型不合规",
          signals: [
            {
              code: "type_mismatch",
              label: "类型不合规",
              detail: validation.error ?? "交付物不符合当前蓝图类型定义。",
            },
          ],
          currentPromptHash,
          currentDeliverableHash: deliverableHash,
          ...(consensus ? { consensusRecord: consensus } : {}),
          baseLinks,
          openFeedback,
          canConfirmConsensus: false,
          confirmActionLabel: confirmLabelFor(layer, false),
        };
      }

      // 3. Precondition 3: premise validity & re-evaluation signals
      const signals: ReducedSignal[] = [];
      let promptDiff: { previous: string; current: string } | undefined;

      if (consensus && consensus.promptHash !== currentPromptHash) {
        signals.push({
          code: "prompt_changed",
          label: "Prompt 已变",
          detail: "本层 Prompt / 规则已调整，需评估旧产物是否仍满足新要求。",
        });
        promptDiff = {
          previous: consensus.promptSnapshot,
          current: layer.prompt,
        };
      }

      if (driftedNames.length > 0 || removedIds.length > 0) {
        const parts: string[] = [];
        if (driftedNames.length > 0) {
          parts.push(`依赖下层已更新或未对齐：${driftedNames.join("、")}`);
        }
        if (removedIds.length > 0) {
          parts.push(`曾依赖的下层已移除：${removedIds.join("、")}`);
        }
        signals.push({
          code: "base_changed",
          label: "下层已更新",
          detail: `${parts.join("；")}。`,
        });
      }

      if (openFeedback.length > 0) {
        signals.push({
          code: "revision_requested",
          label: `有修订意见 (${openFeedback.length})`,
          detail: openFeedback[openFeedback.length - 1]!.message,
        });
      }

      const contentChangedSinceConsensus =
        !consensus || consensus.deliverableHash !== deliverableHash;

      if (signals.length > 0) {
        return {
          layerId: layer.id,
          index,
          layer,
          status: "needs_reevaluation",
          statusLabel: "待重估",
          signals,
          currentPromptHash,
          currentDeliverableHash: deliverableHash,
          ...(consensus ? { consensusRecord: consensus } : {}),
          ...(promptDiff ? { promptDiff } : {}),
          baseLinks,
          ...(evaluation ? { evaluation } : {}),
          openFeedback,
          canConfirmConsensus: true,
          confirmActionLabel: confirmLabelFor(layer, true),
        };
      }

      // 4. Precondition 4: downward-closed consensus level check
      const effectiveLevel: ConsensusLevel | undefined =
        contentChangedSinceConsensus ? undefined : consensus.achievedLevel;
      const requiredRank = CONSENSUS_RANK[layer.consensusLevel];
      const currentRank = effectiveLevel ? CONSENSUS_RANK[effectiveLevel] : 0;

      if (currentRank < requiredRank) {
        const awaitingSignals: ReducedSignal[] = [];
        if (contentChangedSinceConsensus && consensus) {
          awaitingSignals.push({
            code: "content_changed",
            label: "产物已更新",
            detail: "本层交付物已更新，需要重新完成水位确认。",
          });
        }
        awaitingSignals.push({
          code: "level_insufficient",
          label: `待 ${CONSENSUS_LEVEL_LABEL[layer.consensusLevel]} 确认`,
          detail: effectiveLevel
            ? `当前已达 ${CONSENSUS_LEVEL_LABEL[effectiveLevel]} 级，需达到 ${CONSENSUS_LEVEL_LABEL[layer.consensusLevel]} 级共识。`
            : `内容与前提均有效，等待 ${CONSENSUS_LEVEL_LABEL[layer.consensusLevel]} 级确认。`,
        });

        return {
          layerId: layer.id,
          index,
          layer,
          status: "awaiting_consensus",
          statusLabel: `待 ${CONSENSUS_LEVEL_LABEL[layer.consensusLevel]} 确认`,
          signals: awaitingSignals,
          currentPromptHash,
          currentDeliverableHash: deliverableHash,
          ...(effectiveLevel ? { achievedLevel: effectiveLevel } : {}),
          ...(consensus ? { consensusRecord: consensus } : {}),
          baseLinks,
          ...(evaluation ? { evaluation } : {}),
          openFeedback,
          canConfirmConsensus: true,
          confirmActionLabel: confirmLabelFor(layer, false),
        };
      }

      return {
        layerId: layer.id,
        index,
        layer,
        status: "consensus",
        statusLabel: "已共识",
        signals: [],
        currentPromptHash,
        currentDeliverableHash: deliverableHash,
        ...(effectiveLevel ? { achievedLevel: effectiveLevel } : {}),
        ...(consensus ? { consensusRecord: consensus } : {}),
        baseLinks,
        openFeedback,
        canConfirmConsensus: false,
        confirmActionLabel: "已达成共识",
      };
    },
  );

  const orphanedDeliverables: OrphanedDeliverable[] = Object.entries(
    model.deliverables,
  )
    .filter(([layerId]) => !activeLayerIds.has(layerId))
    .map(([layerId, deliverable]) => ({
      layerId,
      deliverableType: deliverable.deliverableType,
      title: deliverable.title,
      updatedAt: deliverable.updatedAt,
      contentHash: hashDeliverableContent(deliverable),
      deliverable,
    }));

  const consensusCount = reducedLayers.filter(
    (item) => item.status === "consensus",
  ).length;
  const reevaluationCount = reducedLayers.filter(
    (item) => item.status === "needs_reevaluation",
  ).length;

  const firstPending = reducedLayers.find(
    (item) => item.status !== "consensus",
  );
  const nextAction: ReducedTowerState["nextAction"] = firstPending
    ? {
        layerId: firstPending.layerId,
        status: firstPending.status,
        summary: `L${firstPending.index + 1} ${firstPending.layer.name}：${firstPending.signals[0]?.label ?? firstPending.statusLabel}`,
      }
    : {
        status: "complete",
        summary: `全塔已达成共识（${consensusCount}/${reducedLayers.length} 层）`,
      };

  return {
    layers: reducedLayers,
    orphanedDeliverables,
    consensusCount,
    totalCount: reducedLayers.length,
    reevaluationCount,
    nextAction,
  };
}
