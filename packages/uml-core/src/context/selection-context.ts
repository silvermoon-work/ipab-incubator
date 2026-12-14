import type { McpAppModelContextParams } from "@ipab/open-sdk/viewer/view";
import {
  formatTransitionLabel,
  type UmlDocument,
  type UmlView,
} from "../schema.js";

export type UmlElementKind =
  | "state"
  | "transition"
  | "participant"
  | "message"
  | "fragment"
  | "stateInvariant"
  | "note";

export interface UmlSelection {
  elementKind: UmlElementKind;
  elementId: string;
  label?: string;
}

export type CrossViewLinkRelation =
  | "triggersTransition"
  | "triggeredByMessage"
  | "stateInvariantRef"
  | "observedByInvariant"
  | "entityParticipant"
  | "ownedStateMachine";

export interface CrossViewLink {
  relation: CrossViewLinkRelation;
  targetViewId: string;
  targetViewKind: "state" | "sequence";
  targetElementId: string;
  targetElementKind: UmlElementKind;
  summary: string;
}

export interface SelectionModelContextPayload {
  documentId: string;
  documentTitle: string;
  activeView: {
    id: string;
    kind: "state" | "sequence";
    title: string;
  };
  selection: {
    elementKind: UmlElementKind;
    elementId: string;
    label: string;
  } | null;
  semanticSlice: Record<string, unknown>;
  crossViewLinks: CrossViewLink[];
}

function findStateViewsForMachine(
  doc: UmlDocument,
  stateMachineId: string,
): UmlView[] {
  return doc.views.filter(
    (v) => v.kind === "state" && v.stateMachineId === stateMachineId,
  );
}

function findSequenceViewsForInteraction(
  doc: UmlDocument,
  interactionId: string,
): UmlView[] {
  return doc.views.filter(
    (v) => v.kind === "sequence" && v.interactionId === interactionId,
  );
}

/**
 * Resolves all bidirectional cross-view semantic links for a selected element.
 */
export function findCrossViewLinks(
  doc: UmlDocument,
  activeViewId: string,
  elementKind: UmlElementKind,
  elementId: string,
): CrossViewLink[] {
  const activeView = doc.views.find((v) => v.id === activeViewId);
  if (!activeView) return [];

  const links: CrossViewLink[] = [];
  const entityMap = new Map(doc.backbone.entities.map((e) => [e.id, e]));
  const eventMap = new Map(doc.backbone.events.map((e) => [e.id, e]));

  if (activeView.kind === "state") {
    const sm = doc.backbone.stateMachines.find(
      (m) => m.id === activeView.stateMachineId,
    );
    if (!sm) return [];

    if (elementKind === "state") {
      // Find all sequence state invariants referencing this state
      for (const interaction of doc.backbone.interactions) {
        const seqViews = findSequenceViewsForInteraction(doc, interaction.id);
        for (const inv of interaction.stateInvariants) {
          if (
            inv.stateRef?.stateMachineId === sm.id &&
            inv.stateRef.stateId === elementId
          ) {
            for (const sv of seqViews) {
              links.push({
                relation: "observedByInvariant",
                targetViewId: sv.id,
                targetViewKind: "sequence",
                targetElementId: inv.id,
                targetElementKind: "stateInvariant",
                summary: `Observed by "${inv.label}" in ${sv.title}`,
              });
            }
          }
        }
        // Also find messages triggering transitions entering or leaving this state
        const relatedTrIds = new Set(
          sm.transitions
            .filter(
              (tr) =>
                tr.sourceStateId === elementId ||
                tr.targetStateId === elementId,
            )
            .map((tr) => tr.id),
        );
        for (const msg of interaction.messages) {
          if (
            msg.triggersTransition?.stateMachineId === sm.id &&
            relatedTrIds.has(msg.triggersTransition.transitionId)
          ) {
            for (const sv of seqViews) {
              links.push({
                relation: "triggeredByMessage",
                targetViewId: sv.id,
                targetViewKind: "sequence",
                targetElementId: msg.id,
                targetElementKind: "message",
                summary: `Triggered by message "${msg.label}" in ${sv.title}`,
              });
            }
          }
        }
      }
    } else if (elementKind === "transition") {
      for (const interaction of doc.backbone.interactions) {
        const seqViews = findSequenceViewsForInteraction(doc, interaction.id);
        for (const msg of interaction.messages) {
          if (
            msg.triggersTransition?.stateMachineId === sm.id &&
            msg.triggersTransition.transitionId === elementId
          ) {
            for (const sv of seqViews) {
              links.push({
                relation: "triggeredByMessage",
                targetViewId: sv.id,
                targetViewKind: "sequence",
                targetElementId: msg.id,
                targetElementKind: "message",
                summary: `Triggered by message "${msg.label}" in ${sv.title}`,
              });
            }
          }
        }
      }
    }
  } else {
    const interaction = doc.backbone.interactions.find(
      (item) => item.id === activeView.interactionId,
    );
    if (!interaction) return [];

    if (elementKind === "message") {
      const msg = interaction.messages.find((m) => m.id === elementId);
      if (msg?.triggersTransition) {
        const { stateMachineId, transitionId } = msg.triggersTransition;
        const sm = doc.backbone.stateMachines.find(
          (m) => m.id === stateMachineId,
        );
        const tr = sm?.transitions.find((t) => t.id === transitionId);
        const stateViews = findStateViewsForMachine(doc, stateMachineId);
        if (sm && tr) {
          const srcName =
            sm.states.find((s) => s.id === tr.sourceStateId)?.name ??
            tr.sourceStateId;
          const dstName =
            sm.states.find((s) => s.id === tr.targetStateId)?.name ??
            tr.targetStateId;
          const trLabel = formatTransitionLabel(
            tr,
            tr.eventId ? eventMap.get(tr.eventId) : undefined,
          );
          for (const sv of stateViews) {
            links.push({
              relation: "triggersTransition",
              targetViewId: sv.id,
              targetViewKind: "state",
              targetElementId: tr.id,
              targetElementKind: "transition",
              summary: `Triggers ${srcName} -> ${dstName}${trLabel ? ` (${trLabel})` : ""} in ${sv.title}`,
            });
          }
        }
      }
    } else if (elementKind === "stateInvariant") {
      const inv = interaction.stateInvariants.find((i) => i.id === elementId);
      if (inv?.stateRef) {
        const { stateMachineId, stateId } = inv.stateRef;
        const sm = doc.backbone.stateMachines.find(
          (m) => m.id === stateMachineId,
        );
        const state = sm?.states.find((s) => s.id === stateId);
        const stateViews = findStateViewsForMachine(doc, stateMachineId);
        if (state) {
          for (const sv of stateViews) {
            links.push({
              relation: "stateInvariantRef",
              targetViewId: sv.id,
              targetViewKind: "state",
              targetElementId: state.id,
              targetElementKind: "state",
              summary: `Asserts state "${state.name}" in ${sv.title}`,
            });
          }
        }
      }
    } else if (elementKind === "participant") {
      const participant = interaction.participants.find(
        (p) => p.id === elementId,
      );
      if (participant) {
        const entity = entityMap.get(participant.entityId);
        for (const sm of doc.backbone.stateMachines) {
          if (sm.ownerEntityId === participant.entityId) {
            const stateViews = findStateViewsForMachine(doc, sm.id);
            const firstState = sm.states[0];
            for (const sv of stateViews) {
              if (firstState) {
                links.push({
                  relation: "ownedStateMachine",
                  targetViewId: sv.id,
                  targetViewKind: "state",
                  targetElementId: firstState.id,
                  targetElementKind: "state",
                  summary: `Entity "${entity?.name ?? participant.entityId}" owns state machine "${sm.name}" in ${sv.title}`,
                });
              }
            }
          }
        }
        // Other sequence views sharing the same entity
        for (const otherInt of doc.backbone.interactions) {
          if (otherInt.id === interaction.id) continue;
          const otherP = otherInt.participants.find(
            (p) => p.entityId === participant.entityId,
          );
          if (otherP) {
            for (const sv of findSequenceViewsForInteraction(
              doc,
              otherInt.id,
            )) {
              links.push({
                relation: "entityParticipant",
                targetViewId: sv.id,
                targetViewKind: "sequence",
                targetElementId: otherP.id,
                targetElementKind: "participant",
                summary: `Entity "${entity?.name ?? participant.entityId}" also participates in ${sv.title}`,
              });
            }
          }
        }
      }
    }
  }

  return links;
}

const SELECTION_KIND_LABELS: Readonly<Record<UmlElementKind, string>> = {
  state: "State",
  transition: "Transition",
  participant: "Participant",
  message: "Message",
  fragment: "Fragment",
  stateInvariant: "Invariant",
  note: "Note",
};

/**
 * Builds the standardized MCP Apps `scheduleModelContext` payload mapping the
 * current UI view and selection to the shared Logic Backbone and cross-view links.
 */
export function buildSelectionModelContext(
  doc: UmlDocument,
  activeViewId: string,
  selection: UmlSelection | null,
): McpAppModelContextParams {
  const activeView =
    doc.views.find((v) => v.id === activeViewId) ?? doc.views[0];
  if (!activeView) {
    const emptyPayload = {
      documentId: doc.id,
      documentTitle: doc.title,
      activeView: { id: activeViewId, kind: "state" as const, title: "None" },
      selection: null,
      semanticSlice: {},
      crossViewLinks: [],
    };
    return {
      content: [
        {
          type: "text",
          text: `UML Document "${doc.title}" has no active view.`,
        },
      ],
      structuredContent: emptyPayload,
    };
  }

  const entityMap = new Map(doc.backbone.entities.map((e) => [e.id, e]));
  const eventMap = new Map(doc.backbone.events.map((e) => [e.id, e]));

  let resolvedSelection: SelectionModelContextPayload["selection"] = null;
  let semanticSlice: Record<string, unknown> = {};
  let crossViewLinks: CrossViewLink[] = [];

  if (!selection) {
    if (activeView.kind === "state") {
      const sm = doc.backbone.stateMachines.find(
        (m) => m.id === activeView.stateMachineId,
      );
      if (sm) {
        semanticSlice = {
          stateMachineId: sm.id,
          stateMachineName: sm.name,
          ownerEntity: sm.ownerEntityId
            ? entityMap.get(sm.ownerEntityId)
            : undefined,
          stateCount: sm.states.length,
          transitionCount: sm.transitions.length,
        };
      }
    } else {
      const interaction = doc.backbone.interactions.find(
        (i) => i.id === activeView.interactionId,
      );
      if (interaction) {
        semanticSlice = {
          interactionId: interaction.id,
          interactionName: interaction.name,
          participantCount: interaction.participants.length,
          messageCount: interaction.messages.length,
          fragmentCount: interaction.fragments.length,
        };
      }
    }
  } else {
    crossViewLinks = findCrossViewLinks(
      doc,
      activeView.id,
      selection.elementKind,
      selection.elementId,
    );

    if (activeView.kind === "state") {
      const sm = doc.backbone.stateMachines.find(
        (m) => m.id === activeView.stateMachineId,
      );
      if (sm && selection.elementKind === "state") {
        const state = sm.states.find((s) => s.id === selection.elementId);
        if (state) {
          resolvedSelection = {
            elementKind: "state",
            elementId: state.id,
            label: selection.label ?? state.name,
          };
          semanticSlice = {
            stateMachineId: sm.id,
            state,
            incomingTransitions: sm.transitions.filter(
              (t) => t.targetStateId === state.id,
            ),
            outgoingTransitions: sm.transitions.filter(
              (t) => t.sourceStateId === state.id,
            ),
          };
        }
      } else if (sm && selection.elementKind === "transition") {
        const tr = sm.transitions.find((t) => t.id === selection.elementId);
        if (tr) {
          const evt = tr.eventId ? eventMap.get(tr.eventId) : undefined;
          const label = selection.label ?? formatTransitionLabel(tr, evt);
          resolvedSelection = {
            elementKind: "transition",
            elementId: tr.id,
            label: label || tr.id,
          };
          semanticSlice = {
            stateMachineId: sm.id,
            transition: tr,
            sourceState: sm.states.find((s) => s.id === tr.sourceStateId),
            targetState: sm.states.find((s) => s.id === tr.targetStateId),
            event: evt,
          };
        }
      }
    } else {
      const interaction = doc.backbone.interactions.find(
        (i) => i.id === activeView.interactionId,
      );
      if (interaction) {
        if (selection.elementKind === "participant") {
          const p = interaction.participants.find(
            (item) => item.id === selection.elementId,
          );
          if (p) {
            const entity = entityMap.get(p.entityId);
            resolvedSelection = {
              elementKind: "participant",
              elementId: p.id,
              label: selection.label ?? p.alias ?? entity?.name ?? p.id,
            };
            semanticSlice = {
              interactionId: interaction.id,
              participant: p,
              entity,
            };
          }
        } else if (selection.elementKind === "message") {
          const msg = interaction.messages.find(
            (item) => item.id === selection.elementId,
          );
          if (msg) {
            resolvedSelection = {
              elementKind: "message",
              elementId: msg.id,
              label: selection.label ?? msg.label,
            };
            semanticSlice = {
              interactionId: interaction.id,
              message: msg,
              event: msg.eventId ? eventMap.get(msg.eventId) : undefined,
            };
          }
        } else if (selection.elementKind === "fragment") {
          const frag = interaction.fragments.find(
            (item) => item.id === selection.elementId,
          );
          if (frag) {
            resolvedSelection = {
              elementKind: "fragment",
              elementId: frag.id,
              label: selection.label ?? `${frag.kind}: ${frag.label}`,
            };
            semanticSlice = {
              interactionId: interaction.id,
              fragment: frag,
            };
          }
        } else if (selection.elementKind === "stateInvariant") {
          const inv = interaction.stateInvariants.find(
            (item) => item.id === selection.elementId,
          );
          if (inv) {
            resolvedSelection = {
              elementKind: "stateInvariant",
              elementId: inv.id,
              label: selection.label ?? inv.label,
            };
            semanticSlice = {
              interactionId: interaction.id,
              stateInvariant: inv,
            };
          }
        } else if (selection.elementKind === "note") {
          const note = interaction.notes.find(
            (item) => item.id === selection.elementId,
          );
          if (note) {
            resolvedSelection = {
              elementKind: "note",
              elementId: note.id,
              label: selection.label ?? note.text,
            };
            semanticSlice = {
              interactionId: interaction.id,
              note,
            };
          }
        }
      }
    }
  }

  const payload: SelectionModelContextPayload = {
    documentId: doc.id,
    documentTitle: doc.title,
    activeView: {
      id: activeView.id,
      kind: activeView.kind,
      title: activeView.title,
    },
    selection: resolvedSelection,
    semanticSlice,
    crossViewLinks,
  };

  const linkLine =
    crossViewLinks.length > 0
      ? ` Cross-view links (${crossViewLinks.length}): ${crossViewLinks
          .map((l) => l.summary)
          .join("; ")}.`
      : "";
  const text = resolvedSelection
    ? `${SELECTION_KIND_LABELS[resolvedSelection.elementKind]}: ${resolvedSelection.label} (${resolvedSelection.elementId}) | View "${activeView.title}" (${activeView.kind}) | UML "${doc.title}".${linkLine}`
    : `View: ${activeView.title} (${activeView.kind}) | UML "${doc.title}" | No element selected.`;

  return {
    content: [{ type: "text", text }],
    structuredContent: payload as unknown as Record<string, unknown>,
  };
}
