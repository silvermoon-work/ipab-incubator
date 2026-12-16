import { useCallback, useEffect, useRef, useState } from "react";
import {
  CONSENSUS_LEVEL_LABEL,
  CONSENSUS_LEVEL_SHORT,
  shortCid,
  type BlueprintLayer,
  type ConsensusEvent,
  type ConsensusLevel,
  type DeliverablePreviewCard,
} from "../shared/model.js";
import type {
  LayerReducedStatus,
  OrphanedDeliverable,
  ReducedLayerState,
} from "../shared/reducer.js";
import type { TowerClient, TowerSnapshot } from "./api.js";
import {
  EmbeddedDeliverableFrame,
  type HostBridgeFactory,
} from "./EmbeddedDeliverableFrame.js";
import { RulePane } from "./RulePane.js";

export interface WorkbenchProps {
  readonly client: TowerClient;
  readonly createHostBridge?: HostBridgeFactory;
}

const MAX_KEEP_ALIVE_LAYERS = 3;

const STATUS_DOT_CLASS: Readonly<Record<LayerReducedStatus, string>> = {
  consensus: "dot-consensus",
  awaiting_consensus: "dot-awaiting",
  needs_reevaluation: "dot-reeval",
  missing: "dot-missing",
  invalid: "dot-invalid",
};

const CONFIRMED_BY_LABEL: Readonly<
  Record<ConsensusEvent["confirmedBy"], string>
> = {
  supervisor: "Supervisor",
  director: "Director",
  director_proxy_stakeholder: "Director（代理 Stakeholder）",
};

function makeLayerId(name: string, existingIds: Set<string>): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const base = slug || "layer";
  if (!existingIds.has(base)) return base;
  let seq = 2;
  while (existingIds.has(`${base}-${String(seq)}`)) seq++;
  return `${base}-${String(seq)}`;
}

export function Workbench({ client, createHostBridge }: WorkbenchProps) {
  const [snapshot, setSnapshot] = useState<TowerSnapshot>(() => client.initial);
  const initialFocus = client.initial.project.focus;
  const [selectedLayerId, setSelectedLayerId] = useState<string>(() => {
    if (
      initialFocus?.layerId &&
      client.initial.blueprint.layers.some(
        (layer) => layer.id === initialFocus.layerId,
      )
    ) {
      return initialFocus.layerId;
    }
    return (
      client.initial.reduced.nextAction.layerId ??
      client.initial.blueprint.layers[0]?.id ??
      ""
    );
  });
  const [activePane, setActivePane] = useState<"deliverable" | "rule">(
    () => initialFocus?.pane ?? "deliverable",
  );
  const [focusMode, setFocusMode] = useState<boolean>(
    () => initialFocus?.focusMode ?? false,
  );
  const [showSignalDetail, setShowSignalDetail] = useState(false);
  const [showConsensusHistory, setShowConsensusHistory] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState("");
  const [feedbackAnchor, setFeedbackAnchor] = useState("");
  const [showFeedbackBox, setShowFeedbackBox] = useState(false);
  const [showBindCidBox, setShowBindCidBox] = useState(false);
  const [bindCidInput, setBindCidInput] = useState("");
  const [bindTitleInput, setBindTitleInput] = useState("");
  const [showOrphans, setShowOrphans] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [newLayerName, setNewLayerName] = useState("");
  const [newLayerTypeLabel, setNewLayerTypeLabel] = useState("Open Note v1");
  const [newLayerSchemaCid, setNewLayerSchemaCid] = useState("");
  const [newLayerLevel, setNewLayerLevel] =
    useState<ConsensusLevel>("director");
  const [newLayerPrompt, setNewLayerPrompt] = useState("");
  const [readOnlyOverrides, setReadOnlyOverrides] = useState<
    Record<string, boolean>
  >({});
  const [keptAliveLayerIds, setKeptAliveLayerIds] = useState<string[]>(() => {
    const initialId =
      initialFocus?.layerId ??
      client.initial.reduced.nextAction.layerId ??
      client.initial.blueprint.layers[0]?.id ??
      "";
    return initialId ? [initialId] : [];
  });
  const layerLastUsedRef = useRef<Map<string, number>>(new Map());
  const layerAccessSeqRef = useRef<number>(0);
  const [previewCards, setPreviewCards] = useState<
    Record<string, DeliverablePreviewCard | null>
  >({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>({
    text: "已连接 Tower v2 工作台：支持异构 IPAB Bundle 嵌入式渲染与全塔 State Reducing。",
  });
  const [savedCid, setSavedCid] = useState<string | null>(
    () => client.initial.meta.confirmedCid,
  );

  const snapshotHashRef = useRef<string>(client.initial.hash);
  const requestedPreviewsRef = useRef<Set<string>>(new Set());
  const stopped = snapshot.meta.status !== "open" || snapshot.meta.readOnly;

  const applySnapshot = useCallback((next: TowerSnapshot) => {
    snapshotHashRef.current = next.hash;
    setSnapshot(next);
    setSavedCid(next.meta.confirmedCid);
    setSelectedLayerId((current) =>
      next.blueprint.layers.some((layer) => layer.id === current)
        ? current
        : (next.blueprint.layers[0]?.id ?? ""),
    );
  }, []);

  // Hydrate server snapshot (inspections, embedAvailable, appCid) on mount
  useEffect(() => {
    let active = true;
    void client
      .refreshSnapshot()
      .then((fresh) => {
        if (active) applySnapshot(fresh);
      })
      .catch(() => {
        // Keep initial snapshot on transient failure.
      });
    return () => {
      active = false;
    };
  }, [applySnapshot, client]);

  // Subscribe to remote updates (e.g. Supervisor MCP writes)
  useEffect(() => {
    return client.subscribe((next) => {
      const changed = next.hash !== snapshotHashRef.current;
      applySnapshot(next);
      if (next.meta.status !== "open") {
        setNotice({ text: "编辑会话已关闭。" });
      } else if (changed) {
        setNotice({ text: "已实时同步 Supervisor / 外部最新塔状态。" });
      }
    });
  }, [applySnapshot, client]);

  // Lazily fetch Card Preview thumbnails (dataUrl) by bundleCid for spine, orphans, and fallback
  useEffect(() => {
    const cids = new Set<string>();
    for (const layer of snapshot.reduced.layers) {
      if (layer.currentDeliverableCid) cids.add(layer.currentDeliverableCid);
    }
    for (const orphan of snapshot.reduced.orphanedDeliverables) {
      if (orphan.bundleCid) cids.add(orphan.bundleCid);
    }
    let cancelled = false;
    for (const cid of cids) {
      if (requestedPreviewsRef.current.has(cid)) continue;
      requestedPreviewsRef.current.add(cid);
      void client
        .readLayerPreview(cid)
        .then((card) => {
          if (!cancelled) {
            setPreviewCards((prev) => ({ ...prev, [cid]: card }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setPreviewCards((prev) => ({ ...prev, [cid]: null }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [client, snapshot.reduced.layers, snapshot.reduced.orphanedDeliverables]);

  // Keep visited layers alive in stable insertion order (never reorder DOM iframes);
  // evict least-recently-used inactive layer when exceeding MAX_KEEP_ALIVE_LAYERS.
  useEffect(() => {
    const validBundleLayerIds = new Set(
      snapshot.reduced.layers
        .filter((item) =>
          Boolean(
            item.currentDeliverableCid ??
            snapshot.deliverables[item.layerId]?.bundleCid,
          ),
        )
        .map((item) => item.layerId),
    );
    if (selectedLayerId && validBundleLayerIds.has(selectedLayerId)) {
      layerLastUsedRef.current.set(
        selectedLayerId,
        ++layerAccessSeqRef.current,
      );
    }
    setKeptAliveLayerIds((prev) => {
      const next = prev.filter((id) => validBundleLayerIds.has(id));
      if (
        selectedLayerId &&
        validBundleLayerIds.has(selectedLayerId) &&
        !next.includes(selectedLayerId)
      ) {
        next.push(selectedLayerId);
      }
      while (next.length > MAX_KEEP_ALIVE_LAYERS) {
        let evictIndex = -1;
        let oldestSeq = Infinity;
        for (let i = 0; i < next.length; i++) {
          const candidateId = next[i]!;
          if (candidateId === selectedLayerId) continue;
          const seq = layerLastUsedRef.current.get(candidateId) ?? 0;
          if (seq < oldestSeq) {
            oldestSeq = seq;
            evictIndex = i;
          }
        }
        if (evictIndex < 0) break;
        next.splice(evictIndex, 1);
      }
      if (
        next.length === prev.length &&
        next.every((id, index) => id === prev[index])
      ) {
        return prev;
      }
      return next;
    });
  }, [selectedLayerId, snapshot.deliverables, snapshot.reduced.layers]);

  // Publish focus context to MCP host
  useEffect(() => {
    if (!selectedLayerId) return;
    client.publishFocusContext(snapshot, {
      layerId: selectedLayerId,
      pane: activePane,
      focusMode,
    });
  }, [activePane, client, focusMode, selectedLayerId, snapshot]);

  const effectiveCreateHostBridge = useCallback<HostBridgeFactory>(
    (options) =>
      createHostBridge
        ? createHostBridge(options)
        : client.createEmbeddedSessionHostBridge(options),
    [client, createHostBridge],
  );

  const syncFocus = useCallback(
    (next: {
      layerId: string;
      pane: "deliverable" | "rule";
      focusMode: boolean;
    }) => {
      client.publishFocusContext(snapshot, next);
      if (stopped) return;
      void client.setFocus({ focus: next }).catch(() => undefined);
    },
    [client, snapshot, stopped],
  );

  const runAction = useCallback(
    async (operation: () => Promise<TowerSnapshot>, successMessage: string) => {
      if (busy || stopped) return;
      setBusy(true);
      try {
        const next = await operation();
        applySnapshot(next);
        setNotice({ text: successMessage });
      } catch (error) {
        setNotice({
          text: error instanceof Error ? error.message : String(error),
          error: true,
        });
      } finally {
        setBusy(false);
      }
    },
    [applySnapshot, busy, stopped],
  );

  const activeLayer: ReducedLayerState | undefined =
    snapshot.reduced.layers.find((item) => item.layerId === selectedLayerId) ??
    snapshot.reduced.layers[0];
  const activeMeta = activeLayer
    ? snapshot.deliverables[activeLayer.layerId]
    : undefined;
  const activeInspection = activeLayer
    ? snapshot.inspections[activeLayer.layerId]
    : undefined;
  const activeBundleCid = activeLayer?.currentDeliverableCid;
  const isDirty = snapshot.meta.dirty;
  const isFocusView = Boolean(focusMode && activeLayer);
  const keptAliveLayers = keptAliveLayerIds
    .map((id) => snapshot.reduced.layers.find((item) => item.layerId === id))
    .filter((item): item is ReducedLayerState => item !== undefined);

  const selectLayer = (layerId: string) => {
    setSelectedLayerId(layerId);
    setShowSignalDetail(false);
    setShowConsensusHistory(false);
    setShowFeedbackBox(false);
    setShowBindCidBox(false);
    syncFocus({ layerId, pane: activePane, focusMode });
  };

  const handleConfirmConsensus = () => {
    if (!activeLayer || !activeLayer.canConfirmConsensus) return;
    void runAction(
      () =>
        client.confirmConsensus({
          expectedModelHash: snapshotHashRef.current,
          layerId: activeLayer.layerId,
          resolveOpenFeedback: true,
        }),
      `已追加 L${String(activeLayer.index + 1)} ${activeLayer.layer.name} 共识事件。`,
    );
  };

  const handleDeliverableSaved = useCallback(
    (layerId: string, newCid: string) => {
      void runAction(
        () =>
          client.putDeliverable({
            expectedModelHash: snapshotHashRef.current,
            layerId,
            bundleCid: newCid,
            updatedBy: "embedded_app",
          }),
        `已接收内嵌子 App 保存的新版本 ${shortCid(newCid)} 并刷新全塔归约。`,
      );
    },
    [client, runAction],
  );

  const handleAddFeedback = () => {
    if (!activeLayer || !feedbackDraft.trim()) return;
    const message = feedbackDraft.trim();
    const anchor = feedbackAnchor.trim() || undefined;
    void runAction(
      () =>
        client.addFeedback({
          expectedModelHash: snapshotHashRef.current,
          layerId: activeLayer.layerId,
          message,
          ...(anchor ? { anchor } : {}),
        }),
      "已记录修订意见，层状态自动转为待重估。",
    ).then(() => {
      setFeedbackDraft("");
      setFeedbackAnchor("");
      setShowFeedbackBox(false);
    });
  };

  const handleBindCid = () => {
    if (!activeLayer || !bindCidInput.trim()) return;
    const cid = bindCidInput.trim();
    const title = bindTitleInput.trim() || undefined;
    void runAction(
      () =>
        client.putDeliverable({
          expectedModelHash: snapshotHashRef.current,
          layerId: activeLayer.layerId,
          bundleCid: cid,
          ...(title ? { title } : {}),
          updatedBy: "director",
        }),
      `已绑定 Bundle ${shortCid(cid)} 到 L${String(activeLayer.index + 1)}。`,
    ).then(() => {
      setBindCidInput("");
      setBindTitleInput("");
      setShowBindCidBox(false);
    });
  };

  const handleMoveLayer = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    const layers = [...snapshot.blueprint.layers];
    if (target < 0 || target >= layers.length) return;
    const [moved] = layers.splice(index, 1);
    layers.splice(target, 0, moved!);
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers,
          actor: "director",
          changeSummary: `调整层序：将「${moved!.name}」移动至 L${String(target + 1)}`,
        }),
      `已调整层序至 L${String(target + 1)}。`,
    );
  };

  const handleDeleteLayer = (layer: BlueprintLayer) => {
    if (snapshot.blueprint.layers.length <= 1) return;
    const nextLayers = snapshot.blueprint.layers.filter(
      (item) => item.id !== layer.id,
    );
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: nextLayers,
          actor: "director",
          changeSummary: `移除蓝图层「${layer.name}」（原交付物与共识历史已整袋封存）`,
        }),
      `已移除「${layer.name}」，其交付物与共识史已保留在未归属抽屉中。`,
    );
  };

  const handleInsertLayer = () => {
    if (!newLayerName.trim() || !newLayerPrompt.trim()) return;
    const existingIds = new Set(
      snapshot.blueprint.layers.map((layer) => layer.id),
    );
    const id = makeLayerId(newLayerName, existingIds);
    const nextLayer: BlueprintLayer = {
      id,
      name: newLayerName.trim(),
      expectedSchemaCid: newLayerSchemaCid.trim() || null,
      typeLabel: newLayerTypeLabel.trim() || "Open Bundle",
      prompt: newLayerPrompt.trim(),
      consensusLevel: newLayerLevel,
    };
    const nextLayers = [...snapshot.blueprint.layers, nextLayer];
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: nextLayers,
          actor: "director",
          changeSummary: `在塔尾新增层「${nextLayer.name}」(${nextLayer.id})`,
        }),
      `已新增层「${nextLayer.name}」。`,
    ).then(() => {
      setInsertOpen(false);
      setNewLayerName("");
      setNewLayerSchemaCid("");
      setNewLayerPrompt("");
      selectLayer(id);
    });
  };

  const handleReattachOrphan = (orphan: OrphanedDeliverable) => {
    const newLayer: BlueprintLayer = {
      id: orphan.layerId,
      name: orphan.title || orphan.layerId,
      expectedSchemaCid: orphan.inspection?.actualSchemaCid ?? null,
      typeLabel: orphan.inspection?.contentType ?? "Restored Bundle",
      prompt: `基于历史交付物「${orphan.title}」继续演进并重新核验共识。`,
      consensusLevel: "director",
    };
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: [...snapshot.blueprint.layers, newLayer],
          actor: "director",
          changeSummary: `从历史未归属产物抽屉挂回层「${orphan.layerId}」`,
        }),
      `已将「${orphan.title}」及 ${String(orphan.consensusCount)} 条历史共识挂回塔尾。`,
    ).then(() => {
      selectLayer(orphan.layerId);
    });
  };

  const handleSave = async () => {
    if (busy || stopped) return;
    setBusy(true);
    try {
      const res = await client.save();
      if (res.status === "saved") {
        setSavedCid(res.bundleCid);
        setNotice({
          text: `已原子保存 Checkpoint：${shortCid(res.bundleCid)}（rev ${String(res.revision)}）`,
        });
      } else if (res.status === "unchanged") {
        setNotice({ text: "当前无未保存改动。" });
      } else {
        setNotice({
          text: `保存冲突：远端已更新至 ${res.remoteCid ?? "未知版本"}。`,
          error: true,
        });
      }
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : String(error),
        error: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await client.closeSession();
      setNotice({ text: "会话已关闭。" });
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : String(error),
        error: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const prevLayer = activeLayer
    ? snapshot.reduced.layers[activeLayer.index - 1]
    : undefined;
  const nextLayer = activeLayer
    ? snapshot.reduced.layers[activeLayer.index + 1]
    : undefined;

  return (
    <div
      className={`tower-shell ${isFocusView ? "is-focus-shell" : ""}`}
      data-testid={isFocusView ? "focus-mode-shell" : "tower-workbench"}
    >
      {isFocusView && activeLayer ? (
        <>
          <header className="focus-topbar">
            <div className="focus-left">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                data-testid="exit-focus-mode"
                onClick={() => {
                  setFocusMode(false);
                  syncFocus({
                    layerId: activeLayer.layerId,
                    pane: activePane,
                    focusMode: false,
                  });
                }}
              >
                ← 退出聚焦
              </button>
              <button
                type="button"
                className="btn btn-small"
                disabled={!prevLayer}
                onClick={() => {
                  if (prevLayer) selectLayer(prevLayer.layerId);
                }}
              >
                ↑ 上一层
              </button>
              <button
                type="button"
                className="btn btn-small"
                disabled={!nextLayer}
                onClick={() => {
                  if (nextLayer) selectLayer(nextLayer.layerId);
                }}
              >
                ↓ 下一层
              </button>
            </div>
            <div className="focus-center">
              <span className="focus-crumb">
                L{activeLayer.index + 1} · {activeLayer.layer.name}
              </span>
              <span className={`pill pill-${activeLayer.status}`}>
                {activeLayer.statusLabel}
              </span>
            </div>
            <div className="focus-right">
              <button
                type="button"
                className="btn btn-small"
                disabled={stopped}
                onClick={() => {
                  setShowFeedbackBox((v) => !v);
                }}
              >
                留意见
              </button>
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={stopped || busy || !activeLayer.canConfirmConsensus}
                onClick={handleConfirmConsensus}
              >
                {activeLayer.confirmActionLabel}
              </button>
            </div>
          </header>

          {showFeedbackBox ? (
            <div className="focus-feedback-drawer">
              <input
                placeholder="可选锚点（如视图/章节名）"
                value={feedbackAnchor}
                onChange={(event) => {
                  setFeedbackAnchor(event.target.value);
                }}
              />
              <input
                placeholder="输入修订意见…"
                value={feedbackDraft}
                onChange={(event) => {
                  setFeedbackDraft(event.target.value);
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={!feedbackDraft.trim() || busy}
                onClick={handleAddFeedback}
              >
                提交意见
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <header className="topbar">
            <div className="topbar-brand">
              <span className="brand-badge">TOWER v2</span>
              <div>
                <h1>{snapshot.project.title}</h1>
                <p className="topbar-next">
                  <span className="progress-chip">
                    {snapshot.reduced.consensusCount}/
                    {snapshot.reduced.totalCount} 已共识
                  </span>
                  {snapshot.reduced.reevaluationCount > 0 ? (
                    <span className="reeval-chip">
                      {snapshot.reduced.reevaluationCount} 层待重估
                    </span>
                  ) : null}
                  <span>{snapshot.reduced.nextAction.summary}</span>
                </p>
              </div>
            </div>

            <div className="topbar-actions">
              <button
                type="button"
                className="btn"
                disabled={busy || stopped}
                onClick={() => {
                  void runAction(
                    () => client.refreshDeliverables(),
                    "已刷新全部层的 Bundle 检视与 Card Preview。",
                  );
                }}
              >
                刷新检视
              </button>
              <button
                type="button"
                className={`btn ${isDirty ? "btn-primary" : ""}`}
                disabled={busy || stopped || !isDirty}
                title={isDirty ? "保存当前未保存改动" : "当前无未保存改动"}
                onClick={() => {
                  void handleSave();
                }}
              >
                保存
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  void handleClose();
                }}
              >
                关闭会话
              </button>
            </div>
          </header>

          <div
            className={`status-banner ${notice.error ? "is-error" : ""}`}
            role="status"
          >
            <span>{notice.text}</span>
            {savedCid ? (
              <span className="cid-badge" title={savedCid}>
                CID {shortCid(savedCid)} · rev {snapshot.meta.revision}
              </span>
            ) : null}
          </div>
        </>
      )}

      <div className={isFocusView ? "focus-body" : "workbench-body"}>
        {!isFocusView ? (
          <aside className="tower-spine" aria-label="倒塔脊柱">
            <div className="spine-header">
              <span className="eyebrow">
                倒塔脊柱（{snapshot.reduced.totalCount} 层）
              </span>
              <button
                type="button"
                className="btn btn-small"
                disabled={stopped || busy}
                onClick={() => {
                  setInsertOpen((v) => !v);
                }}
              >
                {insertOpen ? "取消" : "+ 增层"}
              </button>
            </div>

            {insertOpen ? (
              <div className="insert-form" data-testid="insert-layer-form">
                <input
                  placeholder="新层名称（如：验收测试方案）"
                  value={newLayerName}
                  onChange={(event) => {
                    setNewLayerName(event.target.value);
                  }}
                />
                <div className="insert-row">
                  <input
                    placeholder="类型标签（如：Open Note）"
                    value={newLayerTypeLabel}
                    onChange={(event) => {
                      setNewLayerTypeLabel(event.target.value);
                    }}
                  />
                  <select
                    value={newLayerLevel}
                    onChange={(event) => {
                      setNewLayerLevel(event.target.value as ConsensusLevel);
                    }}
                  >
                    <option value="supervisor">Supervisor</option>
                    <option value="director">Director</option>
                    <option value="stakeholder">Stakeholder</option>
                  </select>
                </div>
                <input
                  placeholder="期望 Schema CID（留空 = 开放探索层）"
                  value={newLayerSchemaCid}
                  onChange={(event) => {
                    setNewLayerSchemaCid(event.target.value);
                  }}
                />
                <textarea
                  rows={3}
                  placeholder="本层 Prompt / Instructions"
                  value={newLayerPrompt}
                  onChange={(event) => {
                    setNewLayerPrompt(event.target.value);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={
                    !newLayerName.trim() || !newLayerPrompt.trim() || busy
                  }
                  onClick={handleInsertLayer}
                >
                  确认添加
                </button>
              </div>
            ) : null}

            <ol className="spine-list">
              {snapshot.reduced.layers.map((item) => {
                const selected = activeLayer?.layerId === item.layerId;
                const meta = snapshot.deliverables[item.layerId];
                const inspection = snapshot.inspections[item.layerId];
                const card = item.currentDeliverableCid
                  ? (previewCards[item.currentDeliverableCid] ??
                    inspection?.preview ??
                    null)
                  : null;
                return (
                  <li
                    key={item.layerId}
                    className={`spine-card ${selected ? "is-selected" : ""}`}
                    data-testid={`spine-layer-${item.layerId}`}
                  >
                    <button
                      type="button"
                      className="spine-card-main"
                      onClick={() => {
                        selectLayer(item.layerId);
                      }}
                    >
                      <div className="spine-row-top">
                        <span className="layer-index">L{item.index + 1}</span>
                        <span className="layer-name">{item.layer.name}</span>
                        <span
                          className={`status-dot ${STATUS_DOT_CLASS[item.status]}`}
                          title={item.statusLabel}
                        />
                      </div>
                      <div className="spine-row-meta">
                        <span className="tag">{item.layer.typeLabel}</span>
                        <span className="tag tag-level">
                          {CONSENSUS_LEVEL_SHORT[item.layer.consensusLevel]}
                        </span>
                        <span className={`tag tag-status-${item.status}`}>
                          {item.statusLabel}
                        </span>
                        {meta?.inlined ? (
                          <span className="tag tag-inline">自闭环内联</span>
                        ) : meta?.bundleCid ? (
                          <span className="tag tag-external">
                            外部引用（待压实）
                          </span>
                        ) : null}
                      </div>
                      {card ? (
                        <div className="spine-card-preview">
                          {card.thumbnail?.dataUrl ? (
                            <img
                              src={card.thumbnail.dataUrl}
                              alt={card.thumbnail.alt || card.title}
                              className="spine-preview-thumb"
                              data-testid={`spine-thumb-${item.layerId}`}
                            />
                          ) : null}
                          <p className="spine-preview-snippet">
                            {card.description || card.title}
                          </p>
                        </div>
                      ) : null}
                      {item.signals.length > 0 &&
                      item.status !== "consensus" ? (
                        <div className="spine-signals">
                          {item.signals.map((sig) => (
                            <span key={sig.code} className="signal-chip">
                              {sig.label}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </button>
                    <div className="spine-card-ops">
                      <button
                        type="button"
                        title="上移"
                        disabled={stopped || busy || item.index === 0}
                        onClick={() => {
                          handleMoveLayer(item.index, -1);
                        }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        title="下移"
                        disabled={
                          stopped ||
                          busy ||
                          item.index === snapshot.reduced.layers.length - 1
                        }
                        onClick={() => {
                          handleMoveLayer(item.index, 1);
                        }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        title="删除层（保留历史交付物与共识史）"
                        disabled={
                          stopped || busy || snapshot.reduced.layers.length <= 1
                        }
                        onClick={() => {
                          handleDeleteLayer(item.layer);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>

            <div className="orphan-drawer" data-testid="orphan-drawer">
              <button
                type="button"
                className="orphan-toggle"
                data-testid="toggle-orphan-drawer"
                onClick={() => {
                  setShowOrphans((v) => !v);
                }}
              >
                <span>
                  历史 / 未归属产物（
                  {snapshot.reduced.orphanedDeliverables.length}）
                </span>
                <span>{showOrphans ? "▾" : "▸"}</span>
              </button>
              {showOrphans ? (
                snapshot.reduced.orphanedDeliverables.length === 0 ? (
                  <p className="muted orphan-empty">
                    删除蓝图层后，原交付物与共识历史会整袋保留在此。
                  </p>
                ) : (
                  <ul className="orphan-list">
                    {snapshot.reduced.orphanedDeliverables.map((orphan) => {
                      const card = orphan.bundleCid
                        ? (previewCards[orphan.bundleCid] ??
                          orphan.inspection?.preview ??
                          null)
                        : null;
                      return (
                        <li
                          key={orphan.layerId}
                          className="orphan-card"
                          data-testid={`orphan-item-${orphan.layerId}`}
                        >
                          <div className="orphan-card-body">
                            {card?.thumbnail?.dataUrl ? (
                              <img
                                src={card.thumbnail.dataUrl}
                                alt={card.thumbnail.alt || orphan.title}
                                className="spine-preview-thumb"
                              />
                            ) : null}
                            <div className="orphan-card-info">
                              <strong>{orphan.title}</strong>
                              <span className="muted">
                                原层 {orphan.layerId} · 过往共识{" "}
                                {orphan.consensusCount} 次
                              </span>
                              {card?.description ? (
                                <span className="muted orphan-desc">
                                  {card.description}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-small"
                            disabled={stopped || busy}
                            onClick={() => {
                              handleReattachOrphan(orphan);
                            }}
                          >
                            挂回塔尾
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}
            </div>
          </aside>
        ) : null}

        <main className={isFocusView ? "focus-canvas" : "inspector"}>
          {activeLayer ? (
            <>
              {!isFocusView ? (
                <div className="inspector-header">
                  <div className="pane-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activePane === "deliverable"}
                      className={`pane-tab ${activePane === "deliverable" ? "is-active" : ""}`}
                      onClick={() => {
                        setActivePane("deliverable");
                        syncFocus({
                          layerId: activeLayer.layerId,
                          pane: "deliverable",
                          focusMode,
                        });
                      }}
                    >
                      交付物面
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activePane === "rule"}
                      className={`pane-tab ${activePane === "rule" ? "is-active" : ""}`}
                      onClick={() => {
                        setActivePane("rule");
                        syncFocus({
                          layerId: activeLayer.layerId,
                          pane: "rule",
                          focusMode,
                        });
                      }}
                    >
                      规则面（Blueprint）
                    </button>
                  </div>

                  <div className="inline-actions">
                    {activePane === "deliverable" ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={stopped}
                          onClick={() => {
                            setShowBindCidBox((v) => !v);
                          }}
                        >
                          绑定 CID
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={stopped}
                          onClick={() => {
                            setShowFeedbackBox((v) => !v);
                          }}
                        >
                          留意见
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          data-testid="enter-focus-mode"
                          onClick={() => {
                            setFocusMode(true);
                            syncFocus({
                              layerId: activeLayer.layerId,
                              pane: "deliverable",
                              focusMode: true,
                            });
                          }}
                        >
                          聚焦预览
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          data-testid="confirm-consensus-btn"
                          disabled={
                            stopped || busy || !activeLayer.canConfirmConsensus
                          }
                          onClick={handleConfirmConsensus}
                        >
                          {activeLayer.confirmActionLabel}
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div
                className="deliverable-pane"
                hidden={!isFocusView && activePane !== "deliverable"}
              >
                {!isFocusView ? (
                  <section className="reduction-bar">
                    <div className="reduction-bar-top">
                      <div className="reduction-badges">
                        <span className={`pill pill-${activeLayer.status}`}>
                          {activeLayer.statusLabel}
                        </span>
                        <span className="pill pill-neutral">
                          目标水位：
                          {
                            CONSENSUS_LEVEL_LABEL[
                              activeLayer.layer.consensusLevel
                            ]
                          }
                        </span>
                        {activeLayer.achievedLevel ? (
                          <span className="pill pill-neutral">
                            当前已达：
                            {CONSENSUS_LEVEL_LABEL[activeLayer.achievedLevel]}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          className="btn btn-small btn-ghost"
                          data-testid="toggle-consensus-history"
                          onClick={() => {
                            setShowConsensusHistory((v) => !v);
                          }}
                        >
                          共识历史（{activeLayer.consensusHistory.length} 条）{" "}
                          {showConsensusHistory ? "▴" : "▾"}
                        </button>
                        {activeLayer.signals.length > 0 ? (
                          <button
                            type="button"
                            className="signal-pill-btn"
                            onClick={() => {
                              setShowSignalDetail((v) => !v);
                            }}
                          >
                            {activeLayer.signals
                              .map((s) => s.label)
                              .join(" · ")}{" "}
                            {showSignalDetail ? "▴" : "▾"}
                          </button>
                        ) : null}
                      </div>

                      {activeLayer.baseLinks.length > 0 ? (
                        <div className="base-lineage">
                          <span className="muted">base 血缘：</span>
                          {activeLayer.baseLinks.map((link) => (
                            <span
                              key={link.layerId}
                              className={`base-chip base-${link.status}`}
                            >
                              {link.layerName}{" "}
                              {link.status === "aligned"
                                ? "✓"
                                : link.status === "changed"
                                  ? "↻"
                                  : "!"}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    {showConsensusHistory ? (
                      <div
                        className="consensus-timeline"
                        data-testid="consensus-history-panel"
                      >
                        <span className="diff-label">
                          只追加共识事件时间线（共{" "}
                          {activeLayer.consensusHistory.length} 条）
                        </span>
                        {activeLayer.consensusHistory.length === 0 ? (
                          <p className="muted">本层尚无共识确认记录。</p>
                        ) : (
                          <ol className="timeline-list">
                            {activeLayer.consensusHistory.map((ev, idx) => (
                              <li
                                key={`${ev.at}-${String(idx)}`}
                                className="timeline-item"
                              >
                                <div className="timeline-head">
                                  <code>{ev.at}</code>
                                  <span className="tag tag-level">
                                    {CONSENSUS_LEVEL_LABEL[ev.achievedLevel]}
                                  </span>
                                  <span>
                                    {CONFIRMED_BY_LABEL[ev.confirmedBy]}
                                  </span>
                                </div>
                                <div className="timeline-body">
                                  <code>
                                    CID {shortCid(ev.deliverableCid)}
                                    {ev.bundleSlot ? ` (${ev.bundleSlot})` : ""}
                                  </code>
                                  {ev.note ? (
                                    <span className="muted"> · {ev.note}</span>
                                  ) : null}
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    ) : null}

                    {showSignalDetail && activeLayer.signals.length > 0 ? (
                      <div className="signal-details">
                        {activeLayer.signals.map((sig) => (
                          <p key={sig.code}>
                            <strong>{sig.label}：</strong>
                            {sig.detail}
                          </p>
                        ))}
                        {activeLayer.promptDiff ? (
                          <div className="prompt-diff">
                            <div>
                              <span className="diff-label">
                                上次共识 Prompt
                              </span>
                              <pre>{activeLayer.promptDiff.previous}</pre>
                            </div>
                            <div>
                              <span className="diff-label">
                                当前蓝图 Prompt
                              </span>
                              <pre>{activeLayer.promptDiff.current}</pre>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {activeLayer.evaluation ? (
                      <div
                        className={`callout ${activeLayer.evaluation.recommendation === "reconfirm" ? "callout-ok" : "callout-warn"}`}
                      >
                        <strong>
                          Supervisor 重估建议：
                          {activeLayer.evaluation.recommendation === "reconfirm"
                            ? "建议直接重确认"
                            : "建议修订后再确认"}
                        </strong>
                        <p>{activeLayer.evaluation.summary}</p>
                      </div>
                    ) : null}

                    {activeLayer.openFeedback.length > 0 ? (
                      <div className="feedback-list">
                        {activeLayer.openFeedback.map((fb) => (
                          <div key={fb.id} className="feedback-item">
                            <span>
                              {fb.anchor ? (
                                <code className="cid-badge">@{fb.anchor}</code>
                              ) : null}{" "}
                              {fb.message}
                            </span>
                            <button
                              type="button"
                              className="btn btn-small"
                              disabled={stopped || busy}
                              onClick={() => {
                                void runAction(
                                  () =>
                                    client.resolveFeedback({
                                      expectedModelHash:
                                        snapshotHashRef.current,
                                      layerId: activeLayer.layerId,
                                      feedbackId: fb.id,
                                    }),
                                  "已标记修订意见为已解决。",
                                );
                              }}
                            >
                              已解决
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {showFeedbackBox ? (
                      <div className="feedback-compose">
                        <input
                          placeholder="可选通用锚点（如视图名、章节或元素标识）"
                          value={feedbackAnchor}
                          onChange={(event) => {
                            setFeedbackAnchor(event.target.value);
                          }}
                        />
                        <textarea
                          rows={2}
                          placeholder="写下具体修订意见，提交后将触发本层待重估…"
                          value={feedbackDraft}
                          onChange={(event) => {
                            setFeedbackDraft(event.target.value);
                          }}
                        />
                        <div className="inline-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-small"
                            disabled={!feedbackDraft.trim() || busy}
                            onClick={handleAddFeedback}
                          >
                            提交修订意见
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {showBindCidBox ? (
                      <div
                        className="bind-cid-drawer"
                        data-testid="bind-cid-drawer"
                      >
                        <input
                          placeholder="粘贴不可变 Content Bundle CID（bafy...）"
                          value={bindCidInput}
                          onChange={(event) => {
                            setBindCidInput(event.target.value);
                          }}
                        />
                        <input
                          placeholder="可选展示标题"
                          value={bindTitleInput}
                          onChange={(event) => {
                            setBindTitleInput(event.target.value);
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          disabled={!bindCidInput.trim() || busy}
                          onClick={handleBindCid}
                        >
                          绑定到此层
                        </button>
                      </div>
                    ) : null}
                  </section>
                ) : null}

                <div className="embed-keep-alive-pool">
                  {keptAliveLayers.map((layerState) => {
                    const layerId = layerState.layerId;
                    const layerMeta = snapshot.deliverables[layerId];
                    const layerBundleCid =
                      layerState.currentDeliverableCid ??
                      layerMeta?.bundleCid ??
                      null;
                    if (!layerBundleCid) return null;
                    const layerInspection = snapshot.inspections[layerId];
                    const layerPreviewCard =
                      previewCards[layerBundleCid] ??
                      layerInspection?.preview ??
                      null;
                    const layerReadOnly =
                      readOnlyOverrides[layerId] ??
                      layerState.layer.embed?.defaultReadOnly ??
                      false;
                    const isSlotVisible =
                      layerId === activeLayer.layerId &&
                      (isFocusView || activePane === "deliverable");
                    return (
                      <div
                        key={layerId}
                        className="embed-keep-alive-slot"
                        hidden={!isSlotVisible}
                        data-testid={`embed-slot-${layerId}`}
                      >
                        <EmbeddedDeliverableFrame
                          layerId={layerId}
                          layerName={layerState.layer.name}
                          bundleCid={layerBundleCid}
                          expectedSchemaCid={layerState.layer.expectedSchemaCid}
                          {...(layerInspection
                            ? { inspection: layerInspection }
                            : {})}
                          previewCard={layerPreviewCard}
                          {...(layerState.layer.embed?.viewUri
                            ? { viewUri: layerState.layer.embed.viewUri }
                            : {})}
                          readOnly={layerReadOnly}
                          focusMode={
                            isFocusView && layerId === activeLayer.layerId
                          }
                          embedAvailable={snapshot.embedAvailable}
                          towerAppCid={snapshot.appCid}
                          transportClient={client}
                          onDeliverableSaved={(newCid) => {
                            handleDeliverableSaved(layerId, newCid);
                          }}
                          onToggleReadOnly={(next) => {
                            setReadOnlyOverrides((prev) => ({
                              ...prev,
                              [layerId]: next,
                            }));
                          }}
                          createHostBridge={effectiveCreateHostBridge}
                        />
                      </div>
                    );
                  })}
                </div>

                {!activeBundleCid ? (
                  <div className="empty-deliverable">
                    <p>本层尚未绑定交付物 IPAB Content Bundle。</p>
                    <p className="muted">
                      可让 Supervisor 调用 <code>put_deliverable</code>{" "}
                      写入，或点击上方「绑定 CID」手动关联。
                    </p>
                    {activeMeta &&
                    !activeMeta.inlined &&
                    activeMeta.bundleCid ? (
                      <p className="muted">外部引用：{activeMeta.bundleCid}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {!isFocusView && activePane === "rule" ? (
                <RulePane
                  layer={activeLayer.layer}
                  layerIndex={activeLayer.index}
                  totalLayers={snapshot.blueprint.layers.length}
                  {...(activeInspection?.inlinedAppCid
                    ? { inlineAppCid: activeInspection.inlinedAppCid }
                    : {})}
                  {...(snapshot.project.lastBlueprintChange
                    ? {
                        lastBlueprintChange:
                          snapshot.project.lastBlueprintChange,
                      }
                    : {})}
                  disabled={stopped || busy}
                  onSaveLayer={async (nextLayer, summary) => {
                    const nextLayers = snapshot.blueprint.layers.map((item) =>
                      item.id === nextLayer.id ? nextLayer : item,
                    );
                    await runAction(
                      () =>
                        client.updateBlueprint({
                          expectedModelHash: snapshotHashRef.current,
                          layers: nextLayers,
                          actor: "director",
                          changeSummary: summary,
                        }),
                      `已保存 L${String(activeLayer.index + 1)} 规则。`,
                    );
                  }}
                />
              ) : null}
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
