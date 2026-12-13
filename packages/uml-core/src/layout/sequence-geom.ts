import type {
  SequenceView,
  UmlDocument,
  UmlEntityKind,
  UmlFragmentKind,
  UmlMessageKind,
  UmlParticipant,
  UmlStateRef,
  UmlTransitionRef,
} from "../schema.js";

export interface SequenceParticipantGeom {
  id: string;
  entityId: string;
  entityKind: UmlEntityKind;
  label: string;
  stereotype?: string;
  centerX: number;
  headerX: number;
  headerY: number;
  headerWidth: number;
  headerHeight: number;
  lifelineStartY: number;
  lifelineEndY: number;
  createdAtY?: number;
  destroyedAtY?: number;
}

export interface SequenceActivationGeom {
  id: string;
  participantId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

export interface SequenceMessageGeom {
  id: string;
  order: number;
  kind: UmlMessageKind;
  label: string;
  fromParticipantId: string;
  toParticipantId: string;
  fromX: number;
  toX: number;
  y: number;
  isSelf: boolean;
  selfLoopWidth: number;
  selfLoopHeight: number;
  eventId?: string;
  triggersTransition?: UmlTransitionRef;
}

export interface SequenceFragmentOperandDivider {
  operandId: string;
  guard?: string;
  y: number;
}

export interface SequenceFragmentGeom {
  id: string;
  kind: UmlFragmentKind;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  firstOperandGuard?: string;
  dividers: SequenceFragmentOperandDivider[];
  messageIds: string[];
}

export interface SequenceInvariantGeom {
  id: string;
  participantId: string;
  afterMessageOrder: number;
  label: string;
  centerX: number;
  y: number;
  width: number;
  height: number;
  stateRef?: UmlStateRef;
}

export interface SequenceNoteGeom {
  id: string;
  text: string;
  targetParticipantIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SequenceGeometry {
  viewId: string;
  interactionId: string;
  width: number;
  height: number;
  participants: SequenceParticipantGeom[];
  activations: SequenceActivationGeom[];
  messages: SequenceMessageGeom[];
  fragments: SequenceFragmentGeom[];
  invariants: SequenceInvariantGeom[];
  notes: SequenceNoteGeom[];
}

const DEFAULT_PARTICIPANT_SPACING = 220;
const DEFAULT_MESSAGE_SPACING = 56;
const MARGIN_X = 48;
const TOP_HEADER_Y = 24;
const HEADER_HEIGHT = 48;
const ACTOR_HEADER_HEIGHT = 60;
const HEADER_MIN_WIDTH = 136;
const HEADER_MAX_WIDTH = 220;
const ACTIVATION_WIDTH = 12;
const ACTIVATION_DEPTH_SHIFT = 6;
const INVARIANT_HEIGHT = 30;
const NOTE_HEIGHT = 42;
const SELF_LOOP_WIDTH = 46;
const SELF_LOOP_HEIGHT = 28;
const BOTTOM_PADDING = 48;

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function orderSequenceParticipants(
  participants: readonly UmlParticipant[],
  participantOrder?: readonly string[],
): UmlParticipant[] {
  const byId = new Map<string, UmlParticipant>();
  for (const p of participants) {
    byId.set(p.id, p);
  }
  const ordered: UmlParticipant[] = [];
  const seen = new Set<string>();

  if (participantOrder) {
    for (const id of participantOrder) {
      const found = byId.get(id);
      if (found && !seen.has(id)) {
        ordered.push(found);
        seen.add(id);
      }
    }
  }

  const remaining = [...participants]
    .filter((p) => !seen.has(p.id))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  ordered.push(...remaining);
  return ordered;
}

/**
 * Pure deterministic sequence diagram geometry engine shared by both the
 * interactive React SVG canvas and the zero-DOM SVG exporter.
 */
export function computeSequenceGeometry(
  doc: UmlDocument,
  view: SequenceView,
): SequenceGeometry {
  const interaction = doc.backbone.interactions.find(
    (item) => item.id === view.interactionId,
  );
  if (!interaction) {
    throw new Error(
      `Sequence view "${view.id}" references missing interaction "${view.interactionId}".`,
    );
  }

  const entityMap = new Map(doc.backbone.entities.map((e) => [e.id, e]));
  const participantSpacing =
    view.layout.participantSpacing ?? DEFAULT_PARTICIPANT_SPACING;
  const messageSpacing = view.layout.messageSpacing ?? DEFAULT_MESSAGE_SPACING;

  const orderedParticipants = orderSequenceParticipants(
    interaction.participants,
    view.layout.participantOrder,
  );

  const participantById = new Map<string, SequenceParticipantGeom>();
  const participantGeoms: SequenceParticipantGeom[] = orderedParticipants.map(
    (p, index) => {
      const entity = entityMap.get(p.entityId);
      const entityKind: UmlEntityKind = entity?.kind ?? "service";
      const label = p.alias?.trim() || entity?.name || p.id;
      const headerWidth = clamp(
        HEADER_MIN_WIDTH,
        label.length * 8 + 36,
        HEADER_MAX_WIDTH,
      );
      const headerHeight =
        entityKind === "actor" ? ACTOR_HEADER_HEIGHT : HEADER_HEIGHT;
      const centerX = round(
        MARGIN_X + HEADER_MAX_WIDTH / 2 + index * participantSpacing,
      );
      const geom: SequenceParticipantGeom = {
        id: p.id,
        entityId: p.entityId,
        entityKind,
        label,
        ...(entity?.stereotype ? { stereotype: entity.stereotype } : {}),
        centerX,
        headerX: round(centerX - headerWidth / 2),
        headerY: TOP_HEADER_Y,
        headerWidth: round(headerWidth),
        headerHeight,
        lifelineStartY: TOP_HEADER_Y + headerHeight,
        lifelineEndY: TOP_HEADER_Y + headerHeight + 120,
      };
      participantById.set(p.id, geom);
      return geom;
    },
  );

  const sortedMessages = [...interaction.messages].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );

  // Build ordered timeline rows: messages, state invariants, and notes
  const invariantsByAfterOrder = new Map<
    number,
    typeof interaction.stateInvariants
  >();
  for (const inv of interaction.stateInvariants) {
    const bucket = invariantsByAfterOrder.get(inv.afterMessageOrder) ?? [];
    bucket.push(inv);
    invariantsByAfterOrder.set(inv.afterMessageOrder, bucket);
  }

  const notesByAfterOrder = new Map<number, typeof interaction.notes>();
  for (const note of interaction.notes) {
    const key = note.afterMessageOrder ?? 0;
    const bucket = notesByAfterOrder.get(key) ?? [];
    bucket.push(note);
    notesByAfterOrder.set(key, bucket);
  }

  let cursorY = TOP_HEADER_Y + ACTOR_HEADER_HEIGHT + 44;

  const invariants: SequenceInvariantGeom[] = [];
  const notes: SequenceNoteGeom[] = [];
  const messages: SequenceMessageGeom[] = [];

  const placeAfterOrderDecorations = (orderValue: number): void => {
    const orderInvariants = invariantsByAfterOrder.get(orderValue) ?? [];
    for (const inv of orderInvariants) {
      const pGeom = participantById.get(inv.participantId);
      if (!pGeom) continue;
      const width = clamp(128, inv.label.length * 7.6 + 38, 260);
      invariants.push({
        id: inv.id,
        participantId: inv.participantId,
        afterMessageOrder: inv.afterMessageOrder,
        label: inv.label,
        centerX: pGeom.centerX,
        y: round(cursorY),
        width: round(width),
        height: INVARIANT_HEIGHT,
        ...(inv.stateRef ? { stateRef: inv.stateRef } : {}),
      });
      cursorY += INVARIANT_HEIGHT + 22;
    }

    const orderNotes = notesByAfterOrder.get(orderValue) ?? [];
    for (const note of orderNotes) {
      const targets = note.targetParticipantIds
        .map((pid) => participantById.get(pid))
        .filter((g): g is SequenceParticipantGeom => g !== undefined);
      if (targets.length === 0) continue;
      const minCenter = Math.min(...targets.map((t) => t.centerX));
      const maxCenter = Math.max(...targets.map((t) => t.centerX));
      const span = maxCenter - minCenter;
      const width = clamp(
        160,
        Math.max(span + 100, note.text.length * 6.8 + 36),
        340,
      );
      const midX = (minCenter + maxCenter) / 2;
      notes.push({
        id: note.id,
        text: note.text,
        targetParticipantIds: [...note.targetParticipantIds],
        x: round(Math.max(16, midX - width / 2)),
        y: round(cursorY),
        width: round(width),
        height: NOTE_HEIGHT,
      });
      cursorY += NOTE_HEIGHT + 22;
    }
  };

  // Decorations anchored at afterMessageOrder === 0 (before first message)
  placeAfterOrderDecorations(0);

  // Track fragment boundaries so operand headers get breathing room
  const fragmentStartsBeforeMsg = new Set<string>();
  const operandStartsBeforeMsg = new Set<string>();
  for (const frag of interaction.fragments) {
    const firstOp = frag.operands[0];
    const firstMsgId = firstOp?.messageIds[0];
    if (firstMsgId) fragmentStartsBeforeMsg.add(firstMsgId);
    for (let i = 1; i < frag.operands.length; i += 1) {
      const opMsgId = frag.operands[i]?.messageIds[0];
      if (opMsgId) operandStartsBeforeMsg.add(opMsgId);
    }
  }

  for (const msg of sortedMessages) {
    if (fragmentStartsBeforeMsg.has(msg.id)) {
      cursorY += 26;
    } else if (operandStartsBeforeMsg.has(msg.id)) {
      cursorY += 22;
    }

    const fromGeom = participantById.get(msg.fromParticipantId);
    const toGeom = participantById.get(msg.toParticipantId);
    if (!fromGeom || !toGeom) continue;

    const msgY = round(cursorY);
    const isSelf =
      msg.kind === "self" || msg.fromParticipantId === msg.toParticipantId;

    let toX = toGeom.centerX;
    if (msg.kind === "create" && !isSelf) {
      // Shift created participant header down to the create message row
      toGeom.headerY = round(msgY - toGeom.headerHeight / 2);
      toGeom.createdAtY = msgY;
      toGeom.lifelineStartY = round(toGeom.headerY + toGeom.headerHeight);
      toX =
        fromGeom.centerX < toGeom.centerX
          ? toGeom.headerX
          : round(toGeom.headerX + toGeom.headerWidth);
    }

    if (msg.kind === "destroy") {
      toGeom.destroyedAtY = msgY;
    }

    messages.push({
      id: msg.id,
      order: msg.order,
      kind: msg.kind,
      label: msg.label,
      fromParticipantId: msg.fromParticipantId,
      toParticipantId: msg.toParticipantId,
      fromX: fromGeom.centerX,
      toX: round(toX),
      y: msgY,
      isSelf,
      selfLoopWidth: SELF_LOOP_WIDTH,
      selfLoopHeight: SELF_LOOP_HEIGHT,
      ...(msg.eventId ? { eventId: msg.eventId } : {}),
      ...(msg.triggersTransition
        ? { triggersTransition: msg.triggersTransition }
        : {}),
    });

    cursorY += isSelf ? messageSpacing + SELF_LOOP_HEIGHT : messageSpacing;
    placeAfterOrderDecorations(msg.order);
  }

  // Place any decorations whose afterMessageOrder is greater than all message orders
  const placedOrders = new Set<number>([
    0,
    ...sortedMessages.map((m) => m.order),
  ]);
  const extraOrders = new Set<number>();
  for (const key of invariantsByAfterOrder.keys()) {
    if (!placedOrders.has(key)) extraOrders.add(key);
  }
  for (const key of notesByAfterOrder.keys()) {
    if (!placedOrders.has(key)) extraOrders.add(key);
  }
  for (const order of [...extraOrders].sort((a, b) => a - b)) {
    placeAfterOrderDecorations(order);
  }

  const bottomY = round(
    Math.max(cursorY + 24, TOP_HEADER_Y + ACTOR_HEADER_HEIGHT + 160),
  );

  for (const pGeom of participantGeoms) {
    pGeom.lifelineEndY =
      pGeom.destroyedAtY !== undefined ? pGeom.destroyedAtY : bottomY;
  }

  // Derive nested activation bars from sync / reply / self call stacks
  const activations: SequenceActivationGeom[] = [];
  const activeStacks = new Map<
    string,
    Array<{ startY: number; depth: number; callerId: string }>
  >();

  for (const msg of messages) {
    if (msg.kind === "sync" && !msg.isSelf) {
      const stack = activeStacks.get(msg.toParticipantId) ?? [];
      const depth = stack.length;
      stack.push({
        startY: msg.y,
        depth,
        callerId: msg.fromParticipantId,
      });
      activeStacks.set(msg.toParticipantId, stack);
    } else if (msg.isSelf) {
      const stack = activeStacks.get(msg.fromParticipantId) ?? [];
      const depth = stack.length;
      const pGeom = participantById.get(msg.fromParticipantId);
      if (pGeom) {
        activations.push({
          id: `act-${msg.id}`,
          participantId: msg.fromParticipantId,
          x: round(
            pGeom.centerX -
              ACTIVATION_WIDTH / 2 +
              depth * ACTIVATION_DEPTH_SHIFT,
          ),
          y: round(msg.y),
          width: ACTIVATION_WIDTH,
          height: round(msg.selfLoopHeight + 8),
          depth,
        });
      }
    } else if (msg.kind === "reply") {
      const stack = activeStacks.get(msg.fromParticipantId);
      const top = stack?.pop();
      const pGeom = participantById.get(msg.fromParticipantId);
      if (top && pGeom) {
        activations.push({
          id: `act-${msg.fromParticipantId}-${top.depth}-${top.startY}`,
          participantId: msg.fromParticipantId,
          x: round(
            pGeom.centerX -
              ACTIVATION_WIDTH / 2 +
              top.depth * ACTIVATION_DEPTH_SHIFT,
          ),
          y: round(top.startY),
          width: ACTIVATION_WIDTH,
          height: round(Math.max(20, msg.y - top.startY)),
          depth: top.depth,
        });
      }
    }
  }

  // Close any unclosed sync activations gracefully
  for (const [participantId, stack] of activeStacks.entries()) {
    const pGeom = participantById.get(participantId);
    if (!pGeom) continue;
    for (const frame of stack) {
      const endY = Math.min(
        pGeom.lifelineEndY - 12,
        frame.startY + messageSpacing,
      );
      activations.push({
        id: `act-${participantId}-${frame.depth}-${frame.startY}`,
        participantId,
        x: round(
          pGeom.centerX -
            ACTIVATION_WIDTH / 2 +
            frame.depth * ACTIVATION_DEPTH_SHIFT,
        ),
        y: round(frame.startY),
        width: ACTIVATION_WIDTH,
        height: round(Math.max(24, endY - frame.startY)),
        depth: frame.depth,
      });
    }
  }

  // Compute combined fragment envelopes and operand dividers
  const messageById = new Map(messages.map((m) => [m.id, m]));
  const fragments: SequenceFragmentGeom[] = [];

  interaction.fragments.forEach((frag, fragIndex) => {
    const allMsgIds = frag.operands.flatMap((op) => op.messageIds);
    const coveredMsgs = allMsgIds
      .map((id) => messageById.get(id))
      .filter((m): m is SequenceMessageGeom => m !== undefined);
    if (coveredMsgs.length === 0) return;

    const minXRaw = Math.min(
      ...coveredMsgs.map((m) => Math.min(m.fromX, m.toX)),
    );
    const maxXRaw = Math.max(
      ...coveredMsgs.map(
        (m) => Math.max(m.fromX, m.toX) + (m.isSelf ? m.selfLoopWidth : 0),
      ),
    );
    const minYRaw = Math.min(...coveredMsgs.map((m) => m.y));
    const maxYRaw = Math.max(
      ...coveredMsgs.map((m) => m.y + (m.isSelf ? m.selfLoopHeight : 0)),
    );

    // Slight nesting inset so overlapping outer/inner fragments remain visually distinct
    const inset = fragIndex * 8;
    const padX = Math.max(24, 56 - inset);
    const padTop = Math.max(24, 34 - Math.min(8, inset / 2));
    const padBottom = Math.max(16, 26 - Math.min(8, inset / 2));

    const x = round(Math.max(12, minXRaw - padX));
    const y = round(
      Math.max(TOP_HEADER_Y + ACTOR_HEADER_HEIGHT + 8, minYRaw - padTop),
    );
    const right = round(maxXRaw + padX);
    const bottom = round(maxYRaw + padBottom);

    const dividers: SequenceFragmentOperandDivider[] = [];
    for (let i = 1; i < frag.operands.length; i += 1) {
      const op = frag.operands[i]!;
      const opMsgs = op.messageIds
        .map((id) => messageById.get(id))
        .filter((m): m is SequenceMessageGeom => m !== undefined);
      if (opMsgs.length === 0) continue;
      const opMinY = Math.min(...opMsgs.map((m) => m.y));
      dividers.push({
        operandId: op.id,
        ...(op.guard !== undefined ? { guard: op.guard } : {}),
        y: round(opMinY - 22),
      });
    }

    const firstGuard = frag.operands[0]?.guard;
    fragments.push({
      id: frag.id,
      kind: frag.kind,
      label: frag.label,
      x,
      y,
      width: round(Math.max(120, right - x)),
      height: round(Math.max(48, bottom - y)),
      ...(firstGuard !== undefined ? { firstOperandGuard: firstGuard } : {}),
      dividers,
      messageIds: [...new Set(allMsgIds)],
    });
  });

  // Compute total canvas width & height
  const maxRightCandidates: number[] = [360];
  for (const p of participantGeoms) {
    maxRightCandidates.push(p.headerX + p.headerWidth + MARGIN_X);
  }
  for (const f of fragments) {
    maxRightCandidates.push(f.x + f.width + 24);
  }
  for (const n of notes) {
    maxRightCandidates.push(n.x + n.width + 24);
  }
  for (const inv of invariants) {
    maxRightCandidates.push(inv.centerX + inv.width / 2 + 24);
  }

  const totalWidth = round(Math.max(...maxRightCandidates));
  const totalHeight = round(bottomY + BOTTOM_PADDING);

  return {
    viewId: view.id,
    interactionId: interaction.id,
    width: totalWidth,
    height: totalHeight,
    participants: participantGeoms,
    activations,
    messages,
    fragments,
    invariants,
    notes,
  };
}
