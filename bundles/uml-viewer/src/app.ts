import { defineViewer, type CallToolResult } from "@ipab/open-sdk/viewer";
import {
  exportMermaid,
  exportSvg,
  getBackbone,
  getDocumentSummary,
  getView,
  inspectElement,
  inspectViewLayout,
  parseUmlDocument,
  stripUndefinedDeep,
  validateDocument,
} from "@ipab/uml-core";
import { renderViewSnapshot } from "@ipab/uml-core/render";
import { z } from "zod";
import { umlViewerCodec } from "./codec.js";

export { supportedTypes } from "@ipab/open-sdk/viewer";

export const UML_VIEWER_URI = "ui://ipab-uml/viewer" as const;

const emptySchema = z.object({}).strict();

const getBackboneInputSchema = z
  .object({
    section: z
      .enum(["all", "entities", "events", "stateMachines", "interactions"])
      .optional(),
  })
  .strict();

const getViewInputSchema = z
  .object({
    viewId: z.string().min(1),
  })
  .strict();

const inspectElementInputSchema = z
  .object({
    elementId: z.string().min(1),
    viewId: z.string().min(1).optional(),
  })
  .strict();

const exportSvgInputSchema = z
  .object({
    viewId: z.string().min(1),
    elementIds: z.array(z.string().min(1)).optional(),
    padding: z.number().finite().min(0).max(200).optional(),
  })
  .strict();

const renderViewSnapshotInputSchema = z
  .object({
    viewId: z.string().min(1),
    elementIds: z.array(z.string().min(1)).optional(),
    padding: z.number().finite().min(0).max(200).optional(),
    scale: z.number().finite().min(0.25).max(3).optional(),
    maxWidth: z.number().int().min(200).max(2400).optional(),
  })
  .strict();

function structuredResult(data: unknown): CallToolResult {
  return {
    content: [],
    structuredContent: stripUndefinedDeep(data) as Record<string, unknown>,
  };
}

export const umlViewer = defineViewer({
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
  views: [
    {
      name: "uml-viewer",
      resourceUri: UML_VIEWER_URI,
      description: "Read-only IPAB UML Studio multi-diagram viewer",
      entry: "resources/mcp/index.html",
    },
  ],
});
