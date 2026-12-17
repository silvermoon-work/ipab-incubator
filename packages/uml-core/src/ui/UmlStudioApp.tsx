import {
  mountViewerSelection,
  extractDomSelectionTarget,
  formatSelectionModelContext,
  type ViewerRuntime,
  type ViewerSelectionController,
  type ViewerSelectionItem,
} from "@ipab/viewer-sdk/view";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  buildSelectionModelContext,
  type CrossViewLink,
  type UmlSelection,
} from "../context/selection-context.js";
import { exportSvg } from "../export/svg.js";
import type { UmlDocument } from "../schema.js";
import {
  createTranslator,
  resolveLocale,
  UmlI18nProvider,
  type UmlLocale,
} from "./i18n.js";
import {
  CloseIcon,
  ExportSvgIcon,
  GlobeIcon,
  MermaidExportIcon,
  PanelLeftIcon,
  PanelRightIcon,
  SequenceViewIcon,
  StateViewIcon,
} from "./icons.js";
import { InspectorPanel } from "./InspectorPanel.js";
import { MermaidDialog } from "./MermaidDialog.js";
import { SequenceDiagramCanvas } from "./SequenceDiagramCanvas.js";
import { StateDiagramCanvas } from "./StateDiagramCanvas.js";
import {
  citationAttributes,
  getViewTargets,
  viewLocator,
} from "./citations.js";

export interface UmlStudioAppProps {
  runtime: ViewerRuntime<UmlDocument>;
}

export function UmlStudioApp({ runtime }: UmlStudioAppProps): ReactElement {
  const [viewState, setViewState] = useState(() => runtime.current);
  const [hostContext, setHostContext] = useState(() => runtime.hostContext);
  const [activeViewId, setActiveViewId] = useState(
    () => runtime.current.model.views[0]?.id ?? "",
  );
  const [selection, setSelection] = useState<UmlSelection | null>(null);
  const [showMermaid, setShowMermaid] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [localeOverride, setLocaleOverride] = useState<UmlLocale | null>(null);
  const [citationItems, setCitationItems] = useState<
    readonly ViewerSelectionItem[]
  >([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const regionStart = useRef<{ element: Element; x: number; y: number } | null>(
    null,
  );
  const suppressRegionClick = useRef(false);
  const citations = useRef<ViewerSelectionController | null>(null);
  const lastDirective = useRef<{ cid: string; seq: number } | null>(null);
  const locale = localeOverride ?? resolveLocale(hostContext.locale);
  const t = useMemo(() => createTranslator(locale), [locale]);
  const doc = viewState.model;
  const activeView =
    doc.views.find((view) => view.id === activeViewId) ?? doc.views[0];

  useEffect(() => {
    const unsubscribe = runtime.subscribe(setViewState);
    const unsubscribeHost = runtime.subscribeHostContext(setHostContext);
    return () => {
      unsubscribe();
      unsubscribeHost();
    };
  }, [runtime]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const suppressClick = (event: Event): void => {
      if (!suppressRegionClick.current) return;
      suppressRegionClick.current = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    root.addEventListener("click", suppressClick, true);
    const controller = mountViewerSelection(runtime, {
      strategy: { type: "dom", root, onSelectionsChange: setCitationItems },
      zIndex: { overlay: 40, dock: 60 },
      formatContext(snapshot) {
        const current = runtime.current.model;
        const viewId = root.dataset.activeView;
        const selected = snapshot.items.at(-1);
        const view = current.views.find((item) =>
          getViewTargets(current, item).some(
            (target) => target.locator === selected?.locator,
          ),
        );
        const selectedTarget =
          view &&
          getViewTargets(current, view).find(
            (target) => target.locator === selected?.locator,
          );
        const context = buildSelectionModelContext(
          current,
          view?.id ?? viewId ?? "",
          selectedTarget?.selection ?? null,
        );
        const citationContext = formatSelectionModelContext(snapshot);
        return {
          content: [
            ...(context.content ?? []),
            ...(citationContext?.content ?? []),
          ],
          structuredContent: {
            ...context.structuredContent,
            citations: snapshot,
          },
        };
      },
    });
    const observer = new MutationObserver(() => {
      controller.syncDom();
    });
    observer.observe(root, { childList: true, subtree: true });
    citations.current = controller;
    return () => {
      observer.disconnect();
      root.removeEventListener("click", suppressClick, true);
      controller.dispose();
      citations.current = null;
      lastDirective.current = null;
    };
  }, [runtime]);

  // All view targets stay in the navigator so off-screen citations survive
  // DOM synchronization while their canvas is being brought into view.
  useEffect(() => {
    const directive = viewState.meta.citations;
    const previous = lastDirective.current;
    if (
      !directive ||
      (previous?.cid === viewState.meta.bundle.cid &&
        previous.seq >= directive.seq)
    )
      return;
    lastDirective.current = {
      cid: viewState.meta.bundle.cid,
      seq: directive.seq,
    };
    const focus =
      typeof directive.focus === "number"
        ? citations.current
            ?.getSnapshot()
            .items.find((item) => item.ref === directive.focus)?.locator
        : (directive.focus ??
          (directive.scroll !== false
            ? directive.citations?.[0]?.locator
            : undefined));
    if (!focus) return;
    for (const view of doc.views) {
      const target = getViewTargets(doc, view).find(
        (item) => item.locator === focus,
      );
      if (focus !== viewLocator(view.id) && !target) continue;
      setActiveViewId(view.id);
      setLeftCollapsed(false);
      if (target) {
        setSelection(target.selection);
        setRightCollapsed(false);
      } else {
        setSelection(null);
      }
      break;
    }
  }, [doc, viewState.meta]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const locators = new Set(citationItems.map((item) => item.locator));
    for (const element of root.querySelectorAll<HTMLElement>(
      "[data-ipab-target]",
    )) {
      element.dataset.cited = String(
        locators.has(element.dataset.ipabTarget ?? ""),
      );
      if (
        selection &&
        element.dataset.umlId === selection.elementId &&
        element.closest("main")
      ) {
        element.focus({ preventScroll: true });
        if (viewState.meta.citations?.scroll !== false) {
          element.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }
    }
    citations.current?.syncDom();
  }, [
    viewState,
    activeView,
    selection,
    leftCollapsed,
    rightCollapsed,
    locale,
    citationItems,
  ]);

  const jump = (link: CrossViewLink): void => {
    setActiveViewId(link.targetViewId);
    setSelection({
      elementKind: link.targetElementKind,
      elementId: link.targetElementId,
    });
  };
  const switchView = (id: string): void => {
    setActiveViewId(id);
    setSelection(null);
  };
  const handleExportSvg = (): void => {
    if (!activeView) return;
    const result = exportSvg(doc, { viewId: activeView.id });
    const url = URL.createObjectURL(
      new Blob([result.svg], { type: "image/svg+xml" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${activeView.id}.svg`;
    anchor.click();
    URL.revokeObjectURL(url);
    setStatusBanner({
      kind: "info",
      text: t("status.exportedSvg", {
        width: result.width,
        height: result.height,
        count: result.exportedElementIds.length,
      }),
    });
  };
  return (
    <UmlI18nProvider locale={locale}>
      <div
        ref={rootRef}
        className="uml-studio"
        data-theme={hostContext.theme === "dark" ? "dark" : "light"}
        data-mode="viewer"
        data-locale={locale}
        data-active-view={activeView?.id}
      >
        <header className="uml-toolbar">
          <div className="uml-toolbar-group" data-toolbar-section="identity">
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-expanded={!leftCollapsed}
              aria-controls="uml-sidebar-pane"
              aria-label={
                leftCollapsed ? t("pane.showLeft") : t("pane.hideLeft")
              }
              onClick={() => {
                setLeftCollapsed(!leftCollapsed);
              }}
            >
              <PanelLeftIcon />
            </button>
            <div className="uml-brand">
              <span>{t("brand.title")}</span>
              <span className="uml-brand-doc">{doc.title}</span>
            </div>
            <span className="uml-badge">{t("mode.viewer")}</span>
            <span className="uml-badge uml-badge--mono" data-session-status>
              revision: {viewState.meta.revision} · dirty:{" "}
              {String(viewState.meta.dirty)} · confirmedCid:{" "}
              {viewState.meta.confirmedCid}
            </span>
          </div>
          <nav className="uml-tabs" role="tablist" aria-label={t("nav.views")}>
            {doc.views.map((view) => (
              <button
                key={view.id}
                type="button"
                role="tab"
                className="uml-tab"
                aria-selected={view.id === activeView?.id}
                onClick={() => {
                  switchView(view.id);
                }}
              >
                {view.kind === "state" ? (
                  <StateViewIcon size={14} />
                ) : (
                  <SequenceViewIcon size={14} />
                )}
                <span>{view.title}</span>
              </button>
            ))}
          </nav>
          <div className="uml-toolbar-group" data-toolbar-section="actions">
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              disabled={!activeView}
              aria-label={t("action.exportMermaid")}
              onClick={() => {
                setShowMermaid(true);
              }}
            >
              <MermaidExportIcon />
            </button>
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              disabled={!activeView}
              aria-label={t("action.exportSvg")}
              onClick={handleExportSvg}
            >
              <ExportSvgIcon />
            </button>
            <button
              type="button"
              className="uml-btn uml-btn--locale"
              aria-label={t("action.switchLocale")}
              onClick={() => {
                setLocaleOverride(locale === "en" ? "zh-CN" : "en");
              }}
            >
              <GlobeIcon size={14} />
              {t("action.localeBadge")}
            </button>
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-expanded={!rightCollapsed}
              aria-controls="uml-inspector-pane"
              aria-label={
                rightCollapsed ? t("pane.showRight") : t("pane.hideRight")
              }
              onClick={() => {
                setRightCollapsed(!rightCollapsed);
              }}
            >
              <PanelRightIcon />
            </button>
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-label={t("action.close")}
              onClick={() => {
                void runtime.close().catch((error: unknown) => {
                  setStatusBanner({
                    kind: "error",
                    text:
                      error instanceof Error
                        ? error.message
                        : t("status.closeFailed"),
                  });
                });
              }}
            >
              <CloseIcon />
            </button>
          </div>
        </header>
        {statusBanner && (
          <div
            className={`uml-banner uml-banner--${statusBanner.kind}`}
            role={statusBanner.kind === "error" ? "alert" : "status"}
          >
            {statusBanner.text}
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-label={t("action.dismiss")}
              onClick={() => {
                setStatusBanner(null);
              }}
            >
              <CloseIcon />
            </button>
          </div>
        )}
        <div
          className="uml-body"
          data-left-collapsed={String(leftCollapsed)}
          data-right-collapsed={String(rightCollapsed)}
        >
          <main
            className="uml-canvas-stage"
            title={t("citation.regionHint")}
            onPointerDownCapture={(event) => {
              suppressRegionClick.current = false;
              if (
                !event.shiftKey ||
                event.button !== 0 ||
                !(event.target instanceof Element)
              )
                return;
              const element = event.target.closest("[data-ipab-target]");
              if (!element) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              regionStart.current = {
                element,
                x: event.clientX,
                y: event.clientY,
              };
            }}
            onPointerUpCapture={(event) => {
              const start = regionStart.current;
              regionStart.current = null;
              if (!start) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.releasePointerCapture(event.pointerId);
              const target = extractDomSelectionTarget(start.element);
              const rect = start.element.getBoundingClientRect();
              if (!target || rect.width <= 0 || rect.height <= 0) return;
              const clamp = (value: number): number =>
                Math.max(0, Math.min(1, value));
              const x1 = clamp((start.x - rect.left) / rect.width);
              const y1 = clamp((start.y - rect.top) / rect.height);
              const x2 = clamp((event.clientX - rect.left) / rect.width);
              const y2 = clamp((event.clientY - rect.top) / rect.height);
              if (x1 === x2 || y1 === y2) return;
              suppressRegionClick.current = true;
              citations.current?.addTarget({
                ...target,
                region: {
                  x: Math.min(x1, x2),
                  y: Math.min(y1, y2),
                  width: Math.abs(x2 - x1),
                  height: Math.abs(y2 - y1),
                  unit: "ratio",
                },
              });
              citations.current?.setExpanded(true);
            }}
            onPointerCancel={() => {
              regionStart.current = null;
            }}
          >
            {!activeView ? (
              <div className="uml-empty-canvas">{t("canvas.noViews")}</div>
            ) : activeView.kind === "state" ? (
              <StateDiagramCanvas
                key={activeView.id}
                document={doc}
                view={activeView}
                selection={selection}
                onSelect={setSelection}
                focusSelection={viewState.meta.citations?.scroll !== false}
              />
            ) : (
              <SequenceDiagramCanvas
                key={activeView.id}
                document={doc}
                view={activeView}
                selection={selection}
                onSelect={setSelection}
                onJumpCrossView={jump}
              />
            )}
          </main>
          <aside
            id="uml-sidebar-pane"
            className="uml-sidebar"
            aria-label={t("nav.navigator")}
            data-collapsed={String(leftCollapsed)}
            aria-hidden={leftCollapsed || undefined}
          >
            <strong>{t("nav.explorer")}</strong>
            {doc.views.map((view) => (
              <details
                key={view.id}
                open={view.id === activeView?.id}
                className="uml-collapsible"
              >
                <summary
                  onClick={(event) => {
                    event.preventDefault();
                    switchView(view.id);
                  }}
                  {...citationAttributes({
                    locator: viewLocator(view.id),
                    label: view.title,
                    kind: view.kind,
                  })}
                >
                  {view.title}
                </summary>
                <ul className="uml-tree-list">
                  {getViewTargets(doc, view).map((target) => (
                    <li key={target.locator}>
                      <button
                        type="button"
                        className="uml-tree-item"
                        {...citationAttributes(target)}
                        data-uml-id={target.selection.elementId}
                        data-uml-kind={target.selection.elementKind}
                        onClick={() => {
                          setActiveViewId(view.id);
                          setSelection(target.selection);
                        }}
                      >
                        {target.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </aside>
          <InspectorPanel
            id="uml-inspector-pane"
            collapsed={rightCollapsed}
            onCollapse={() => {
              setRightCollapsed(true);
            }}
            document={doc}
            activeViewId={activeView?.id ?? ""}
            selection={selection}
            onJumpCrossView={jump}
            onClearSelection={() => {
              setSelection(null);
            }}
          />
        </div>
        {showMermaid && (
          <MermaidDialog
            document={doc}
            activeViewId={activeView?.id ?? ""}
            onClose={() => {
              setShowMermaid(false);
            }}
          />
        )}
      </div>
    </UmlI18nProvider>
  );
}

export const UmlWorkspace = UmlStudioApp;
