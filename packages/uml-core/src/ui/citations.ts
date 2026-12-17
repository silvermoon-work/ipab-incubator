import type { ViewerSelectionTarget } from "@ipab/viewer-sdk/view";
import type { UmlSelection } from "../context/selection-context.js";
import {
  formatTransitionLabel,
  type UmlDocument,
  type UmlView,
} from "../schema.js";

export const viewLocator = (viewId: string): string =>
  `uml/view/${encodeURIComponent(viewId)}`;

export const elementLocator = (
  viewId: string,
  kind: string,
  id: string,
): string => `${viewLocator(viewId)}/${kind}/${encodeURIComponent(id)}`;

export function citationAttributes(target: ViewerSelectionTarget) {
  return {
    "data-ipab-target": target.locator,
    "data-ipab-label": target.label,
    "data-ipab-kind": target.kind,
    "data-ipab-excerpt": target.excerpt ?? target.label,
    tabIndex: 0,
  };
}

export interface UmlCitationTarget extends ViewerSelectionTarget {
  selection: UmlSelection;
}

export function getViewTargets(
  doc: UmlDocument,
  view: UmlView,
): UmlCitationTarget[] {
  const target = (
    kind: UmlSelection["elementKind"],
    id: string,
    label: string,
  ): UmlCitationTarget => ({
    locator: elementLocator(view.id, kind, id),
    label,
    kind,
    excerpt: label,
    selection: { elementKind: kind, elementId: id, label },
  });
  if (view.kind === "state") {
    const machine = doc.backbone.stateMachines.find(
      (item) => item.id === view.stateMachineId,
    );
    return machine
      ? [
          ...machine.states.map((state) =>
            target("state", state.id, state.name || state.id),
          ),
          ...machine.transitions.map((transition) =>
            target(
              "transition",
              transition.id,
              formatTransitionLabel(
                transition,
                doc.backbone.events.find(
                  (event) => event.id === transition.eventId,
                ),
              ) || transition.id,
            ),
          ),
        ]
      : [];
  }
  const interaction = doc.backbone.interactions.find(
    (item) => item.id === view.interactionId,
  );
  return interaction
    ? [
        ...[...interaction.participants]
          .sort((a, b) => a.order - b.order)
          .map((participant) =>
            target(
              "participant",
              participant.id,
              participant.alias ||
                doc.backbone.entities.find(
                  (entity) => entity.id === participant.entityId,
                )?.name ||
                participant.entityId,
            ),
          ),
        ...[...interaction.messages]
          .sort((a, b) => a.order - b.order)
          .map((message) => target("message", message.id, message.label)),
        ...interaction.fragments.map((fragment) =>
          target(
            "fragment",
            fragment.id,
            `${fragment.kind}: ${fragment.label}`,
          ),
        ),
        ...interaction.stateInvariants.map((invariant) =>
          target("stateInvariant", invariant.id, invariant.label),
        ),
        ...interaction.notes.map((note) => target("note", note.id, note.text)),
      ]
    : [];
}
