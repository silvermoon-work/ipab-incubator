import { importMermaid, type ImportMermaidResult } from "./interop/mermaid.js";
import { reflowStateLayout } from "./layout/state-geometry.js";
import {
  computeStateAutoLayout,
  estimateStateNodeSize,
} from "./layout/state-elk.js";
import {
  stripUndefinedDeep,
  type SequenceView,
  type SequenceViewLayout,
  type StateEdgeLayout,
  type StateLayoutDirection,
  type StateNodeLayout,
  type StateView,
  type UmlDocument,
  type UmlEntity,
  type UmlEvent,
  type UmlFragment,
  type UmlInteraction,
  type UmlMessage,
  type UmlNote,
  type UmlParticipant,
  type UmlState,
  type UmlStateInvariant,
  type UmlStateMachine,
  type UmlTransition,
  type UmlTransitionRef,
  type UmlView,
} from "./schema.js";
import { assertValidUmlDocument } from "./validate.js";

function cloneDoc(doc: UmlDocument): UmlDocument {
  return structuredClone(doc);
}

function upsertById<T extends { id: string }>(
  list: readonly T[],
  item: T,
): T[] {
  const clean = stripUndefinedDeep(item);
  const idx = list.findIndex((existing) => existing.id === clean.id);
  if (idx === -1) {
    return [...list, clean];
  }
  const next = [...list];
  next[idx] = clean;
  return next;
}

function requireStateMachine(
  doc: UmlDocument,
  stateMachineId: string,
): UmlStateMachine {
  const sm = doc.backbone.stateMachines.find((m) => m.id === stateMachineId);
  if (!sm) {
    throw new Error(`State machine "${stateMachineId}" not found.`);
  }
  return sm;
}

function requireInteraction(
  doc: UmlDocument,
  interactionId: string,
): UmlInteraction {
  const interaction = doc.backbone.interactions.find(
    (item) => item.id === interactionId,
  );
  if (!interaction) {
    throw new Error(`Interaction "${interactionId}" not found.`);
  }
  return interaction;
}

export function updateDocumentMeta(
  prev: UmlDocument,
  input: { title?: string; description?: string },
): UmlDocument {
  const next = cloneDoc(prev);
  if (input.title !== undefined) {
    if (input.title.trim().length === 0) {
      throw new Error("Document title must not be empty.");
    }
    next.title = input.title.trim();
  }
  if (input.description !== undefined) {
    if (input.description.trim().length === 0) {
      delete next.description;
    } else {
      next.description = input.description;
    }
  }
  return assertValidUmlDocument(next);
}

export function upsertEntity(prev: UmlDocument, input: UmlEntity): UmlDocument {
  const next = cloneDoc(prev);
  next.backbone.entities = upsertById(next.backbone.entities, input);
  return assertValidUmlDocument(next);
}

export function deleteEntity(
  prev: UmlDocument,
  input: { entityId: string },
): UmlDocument {
  const { entityId } = input;
  const exists = prev.backbone.entities.some((e) => e.id === entityId);
  if (!exists) {
    throw new Error(`Entity "${entityId}" not found.`);
  }

  const referencingMachines = prev.backbone.stateMachines
    .filter((sm) => sm.ownerEntityId === entityId)
    .map((sm) => sm.id);
  const referencingParticipants = prev.backbone.interactions.flatMap((i) =>
    i.participants
      .filter((p) => p.entityId === entityId)
      .map((p) => `${i.id}/${p.id}`),
  );

  if (referencingMachines.length > 0 || referencingParticipants.length > 0) {
    const refs = [
      ...referencingMachines.map((id) => `stateMachine:${id}`),
      ...referencingParticipants.map((id) => `participant:${id}`),
    ];
    throw new Error(
      `Cannot delete entity "${entityId}" because it is still referenced by ${refs.join(", ")}.`,
    );
  }

  const next = cloneDoc(prev);
  next.backbone.entities = next.backbone.entities.filter(
    (e) => e.id !== entityId,
  );
  return assertValidUmlDocument(next);
}

export function upsertEvent(prev: UmlDocument, input: UmlEvent): UmlDocument {
  const next = cloneDoc(prev);
  next.backbone.events = upsertById(next.backbone.events, input);
  return assertValidUmlDocument(next);
}

export function deleteEvent(
  prev: UmlDocument,
  input: { eventId: string },
): UmlDocument {
  const { eventId } = input;
  if (!prev.backbone.events.some((e) => e.id === eventId)) {
    throw new Error(`Event "${eventId}" not found.`);
  }
  const next = cloneDoc(prev);
  next.backbone.events = next.backbone.events.filter((e) => e.id !== eventId);
  for (const sm of next.backbone.stateMachines) {
    for (const tr of sm.transitions) {
      if (tr.eventId === eventId) delete tr.eventId;
    }
  }
  for (const interaction of next.backbone.interactions) {
    for (const msg of interaction.messages) {
      if (msg.eventId === eventId) delete msg.eventId;
    }
  }
  return assertValidUmlDocument(next);
}

export function createStateMachine(
  prev: UmlDocument,
  input: {
    id: string;
    name: string;
    ownerEntityId?: string;
    description?: string;
  },
): UmlDocument {
  if (prev.backbone.stateMachines.some((m) => m.id === input.id)) {
    throw new Error(`State machine "${input.id}" already exists.`);
  }
  const next = cloneDoc(prev);
  next.backbone.stateMachines.push({
    id: input.id,
    name: input.name,
    ...(input.ownerEntityId !== undefined
      ? { ownerEntityId: input.ownerEntityId }
      : {}),
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    states: [],
    transitions: [],
  });
  return assertValidUmlDocument(next);
}

export function upsertState(
  prev: UmlDocument,
  input: { stateMachineId: string; state: UmlState },
): UmlDocument {
  const next = cloneDoc(prev);
  const sm = requireStateMachine(next, input.stateMachineId);
  sm.states = upsertById(sm.states, input.state);
  return assertValidUmlDocument(next);
}

export function deleteState(
  prev: UmlDocument,
  input: { stateMachineId: string; stateId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const sm = requireStateMachine(next, input.stateMachineId);
  if (!sm.states.some((s) => s.id === input.stateId)) {
    throw new Error(
      `State "${input.stateId}" not found in state machine "${input.stateMachineId}".`,
    );
  }

  // Collect target state and any descendant states inside a composite state
  const removedStateIds = new Set<string>([input.stateId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of sm.states) {
      if (
        s.parentStateId !== undefined &&
        removedStateIds.has(s.parentStateId) &&
        !removedStateIds.has(s.id)
      ) {
        removedStateIds.add(s.id);
        grew = true;
      }
    }
  }

  const removedTransitionIds = new Set<string>(
    sm.transitions
      .filter(
        (tr) =>
          removedStateIds.has(tr.sourceStateId) ||
          removedStateIds.has(tr.targetStateId),
      )
      .map((tr) => tr.id),
  );

  sm.states = sm.states.filter((s) => !removedStateIds.has(s.id));
  sm.transitions = sm.transitions.filter(
    (tr) => !removedTransitionIds.has(tr.id),
  );

  // Cascade StateView layout entries
  for (const view of next.views) {
    if (view.kind === "state" && view.stateMachineId === input.stateMachineId) {
      for (const sid of removedStateIds) {
        delete view.layout.nodes[sid];
      }
      for (const tid of removedTransitionIds) {
        delete view.layout.edges[tid];
      }
    }
  }

  // Cascade cross-diagram references in interactions
  for (const interaction of next.backbone.interactions) {
    for (const inv of interaction.stateInvariants) {
      if (
        inv.stateRef?.stateMachineId === input.stateMachineId &&
        removedStateIds.has(inv.stateRef.stateId)
      ) {
        delete inv.stateRef;
      }
    }
    for (const msg of interaction.messages) {
      if (
        msg.triggersTransition?.stateMachineId === input.stateMachineId &&
        removedTransitionIds.has(msg.triggersTransition.transitionId)
      ) {
        delete msg.triggersTransition;
      }
    }
  }

  return assertValidUmlDocument(next);
}

export function upsertTransition(
  prev: UmlDocument,
  input: { stateMachineId: string; transition: UmlTransition },
): UmlDocument {
  const next = cloneDoc(prev);
  const sm = requireStateMachine(next, input.stateMachineId);
  sm.transitions = upsertById(sm.transitions, input.transition);
  return assertValidUmlDocument(next);
}

export function deleteTransition(
  prev: UmlDocument,
  input: { stateMachineId: string; transitionId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const sm = requireStateMachine(next, input.stateMachineId);
  if (!sm.transitions.some((t) => t.id === input.transitionId)) {
    throw new Error(
      `Transition "${input.transitionId}" not found in state machine "${input.stateMachineId}".`,
    );
  }

  sm.transitions = sm.transitions.filter((t) => t.id !== input.transitionId);

  for (const view of next.views) {
    if (view.kind === "state" && view.stateMachineId === input.stateMachineId) {
      delete view.layout.edges[input.transitionId];
    }
  }

  for (const interaction of next.backbone.interactions) {
    for (const msg of interaction.messages) {
      if (
        msg.triggersTransition?.stateMachineId === input.stateMachineId &&
        msg.triggersTransition.transitionId === input.transitionId
      ) {
        delete msg.triggersTransition;
      }
    }
  }

  return assertValidUmlDocument(next);
}

export function createInteraction(
  prev: UmlDocument,
  input: { id: string; name: string; description?: string },
): UmlDocument {
  if (prev.backbone.interactions.some((item) => item.id === input.id)) {
    throw new Error(`Interaction "${input.id}" already exists.`);
  }
  const next = cloneDoc(prev);
  next.backbone.interactions.push({
    id: input.id,
    name: input.name,
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    participants: [],
    messages: [],
    fragments: [],
    stateInvariants: [],
    notes: [],
  });
  return assertValidUmlDocument(next);
}

export function upsertParticipant(
  prev: UmlDocument,
  input: { interactionId: string; participant: UmlParticipant },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  const existed = interaction.participants.some(
    (p) => p.id === input.participant.id,
  );
  interaction.participants = upsertById(
    interaction.participants,
    input.participant,
  );
  if (!existed) {
    for (const view of next.views) {
      if (
        view.kind === "sequence" &&
        view.interactionId === input.interactionId &&
        view.layout.participantOrder
      ) {
        if (!view.layout.participantOrder.includes(input.participant.id)) {
          view.layout.participantOrder.push(input.participant.id);
        }
      }
    }
  }
  return assertValidUmlDocument(next);
}

export function reorderParticipants(
  prev: UmlDocument,
  input: { interactionId: string; participantIds: readonly string[] },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  const map = new Map(interaction.participants.map((p) => [p.id, p]));
  const ordered: UmlParticipant[] = [];
  const seen = new Set<string>();

  for (const id of input.participantIds) {
    const p = map.get(id);
    if (!p) {
      throw new Error(
        `Participant "${id}" not found in interaction "${input.interactionId}".`,
      );
    }
    if (!seen.has(id)) {
      ordered.push(p);
      seen.add(id);
    }
  }
  for (const p of interaction.participants) {
    if (!seen.has(p.id)) ordered.push(p);
  }
  ordered.forEach((p, idx) => {
    p.order = idx;
  });
  interaction.participants = ordered;

  for (const view of next.views) {
    if (
      view.kind === "sequence" &&
      view.interactionId === input.interactionId
    ) {
      view.layout.participantOrder = ordered.map((p) => p.id);
    }
  }
  return assertValidUmlDocument(next);
}

export function deleteParticipant(
  prev: UmlDocument,
  input: { interactionId: string; participantId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  if (!interaction.participants.some((p) => p.id === input.participantId)) {
    throw new Error(
      `Participant "${input.participantId}" not found in interaction "${input.interactionId}".`,
    );
  }

  interaction.participants = interaction.participants
    .filter((p) => p.id !== input.participantId)
    .map((p, idx) => ({ ...p, order: idx }));

  const removedMsgIds = new Set(
    interaction.messages
      .filter(
        (m) =>
          m.fromParticipantId === input.participantId ||
          m.toParticipantId === input.participantId,
      )
      .map((m) => m.id),
  );
  interaction.messages = interaction.messages.filter(
    (m) => !removedMsgIds.has(m.id),
  );
  for (const frag of interaction.fragments) {
    for (const op of frag.operands) {
      op.messageIds = op.messageIds.filter((id) => !removedMsgIds.has(id));
    }
  }
  interaction.stateInvariants = interaction.stateInvariants.filter(
    (inv) => inv.participantId !== input.participantId,
  );
  interaction.notes = interaction.notes
    .map((n) => ({
      ...n,
      targetParticipantIds: n.targetParticipantIds.filter(
        (pid) => pid !== input.participantId,
      ),
    }))
    .filter((n) => n.targetParticipantIds.length > 0);

  for (const view of next.views) {
    if (
      view.kind === "sequence" &&
      view.interactionId === input.interactionId &&
      view.layout.participantOrder
    ) {
      view.layout.participantOrder = view.layout.participantOrder.filter(
        (id) => id !== input.participantId,
      );
    }
  }

  return assertValidUmlDocument(next);
}

export function upsertMessage(
  prev: UmlDocument,
  input: { interactionId: string; message: UmlMessage },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  interaction.messages = upsertById(interaction.messages, input.message);
  return assertValidUmlDocument(next);
}

export function reorderMessages(
  prev: UmlDocument,
  input: { interactionId: string; messageIds: readonly string[] },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  const map = new Map(interaction.messages.map((m) => [m.id, m]));
  const ordered: UmlMessage[] = [];
  const seen = new Set<string>();

  for (const id of input.messageIds) {
    const msg = map.get(id);
    if (!msg) {
      throw new Error(
        `Message "${id}" not found in interaction "${input.interactionId}".`,
      );
    }
    if (!seen.has(id)) {
      ordered.push(msg);
      seen.add(id);
    }
  }
  for (const msg of interaction.messages) {
    if (!seen.has(msg.id)) ordered.push(msg);
  }
  ordered.forEach((msg, idx) => {
    msg.order = idx + 1;
  });
  interaction.messages = ordered;
  return assertValidUmlDocument(next);
}

export function deleteMessage(
  prev: UmlDocument,
  input: { interactionId: string; messageId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  if (!interaction.messages.some((m) => m.id === input.messageId)) {
    throw new Error(
      `Message "${input.messageId}" not found in interaction "${input.interactionId}".`,
    );
  }
  interaction.messages = interaction.messages.filter(
    (m) => m.id !== input.messageId,
  );
  for (const frag of interaction.fragments) {
    for (const op of frag.operands) {
      op.messageIds = op.messageIds.filter((id) => id !== input.messageId);
    }
  }
  return assertValidUmlDocument(next);
}

export function linkMessageTransition(
  prev: UmlDocument,
  input: {
    interactionId: string;
    messageId: string;
    triggersTransition: UmlTransitionRef | null;
  },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  const msg = interaction.messages.find((m) => m.id === input.messageId);
  if (!msg) {
    throw new Error(
      `Message "${input.messageId}" not found in interaction "${input.interactionId}".`,
    );
  }
  if (input.triggersTransition === null) {
    delete msg.triggersTransition;
  } else {
    msg.triggersTransition = { ...input.triggersTransition };
  }
  return assertValidUmlDocument(next);
}

export function upsertFragment(
  prev: UmlDocument,
  input: { interactionId: string; fragment: UmlFragment },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  interaction.fragments = upsertById(interaction.fragments, input.fragment);
  return assertValidUmlDocument(next);
}

export function deleteFragment(
  prev: UmlDocument,
  input: { interactionId: string; fragmentId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  const frag = interaction.fragments.find((f) => f.id === input.fragmentId);
  if (!frag) {
    throw new Error(
      `Fragment "${input.fragmentId}" not found in interaction "${input.interactionId}".`,
    );
  }
  const opIds = new Set(frag.operands.map((op) => op.id));
  interaction.fragments = interaction.fragments.filter(
    (f) => f.id !== input.fragmentId,
  );
  for (const msg of interaction.messages) {
    if (msg.fragmentOperandId && opIds.has(msg.fragmentOperandId)) {
      delete msg.fragmentOperandId;
    }
  }
  return assertValidUmlDocument(next);
}

export function upsertStateInvariant(
  prev: UmlDocument,
  input: { interactionId: string; stateInvariant: UmlStateInvariant },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  interaction.stateInvariants = upsertById(
    interaction.stateInvariants,
    input.stateInvariant,
  );
  return assertValidUmlDocument(next);
}

export function deleteStateInvariant(
  prev: UmlDocument,
  input: { interactionId: string; stateInvariantId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  if (
    !interaction.stateInvariants.some((i) => i.id === input.stateInvariantId)
  ) {
    throw new Error(
      `State invariant "${input.stateInvariantId}" not found in interaction "${input.interactionId}".`,
    );
  }
  interaction.stateInvariants = interaction.stateInvariants.filter(
    (i) => i.id !== input.stateInvariantId,
  );
  return assertValidUmlDocument(next);
}

export function upsertNote(
  prev: UmlDocument,
  input: { interactionId: string; note: UmlNote },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  interaction.notes = upsertById(interaction.notes, input.note);
  return assertValidUmlDocument(next);
}

export function deleteNote(
  prev: UmlDocument,
  input: { interactionId: string; noteId: string },
): UmlDocument {
  const next = cloneDoc(prev);
  const interaction = requireInteraction(next, input.interactionId);
  if (!interaction.notes.some((n) => n.id === input.noteId)) {
    throw new Error(
      `Note "${input.noteId}" not found in interaction "${input.interactionId}".`,
    );
  }
  interaction.notes = interaction.notes.filter((n) => n.id !== input.noteId);
  return assertValidUmlDocument(next);
}

export function createView(prev: UmlDocument, input: UmlView): UmlDocument {
  if (prev.views.some((v) => v.id === input.id)) {
    throw new Error(`View "${input.id}" already exists.`);
  }
  const next = cloneDoc(prev);
  next.views.push(stripUndefinedDeep(input));
  return assertValidUmlDocument(next);
}

export function deleteView(
  prev: UmlDocument,
  input: { viewId: string },
): UmlDocument {
  if (!prev.views.some((v) => v.id === input.viewId)) {
    throw new Error(`View "${input.viewId}" not found.`);
  }
  const next = cloneDoc(prev);
  next.views = next.views.filter((v) => v.id !== input.viewId);
  return assertValidUmlDocument(next);
}

export function updateStateLayout(
  prev: UmlDocument,
  input: {
    viewId: string;
    direction?: StateLayoutDirection;
    nodes?: Record<string, StateNodeLayout>;
    edges?: Record<string, StateEdgeLayout>;
  },
): UmlDocument {
  const next = cloneDoc(prev);
  const view = next.views.find(
    (v): v is StateView => v.id === input.viewId && v.kind === "state",
  );
  if (!view) {
    throw new Error(`State view "${input.viewId}" not found.`);
  }
  if (input.direction !== undefined) {
    view.layout.direction = input.direction;
  }
  if (input.nodes) {
    const sm = next.backbone.stateMachines.find(
      (m) => m.id === view.stateMachineId,
    )!;
    view.layout = reflowStateLayout(sm, view.layout, input.nodes);
    for (const [nodeId, nodeLayout] of Object.entries(input.nodes)) {
      view.layout.nodes[nodeId] = stripUndefinedDeep(nodeLayout);
    }
  }
  if (input.edges) {
    for (const [edgeId, edgeLayout] of Object.entries(input.edges)) {
      view.layout.edges[edgeId] = stripUndefinedDeep(edgeLayout);
    }
  }
  return assertValidUmlDocument(next);
}

export type StateAlignMode =
  | "left"
  | "centerX"
  | "right"
  | "top"
  | "centerY"
  | "bottom"
  | "distributeH"
  | "distributeV";

export function alignStateNodes(
  prev: UmlDocument,
  input: {
    viewId: string;
    stateIds: readonly string[];
    mode: StateAlignMode;
  },
): UmlDocument {
  const view = prev.views.find(
    (v): v is StateView => v.id === input.viewId && v.kind === "state",
  );
  if (!view) {
    throw new Error(`State view "${input.viewId}" not found.`);
  }
  const sm = requireStateMachine(prev, view.stateMachineId);
  const stateMap = new Map(sm.states.map((s) => [s.id, s]));

  const entries = input.stateIds
    .map((id) => {
      const state = stateMap.get(id);
      if (!state) return undefined;
      const layout = view.layout.nodes[id] ?? { x: 0, y: 0 };
      const est = estimateStateNodeSize(state);
      return {
        id,
        x: layout.x,
        y: layout.y,
        width: layout.width ?? est.width,
        height: layout.height ?? est.height,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== undefined);

  if (entries.length < 2) {
    return prev;
  }

  const updates: Record<string, StateNodeLayout> = {};

  switch (input.mode) {
    case "left": {
      const targetX = Math.min(...entries.map((e) => e.x));
      for (const e of entries) {
        updates[e.id] = {
          x: targetX,
          y: e.y,
          width: e.width,
          height: e.height,
        };
      }
      break;
    }
    case "right": {
      const targetRight = Math.max(...entries.map((e) => e.x + e.width));
      for (const e of entries) {
        updates[e.id] = {
          x: Math.round((targetRight - e.width) * 100) / 100,
          y: e.y,
          width: e.width,
          height: e.height,
        };
      }
      break;
    }
    case "centerX": {
      const avgCx =
        entries.reduce((sum, e) => sum + e.x + e.width / 2, 0) / entries.length;
      for (const e of entries) {
        updates[e.id] = {
          x: Math.round((avgCx - e.width / 2) * 100) / 100,
          y: e.y,
          width: e.width,
          height: e.height,
        };
      }
      break;
    }
    case "top": {
      const targetY = Math.min(...entries.map((e) => e.y));
      for (const e of entries) {
        updates[e.id] = {
          x: e.x,
          y: targetY,
          width: e.width,
          height: e.height,
        };
      }
      break;
    }
    case "bottom": {
      const targetBottom = Math.max(...entries.map((e) => e.y + e.height));
      for (const e of entries) {
        updates[e.id] = {
          x: e.x,
          y: Math.round((targetBottom - e.height) * 100) / 100,
          width: e.width,
          height: e.height,
        };
      }
      break;
    }
    case "centerY": {
      const avgCy =
        entries.reduce((sum, e) => sum + e.y + e.height / 2, 0) /
        entries.length;
      for (const e of entries) {
        updates[e.id] = {
          x: e.x,
          y: Math.round((avgCy - e.height / 2) * 100) / 100,
          width: e.width,
          height: e.height,
        };
      }
      break;
    }
    case "distributeH": {
      const sorted = [...entries].sort((a, b) => a.x - b.x);
      const first = sorted[0]!;
      const last = sorted[sorted.length - 1]!;
      const totalWidth = sorted.reduce((sum, e) => sum + e.width, 0);
      const span = last.x + last.width - first.x;
      const gap =
        sorted.length > 1
          ? Math.max(24, (span - totalWidth) / (sorted.length - 1))
          : 0;
      let cursor = first.x;
      for (const e of sorted) {
        updates[e.id] = {
          x: Math.round(cursor * 100) / 100,
          y: e.y,
          width: e.width,
          height: e.height,
        };
        cursor += e.width + gap;
      }
      break;
    }
    case "distributeV": {
      const sorted = [...entries].sort((a, b) => a.y - b.y);
      const first = sorted[0]!;
      const last = sorted[sorted.length - 1]!;
      const totalHeight = sorted.reduce((sum, e) => sum + e.height, 0);
      const span = last.y + last.height - first.y;
      const gap =
        sorted.length > 1
          ? Math.max(24, (span - totalHeight) / (sorted.length - 1))
          : 0;
      let cursor = first.y;
      for (const e of sorted) {
        updates[e.id] = {
          x: e.x,
          y: Math.round(cursor * 100) / 100,
          width: e.width,
          height: e.height,
        };
        cursor += e.height + gap;
      }
      break;
    }
  }

  return updateStateLayout(prev, { viewId: input.viewId, nodes: updates });
}

export async function autoLayoutStateView(
  prev: UmlDocument,
  input: { viewId: string; direction?: StateLayoutDirection },
): Promise<UmlDocument> {
  const next = cloneDoc(prev);
  const view = next.views.find(
    (v): v is StateView => v.id === input.viewId && v.kind === "state",
  );
  if (!view) {
    throw new Error(`State view "${input.viewId}" not found.`);
  }
  const sm = requireStateMachine(next, view.stateMachineId);
  const direction = input.direction ?? view.layout.direction;
  view.layout = await computeStateAutoLayout(sm, {
    direction,
    events: next.backbone.events,
  });
  return assertValidUmlDocument(next);
}

export function updateSequenceLayout(
  prev: UmlDocument,
  input: { viewId: string; layout: Partial<SequenceViewLayout> },
): UmlDocument {
  const next = cloneDoc(prev);
  const view = next.views.find(
    (v): v is SequenceView => v.id === input.viewId && v.kind === "sequence",
  );
  if (!view) {
    throw new Error(`Sequence view "${input.viewId}" not found.`);
  }
  view.layout = stripUndefinedDeep({
    ...view.layout,
    ...input.layout,
  });
  return assertValidUmlDocument(next);
}

export async function importMermaidIntoDocument(
  prev: UmlDocument,
  input: {
    source: string;
    viewId?: string;
    title?: string;
    mergeIntoBackbone?: boolean;
  },
): Promise<ImportMermaidResult> {
  const parsed = importMermaid(input.source, {
    document: prev,
    ...(input.viewId !== undefined ? { viewId: input.viewId } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.mergeIntoBackbone !== undefined
      ? { mergeIntoBackbone: input.mergeIntoBackbone }
      : {}),
  });

  let document = assertValidUmlDocument(parsed.document);
  if (parsed.diagramType === "stateDiagram-v2") {
    document = await autoLayoutStateView(document, { viewId: parsed.viewId });
  }
  return {
    ...parsed,
    document,
  };
}
