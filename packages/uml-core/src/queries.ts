import {
  findCrossViewLinks,
  type CrossViewLink,
  type UmlElementKind,
} from "./context/selection-context.js";
import { computeSequenceGeometry } from "./layout/sequence-geom.js";
import {
  boxesOverlap,
  computeStateGeometry,
  segmentIntersectsBox,
} from "./layout/state-geometry.js";
import type {
  LogicBackbone,
  UmlDocument,
  UmlInteraction,
  UmlStateMachine,
  UmlView,
} from "./schema.js";
import { validateUmlDocument, type ValidationDiagnostic } from "./validate.js";

export interface DocumentSummary {
  id: string;
  title: string;
  description?: string;
  schemaVersion: "1.0";
  counts: {
    entities: number;
    events: number;
    stateMachines: number;
    interactions: number;
    views: number;
    crossViewLinks: number;
  };
  views: Array<{
    id: string;
    kind: "state" | "sequence";
    title: string;
    targetModelId: string;
  }>;
}

export function getDocumentSummary(doc: UmlDocument): DocumentSummary {
  let crossViewLinks = 0;
  for (const interaction of doc.backbone.interactions) {
    for (const msg of interaction.messages) {
      if (msg.triggersTransition) crossViewLinks += 1;
    }
    for (const inv of interaction.stateInvariants) {
      if (inv.stateRef) crossViewLinks += 1;
    }
  }

  return {
    id: doc.id,
    title: doc.title,
    ...(doc.description !== undefined ? { description: doc.description } : {}),
    schemaVersion: doc.schemaVersion,
    counts: {
      entities: doc.backbone.entities.length,
      events: doc.backbone.events.length,
      stateMachines: doc.backbone.stateMachines.length,
      interactions: doc.backbone.interactions.length,
      views: doc.views.length,
      crossViewLinks,
    },
    views: doc.views.map((v) => ({
      id: v.id,
      kind: v.kind,
      title: v.title,
      targetModelId: v.kind === "state" ? v.stateMachineId : v.interactionId,
    })),
  };
}

export type BackboneSection =
  "all" | "entities" | "events" | "stateMachines" | "interactions";

export function getBackbone(
  doc: UmlDocument,
  options?: { section?: BackboneSection },
): Partial<LogicBackbone> {
  const section = options?.section ?? "all";
  switch (section) {
    case "all":
      return doc.backbone;
    case "entities":
      return { entities: doc.backbone.entities };
    case "events":
      return { events: doc.backbone.events };
    case "stateMachines":
      return { stateMachines: doc.backbone.stateMachines };
    case "interactions":
      return { interactions: doc.backbone.interactions };
  }
}

export interface GetViewResult {
  view: UmlView;
  stateMachine?: UmlStateMachine;
  interaction?: UmlInteraction;
  crossViewLinks: CrossViewLink[];
}

export function getView(
  doc: UmlDocument,
  options: { viewId: string },
): GetViewResult {
  const view = doc.views.find((v) => v.id === options.viewId);
  if (!view) {
    throw new Error(`View "${options.viewId}" not found.`);
  }

  const links: CrossViewLink[] = [];
  if (view.kind === "state") {
    const sm = doc.backbone.stateMachines.find(
      (m) => m.id === view.stateMachineId,
    );
    if (!sm) {
      throw new Error(
        `State view "${view.id}" references missing state machine "${view.stateMachineId}".`,
      );
    }
    for (const state of sm.states) {
      links.push(...findCrossViewLinks(doc, view.id, "state", state.id));
    }
    for (const tr of sm.transitions) {
      links.push(...findCrossViewLinks(doc, view.id, "transition", tr.id));
    }
    return { view, stateMachine: sm, crossViewLinks: links };
  }

  const interaction = doc.backbone.interactions.find(
    (item) => item.id === view.interactionId,
  );
  if (!interaction) {
    throw new Error(
      `Sequence view "${view.id}" references missing interaction "${view.interactionId}".`,
    );
  }
  for (const p of interaction.participants) {
    links.push(...findCrossViewLinks(doc, view.id, "participant", p.id));
  }
  for (const m of interaction.messages) {
    links.push(...findCrossViewLinks(doc, view.id, "message", m.id));
  }
  for (const inv of interaction.stateInvariants) {
    links.push(...findCrossViewLinks(doc, view.id, "stateInvariant", inv.id));
  }
  return { view, interaction, crossViewLinks: links };
}

export interface InspectElementResult {
  elementId: string;
  elementKind: UmlElementKind | "entity" | "event";
  viewId?: string;
  element: Record<string, unknown>;
  layout?: Record<string, unknown>;
  neighbors: Record<string, unknown>;
  crossViewLinks: CrossViewLink[];
}

export function inspectElement(
  doc: UmlDocument,
  options: { elementId: string; viewId?: string },
): InspectElementResult {
  const { elementId, viewId } = options;

  const candidateViews = viewId
    ? doc.views.filter((v) => v.id === viewId)
    : doc.views;

  for (const view of candidateViews) {
    if (view.kind === "state") {
      const sm = doc.backbone.stateMachines.find(
        (m) => m.id === view.stateMachineId,
      );
      if (!sm) continue;

      const state = sm.states.find((s) => s.id === elementId);
      if (state) {
        const nodeLayout = view.layout.nodes[state.id];
        return {
          elementId: state.id,
          elementKind: "state",
          viewId: view.id,
          element: state as unknown as Record<string, unknown>,
          ...(nodeLayout
            ? { layout: nodeLayout as unknown as Record<string, unknown> }
            : {}),
          neighbors: {
            parentState: state.parentStateId
              ? sm.states.find((s) => s.id === state.parentStateId)
              : undefined,
            childStates: sm.states.filter((s) => s.parentStateId === state.id),
            incomingTransitions: sm.transitions.filter(
              (t) => t.targetStateId === state.id,
            ),
            outgoingTransitions: sm.transitions.filter(
              (t) => t.sourceStateId === state.id,
            ),
          },
          crossViewLinks: findCrossViewLinks(doc, view.id, "state", state.id),
        };
      }

      const tr = sm.transitions.find((t) => t.id === elementId);
      if (tr) {
        const edgeLayout = view.layout.edges[tr.id];
        return {
          elementId: tr.id,
          elementKind: "transition",
          viewId: view.id,
          element: tr as unknown as Record<string, unknown>,
          ...(edgeLayout
            ? { layout: edgeLayout as unknown as Record<string, unknown> }
            : {}),
          neighbors: {
            sourceState: sm.states.find((s) => s.id === tr.sourceStateId),
            targetState: sm.states.find((s) => s.id === tr.targetStateId),
            event: tr.eventId
              ? doc.backbone.events.find((e) => e.id === tr.eventId)
              : undefined,
          },
          crossViewLinks: findCrossViewLinks(doc, view.id, "transition", tr.id),
        };
      }
    } else {
      const interaction = doc.backbone.interactions.find(
        (item) => item.id === view.interactionId,
      );
      if (!interaction) continue;

      const participant = interaction.participants.find(
        (p) => p.id === elementId,
      );
      if (participant) {
        return {
          elementId: participant.id,
          elementKind: "participant",
          viewId: view.id,
          element: participant as unknown as Record<string, unknown>,
          neighbors: {
            entity: doc.backbone.entities.find(
              (e) => e.id === participant.entityId,
            ),
            sentMessages: interaction.messages.filter(
              (m) => m.fromParticipantId === participant.id,
            ),
            receivedMessages: interaction.messages.filter(
              (m) => m.toParticipantId === participant.id,
            ),
          },
          crossViewLinks: findCrossViewLinks(
            doc,
            view.id,
            "participant",
            participant.id,
          ),
        };
      }

      const msg = interaction.messages.find((m) => m.id === elementId);
      if (msg) {
        return {
          elementId: msg.id,
          elementKind: "message",
          viewId: view.id,
          element: msg as unknown as Record<string, unknown>,
          neighbors: {
            fromParticipant: interaction.participants.find(
              (p) => p.id === msg.fromParticipantId,
            ),
            toParticipant: interaction.participants.find(
              (p) => p.id === msg.toParticipantId,
            ),
            event: msg.eventId
              ? doc.backbone.events.find((e) => e.id === msg.eventId)
              : undefined,
          },
          crossViewLinks: findCrossViewLinks(doc, view.id, "message", msg.id),
        };
      }

      const frag = interaction.fragments.find((f) => f.id === elementId);
      if (frag) {
        const msgIdSet = new Set(frag.operands.flatMap((op) => op.messageIds));
        return {
          elementId: frag.id,
          elementKind: "fragment",
          viewId: view.id,
          element: frag as unknown as Record<string, unknown>,
          neighbors: {
            messages: interaction.messages.filter((m) => msgIdSet.has(m.id)),
          },
          crossViewLinks: [],
        };
      }

      const inv = interaction.stateInvariants.find((i) => i.id === elementId);
      if (inv) {
        return {
          elementId: inv.id,
          elementKind: "stateInvariant",
          viewId: view.id,
          element: inv as unknown as Record<string, unknown>,
          neighbors: {
            participant: interaction.participants.find(
              (p) => p.id === inv.participantId,
            ),
          },
          crossViewLinks: findCrossViewLinks(
            doc,
            view.id,
            "stateInvariant",
            inv.id,
          ),
        };
      }

      const note = interaction.notes.find((n) => n.id === elementId);
      if (note) {
        return {
          elementId: note.id,
          elementKind: "note",
          viewId: view.id,
          element: note as unknown as Record<string, unknown>,
          neighbors: {
            targetParticipants: interaction.participants.filter((p) =>
              note.targetParticipantIds.includes(p.id),
            ),
          },
          crossViewLinks: [],
        };
      }
    }
  }

  // Fallback to top-level shared entities & events
  const entity = doc.backbone.entities.find((e) => e.id === elementId);
  if (entity) {
    return {
      elementId: entity.id,
      elementKind: "entity",
      element: entity as unknown as Record<string, unknown>,
      neighbors: {
        ownedStateMachines: doc.backbone.stateMachines.filter(
          (m) => m.ownerEntityId === entity.id,
        ),
        participants: doc.backbone.interactions.flatMap((i) =>
          i.participants
            .filter((p) => p.entityId === entity.id)
            .map((p) => ({ interactionId: i.id, participant: p })),
        ),
      },
      crossViewLinks: [],
    };
  }

  const event = doc.backbone.events.find((e) => e.id === elementId);
  if (event) {
    return {
      elementId: event.id,
      elementKind: "event",
      element: event as unknown as Record<string, unknown>,
      neighbors: {
        transitions: doc.backbone.stateMachines.flatMap((m) =>
          m.transitions
            .filter((t) => t.eventId === event.id)
            .map((t) => ({ stateMachineId: m.id, transition: t })),
        ),
        messages: doc.backbone.interactions.flatMap((i) =>
          i.messages
            .filter((m) => m.eventId === event.id)
            .map((m) => ({ interactionId: i.id, message: m })),
        ),
      },
      crossViewLinks: [],
    };
  }

  throw new Error(
    `Element "${elementId}" not found${viewId ? ` in view "${viewId}"` : ""}.`,
  );
}

export function validateDocument(doc: UmlDocument): {
  valid: boolean;
  errors: ValidationDiagnostic[];
  warnings: ValidationDiagnostic[];
} {
  const result = validateUmlDocument(doc);
  return {
    valid: result.valid,
    errors: result.errors,
    warnings: result.warnings,
  };
}

export interface StateViewLayoutReport {
  viewId: string;
  kind: "state";
  direction: "RIGHT" | "DOWN";
  nodeCount: number;
  unpositionedNodeIds: string[];
  overlappingPairs: Array<[string, string]>;
  tightSpacingPairs: Array<{ pair: [string, string]; gap: number }>;
  labelOverlaps: Array<{ transitionId: string; elementId: string }>;
  edgeNodeIntersections: Array<{ transitionId: string; stateId: string }>;
  labelEdgeIntersections: Array<{
    transitionId: string;
    otherTransitionId: string;
  }>;
  boundingBox: { minX: number; minY: number; width: number; height: number };
}

export interface SequenceViewLayoutReport {
  viewId: string;
  kind: "sequence";
  participantCount: number;
  messageCount: number;
  activationCount: number;
  fragmentCount: number;
  invariantCount: number;
  noteCount: number;
  width: number;
  height: number;
}

export type ViewLayoutReport = StateViewLayoutReport | SequenceViewLayoutReport;

/** Inspects spatial quality of a view (overlaps, tight spacing, unpositioned nodes, bounding box). */
export function inspectViewLayout(
  doc: UmlDocument,
  options: { viewId: string },
): ViewLayoutReport {
  const view = doc.views.find((v) => v.id === options.viewId);
  if (!view) {
    throw new Error(`View "${options.viewId}" not found.`);
  }

  if (view.kind === "sequence") {
    const geom = computeSequenceGeometry(doc, view);
    return {
      viewId: view.id,
      kind: "sequence",
      participantCount: geom.participants.length,
      messageCount: geom.messages.length,
      activationCount: geom.activations.length,
      fragmentCount: geom.fragments.length,
      invariantCount: geom.invariants.length,
      noteCount: geom.notes.length,
      width: geom.width,
      height: geom.height,
    };
  }

  const sm = doc.backbone.stateMachines.find(
    (m) => m.id === view.stateMachineId,
  );
  if (!sm) {
    throw new Error(
      `State view "${view.id}" references missing state machine "${view.stateMachineId}".`,
    );
  }

  const unpositionedNodeIds = sm.states
    .filter((s) => !(s.id in view.layout.nodes))
    .map((s) => s.id);
  const geometry = computeStateGeometry(sm, view, doc.backbone.events);
  const absBoxes = geometry.boxes;
  const labelOverlaps: StateViewLayoutReport["labelOverlaps"] = [];
  const edgeNodeIntersections: StateViewLayoutReport["edgeNodeIntersections"] =
    [];
  const labelEdgeIntersections: StateViewLayoutReport["labelEdgeIntersections"] =
    [];
  for (const edge of geometry.edges) {
    const tr = sm.transitions.find((t) => t.id === edge.id)!;
    const excluded = new Set([tr.sourceStateId, tr.targetStateId]);
    for (const id of [...excluded]) {
      let parent = sm.states.find((s) => s.id === id)?.parentStateId;
      while (parent) {
        excluded.add(parent);
        parent = sm.states.find((s) => s.id === parent)?.parentStateId;
      }
    }
    for (const state of sm.states) {
      if (
        !excluded.has(state.id) &&
        edge.points
          .slice(1)
          .some((p, i) =>
            segmentIntersectsBox(edge.points[i]!, p, absBoxes.get(state.id)!),
          )
      ) {
        edgeNodeIntersections.push({
          transitionId: edge.id,
          stateId: state.id,
        });
      }
    }
  }
  for (const [index, edge] of geometry.edges.entries()) {
    if (!edge.label) continue;
    for (const other of geometry.edges) {
      if (
        edge.id !== other.id &&
        other.points
          .slice(1)
          .some((p, i) =>
            segmentIntersectsBox(other.points[i]!, p, edge.labelBox),
          )
      ) {
        labelEdgeIntersections.push({
          transitionId: edge.id,
          otherTransitionId: other.id,
        });
      }
    }
    for (const state of sm.states) {
      const box = absBoxes.get(state.id)!;
      const obstacle =
        state.kind === "composite" ? { ...box, height: 32 } : box;
      if (boxesOverlap(edge.labelBox, obstacle)) {
        labelOverlaps.push({ transitionId: edge.id, elementId: state.id });
      }
    }
    for (const other of geometry.edges.slice(0, index)) {
      if (other.label && boxesOverlap(edge.labelBox, other.labelBox)) {
        labelOverlaps.push({ transitionId: edge.id, elementId: other.id });
      }
    }
  }

  const overlappingPairs: Array<[string, string]> = [];
  const tightSpacingPairs: Array<{ pair: [string, string]; gap: number }> = [];

  for (let i = 0; i < sm.states.length; i += 1) {
    const a = sm.states[i]!;
    const boxA = absBoxes.get(a.id)!;
    for (let j = i + 1; j < sm.states.length; j += 1) {
      const b = sm.states[j]!;
      // Only compare siblings (same parentStateId) so parent-child containment isn't flagged as overlap
      if (a.parentStateId !== b.parentStateId) continue;
      const boxB = absBoxes.get(b.id)!;

      const gapX = Math.max(
        boxB.x - (boxA.x + boxA.width),
        boxA.x - (boxB.x + boxB.width),
      );
      const gapY = Math.max(
        boxB.y - (boxA.y + boxA.height),
        boxA.y - (boxB.y + boxB.height),
      );

      if (gapX < 0 && gapY < 0) {
        overlappingPairs.push([a.id, b.id]);
      } else {
        const edgeGap = Math.max(gapX, gapY);
        if (edgeGap >= 0 && edgeGap < 16) {
          tightSpacingPairs.push({
            pair: [a.id, b.id],
            gap: Math.round(edgeGap * 100) / 100,
          });
        }
      }
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const box of absBoxes.values()) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }

  return {
    viewId: view.id,
    kind: "state",
    direction: view.layout.direction,
    nodeCount: sm.states.length,
    unpositionedNodeIds,
    overlappingPairs,
    tightSpacingPairs,
    labelOverlaps,
    edgeNodeIntersections,
    labelEdgeIntersections,
    boundingBox: {
      minX: Math.round(minX * 100) / 100,
      minY: Math.round(minY * 100) / 100,
      width: Math.round((maxX - minX) * 100) / 100,
      height: Math.round((maxY - minY) * 100) / 100,
    },
  };
}
