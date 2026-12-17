import { useState, type CSSProperties } from "react";
import {
  CONSENSUS_LEVEL_LABEL,
  CONSENSUS_LEVEL_SHORT,
  extractSlotFromActivePath,
  shortCid,
  type ConsensusEvent,
  type DeliverablePreviewCard,
  type FocusState,
} from "../shared/model.js";
import type {
  BaseLinkStatus,
  OrphanedDeliverable,
  ReducedLayerState,
} from "../shared/reducer.js";
import type { TowerSnapshot } from "./api.js";
import {
  APP_SOURCE_LABEL,
  type AppSourceKind,
} from "./EmbeddedSessionFrame.js";
import {
  CAPSULE_STATUS_COLORS,
  CAPSULE_STATUS_SHORT_LABEL,
} from "./FloatingCapsule.js";
import type { FloatingMenuPlacement } from "./layout.js";

export type FloatingMenuTab = "nav" | "consensus" | "session";

export interface FloatingMenuProps {
  readonly snapshot: TowerSnapshot;
  readonly focus: FocusState;
  readonly activeLayer: ReducedLayerState | undefined;
  readonly activeTab: FloatingMenuTab;
  readonly placement: FloatingMenuPlacement;
  readonly previewCards: Readonly<
    Record<string, DeliverablePreviewCard | null>
  >;
  readonly currentReadOnly: boolean;
  readonly savedCid: string | null;
  readonly stopped: boolean;
  readonly inFlightCount: number;
  readonly onChangeTab: (tab: FloatingMenuTab) => void;
  readonly onSelectBlueprint: () => void;
  readonly onSelectLayer: (layerId: string) => void;
  readonly onReattachOrphan: (orphan: OrphanedDeliverable) => void;
  readonly onConfirmConsensus: (layerId: string) => void;
  readonly onAddFeedback: (input: {
    readonly layerId: string;
    readonly message: string;
    readonly anchor?: string;
  }) => void;
  readonly onResolveFeedback: (input: {
    readonly layerId: string;
    readonly feedbackId: string;
  }) => void;
  readonly onBindDeliverable: (input: {
    readonly layerId: string;
    readonly bundleCid: string;
    readonly title?: string;
  }) => void;
  readonly onToggleReadOnly: (nextReadOnly: boolean) => void;
  readonly onRefresh: () => void;
  readonly onManualSave: () => void;
  readonly onCloseSession: () => void;
}

const CONFIRMED_BY_LABEL: Readonly<
  Record<ConsensusEvent["confirmedBy"], string>
> = {
  supervisor: "Supervisor",
  director: "Director",
  director_proxy_stakeholder: "Director（代理 Stakeholder）",
};

function baseLinkIcon(status: BaseLinkStatus["status"]): string {
  switch (status) {
    case "aligned":
      return "✓";
    case "changed":
      return "↻";
    case "missing_lower":
    case "removed_lower":
      return "!";
  }
}

function shortConfirmLabel(layer: ReducedLayerState): string {
  if (!layer.canConfirmConsensus && layer.status === "consensus") {
    return "已共识";
  }
  if (layer.layer.consensusLevel === "stakeholder") {
    return "代理确认";
  }
  if (layer.status === "needs_reevaluation") {
    return "重确认";
  }
  return "确认";
}

export function FloatingMenu({
  snapshot,
  focus,
  activeLayer,
  activeTab,
  placement,
  previewCards,
  currentReadOnly,
  savedCid,
  stopped,
  inFlightCount,
  onChangeTab,
  onSelectBlueprint,
  onSelectLayer,
  onReattachOrphan,
  onConfirmConsensus,
  onAddFeedback,
  onResolveFeedback,
  onBindDeliverable,
  onToggleReadOnly,
  onRefresh,
  onManualSave,
  onCloseSession,
}: FloatingMenuProps) {
  const [showOrphans, setShowOrphans] = useState(false);
  const [showFeedbackForm, setShowFeedbackForm] = useState(false);
  const [feedbackAnchor, setFeedbackAnchor] = useState("");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [showBindForm, setShowBindForm] = useState(false);
  const [bindCid, setBindCid] = useState("");
  const [bindTitle, setBindTitle] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  const panelStyle: CSSProperties = {
    left: `${String(placement.left)}px`,
    width: `${String(placement.width)}px`,
    maxHeight: `${String(placement.maxHeight)}px`,
    ...(placement.top !== undefined
      ? { top: `${String(placement.top)}px` }
      : {}),
    ...(placement.bottom !== undefined
      ? { bottom: `${String(placement.bottom)}px` }
      : {}),
  };

  const isBlueprintFocus = focus.target === "blueprint";
  const blueprintSlot = extractSlotFromActivePath(
    snapshot.blueprintMeta.activeBundlePath,
  );
  const activeInspection = activeLayer
    ? snapshot.inspections[activeLayer.layerId]
    : undefined;

  const focusBundleCid = isBlueprintFocus
    ? snapshot.blueprintMeta.bundleCid
    : activeLayer?.currentDeliverableCid;
  const focusAppCid = isBlueprintFocus
    ? snapshot.blueprintInspection.resolvedAppCid
    : (activeInspection?.resolvedAppCid ?? null);
  const focusAppSource: AppSourceKind = isBlueprintFocus
    ? snapshot.blueprintInspection.appSource
    : (activeInspection?.appSource ?? "swarm_default");

  const handleSubmitFeedback = () => {
    if (!activeLayer || !feedbackMessage.trim()) return;
    const anchor = feedbackAnchor.trim() || undefined;
    onAddFeedback({
      layerId: activeLayer.layerId,
      message: feedbackMessage.trim(),
      ...(anchor ? { anchor } : {}),
    });
    setFeedbackAnchor("");
    setFeedbackMessage("");
    setShowFeedbackForm(false);
  };

  const handleSubmitBind = () => {
    if (!activeLayer || !bindCid.trim()) return;
    const title = bindTitle.trim() || undefined;
    onBindDeliverable({
      layerId: activeLayer.layerId,
      bundleCid: bindCid.trim(),
      ...(title ? { title } : {}),
    });
    setBindCid("");
    setBindTitle("");
    setShowBindForm(false);
  };

  return (
    <div
      className={`floating-menu placement-${placement.placement}`}
      style={panelStyle}
      role="dialog"
      aria-label="共识之塔控制菜单"
      data-testid="floating-menu"
      data-placement={placement.placement}
      data-align={placement.align}
    >
      <div className="menu-tabs" role="tablist" aria-label="控制面板标签">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "nav"}
          className={`menu-tab ${activeTab === "nav" ? "is-active" : ""}`}
          data-testid="menu-tab-nav"
          onClick={() => {
            onChangeTab("nav");
          }}
        >
          塔导航
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "consensus"}
          className={`menu-tab ${activeTab === "consensus" ? "is-active" : ""}`}
          data-testid="menu-tab-consensus"
          onClick={() => {
            onChangeTab("consensus");
          }}
        >
          共识与意见
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "session"}
          className={`menu-tab ${activeTab === "session" ? "is-active" : ""}`}
          data-testid="menu-tab-session"
          onClick={() => {
            onChangeTab("session");
          }}
        >
          会话
        </button>
      </div>

      <div className="menu-body">
        {activeTab === "nav" ? (
          <div className="menu-pane" data-testid="menu-pane-nav">
            <button
              type="button"
              className={`nav-blueprint-card ${isBlueprintFocus ? "is-active" : ""}`}
              data-testid="nav-blueprint-entry"
              onClick={onSelectBlueprint}
            >
              <span
                className="status-dot-sm"
                style={{ backgroundColor: CAPSULE_STATUS_COLORS.blueprint }}
                aria-hidden="true"
              />
              <div className="nav-blueprint-copy">
                <strong>Blueprint · 塔结构</strong>
                <span className="muted">{snapshot.blueprint.title}</span>
              </div>
              <span className="pill pill-blueprint">
                {snapshot.reduced.totalCount} 层
              </span>
            </button>

            <ol className="menu-layer-list">
              {snapshot.reduced.layers.map((item) => {
                const selected =
                  !isBlueprintFocus && activeLayer?.layerId === item.layerId;
                const inspection = snapshot.inspections[item.layerId];
                const card = item.currentDeliverableCid
                  ? (previewCards[item.currentDeliverableCid] ??
                    inspection?.preview ??
                    null)
                  : null;
                return (
                  <li key={item.layerId}>
                    <button
                      type="button"
                      className={`nav-layer-card ${selected ? "is-active" : ""}`}
                      data-testid={`nav-layer-${item.layerId}`}
                      onClick={() => {
                        onSelectLayer(item.layerId);
                      }}
                    >
                      <div className="nav-layer-top">
                        <span className="layer-seq">L{item.index + 1}</span>
                        <span className="layer-title">{item.layer.name}</span>
                        <span className={`pill pill-${item.status}`}>
                          <span
                            className="status-dot-xs"
                            style={{
                              backgroundColor:
                                CAPSULE_STATUS_COLORS[item.status],
                            }}
                            aria-hidden="true"
                          />
                          {CAPSULE_STATUS_SHORT_LABEL[item.status]}
                        </span>
                      </div>
                      <div className="nav-layer-meta">
                        <span className="meta-tag">{item.layer.typeLabel}</span>
                        <span className="meta-tag meta-tag-level">
                          {CONSENSUS_LEVEL_SHORT[item.layer.consensusLevel]}
                        </span>
                      </div>
                      {card ? (
                        <div className="nav-layer-preview">
                          {card.thumbnail?.dataUrl ? (
                            <img
                              src={card.thumbnail.dataUrl}
                              alt={card.thumbnail.alt || card.title}
                              className="nav-preview-thumb"
                              data-testid={`nav-thumb-${item.layerId}`}
                            />
                          ) : null}
                          <p className="nav-preview-desc">
                            {card.description || card.title}
                          </p>
                        </div>
                      ) : null}
                      {item.signals.length > 0 &&
                      item.status !== "consensus" ? (
                        <div className="signal-row">
                          {item.signals.map((sig) => (
                            <span key={sig.code} className="signal-chip">
                              {sig.label}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ol>

            <div className="menu-collapse">
              <button
                type="button"
                className="collapse-toggle"
                data-testid="nav-orphans-toggle"
                onClick={() => {
                  setShowOrphans((v) => !v);
                }}
              >
                <span>
                  历史产物 ({snapshot.reduced.orphanedDeliverables.length})
                </span>
                <span>{showOrphans ? "▾" : "▸"}</span>
              </button>
              {showOrphans ? (
                snapshot.reduced.orphanedDeliverables.length === 0 ? (
                  <p className="muted empty-hint">
                    删层后封存的历史产物与共识史会保留在此。
                  </p>
                ) : (
                  <ul className="orphan-list">
                    {snapshot.reduced.orphanedDeliverables.map((orphan) => (
                      <li
                        key={orphan.layerId}
                        className="orphan-row"
                        data-testid={`orphan-item-${orphan.layerId}`}
                      >
                        <div className="orphan-copy">
                          <strong>{orphan.title}</strong>
                          <span className="muted">
                            {orphan.layerId} · 过往共识 {orphan.consensusCount}{" "}
                            次
                          </span>
                        </div>
                        <button
                          type="button"
                          className="mini-btn mini-btn-accent"
                          data-testid={`reattach-orphan-${orphan.layerId}`}
                          disabled={stopped}
                          onClick={() => {
                            onReattachOrphan(orphan);
                          }}
                        >
                          挂回
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </div>
          </div>
        ) : null}

        {activeTab === "consensus" ? (
          <div className="menu-pane" data-testid="menu-pane-consensus">
            {isBlueprintFocus || !activeLayer ? (
              <div
                className="blueprint-consensus-card"
                data-testid="consensus-blueprint-overview"
              >
                <div className="status-strip">
                  <span className="pill pill-blueprint">
                    Blueprint · 塔结构
                  </span>
                  <span className="muted">
                    {snapshot.reduced.totalCount} 层
                  </span>
                </div>
                <strong className="blueprint-title">
                  {snapshot.blueprint.title}
                </strong>
                <dl className="compact-meta-grid">
                  <dt>生效 CID</dt>
                  <dd title={snapshot.blueprintMeta.bundleCid}>
                    <code>{shortCid(snapshot.blueprintMeta.bundleCid)}</code>
                  </dd>
                  <dt>版本槽位</dt>
                  <dd>
                    <code>{blueprintSlot ?? "外部引用"}</code>
                  </dd>
                  {snapshot.project.lastBlueprintChange ? (
                    <>
                      <dt>最近变更</dt>
                      <dd>{snapshot.project.lastBlueprintChange.summary}</dd>
                    </>
                  ) : null}
                </dl>
                <p className="muted guide-tip">切至具体层以审阅共识与意见。</p>
              </div>
            ) : (
              <>
                <div className="status-strip">
                  <span className={`pill pill-${activeLayer.status}`}>
                    <span
                      className="status-dot-xs"
                      style={{
                        backgroundColor:
                          CAPSULE_STATUS_COLORS[activeLayer.status],
                      }}
                      aria-hidden="true"
                    />
                    {CAPSULE_STATUS_SHORT_LABEL[activeLayer.status]}
                  </span>
                  <span className="level-summary">
                    目标{" "}
                    <strong>
                      {CONSENSUS_LEVEL_LABEL[activeLayer.layer.consensusLevel]}
                    </strong>{" "}
                    · 已达{" "}
                    <strong>
                      {activeLayer.achievedLevel
                        ? CONSENSUS_LEVEL_LABEL[activeLayer.achievedLevel]
                        : "未达"}
                    </strong>
                  </span>
                </div>

                <div className="action-row">
                  <button
                    type="button"
                    className="menu-btn menu-btn-primary"
                    data-testid="action-confirm-consensus"
                    disabled={stopped || !activeLayer.canConfirmConsensus}
                    onClick={() => {
                      onConfirmConsensus(activeLayer.layerId);
                    }}
                  >
                    {shortConfirmLabel(activeLayer)}
                  </button>
                  <button
                    type="button"
                    className={`menu-btn ${showFeedbackForm ? "is-open" : ""}`}
                    data-testid="action-toggle-feedback"
                    disabled={stopped}
                    onClick={() => {
                      setShowFeedbackForm((v) => !v);
                      setShowBindForm(false);
                    }}
                  >
                    留意见
                  </button>
                  <button
                    type="button"
                    className={`menu-btn ${showBindForm ? "is-open" : ""}`}
                    data-testid="action-toggle-bind"
                    disabled={stopped}
                    onClick={() => {
                      setShowBindForm((v) => !v);
                      setShowFeedbackForm(false);
                    }}
                  >
                    绑定
                  </button>
                </div>

                {showFeedbackForm ? (
                  <div
                    className="inline-mini-form"
                    data-testid="inline-feedback-form"
                  >
                    <input
                      type="text"
                      placeholder="锚点（选填，如章节或视图）"
                      value={feedbackAnchor}
                      onChange={(e) => {
                        setFeedbackAnchor(e.target.value);
                      }}
                    />
                    <textarea
                      rows={2}
                      placeholder="输入修订意见…"
                      value={feedbackMessage}
                      onChange={(e) => {
                        setFeedbackMessage(e.target.value);
                      }}
                    />
                    <div className="mini-form-actions">
                      <button
                        type="button"
                        className="mini-btn mini-btn-accent"
                        data-testid="submit-feedback"
                        disabled={!feedbackMessage.trim()}
                        onClick={handleSubmitFeedback}
                      >
                        提交
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          setShowFeedbackForm(false);
                        }}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : null}

                {showBindForm ? (
                  <div
                    className="inline-mini-form"
                    data-testid="inline-bind-form"
                  >
                    <input
                      type="text"
                      placeholder="Bundle CID（如 bafy…）"
                      value={bindCid}
                      onChange={(e) => {
                        setBindCid(e.target.value);
                      }}
                    />
                    <input
                      type="text"
                      placeholder="标题（选填）"
                      value={bindTitle}
                      onChange={(e) => {
                        setBindTitle(e.target.value);
                      }}
                    />
                    <div className="mini-form-actions">
                      <button
                        type="button"
                        className="mini-btn mini-btn-accent"
                        data-testid="submit-bind-cid"
                        disabled={!bindCid.trim()}
                        onClick={handleSubmitBind}
                      >
                        绑定
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          setShowBindForm(false);
                        }}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : null}

                {activeLayer.signals.length > 0 &&
                activeLayer.status !== "consensus" ? (
                  <div
                    className="panel-section"
                    data-testid="consensus-signals"
                  >
                    <span className="section-label">重估信号</span>
                    <ul className="signal-detail-list">
                      {activeLayer.signals.map((sig) => (
                        <li key={sig.code} className="signal-detail-item">
                          <span className="signal-chip">{sig.label}</span>
                          <span>{sig.detail}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {activeLayer.promptDiff ? (
                  <div
                    className="panel-section prompt-diff-box"
                    data-testid="consensus-prompt-diff"
                  >
                    <span className="section-label">Prompt 变更对比</span>
                    <div className="diff-block diff-prev">
                      <span className="diff-tag">旧</span>
                      <p>{activeLayer.promptDiff.previous}</p>
                    </div>
                    <div className="diff-block diff-curr">
                      <span className="diff-tag">新</span>
                      <p>{activeLayer.promptDiff.current}</p>
                    </div>
                  </div>
                ) : null}

                {activeLayer.baseLinks.length > 0 ? (
                  <div
                    className="panel-section"
                    data-testid="consensus-base-links"
                  >
                    <span className="section-label">下层依赖（base）</span>
                    <div className="base-chip-row">
                      {activeLayer.baseLinks.map((link) => (
                        <span
                          key={link.layerId}
                          className={`base-chip base-${link.status}`}
                        >
                          <span aria-hidden="true">
                            {baseLinkIcon(link.status)}
                          </span>{" "}
                          {link.layerName}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {activeLayer.evaluation ? (
                  <div
                    className={`evaluation-card eval-${activeLayer.evaluation.recommendation}`}
                    data-testid="consensus-evaluation-card"
                  >
                    <div className="evaluation-head">
                      <span className="section-label">Supervisor 建议</span>
                      <span className="eval-badge">
                        {activeLayer.evaluation.recommendation === "reconfirm"
                          ? "建议重确认"
                          : "建议修订"}
                      </span>
                    </div>
                    <p>{activeLayer.evaluation.summary}</p>
                  </div>
                ) : null}

                {activeLayer.openFeedback.length > 0 ? (
                  <div
                    className="panel-section"
                    data-testid="consensus-open-feedback"
                  >
                    <span className="section-label">
                      未解决意见 ({activeLayer.openFeedback.length})
                    </span>
                    <ul className="feedback-list">
                      {activeLayer.openFeedback.map((fb) => (
                        <li key={fb.id} className="feedback-item">
                          <div className="feedback-copy">
                            {fb.anchor ? (
                              <span className="feedback-anchor">
                                {fb.anchor}
                              </span>
                            ) : null}
                            <p>{fb.message}</p>
                          </div>
                          <button
                            type="button"
                            className="mini-btn"
                            data-testid={`resolve-feedback-${fb.id}`}
                            disabled={stopped}
                            onClick={() => {
                              onResolveFeedback({
                                layerId: activeLayer.layerId,
                                feedbackId: fb.id,
                              });
                            }}
                          >
                            已解决
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="menu-collapse">
                  <button
                    type="button"
                    className="collapse-toggle"
                    data-testid="toggle-consensus-history"
                    onClick={() => {
                      setShowHistory((v) => !v);
                    }}
                  >
                    <span>
                      共识历史 ({activeLayer.consensusHistory.length})
                    </span>
                    <span>{showHistory ? "▾" : "▸"}</span>
                  </button>
                  {showHistory ? (
                    activeLayer.consensusHistory.length === 0 ? (
                      <p className="muted empty-hint">本层尚无共识事件记录。</p>
                    ) : (
                      <ol
                        className="history-timeline"
                        data-testid="consensus-history-list"
                      >
                        {[...activeLayer.consensusHistory]
                          .reverse()
                          .map((ev, idx) => (
                            <li
                              key={`${ev.at}-${String(idx)}`}
                              className="history-item"
                            >
                              <div className="history-head">
                                <strong>
                                  {CONSENSUS_LEVEL_LABEL[ev.achievedLevel]}
                                </strong>
                                <span className="muted">
                                  {CONFIRMED_BY_LABEL[ev.confirmedBy]}
                                </span>
                              </div>
                              <div className="history-meta muted">
                                <code>{shortCid(ev.deliverableCid)}</code>
                                {ev.bundleSlot ? (
                                  <span> · {ev.bundleSlot}</span>
                                ) : null}
                                <span> · {ev.at}</span>
                              </div>
                              {ev.note ? (
                                <p className="history-note">{ev.note}</p>
                              ) : null}
                            </li>
                          ))}
                      </ol>
                    )
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : null}

        {activeTab === "session" ? (
          <div className="menu-pane" data-testid="menu-pane-session">
            <div
              className="session-readonly-row"
              data-testid="session-readonly-toggle"
            >
              <div>
                <strong>画布模式</strong>
                <span className="muted block-sub">
                  {isBlueprintFocus ? "Blueprint 编辑器" : "当前交付物画布"}
                </span>
              </div>
              <div
                className="segmented-toggle"
                role="group"
                aria-label="只读切换"
              >
                <button
                  type="button"
                  className={`seg-btn ${currentReadOnly ? "is-active" : ""}`}
                  data-testid="toggle-readonly-on"
                  disabled={stopped}
                  onClick={() => {
                    onToggleReadOnly(true);
                  }}
                >
                  只读
                </button>
                <button
                  type="button"
                  className={`seg-btn ${!currentReadOnly ? "is-active" : ""}`}
                  data-testid="toggle-readonly-off"
                  disabled={stopped}
                  onClick={() => {
                    onToggleReadOnly(false);
                  }}
                >
                  可编辑
                </button>
              </div>
            </div>

            <div className="session-meta-card" data-testid="session-meta-card">
              <div className="session-project-head">
                <strong>{snapshot.project.title}</strong>
                <span className="pill pill-consensus">
                  {snapshot.reduced.consensusCount}/
                  {snapshot.reduced.totalCount} 已共识
                </span>
              </div>
              <dl className="compact-meta-grid">
                <dt>Checkpoint</dt>
                <dd title={savedCid ?? undefined}>
                  <code>{savedCid ? shortCid(savedCid) : "未保存"}</code>
                  <span className="muted">
                    {" "}
                    · rev {snapshot.meta.revision}
                    {snapshot.meta.dirty ? " · 未落盘" : ""}
                  </span>
                </dd>
                <dt>当前 Bundle</dt>
                <dd title={focusBundleCid}>
                  <code>
                    {focusBundleCid ? shortCid(focusBundleCid) : "未绑定"}
                  </code>
                </dd>
                <dt>当前 App</dt>
                <dd title={focusAppCid ?? undefined}>
                  <code>
                    {focusAppCid ? shortCid(focusAppCid) : "Swarm 默认"}
                  </code>
                  <span className="source-pill">
                    {APP_SOURCE_LABEL[focusAppSource]}
                  </span>
                </dd>
              </dl>
            </div>

            <div className="session-actions">
              <button
                type="button"
                className="menu-btn"
                data-testid="session-action-refresh"
                disabled={stopped || inFlightCount > 0}
                onClick={onRefresh}
              >
                刷新
              </button>
              <button
                type="button"
                className={`menu-btn ${snapshot.meta.dirty ? "menu-btn-primary" : ""}`}
                data-testid="session-action-save"
                disabled={stopped || inFlightCount > 0}
                onClick={onManualSave}
              >
                保存
              </button>
              <button
                type="button"
                className="menu-btn menu-btn-danger"
                data-testid="session-action-close"
                onClick={onCloseSession}
              >
                关闭
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
