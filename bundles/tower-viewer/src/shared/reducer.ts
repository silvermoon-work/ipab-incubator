import {
  CONSENSUS_LEVEL_LABEL,
  CONSENSUS_RANK,
  hashLayerPrompt,
  shortCid,
  type BlueprintLayer,
  type ConsensusEvent,
  type ConsensusLevel,
  type DeliverableInspection,
  type LayerDeliverableMeta,
  type LayerEvaluationRecord,
  type LayerFeedbackItem,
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
  | "bundle_unreachable"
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
  readonly recordedCid?: string;
  readonly currentCid?: string;
}

export interface ReducedLayerState {
  readonly layerId: string;
  readonly index: number;
  readonly layer: BlueprintLayer;
  readonly status: LayerReducedStatus;
  readonly statusLabel: string;
  readonly signals: readonly ReducedSignal[];
  readonly currentPromptHash: string;
  readonly currentDeliverableCid?: string;
  readonly achievedLevel?: ConsensusLevel;
  readonly latestConsensus?: ConsensusEvent;
  readonly consensusHistory: readonly ConsensusEvent[];
  readonly promptDiff?: {
    readonly previous: string;
    readonly current: string;
  };
  readonly baseLinks: readonly BaseLinkStatus[];
  readonly evaluation?: LayerEvaluationRecord;
  readonly openFeedback: readonly LayerFeedbackItem[];
  readonly canConfirmConsensus: boolean;
  readonly confirmActionLabel: string;
}

export interface OrphanedDeliverable {
  readonly layerId: string;
  readonly bundleCid?: string;
  readonly title: string;
  readonly updatedAt?: string;
  readonly consensusCount: number;
  readonly meta: LayerDeliverableMeta;
  readonly inspection?: DeliverableInspection;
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

export function resolveAuthoritativeCid(
  meta: LayerDeliverableMeta | undefined,
  inspection: DeliverableInspection | undefined,
): string | undefined {
  return inspection?.bundleCid ?? meta?.bundleCid;
}

export function currentLowerBaseSnapshots(
  model: TowerModel,
  layerIndex: number,
  inspections: Readonly<Record<string, DeliverableInspection>> = {},
): Record<string, string> {
  const snapshots: Record<string, string> = {};
  for (let i = 0; i < layerIndex; i++) {
    const lower = model.blueprint.layers[i]!;
    const cid = resolveAuthoritativeCid(
      model.deliverables[lower.id],
      inspections[lower.id],
    );
    if (cid) {
      snapshots[lower.id] = cid;
    }
  }
  return snapshots;
}

function basesAlignedWithCurrent(
  baseSnapshots: Readonly<Record<string, string>>,
  currentLowerCids: Readonly<Record<string, string>>,
  activeLowerIds: ReadonlySet<string>,
): boolean {
  for (const lowerId of activeLowerIds) {
    const current = currentLowerCids[lowerId];
    const recorded = baseSnapshots[lowerId];
    if (!current || recorded !== current) {
      return false;
    }
  }
  for (const recordedId of Object.keys(baseSnapshots)) {
    if (!activeLowerIds.has(recordedId)) {
      return false;
    }
  }
  return true;
}

function evaluateBaseLinks(
  model: TowerModel,
  layerIndex: number,
  inspections: Readonly<Record<string, DeliverableInspection>>,
  meta: LayerDeliverableMeta | undefined,
  referenceConsensus: ConsensusEvent | undefined,
): {
  readonly links: BaseLinkStatus[];
  readonly driftedDetails: string[];
  readonly removedIds: string[];
  readonly currentLowerCids: Record<string, string>;
  readonly activeLowerIds: Set<string>;
} {
  const links: BaseLinkStatus[] = [];
  const driftedDetails: string[] = [];
  const removedIds: string[] = [];
  const referenceMap =
    referenceConsensus?.baseSnapshots ?? meta?.baseRefs ?? {};
  const activeLowerIds = new Set<string>();
  const currentLowerCids: Record<string, string> = {};

  for (let i = 0; i < layerIndex; i++) {
    const lower = model.blueprint.layers[i]!;
    activeLowerIds.add(lower.id);
    const currentCid = resolveAuthoritativeCid(
      model.deliverables[lower.id],
      inspections[lower.id],
    );
    if (currentCid) {
      currentLowerCids[lower.id] = currentCid;
    }
    const recordedCid = referenceMap[lower.id] ?? meta?.baseRefs[lower.id];

    if (!currentCid) {
      links.push({
        layerId: lower.id,
        layerName: lower.name,
        status: "missing_lower",
        ...(recordedCid ? { recordedCid } : {}),
      });
      if (recordedCid || referenceConsensus) {
        driftedDetails.push(`L${i + 1} ${lower.name}（缺失）`);
      }
      continue;
    }

    if (!recordedCid || recordedCid !== currentCid) {
      links.push({
        layerId: lower.id,
        layerName: lower.name,
        status: "changed",
        ...(recordedCid ? { recordedCid } : {}),
        currentCid,
      });
      const changeNote = recordedCid
        ? `L${i + 1} ${lower.name}（${shortCid(recordedCid)} → ${shortCid(currentCid)}）`
        : `L${i + 1} ${lower.name}（${shortCid(currentCid)}）`;
      driftedDetails.push(changeNote);
      continue;
    }

    links.push({
      layerId: lower.id,
      layerName: lower.name,
      status: "aligned",
      recordedCid,
      currentCid,
    });
  }

  for (const [recordedId, recordedCid] of Object.entries(referenceMap)) {
    if (!activeLowerIds.has(recordedId)) {
      removedIds.push(recordedId);
      links.push({
        layerId: recordedId,
        layerName: recordedId,
        status: "removed_lower",
        recordedCid,
      });
    }
  }

  return {
    links,
    driftedDetails,
    removedIds,
    currentLowerCids,
    activeLowerIds,
  };
}

function confirmLabelFor(layer: BlueprintLayer, needsReeval: boolean): string {
  if (layer.consensusLevel === "stakeholder") {
    return needsReeval ? "代理重确认" : "代理确认";
  }
  return needsReeval ? "重确认" : "确认共识";
}

export function reduceTowerState(
  model: TowerModel,
  inspections: Readonly<Record<string, DeliverableInspection>> = {},
): ReducedTowerState {
  const activeLayerIds = new Set(
    model.blueprint.layers.map((layer) => layer.id),
  );
  const reducedLayers: ReducedLayerState[] = model.blueprint.layers.map(
    (layer, index) => {
      const meta = model.deliverables[layer.id];
      const inspection = inspections[layer.id];
      const currentPromptHash = hashLayerPrompt(layer);
      const currentDeliverableCid = resolveAuthoritativeCid(meta, inspection);
      const consensusHistory = meta?.consensusEvents ?? [];
      const latestConsensus = consensusHistory.at(-1);
      const openFeedback = (meta?.feedback ?? []).filter(
        (item) => !item.resolved,
      );
      const rawEval = meta?.evaluation;
      const evaluation =
        rawEval &&
        rawEval.deliverableCid === currentDeliverableCid &&
        rawEval.promptHash === currentPromptHash
          ? rawEval
          : undefined;

      const consensusMatchesCurrentDeliverable =
        latestConsensus !== undefined &&
        latestConsensus.deliverableCid === currentDeliverableCid;

      const {
        links: baseLinks,
        driftedDetails,
        removedIds,
        currentLowerCids,
        activeLowerIds,
      } = evaluateBaseLinks(
        model,
        index,
        inspections,
        meta,
        consensusMatchesCurrentDeliverable ? latestConsensus : undefined,
      );

      // 1. Precondition 1: deliverable exists & is reachable
      if (!currentDeliverableCid) {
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
                "本层尚未绑定交付物 Bundle CID，可由 Supervisor 写入或手动绑定。",
            },
          ],
          currentPromptHash,
          ...(latestConsensus ? { latestConsensus } : {}),
          consensusHistory,
          baseLinks,
          openFeedback,
          canConfirmConsensus: false,
          confirmActionLabel: confirmLabelFor(layer, false),
        };
      }

      if (inspection && !inspection.reachable) {
        return {
          layerId: layer.id,
          index,
          layer,
          status: "invalid",
          statusLabel: "Bundle 不可达",
          signals: [
            {
              code: "bundle_unreachable",
              label: "Bundle 不可达",
              detail:
                inspection.error ??
                `无法从当前存储读取 Bundle ${shortCid(currentDeliverableCid)}，请等待同步后刷新检视。`,
            },
          ],
          currentPromptHash,
          currentDeliverableCid,
          ...(latestConsensus ? { latestConsensus } : {}),
          consensusHistory,
          baseLinks,
          openFeedback,
          canConfirmConsensus: false,
          confirmActionLabel: confirmLabelFor(layer, false),
        };
      }

      // 2. Precondition 2: exact Schema CID compliance (null = open exploration layer)
      const actualSchemaCid = inspection?.actualSchemaCid;
      if (
        layer.expectedSchemaCid !== null &&
        actualSchemaCid !== layer.expectedSchemaCid
      ) {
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
              detail: actualSchemaCid
                ? `实际 Schema CID（${shortCid(actualSchemaCid)}）与蓝图期望（${shortCid(layer.expectedSchemaCid)}）不一致。`
                : `尚未获取到该 Bundle 的精确 Schema CID，无法满足蓝图期望（${shortCid(layer.expectedSchemaCid)}）。`,
            },
          ],
          currentPromptHash,
          currentDeliverableCid,
          ...(latestConsensus ? { latestConsensus } : {}),
          consensusHistory,
          baseLinks,
          openFeedback,
          canConfirmConsensus: false,
          confirmActionLabel: confirmLabelFor(layer, false),
        };
      }

      // Compute matching events for current deliverable + prompt + bases
      const currentVersionEvents = consensusHistory.filter(
        (event) =>
          event.deliverableCid === currentDeliverableCid &&
          event.promptHash === currentPromptHash &&
          basesAlignedWithCurrent(
            event.baseSnapshots,
            currentLowerCids,
            activeLowerIds,
          ),
      );
      let effectiveLevel: ConsensusLevel | undefined;
      for (const event of currentVersionEvents) {
        if (
          !effectiveLevel ||
          CONSENSUS_RANK[event.achievedLevel] > CONSENSUS_RANK[effectiveLevel]
        ) {
          effectiveLevel = event.achievedLevel;
        }
      }

      // 3. Precondition 3: premise validity & re-evaluation signals
      const signals: ReducedSignal[] = [];
      let promptDiff: { previous: string; current: string } | undefined;

      if (
        consensusMatchesCurrentDeliverable &&
        latestConsensus.promptHash !== currentPromptHash
      ) {
        signals.push({
          code: "prompt_changed",
          label: "Prompt 已变",
          detail:
            "本层 Prompt 或期望 Schema 已调整，需评估旧产物是否仍满足新要求。",
        });
        promptDiff = {
          previous: latestConsensus.promptSnapshot,
          current: layer.prompt,
        };
      }

      if (driftedDetails.length > 0 || removedIds.length > 0) {
        const parts: string[] = [];
        if (driftedDetails.length > 0) {
          parts.push(`依赖下层已更新或未对齐：${driftedDetails.join("、")}`);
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

      if (signals.length > 0) {
        return {
          layerId: layer.id,
          index,
          layer,
          status: "needs_reevaluation",
          statusLabel: "待重估",
          signals,
          currentPromptHash,
          currentDeliverableCid,
          ...(effectiveLevel ? { achievedLevel: effectiveLevel } : {}),
          ...(latestConsensus ? { latestConsensus } : {}),
          consensusHistory,
          ...(promptDiff ? { promptDiff } : {}),
          baseLinks,
          ...(evaluation ? { evaluation } : {}),
          openFeedback,
          canConfirmConsensus: true,
          confirmActionLabel: confirmLabelFor(layer, true),
        };
      }

      // 4. Precondition 4: downward-closed consensus level progression
      const requiredRank = CONSENSUS_RANK[layer.consensusLevel];
      const currentRank = effectiveLevel ? CONSENSUS_RANK[effectiveLevel] : 0;

      if (currentRank < requiredRank) {
        const awaitingSignals: ReducedSignal[] = [];
        if (latestConsensus && !consensusMatchesCurrentDeliverable) {
          awaitingSignals.push({
            code: "content_changed",
            label: "产物已更新",
            detail: "本层交付物 Bundle CID 已更新，需要重新完成水位确认。",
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
          currentDeliverableCid,
          ...(effectiveLevel ? { achievedLevel: effectiveLevel } : {}),
          ...(latestConsensus ? { latestConsensus } : {}),
          consensusHistory,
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
        currentDeliverableCid,
        ...(effectiveLevel ? { achievedLevel: effectiveLevel } : {}),
        ...(latestConsensus ? { latestConsensus } : {}),
        consensusHistory,
        baseLinks,
        openFeedback,
        canConfirmConsensus: false,
        confirmActionLabel: "已共识",
      };
    },
  );

  const orphanedDeliverables: OrphanedDeliverable[] = Object.entries(
    model.deliverables,
  )
    .filter(([layerId]) => !activeLayerIds.has(layerId))
    .map(([layerId, meta]) => {
      const inspection = inspections[layerId];
      const bundleCid = resolveAuthoritativeCid(meta, inspection);
      return {
        layerId,
        ...(bundleCid ? { bundleCid } : {}),
        title:
          inspection?.preview?.title ??
          inspection?.title ??
          meta.title ??
          layerId,
        ...(meta.updatedAt ? { updatedAt: meta.updatedAt } : {}),
        consensusCount: meta.consensusEvents.length,
        meta,
        ...(inspection ? { inspection } : {}),
      };
    });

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
