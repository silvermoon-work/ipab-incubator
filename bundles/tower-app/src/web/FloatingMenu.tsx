import type { DeliverablePreviewCard, FocusState } from "../shared/model.js";
import type { ReducedLayerState } from "../shared/reducer.js";
import type { TowerSnapshot } from "./api.js";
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
        <section hidden={activeTab !== "nav"} data-menu-tab="nav">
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
            Blueprint · {snapshot.blueprint.title}
          </button>
          {snapshot.reduced.layers.map((item) => {
            const card = item.currentDeliverableCid
              ? previewCards[item.currentDeliverableCid]
              : null;
            return (
              <article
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
                  L{item.index + 1} · {item.layer.name} · {item.statusLabel}
                </button>
                <p>{item.layer.prompt}</p>
                <div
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
                      src={card.thumbnail.dataUrl}
                      alt={card.title}
                      width="96"
                    />
                  ) : null}
                  <strong>{card?.title ?? item.layer.name}</strong>
                  <p>
                    {card?.description ??
                      item.currentDeliverableCid ??
                      "尚无交付物"}
                  </p>
                </div>
              </article>
            );
          })}
          {snapshot.reduced.orphanedDeliverables.map((item) => (
            <article
              key={item.layerId}
              {...citationAttrs(
                `orphan:${item.layerId}`,
                item.title,
                "archive",
                item.bundleCid ?? item.title,
              )}
            >
              <h3>{item.title}（历史产物）</h3>
              <p>{item.bundleCid}</p>
            </article>
          ))}
        </section>
        <section hidden={activeTab !== "consensus"} data-menu-tab="consensus">
          <h3>{activeLayer?.layer.name ?? snapshot.blueprint.title}</h3>
          <p>只读工作台：写入、确认共识与保存由 Agent 执行。</p>
          {snapshot.reduced.layers.map((item) => (
            <article
              key={item.layerId}
              {...citationAttrs(
                `layer:${item.layerId}:status`,
                item.layer.name,
                "status",
                item.statusLabel,
              )}
            >
              <h4>
                {item.layer.name} · {item.statusLabel}
              </h4>
              {item.signals.map((signal) => (
                <p key={signal.code}>
                  {signal.label} · {signal.detail}
                </p>
              ))}
              {item.promptDiff ? (
                <div
                  {...citationAttrs(
                    `layer:${item.layerId}:prompt-diff`,
                    "规则变更",
                    "diff",
                    item.promptDiff.current,
                  )}
                >
                  <del>{item.promptDiff.previous}</del>
                  <p>{item.promptDiff.current}</p>
                </div>
              ) : null}
              {item.baseLinks.map((base) => (
                <p
                  key={base.layerId}
                  {...citationAttrs(
                    `layer:${item.layerId}:base:${base.layerId}`,
                    base.layerName,
                    "lineage",
                    base.status,
                  )}
                >
                  {base.layerName} · {base.status} · {base.recordedCid} →{" "}
                  {base.currentCid}
                </p>
              ))}
              {item.evaluation ? (
                <p
                  {...citationAttrs(
                    `layer:${item.layerId}:evaluation`,
                    "Supervisor 建议",
                    "evaluation",
                    item.evaluation.summary,
                  )}
                >
                  {item.evaluation.summary}
                </p>
              ) : null}
              {item.openFeedback.map((feedback) => (
                <p
                  key={feedback.id}
                  {...citationAttrs(
                    `layer:${item.layerId}:feedback:${feedback.id}`,
                    "修订意见",
                    "feedback",
                    feedback.message,
                  )}
                >
                  {feedback.anchor} · {feedback.message}
                </p>
              ))}
              {item.consensusHistory.map((event, index) => (
                <p
                  key={index}
                  {...citationAttrs(
                    `layer:${item.layerId}:consensus:${String(index)}`,
                    "共识历史",
                    "consensus",
                    event.note ?? event.deliverableCid,
                  )}
                >
                  {event.at} · {event.confirmedBy} · {event.deliverableCid} ·{" "}
                  {event.note}
                </p>
              ))}
            </article>
          ))}
        </section>
        <section
          hidden={activeTab !== "session"}
          data-menu-tab="session"
          {...citationAttrs(
            "session",
            "会话状态",
            "session",
            snapshot.meta.status,
          )}
        >
          <h3>{snapshot.project.title}</h3>
          <p>视图：只读</p>
          <p>revision: {snapshot.meta.revision}</p>
          <p>dirty: {String(snapshot.meta.dirty)}</p>
          <p>confirmedCid: {snapshot.meta.confirmedCid}</p>
          <p>Bundle: {snapshot.meta.bundle.cid}</p>
          <p>App: {snapshot.appCid}</p>
          <p>状态：{snapshot.meta.status}</p>
          <button type="button" className="menu-btn" onClick={onRefresh}>
            刷新
          </button>
        </section>
      </div>
    </aside>
  );
}
