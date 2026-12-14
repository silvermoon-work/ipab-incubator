import { useCallback, useEffect, useRef, useState } from "react";
import {
  CONSENSUS_LEVEL_LABEL,
  CONSENSUS_LEVEL_SHORT,
  DELIVERABLE_TYPE_LABEL,
  shortHash,
  type BlueprintLayer,
  type ConsensusLevel,
  type DeliverableType,
} from "../shared/model.js";
import type {
  LayerReducedStatus,
  OrphanedDeliverable,
  ReducedLayerState,
} from "../shared/reducer.js";
import type { TowerClient, TowerSnapshot } from "./api.js";
import { DeliverablePreview } from "./DeliverablePreview.js";
import { RulePane } from "./RulePane.js";

export interface WorkbenchProps {
  readonly client: TowerClient;
}

const STATUS_DOT_CLASS: Readonly<Record<LayerReducedStatus, string>> = {
  consensus: "dot-consensus",
  awaiting_consensus: "dot-awaiting",
  needs_reevaluation: "dot-reeval",
  missing: "dot-missing",
  invalid: "dot-invalid",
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
  while (existingIds.has(`${base}-${seq}`)) seq++;
  return `${base}-${seq}`;
}

export function Workbench({ client }: WorkbenchProps) {
  const [snapshot, setSnapshot] = useState<TowerSnapshot>(() => client.initial);
  const initialFocus = client.initial.project.state.focus;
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
  const [slideIndex, setSlideIndex] = useState<number>(
    () => initialFocus?.slideIndex ?? 0,
  );
  const [showSignalDetail, setShowSignalDetail] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState("");
  const [showFeedbackBox, setShowFeedbackBox] = useState(false);
  const [showOrphans, setShowOrphans] = useState(false);
  const [inspectingOrphan, setInspectingOrphan] =
    useState<OrphanedDeliverable | null>(null);
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [newLayerName, setNewLayerName] = useState("");
  const [newLayerType, setNewLayerType] = useState<DeliverableType>("markdown");
  const [newLayerLevel, setNewLayerLevel] =
    useState<ConsensusLevel>("director");
  const [newLayerPrompt, setNewLayerPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>({
    text: "已连接 MCP App 会话：Director 工作台与 Supervisor 实时共享同一份共识之塔。",
  });
  const [savedCid, setSavedCid] = useState<string | null>(
    () => client.initial.meta.confirmedCid,
  );
  const snapshotHashRef = useRef<string>(client.initial.hash);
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

  const syncFocus = useCallback(
    (next: {
      layerId: string;
      pane: "deliverable" | "rule";
      focusMode: boolean;
      slideIndex?: number;
    }) => {
      const nextFocus = {
        layerId: next.layerId,
        pane: next.pane,
        focusMode: next.focusMode,
        ...(next.slideIndex !== undefined
          ? { slideIndex: next.slideIndex }
          : {}),
      };
      client.publishFocusContext(
        {
          project: snapshot.project,
          blueprint: snapshot.blueprint,
          deliverables: { ...snapshot.deliverables },
        },
        nextFocus,
      );
      if (stopped) return;
      void client
        .setFocus({ focus: nextFocus })
        .then((res) => {
          snapshotHashRef.current = res.hash;
        })
        .catch(() => {
          // Focus state sync is best-effort.
        });
    },
    [
      client,
      snapshot.blueprint,
      snapshot.deliverables,
      snapshot.project,
      stopped,
    ],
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

  useEffect(() => {
    if (!selectedLayerId) return;
    client.publishFocusContext(
      {
        project: snapshot.project,
        blueprint: snapshot.blueprint,
        deliverables: { ...snapshot.deliverables },
      },
      {
        layerId: selectedLayerId,
        pane: activePane,
        focusMode,
        slideIndex,
      },
    );
  }, [
    activePane,
    client,
    focusMode,
    selectedLayerId,
    slideIndex,
    snapshot.blueprint,
    snapshot.deliverables,
    snapshot.project,
  ]);

  const activeLayer: ReducedLayerState | undefined =
    snapshot.reduced.layers.find((item) => item.layerId === selectedLayerId) ??
    snapshot.reduced.layers[0];
  const activeDeliverable = activeLayer
    ? snapshot.deliverables[activeLayer.layerId]
    : undefined;
  const activeIdx = activeLayer?.index ?? 0;

  const selectLayer = (layerId: string) => {
    setInspectingOrphan(null);
    setSelectedLayerId(layerId);
    setSlideIndex(0);
    setShowSignalDetail(false);
    setShowFeedbackBox(false);
    syncFocus({
      layerId,
      pane: activePane,
      focusMode,
      slideIndex: 0,
    });
  };

  const switchPane = (pane: "deliverable" | "rule") => {
    setActivePane(pane);
    if (activeLayer) {
      syncFocus({
        layerId: activeLayer.layerId,
        pane,
        focusMode,
        slideIndex,
      });
    }
  };

  const toggleFocusMode = (nextFocus: boolean) => {
    setFocusMode(nextFocus);
    if (nextFocus) {
      setActivePane("deliverable");
      setInspectingOrphan(null);
    }
    if (activeLayer) {
      syncFocus({
        layerId: activeLayer.layerId,
        pane: nextFocus ? "deliverable" : activePane,
        focusMode: nextFocus,
        slideIndex,
      });
    }
  };

  const handleSlideChange = (nextIndex: number) => {
    setSlideIndex(nextIndex);
    if (activeLayer) {
      syncFocus({
        layerId: activeLayer.layerId,
        pane: "deliverable",
        focusMode,
        slideIndex: nextIndex,
      });
    }
  };

  const handleConfirm = () => {
    if (!activeLayer) return;
    void runAction(
      () =>
        client.confirmConsensus({
          expectedModelHash: snapshotHashRef.current,
          layerId: activeLayer.layerId,
          level: activeLayer.layer.consensusLevel,
          resolveOpenFeedback: true,
        }),
      `已确认 L${activeLayer.index + 1}「${activeLayer.layer.name}」达成 ${CONSENSUS_LEVEL_LABEL[activeLayer.layer.consensusLevel]} 级共识。`,
    );
  };

  const handleSubmitFeedback = () => {
    if (!activeLayer || !feedbackDraft.trim()) return;
    const message = feedbackDraft.trim();
    const isSlides = activeLayer.layer.deliverableType === "slides";
    void runAction(
      () =>
        client.addFeedback({
          expectedModelHash: snapshotHashRef.current,
          layerId: activeLayer.layerId,
          message,
          ...(isSlides ? { slideIndex } : {}),
        }),
      `已向 L${activeLayer.index + 1} 添加修订意见，Supervisor 可通过 MCP 读取并跟进。`,
    ).then(() => {
      setFeedbackDraft("");
      setShowFeedbackBox(false);
    });
  };

  const handleMoveLayer = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= snapshot.blueprint.layers.length) return;
    const nextLayers = [...snapshot.blueprint.layers];
    const [moved] = nextLayers.splice(index, 1);
    nextLayers.splice(target, 0, moved!);
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: nextLayers,
          actor: "director",
          changeSummary: `调整层级顺序：将「${moved!.name}」移至 L${target + 1}`,
        }),
      `已调整「${moved!.name}」顺序，已重新归约全塔状态。`,
    );
  };

  const handleDeleteLayer = (index: number) => {
    if (snapshot.blueprint.layers.length <= 1) {
      setNotice({ text: "塔中至少需要保留 1 层。", error: true });
      return;
    }
    const target = snapshot.blueprint.layers[index]!;
    const nextLayers = snapshot.blueprint.layers.filter((_, i) => i !== index);
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: nextLayers,
          actor: "director",
          changeSummary: `删除层「${target.name}」(${target.id})，历史交付物保留在未归属抽屉`,
        }),
      `已删除「${target.name}」；原交付物按正交模型保留在底部「历史/未归属产物」中。`,
    );
  };

  const handleInsertLayer = () => {
    if (insertAt === null || !newLayerName.trim() || !newLayerPrompt.trim()) {
      return;
    }
    const existingIds = new Set(
      snapshot.blueprint.layers.map((layer) => layer.id),
    );
    const id = makeLayerId(newLayerName.trim(), existingIds);
    const created: BlueprintLayer = {
      id,
      name: newLayerName.trim(),
      deliverableType: newLayerType,
      consensusLevel: newLayerLevel,
      prompt: newLayerPrompt.trim(),
    };
    const nextLayers = [...snapshot.blueprint.layers];
    nextLayers.splice(insertAt, 0, created);
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: nextLayers,
          actor: "director",
          changeSummary: `在 L${insertAt + 1} 插入新层「${created.name}」(${created.id})`,
        }),
      `已插入新层「${created.name}」，其下层依赖已重新归约。`,
    ).then(() => {
      setInsertAt(null);
      setNewLayerName("");
      setNewLayerPrompt("");
      setSelectedLayerId(id);
    });
  };

  const handleReattachOrphan = (orphan: OrphanedDeliverable) => {
    const nextLayer: BlueprintLayer = {
      id: orphan.layerId,
      name: orphan.title,
      deliverableType: orphan.deliverableType,
      consensusLevel: "director",
      prompt: `沿用并审阅已恢复的历史产物「${orphan.title}」。`,
    };
    void runAction(
      () =>
        client.updateBlueprint({
          expectedModelHash: snapshotHashRef.current,
          layers: [...snapshot.blueprint.layers, nextLayer],
          actor: "director",
          changeSummary: `将历史产物「${orphan.title}」(${orphan.layerId}) 挂回塔尾`,
        }),
      `已将「${orphan.title}」挂回当前蓝图。`,
    ).then(() => {
      setInspectingOrphan(null);
      setSelectedLayerId(orphan.layerId);
    });
  };

  const handleSave = () => {
    if (busy || stopped) return;
    setBusy(true);
    void client
      .save()
      .then((result) => {
        if (result.status === "saved") {
          setSavedCid(result.bundleCid);
          setNotice({
            text: `已保存新不可变快照（rev ${result.revision} · CID ${result.bundleCid}）。`,
          });
        } else if (result.status === "unchanged") {
          setNotice({ text: "当前没有未保存的变更。" });
        } else {
          setNotice({
            text: `保存冲突（${result.uri}）：远端目标已被更新，请确认后再保存。`,
            error: true,
          });
        }
      })
      .catch((error: unknown) => {
        setNotice({
          text: error instanceof Error ? error.message : String(error),
          error: true,
        });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleCloseSession = () => {
    if (busy || stopped) return;
    if (
      snapshot.meta.dirty &&
      !window.confirm("存在未保存的变更，确认关闭当前会话？")
    ) {
      return;
    }
    setBusy(true);
    void client
      .closeSession()
      .then(() => {
        setNotice({ text: "会话已关闭。" });
      })
      .catch((error: unknown) => {
        setNotice({
          text: error instanceof Error ? error.message : String(error),
          error: true,
        });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (focusMode && activeLayer) {
    return (
      <div className="tower-shell is-focus-shell">
        <header className="focus-topbar">
          <div className="focus-left">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                toggleFocusMode(false);
              }}
            >
              ← 退出聚焦
            </button>
            <span className="focus-crumb">
              L{activeLayer.index + 1} · {activeLayer.layer.name}
            </span>
            <span className={`pill pill-${activeLayer.status}`}>
              {activeLayer.statusLabel}
            </span>
          </div>

          <div className="focus-center">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={activeIdx <= 0}
              onClick={() => {
                const prev = snapshot.blueprint.layers[activeIdx - 1];
                if (prev) selectLayer(prev.id);
              }}
            >
              ↑ 上一层
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={activeIdx >= snapshot.blueprint.layers.length - 1}
              onClick={() => {
                const next = snapshot.blueprint.layers[activeIdx + 1];
                if (next) selectLayer(next.id);
              }}
            >
              ↓ 下一层
            </button>
          </div>

          <div className="focus-right">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy || stopped}
              onClick={() => {
                setShowFeedbackBox((v) => !v);
              }}
            >
              留意见
            </button>
            {activeLayer.canConfirmConsensus ? (
              <button
                type="button"
                className="btn btn-primary"
                title={`确认达成 ${CONSENSUS_LEVEL_LABEL[activeLayer.layer.consensusLevel]} 级共识`}
                disabled={busy || stopped}
                onClick={handleConfirm}
              >
                {activeLayer.confirmActionLabel}
              </button>
            ) : null}
          </div>
        </header>

        {showFeedbackBox ? (
          <div className="focus-feedback-drawer">
            <input
              type="text"
              placeholder={
                activeLayer.layer.deliverableType === "slides"
                  ? `针对第 ${slideIndex + 1} 页给 Supervisor 留意见...`
                  : "给 Supervisor 留修订意见..."
              }
              value={feedbackDraft}
              onChange={(event) => {
                setFeedbackDraft(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleSubmitFeedback();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || stopped || !feedbackDraft.trim()}
              onClick={handleSubmitFeedback}
            >
              提交意见
            </button>
          </div>
        ) : null}

        <main className="focus-canvas">
          <DeliverablePreview
            layer={activeLayer.layer}
            {...(activeDeliverable ? { deliverable: activeDeliverable } : {})}
            slideIndex={slideIndex}
            onSlideChange={handleSlideChange}
            focusMode={true}
            disabled={busy || stopped}
            onSaveDeliverable={({ title, content }) =>
              runAction(
                () =>
                  client.putDeliverable({
                    expectedModelHash: snapshotHashRef.current,
                    layerId: activeLayer.layerId,
                    deliverableType: activeLayer.layer.deliverableType,
                    title,
                    content,
                    updatedBy: "director",
                  }),
                `已更新 L${activeLayer.index + 1} 交付物并触发归约。`,
              )
            }
          />
        </main>
      </div>
    );
  }

  return (
    <div className="tower-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <span className="brand-badge">TOWER</span>
          <div>
            <h1>{snapshot.project.title}</h1>
            <p className="topbar-next">
              <span className="progress-chip">
                {snapshot.reduced.consensusCount}/{snapshot.reduced.totalCount}{" "}
                已共识
              </span>
              {snapshot.reduced.reevaluationCount > 0 ? (
                <span className="reeval-chip">
                  {snapshot.reduced.reevaluationCount} 层待重估
                </span>
              ) : null}
              <span className="next-summary">
                {snapshot.reduced.nextAction.summary}
              </span>
            </p>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="pill pill-neutral">
            rev {snapshot.meta.revision}
            {snapshot.meta.dirty ? " · 未保存" : " · 已同步"}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || stopped}
            onClick={handleSave}
          >
            保存
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-danger-text"
            disabled={busy || stopped}
            onClick={handleCloseSession}
          >
            关闭会话
          </button>
        </div>
      </header>

      <div
        className={`status-banner${notice.error ? " is-error" : ""}`}
        role="status"
        aria-live="polite"
      >
        <span>{notice.text}</span>
        {savedCid ? (
          <code className="cid-badge" title={savedCid}>
            CID: {savedCid}
          </code>
        ) : null}
      </div>

      <div className="workbench-body">
        <aside className="tower-spine" aria-label="共识之塔层级脊柱">
          <div className="spine-header">
            <div>
              <strong>倒塔脊柱</strong>
              <span className="muted"> · 自上而下演绎</span>
            </div>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy || stopped}
              onClick={() => {
                setInsertAt(snapshot.blueprint.layers.length);
              }}
            >
              + 增层
            </button>
          </div>

          <ol className="spine-list">
            {snapshot.reduced.layers.map((item) => {
              const isSelected =
                !inspectingOrphan && activeLayer?.layerId === item.layerId;
              return (
                <li
                  key={item.layerId}
                  className={`spine-card${isSelected ? " is-selected" : ""}`}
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
                      <span className="tag tag-type">
                        {DELIVERABLE_TYPE_LABEL[item.layer.deliverableType]}
                      </span>
                      <span
                        className="tag tag-level"
                        title={`目标共识水位：${CONSENSUS_LEVEL_LABEL[item.layer.consensusLevel]}`}
                      >
                        {CONSENSUS_LEVEL_SHORT[item.layer.consensusLevel]}
                      </span>
                      <span className={`tag tag-status-${item.status}`}>
                        {item.statusLabel}
                      </span>
                    </div>
                    {item.signals.length > 0 ? (
                      <div className="spine-signals">
                        {item.signals.map((sig) => (
                          <span key={sig.code} className="signal-chip">
                            {sig.label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </button>

                  <div className="spine-card-ops" aria-label="层结构调整">
                    <button
                      type="button"
                      title="在此层下方插入新层"
                      disabled={busy || stopped}
                      onClick={() => {
                        setInsertAt(item.index + 1);
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      title="上移"
                      disabled={busy || stopped || item.index === 0}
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
                        busy ||
                        stopped ||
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
                      title="删除本层（保留历史交付物）"
                      disabled={
                        busy || stopped || snapshot.reduced.layers.length <= 1
                      }
                      onClick={() => {
                        handleDeleteLayer(item.index);
                      }}
                    >
                      ×
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>

          {insertAt !== null ? (
            <form
              className="insert-form"
              onSubmit={(event) => {
                event.preventDefault();
                handleInsertLayer();
              }}
            >
              <strong>在 L{insertAt + 1} 位置插入新层</strong>
              <input
                placeholder="层名称（如：视觉风格规范）"
                value={newLayerName}
                required
                onChange={(event) => {
                  setNewLayerName(event.target.value);
                }}
              />
              <div className="insert-row">
                <select
                  value={newLayerType}
                  onChange={(event) => {
                    setNewLayerType(event.target.value as DeliverableType);
                  }}
                >
                  <option value="markdown">Markdown</option>
                  <option value="slides">Slides</option>
                  <option value="json">JSON</option>
                  <option value="text">Text</option>
                </select>
                <select
                  value={newLayerLevel}
                  onChange={(event) => {
                    setNewLayerLevel(event.target.value as ConsensusLevel);
                  }}
                >
                  <option value="supervisor">Sup</option>
                  <option value="director">Dir</option>
                  <option value="stakeholder">Stk</option>
                </select>
              </div>
              <textarea
                rows={3}
                placeholder="本层 Prompt / Instructions..."
                value={newLayerPrompt}
                required
                onChange={(event) => {
                  setNewLayerPrompt(event.target.value);
                }}
              />
              <div className="inline-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => {
                    setInsertAt(null);
                  }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-small"
                  disabled={busy || stopped}
                >
                  插入
                </button>
              </div>
            </form>
          ) : null}

          <div className="orphan-drawer">
            <button
              type="button"
              className="orphan-toggle"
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
                  删层后的旧交付物会自动保留在这里，不丢失。
                </p>
              ) : (
                <ul className="orphan-list">
                  {snapshot.reduced.orphanedDeliverables.map((orphan) => (
                    <li key={orphan.layerId}>
                      <button
                        type="button"
                        className="orphan-item"
                        onClick={() => {
                          setInspectingOrphan(orphan);
                        }}
                      >
                        <strong>{orphan.title}</strong>
                        <span className="muted">
                          {orphan.layerId} ·{" "}
                          {DELIVERABLE_TYPE_LABEL[orphan.deliverableType]}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </div>
        </aside>

        <main className="inspector">
          {inspectingOrphan ? (
            <section className="orphan-inspect">
              <div className="inspector-header">
                <div>
                  <p className="eyebrow">历史 / 未归属产物（已脱离当前蓝图）</p>
                  <h2>{inspectingOrphan.title}</h2>
                </div>
                <div className="inline-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setInspectingOrphan(null);
                    }}
                  >
                    返回主线
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || stopped}
                    onClick={() => {
                      handleReattachOrphan(inspectingOrphan);
                    }}
                  >
                    挂回塔尾
                  </button>
                </div>
              </div>
              <pre className="raw-preview">
                {inspectingOrphan.deliverable.content}
              </pre>
            </section>
          ) : activeLayer ? (
            <>
              <div className="inspector-header">
                <div className="pane-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activePane === "deliverable"}
                    className={`pane-tab${activePane === "deliverable" ? " is-active" : ""}`}
                    onClick={() => {
                      switchPane("deliverable");
                    }}
                  >
                    交付物面
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activePane === "rule"}
                    className={`pane-tab${activePane === "rule" ? " is-active" : ""}`}
                    onClick={() => {
                      switchPane("rule");
                    }}
                  >
                    规则面
                  </button>
                </div>

                <div className="inline-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      toggleFocusMode(true);
                    }}
                  >
                    聚焦预览
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy || stopped}
                    onClick={() => {
                      setShowFeedbackBox((v) => !v);
                    }}
                  >
                    留意见
                  </button>
                  {activeLayer.canConfirmConsensus ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      title={`确认达成 ${CONSENSUS_LEVEL_LABEL[activeLayer.layer.consensusLevel]} 级共识`}
                      disabled={busy || stopped}
                      onClick={handleConfirm}
                    >
                      {activeLayer.confirmActionLabel}
                    </button>
                  ) : null}
                </div>
              </div>

              {activePane === "deliverable" ? (
                <div className="deliverable-pane">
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
                        {activeLayer.signals.map((sig) => (
                          <button
                            key={sig.code}
                            type="button"
                            className="signal-pill-btn"
                            onClick={() => {
                              setShowSignalDetail((v) => !v);
                            }}
                          >
                            {sig.label} {showSignalDetail ? "▴" : "▾"}
                          </button>
                        ))}
                      </div>

                      {activeLayer.baseLinks.length > 0 ? (
                        <div className="base-lineage">
                          <span className="muted">base 血缘：</span>
                          {activeLayer.baseLinks.map((link) => (
                            <span
                              key={link.layerId}
                              className={`base-chip base-${link.status}`}
                              title={
                                link.currentHash
                                  ? `当前 ${shortHash(link.currentHash)}`
                                  : "下层无内容"
                              }
                            >
                              {link.layerName}
                              {link.status === "aligned"
                                ? " ✓"
                                : link.status === "changed"
                                  ? " ↻"
                                  : " !"}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>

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
                                上次共识时的 Prompt
                              </span>
                              <pre>{activeLayer.promptDiff.previous}</pre>
                            </div>
                            <div>
                              <span className="diff-label">
                                当前最新 Prompt
                              </span>
                              <pre>{activeLayer.promptDiff.current}</pre>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {activeLayer.evaluation ? (
                      <div
                        className={`callout ${
                          activeLayer.evaluation.recommendation === "reconfirm"
                            ? "callout-ok"
                            : "callout-warn"
                        }`}
                      >
                        <strong>
                          Supervisor 重估建议：
                          {activeLayer.evaluation.recommendation === "reconfirm"
                            ? "旧产物仍满足新前提，建议直接重确认"
                            : "前提变化影响本层产物，建议修订后再确认"}
                        </strong>
                        <p>{activeLayer.evaluation.summary}</p>
                      </div>
                    ) : null}

                    {activeLayer.openFeedback.length > 0 ? (
                      <div className="feedback-list">
                        {activeLayer.openFeedback.map((fb) => (
                          <div key={fb.id} className="feedback-item">
                            <span>
                              <strong>修订意见</strong>
                              {fb.slideIndex !== undefined
                                ? `（Slide ${fb.slideIndex + 1}）`
                                : ""}
                              ：{fb.message}
                            </span>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              disabled={busy || stopped}
                              onClick={() => {
                                void runAction(
                                  () =>
                                    client.resolveFeedback({
                                      expectedModelHash:
                                        snapshotHashRef.current,
                                      feedbackId: fb.id,
                                    }),
                                  "已标记该修订意见为已解决。",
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
                        <textarea
                          rows={2}
                          placeholder={
                            activeLayer.layer.deliverableType === "slides"
                              ? `写下针对 Slide ${slideIndex + 1} 或整层的修订意见，交由 Supervisor 处理...`
                              : "写下具体修订意见，交由 Supervisor 处理..."
                          }
                          value={feedbackDraft}
                          onChange={(event) => {
                            setFeedbackDraft(event.target.value);
                          }}
                        />
                        <div className="inline-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => {
                              setShowFeedbackBox(false);
                            }}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-small"
                            disabled={busy || stopped || !feedbackDraft.trim()}
                            onClick={handleSubmitFeedback}
                          >
                            提交意见
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </section>

                  <DeliverablePreview
                    layer={activeLayer.layer}
                    {...(activeDeliverable
                      ? { deliverable: activeDeliverable }
                      : {})}
                    slideIndex={slideIndex}
                    onSlideChange={handleSlideChange}
                    focusMode={false}
                    disabled={busy || stopped}
                    onSaveDeliverable={({ title, content }) =>
                      runAction(
                        () =>
                          client.putDeliverable({
                            expectedModelHash: snapshotHashRef.current,
                            layerId: activeLayer.layerId,
                            deliverableType: activeLayer.layer.deliverableType,
                            title,
                            content,
                            updatedBy: "director",
                          }),
                        `已保存 L${activeLayer.index + 1} 交付物并重新归约全塔状态。`,
                      )
                    }
                  />
                </div>
              ) : (
                <RulePane
                  layer={activeLayer.layer}
                  layerIndex={activeLayer.index}
                  totalLayers={snapshot.reduced.totalCount}
                  {...(snapshot.project.state.lastBlueprintChange
                    ? {
                        lastBlueprintChange:
                          snapshot.project.state.lastBlueprintChange,
                      }
                    : {})}
                  disabled={busy || stopped}
                  onSaveLayer={(nextLayer, summary) => {
                    const nextLayers = snapshot.blueprint.layers.map((item) =>
                      item.id === nextLayer.id ? nextLayer : item,
                    );
                    return runAction(
                      () =>
                        client.updateBlueprint({
                          expectedModelHash: snapshotHashRef.current,
                          layers: nextLayers,
                          actor: "director",
                          changeSummary: summary,
                        }),
                      `已更新「${nextLayer.name}」规则并触发实时归约。`,
                    );
                  }}
                />
              )}
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
