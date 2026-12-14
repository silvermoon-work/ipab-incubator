import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import {
  findCrossViewLinks,
  type CrossViewLink,
  type UmlSelection,
} from "../context/selection-context.js";
import {
  formatTransitionLabel,
  type UmlDocument,
  type UmlFragmentKind,
  type UmlMessageKind,
  type UmlStateKind,
} from "../schema.js";
import { useUmlI18n } from "./i18n.js";
import { CheckIcon, JumpLinkIcon, PanelRightIcon, TrashIcon } from "./icons.js";

export interface InspectorPanelProps {
  id?: string;
  collapsed?: boolean;
  onCollapse?: () => void;
  mode: "viewer" | "editor";
  document: UmlDocument;
  activeViewId: string;
  selection: UmlSelection | null;
  onJumpCrossView: (link: CrossViewLink) => void;
  onApply?: (operator: string, input: unknown) => Promise<void>;
  onClearSelection: () => void;
}

export function InspectorPanel(props: InspectorPanelProps): ReactElement {
  const {
    id,
    collapsed = false,
    onCollapse,
    mode,
    document,
    activeViewId,
    selection,
    onJumpCrossView,
    onApply,
    onClearSelection,
  } = props;
  const { t } = useUmlI18n();

  const activeView = document.views.find((v) => v.id === activeViewId);
  const crossLinks =
    selection && activeView
      ? findCrossViewLinks(
          document,
          activeView.id,
          selection.elementKind,
          selection.elementId,
        )
      : [];

  // Controlled form state for Editor mode
  const [primaryText, setPrimaryText] = useState("");
  const [secondaryText, setSecondaryText] = useState("");
  const [tertiaryText, setTertiaryText] = useState("");
  const [quaternaryText, setQuaternaryText] = useState("");
  const [kindValue, setKindValue] = useState("");
  const [linkValue, setLinkValue] = useState("");
  const [busy, setBusy] = useState(false);

  const stateMachine =
    activeView?.kind === "state"
      ? document.backbone.stateMachines.find(
          (m) => m.id === activeView.stateMachineId,
        )
      : undefined;
  const interaction =
    activeView?.kind === "sequence"
      ? document.backbone.interactions.find(
          (item) => item.id === activeView.interactionId,
        )
      : undefined;

  const selectedState =
    selection?.elementKind === "state"
      ? stateMachine?.states.find((s) => s.id === selection.elementId)
      : undefined;
  const selectedTransition =
    selection?.elementKind === "transition"
      ? stateMachine?.transitions.find((t) => t.id === selection.elementId)
      : undefined;
  const selectedParticipant =
    selection?.elementKind === "participant"
      ? interaction?.participants.find((p) => p.id === selection.elementId)
      : undefined;
  const selectedMessage =
    selection?.elementKind === "message"
      ? interaction?.messages.find((m) => m.id === selection.elementId)
      : undefined;
  const selectedFragment =
    selection?.elementKind === "fragment"
      ? interaction?.fragments.find((f) => f.id === selection.elementId)
      : undefined;
  const selectedInvariant =
    selection?.elementKind === "stateInvariant"
      ? interaction?.stateInvariants.find((i) => i.id === selection.elementId)
      : undefined;
  const selectedNote =
    selection?.elementKind === "note"
      ? interaction?.notes.find((n) => n.id === selection.elementId)
      : undefined;

  useEffect(() => {
    if (selectedState) {
      setPrimaryText(selectedState.name);
      setKindValue(selectedState.kind);
      setSecondaryText(selectedState.entryAction ?? "");
      setTertiaryText(selectedState.doActivity ?? "");
      setQuaternaryText(selectedState.exitAction ?? "");
    } else if (selectedTransition) {
      setPrimaryText(selectedTransition.trigger ?? "");
      setSecondaryText(selectedTransition.guard ?? "");
      setTertiaryText(selectedTransition.action ?? "");
    } else if (selectedParticipant) {
      setPrimaryText(selectedParticipant.alias ?? "");
    } else if (selectedMessage) {
      setPrimaryText(selectedMessage.label);
      setKindValue(selectedMessage.kind);
      setLinkValue(
        selectedMessage.triggersTransition
          ? `${selectedMessage.triggersTransition.stateMachineId}::${selectedMessage.triggersTransition.transitionId}`
          : "",
      );
    } else if (selectedFragment) {
      setPrimaryText(selectedFragment.label);
      setKindValue(selectedFragment.kind);
    } else if (selectedInvariant) {
      setPrimaryText(selectedInvariant.label);
      setLinkValue(
        selectedInvariant.stateRef
          ? `${selectedInvariant.stateRef.stateMachineId}::${selectedInvariant.stateRef.stateId}`
          : "",
      );
    } else if (selectedNote) {
      setPrimaryText(selectedNote.text);
    }
  }, [
    selectedState,
    selectedTransition,
    selectedParticipant,
    selectedMessage,
    selectedFragment,
    selectedInvariant,
    selectedNote,
  ]);

  const trimOr = (val: string, fallback: string): string => {
    const t = val.trim();
    return t.length > 0 ? t : fallback;
  };

  const optField = (
    key: string,
    val: string | undefined,
  ): Record<string, string> => {
    const t = val?.trim();
    return t ? { [key]: t } : {};
  };

  const runApply = async (operator: string, input: unknown): Promise<void> => {
    if (!onApply) return;
    setBusy(true);
    try {
      await onApply(operator, input);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveForm = (e: FormEvent): void => {
    e.preventDefault();

    if (stateMachine) {
      if (selectedState) {
        const {
          entryAction: prevEntry,
          doActivity: prevDo,
          exitAction: prevExit,
          ...baseState
        } = selectedState;
        void prevEntry;
        void prevDo;
        void prevExit;
        void runApply("upsert_state", {
          stateMachineId: stateMachine.id,
          state: {
            ...baseState,
            name: trimOr(primaryText, selectedState.name),
            kind: kindValue as UmlStateKind,
            ...optField("entryAction", secondaryText),
            ...optField("doActivity", tertiaryText),
            ...optField("exitAction", quaternaryText),
          },
        });
      } else if (selectedTransition) {
        void runApply("upsert_transition", {
          stateMachineId: stateMachine.id,
          transition: {
            id: selectedTransition.id,
            sourceStateId: selectedTransition.sourceStateId,
            targetStateId: selectedTransition.targetStateId,
            ...optField("eventId", selectedTransition.eventId),
            ...optField("trigger", primaryText),
            ...optField("guard", secondaryText),
            ...optField("action", tertiaryText),
            ...(selectedTransition.description !== undefined
              ? { description: selectedTransition.description }
              : {}),
          },
        });
      }
      return;
    }

    if (interaction) {
      if (selectedParticipant) {
        void runApply("upsert_participant", {
          interactionId: interaction.id,
          participant: {
            id: selectedParticipant.id,
            entityId: selectedParticipant.entityId,
            order: selectedParticipant.order,
            ...optField("alias", primaryText),
          },
        });
      } else if (selectedMessage) {
        const [smId, trId] = linkValue.split("::");
        void runApply("upsert_message", {
          interactionId: interaction.id,
          message: {
            id: selectedMessage.id,
            order: selectedMessage.order,
            fromParticipantId: selectedMessage.fromParticipantId,
            toParticipantId: selectedMessage.toParticipantId,
            kind: kindValue as UmlMessageKind,
            label: trimOr(primaryText, selectedMessage.label),
            ...optField("eventId", selectedMessage.eventId),
            ...optField("fragmentOperandId", selectedMessage.fragmentOperandId),
            ...(selectedMessage.description !== undefined
              ? { description: selectedMessage.description }
              : {}),
            ...(smId && trId
              ? {
                  triggersTransition: {
                    stateMachineId: smId,
                    transitionId: trId,
                  },
                }
              : {}),
          },
        });
      } else if (selectedFragment) {
        void runApply("upsert_fragment", {
          interactionId: interaction.id,
          fragment: {
            ...selectedFragment,
            label: trimOr(primaryText, selectedFragment.label),
            kind: kindValue as UmlFragmentKind,
          },
        });
      } else if (selectedInvariant) {
        const [smId, stId] = linkValue.split("::");
        void runApply("upsert_state_invariant", {
          interactionId: interaction.id,
          stateInvariant: {
            id: selectedInvariant.id,
            participantId: selectedInvariant.participantId,
            afterMessageOrder: selectedInvariant.afterMessageOrder,
            label: trimOr(primaryText, selectedInvariant.label),
            ...(smId && stId
              ? { stateRef: { stateMachineId: smId, stateId: stId } }
              : {}),
          },
        });
      } else if (selectedNote) {
        void runApply("upsert_note", {
          interactionId: interaction.id,
          note: {
            ...selectedNote,
            text: trimOr(primaryText, selectedNote.text),
          },
        });
      }
    }
  };

  const handleDelete = (): void => {
    if (stateMachine) {
      if (selectedState) {
        void runApply("delete_state", {
          stateMachineId: stateMachine.id,
          stateId: selectedState.id,
        }).then(onClearSelection);
      } else if (selectedTransition) {
        void runApply("delete_transition", {
          stateMachineId: stateMachine.id,
          transitionId: selectedTransition.id,
        }).then(onClearSelection);
      }
      return;
    }
    if (interaction) {
      if (selectedParticipant) {
        void runApply("delete_participant", {
          interactionId: interaction.id,
          participantId: selectedParticipant.id,
        }).then(onClearSelection);
      } else if (selectedMessage) {
        void runApply("delete_message", {
          interactionId: interaction.id,
          messageId: selectedMessage.id,
        }).then(onClearSelection);
      } else if (selectedFragment) {
        void runApply("delete_fragment", {
          interactionId: interaction.id,
          fragmentId: selectedFragment.id,
        }).then(onClearSelection);
      } else if (selectedInvariant) {
        void runApply("delete_state_invariant", {
          interactionId: interaction.id,
          stateInvariantId: selectedInvariant.id,
        }).then(onClearSelection);
      } else if (selectedNote) {
        void runApply("delete_note", {
          interactionId: interaction.id,
          noteId: selectedNote.id,
        }).then(onClearSelection);
      }
    }
  };

  const allTransitionOptions = document.backbone.stateMachines.flatMap((sm) =>
    sm.transitions.map((tr) => ({
      value: `${sm.id}::${tr.id}`,
      label: `${sm.name}: ${tr.sourceStateId} -> ${tr.targetStateId}${
        formatTransitionLabel(tr) ? ` (${formatTransitionLabel(tr)})` : ""
      }`,
    })),
  );

  const allStateOptions = document.backbone.stateMachines.flatMap((sm) =>
    sm.states.map((s) => ({
      value: `${sm.id}::${s.id}`,
      label: `${sm.name}: ${s.name || s.id}`,
    })),
  );

  return (
    <aside
      id={id}
      className="uml-inspector"
      aria-label={t("inspector.title")}
      data-collapsed={collapsed ? "true" : "false"}
      aria-hidden={collapsed || undefined}
    >
      <div className="uml-inspector-header">
        <strong>{t("inspector.title")}</strong>
        <div className="uml-pane-header-actions">
          {selection && (
            <span className="uml-badge uml-badge--mono">
              {selection.elementKind}
            </span>
          )}
          {onCollapse && (
            <button
              type="button"
              className="uml-btn uml-btn--icon uml-btn--sm"
              aria-label={t("pane.hideRight")}
              title={t("pane.hideRight")}
              onClick={onCollapse}
            >
              <PanelRightIcon size={14} />
            </button>
          )}
        </div>
      </div>

      {!selection ? (
        <div>
          <p className="uml-empty-hint">{t("inspector.empty")}</p>
          {activeView && (
            <div className="uml-badge uml-badge--mono">{activeView.title}</div>
          )}
        </div>
      ) : (
        <>
          <div>
            <div className="uml-section-title">{t("inspector.id")}</div>
            <div className="uml-badge uml-badge--mono">
              {selection.elementId}
            </div>
          </div>

          {mode === "viewer" ? (
            <div>
              <div className="uml-section-title">{t("inspector.details")}</div>
              {selectedState && (
                <div>
                  <div>
                    <strong>{selectedState.name}</strong> ({selectedState.kind})
                  </div>
                  {selectedState.entryAction && (
                    <div className="uml-tree-meta">
                      entry / {selectedState.entryAction}
                    </div>
                  )}
                  {selectedState.doActivity && (
                    <div className="uml-tree-meta">
                      do / {selectedState.doActivity}
                    </div>
                  )}
                  {selectedState.exitAction && (
                    <div className="uml-tree-meta">
                      exit / {selectedState.exitAction}
                    </div>
                  )}
                </div>
              )}
              {selectedTransition && (
                <div>
                  <div>
                    <strong>
                      {formatTransitionLabel(selectedTransition) ||
                        selectedTransition.id}
                    </strong>
                  </div>
                  <div className="uml-tree-meta">
                    {selectedTransition.sourceStateId} →{" "}
                    {selectedTransition.targetStateId}
                  </div>
                </div>
              )}
              {selectedParticipant && (
                <div>
                  <strong>
                    {selectedParticipant.alias || selectedParticipant.entityId}
                  </strong>
                  <div className="uml-tree-meta">
                    {t("inspector.entityMeta", {
                      id: selectedParticipant.entityId,
                    })}
                  </div>
                </div>
              )}
              {selectedMessage && (
                <div>
                  <strong>{selectedMessage.label}</strong> (
                  {selectedMessage.kind})
                  <div className="uml-tree-meta">
                    {selectedMessage.fromParticipantId} →{" "}
                    {selectedMessage.toParticipantId}
                  </div>
                </div>
              )}
              {selectedFragment && (
                <div>
                  <strong>
                    {selectedFragment.kind}: {selectedFragment.label}
                  </strong>
                </div>
              )}
              {selectedInvariant && (
                <div>
                  <strong>{selectedInvariant.label}</strong>
                </div>
              )}
              {selectedNote && <div>{selectedNote.text}</div>}
            </div>
          ) : (
            <form
              onSubmit={handleSaveForm}
              aria-label={t("inspector.editFormAria")}
            >
              <div className="uml-section-title">
                {t("inspector.properties")}
              </div>

              {selectedState && (
                <>
                  <div className="uml-field">
                    <label htmlFor="insp-state-name">
                      {t("inspector.name")}
                    </label>
                    <input
                      id="insp-state-name"
                      className="uml-input"
                      value={primaryText}
                      onChange={(e) => {
                        setPrimaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-state-kind">
                      {t("inspector.kind")}
                    </label>
                    <select
                      id="insp-state-kind"
                      className="uml-select"
                      value={kindValue}
                      onChange={(e) => {
                        setKindValue(e.target.value);
                      }}
                    >
                      <option value="initial">initial</option>
                      <option value="normal">normal</option>
                      <option value="composite">composite</option>
                      <option value="choice">choice</option>
                      <option value="final">final</option>
                    </select>
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-state-entry">
                      {t("inspector.entry")}
                    </label>
                    <input
                      id="insp-state-entry"
                      className="uml-input"
                      value={secondaryText}
                      onChange={(e) => {
                        setSecondaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-state-do">{t("inspector.do")}</label>
                    <input
                      id="insp-state-do"
                      className="uml-input"
                      value={tertiaryText}
                      onChange={(e) => {
                        setTertiaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-state-exit">
                      {t("inspector.exit")}
                    </label>
                    <input
                      id="insp-state-exit"
                      className="uml-input"
                      value={quaternaryText}
                      onChange={(e) => {
                        setQuaternaryText(e.target.value);
                      }}
                    />
                  </div>
                </>
              )}

              {selectedTransition && (
                <>
                  <div className="uml-field">
                    <label htmlFor="insp-tr-trigger">
                      {t("inspector.trigger")}
                    </label>
                    <input
                      id="insp-tr-trigger"
                      className="uml-input"
                      value={primaryText}
                      onChange={(e) => {
                        setPrimaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-tr-guard">
                      {t("inspector.guard")}
                    </label>
                    <input
                      id="insp-tr-guard"
                      className="uml-input"
                      value={secondaryText}
                      onChange={(e) => {
                        setSecondaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-tr-action">
                      {t("inspector.action")}
                    </label>
                    <input
                      id="insp-tr-action"
                      className="uml-input"
                      value={tertiaryText}
                      onChange={(e) => {
                        setTertiaryText(e.target.value);
                      }}
                    />
                  </div>
                </>
              )}

              {selectedParticipant && (
                <div className="uml-field">
                  <label htmlFor="insp-part-alias">
                    {t("inspector.alias")}
                  </label>
                  <input
                    id="insp-part-alias"
                    className="uml-input"
                    value={primaryText}
                    onChange={(e) => {
                      setPrimaryText(e.target.value);
                    }}
                  />
                </div>
              )}

              {selectedMessage && (
                <>
                  <div className="uml-field">
                    <label htmlFor="insp-msg-label">
                      {t("inspector.label")}
                    </label>
                    <input
                      id="insp-msg-label"
                      className="uml-input"
                      value={primaryText}
                      onChange={(e) => {
                        setPrimaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-msg-kind">{t("inspector.kind")}</label>
                    <select
                      id="insp-msg-kind"
                      className="uml-select"
                      value={kindValue}
                      onChange={(e) => {
                        setKindValue(e.target.value);
                      }}
                    >
                      <option value="sync">sync</option>
                      <option value="async">async</option>
                      <option value="reply">reply</option>
                      <option value="create">create</option>
                      <option value="destroy">destroy</option>
                      <option value="self">self</option>
                    </select>
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-msg-link">
                      {t("inspector.transition")}
                    </label>
                    <select
                      id="insp-msg-link"
                      className="uml-select"
                      value={linkValue}
                      onChange={(e) => {
                        setLinkValue(e.target.value);
                      }}
                    >
                      <option value="">{t("inspector.none")}</option>
                      {allTransitionOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {selectedFragment && (
                <>
                  <div className="uml-field">
                    <label htmlFor="insp-frag-label">
                      {t("inspector.label")}
                    </label>
                    <input
                      id="insp-frag-label"
                      className="uml-input"
                      value={primaryText}
                      onChange={(e) => {
                        setPrimaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-frag-kind">
                      {t("inspector.kind")}
                    </label>
                    <select
                      id="insp-frag-kind"
                      className="uml-select"
                      value={kindValue}
                      onChange={(e) => {
                        setKindValue(e.target.value);
                      }}
                    >
                      <option value="alt">alt</option>
                      <option value="opt">opt</option>
                      <option value="loop">loop</option>
                      <option value="par">par</option>
                    </select>
                  </div>
                </>
              )}

              {selectedInvariant && (
                <>
                  <div className="uml-field">
                    <label htmlFor="insp-inv-label">
                      {t("inspector.label")}
                    </label>
                    <input
                      id="insp-inv-label"
                      className="uml-input"
                      value={primaryText}
                      onChange={(e) => {
                        setPrimaryText(e.target.value);
                      }}
                    />
                  </div>
                  <div className="uml-field">
                    <label htmlFor="insp-inv-ref">
                      {t("inspector.stateRef")}
                    </label>
                    <select
                      id="insp-inv-ref"
                      className="uml-select"
                      value={linkValue}
                      onChange={(e) => {
                        setLinkValue(e.target.value);
                      }}
                    >
                      <option value="">{t("inspector.none")}</option>
                      {allStateOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {selectedNote && (
                <div className="uml-field">
                  <label htmlFor="insp-note-text">{t("inspector.text")}</label>
                  <input
                    id="insp-note-text"
                    className="uml-input"
                    value={primaryText}
                    onChange={(e) => {
                      setPrimaryText(e.target.value);
                    }}
                  />
                </div>
              )}

              <div className="uml-toolbar-group" style={{ marginTop: 8 }}>
                <button
                  type="submit"
                  className="uml-btn uml-btn--primary uml-btn--sm"
                  disabled={busy}
                >
                  <CheckIcon size={13} />
                  <span>{t("action.apply")}</span>
                </button>
                <button
                  type="button"
                  className="uml-btn uml-btn--danger uml-btn--sm"
                  disabled={busy}
                  onClick={handleDelete}
                >
                  <TrashIcon size={13} />
                  <span>{t("action.delete")}</span>
                </button>
              </div>
            </form>
          )}

          <div>
            <div className="uml-section-title">
              {t("inspector.linksCount", { count: crossLinks.length })}
            </div>
            {crossLinks.length === 0 ? (
              <div className="uml-empty-subtle">{t("inspector.noLinks")}</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {crossLinks.map((link, idx) => {
                  const jumpLabel =
                    link.targetViewKind === "state"
                      ? t("inspector.jumpState")
                      : t("inspector.jumpSequence");
                  const jumpTitle =
                    link.targetViewKind === "state"
                      ? t("inspector.jumpStateTitle")
                      : t("inspector.jumpSequenceTitle");
                  return (
                    <div
                      key={`${link.targetViewId}-${link.targetElementId}-${idx}`}
                      className="uml-link-card"
                    >
                      <span className="uml-badge uml-badge--accent">
                        {link.relation}
                      </span>
                      <div className="uml-link-card-summary">
                        {link.summary}
                      </div>
                      <button
                        type="button"
                        className="uml-btn uml-btn--sm"
                        title={jumpTitle}
                        aria-label={jumpTitle}
                        onClick={() => {
                          onJumpCrossView(link);
                        }}
                      >
                        <JumpLinkIcon size={13} />
                        <span>{jumpLabel}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
