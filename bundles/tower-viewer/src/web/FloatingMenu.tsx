import type { DeliverablePreviewCard, FocusState } from "../shared/model.js";
import type { ReducedLayerState } from "../shared/reducer.js";
import type { TowerSnapshot } from "./api.js";
import { CAPSULE_STATUS_COLORS } from "./FloatingCapsule.js";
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
  readonly onChangeTab: (tab: FloatingMenuTab) => void;
  readonly onSelectBlueprint: () => void;
  readonly onSelectLayer: (layerId: string) => void;
  readonly onRefresh: () => void;
}

export function citationAttrs(
  locator: string,
  label: string,
  kind: string,
  excerpt: string,
) {
  return {
    "data-ipab-target": locator,
    "data-ipab-label": label,
    "data-ipab-kind": kind,
    "data-ipab-excerpt": excerpt,
    tabIndex: -1,
  };
}

export function FloatingMenu({
  snapshot,
  focus,
  activeLayer,
  activeTab,
  placement,
  previewCards,
  onChangeTab,
  onSelectBlueprint,
  onSelectLayer,
  onRefresh,
}: FloatingMenuProps) {
  return (
    <aside
      className="floating-menu"
      data-testid="floating-menu"
      role="dialog"
      aria-label="共识之塔"
      style={{
        left: placement.left,
        top: placement.top,
        bottom: placement.bottom,
        width: placement.width,
        maxHeight: placement.maxHeight,
      }}
    >
      <div className="menu-tabs" role="tablist">
        {(["nav", "consensus", "session"] as const).map((tab, index) => (
          <button
            key={tab}
            type="button"
            className={`menu-tab ${activeTab === tab ? "is-active" : ""}`}
            role="tab"
            aria-selected={activeTab === tab}
            onClick={() => {
              onChangeTab(tab);
            }}
          >
            {["塔导航", "共识与意见", "会话"][index]}
          </button>
        ))}
      </div>
      <div className="menu-body">
        <section
          className="menu-pane"
          hidden={activeTab !== "nav"}
          data-menu-tab="nav"
        >
          <button
            type="button"
            className={`nav-blueprint-card ${focus.target === "blueprint" ? "is-active" : ""}`}
            onClick={onSelectBlueprint}
            aria-current={focus.target === "blueprint"}
            {...citationAttrs(
              "blueprint",
              snapshot.blueprint.title,
              "blueprint",
              snapshot.blueprint.description ?? snapshot.blueprint.title,
            )}
          >
            <span
              className="status-dot-sm"
              style={{ backgroundColor: CAPSULE_STATUS_COLORS.blueprint }}
              aria-hidden="true"
            />
            <span className="nav-blueprint-copy">
              <strong>Blueprint · 塔结构</strong>
              <span className="muted">{snapshot.blueprint.title}</span>
            </span>
            <span className="pill pill-blueprint">
              {snapshot.reduced.totalCount} 层
            </span>
          </button>
          <ul className="menu-layer-list">
            {snapshot.reduced.layers.map((item) => {
              const card = item.currentDeliverableCid
                ? previewCards[item.currentDeliverableCid]
                : null;
              const statusColor = CAPSULE_STATUS_COLORS[item.status];
              return (
                <li
                  key={item.layerId}
                  {...citationAttrs(
                    `layer:${item.layerId}`,
                    item.layer.name,
                    "layer",
                    item.layer.prompt,
                  )}
                >
                  <button
                    type="button"
                    className={`nav-layer-card ${focus.layerId === item.layerId ? "is-active" : ""}`}
                    aria-current={focus.layerId === item.layerId}
                    onClick={() => {
                      onSelectLayer(item.layerId);
                    }}
                  >
                    <div className="nav-layer-top">
                      <span className="layer-seq">L{item.index + 1}</span>
                      <span className="sr-only"> · </span>
                      <span className="layer-title">{item.layer.name}</span>
                      <span className={`pill pill-${item.status}`}>
                        <span
                          className="status-dot-xs"
                          style={{ backgroundColor: statusColor }}
                          aria-hidden="true"
                        />
                        {item.statusLabel}
                      </span>
                    </div>
                    <div className="nav-layer-meta">
                      <span className="meta-tag">{item.layer.typeLabel}</span>
                      <span className="meta-tag meta-tag-level">
                        {item.layer.consensusLevel}
                      </span>
                    </div>
                    <div
                      className="nav-layer-preview"
                      {...citationAttrs(
                        `layer:${item.layerId}:card`,
                        card?.title ?? item.layer.name,
                        "card",
                        card?.description ??
                          item.currentDeliverableCid ??
                          "尚无交付物",
                      )}
                    >
                      {card?.thumbnail ? (
                        <img
                          className="nav-preview-thumb"
                          src={card.thumbnail.dataUrl}
                          alt={card.title}
                        />
                      ) : null}
                      <p className="nav-preview-desc">
                        {card?.description ??
                          (item.currentDeliverableCid
                            ? item.layer.prompt
                            : "尚无交付物")}
                      </p>
                    </div>
                    {item.signals.length > 0 ? (
                      <div className="signal-row">
                        {item.signals.map((signal) => (
                          <span key={signal.code} className="signal-chip">
                            {signal.label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {snapshot.reduced.orphanedDeliverables.length > 0 ? (
            <div className="menu-collapse">
              <div className="section-label">
                历史产物（{snapshot.reduced.orphanedDeliverables.length}）
              </div>
              <ul className="orphan-list">
                {snapshot.reduced.orphanedDeliverables.map((item) => (
                  <li
                    key={item.layerId}
                    className="orphan-row"
                    {...citationAttrs(
                      `orphan:${item.layerId}`,
                      item.title,
                      "archive",
                      item.bundleCid ?? item.title,
                    )}
                  >
                    <div className="orphan-copy">
                      <strong>{item.title}</strong>
                      <span className="muted code-sub">{item.bundleCid}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
        <section
          className="menu-pane"
          hidden={activeTab !== "consensus"}
          data-menu-tab="consensus"
        >
          <p className="guide-tip muted">
            只读工作台：当前焦点为{" "}
            <strong>
              {activeLayer?.layer.name ?? snapshot.blueprint.title}
            </strong>
            ，写入、确认共识与保存由 Agent 执行。
          </p>
          {snapshot.reduced.layers.map((item) => {
            const statusColor = CAPSULE_STATUS_COLORS[item.status];
            return (
              <article
                key={item.layerId}
                className="session-meta-card"
                {...citationAttrs(
                  `layer:${item.layerId}:status`,
                  item.layer.name,
                  "status",
                  item.statusLabel,
                )}
              >
                <div className="status-strip">
                  <strong>
                    L{item.index + 1} · {item.layer.name}
                  </strong>
                  <span className={`pill pill-${item.status}`}>
                    <span
                      className="status-dot-xs"
                      style={{ backgroundColor: statusColor }}
                      aria-hidden="true"
                    />
                    {item.statusLabel}
                  </span>
                </div>
                {item.signals.length > 0 ? (
                  <ul className="signal-detail-list">
                    {item.signals.map((signal) => (
                      <li key={signal.code} className="signal-detail-item">
                        <strong>{signal.label}</strong>
                        <span className="muted">{signal.detail}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {item.promptDiff ? (
                  <div
                    className="panel-section prompt-diff-box"
                    {...citationAttrs(
                      `layer:${item.layerId}:prompt-diff`,
                      "规则变更",
                      "diff",
                      item.promptDiff.current,
                    )}
                  >
                    <span className="section-label">规则变更</span>
                    <div className="diff-block diff-prev">
                      <span className="diff-tag">旧</span>
                      <p>
                        <del>{item.promptDiff.previous}</del>
                      </p>
                    </div>
                    <div className="diff-block diff-curr">
                      <span className="diff-tag">新</span>
                      <p>{item.promptDiff.current}</p>
                    </div>
                  </div>
                ) : null}
                {item.baseLinks.length > 0 ? (
                  <div className="panel-section">
                    <span className="section-label">下层依赖基线</span>
                    <div className="base-chip-row">
                      {item.baseLinks.map((base) => (
                        <span
                          key={base.layerId}
                          className={`base-chip base-${base.status}`}
                          {...citationAttrs(
                            `layer:${item.layerId}:base:${base.layerId}`,
                            base.layerName,
                            "lineage",
                            base.status,
                          )}
                        >
                          {base.layerName} · {base.status}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {item.evaluation ? (
                  <div
                    className={`evaluation-card eval-${item.evaluation.recommendation}`}
                    {...citationAttrs(
                      `layer:${item.layerId}:evaluation`,
                      "Supervisor 建议",
                      "evaluation",
                      item.evaluation.summary,
                    )}
                  >
                    <div className="evaluation-head">
                      <strong>Supervisor 建议</strong>
                      <span className="eval-badge">
                        {item.evaluation.recommendation}
                      </span>
                    </div>
                    <p>{item.evaluation.summary}</p>
                  </div>
                ) : null}
                {item.openFeedback.length > 0 ? (
                  <div className="panel-section">
                    <span className="section-label">
                      待处理意见（{item.openFeedback.length}）
                    </span>
                    <ul className="feedback-list">
                      {item.openFeedback.map((feedback) => (
                        <li
                          key={feedback.id}
                          className="feedback-item"
                          {...citationAttrs(
                            `layer:${item.layerId}:feedback:${feedback.id}`,
                            "修订意见",
                            "feedback",
                            feedback.message,
                          )}
                        >
                          <div className="feedback-copy">
                            {feedback.anchor ? (
                              <span className="feedback-anchor">
                                {feedback.anchor}
                              </span>
                            ) : null}
                            <p>{feedback.message}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {item.consensusHistory.length > 0 ? (
                  <div className="panel-section">
                    <span className="section-label">
                      共识历史（{item.consensusHistory.length}）
                    </span>
                    <ul className="history-timeline">
                      {item.consensusHistory.map((event, index) => (
                        <li
                          key={index}
                          className="history-item"
                          {...citationAttrs(
                            `layer:${item.layerId}:consensus:${String(index)}`,
                            "共识历史",
                            "consensus",
                            event.note ?? event.deliverableCid,
                          )}
                        >
                          <div className="history-head">
                            <strong>{event.confirmedBy}</strong>
                            <span className="muted">{event.at}</span>
                          </div>
                          <div className="history-meta muted code-sub">
                            {event.deliverableCid}
                          </div>
                          {event.note ? (
                            <p className="history-note">{event.note}</p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
        <section
          className="menu-pane"
          hidden={activeTab !== "session"}
          data-menu-tab="session"
          {...citationAttrs(
            "session",
            "会话状态",
            "session",
            snapshot.meta.status,
          )}
        >
          <div className="session-readonly-row">
            <div>
              <strong>{snapshot.project.title}</strong>
              <span className="muted block-sub">只读工作台 · 状态同步</span>
            </div>
            <span className="pill pill-blueprint">{snapshot.meta.status}</span>
          </div>
          <div className="session-meta-card">
            <dl className="compact-meta-grid">
              <dt>revision: </dt>
              <dd>{snapshot.meta.revision}</dd>
              <dt>dirty: </dt>
              <dd>{String(snapshot.meta.dirty)}</dd>
              <dt>confirmedCid: </dt>
              <dd className="code-sub">{snapshot.meta.confirmedCid}</dd>
              <dt>Bundle</dt>
              <dd className="code-sub">{snapshot.meta.bundle.cid}</dd>
              <dt>App</dt>
              <dd className="code-sub">{snapshot.appCid ?? "—"}</dd>
            </dl>
          </div>
          <div className="session-actions">
            <button type="button" className="menu-btn" onClick={onRefresh}>
              刷新
            </button>
          </div>
        </section>
      </div>
    </aside>
  );
}
