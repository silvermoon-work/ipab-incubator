import {
  mountViewerSelection,
  extractDomSelectionTarget,
  type ViewerRuntime,
  type ViewerSelectionController,
  type ViewerSelectionItem,
} from "@ipab/viewer-sdk/view";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type {
  CrossViewLink,
  UmlSelection,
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
  SequenceViewIcon,
  StateViewIcon,
} from "./icons.js";
import { MermaidDialog } from "./MermaidDialog.js";
import { SequenceDiagramCanvas } from "./SequenceDiagramCanvas.js";
import { StateDiagramCanvas } from "./StateDiagramCanvas.js";
import { getViewTargets, viewLocator } from "./citations.js";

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
  const [focusRequest, setFocusRequest] = useState<{
    nonce: number;
    scroll: boolean;
  }>({ nonce: 0, scroll: true });
  const [showMermaid, setShowMermaid] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);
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
  const lastScrolledNonce = useRef(0);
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
      strategy: {
        type: "dom",
        root,
        onSelectionsChange: setCitationItems,
        isTargetValid: (locator) =>
          Array.from(root.querySelectorAll("[data-ipab-target]")).some(
            (node) => node.getAttribute("data-ipab-target") === locator,
          ),
      },
      zIndex: { overlay: 40, dock: 60 },
    });
    const focusLocator = (locator: string, scroll: boolean): void => {
      const current = runtime.current.model;
      for (const view of current.views) {
        const target = getViewTargets(current, view).find(
          (item) => item.locator === locator,
        );
        if (locator !== viewLocator(view.id) && !target) continue;
        setActiveViewId(view.id);
        setSelection(target ? { ...target.selection } : null);
        setFocusRequest((prev) => ({ nonce: prev.nonce + 1, scroll }));
        break;
      }
    };
    const handleDockFocus = (event: Event): void => {
      const path = event.composedPath();
      const focusBtn = path.find(
        (node): node is Element =>
          node instanceof Element &&
          node.getAttribute("data-action") === "focus",
      );
      if (!focusBtn) return;
      const row = focusBtn.closest("[data-locator]");
      const locator = row?.getAttribute("data-locator");
      if (locator) {
        focusLocator(locator, true);
      }
    };
    root.ownerDocument.addEventListener("click", handleDockFocus, true);
    const observer = new MutationObserver(() => {
      controller.syncDom();
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "width", "height"],
    });
    citations.current = controller;
    return () => {
      observer.disconnect();
      root.ownerDocument.removeEventListener("click", handleDockFocus, true);
      root.removeEventListener("click", suppressClick, true);
      controller.dispose();
      citations.current = null;
      lastDirective.current = null;
    };
  }, [runtime]);

  // All view targets stay in the hidden citation registry after <main> so
  // off-screen citations survive DOM synchronization across diagram switches.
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
      setSelection(target ? { ...target.selection } : null);
      setFocusRequest((prev) => ({
        nonce: prev.nonce + 1,
        scroll: directive.scroll !== false,
      }));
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
        if (focusRequest.nonce !== lastScrolledNonce.current) {
          lastScrolledNonce.current = focusRequest.nonce;
          if (focusRequest.scroll) {
            element.scrollIntoView({
              behavior: "smooth",
              block: "center",
              inline: "center",
            });
          }
        }
      }
    }
    citations.current?.syncDom();
  }, [viewState, activeView, selection, focusRequest, locale, citationItems]);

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
        <div className="uml-body">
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
                focusSelection={focusRequest.scroll}
                focusNonce={focusRequest.nonce}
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
          <div hidden aria-hidden="true" data-uml-citation-registry="">
            {doc.views.map((view) => (
              <span
                key={view.id}
                data-ipab-target={viewLocator(view.id)}
                data-ipab-label={view.title}
                data-ipab-kind={view.kind}
                data-ipab-excerpt={view.title}
              >
                {getViewTargets(doc, view).map((target) => (
                  <span
                    key={target.locator}
                    data-ipab-target={target.locator}
                    data-ipab-label={target.label}
                    data-ipab-kind={target.kind}
                    data-ipab-excerpt={target.excerpt ?? target.label}
                  />
                ))}
              </span>
            ))}
          </div>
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
