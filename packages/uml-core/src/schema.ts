import { z } from "zod";

export type UmlEntityKind =
  "actor" | "service" | "component" | "database" | "external";

export interface UmlEntity {
  id: string;
  name: string;
  kind: UmlEntityKind;
  stereotype?: string;
  description?: string;
}

export interface UmlEvent {
  id: string;
  name: string;
  payload?: string;
  description?: string;
}

export type UmlStateKind =
  "initial" | "normal" | "final" | "choice" | "composite";

export interface UmlState {
  id: string;
  name: string;
  kind: UmlStateKind;
  parentStateId?: string;
  entryAction?: string;
  doActivity?: string;
  exitAction?: string;
  description?: string;
}

export interface UmlTransition {
  id: string;
  sourceStateId: string;
  targetStateId: string;
  eventId?: string;
  trigger?: string;
  guard?: string;
  action?: string;
  description?: string;
}

export interface UmlStateMachine {
  id: string;
  name: string;
  ownerEntityId?: string;
  description?: string;
  states: UmlState[];
  transitions: UmlTransition[];
}

export type UmlMessageKind =
  "sync" | "async" | "reply" | "create" | "destroy" | "self";

export type UmlFragmentKind = "alt" | "opt" | "loop" | "par";

export interface UmlParticipant {
  id: string;
  entityId: string;
  alias?: string;
  order: number;
}

export interface UmlTransitionRef {
  stateMachineId: string;
  transitionId: string;
}

export interface UmlStateRef {
  stateMachineId: string;
  stateId: string;
}

export interface UmlMessage {
  id: string;
  order: number;
  fromParticipantId: string;
  toParticipantId: string;
  kind: UmlMessageKind;
  label: string;
  eventId?: string;
  triggersTransition?: UmlTransitionRef;
  fragmentOperandId?: string;
  description?: string;
}

export interface UmlFragmentOperand {
  id: string;
  guard?: string;
  messageIds: string[];
}

export interface UmlFragment {
  id: string;
  kind: UmlFragmentKind;
  label: string;
  operands: UmlFragmentOperand[];
}

export interface UmlStateInvariant {
  id: string;
  participantId: string;
  afterMessageOrder: number;
  label: string;
  stateRef?: UmlStateRef;
}

export interface UmlNote {
  id: string;
  text: string;
  targetParticipantIds: string[];
  afterMessageOrder?: number;
}

export interface UmlInteraction {
  id: string;
  name: string;
  description?: string;
  participants: UmlParticipant[];
  messages: UmlMessage[];
  fragments: UmlFragment[];
  stateInvariants: UmlStateInvariant[];
  notes: UmlNote[];
}

export interface LogicBackbone {
  entities: UmlEntity[];
  events: UmlEvent[];
  stateMachines: UmlStateMachine[];
  interactions: UmlInteraction[];
}

export interface Point2D {
  x: number;
  y: number;
}

export interface StateNodeLayout {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface StateEdgeLayout {
  waypoints?: Point2D[];
  labelOffset?: Point2D;
}

export type StateLayoutDirection = "RIGHT" | "DOWN";

export interface StateViewLayout {
  direction: StateLayoutDirection;
  nodes: Record<string, StateNodeLayout>;
  edges: Record<string, StateEdgeLayout>;
}

export interface StateView {
  id: string;
  kind: "state";
  title: string;
  stateMachineId: string;
  layout: StateViewLayout;
}

export interface SequenceViewLayout {
  participantOrder?: string[];
  participantSpacing?: number;
  messageSpacing?: number;
  collapsedFragmentIds?: string[];
}

export interface SequenceView {
  id: string;
  kind: "sequence";
  title: string;
  interactionId: string;
  layout: SequenceViewLayout;
}

export type UmlView = StateView | SequenceView;

export interface UmlDocument {
  schemaVersion: "1.0";
  id: string;
  title: string;
  description?: string;
  backbone: LogicBackbone;
  views: UmlView[];
}

const idSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/\S/, "Identifier must contain non-whitespace characters");

const nonEmptyStringSchema = z
  .string()
  .min(1)
  .max(240)
  .regex(/\S/, "Value must contain non-whitespace characters");

export const point2DSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
  })
  .strict();

export const umlEntityKindSchema = z.enum([
  "actor",
  "service",
  "component",
  "database",
  "external",
]);

export const umlEntitySchema = z
  .object({
    id: idSchema,
    name: nonEmptyStringSchema,
    kind: umlEntityKindSchema,
    stereotype: z.string().max(120).optional(),
    description: z.string().max(2000).optional(),
  })
  .strict();

export const umlEventSchema = z
  .object({
    id: idSchema,
    name: nonEmptyStringSchema,
    payload: z.string().max(1000).optional(),
    description: z.string().max(2000).optional(),
  })
  .strict();

export const umlStateKindSchema = z.enum([
  "initial",
  "normal",
  "final",
  "choice",
  "composite",
]);

export const umlStateSchema = z
  .object({
    id: idSchema,
    name: z.string().max(240),
    kind: umlStateKindSchema,
    parentStateId: idSchema.optional(),
    entryAction: z.string().max(500).optional(),
    doActivity: z.string().max(500).optional(),
    exitAction: z.string().max(500).optional(),
    description: z.string().max(2000).optional(),
  })
  .strict();

export const umlTransitionSchema = z
  .object({
    id: idSchema,
    sourceStateId: idSchema,
    targetStateId: idSchema,
    eventId: idSchema.optional(),
    trigger: z.string().max(240).optional(),
    guard: z.string().max(500).optional(),
    action: z.string().max(500).optional(),
    description: z.string().max(2000).optional(),
  })
  .strict();

export const umlStateMachineSchema = z
  .object({
    id: idSchema,
    name: nonEmptyStringSchema,
    ownerEntityId: idSchema.optional(),
    description: z.string().max(2000).optional(),
    states: z.array(umlStateSchema),
    transitions: z.array(umlTransitionSchema),
  })
  .strict();

export const umlMessageKindSchema = z.enum([
  "sync",
  "async",
  "reply",
  "create",
  "destroy",
  "self",
]);

export const umlFragmentKindSchema = z.enum(["alt", "opt", "loop", "par"]);

export const umlParticipantSchema = z
  .object({
    id: idSchema,
    entityId: idSchema,
    alias: z.string().max(240).optional(),
    order: z.number().int().min(0),
  })
  .strict();

export const umlTransitionRefSchema = z
  .object({
    stateMachineId: idSchema,
    transitionId: idSchema,
  })
  .strict();

export const umlStateRefSchema = z
  .object({
    stateMachineId: idSchema,
    stateId: idSchema,
  })
  .strict();

export const umlMessageSchema = z
  .object({
    id: idSchema,
    order: z.number().int().min(0),
    fromParticipantId: idSchema,
    toParticipantId: idSchema,
    kind: umlMessageKindSchema,
    label: z.string().max(500),
    eventId: idSchema.optional(),
    triggersTransition: umlTransitionRefSchema.optional(),
    fragmentOperandId: idSchema.optional(),
    description: z.string().max(2000).optional(),
  })
  .strict();

export const umlFragmentOperandSchema = z
  .object({
    id: idSchema,
    guard: z.string().max(500).optional(),
    messageIds: z.array(idSchema),
  })
  .strict();

export const umlFragmentSchema = z
  .object({
    id: idSchema,
    kind: umlFragmentKindSchema,
    label: z.string().max(240),
    operands: z.array(umlFragmentOperandSchema).min(1),
  })
  .strict();

export const umlStateInvariantSchema = z
  .object({
    id: idSchema,
    participantId: idSchema,
    afterMessageOrder: z.number().int().min(0),
    label: nonEmptyStringSchema,
    stateRef: umlStateRefSchema.optional(),
  })
  .strict();

export const umlNoteSchema = z
  .object({
    id: idSchema,
    text: nonEmptyStringSchema,
    targetParticipantIds: z.array(idSchema).min(1),
    afterMessageOrder: z.number().int().min(0).optional(),
  })
  .strict();

export const umlInteractionSchema = z
  .object({
    id: idSchema,
    name: nonEmptyStringSchema,
    description: z.string().max(2000).optional(),
    participants: z.array(umlParticipantSchema),
    messages: z.array(umlMessageSchema),
    fragments: z.array(umlFragmentSchema),
    stateInvariants: z.array(umlStateInvariantSchema),
    notes: z.array(umlNoteSchema),
  })
  .strict();

export const logicBackboneSchema = z
  .object({
    entities: z.array(umlEntitySchema),
    events: z.array(umlEventSchema),
    stateMachines: z.array(umlStateMachineSchema),
    interactions: z.array(umlInteractionSchema),
  })
  .strict();

export const stateNodeLayoutSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().min(1).optional(),
    height: z.number().finite().min(1).optional(),
  })
  .strict();

export const stateEdgeLayoutSchema = z
  .object({
    waypoints: z.array(point2DSchema).optional(),
    labelOffset: point2DSchema.optional(),
  })
  .strict();

export const stateViewSchema = z
  .object({
    id: idSchema,
    kind: z.literal("state"),
    title: nonEmptyStringSchema,
    stateMachineId: idSchema,
    layout: z
      .object({
        direction: z.enum(["RIGHT", "DOWN"]),
        nodes: z.record(z.string(), stateNodeLayoutSchema),
        edges: z.record(z.string(), stateEdgeLayoutSchema),
      })
      .strict(),
  })
  .strict();

export const sequenceViewSchema = z
  .object({
    id: idSchema,
    kind: z.literal("sequence"),
    title: nonEmptyStringSchema,
    interactionId: idSchema,
    layout: z
      .object({
        participantOrder: z.array(idSchema).optional(),
        participantSpacing: z.number().finite().min(80).optional(),
        messageSpacing: z.number().finite().min(24).optional(),
        collapsedFragmentIds: z.array(idSchema).optional(),
      })
      .strict(),
  })
  .strict();

export const umlViewSchema = z.discriminatedUnion("kind", [
  stateViewSchema,
  sequenceViewSchema,
]);

export const umlDocumentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    id: idSchema,
    title: nonEmptyStringSchema,
    description: z.string().max(4000).optional(),
    backbone: logicBackboneSchema,
    views: z.array(umlViewSchema),
  })
  .strict();

/** Removes undefined object properties recursively so output satisfies exactOptionalPropertyTypes and clean JSON serialization. */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = stripUndefinedDeep(entry);
      }
    }
    return out as T;
  }
  return value;
}

export function parseUmlDocument(input: unknown): UmlDocument {
  const parsed = umlDocumentSchema.parse(input);
  return stripUndefinedDeep(parsed) as UmlDocument;
}

export function formatTransitionLabel(
  transition: UmlTransition,
  event?: UmlEvent,
): string {
  const parts: string[] = [];
  const triggerText = transition.trigger?.trim() || event?.name.trim() || "";
  if (triggerText.length > 0) {
    parts.push(triggerText);
  }
  if (transition.guard && transition.guard.trim().length > 0) {
    parts.push(`[${transition.guard.trim()}]`);
  }
  if (transition.action && transition.action.trim().length > 0) {
    parts.push(`/ ${transition.action.trim()}`);
  }
  return parts.join(" ");
}
