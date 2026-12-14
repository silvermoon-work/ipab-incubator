import type {
  EditorViewRuntime,
  McpAppHostContext,
  OpenSaveResult,
  OpenSessionViewState,
  ViewerViewRuntime,
  ViewerViewState,
} from "@ipab/open-sdk/editor/view";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import {
  buildSelectionModelContext,
  type CrossViewLink,
  type UmlSelection,
} from "../context/selection-context.js";
import { exportSvg } from "../export/svg.js";
import { alignStateNodes, type StateAlignMode } from "../operators.js";
import {
  formatTransitionLabel,
  type StateNodeLayout,
  type UmlDocument,
} from "../schema.js";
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
  MermaidImportIcon,
  PanelLeftIcon,
  PanelRightIcon,
  SaveIcon,
  SequenceViewIcon,
  StateViewIcon,
} from "./icons.js";
import { InspectorPanel } from "./InspectorPanel.js";
import { MermaidDialog } from "./MermaidDialog.js";
import { SequenceDiagramCanvas } from "./SequenceDiagramCanvas.js";
import { StateDiagramCanvas } from "./StateDiagramCanvas.js";

export type UmlStudioAppProps =
  | {
      mode: "viewer";
      runtime: ViewerViewRuntime<UmlDocument>;
    }
  | {
      mode: "editor";
      runtime: EditorViewRuntime<UmlDocument>;
    };

export function UmlStudioApp(props: UmlStudioAppProps): ReactElement {
  const { mode, runtime } = props;

  const [viewState, setViewState] = useState<
    ViewerViewState<UmlDocument> | OpenSessionViewState<UmlDocument>
  >(() => runtime.current);
  const [hostContext, setHostContext] = useState<McpAppHostContext>(
    () => runtime.hostContext,
  );
  const [activeViewId, setActiveViewId] = useState<string>(
    () => runtime.current.model.views[0]?.id ?? "",
  );
  const [selection, setSelection] = useState<UmlSelection | null>(null);
  const [mermaidDialogTab, setMermaidDialogTab] = useState<
    "export" | "import" | null
  >(null);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(false);
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(false);
  const [localeOverride, setLocaleOverride] = useState<UmlLocale | null>(null);

  const locale = localeOverride ?? resolveLocale(hostContext.locale);
  const t = useMemo(() => createTranslator(locale), [locale]);

  const doc = viewState.model;
  const activeView =
    doc.views.find((v) => v.id === activeViewId) ?? doc.views[0];
  const resolvedViewId = activeView?.id ?? "";

  useEffect(() => {
    const unsubState = runtime.subscribe((next) => {
      setViewState(next);
    });
    const unsubHost = runtime.subscribeHostContext((nextCtx) => {
      setHostContext(nextCtx);
    });
    return () => {
      unsubState();
      unsubHost();
    };
  }, [runtime]);

  // Keep activeViewId valid if views list changes
  useEffect(() => {
    const firstView = doc.views[0];
    if (firstView && !doc.views.some((v) => v.id === activeViewId)) {
      setActiveViewId(firstView.id);
      setSelection(null);
    }
  }, [activeViewId, doc.views]);

  // Push standardized selection & activeView context to the host AI Agent
  useEffect(() => {
    if (!resolvedViewId) return;
    const params = buildSelectionModelContext(doc, resolvedViewId, selection);
    void runtime.scheduleModelContext(params, { debounceMs: 150 });
  }, [doc, resolvedViewId, runtime, selection]);

  const editorRuntime = mode === "editor" ? runtime : null;
  const editorMeta =
    mode === "editor"
      ? (viewState as OpenSessionViewState<UmlDocument>).meta
      : null;
  const viewerMeta =
    mode === "viewer" ? (viewState as ViewerViewState<UmlDocument>).meta : null;

  const isReadOnlyEditor = Boolean(editorMeta?.readOnly);
  const effectiveMode: "viewer" | "editor" =
    mode === "editor" && !isReadOnlyEditor ? "editor" : "viewer";

  const applyOperator = async (
    operator: string,
    input: unknown,
  ): Promise<void> => {
    if (!editorRuntime) return;
    setStatusBanner(null);
    try {
      const result = await editorRuntime.apply(
        operator,
        input as Record<string, unknown>,
      );
      if (result.isError) {
        const text =
          result.content
            .filter(
              (block): block is { type: "text"; text: string } =>
                block.type === "text",
            )
            .map((block) => block.text)
            .join("\n") || t("status.operatorFailed", { operator });
        setStatusBanner({ kind: "error", text });
        return;
      }
      setViewState(editorRuntime.current);
    } catch (err) {
      setStatusBanner({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : t("status.operatorFailed", { operator }),
      });
    }
  };

  const handleSwitchView = (nextViewId: string): void => {
    if (nextViewId === resolvedViewId) return;
    setActiveViewId(nextViewId);
    setSelection(null);
  };

  const handleJumpCrossView = (link: CrossViewLink): void => {
    setActiveViewId(link.targetViewId);
    setSelection({
      elementKind: link.targetElementKind,
      elementId: link.targetElementId,
    });
  };

  const handleExportSvg = (): void => {
    if (!resolvedViewId) return;
    const result = exportSvg(doc, { viewId: resolvedViewId });
    if (typeof URL.createObjectURL === "function") {
      const blob = new Blob([result.svg], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const anchor = globalThis.document.createElement("a");
      anchor.href = url;
      anchor.download = `${resolvedViewId}.svg`;
      anchor.click();
      URL.revokeObjectURL(url);
    }
    setStatusBanner({
      kind: "info",
      text: t("status.exportedSvg", {
        width: result.width,
        height: result.height,
        count: result.exportedElementIds.length,
      }),
    });
  };

  const handleSave = async (closeAfterSave = false): Promise<void> => {
    if (!editorRuntime) return;
    setSaving(true);
    setStatusBanner(null);
    try {
      const result: OpenSaveResult = await editorRuntime.save();
      if (result.status === "saved") {
        setStatusBanner({
          kind: "info",
          text: t("status.saved", {
            rev: result.revision,
            cid: result.bundleCid.slice(0, 12),
          }),
        });
      } else if (result.status === "unchanged") {
        setStatusBanner({
          kind: "info",
          text: t("status.unchanged"),
        });
      } else {
        setStatusBanner({
          kind: "error",
          text: t("status.conflict", { uri: result.uri }),
        });
      }
      if (closeAfterSave && result.status !== "conflict") {
        await runtime.close();
      }
    } catch (err) {
      setStatusBanner({
        kind: "error",
        text: err instanceof Error ? err.message : t("status.saveFailed"),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAlignStateNodes = (
    viewId: string,
    stateIds: string[],
    alignMode: StateAlignMode,
  ): void => {
    const aligned = alignStateNodes(doc, {
      viewId,
      stateIds,
      mode: alignMode,
    });
    const updatedView = aligned.views.find((v) => v.id === viewId);
    if (updatedView?.kind === "state") {
      void applyOperator("update_state_layout", {
        viewId,
        nodes: updatedView.layout.nodes,
      });
    }
  };

  const handleCreateTransition = (
    stateMachineId: string,
    sourceStateId: string,
    targetStateId: string,
  ): void => {
    const sm = doc.backbone.stateMachines.find((m) => m.id === stateMachineId);
    const nextIdx = (sm?.transitions.length ?? 0) + 1;
    void applyOperator("upsert_transition", {
      stateMachineId,
      transition: {
        id: `tr-${Date.now().toString(36)}-${nextIdx}`,
        sourceStateId,
        targetStateId,
        trigger: "transition",
      },
    });
  };

  const handleAddState = (stateMachineId: string): void => {
    const sm = doc.backbone.stateMachines.find((m) => m.id === stateMachineId);
    const existing = new Set((sm?.states ?? []).map((s) => s.id));
    let counter = existing.size + 1;
    while (existing.has(`state-${counter}`)) {
      counter += 1;
    }
    void applyOperator("upsert_state", {
      stateMachineId,
      state: {
        id: `state-${counter}`,
        name: `State ${counter}`,
        kind: "normal",
      },
    });
  };

  const handleAddMessage = (interactionId: string): void => {
    const interaction = doc.backbone.interactions.find(
      (i) => i.id === interactionId,
    );
    const first = interaction?.participants[0];
    const second = interaction?.participants[1] ?? first;
    if (!interaction || !first || !second) return;
    const nextOrder =
      interaction.messages.reduce((max, m) => Math.max(max, m.order), 0) + 1;
    const existing = new Set(interaction.messages.map((m) => m.id));
    let counter = nextOrder;
    while (existing.has(`msg-${counter}`)) {
      counter += 1;
    }
    void applyOperator("upsert_message", {
      interactionId,
      message: {
        id: `msg-${counter}`,
        order: nextOrder,
        fromParticipantId: first.id,
        toParticipantId: second.id,
        kind: first.id === second.id ? "self" : "sync",
        label: `call${counter}()`,
      },
    });
  };

  const theme = hostContext.theme === "dark" ? "dark" : "light";

  const activeStateMachine =
    activeView?.kind === "state"
      ? doc.backbone.stateMachines.find(
          (m) => m.id === activeView.stateMachineId,
        )
      : undefined;
  const activeInteraction =
    activeView?.kind === "sequence"
      ? doc.backbone.interactions.find(
          (item) => item.id === activeView.interactionId,
        )
      : undefined;
  const eventMap = new Map(doc.backbone.events.map((e) => [e.id, e]));
  const entityMap = new Map(doc.backbone.entities.map((e) => [e.id, e]));

  return (
    <UmlI18nProvider locale={locale}>
      <div
        className="uml-studio"
        data-theme={theme}
        data-mode={effectiveMode}
        data-locale={locale}
      >
        <header className="uml-toolbar">
          <div className="uml-toolbar-group" data-toolbar-section="identity">
            <button
              type="button"
              className={`uml-btn uml-btn--icon${
                !leftCollapsed ? " uml-btn--active" : ""
              }`}
              aria-expanded={!leftCollapsed}
              aria-controls="uml-sidebar-pane"
              aria-label={
                leftCollapsed ? t("pane.showLeft") : t("pane.hideLeft")
              }
              title={leftCollapsed ? t("pane.showLeft") : t("pane.hideLeft")}
              onClick={() => {
                setLeftCollapsed((v) => !v);
              }}
            >
              <PanelLeftIcon />
            </button>

            <span className="uml-toolbar-divider" aria-hidden="true" />

            <div className="uml-brand">
              <span>{t("brand.title")}</span>
              <span className="uml-brand-doc">{doc.title}</span>
            </div>

            {effectiveMode === "viewer" ? (
              <span className="uml-badge">
                {viewerMeta?.bundle.cid
                  ? t("mode.viewerCid", {
                      cid: viewerMeta.bundle.cid.slice(0, 10),
                    })
                  : t("mode.viewer")}
              </span>
            ) : (
              <>
                <span
                  className="uml-badge uml-badge--accent uml-badge--mono"
                  title={t("mode.editorTitle", {
                    rev: editorMeta?.revision ?? 0,
                  })}
                >
                  {t("mode.editorShort", { rev: editorMeta?.revision ?? 0 })}
                </span>
                {editorMeta?.dirty && (
                  <span className="uml-badge uml-badge--dirty">
                    {t("mode.unsaved")}
                  </span>
                )}
              </>
            )}
          </div>

          <nav className="uml-tabs" role="tablist" aria-label={t("nav.views")}>
            {doc.views.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={v.id === resolvedViewId}
                className="uml-tab"
                onClick={() => {
                  handleSwitchView(v.id);
                }}
              >
                {v.kind === "state" ? (
                  <StateViewIcon size={14} />
                ) : (
                  <SequenceViewIcon size={14} />
                )}
                <span>{v.title}</span>
              </button>
            ))}
          </nav>

          <div className="uml-toolbar-group" data-toolbar-section="actions">
            {effectiveMode === "editor" && (
              <button
                type="button"
                className="uml-btn uml-btn--icon"
                aria-label={t("action.importMermaid")}
                title={t("action.importMermaid")}
                onClick={() => {
                  setMermaidDialogTab("import");
                }}
              >
                <MermaidImportIcon />
              </button>
            )}
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-label={t("action.exportMermaid")}
              title={t("action.exportMermaid")}
              disabled={!resolvedViewId}
              onClick={() => {
                setMermaidDialogTab("export");
              }}
            >
              <MermaidExportIcon />
            </button>
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-label={t("action.exportSvg")}
              title={t("action.exportSvg")}
              disabled={!resolvedViewId}
              onClick={handleExportSvg}
            >
              <ExportSvgIcon />
            </button>

            <span className="uml-toolbar-divider" aria-hidden="true" />

            <button
              type="button"
              className="uml-btn uml-btn--locale"
              aria-label={t("action.switchLocale")}
              title={t("action.switchLocale")}
              onClick={() => {
                setLocaleOverride(locale === "en" ? "zh-CN" : "en");
              }}
            >
              <GlobeIcon size={14} />
              <span>{t("action.localeBadge")}</span>
            </button>
            <button
              type="button"
              className={`uml-btn uml-btn--icon${
                !rightCollapsed ? " uml-btn--active" : ""
              }`}
              aria-expanded={!rightCollapsed}
              aria-controls="uml-inspector-pane"
              aria-label={
                rightCollapsed ? t("pane.showRight") : t("pane.hideRight")
              }
              title={rightCollapsed ? t("pane.showRight") : t("pane.hideRight")}
              onClick={() => {
                setRightCollapsed((v) => !v);
              }}
            >
              <PanelRightIcon />
            </button>

            <span className="uml-toolbar-divider" aria-hidden="true" />

            {effectiveMode === "editor" && (
              <button
                type="button"
                className="uml-btn uml-btn--primary"
                disabled={saving}
                onClick={() => {
                  void handleSave();
                }}
              >
                <SaveIcon size={14} />
                <span>{saving ? t("action.saving") : t("action.save")}</span>
              </button>
            )}
            <button
              type="button"
              className="uml-btn uml-btn--icon"
              aria-label={t("action.close")}
              title={t("action.close")}
              onClick={() => {
                if (editorMeta?.dirty) {
                  setConfirmClose(true);
                } else {
                  void runtime.close().catch((error: unknown) => {
                    setStatusBanner({
                      kind: "error",
                      text:
                        error instanceof Error
                          ? error.message
                          : t("status.closeFailed"),
                    });
                  });
                }
              }}
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        {confirmClose && (
          <div
            role="alertdialog"
            aria-label={t("closeGuard.title")}
            className="uml-status-banner"
          >
            <p className="uml-status-banner-text">{t("closeGuard.message")}</p>
            <div className="uml-toolbar-group">
              <button
                type="button"
                className="uml-btn uml-btn--primary uml-btn--sm"
                disabled={saving}
                onClick={() => {
                  void handleSave(true);
                }}
              >
                <SaveIcon size={13} />
                <span>{t("closeGuard.saveAndClose")}</span>
              </button>
              <button
                type="button"
                className="uml-btn uml-btn--danger uml-btn--sm"
                disabled={saving}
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
                {t("closeGuard.discard")}
              </button>
              <button
                type="button"
                className="uml-btn uml-btn--sm"
                onClick={() => {
                  setConfirmClose(false);
                }}
              >
                {t("action.cancel")}
              </button>
            </div>
          </div>
        )}

        {statusBanner && (
          <div
            className={`uml-banner uml-banner--${statusBanner.kind}`}
            role={statusBanner.kind === "error" ? "alert" : "status"}
          >
            <span>{statusBanner.text}</span>
            <button
              type="button"
              className="uml-btn uml-btn--icon uml-btn--sm"
              aria-label={t("action.dismiss")}
              title={t("action.dismiss")}
              onClick={() => {
                setStatusBanner(null);
              }}
            >
              <CloseIcon size={13} />
            </button>
          </div>
        )}

        <div
          className="uml-body"
          data-left-collapsed={leftCollapsed ? "true" : "false"}
          data-right-collapsed={rightCollapsed ? "true" : "false"}
        >
          <aside
            id="uml-sidebar-pane"
            className="uml-sidebar"
            aria-label={t("nav.navigator")}
            data-collapsed={leftCollapsed ? "true" : "false"}
            aria-hidden={leftCollapsed || undefined}
          >
            <div className="uml-sidebar-header">
              <strong>{t("nav.explorer")}</strong>
              <button
                type="button"
                className="uml-btn uml-btn--icon uml-btn--sm"
                aria-label={t("pane.hideLeft")}
                title={t("pane.hideLeft")}
                onClick={() => {
                  setLeftCollapsed(true);
                }}
              >
                <PanelLeftIcon size={14} />
              </button>
            </div>

            <details open className="uml-collapsible">
              <summary className="uml-collapsible-summary">
                {t("nav.viewsCount", { count: doc.views.length })}
              </summary>
              <ul className="uml-tree-list">
                {doc.views.map((v) => (
                  <li key={v.id}>
                    <button
                      type="button"
                      className={`uml-tree-item${
                        v.id === resolvedViewId ? " uml-tree-item--active" : ""
                      }`}
                      title={v.title}
                      onClick={() => {
                        handleSwitchView(v.id);
                      }}
                    >
                      <span className="uml-tree-label">{v.title}</span>
                      <span className="uml-tree-meta">{v.kind}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>

            {activeView && (
              <details
                open
                className="uml-collapsible"
                aria-label={t("nav.outline")}
              >
                <summary className="uml-collapsible-summary">
                  {t("nav.outline")}
                </summary>

                {activeStateMachine && (
                  <>
                    <div className="uml-outline-group">
                      <div className="uml-outline-group-label">
                        {t("nav.statesCount", {
                          count: activeStateMachine.states.length,
                        })}
                      </div>
                      <ul className="uml-tree-list">
                        {activeStateMachine.states.map((s) => {
                          const label = s.name || s.id;
                          const isSelected =
                            selection?.elementKind === "state" &&
                            selection.elementId === s.id;
                          return (
                            <li key={s.id}>
                              <button
                                type="button"
                                className={`uml-tree-item${
                                  isSelected ? " uml-tree-item--active" : ""
                                }`}
                                data-uml-id={s.id}
                                data-uml-kind="state"
                                title={label}
                                onClick={() => {
                                  setSelection({
                                    elementKind: "state",
                                    elementId: s.id,
                                    label,
                                  });
                                }}
                              >
                                <span className="uml-tree-label">{label}</span>
                                <span className="uml-tree-meta">{s.kind}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <div className="uml-outline-group">
                      <div className="uml-outline-group-label">
                        {t("nav.transitionsCount", {
                          count: activeStateMachine.transitions.length,
                        })}
                      </div>
                      <ul className="uml-tree-list">
                        {activeStateMachine.transitions.map((tr) => {
                          const label =
                            formatTransitionLabel(
                              tr,
                              tr.eventId ? eventMap.get(tr.eventId) : undefined,
                            ) || `${tr.sourceStateId}→${tr.targetStateId}`;
                          const isSelected =
                            selection?.elementKind === "transition" &&
                            selection.elementId === tr.id;
                          return (
                            <li key={tr.id}>
                              <button
                                type="button"
                                className={`uml-tree-item${
                                  isSelected ? " uml-tree-item--active" : ""
                                }`}
                                data-uml-id={tr.id}
                                data-uml-kind="transition"
                                title={label}
                                onClick={() => {
                                  setSelection({
                                    elementKind: "transition",
                                    elementId: tr.id,
                                    label,
                                  });
                                }}
                              >
                                <span className="uml-tree-label">
                                  ⟶ {label}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </>
                )}

                {activeInteraction && (
                  <>
                    <div className="uml-outline-group">
                      <div className="uml-outline-group-label">
                        {t("nav.participantsCount", {
                          count: activeInteraction.participants.length,
                        })}
                      </div>
                      <ul className="uml-tree-list">
                        {[...activeInteraction.participants]
                          .sort((a, b) => a.order - b.order)
                          .map((p) => {
                            const label =
                              p.alias ||
                              entityMap.get(p.entityId)?.name ||
                              p.entityId;
                            const isSelected =
                              selection?.elementKind === "participant" &&
                              selection.elementId === p.id;
                            return (
                              <li key={p.id}>
                                <button
                                  type="button"
                                  className={`uml-tree-item${
                                    isSelected ? " uml-tree-item--active" : ""
                                  }`}
                                  data-uml-id={p.id}
                                  data-uml-kind="participant"
                                  title={label}
                                  onClick={() => {
                                    setSelection({
                                      elementKind: "participant",
                                      elementId: p.id,
                                      label,
                                    });
                                  }}
                                >
                                  <span className="uml-tree-label">
                                    {label}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                      </ul>
                    </div>

                    <div className="uml-outline-group">
                      <div className="uml-outline-group-label">
                        {t("nav.messagesCount", {
                          count: activeInteraction.messages.length,
                        })}
                      </div>
                      <ul className="uml-tree-list">
                        {[...activeInteraction.messages]
                          .sort((a, b) => a.order - b.order)
                          .map((m) => {
                            const isSelected =
                              selection?.elementKind === "message" &&
                              selection.elementId === m.id;
                            return (
                              <li key={m.id}>
                                <button
                                  type="button"
                                  className={`uml-tree-item${
                                    isSelected ? " uml-tree-item--active" : ""
                                  }`}
                                  data-uml-id={m.id}
                                  data-uml-kind="message"
                                  title={m.label}
                                  onClick={() => {
                                    setSelection({
                                      elementKind: "message",
                                      elementId: m.id,
                                      label: m.label,
                                    });
                                  }}
                                >
                                  <span className="uml-tree-label">
                                    {m.label}
                                  </span>
                                  <span className="uml-tree-meta">
                                    {m.kind}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                      </ul>
                    </div>

                    {activeInteraction.fragments.length > 0 && (
                      <div className="uml-outline-group">
                        <div className="uml-outline-group-label">
                          {t("nav.fragmentsCount", {
                            count: activeInteraction.fragments.length,
                          })}
                        </div>
                        <ul className="uml-tree-list">
                          {activeInteraction.fragments.map((frag) => {
                            const label = `${frag.kind}: ${frag.label}`;
                            const isSelected =
                              selection?.elementKind === "fragment" &&
                              selection.elementId === frag.id;
                            return (
                              <li key={frag.id}>
                                <button
                                  type="button"
                                  className={`uml-tree-item${
                                    isSelected ? " uml-tree-item--active" : ""
                                  }`}
                                  data-uml-id={frag.id}
                                  data-uml-kind="fragment"
                                  title={label}
                                  onClick={() => {
                                    setSelection({
                                      elementKind: "fragment",
                                      elementId: frag.id,
                                      label,
                                    });
                                  }}
                                >
                                  <span className="uml-tree-label">
                                    {frag.label}
                                  </span>
                                  <span className="uml-tree-meta">
                                    {frag.kind}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {activeInteraction.stateInvariants.length > 0 && (
                      <div className="uml-outline-group">
                        <div className="uml-outline-group-label">
                          {t("nav.invariantsCount", {
                            count: activeInteraction.stateInvariants.length,
                          })}
                        </div>
                        <ul className="uml-tree-list">
                          {activeInteraction.stateInvariants.map((inv) => {
                            const isSelected =
                              selection?.elementKind === "stateInvariant" &&
                              selection.elementId === inv.id;
                            return (
                              <li key={inv.id}>
                                <button
                                  type="button"
                                  className={`uml-tree-item${
                                    isSelected ? " uml-tree-item--active" : ""
                                  }`}
                                  data-uml-id={inv.id}
                                  data-uml-kind="stateInvariant"
                                  title={inv.label}
                                  onClick={() => {
                                    setSelection({
                                      elementKind: "stateInvariant",
                                      elementId: inv.id,
                                      label: inv.label,
                                    });
                                  }}
                                >
                                  <span className="uml-tree-label">
                                    {inv.label}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </details>
            )}

            <details className="uml-collapsible">
              <summary className="uml-collapsible-summary">
                {t("nav.entitiesCount", {
                  count: doc.backbone.entities.length,
                })}
              </summary>
              <ul className="uml-tree-list">
                {doc.backbone.entities.map((ent) => (
                  <li key={ent.id} className="uml-tree-item" title={ent.name}>
                    <span className="uml-tree-label">{ent.name}</span>
                    <span className="uml-tree-meta">{ent.kind}</span>
                  </li>
                ))}
              </ul>
            </details>

            <details className="uml-collapsible">
              <summary className="uml-collapsible-summary">
                {t("nav.eventsCount", { count: doc.backbone.events.length })}
              </summary>
              <ul className="uml-tree-list">
                {doc.backbone.events.map((evt) => (
                  <li key={evt.id} className="uml-tree-item" title={evt.name}>
                    <span className="uml-tree-label">{evt.name}</span>
                  </li>
                ))}
              </ul>
            </details>
          </aside>

          <main className="uml-canvas-stage">
            {!activeView ? (
              <div className="uml-empty-canvas">{t("canvas.noViews")}</div>
            ) : activeView.kind === "state" ? (
              <StateDiagramCanvas
                mode={effectiveMode}
                document={doc}
                view={activeView}
                selection={selection}
                onSelect={setSelection}
                {...(effectiveMode === "editor"
                  ? {
                      onUpdateNodesLayout: (
                        nodes: Record<string, StateNodeLayout>,
                      ) => {
                        void applyOperator("update_state_layout", {
                          viewId: activeView.id,
                          nodes,
                        });
                      },
                      onCreateTransition: (src: string, dst: string) => {
                        handleCreateTransition(
                          activeView.stateMachineId,
                          src,
                          dst,
                        );
                      },
                      onAutoLayout: () => {
                        void applyOperator("auto_layout_state_view", {
                          viewId: activeView.id,
                          direction: activeView.layout.direction,
                        });
                      },
                      onAlignNodes: (
                        stateIds: string[],
                        alignMode: StateAlignMode,
                      ) => {
                        handleAlignStateNodes(
                          activeView.id,
                          stateIds,
                          alignMode,
                        );
                      },
                      onAddState: () => {
                        handleAddState(activeView.stateMachineId);
                      },
                    }
                  : {})}
              />
            ) : (
              <SequenceDiagramCanvas
                mode={effectiveMode}
                document={doc}
                view={activeView}
                selection={selection}
                onSelect={setSelection}
                onJumpCrossView={handleJumpCrossView}
                {...(effectiveMode === "editor"
                  ? {
                      onReorderParticipants: (participantIds: string[]) => {
                        void applyOperator("reorder_participants", {
                          interactionId: activeView.interactionId,
                          participantIds,
                        });
                      },
                      onReorderMessages: (messageIds: string[]) => {
                        void applyOperator("reorder_messages", {
                          interactionId: activeView.interactionId,
                          messageIds,
                        });
                      },
                      onAddMessage: () => {
                        handleAddMessage(activeView.interactionId);
                      },
                    }
                  : {})}
              />
            )}
          </main>

          <InspectorPanel
            id="uml-inspector-pane"
            collapsed={rightCollapsed}
            onCollapse={() => {
              setRightCollapsed(true);
            }}
            mode={effectiveMode}
            document={doc}
            activeViewId={resolvedViewId}
            selection={selection}
            onJumpCrossView={handleJumpCrossView}
            {...(effectiveMode === "editor" ? { onApply: applyOperator } : {})}
            onClearSelection={() => {
              setSelection(null);
            }}
          />
        </div>

        {mermaidDialogTab && (
          <MermaidDialog
            key={mermaidDialogTab}
            mode={effectiveMode}
            initialTab={mermaidDialogTab}
            document={doc}
            activeViewId={resolvedViewId}
            onClose={() => {
              setMermaidDialogTab(null);
            }}
            {...(effectiveMode === "editor" && editorRuntime
              ? {
                  onImport: async (input) => {
                    const result = await editorRuntime.apply(
                      "import_mermaid",
                      input,
                    );
                    if (result.isError) {
                      const text =
                        result.content
                          .filter(
                            (block): block is { type: "text"; text: string } =>
                              block.type === "text",
                          )
                          .map((block) => block.text)
                          .join("\n") || t("status.importFailed");
                      throw new Error(text);
                    }
                    setViewState(editorRuntime.current);
                  },
                }
              : {})}
          />
        )}
      </div>
    </UmlI18nProvider>
  );
}

export const UmlWorkspace = UmlStudioApp;
