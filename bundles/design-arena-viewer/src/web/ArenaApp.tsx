import {
  mountViewerSelection,
  type McpAppHostContext,
  type ViewerRuntime,
} from "@ipab/viewer-sdk/view";
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  findRound,
  formatBytes,
  getJudgeLabel,
  isArenaModel,
  isProposalDocument,
  sortCandidates,
  type ArenaCandidate,
  type ArenaModel,
  type ArenaRound,
  type ProposalDocument,
} from "../shared/model.js";
import {
  candidateTarget,
  docTarget,
  isArenaCitationValid,
  judgeTarget,
  parseArenaCitation,
  scoreTarget,
} from "./citations.js";

type ArenaTab = "leaderboard" | "judges" | "docs";

function resolveTheme(
  context: McpAppHostContext,
  fallback: "light" | "dark",
): "light" | "dark" {
  if (context.theme === "dark" || context.theme === "light") {
    return context.theme;
  }
  return fallback;
}

function detectInitialTheme(context: McpAppHostContext): "light" | "dark" {
  if (context.theme === "dark" || context.theme === "light") {
    return context.theme;
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

function scoreTone(score: number, maxScore = 10): string {
  const ratio = maxScore > 0 ? score / maxScore : 0;
  if (ratio >= 0.85) return "excellent";
  if (ratio >= 0.75) return "good";
  if (ratio >= 0.65) return "fair";
  return "low";
}

function rankMedal(position: number): string {
  if (position === 1) return "#1";
  if (position === 2) return "#2";
  if (position === 3) return "#3";
  return `#${String(position)}`;
}

function textOf(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      if (isValidElement<{ children?: ReactNode }>(child)) {
        return textOf(child.props.children);
      }
      return "";
    })
    .join("");
}

function ProposalMarkdown({ doc }: { readonly doc: ProposalDocument }) {
  let headingIdx = 0;
  const heading = (level: 1 | 2 | 3 | 4, children: ReactNode) => {
    headingIdx += 1;
    const label = textOf(children);
    const attrs = docTarget(
      doc.docPath,
      "heading",
      `h-${String(headingIdx)}`,
      label,
    );
    switch (level) {
      case 1:
        return <h1 {...attrs}>{children}</h1>;
      case 2:
        return <h2 {...attrs}>{children}</h2>;
      case 3:
        return <h3 {...attrs}>{children}</h3>;
      case 4:
        return <h4 {...attrs}>{children}</h4>;
    }
  };

  return (
    <div className="arena-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => heading(1, children),
          h2: ({ children }) => heading(2, children),
          h3: ({ children }) => heading(3, children),
          h4: ({ children }) => heading(4, children),
        }}
      >
        {doc.content}
      </ReactMarkdown>
    </div>
  );
}

export function ArenaApp({
  runtime,
}: {
  readonly runtime: ViewerRuntime<ArenaModel>;
}) {
  const [model, setModel] = useState<ArenaModel | null>(() =>
    isArenaModel(runtime.current.model) ? runtime.current.model : null,
  );
  const [error, setError] = useState<string>(() =>
    isArenaModel(runtime.current.model)
      ? ""
      : "Invalid design arena bundle payload.",
  );
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    detectInitialTheme(runtime.hostContext),
  );
  const [activeRoundId, setActiveRoundId] = useState<string>(() =>
    isArenaModel(runtime.current.model)
      ? (runtime.current.model.data.rounds[0]?.id ?? "")
      : "",
  );
  const [activeTab, setActiveTab] = useState<ArenaTab>("leaderboard");
  const [activeDocPath, setActiveDocPath] = useState<string>(() =>
    isArenaModel(runtime.current.model)
      ? runtime.current.model.data.requirementsPath
      : "",
  );
  const [critiqueCandidateFilter, setCritiqueCandidateFilter] =
    useState<string>("all");
  const [critiqueJudgeFilter, setCritiqueJudgeFilter] = useState<string>("all");
  const [docCache, setDocCache] = useState<
    Readonly<Record<string, ProposalDocument>>
  >({});
  const [loadingDocPath, setLoadingDocPath] = useState<string | null>(null);
  const [docError, setDocError] = useState<string>("");
  const [, setCommitTick] = useState(0);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const modelRef = useRef<ArenaModel | null>(model);
  modelRef.current = model;
  const docCacheRef =
    useRef<Readonly<Record<string, ProposalDocument>>>(docCache);
  docCacheRef.current = docCache;
  const pendingCommitResolversRef = useRef<(() => void)[]>([]);

  useEffect(() => {
    if (pendingCommitResolversRef.current.length === 0) return;
    const resolvers = pendingCommitResolversRef.current.splice(0);
    for (const resolve of resolvers) resolve();
  });

  const waitForCommit = useCallback(
    () =>
      new Promise<void>((resolve) => {
        pendingCommitResolversRef.current.push(resolve);
        setCommitTick((tick) => tick + 1);
      }),
    [],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const unsubState = runtime.subscribe((next) => {
      if (isArenaModel(next.model)) {
        setModel(next.model);
        setError("");
        setDocCache({});
        const firstRound = next.model.data.rounds[0]?.id ?? "";
        setActiveRoundId((prev) =>
          findRound(next.model.data, prev) ? prev : firstRound,
        );
        setActiveDocPath((prev) =>
          next.model.availableDocs.includes(prev)
            ? prev
            : next.model.data.requirementsPath,
        );
      } else {
        setModel(null);
        setError("Invalid design arena bundle payload.");
      }
    });
    const unsubHost = runtime.subscribeHostContext((context) => {
      setTheme((prev) => resolveTheme(context, prev));
    });
    return () => {
      unsubState();
      unsubHost();
    };
  }, [runtime]);

  const activeRound: ArenaRound | null = useMemo(() => {
    if (!model) return null;
    return findRound(model.data, activeRoundId) ?? model.data.rounds[0] ?? null;
  }, [model, activeRoundId]);

  const sortedCandidates: readonly ArenaCandidate[] = useMemo(
    () => (activeRound ? sortCandidates(activeRound.candidates) : []),
    [activeRound],
  );

  const candidateByBlindId = useMemo(() => {
    const map = new Map<string, ArenaCandidate>();
    for (const candidate of activeRound?.candidates ?? []) {
      map.set(candidate.blindId, candidate);
    }
    return map;
  }, [activeRound]);

  const loadDocument = useCallback(
    async (docPath: string): Promise<void> => {
      if (!docPath) return;
      if (docCacheRef.current[docPath]) {
        setDocError("");
        return;
      }
      setLoadingDocPath(docPath);
      setDocError("");
      try {
        const result = await runtime.query("read_proposal", { docPath });
        const sc = result.structuredContent;
        if (isProposalDocument(sc)) {
          setDocCache((prev) => ({ ...prev, [sc.docPath]: sc }));
        } else {
          setDocError(`Unexpected proposal payload for ${docPath}.`);
        }
      } catch (err: unknown) {
        setDocError(
          err instanceof Error ? err.message : "Failed to load document.",
        );
      } finally {
        setLoadingDocPath((curr) => (curr === docPath ? null : curr));
      }
    },
    [runtime],
  );

  const openDocument = useCallback(
    (docPath: string) => {
      setActiveDocPath(docPath);
      setActiveTab("docs");
      void loadDocument(docPath);
    },
    [loadDocument],
  );

  useEffect(() => {
    if (activeTab === "docs" && activeDocPath) {
      void loadDocument(activeDocPath);
    }
  }, [activeTab, activeDocPath, loadDocument]);

  useEffect(() => {
    if (!model || !activeRound) return;
    void runtime
      .setViewState({
        activeRoundId: activeRound.id,
        activeTab,
        activeDocPath: activeDocPath || null,
      })
      .catch(() => {});
  }, [runtime, model, activeRound, activeTab, activeDocPath]);

  const handleFocusTarget = useCallback(
    async (locator: string) => {
      const parsed = parseArenaCitation(locator);
      if (!parsed) return;
      if (parsed.kind === "doc") {
        setActiveDocPath(parsed.docPath);
        setActiveTab("docs");
        await loadDocument(parsed.docPath);
        await waitForCommit();
        return;
      }
      setActiveRoundId(parsed.roundId);
      if (parsed.kind === "candidate") {
        setActiveTab("leaderboard");
      } else {
        setActiveTab("judges");
        setCritiqueCandidateFilter("all");
        setCritiqueJudgeFilter("all");
      }
      await waitForCommit();
    },
    [loadDocument, waitForCommit],
  );

  const handleFocusTargetRef = useRef(handleFocusTarget);
  handleFocusTargetRef.current = handleFocusTarget;

  useEffect(() => {
    const selection = mountViewerSelection(runtime, {
      strategy: {
        type: "dom",
        root: shellRef.current ?? document,
        onFocusTarget: (locator) => handleFocusTargetRef.current(locator),
        isTargetValid: (locator) =>
          isArenaCitationValid(locator, modelRef.current),
      },
      zIndex: { overlay: 18, dock: 30 },
    });
    return () => {
      selection.dispose();
    };
  }, [runtime]);

  if (!model || !activeRound) {
    return (
      <div className="arena-shell arena-empty" ref={shellRef}>
        <p>{error || "Loading Design Arena…"}</p>
      </div>
    );
  }

  const { data } = model;
  const winner = sortedCandidates[0];
  const topOverall = sortedCandidates.reduce<ArenaCandidate | null>(
    (best, curr) =>
      !best || curr.overallScore > best.overallScore ? curr : best,
    null,
  );
  const activeDoc = docCache[activeDocPath] ?? null;

  const filteredScores = activeRound.scores.filter((entry) => {
    if (
      critiqueCandidateFilter !== "all" &&
      entry.blindId !== critiqueCandidateFilter
    ) {
      return false;
    }
    if (critiqueJudgeFilter !== "all" && entry.judge !== critiqueJudgeFilter) {
      return false;
    }
    return true;
  });

  const roundDocPaths = new Set(activeRound.candidates.map((c) => c.docPath));
  const otherDocs = model.availableDocs.filter(
    (p) => p !== data.requirementsPath && !roundDocPaths.has(p),
  );

  return (
    <div className="arena-shell" ref={shellRef} data-theme={theme}>
      <header className="arena-header">
        <div className="arena-header-top">
          <div>
            <span className="arena-eyebrow">
              IPAB Design Arena · Blind Evaluation
            </span>
            <h1 className="arena-title">{data.title}</h1>
            {data.description && (
              <p className="arena-subtitle">{data.description}</p>
            )}
          </div>
          <div className="arena-header-actions">
            <button
              type="button"
              className="arena-btn arena-btn-ghost"
              onClick={() => {
                openDocument(data.requirementsPath);
              }}
            >
              Requirements Spec
            </button>
          </div>
        </div>

        <div className="arena-controls">
          <div
            className="arena-round-switcher"
            role="tablist"
            aria-label="Evaluation Rounds"
          >
            {data.rounds.map((round) => {
              const isActive = round.id === activeRound.id;
              return (
                <button
                  key={round.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`arena-pill ${isActive ? "active" : ""}`}
                  onClick={() => {
                    setActiveRoundId(round.id);
                    setCritiqueCandidateFilter("all");
                    setCritiqueJudgeFilter("all");
                  }}
                >
                  {round.title}
                </button>
              );
            })}
          </div>

          <nav className="arena-tabs" aria-label="View Sections">
            {(
              [
                ["leaderboard", "Leaderboard"],
                ["judges", "Judge Matrix & Heatmap"],
                ["docs", "Proposal Reader"],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                className={`arena-tab ${activeTab === tabId ? "active" : ""}`}
                onClick={() => {
                  setActiveTab(tabId);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="arena-main">
        <section className="arena-round-banner">
          <div>
            <h2>{activeRound.title}</h2>
            <p>{activeRound.description}</p>
          </div>
          <div className="arena-kpi-row">
            {winner && (
              <div className="arena-kpi">
                <span className="arena-kpi-label">Rank #1 Winner</span>
                <strong className="arena-kpi-value">
                  [{winner.blindId}] {winner.label}
                </strong>
                <span className="arena-kpi-meta">
                  Avg Rank {winner.avgRank.toFixed(2)} · Borda{" "}
                  {winner.bordaScore}/{winner.maxBorda}
                </span>
              </div>
            )}
            {topOverall && (
              <div className="arena-kpi">
                <span className="arena-kpi-label">Top Isolated Score</span>
                <strong className="arena-kpi-value">
                  {topOverall.overallScore.toFixed(2)} / 10
                </strong>
                <span className="arena-kpi-meta">
                  [{topOverall.blindId}] {topOverall.label}
                </span>
              </div>
            )}
            <div className="arena-kpi">
              <span className="arena-kpi-label">Panel & Scope</span>
              <strong className="arena-kpi-value">
                {activeRound.candidates.length} Proposals · {data.judges.length}{" "}
                Judges
              </strong>
              <span className="arena-kpi-meta">
                {activeRound.rankings.length} rankings ·{" "}
                {activeRound.scores.length} isolated reviews
              </span>
            </div>
          </div>
        </section>

        {activeTab === "leaderboard" && (
          <section className="arena-card" aria-label="Leaderboard">
            <div className="arena-card-header">
              <h3>Leaderboard & Dimension Breakdown</h3>
              <span className="arena-muted">
                Sorted by Average Rank (ascending), then Borda & Isolated
                Overall Score
              </span>
            </div>
            <div className="arena-table-wrap">
              <table className="arena-table">
                <thead>
                  <tr>
                    <th>Pos</th>
                    <th>Blind</th>
                    <th>Model / Author</th>
                    <th>Avg Rank</th>
                    <th>Borda</th>
                    <th>Overall</th>
                    <th>Dimension Averages</th>
                    <th>Doc</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedCandidates.map((candidate, index) => {
                    const pos = index + 1;
                    return (
                      <tr
                        key={candidate.blindId}
                        className={pos === 1 ? "arena-row-winner" : ""}
                        {...candidateTarget(
                          activeRound.id,
                          candidate.blindId,
                          `${activeRound.title} · #${String(pos)} [${candidate.blindId}] ${candidate.label}`,
                          `Avg Rank ${candidate.avgRank.toFixed(2)}, Borda ${String(candidate.bordaScore)}/${String(candidate.maxBorda)}, Overall ${candidate.overallScore.toFixed(2)}`,
                        )}
                      >
                        <td>
                          <span
                            className={`arena-rank-badge rank-${String(pos)}`}
                          >
                            {rankMedal(pos)}
                          </span>
                        </td>
                        <td>
                          <span className="arena-blind-chip">
                            {candidate.blindId}
                          </span>
                        </td>
                        <td>
                          <div className="arena-candidate-name">
                            <strong>{candidate.label}</strong>
                            {candidate.isAnchor && (
                              <span className="arena-anchor-badge">Anchor</span>
                            )}
                          </div>
                          <span className="arena-muted arena-small">
                            {formatBytes(candidate.bytes)}
                          </span>
                        </td>
                        <td className="arena-num">
                          <strong>{candidate.avgRank.toFixed(2)}</strong>
                        </td>
                        <td className="arena-num">
                          {candidate.bordaScore}
                          <span className="arena-muted">
                            /{candidate.maxBorda}
                          </span>
                        </td>
                        <td className="arena-num">
                          <span
                            className={`arena-score-pill tone-${scoreTone(candidate.overallScore)}`}
                          >
                            {candidate.overallScore.toFixed(2)}
                          </span>
                        </td>
                        <td>
                          <div className="arena-dim-bars">
                            {data.dimensions.map((dim) => {
                              const val =
                                candidate.dimensionAverages[dim.id] ?? 0;
                              const pct = Math.min(
                                100,
                                Math.max(0, (val / dim.maxScore) * 100),
                              );
                              return (
                                <div key={dim.id} className="arena-dim-row">
                                  <span className="arena-dim-label">
                                    {dim.label}
                                  </span>
                                  <div className="arena-bar-track">
                                    <div
                                      className={`arena-bar-fill tone-${scoreTone(val, dim.maxScore)}`}
                                      style={{ width: `${pct.toFixed(1)}%` }}
                                    />
                                  </div>
                                  <span className="arena-dim-val">
                                    {val.toFixed(2)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="arena-btn arena-btn-sm"
                            onClick={() => {
                              openDocument(candidate.docPath);
                            }}
                          >
                            Read
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {activeTab === "judges" && (
          <div className="arena-stack">
            <section
              className="arena-card"
              aria-label="Per-Judge Ranking Matrix"
            >
              <div className="arena-card-header">
                <h3>Per-Judge Ranking Matrix</h3>
                <span className="arena-muted">
                  Blind comparative ranking submitted by each judge
                </span>
              </div>
              <div className="arena-table-wrap">
                <table className="arena-table">
                  <thead>
                    <tr>
                      <th>Judge</th>
                      {sortedCandidates.map((_, idx) => (
                        <th key={idx}>Rank #{idx + 1}</th>
                      ))}
                      <th>Summary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRound.rankings.map((entry) => {
                      const judgeLabel = getJudgeLabel(data, entry.judge);
                      return (
                        <tr
                          key={entry.judge}
                          {...judgeTarget(
                            activeRound.id,
                            entry.judge,
                            `${activeRound.title} · Judge ${judgeLabel}`,
                            entry.summary,
                          )}
                        >
                          <td>
                            <strong>{judgeLabel}</strong>
                          </td>
                          {entry.ranking.map((blindId, idx) => {
                            const cand = candidateByBlindId.get(blindId);
                            return (
                              <td key={`${entry.judge}-${String(idx)}`}>
                                <div className="arena-rank-cell">
                                  <span className="arena-blind-chip">
                                    {blindId}
                                  </span>
                                  <span className="arena-small">
                                    {cand?.label ?? blindId}
                                  </span>
                                </div>
                              </td>
                            );
                          })}
                          <td className="arena-summary-cell">
                            {entry.summary}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="arena-card" aria-label="Isolated Score Heatmap">
              <div className="arena-card-header">
                <h3>Isolated Score Heatmap</h3>
                <span className="arena-muted">
                  Independent single-proposal scoring by each judge (0–10)
                </span>
              </div>
              <div className="arena-table-wrap">
                <table className="arena-table arena-heatmap-table">
                  <thead>
                    <tr>
                      <th>Candidate</th>
                      {data.judges.map((judge) => (
                        <th key={judge.id}>{judge.label}</th>
                      ))}
                      <th>Avg Overall</th>
                      {data.dimensions.map((dim) => (
                        <th key={dim.id}>{dim.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedCandidates.map((candidate) => (
                      <tr key={candidate.blindId}>
                        <td>
                          <span className="arena-blind-chip">
                            {candidate.blindId}
                          </span>{" "}
                          <strong>{candidate.label}</strong>
                        </td>
                        {data.judges.map((judge) => {
                          const scoreEntry = activeRound.scores.find(
                            (s) =>
                              s.judge === judge.id &&
                              s.blindId === candidate.blindId,
                          );
                          const val = scoreEntry?.overall;
                          return (
                            <td key={judge.id} className="arena-num">
                              {val !== undefined ? (
                                <span
                                  className={`arena-heat-cell tone-${scoreTone(val)}`}
                                  {...scoreTarget(
                                    activeRound.id,
                                    judge.id,
                                    candidate.blindId,
                                    `${judge.label} → [${candidate.blindId}] ${candidate.label}: ${val.toFixed(1)}`,
                                    scoreEntry?.comment ?? "",
                                  )}
                                >
                                  {val.toFixed(1)}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                          );
                        })}
                        <td className="arena-num">
                          <span
                            className={`arena-heat-cell tone-${scoreTone(candidate.overallScore)}`}
                          >
                            {candidate.overallScore.toFixed(2)}
                          </span>
                        </td>
                        {data.dimensions.map((dim) => {
                          const val = candidate.dimensionAverages[dim.id] ?? 0;
                          return (
                            <td key={dim.id} className="arena-num">
                              <span
                                className={`arena-heat-cell tone-${scoreTone(val, dim.maxScore)}`}
                              >
                                {val.toFixed(2)}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="arena-card" aria-label="Judge Critiques">
              <div className="arena-card-header">
                <h3>Judge Critiques</h3>
                <div className="arena-filters">
                  <label className="arena-filter">
                    <span>Candidate</span>
                    <select
                      value={critiqueCandidateFilter}
                      onChange={(e) => {
                        setCritiqueCandidateFilter(e.target.value);
                      }}
                    >
                      <option value="all">All candidates</option>
                      {sortedCandidates.map((c) => (
                        <option key={c.blindId} value={c.blindId}>
                          [{c.blindId}] {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="arena-filter">
                    <span>Judge</span>
                    <select
                      value={critiqueJudgeFilter}
                      onChange={(e) => {
                        setCritiqueJudgeFilter(e.target.value);
                      }}
                    >
                      <option value="all">All judges</option>
                      {data.judges.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              <div className="arena-critique-grid">
                {filteredScores.map((entry) => {
                  const cand = candidateByBlindId.get(entry.blindId);
                  const judgeLabel = getJudgeLabel(data, entry.judge);
                  const rankReview = activeRound.rankings.find(
                    (r) => r.judge === entry.judge,
                  )?.perDesign[entry.blindId];
                  return (
                    <article
                      key={`${entry.judge}-${entry.blindId}`}
                      className="arena-critique-card"
                      {...scoreTarget(
                        activeRound.id,
                        entry.judge,
                        entry.blindId,
                        `${judgeLabel} on [${entry.blindId}] ${cand?.label ?? entry.blindId}`,
                        entry.comment,
                      )}
                    >
                      <div className="arena-critique-head">
                        <div>
                          <span className="arena-blind-chip">
                            {entry.blindId}
                          </span>{" "}
                          <strong>{cand?.label ?? entry.blindId}</strong>
                          <span className="arena-muted arena-small">
                            {" "}
                            · Judge: {judgeLabel}
                          </span>
                        </div>
                        <div className="arena-critique-badges">
                          {rankReview && (
                            <span className="arena-rank-badge">
                              Rank #{rankReview.rank}
                            </span>
                          )}
                          <span
                            className={`arena-score-pill tone-${scoreTone(entry.overall)}`}
                          >
                            {entry.overall.toFixed(1)}
                          </span>
                        </div>
                      </div>
                      <div className="arena-dim-chips">
                        {data.dimensions.map((dim) => {
                          const score = entry.scores[dim.id];
                          return (
                            <span key={dim.id} className="arena-dim-chip">
                              {dim.label}:{" "}
                              {score !== undefined ? score.toFixed(1) : "—"}
                            </span>
                          );
                        })}
                      </div>
                      <p className="arena-critique-comment">{entry.comment}</p>
                      {rankReview && (
                        <div className="arena-sw">
                          <div>
                            <strong className="arena-sw-label good">
                              Strengths:
                            </strong>{" "}
                            {rankReview.strengths}
                          </div>
                          <div>
                            <strong className="arena-sw-label warn">
                              Weaknesses:
                            </strong>{" "}
                            {rankReview.weaknesses}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {activeTab === "docs" && (
          <section className="arena-docs-layout" aria-label="Proposal Reader">
            <aside className="arena-doc-sidebar">
              <div className="arena-doc-group">
                <h4>Shared Specification</h4>
                <button
                  type="button"
                  className={`arena-doc-item ${activeDocPath === data.requirementsPath ? "active" : ""}`}
                  onClick={() => {
                    openDocument(data.requirementsPath);
                  }}
                >
                  <span>Requirements Spec</span>
                  <span className="arena-muted arena-small">
                    {data.requirementsPath}
                  </span>
                </button>
              </div>

              <div className="arena-doc-group">
                <h4>{activeRound.title} Proposals</h4>
                {sortedCandidates.map((candidate, idx) => (
                  <button
                    key={`${activeRound.id}-${candidate.blindId}`}
                    type="button"
                    className={`arena-doc-item ${activeDocPath === candidate.docPath ? "active" : ""}`}
                    onClick={() => {
                      openDocument(candidate.docPath);
                    }}
                  >
                    <div className="arena-doc-item-top">
                      <span className="arena-blind-chip">
                        {candidate.blindId}
                      </span>
                      <strong>
                        #{idx + 1} {candidate.label}
                      </strong>
                    </div>
                    <span className="arena-muted arena-small">
                      Overall {candidate.overallScore.toFixed(2)} ·{" "}
                      {formatBytes(candidate.bytes)}
                    </span>
                  </button>
                ))}
              </div>

              {otherDocs.length > 0 && (
                <div className="arena-doc-group">
                  <h4>Other Round Proposals</h4>
                  {otherDocs.map((docPath) => (
                    <button
                      key={docPath}
                      type="button"
                      className={`arena-doc-item ${activeDocPath === docPath ? "active" : ""}`}
                      onClick={() => {
                        openDocument(docPath);
                      }}
                    >
                      <span>{docPath}</span>
                    </button>
                  ))}
                </div>
              )}
            </aside>

            <article className="arena-card arena-doc-reader">
              {loadingDocPath === activeDocPath && !activeDoc ? (
                <p className="arena-muted">Loading {activeDocPath}…</p>
              ) : docError && !activeDoc ? (
                <p className="arena-error">{docError}</p>
              ) : activeDoc ? (
                <>
                  <div className="arena-doc-header">
                    <div>
                      <span className="arena-eyebrow">
                        {activeDoc.kind === "requirements"
                          ? "Shared Requirements"
                          : "Candidate Proposal"}
                      </span>
                      <h3>{activeDoc.title}</h3>
                      <span className="arena-muted arena-small">
                        {activeDoc.docPath} · {formatBytes(activeDoc.bytes)}
                      </span>
                    </div>
                  </div>
                  <ProposalMarkdown doc={activeDoc} />
                </>
              ) : (
                <p className="arena-muted">Select a document to read.</p>
              )}
            </article>
          </section>
        )}
      </main>
    </div>
  );
}
