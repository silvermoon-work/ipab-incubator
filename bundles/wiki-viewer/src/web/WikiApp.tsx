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
  mountViewerSelection,
  type ViewerSelectionController,
  type McpAppHostContext,
  type ViewerRuntime,
} from "@ipab/viewer-sdk/view";
import { citationPage, isWikiCitationValid, wikiTarget } from "./citations.js";
import {
  isWikiModel,
  isWikiPageRecord,
  isWikiSearchHit,
  type WikiModel,
  type WikiPageRecord,
  type WikiSearchHit,
} from "../shared/model.js";
import {
  canGoBack,
  canGoForward,
  createNavHistory,
  nextHistoryEntry,
  previousHistoryEntry,
  pushNavHistory,
  stepNavHistory,
  type NavHistoryState,
} from "../shared/nav-history.js";
import {
  createHeadingSlugger,
  resolveWikiLink,
  searchWikiIndex,
  stripFrontmatter,
} from "../shared/wiki-index.js";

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

function badgeTone(badge: string | undefined): string {
  if (!badge) return "default";
  const upper = badge.toUpperCase();
  if (upper.startsWith("P0") || upper.includes("BLOCKER")) return "p0";
  if (upper.startsWith("P1") || upper.includes("GA")) return "p1";
  if (upper.startsWith("P2")) return "p2";
  if (upper.startsWith("P3")) return "p3";
  return "default";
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

function MarkdownView({
  page,
  knownPaths,
  onNavigate,
}: {
  readonly page: WikiPageRecord;
  readonly knownPaths: ReadonlySet<string>;
  readonly onNavigate: (path: string, fragment?: string) => void;
}) {
  const { frontmatter, body } = useMemo(
    () => stripFrontmatter(page.content),
    [page.content],
  );

  // Fresh slugger per render so heading IDs match extracted TOC IDs 1:1.
  const nextSlug = createHeadingSlugger();
  const blockTarget = (
    kind: string,
    offset: number | undefined,
    children: ReactNode,
  ) => wikiTarget(page.path, kind, String(offset ?? 0), textOf(children));

  const renderHeading = (level: 1 | 2 | 3 | 4 | 5 | 6, children: ReactNode) => {
    const id = nextSlug(textOf(children));
    const target = wikiTarget(page.path, "heading", id, textOf(children));
    switch (level) {
      case 1:
        return (
          <h1 id={id} {...target}>
            {children}
          </h1>
        );
      case 2:
        return (
          <h2 id={id} {...target}>
            {children}
          </h2>
        );
      case 3:
        return (
          <h3 id={id} {...target}>
            {children}
          </h3>
        );
      case 4:
        return (
          <h4 id={id} {...target}>
            {children}
          </h4>
        );
      case 5:
        return (
          <h5 id={id} {...target}>
            {children}
          </h5>
        );
      case 6:
        return (
          <h6 id={id} {...target}>
            {children}
          </h6>
        );
    }
  };

  return (
    <div className="wiki-prose">
      {frontmatter !== null && (
        <details
          className="wiki-frontmatter"
          {...wikiTarget(
            page.path,
            "metadata",
            "frontmatter",
            "Metadata",
            frontmatter,
          )}
        >
          <summary>Metadata</summary>
          <pre>{frontmatter}</pre>
        </details>
      )}
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => url}
        components={{
          p: ({ children, node }) => (
            <p
              {...blockTarget(
                "paragraph",
                node?.position?.start.offset,
                children,
              )}
            >
              {children}
            </p>
          ),
          blockquote: ({ children, node }) => (
            <blockquote
              {...blockTarget("quote", node?.position?.start.offset, children)}
            >
              {children}
            </blockquote>
          ),
          pre: ({ children, node }) => (
            <pre
              {...blockTarget("code", node?.position?.start.offset, children)}
            >
              {children}
            </pre>
          ),
          li: ({ children, node }) => (
            <li
              {...blockTarget(
                "list-item",
                node?.position?.start.offset,
                children,
              )}
            >
              {children}
            </li>
          ),
          h1: ({ children }) => renderHeading(1, children),
          h2: ({ children }) => renderHeading(2, children),
          h3: ({ children }) => renderHeading(3, children),
          h4: ({ children }) => renderHeading(4, children),
          h5: ({ children }) => renderHeading(5, children),
          h6: ({ children }) => renderHeading(6, children),
          table: ({ children, node }) => (
            <div
              className="wiki-table-wrap"
              {...blockTarget("table", node?.position?.start.offset, children)}
            >
              <table>{children}</table>
            </div>
          ),
          a: ({ href, children }) => {
            if (!href) {
              return <a>{children}</a>;
            }
            const internal = resolveWikiLink(page.path, href, knownPaths);
            if (internal) {
              return (
                <a
                  href={`#${internal.path}${internal.fragment ? `#${internal.fragment}` : ""}`}
                  onClick={(event) => {
                    event.preventDefault();
                    onNavigate(internal.path, internal.fragment);
                  }}
                >
                  {children}
                </a>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          img: ({ alt }) => (
            <span className="wiki-badge">
              {alt ? `Image: ${alt}` : "Image"}
            </span>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}

function CodePageView({ page }: { readonly page: WikiPageRecord }) {
  const lineCount = useMemo(
    () => page.content.split(/\r?\n/).length,
    [page.content],
  );
  return (
    <div className="wiki-code-view">
      <div className="wiki-code-header">
        <span>{page.path}</span>
        <span>
          {page.language ? `${page.language} · ` : ""}
          {String(lineCount)} lines
        </span>
      </div>
      <pre
        className="wiki-code-pre"
        {...wikiTarget(page.path, "code", "content", page.title, page.content)}
      >
        <code>{page.content}</code>
      </pre>
    </div>
  );
}

function readActivePageViewState(
  viewState: unknown,
  model: WikiModel,
): string | null {
  if (typeof viewState !== "object" || viewState === null) return null;
  const activePage = (viewState as { readonly activePage?: unknown })
    .activePage;
  if (
    typeof activePage === "string" &&
    Object.hasOwn(model.pageIndex, activePage)
  ) {
    return activePage;
  }
  return null;
}

export interface WikiAppProps {
  readonly runtime: ViewerRuntime<WikiModel>;
}

export function WikiApp({ runtime }: WikiAppProps) {
  const [sessionState, setSessionState] = useState(runtime.current);
  const sessionStateRef = useRef(sessionState);
  sessionStateRef.current = sessionState;
  const selectionRef = useRef<ViewerSelectionController | null>(null);
  const pendingCommitResolversRef = useRef<Array<() => void>>([]);
  const [, setCommitTick] = useState(0);
  const [model, setModel] = useState<WikiModel | null>(() =>
    isWikiModel(runtime.current.model) ? runtime.current.model : null,
  );
  const modelRef = useRef<WikiModel | null>(model);
  modelRef.current = model;
  const [error, setError] = useState<string>(() =>
    isWikiModel(runtime.current.model) ? "" : "Invalid wiki bundle payload.",
  );
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    detectInitialTheme(runtime.hostContext),
  );
  const [activePath, setActivePath] = useState<string>(() => {
    if (!isWikiModel(runtime.current.model)) return "";
    return (
      readActivePageViewState(
        runtime.current.meta.viewState,
        runtime.current.model,
      ) ?? runtime.current.model.home
    );
  });
  const activePathRef = useRef<string>(activePath);
  activePathRef.current = activePath;
  const [navHistory, setNavHistory] = useState<NavHistoryState>(() =>
    createNavHistory(activePath),
  );
  const lastViewStateSeqRef = useRef<number>(
    runtime.current.meta.viewStateSeq ?? 0,
  );
  const [pageCache, setPageCache] = useState<
    Readonly<Record<string, WikiPageRecord>>
  >(() =>
    isWikiModel(runtime.current.model)
      ? {
          [runtime.current.model.initialPage.path]:
            runtime.current.model.initialPage,
        }
      : {},
  );
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [pageLoadError, setPageLoadError] = useState<string>("");
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 760 : true,
  );
  const [tocOpen, setTocOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1060 : false,
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [remoteSearch, setRemoteSearch] = useState<{
    readonly query: string;
    readonly hits: readonly WikiSearchHit[];
  } | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Readonly<Record<string, boolean>>
  >(() => {
    const initial: Record<string, boolean> = {};
    if (isWikiModel(runtime.current.model)) {
      for (const group of runtime.current.model.nav) {
        initial[group.id] = group.collapsed;
      }
    }
    return initial;
  });
  const [activeHeadingId, setActiveHeadingId] = useState<string>("");
  const shellRef = useRef<HTMLDivElement | null>(null);

  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastRemoteSeqRef = useRef<number>(0);
  const navHistoryRef = useRef<NavHistoryState>(navHistory);
  navHistoryRef.current = navHistory;
  const pageCacheRef =
    useRef<Readonly<Record<string, WikiPageRecord>>>(pageCache);
  pageCacheRef.current = pageCache;

  const knownPaths = useMemo(
    () => new Set<string>(model ? Object.keys(model.pageIndex) : []),
    [model],
  );

  const activePage: WikiPageRecord | null = useMemo(() => {
    if (!model) return null;
    return pageCache[activePath] ?? null;
  }, [model, pageCache, activePath]);

  const activeSummary = useMemo(() => {
    if (!model) return null;
    return model.pageIndex[activePath] ?? model.pageIndex[model.home] ?? null;
  }, [model, activePath]);

  const tocHeadings = useMemo(
    () =>
      activePage
        ? activePage.headings.filter((h) => h.level === 2 || h.level === 3)
        : [],
    [activePage],
  );

  const trimmedQuery = searchQuery.trim();
  const instantSearchHits = useMemo(() => {
    if (!model || !trimmedQuery) return [];
    return searchWikiIndex(model, trimmedQuery, 30);
  }, [model, trimmedQuery]);

  const searchHits =
    remoteSearch !== null && remoteSearch.query === trimmedQuery
      ? remoteSearch.hits
      : instantSearchHits;

  // Debounced full-text server search across all page bodies.
  useEffect(() => {
    if (!model || !trimmedQuery) {
      setRemoteSearch(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void runtime
        .query("search_wiki", { query: trimmedQuery, limit: 30 })
        .then((result) => {
          if (cancelled) return;
          const rawHits = result.structuredContent?.hits;
          if (Array.isArray(rawHits)) {
            const validHits = rawHits.filter(isWikiSearchHit);
            setRemoteSearch({ query: trimmedQuery, hits: validHits });
          }
        })
        .catch(() => {
          // Keep instant index matches on transient search errors.
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [model, runtime, trimmedQuery]);

  // Subscribe to session model and host theme updates.
  useEffect(() => {
    const unsubState = runtime.subscribe((next) => {
      const previous = sessionStateRef.current;
      sessionStateRef.current = next;
      setSessionState(next);
      if (isWikiModel(next.model)) {
        const nextModel = next.model;
        modelRef.current = nextModel;
        setModel(nextModel);
        setError("");
        const bundleReplaced =
          next.meta.bundle.cid !== previous.meta.bundle.cid;
        const replaced =
          next.meta.revision !== previous.meta.revision || bundleReplaced;
        const nextViewStateSeq = next.meta.viewStateSeq ?? 0;
        const viewStatePath = readActivePageViewState(
          next.meta.viewState,
          nextModel,
        );
        if (replaced) {
          lastViewStateSeqRef.current = nextViewStateSeq;
          const nextPath =
            !bundleReplaced &&
            Object.hasOwn(nextModel.pageIndex, activePathRef.current)
              ? activePathRef.current
              : nextModel.home;
          const freshCache = {
            [nextModel.initialPage.path]: nextModel.initialPage,
          };
          pageCacheRef.current = freshCache;
          setPageCache(freshCache);
          setActivePath(nextPath);
          activePathRef.current = nextPath;
          if (bundleReplaced) {
            setNavHistory(createNavHistory(nextPath));
            setCollapsedGroups(
              Object.fromEntries(
                nextModel.nav.map((group) => [group.id, group.collapsed]),
              ),
            );
            lastRemoteSeqRef.current = 0;
          }
          setLoadingPath(null);
          setPageLoadError("");
          setRemoteSearch(null);
          if (nextPath !== nextModel.initialPage.path) {
            void applyPageNavigationRef.current(nextPath, {
              notifyServer: true,
              recordHistory: false,
              scroll: false,
              closeMobileSidebar: false,
            });
          }
        } else {
          setPageCache((prev) => ({
            ...prev,
            [nextModel.initialPage.path]: nextModel.initialPage,
          }));
          if (nextViewStateSeq > lastViewStateSeqRef.current) {
            lastViewStateSeqRef.current = nextViewStateSeq;
            if (viewStatePath && viewStatePath !== activePathRef.current) {
              void applyPageNavigationRef.current(viewStatePath, {
                notifyServer: false,
                recordHistory: true,
              });
            }
          }
        }
        setActivePath((prev) => {
          const resolved = Object.hasOwn(nextModel.pageIndex, prev)
            ? prev
            : nextModel.home;
          activePathRef.current = resolved;
          if (navHistoryRef.current.entries.length === 0) {
            setNavHistory(createNavHistory(resolved));
          }
          return resolved;
        });
      } else {
        setError("Invalid wiki bundle payload.");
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

  // Keep host AI Agent informed of the active page via model context.
  useEffect(() => {
    if (!model || !activePage) return;
    const summaryLines = [
      `Wiki: ${model.title}`,
      `Active page: ${activePage.title} (${activePage.path})`,
      ...(activePage.badge ? [`Badge: ${activePage.badge}`] : []),
      ...(activePage.groupTitle ? [`Section: ${activePage.groupTitle}`] : []),
      `Headings: ${
        activePage.headings
          .slice(0, 8)
          .map((h) => h.text)
          .join(" | ") || "(none)"
      }`,
      `Backlinks: ${String(activePage.backlinks.length)}`,
    ];
    void runtime
      .scheduleModelContext(
        { content: [{ type: "text", text: summaryLines.join("\n") }] },
        { debounceMs: 120 },
      )
      .catch(() => {});
  }, [runtime, model, activePage]);

  const scrollToHeading = useCallback((headingId: string) => {
    if (!headingId) return;
    const target = document.getElementById(headingId);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveHeadingId(headingId);
    }
  }, []);

  const expandGroupForPath = useCallback((targetPath: string) => {
    const currentModel = modelRef.current;
    if (!currentModel) return;
    for (const group of currentModel.nav) {
      if (group.items.some((item) => item.path === targetPath)) {
        setCollapsedGroups((prev) =>
          prev[group.id] ? { ...prev, [group.id]: false } : prev,
        );
        break;
      }
    }
  }, []);

  const waitForCommit = useCallback(
    () =>
      new Promise<void>((resolve) => {
        pendingCommitResolversRef.current.push(resolve);
        setCommitTick((tick) => tick + 1);
      }),
    [],
  );

  const applyPageNavigation = useCallback(
    (
      targetPath: string,
      options: {
        readonly fragment?: string | undefined;
        readonly restoreScrollTop?: number | undefined;
        readonly notifyServer?: boolean | undefined;
        readonly recordHistory?: boolean | undefined;
        readonly scroll?: boolean | undefined;
        readonly closeMobileSidebar?: boolean | undefined;
      } = {},
    ): Promise<void> => {
      const currentModel = modelRef.current;
      if (!currentModel || !Object.hasOwn(currentModel.pageIndex, targetPath)) {
        return Promise.resolve();
      }
      const {
        fragment,
        restoreScrollTop,
        notifyServer = true,
        recordHistory = true,
        scroll = true,
        closeMobileSidebar = true,
      } = options;
      const isSamePage = targetPath === activePathRef.current;
      const currentScrollTop = mainScrollRef.current?.scrollTop ?? 0;

      if (recordHistory) {
        setNavHistory((prev) =>
          pushNavHistory(prev, {
            path: targetPath,
            ...(fragment ? { fragment } : {}),
            currentScrollTop,
          }),
        );
      }

      const cached = pageCacheRef.current[targetPath];
      setActivePath(targetPath);
      activePathRef.current = targetPath;
      setPageLoadError("");
      expandGroupForPath(targetPath);

      if (
        closeMobileSidebar &&
        typeof window !== "undefined" &&
        window.innerWidth < 820
      ) {
        setSidebarOpen(false);
      }

      const applyScroll = () => {
        if (!scroll) return;
        if (fragment) {
          requestAnimationFrame(() => {
            scrollToHeading(fragment);
          });
        } else if (restoreScrollTop !== undefined) {
          requestAnimationFrame(() => {
            mainScrollRef.current?.scrollTo({
              top: restoreScrollTop,
              behavior: "auto",
            });
          });
          setActiveHeadingId("");
        } else if (!isSamePage && mainScrollRef.current) {
          mainScrollRef.current.scrollTo({ top: 0, behavior: "auto" });
          setActiveHeadingId("");
        }
      };

      if (cached) {
        setLoadingPath(null);
        applyScroll();
      } else {
        setLoadingPath(targetPath);
      }

      if (
        notifyServer &&
        readActivePageViewState(
          sessionStateRef.current.meta.viewState,
          currentModel,
        ) !== targetPath
      ) {
        void runtime.setViewState({ activePage: targetPath }).catch(() => {});
      }

      const toolName = notifyServer ? "navigate_page" : "read_page";
      const requestRevision = runtime.current.meta.revision;
      if (!cached || notifyServer) {
        const request = runtime
          .query(toolName, { path: targetPath })
          .then((result) => {
            if (runtime.current.meta.revision !== requestRevision) return;
            const sc = result.structuredContent;
            if (isWikiPageRecord(sc)) {
              setPageCache((prev) => ({ ...prev, [sc.path]: sc }));
              setLoadingPath((curr) => (curr === targetPath ? null : curr));
              setPageLoadError("");
              if (!cached) {
                applyScroll();
              }
            }
            const seq = sc?.activeSeq;
            if (typeof seq === "number") {
              lastRemoteSeqRef.current = Math.max(
                lastRemoteSeqRef.current,
                seq,
              );
            }
          })
          .catch((err: unknown) => {
            if (runtime.current.meta.revision !== requestRevision) return;
            setLoadingPath((curr) => (curr === targetPath ? null : curr));
            if (!cached) {
              setPageLoadError(
                err instanceof Error ? err.message : "Failed to load page.",
              );
            }
          });
        if (!cached) {
          return request;
        }
      }
      return Promise.resolve();
    },
    [expandGroupForPath, runtime, scrollToHeading],
  );

  const applyPageNavigationRef = useRef(applyPageNavigation);
  applyPageNavigationRef.current = applyPageNavigation;

  const navigateTo = useCallback(
    (targetPath: string, fragment?: string, notifyServer = true) => {
      void applyPageNavigation(targetPath, {
        fragment,
        notifyServer,
        recordHistory: true,
      });
    },
    [applyPageNavigation],
  );

  const handleFocusTarget = useCallback(
    async (locator: string) => {
      const currentModel = modelRef.current;
      const path = citationPage(locator);
      if (
        !path ||
        !currentModel ||
        !Object.hasOwn(currentModel.pageIndex, path)
      ) {
        return;
      }
      setSidebarOpen(true);
      setTocOpen(true);
      setSearchQuery("");
      expandGroupForPath(path);
      if (path !== activePathRef.current || !pageCacheRef.current[path]) {
        await applyPageNavigationRef.current(path, {
          notifyServer: true,
          recordHistory: path !== activePathRef.current,
          scroll: false,
          closeMobileSidebar: false,
        });
      }
      await waitForCommit();
    },
    [expandGroupForPath, waitForCommit],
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
          isWikiCitationValid(locator, modelRef.current),
      },
      zIndex: { overlay: 18, dock: 30 },
    });
    selectionRef.current = selection;
    return () => {
      selection.dispose();
      selectionRef.current = null;
      const resolvers = pendingCommitResolversRef.current;
      pendingCommitResolversRef.current = [];
      for (const resolve of resolvers) {
        resolve();
      }
    };
  }, [runtime]);

  useEffect(() => {
    selectionRef.current?.syncDom();
    const resolvers = pendingCommitResolversRef.current;
    if (resolvers.length > 0) {
      pendingCommitResolversRef.current = [];
      for (const resolve of resolvers) {
        resolve();
      }
    }
  });

  const stepHistory = useCallback(
    (delta: -1 | 1) => {
      const currentScrollTop = mainScrollRef.current?.scrollTop ?? 0;
      const stepped = stepNavHistory(
        navHistoryRef.current,
        delta,
        currentScrollTop,
      );
      if (!stepped.entry) return;
      setNavHistory(stepped.state);
      void applyPageNavigation(stepped.entry.path, {
        fragment: stepped.entry.fragment,
        restoreScrollTop: stepped.entry.scrollTop,
        notifyServer: true,
        recordHistory: false,
      });
    },
    [applyPageNavigation],
  );

  // Sync agent-initiated navigate_page calls from the server.
  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    const syncRemoteNavigation = async (): Promise<void> => {
      if (cancelled || document.visibilityState === "hidden") return;
      try {
        const result = await runtime.query("get_wiki_overview", {});
        const sc = result.structuredContent;
        if (!sc) return;
        const remotePath = sc.activePath;
        const remoteSeq = sc.activeSeq;
        if (
          typeof remotePath === "string" &&
          typeof remoteSeq === "number" &&
          remoteSeq > lastRemoteSeqRef.current &&
          Object.hasOwn(model.pageIndex, remotePath)
        ) {
          lastRemoteSeqRef.current = remoteSeq;
          navigateTo(remotePath, undefined, false);
        }
      } catch {
        // Ignore transient polling failures.
      }
    };

    const timer = window.setInterval(() => {
      void syncRemoteNavigation();
    }, 2500);
    const onFocus = () => {
      void syncRemoteNavigation();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [model, runtime, navigateTo]);

  // Keyboard & mouse shortcuts: Alt+Left/Right or side buttons for Back/Forward;
  // / or Ctrl/Cmd+K focuses search; Escape clears search.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (event.altKey && !event.ctrlKey && !event.metaKey && !inInput) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          stepHistory(-1);
          return;
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          stepHistory(1);
          return;
        }
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSidebarOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }
      if (event.key === "/" && !inInput) {
        event.preventDefault();
        setSidebarOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
        });
        return;
      }
      if (event.key === "Escape") {
        if (searchQuery) {
          setSearchQuery("");
        } else if (typeof window !== "undefined" && window.innerWidth < 820) {
          setTocOpen(false);
          setSidebarOpen(false);
        }
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 3) {
        event.preventDefault();
        stepHistory(-1);
      } else if (event.button === 4) {
        event.preventDefault();
        stepHistory(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [searchQuery, stepHistory]);

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  if (error) {
    return (
      <div ref={shellRef} className="wiki-shell" data-theme={theme}>
        <div className="wiki-error-banner" role="alert">
          {error}
        </div>
      </div>
    );
  }

  if (!model || !activeSummary) {
    return (
      <div ref={shellRef} className="wiki-shell" data-theme={theme}>
        <div className="wiki-status-msg" role="status">
          Loading wiki...
        </div>
      </div>
    );
  }

  const isSearching = trimmedQuery.length > 0;
  const headerGroupTitle = activePage?.groupTitle ?? activeSummary.groupTitle;
  const headerTitle = activePage?.title ?? activeSummary.title;
  const headerBadge = activePage?.badge ?? activeSummary.badge;
  const backAvailable = canGoBack(navHistory);
  const forwardAvailable = canGoForward(navHistory);
  const backEntry = previousHistoryEntry(navHistory);
  const forwardEntry = nextHistoryEntry(navHistory);
  const backTitle = backEntry
    ? `Back to ${model.pageIndex[backEntry.path]?.title ?? backEntry.path} (Alt+←)`
    : "Back (Alt+←)";
  const forwardTitle = forwardEntry
    ? `Forward to ${model.pageIndex[forwardEntry.path]?.title ?? forwardEntry.path} (Alt+→)`
    : "Forward (Alt+→)";

  return (
    <div ref={shellRef} className="wiki-shell" data-theme={theme}>
      <header className="wiki-topbar">
        <div className="wiki-topbar-left">
          <button
            type="button"
            className="wiki-btn"
            aria-pressed={sidebarOpen}
            onClick={() => {
              setSidebarOpen((prev) => !prev);
            }}
          >
            Index
          </button>
          <div className="wiki-history-group" role="group" aria-label="History">
            <button
              type="button"
              className="wiki-btn wiki-btn-icon"
              aria-label="Back"
              title={backTitle}
              disabled={!backAvailable}
              onClick={() => {
                stepHistory(-1);
              }}
            >
              ←
            </button>
            <button
              type="button"
              className="wiki-btn wiki-btn-icon"
              aria-label="Forward"
              title={forwardTitle}
              disabled={!forwardAvailable}
              onClick={() => {
                stepHistory(1);
              }}
            >
              →
            </button>
          </div>
          <nav className="wiki-breadcrumbs" aria-label="Breadcrumb">
            {headerGroupTitle && (
              <>
                <span className="wiki-crumb-group">{headerGroupTitle}</span>
                <span className="wiki-crumb-sep" aria-hidden="true">
                  /
                </span>
              </>
            )}
            <span className="wiki-crumb-current">{headerTitle}</span>
          </nav>
          {headerBadge && (
            <span className="wiki-badge" data-tone={badgeTone(headerBadge)}>
              {headerBadge}
            </span>
          )}
        </div>
        <div className="wiki-topbar-right">
          <span
            className="wiki-session-status"
            role="status"
            title={`confirmedCid: ${sessionState.meta.confirmedCid}`}
          >
            revision {sessionState.meta.revision} · dirty{" "}
            {String(sessionState.meta.dirty)} · confirmedCid{" "}
            {sessionState.meta.confirmedCid}
          </span>
          {tocHeadings.length > 0 && (
            <button
              type="button"
              className="wiki-btn"
              aria-pressed={tocOpen}
              onClick={() => {
                setTocOpen((prev) => !prev);
              }}
            >
              TOC ({String(tocHeadings.length)})
            </button>
          )}
          <button
            type="button"
            className="wiki-btn wiki-btn-ghost"
            onClick={() => {
              void runtime.close().catch(() => {});
            }}
          >
            Close
          </button>
        </div>
      </header>

      <div className="wiki-body">
        {sidebarOpen && (
          <aside className="wiki-sidebar" aria-label="Wiki Index">
            <div className="wiki-sidebar-header">
              <button
                type="button"
                className="wiki-title-btn"
                onClick={() => {
                  navigateTo(model.home);
                }}
              >
                {model.title}
              </button>
              <div className="wiki-stats-line">
                {String(model.stats.totalPages)} pages ·{" "}
                {String(model.stats.groupCount)} groups ·{" "}
                {String(model.stats.totalLinks)} links
              </div>
              <div className="wiki-search-wrap">
                <input
                  ref={searchInputRef}
                  type="search"
                  className="wiki-search-input"
                  placeholder="Search pages..."
                  aria-label="Search"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                  }}
                />
                {isSearching && (
                  <button
                    type="button"
                    className="wiki-search-clear"
                    aria-label="Clear"
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            <div className="wiki-nav-scroll">
              {isSearching ? (
                <>
                  <div className="wiki-search-meta">
                    {String(searchHits.length)}{" "}
                    {searchHits.length === 1 ? "result" : "results"}
                  </div>
                  <ul className="wiki-search-list">
                    {searchHits.map((hit) => (
                      <li key={hit.path}>
                        <button
                          type="button"
                          className="wiki-search-hit"
                          {...wikiTarget(
                            hit.path,
                            "search",
                            "result",
                            hit.title,
                            hit.snippet,
                          )}
                          data-active={hit.path === activePath}
                          onClick={() => {
                            navigateTo(hit.path);
                          }}
                        >
                          <div className="wiki-search-hit-top">
                            <span className="wiki-search-hit-title">
                              {hit.title}
                            </span>
                            {hit.badge && (
                              <span
                                className="wiki-badge"
                                data-tone={badgeTone(hit.badge)}
                              >
                                {hit.badge}
                              </span>
                            )}
                          </div>
                          <div className="wiki-search-hit-path">{hit.path}</div>
                          {hit.snippet && (
                            <div className="wiki-search-hit-snippet">
                              {hit.snippet}
                            </div>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <nav aria-label="Navigation">
                  {model.nav.map((group) => {
                    const isCollapsed = collapsedGroups[group.id] ?? false;
                    return (
                      <div key={group.id} className="wiki-nav-group">
                        <button
                          type="button"
                          className="wiki-nav-group-btn"
                          aria-expanded={!isCollapsed}
                          onClick={() => {
                            toggleGroup(group.id);
                          }}
                        >
                          <span className="wiki-nav-group-left">
                            <span
                              className="wiki-chevron"
                              data-open={!isCollapsed}
                              aria-hidden="true"
                            >
                              ▶
                            </span>
                            <span>{group.title}</span>
                          </span>
                          <span className="wiki-nav-count">
                            {String(group.items.length)}
                          </span>
                        </button>
                        {!isCollapsed && (
                          <ul className="wiki-nav-items">
                            {group.items.map((item) => (
                              <li key={item.path}>
                                <button
                                  type="button"
                                  className="wiki-nav-item-btn"
                                  {...wikiTarget(
                                    item.path,
                                    "nav",
                                    "page",
                                    item.title,
                                    item.description ?? item.title,
                                  )}
                                  data-active={item.path === activePath}
                                  title={item.description ?? item.title}
                                  onClick={() => {
                                    navigateTo(item.path);
                                  }}
                                >
                                  <span className="wiki-nav-item-label">
                                    {item.title}
                                  </span>
                                  {item.badge && (
                                    <span
                                      className="wiki-badge"
                                      data-tone={badgeTone(item.badge)}
                                    >
                                      {item.badge}
                                    </span>
                                  )}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </nav>
              )}
            </div>
          </aside>
        )}

        <main ref={mainScrollRef} className="wiki-main">
          {pageLoadError ? (
            <div className="wiki-error-banner" role="alert">
              {pageLoadError}
            </div>
          ) : !activePage || loadingPath === activePath ? (
            <div className="wiki-status-msg" role="status">
              Loading page...
            </div>
          ) : (
            <article
              className="wiki-article-wrap"
              {...wikiTarget(
                activePage.path,
                "page",
                "content",
                activePage.title,
                activePage.content,
              )}
            >
              <div className="wiki-page-meta">
                <span className="wiki-page-path">{activePage.path}</span>
                {activePage.backlinks.length > 0 && (
                  <span>
                    {String(activePage.backlinks.length)}{" "}
                    {activePage.backlinks.length === 1
                      ? "backlink"
                      : "backlinks"}
                  </span>
                )}
              </div>

              {activePage.kind === "markdown" ? (
                <MarkdownView
                  page={activePage}
                  knownPaths={knownPaths}
                  onNavigate={(path, fragment) => {
                    navigateTo(path, fragment);
                  }}
                />
              ) : (
                <CodePageView page={activePage} />
              )}

              {activePage.backlinks.length > 0 && (
                <section className="wiki-backlinks" aria-label="Backlinks">
                  <h2 className="wiki-section-heading">
                    Backlinks ({String(activePage.backlinks.length)})
                  </h2>
                  <div className="wiki-backlinks-grid">
                    {activePage.backlinks.map((ref) => (
                      <button
                        key={ref.path}
                        type="button"
                        className="wiki-backlink-card"
                        {...wikiTarget(
                          activePage.path,
                          "backlink",
                          ref.path,
                          ref.title,
                        )}
                        onClick={() => {
                          navigateTo(ref.path);
                        }}
                      >
                        <div className="wiki-backlink-top">
                          <span className="wiki-backlink-title">
                            {ref.title}
                          </span>
                          {ref.badge && (
                            <span
                              className="wiki-badge"
                              data-tone={badgeTone(ref.badge)}
                            >
                              {ref.badge}
                            </span>
                          )}
                        </div>
                        <span className="wiki-backlink-group">
                          {ref.groupTitle ?? ref.path}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {(activePage.prev !== null || activePage.next !== null) && (
                <nav className="wiki-pager" aria-label="Pagination">
                  {activePage.prev !== null && (
                    <button
                      type="button"
                      className="wiki-pager-btn"
                      data-dir="prev"
                      onClick={() => {
                        if (activePage.prev) {
                          navigateTo(activePage.prev.path);
                        }
                      }}
                    >
                      <span className="wiki-pager-dir">← Prev</span>
                      <span className="wiki-pager-title">
                        {activePage.prev.title}
                      </span>
                    </button>
                  )}
                  {activePage.next !== null && (
                    <button
                      type="button"
                      className="wiki-pager-btn"
                      data-dir="next"
                      onClick={() => {
                        if (activePage.next) {
                          navigateTo(activePage.next.path);
                        }
                      }}
                    >
                      <span className="wiki-pager-dir">Next →</span>
                      <span className="wiki-pager-title">
                        {activePage.next.title}
                      </span>
                    </button>
                  )}
                </nav>
              )}
            </article>
          )}
        </main>

        {tocOpen && (
          <aside className="wiki-toc" aria-label="TOC">
            <h2 className="wiki-section-heading">TOC</h2>
            {tocHeadings.length === 0 ? (
              <p className="wiki-toc-empty">No headings</p>
            ) : (
              <ul className="wiki-toc-list">
                {tocHeadings.map((heading) => (
                  <li key={heading.id} className="wiki-toc-item">
                    <button
                      type="button"
                      className="wiki-toc-btn"
                      {...wikiTarget(
                        activePath,
                        "toc",
                        heading.id,
                        heading.text,
                      )}
                      data-level={heading.level}
                      data-active={activeHeadingId === heading.id}
                      onClick={() => {
                        scrollToHeading(heading.id);
                      }}
                    >
                      {heading.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
