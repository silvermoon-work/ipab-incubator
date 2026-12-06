import React, {
  Component,
  Fragment,
  createElement,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type {
  BundleSnapshot,
  CraftInspection,
  CraftViewerFactory,
  CraftViewerProps,
  DerivedLevelState,
  LevelStatus,
  ViewerHostDeps,
} from "./types.js";

export type ViewerLoader = (
  viewerCid: string,
  entry: string,
) => Promise<CraftViewerFactory>;

export interface CraftAppProps {
  readonly inspection: CraftInspection;
  readonly loadViewer?: ViewerLoader;
}

const HOST_DEPS: ViewerHostDeps = {
  React,
  createElement,
  Fragment,
};

const STATUS_LABELS: Readonly<Record<LevelStatus, string>> = {
  unstarted: "未开始",
  unreached: "未到达",
  inheriting: "沿用下层",
  stale: "待翻修",
  synced: "已同步",
  error: "结构错误",
};

interface BoundaryProps {
  readonly resetKey: string;
  readonly children: ReactNode;
}

interface BoundaryState {
  readonly errorMessage: string | null;
}

class ViewerErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return {
      errorMessage:
        error instanceof Error ? error.message : "Viewer 渲染期发生未知错误",
    };
  }

  override componentDidUpdate(prevProps: BoundaryProps): void {
    if (
      prevProps.resetKey !== this.props.resetKey &&
      this.state.errorMessage !== null
    ) {
      this.setState({ errorMessage: null });
    }
  }

  override render(): ReactNode {
    if (this.state.errorMessage !== null) {
      return (
        <div role="alert" className="craft-viewer-error">
          <strong>内嵌 Viewer 渲染失败</strong>
          <p>{this.state.errorMessage}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

interface ViewerHostProps {
  readonly viewerCid: string;
  readonly viewerEntry: string;
  readonly bundle: BundleSnapshot;
  readonly mode: "content" | "sample";
  readonly level: {
    readonly id: string;
    readonly title: string;
    readonly goal: string;
  };
  readonly loadViewer?: ViewerLoader;
}

function ViewerHost(props: ViewerHostProps) {
  const { viewerCid, viewerEntry, bundle, mode, level, loadViewer } = props;
  const [state, setState] = useState<
    | { readonly kind: "idle" }
    | { readonly kind: "loading" }
    | {
        readonly kind: "ready";
        readonly ViewerComponent: ComponentType<CraftViewerProps>;
      }
    | { readonly kind: "error"; readonly message: string }
  >(loadViewer ? { kind: "loading" } : { kind: "idle" });

  useEffect(() => {
    if (!loadViewer) {
      setState({ kind: "idle" });
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    void loadViewer(viewerCid, viewerEntry)
      .then((factory) => {
        if (cancelled) return;
        if (typeof factory !== "function") {
          throw new Error(
            `Viewer (${viewerCid}) 未导出有效的工厂函数，宿主不提供隐式 Default Viewer`,
          );
        }
        const ViewerComponent = factory(HOST_DEPS);
        if (typeof ViewerComponent !== "function") {
          throw new Error(
            `Viewer (${viewerCid}) 工厂函数未返回有效的 React Component`,
          );
        }
        setState({ kind: "ready", ViewerComponent });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setState({
          kind: "error",
          message:
            cause instanceof Error ? cause.message : "加载内嵌 Viewer 失败",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [viewerCid, viewerEntry, loadViewer]);

  if (state.kind === "idle") {
    return (
      <div className="craft-viewer-placeholder">
        正在初始化内嵌 Viewer（{viewerCid.slice(0, 16)}…）
      </div>
    );
  }
  if (state.kind === "loading") {
    return (
      <div className="craft-viewer-placeholder" aria-busy="true">
        正在加载内嵌 Viewer…
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div role="alert" className="craft-viewer-error">
        <strong>无法加载内嵌 Viewer</strong>
        <p>{state.message}</p>
      </div>
    );
  }

  const ViewerComponent = state.ViewerComponent;
  const viewerProps: CraftViewerProps = {
    bundle: {
      cid: bundle.cid,
      title: bundle.title,
      description: bundle.description,
      entry: bundle.entry,
      contentType: bundle.contentType,
      files: bundle.files,
    },
    entryText: bundle.entryText,
    filesText: bundle.filesText,
    mode,
    level,
  };

  return (
    <ViewerErrorBoundary resetKey={`${viewerCid}:${bundle.cid}:${mode}`}>
      <ViewerComponent {...viewerProps} />
    </ViewerErrorBoundary>
  );
}

type LevelTab = "content" | "instructions" | "sample";

export function CraftApp({ inspection, loadViewer }: CraftAppProps) {
  const defaultLevelId =
    inspection.nextFocusLevelId ??
    inspection.levels[inspection.levels.length - 1]?.id ??
    inspection.levels[0]?.id ??
    "";

  const [selectedLevelId, setSelectedLevelId] =
    useState<string>(defaultLevelId);
  const [activeTab, setActiveTab] = useState<LevelTab>("content");
  const [showOverview, setShowOverview] = useState<boolean>(false);

  const levelMap = useMemo(() => {
    const map = new Map<string, DerivedLevelState>();
    for (const level of inspection.levels) {
      map.set(level.id, level);
    }
    return map;
  }, [inspection.levels]);

  const selectedLevel =
    levelMap.get(selectedLevelId) ?? inspection.levels[0] ?? null;

  const inheritedLevel =
    selectedLevel?.inheritedFromLevelId !== null &&
    selectedLevel?.inheritedFromLevelId !== undefined
      ? (levelMap.get(selectedLevel.inheritedFromLevelId) ?? null)
      : null;

  return (
    <div className="craft-shell">
      <header className="craft-header">
        <div className="craft-header-main">
          <h1>{inspection.title}</h1>
          <p className="craft-summary">{inspection.summary}</p>
          <div className="craft-meta">
            <span>蓝图：{inspection.blueprint.title}</span>
            <span>
              整体状态：
              {inspection.overallStatus === "all-synced"
                ? "全部同步"
                : inspection.overallStatus === "error"
                  ? "存在结构错误"
                  : "渐进迭代中"}
            </span>
            {inspection.nextFocusLevelId !== null ? (
              <span className="craft-focus-pill">
                优先迭代：{inspection.nextFocusLevelId}
              </span>
            ) : null}
          </div>
        </div>
        {inspection.blueprint.overview !== null ? (
          <button
            type="button"
            className="craft-overview-toggle"
            onClick={() => {
              setShowOverview((prev) => !prev);
            }}
          >
            {showOverview ? "收起蓝图说明" : "查看蓝图说明"}
          </button>
        ) : null}
      </header>

      {showOverview && inspection.blueprint.overview !== null ? (
        <section className="craft-overview-panel">
          <pre>{inspection.blueprint.overview}</pre>
        </section>
      ) : null}

      {inspection.extraLevelDirs.length > 0 ? (
        <div className="craft-banner craft-banner-info">
          检测到当前蓝图未声明的历史层目录：
          {inspection.extraLevelDirs.join("、")}
        </div>
      ) : null}

      <div className="craft-workspace">
        <aside className="craft-sidebar" aria-label="楼层导航">
          <h2>楼层导航（自底向上）</h2>
          <ol className="craft-level-list">
            {inspection.levels.map((level) => {
              const isSelected = selectedLevel?.id === level.id;
              const isFocus = inspection.nextFocusLevelId === level.id;
              return (
                <li key={level.id}>
                  <button
                    type="button"
                    className={`craft-level-btn${isSelected ? " is-selected" : ""}`}
                    aria-current={isSelected ? "step" : undefined}
                    onClick={() => {
                      setSelectedLevelId(level.id);
                      setActiveTab("content");
                    }}
                  >
                    <span className="craft-level-index">L{level.index}</span>
                    <span className="craft-level-title">{level.title}</span>
                    <span className={`craft-status status-${level.status}`}>
                      {STATUS_LABELS[level.status]}
                    </span>
                    {isFocus ? (
                      <span className="craft-focus-tag">优先</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </aside>

        <main className="craft-main">
          {selectedLevel === null ? (
            <p>蓝图未定义任何楼层。</p>
          ) : (
            <>
              <div className="craft-level-head">
                <div>
                  <h2>
                    L{selectedLevel.index} · {selectedLevel.title}（
                    <code>{selectedLevel.id}</code>）
                  </h2>
                  <p className="craft-goal">目标：{selectedLevel.goal}</p>
                </div>
                <div className="craft-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "content"}
                    onClick={() => {
                      setActiveTab("content");
                    }}
                  >
                    当前表达
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "instructions"}
                    onClick={() => {
                      setActiveTab("instructions");
                    }}
                  >
                    指引与技能
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "sample"}
                    onClick={() => {
                      setActiveTab("sample");
                    }}
                  >
                    Sample 示范预览
                  </button>
                </div>
              </div>

              {activeTab === "content" ? (
                <div className="craft-content-pane">
                  {selectedLevel.status === "error" ? (
                    <div
                      role="alert"
                      className="craft-banner craft-banner-error"
                    >
                      <strong>结构错误：</strong>
                      {selectedLevel.error}
                    </div>
                  ) : null}

                  {selectedLevel.status === "stale" ? (
                    <div className="craft-banner craft-banner-warn">
                      <strong>下层已变更，本层需复核翻修。</strong>
                      <div>
                        当前 base：<code>{selectedLevel.baseCid}</code>
                      </div>
                      <div>
                        期望下层壳：
                        <code>{selectedLevel.expectedBaseCid ?? "(无)"}</code>
                      </div>
                    </div>
                  ) : null}

                  {selectedLevel.status === "inheriting" &&
                  inheritedLevel !== null &&
                  inheritedLevel.content !== null ? (
                    <>
                      <div className="craft-banner craft-banner-info">
                        本层尚未形成共识，当前沿用下层「{inheritedLevel.title}
                        」表达
                        {selectedLevel.inheritedViaHardlink
                          ? "（通过整壳硬链沿用）"
                          : "（通过省略目录沿用）"}
                        。可切换至「指引与技能」或「Sample
                        示范预览」推进本层共识。
                      </div>
                      <ViewerHost
                        viewerCid={inheritedLevel.viewer.cid}
                        viewerEntry={inheritedLevel.viewer.entry}
                        bundle={inheritedLevel.content}
                        mode="content"
                        level={{
                          id: inheritedLevel.id,
                          title: inheritedLevel.title,
                          goal: inheritedLevel.goal,
                        }}
                        {...(loadViewer ? { loadViewer } : {})}
                      />
                    </>
                  ) : null}

                  {(selectedLevel.status === "unstarted" ||
                    selectedLevel.status === "unreached") && (
                    <div className="craft-banner craft-banner-info">
                      本层尚未形成共识，且下层尚无已落定表达。请先查看「指引与技能」与「Sample
                      示范预览」。
                    </div>
                  )}

                  {(selectedLevel.status === "synced" ||
                    selectedLevel.status === "stale") &&
                  selectedLevel.content !== null ? (
                    <ViewerHost
                      viewerCid={selectedLevel.viewer.cid}
                      viewerEntry={selectedLevel.viewer.entry}
                      bundle={selectedLevel.content}
                      mode="content"
                      level={{
                        id: selectedLevel.id,
                        title: selectedLevel.title,
                        goal: selectedLevel.goal,
                      }}
                      {...(loadViewer ? { loadViewer } : {})}
                    />
                  ) : null}
                </div>
              ) : null}

              {activeTab === "instructions" ? (
                <section className="craft-instructions-pane">
                  <div className="craft-section-head">
                    <h3>施工指引（instructions.md）</h3>
                    {selectedLevel.instructionsOverridden ? (
                      <span className="craft-override-badge">项目级已覆盖</span>
                    ) : null}
                  </div>
                  <pre className="craft-markdown-pre">
                    {selectedLevel.instructions}
                  </pre>
                  <h3>关联 Skills（{selectedLevel.skills.length}）</h3>
                  {selectedLevel.skills.length === 0 ? (
                    <p>本层未挂载 Skill。</p>
                  ) : (
                    <ul className="craft-skill-list">
                      {selectedLevel.skills.map((skill) => (
                        <li key={skill.name}>
                          <strong>{skill.name}</strong>（{skill.title}） ·
                          来源：
                          {skill.source === "override"
                            ? "项目覆盖"
                            : "蓝图默认"}
                          <p>{skill.description}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}

              {activeTab === "sample" ? (
                <section className="craft-sample-pane">
                  <ViewerHost
                    viewerCid={selectedLevel.viewer.cid}
                    viewerEntry={selectedLevel.viewer.entry}
                    bundle={selectedLevel.sample}
                    mode="sample"
                    level={{
                      id: selectedLevel.id,
                      title: selectedLevel.title,
                      goal: selectedLevel.goal,
                    }}
                    {...(loadViewer ? { loadViewer } : {})}
                  />
                </section>
              ) : null}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
