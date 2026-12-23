import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { defineEditableViewer } from "./editable-runtime.js";
import {
  alignStateNodes,
  autoLayoutStateView,
  createInteraction,
  createStateMachine,
  createView,
  deleteEntity,
  deleteEvent,
  deleteFragment,
  deleteMessage,
  deleteNote,
  deleteParticipant,
  deleteState,
  deleteStateInvariant,
  deleteTransition,
  deleteView,
  exportMermaid,
  exportSvg,
  getBackbone,
  getDocumentSummary,
  getView,
  importMermaidIntoDocument,
  inspectElement,
  inspectViewLayout,
  linkMessageTransition,
  parseUmlDocument,
  reorderMessages,
  reorderParticipants,
  stateEdgeLayoutSchema,
  stateNodeLayoutSchema,
  stripUndefinedDeep,
  umlEntitySchema,
  umlEventSchema,
  umlFragmentSchema,
  umlMessageSchema,
  umlNoteSchema,
  umlParticipantSchema,
  umlStateInvariantSchema,
  umlStateSchema,
  umlTransitionRefSchema,
  umlTransitionSchema,
  umlViewSchema,
  updateDocumentMeta,
  updateSequenceLayout,
  updateStateLayout,
  upsertEntity,
  upsertEvent,
  upsertFragment,
  upsertMessage,
  upsertNote,
  upsertParticipant,
  upsertState,
  upsertStateInvariant,
  upsertTransition,
  validateDocument,
  type SequenceViewLayout,
  type StateEdgeLayout,
  type StateNodeLayout,
  type UmlEntity,
  type UmlEvent,
  type UmlFragment,
  type UmlMessage,
  type UmlNote,
  type UmlParticipant,
  type UmlState,
  type UmlStateInvariant,
  type UmlTransition,
  type UmlView,
} from "@ipab/uml-core";
import { renderViewSnapshot } from "@ipab/uml-core/render";
import { z } from "zod";
import { umlViewerCodec } from "./codec.js";

export { supportedTypes } from "@ipab/viewer-sdk";

export const UML_VIEWER_URI = "ui://ipab-uml/viewer" as const;

const emptySchema = z.object({}).strict();
const nonEmptyId = z.string().min(1);
const stateDirectionSchema = z.enum(["RIGHT", "DOWN"]);

const getBackboneInputSchema = z
  .object({
    section: z
      .enum(["all", "entities", "events", "stateMachines", "interactions"])
      .optional(),
  })
  .strict();

const getViewInputSchema = z.object({ viewId: nonEmptyId }).strict();

const inspectElementInputSchema = z
  .object({
    elementId: nonEmptyId,
    viewId: nonEmptyId.optional(),
  })
  .strict();

const exportSvgInputSchema = z
  .object({
    viewId: nonEmptyId,
    elementIds: z.array(nonEmptyId).optional(),
    padding: z.number().finite().min(0).max(200).optional(),
  })
  .strict();

const renderViewSnapshotInputSchema = z
  .object({
    viewId: nonEmptyId,
    elementIds: z.array(nonEmptyId).optional(),
    padding: z.number().finite().min(0).max(200).optional(),
    scale: z.number().finite().min(0.25).max(3).optional(),
    maxWidth: z.number().int().min(200).max(2400).optional(),
  })
  .strict();

const updateDocumentMetaInputSchema = z
  .object({
    title: z.string().optional(),
    description: z.string().optional(),
  })
  .strict();

const createStateMachineInputSchema = z
  .object({
    id: nonEmptyId,
    name: nonEmptyId,
    ownerEntityId: nonEmptyId.optional(),
    description: z.string().max(2000).optional(),
  })
  .strict();

const createInteractionInputSchema = z
  .object({
    id: nonEmptyId,
    name: nonEmptyId,
    description: z.string().max(2000).optional(),
  })
  .strict();

const updateStateLayoutInputSchema = z
  .object({
    viewId: nonEmptyId,
    direction: stateDirectionSchema.optional(),
    nodes: z.record(z.string(), stateNodeLayoutSchema).optional(),
    edges: z.record(z.string(), stateEdgeLayoutSchema).optional(),
  })
  .strict();

const alignStateNodesInputSchema = z
  .object({
    viewId: nonEmptyId,
    stateIds: z.array(nonEmptyId),
    mode: z.enum([
      "left",
      "centerX",
      "right",
      "top",
      "centerY",
      "bottom",
      "distributeH",
      "distributeV",
    ]),
  })
  .strict();

const autoLayoutStateViewInputSchema = z
  .object({
    viewId: nonEmptyId,
    direction: stateDirectionSchema.optional(),
  })
  .strict();

const updateSequenceLayoutInputSchema = z
  .object({
    viewId: nonEmptyId,
    layout: z
      .object({
        participantOrder: z.array(nonEmptyId).optional(),
        participantSpacing: z.number().finite().min(100).max(600).optional(),
        messageSpacing: z.number().finite().min(28).max(200).optional(),
        collapsedFragmentIds: z.array(nonEmptyId).optional(),
      })
      .strict(),
  })
  .strict();

const importMermaidInputSchema = z
  .object({
    source: z.string().min(1),
    viewId: nonEmptyId.optional(),
    title: nonEmptyId.optional(),
    mergeIntoBackbone: z.boolean().optional(),
  })
  .strict();

function structuredResult(data: unknown): CallToolResult {
  return {
    content: [],
    structuredContent: stripUndefinedDeep(data) as Record<string, unknown>,
  };
}

export const umlViewer = defineEditableViewer({
  name: "ipab-uml-viewer",
  version: "1.0.0",
  model: { parse: parseUmlDocument },
  codecs: [umlViewerCodec],
  queries: {
    get_document_summary: {
      description:
        "Read high-level UML document metadata, Backbone counts, view list, and cross-view link count.",
      input: emptySchema,
      viewUri: UML_VIEWER_URI,
      execute: (model) => structuredResult(getDocumentSummary(model)),
    },
    get_backbone: {
      description:
        "Read the pure semantic Logic Backbone (all sections or filtered to entities, events, stateMachines, or interactions).",
      input: getBackboneInputSchema,
      execute: (model, input) =>
        structuredResult(
          getBackbone(
            model,
            input.section !== undefined
              ? { section: input.section }
              : undefined,
          ),
        ),
    },
    get_view: {
      description:
        "Read a diagram view configuration, its underlying semantic slice, and resolved cross-view links.",
      input: getViewInputSchema,
      execute: (model, input) =>
        structuredResult(getView(model, { viewId: input.viewId })),
    },
    inspect_element: {
      description:
        "Inspect a single UML element's semantics, layout, neighbors, and bidirectional cross-view links.",
      input: inspectElementInputSchema,
      execute: (model, input) =>
        structuredResult(
          inspectElement(model, {
            elementId: input.elementId,
            ...(input.viewId !== undefined ? { viewId: input.viewId } : {}),
          }),
        ),
    },
    inspect_view_layout: {
      description:
        "Inspect spatial layout quality for a State or Sequence view (overlaps, tight spacing, unpositioned nodes, bounding box).",
      input: getViewInputSchema,
      execute: (model, input) =>
        structuredResult(inspectViewLayout(model, { viewId: input.viewId })),
    },
    validate_document: {
      description:
        "Run full deterministic referential integrity and structural validation across the UML document.",
      input: emptySchema,
      execute: (model) => structuredResult(validateDocument(model)),
    },
    export_svg: {
      description:
        "Export a full view or cropped elementIds subgraph as a deterministic, self-contained SVG string.",
      input: exportSvgInputSchema,
      execute: (model, input) =>
        structuredResult(
          exportSvg(model, {
            viewId: input.viewId,
            ...(input.elementIds !== undefined
              ? { elementIds: input.elementIds }
              : {}),
            ...(input.padding !== undefined ? { padding: input.padding } : {}),
          }),
        ),
    },
    export_mermaid: {
      description:
        "Export a State or Sequence view as Mermaid stateDiagram-v2 or sequenceDiagram syntax.",
      input: getViewInputSchema,
      execute: (model, input) =>
        structuredResult(exportMermaid(model, input.viewId)),
    },
    render_view_snapshot: {
      description:
        "Render a full UML view or cropped elementIds subgraph to an inline PNG image (image/png) with geometry metadata so you can visually inspect layout, overlaps, spacing, and visual clarity.",
      input: renderViewSnapshotInputSchema,
      execute: (model, input) =>
        renderViewSnapshot(model, {
          viewId: input.viewId,
          ...(input.elementIds !== undefined
            ? { elementIds: input.elementIds }
            : {}),
          ...(input.padding !== undefined ? { padding: input.padding } : {}),
          ...(input.scale !== undefined ? { scale: input.scale } : {}),
          ...(input.maxWidth !== undefined ? { maxWidth: input.maxWidth } : {}),
        }),
    },
  },
  operators: {
    update_document_meta: {
      description: "Update the UML document title and/or description.",
      input: updateDocumentMetaInputSchema,
      apply: (prev, input) => ({
        model: updateDocumentMeta(prev, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
        }),
      }),
    },
    upsert_entity: {
      description: "Create or update a shared entity in the Logic Backbone.",
      input: umlEntitySchema,
      apply: (prev, input) => ({
        model: upsertEntity(prev, stripUndefinedDeep(input) as UmlEntity),
      }),
    },
    delete_entity: {
      description:
        "Delete an unreferenced entity from the Logic Backbone (fails if referenced by a participant or state machine).",
      input: z.object({ entityId: nonEmptyId }).strict(),
      apply: (prev, input) => ({ model: deleteEntity(prev, input) }),
    },
    upsert_event: {
      description: "Create or update a shared event in the Logic Backbone.",
      input: umlEventSchema,
      apply: (prev, input) => ({
        model: upsertEvent(prev, stripUndefinedDeep(input) as UmlEvent),
      }),
    },
    delete_event: {
      description:
        "Delete an event from the Logic Backbone and clear eventId references.",
      input: z.object({ eventId: nonEmptyId }).strict(),
      apply: (prev, input) => ({ model: deleteEvent(prev, input) }),
    },
    create_state_machine: {
      description: "Create a new empty state machine in the Logic Backbone.",
      input: createStateMachineInputSchema,
      apply: (prev, input) => ({
        model: createStateMachine(prev, {
          id: input.id,
          name: input.name,
          ...(input.ownerEntityId !== undefined
            ? { ownerEntityId: input.ownerEntityId }
            : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
        }),
      }),
    },
    upsert_state: {
      description: "Create or update a state inside a state machine.",
      input: z
        .object({ stateMachineId: nonEmptyId, state: umlStateSchema })
        .strict(),
      apply: (prev, input) => ({
        model: upsertState(prev, {
          stateMachineId: input.stateMachineId,
          state: stripUndefinedDeep(input.state) as UmlState,
        }),
      }),
    },
    delete_state: {
      description:
        "Delete a state (and composite descendants) with cascading cleanup of transitions, layouts, and cross-view links.",
      input: z
        .object({ stateMachineId: nonEmptyId, stateId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteState(prev, input) }),
    },
    upsert_transition: {
      description: "Create or update a transition inside a state machine.",
      input: z
        .object({
          stateMachineId: nonEmptyId,
          transition: umlTransitionSchema,
        })
        .strict(),
      apply: (prev, input) => ({
        model: upsertTransition(prev, {
          stateMachineId: input.stateMachineId,
          transition: stripUndefinedDeep(input.transition) as UmlTransition,
        }),
      }),
    },
    delete_transition: {
      description:
        "Delete a transition and cascade cleanup of edge layouts and cross-view message triggersTransition links.",
      input: z
        .object({ stateMachineId: nonEmptyId, transitionId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteTransition(prev, input) }),
    },
    create_interaction: {
      description:
        "Create a new empty sequence interaction in the Logic Backbone.",
      input: createInteractionInputSchema,
      apply: (prev, input) => ({
        model: createInteraction(prev, {
          id: input.id,
          name: input.name,
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
        }),
      }),
    },
    upsert_participant: {
      description: "Create or update a participant in a sequence interaction.",
      input: z
        .object({
          interactionId: nonEmptyId,
          participant: umlParticipantSchema,
        })
        .strict(),
      apply: (prev, input) => ({
        model: upsertParticipant(prev, {
          interactionId: input.interactionId,
          participant: stripUndefinedDeep(input.participant) as UmlParticipant,
        }),
      }),
    },
    reorder_participants: {
      description:
        "Reorder participants in a sequence interaction and synchronize sequence view participantOrder.",
      input: z
        .object({
          interactionId: nonEmptyId,
          participantIds: z.array(nonEmptyId),
        })
        .strict(),
      apply: (prev, input) => ({ model: reorderParticipants(prev, input) }),
    },
    delete_participant: {
      description:
        "Delete a participant and cascade cleanup of incident messages, fragments, invariants, and notes.",
      input: z
        .object({ interactionId: nonEmptyId, participantId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteParticipant(prev, input) }),
    },
    upsert_message: {
      description: "Create or update a message in a sequence interaction.",
      input: z
        .object({ interactionId: nonEmptyId, message: umlMessageSchema })
        .strict(),
      apply: (prev, input) => ({
        model: upsertMessage(prev, {
          interactionId: input.interactionId,
          message: stripUndefinedDeep(input.message) as UmlMessage,
        }),
      }),
    },
    reorder_messages: {
      description: "Reorder messages in a sequence interaction.",
      input: z
        .object({
          interactionId: nonEmptyId,
          messageIds: z.array(nonEmptyId),
        })
        .strict(),
      apply: (prev, input) => ({ model: reorderMessages(prev, input) }),
    },
    delete_message: {
      description:
        "Delete a message from a sequence interaction and remove it from fragment operands.",
      input: z
        .object({ interactionId: nonEmptyId, messageId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteMessage(prev, input) }),
    },
    link_message_transition: {
      description:
        "Link or unlink a sequence message to a state machine transition (triggersTransition).",
      input: z
        .object({
          interactionId: nonEmptyId,
          messageId: nonEmptyId,
          triggersTransition: umlTransitionRefSchema.nullable(),
        })
        .strict(),
      apply: (prev, input) => ({ model: linkMessageTransition(prev, input) }),
    },
    upsert_fragment: {
      description:
        "Create or update a combined fragment (alt/opt/loop/par) in a sequence interaction.",
      input: z
        .object({ interactionId: nonEmptyId, fragment: umlFragmentSchema })
        .strict(),
      apply: (prev, input) => ({
        model: upsertFragment(prev, {
          interactionId: input.interactionId,
          fragment: stripUndefinedDeep(input.fragment) as UmlFragment,
        }),
      }),
    },
    delete_fragment: {
      description:
        "Delete a combined fragment and clear fragmentOperandId references on messages.",
      input: z
        .object({ interactionId: nonEmptyId, fragmentId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteFragment(prev, input) }),
    },
    upsert_state_invariant: {
      description:
        "Create or update a state invariant (optionally linked to a stateRef) in a sequence interaction.",
      input: z
        .object({
          interactionId: nonEmptyId,
          stateInvariant: umlStateInvariantSchema,
        })
        .strict(),
      apply: (prev, input) => ({
        model: upsertStateInvariant(prev, {
          interactionId: input.interactionId,
          stateInvariant: stripUndefinedDeep(
            input.stateInvariant,
          ) as UmlStateInvariant,
        }),
      }),
    },
    delete_state_invariant: {
      description: "Delete a state invariant from a sequence interaction.",
      input: z
        .object({ interactionId: nonEmptyId, stateInvariantId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteStateInvariant(prev, input) }),
    },
    upsert_note: {
      description: "Create or update a note in a sequence interaction.",
      input: z
        .object({ interactionId: nonEmptyId, note: umlNoteSchema })
        .strict(),
      apply: (prev, input) => ({
        model: upsertNote(prev, {
          interactionId: input.interactionId,
          note: stripUndefinedDeep(input.note) as UmlNote,
        }),
      }),
    },
    delete_note: {
      description: "Delete a note from a sequence interaction.",
      input: z
        .object({ interactionId: nonEmptyId, noteId: nonEmptyId })
        .strict(),
      apply: (prev, input) => ({ model: deleteNote(prev, input) }),
    },
    create_view: {
      description: "Add a new State or Sequence view to the UML document.",
      input: umlViewSchema,
      apply: (prev, input) => ({
        model: createView(prev, stripUndefinedDeep(input) as UmlView),
      }),
    },
    delete_view: {
      description: "Remove a view from the UML document.",
      input: getViewInputSchema,
      apply: (prev, input) => ({ model: deleteView(prev, input) }),
    },
    update_state_layout: {
      description:
        "Persist state node coordinates, edge waypoints/label offsets, or layout direction on a State view.",
      input: updateStateLayoutInputSchema,
      apply: (prev, input) => ({
        model: updateStateLayout(prev, {
          viewId: input.viewId,
          ...(input.direction !== undefined
            ? { direction: input.direction }
            : {}),
          ...(input.nodes !== undefined
            ? {
                nodes: stripUndefinedDeep(input.nodes) as Record<
                  string,
                  StateNodeLayout
                >,
              }
            : {}),
          ...(input.edges !== undefined
            ? {
                edges: stripUndefinedDeep(input.edges) as Record<
                  string,
                  StateEdgeLayout
                >,
              }
            : {}),
        }),
      }),
    },
    align_state_nodes: {
      description:
        "Align or evenly distribute selected state nodes on a State view.",
      input: alignStateNodesInputSchema,
      apply: (prev, input) => ({ model: alignStateNodes(prev, input) }),
    },
    auto_layout_state_view: {
      description:
        "Compute deterministic ELK layered layout for a State view and persist node/edge geometry.",
      input: autoLayoutStateViewInputSchema,
      apply: async (prev, input) => ({
        model: await autoLayoutStateView(prev, {
          viewId: input.viewId,
          ...(input.direction !== undefined
            ? { direction: input.direction }
            : {}),
        }),
      }),
    },
    update_sequence_layout: {
      description:
        "Update participant order, spacing, or collapsed fragments on a Sequence view.",
      input: updateSequenceLayoutInputSchema,
      apply: (prev, input) => ({
        model: updateSequenceLayout(prev, {
          viewId: input.viewId,
          layout: stripUndefinedDeep(
            input.layout,
          ) as Partial<SequenceViewLayout>,
        }),
      }),
    },
    import_mermaid: {
      description:
        "Parse Mermaid stateDiagram-v2 or sequenceDiagram source, merge into Backbone + View, and auto-layout.",
      input: importMermaidInputSchema,
      apply: async (prev, input) => {
        const result = await importMermaidIntoDocument(prev, {
          source: input.source,
          ...(input.viewId !== undefined ? { viewId: input.viewId } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.mergeIntoBackbone !== undefined
            ? { mergeIntoBackbone: input.mergeIntoBackbone }
            : {}),
        });
        return { model: result.document };
      },
    },
  },
  views: [
    {
      name: "uml-viewer",
      resourceUri: UML_VIEWER_URI,
      description:
        "Read-only IPAB UML Studio multi-diagram view with bidirectional citations and Agent-only editing",
      entry: "resources/mcp/index.html",
    },
  ],
});
