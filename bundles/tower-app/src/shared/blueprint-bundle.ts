import type { BundleType } from "@ipab/bundle/data";
import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { createCardPreviewPatch } from "@ipab/open-sdk/editor";
import {
  buildBlueprintPreviewDescription,
  towerBlueprintSchema,
  type TowerBlueprint,
} from "./model.js";
import { encodeYaml } from "./yaml.js";

const UTF8_ENCODER = new TextEncoder();

export const DEFAULT_BLUEPRINT_PREVIEW_PATH = ".bundle-preview.yaml";

/**
 * Exact byte-for-byte mirror of bundles/blueprint-editor/schemas/blueprint.json
 * so runtime materialization inside bundled app.cjs produces the exact same
 * IPFS Schema CID and Blueprint Content Bundle CID as @ipab/blueprint-editor.
 */
export const DEFAULT_BLUEPRINT_BUNDLE_TYPE: BundleType = {
  contentType: "application/yaml",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "version", "title", "layers"],
    properties: {
      kind: { const: "tower-blueprint" },
      version: { const: 1 },
      title: { type: "string", minLength: 1, maxLength: 200 },
      description: { type: "string", maxLength: 2000 },
      layers: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "id",
            "name",
            "expectedSchemaCid",
            "typeLabel",
            "prompt",
            "consensusLevel",
          ],
          properties: {
            id: {
              type: "string",
              pattern: "^[a-z0-9][a-z0-9_-]{0,63}$",
            },
            name: { type: "string", minLength: 1, maxLength: 120 },
            expectedSchemaCid: {
              type: ["string", "null"],
              minLength: 1,
            },
            typeLabel: { type: "string", minLength: 1, maxLength: 120 },
            prompt: { type: "string", minLength: 1, maxLength: 12000 },
            consensusLevel: {
              enum: ["supervisor", "director", "stakeholder"],
            },
            embed: {
              type: "object",
              additionalProperties: false,
              properties: {
                appCid: { type: "string", minLength: 1 },
                viewUri: { type: "string", minLength: 1 },
                defaultReadOnly: { type: "boolean" },
              },
            },
          },
        },
      },
    },
  },
};

export interface MaterializedBlueprintBundle {
  readonly cid: string;
  readonly carBytes: Uint8Array;
  readonly files: Readonly<Record<string, Uint8Array>>;
}

async function collectStream(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        total += chunk.byteLength;
        chunks.push(chunk);
      },
    }),
  );
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function buildBlueprintBundleFiles(
  blueprint: TowerBlueprint,
  blueprintTypeDef: BundleType = DEFAULT_BLUEPRINT_BUNDLE_TYPE,
): Readonly<Record<string, Uint8Array>> {
  const validated = towerBlueprintSchema.parse(blueprint);
  const previewPatch = createCardPreviewPatch({
    previewPath: DEFAULT_BLUEPRINT_PREVIEW_PATH,
    preview: {
      title: validated.title,
      description: buildBlueprintPreviewDescription(validated),
      layout: "compact",
    },
  });
  return {
    ".bundle.yaml": encodeYaml({
      title: validated.title,
      description: validated.description ?? "",
      entry: "blueprint.yaml",
      type: ".bundle-type.yaml",
      preview: DEFAULT_BLUEPRINT_PREVIEW_PATH,
    }),
    ".bundle-type.yaml": UTF8_ENCODER.encode(
      `${JSON.stringify(blueprintTypeDef, null, 2)}\n`,
    ),
    "blueprint.yaml": encodeYaml(validated),
    ...previewPatch,
  };
}

export async function materializeBlueprintBundle(
  blueprint: TowerBlueprint,
  blueprintTypeDef: BundleType = DEFAULT_BLUEPRINT_BUNDLE_TYPE,
): Promise<MaterializedBlueprintBundle> {
  const files = buildBlueprintBundleFiles(blueprint, blueprintTypeDef);
  const encoded = await encodeBundleCar(
    memoryTree(new Map(Object.entries(files))),
  );
  try {
    const carBytes = await collectStream(encoded.stream);
    return {
      cid: encoded.cid.toV1().toString(),
      carBytes,
      files,
    };
  } finally {
    await encoded.close();
  }
}
