import {
  defineEditor,
  type CallToolResult,
  type EditorDefinition,
} from "@ipab/open-sdk/editor";
import { z } from "zod";
import {
  blueprintLayerSchema,
  buildBlueprintPreviewDescription,
  hashBlueprintModel,
  MAX_BLUEPRINT_LAYERS,
  MIN_BLUEPRINT_LAYERS,
  towerBlueprintSchema,
  type TowerBlueprint,
} from "../shared/model.js";
import { createBlueprintCodec } from "./format.js";

export { supportedTypes } from "@ipab/open-sdk/editor";

export const BLUEPRINT_EDITOR_APP_NAME = "ipab-blueprint-editor" as const;
export const BLUEPRINT_EDITOR_APP_VERSION = "1.0.0" as const;
export const BLUEPRINT_EDITOR_VIEW_URI =
  "ui://ipab-blueprint-editor/editor" as const;

export const readBlueprintInputSchema = z.object({}).strict();

export const updateBlueprintInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    layers: z
      .array(blueprintLayerSchema)
      .min(MIN_BLUEPRINT_LAYERS)
      .max(MAX_BLUEPRINT_LAYERS)
      .refine(
        (layers) =>
          new Set(layers.map((layer) => layer.id)).size === layers.length,
        "Blueprint layer ids must be unique.",
      ),
  })
  .strict();
export type UpdateBlueprintInput = z.infer<typeof updateBlueprintInputSchema>;

function buildBlueprintToolResult(
  blueprint: Readonly<TowerBlueprint>,
): CallToolResult {
  const hash = hashBlueprintModel(blueprint);
  const summary = `${blueprint.title}｜${buildBlueprintPreviewDescription(blueprint)}`;
  return {
    content: [{ type: "text", text: summary }],
    structuredContent: {
      hash,
      blueprint,
    },
  };
}

export function createBlueprintEditor(): EditorDefinition<TowerBlueprint> {
  return defineEditor<
    TowerBlueprint,
    { read_blueprint: Record<string, never> },
    { update_blueprint: UpdateBlueprintInput }
  >({
    name: BLUEPRINT_EDITOR_APP_NAME,
    version: BLUEPRINT_EDITOR_APP_VERSION,
    model: towerBlueprintSchema,
    codecs: [createBlueprintCodec()],
    queries: {
      read_blueprint: {
        description:
          "Read the current Tower Blueprint model and its canonical SHA-256 hash.",
        input: readBlueprintInputSchema,
        viewUri: BLUEPRINT_EDITOR_VIEW_URI,
        execute(model) {
          return buildBlueprintToolResult(model);
        },
      },
    },
    operators: {
      update_blueprint: {
        description:
          "Update Blueprint title, description, and ordered layer rules with optimistic CAS expectedModelHash.",
        input: updateBlueprintInputSchema,
        apply(prev, rawInput) {
          const input = updateBlueprintInputSchema.parse(rawInput);
          const currentHash = hashBlueprintModel(prev);
          if (currentHash !== input.expectedModelHash) {
            throw new Error(
              `Blueprint model hash mismatch: expected ${input.expectedModelHash}, got ${currentHash}.`,
            );
          }
          const nextDescription =
            input.description !== undefined
              ? input.description
              : prev.description;
          const next = towerBlueprintSchema.parse({
            kind: "tower-blueprint",
            version: 1,
            title: input.title ?? prev.title,
            ...(nextDescription !== undefined && nextDescription.length > 0
              ? { description: nextDescription }
              : {}),
            layers: input.layers,
          });
          return {
            model: next,
            result: buildBlueprintToolResult(next),
          };
        },
      },
    },
    views: [
      {
        resourceUri: BLUEPRINT_EDITOR_VIEW_URI,
        name: "editor",
        description: "Interactive fullscreen Tower Blueprint editor",
        entry: "resources/mcp/index.html",
      },
    ],
  });
}

export const blueprintEditor: EditorDefinition<TowerBlueprint> =
  createBlueprintEditor();
