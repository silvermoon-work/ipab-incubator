import {
  createCardPreviewPatch,
  readViewerFile,
  type ViewerCodec,
  type ViewerBundleReader,
  type ViewerSavePatch,
} from "@ipab/viewer-sdk";
import typeDefinition from "../../schemas/blueprint.json" with { type: "json" };
import {
  buildBlueprintPreviewDescription,
  DEFAULT_BLUEPRINT_PREVIEW_PATH,
  MAX_BLUEPRINT_BYTES,
  towerBlueprintSchema,
  type TowerBlueprint,
} from "../shared/model.js";
import { encodeYaml, parseYaml } from "../shared/yaml.js";

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function tryReadBytes(
  bundle: ViewerBundleReader,
  path: string,
  signal?: AbortSignal,
): Promise<Uint8Array | null> {
  if (!bundle.files.includes(path)) return null;
  const stream = await bundle.readFile(path, signal ? { signal } : {});
  return readViewerFile(stream, MAX_BLUEPRINT_BYTES, signal);
}

export function createBlueprintCodec(): ViewerCodec<
  TowerBlueprint,
  ViewerSavePatch
> {
  return {
    type: typeDefinition,
    async load(bundle, { signal }): Promise<TowerBlueprint> {
      signal?.throwIfAborted();
      const entryPath = bundle.manifest.entry;
      if (!bundle.files.includes(entryPath)) {
        throw new Error(`Missing required Blueprint entry file: ${entryPath}`);
      }
      const stream = await bundle.readFile(entryPath, signal ? { signal } : {});
      const bytes = await readViewerFile(stream, MAX_BLUEPRINT_BYTES, signal);
      return towerBlueprintSchema.parse(parseYaml(bytes));
    },

    async save(model, { bundle, signal }): Promise<ViewerSavePatch> {
      signal?.throwIfAborted();
      const validated = towerBlueprintSchema.parse(model);
      const files: Record<string, Uint8Array> = {};

      const entryPath = bundle.manifest.entry;
      const entryBytes = encodeYaml(validated);
      const existingEntry = await tryReadBytes(bundle, entryPath, signal);
      if (!existingEntry || !bytesEqual(existingEntry, entryBytes)) {
        files[entryPath] = entryBytes;
      }

      const targetPreviewPath =
        bundle.manifest.preview ?? DEFAULT_BLUEPRINT_PREVIEW_PATH;
      const previewPatch = createCardPreviewPatch({
        previewPath: targetPreviewPath,
        preview: {
          title: validated.title,
          description: buildBlueprintPreviewDescription(validated),
          layout: "compact",
        },
      });
      for (const [patchPath, patchBytes] of Object.entries(previewPatch)) {
        const existingPreview = await tryReadBytes(bundle, patchPath, signal);
        if (!existingPreview || !bytesEqual(existingPreview, patchBytes)) {
          files[patchPath] = patchBytes;
        }
      }

      return bundle.manifest.preview === undefined
        ? { files, previewPath: targetPreviewPath }
        : { files };
    },
  };
}

export const blueprintCodec: ViewerCodec<TowerBlueprint, ViewerSavePatch> =
  createBlueprintCodec();
