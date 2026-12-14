import {
  readOpenFile,
  type BundleCodec,
  type OpenBundleReader,
  type OpenFilePatch,
} from "@ipab/open-sdk/editor";
import typeDefinition from "../../schemas/tower-project.json" with { type: "json" };
import {
  blueprintSchema,
  deliverableSchema,
  towerModelSchema,
  towerProjectEntrySchema,
  type LayerDeliverable,
  type TowerModel,
} from "../shared/model.js";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DELIVERABLE_PATH_RE =
  /^deliverables\/([a-z0-9][a-z0-9_-]{0,63})\/deliverable\.json$/;

async function readJsonFile(
  bundle: OpenBundleReader,
  path: string,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!bundle.files.includes(path)) {
    throw new Error(`Missing required Tower Bundle file: ${path}`);
  }
  const stream = await bundle.readFile(path, signal ? { signal } : {});
  const bytes = await readOpenFile(stream, MAX_FILE_BYTES, signal);
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  ) as unknown;
}

function encodeJson(value: unknown, label: string): Uint8Array {
  const bytes = new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error(`Encoded ${label} exceeds 2 MiB budget.`);
  }
  return bytes;
}

export const towerCodec: BundleCodec<TowerModel> = {
  type: typeDefinition,
  async load(bundle, { signal }): Promise<TowerModel> {
    const project = towerProjectEntrySchema.parse(
      await readJsonFile(bundle, bundle.manifest.entry, signal),
    );
    const blueprint = blueprintSchema.parse(
      await readJsonFile(bundle, project.blueprintPath, signal),
    );
    const deliverables: Record<string, LayerDeliverable> = {};
    for (const filePath of bundle.files) {
      const match = DELIVERABLE_PATH_RE.exec(filePath);
      if (!match) continue;
      const folderLayerId = match[1]!;
      const deliverable = deliverableSchema.parse(
        await readJsonFile(bundle, filePath, signal),
      );
      if (deliverable.layerId !== folderLayerId) {
        throw new Error(
          `Deliverable path ${filePath} does not match layerId ${deliverable.layerId}.`,
        );
      }
      deliverables[folderLayerId] = deliverable;
    }
    return towerModelSchema.parse({ project, blueprint, deliverables });
  },
  save(model, { bundle }): OpenFilePatch {
    const patch: Record<string, Uint8Array> = {
      [bundle.manifest.entry]: encodeJson(model.project, "tower.json"),
      [model.project.blueprintPath]: encodeJson(
        model.blueprint,
        model.project.blueprintPath,
      ),
    };
    for (const [layerId, deliverable] of Object.entries(model.deliverables)) {
      patch[`deliverables/${layerId}/deliverable.json`] = encodeJson(
        deliverable,
        `deliverable ${layerId}`,
      );
    }
    return patch;
  },
};
