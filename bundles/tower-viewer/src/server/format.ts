import type { BundleType } from "@ipab/bundle";
import {
  createCardPreviewPatch,
  readViewerFile,
  type ViewerBundleReader,
} from "@ipab/viewer-sdk";
import typeDefinition from "../../schemas/tower-project.json" with { type: "json" };
import {
  DEFAULT_BLUEPRINT_BUNDLE_TYPE,
  materializeBlueprintBundle,
} from "../shared/blueprint-bundle.js";
import {
  blueprintSlotMetaSchema,
  extractSlotFromActivePath,
  layerDeliverableMetaSchema,
  nextVersionSlot,
  towerBlueprintSchema,
  towerModelSchema,
  towerProjectEntrySchema,
  type BlueprintSlotMeta,
  type DeliverableInspection,
  type LayerDeliverableMeta,
  type TowerBlueprint,
  type TowerModel,
} from "../shared/model.js";
import { reduceTowerState } from "../shared/reducer.js";
import { encodeYaml, parseYaml } from "../shared/yaml.js";
import type { EditableCodec, EditableSavePatch } from "./editable-runtime.js";
import {
  DEFAULT_INLINE_MAX_BYTES,
  DEFAULT_INLINE_MAX_FILES,
  type BundleInspector,
} from "./inspector.js";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const BLUEPRINT_META_PATH = "blueprint/meta.yaml";
export const BLUEPRINT_BUNDLES_PREFIX = "blueprint/bundles/";
export const DEFAULT_TOWER_PREVIEW_PATH = ".bundle-preview.yaml";
const DELIVERABLE_META_PATH_RE =
  /^deliverables\/([a-z0-9][a-z0-9_-]{0,63})\/meta\.yaml$/;

export interface TowerCodecOptions {
  readonly inspector?: BundleInspector;
  readonly now?: () => Date;
  readonly maxInlineFiles?: number;
  readonly maxInlineBytes?: number;
  readonly blueprintTypeDef?: BundleType;
  readonly getStagedInlineFiles?: (
    activeBundlePath: string,
    bundleCid: string,
  ) => Readonly<Record<string, Uint8Array>> | undefined;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function readYamlFile(
  bundle: ViewerBundleReader,
  path: string,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!bundle.files.includes(path)) {
    throw new Error(`Missing required Tower Bundle file: ${path}`);
  }
  const stream = await bundle.readFile(path, signal ? { signal } : {});
  const bytes = await readViewerFile(stream, MAX_FILE_BYTES, signal);
  return parseYaml(bytes);
}

async function tryReadBytes(
  bundle: ViewerBundleReader,
  path: string,
  signal?: AbortSignal,
): Promise<Uint8Array | null> {
  if (!bundle.files.includes(path)) return null;
  const stream = await bundle.readFile(path, signal ? { signal } : {});
  return readViewerFile(stream, MAX_FILE_BYTES, signal);
}

function encodeBoundedYaml(value: unknown, label: string): Uint8Array {
  const bytes = encodeYaml(value);
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new Error(`Encoded ${label} exceeds 2 MiB budget.`);
  }
  return bytes;
}

function scanExistingSlots(
  bundleFiles: readonly string[],
  prefix: string,
  extraPaths: readonly (string | undefined)[],
): string[] {
  const slots = new Set<string>();
  for (const filePath of bundleFiles) {
    if (!filePath.startsWith(prefix)) continue;
    const rest = filePath.slice(prefix.length);
    const slash = rest.indexOf("/");
    const slot = slash >= 0 ? rest.slice(0, slash) : rest;
    if (slot) slots.add(slot);
  }
  for (const path of extraPaths) {
    const slot = extractSlotFromActivePath(path);
    if (slot) slots.add(slot);
  }
  return [...slots];
}

function buildPreviewDescription(
  model: TowerModel,
  inspections: Readonly<Record<string, DeliverableInspection>>,
): string {
  const reduced = reduceTowerState(model, inspections);
  const progress = `${String(reduced.consensusCount)}/${String(reduced.totalCount)} 层已共识`;
  const reeval =
    reduced.reevaluationCount > 0
      ? ` · ${String(reduced.reevaluationCount)} 层待重估`
      : "";
  const summary = `${progress}${reeval} · ${reduced.nextAction.summary}`;
  return summary.length > 1000 ? `${summary.slice(0, 997)}...` : summary;
}

export function createTowerCodec(
  options: TowerCodecOptions = {},
): EditableCodec<TowerModel, EditableSavePatch> {
  const now = options.now ?? (() => new Date());
  const maxInlineFiles = options.maxInlineFiles ?? DEFAULT_INLINE_MAX_FILES;
  const maxInlineBytes = options.maxInlineBytes ?? DEFAULT_INLINE_MAX_BYTES;
  const blueprintTypeDef =
    options.blueprintTypeDef ?? DEFAULT_BLUEPRINT_BUNDLE_TYPE;

  return {
    type: typeDefinition,
    async load(bundle, { signal }): Promise<TowerModel> {
      const project = towerProjectEntrySchema.parse(
        await readYamlFile(bundle, bundle.manifest.entry, signal),
      );
      const blueprintMeta = blueprintSlotMetaSchema.parse(
        await readYamlFile(bundle, BLUEPRINT_META_PATH, signal),
      );

      let blueprint: TowerBlueprint;
      if (blueprintMeta.inlined) {
        if (!blueprintMeta.activeBundlePath) {
          throw new Error(
            "Inlined blueprint/meta.yaml is missing activeBundlePath.",
          );
        }
        blueprint = towerBlueprintSchema.parse(
          await readYamlFile(
            bundle,
            `${blueprintMeta.activeBundlePath}/blueprint.yaml`,
            signal,
          ),
        );
      } else if (options.inspector?.hasSource) {
        blueprint = await options.inspector.loadBlueprintFromBundle(
          blueprintMeta.bundleCid,
          signal,
        );
      } else {
        throw new Error(
          `External blueprint bundle ${blueprintMeta.bundleCid} requires an online VFS source.`,
        );
      }

      const deliverables: Record<string, LayerDeliverableMeta> = {};
      for (const filePath of bundle.files) {
        const match = DELIVERABLE_META_PATH_RE.exec(filePath);
        if (!match) continue;
        const folderLayerId = match[1]!;
        const meta = layerDeliverableMetaSchema.parse(
          await readYamlFile(bundle, filePath, signal),
        );
        if (meta.layerId !== folderLayerId) {
          throw new Error(
            `Deliverable path ${filePath} does not match layerId ${meta.layerId}.`,
          );
        }
        deliverables[folderLayerId] = meta;
      }

      return towerModelSchema.parse({
        project,
        blueprintMeta,
        blueprint,
        deliverables,
      });
    },

    async save(model, { bundle, signal }): Promise<EditableSavePatch> {
      signal?.throwIfAborted();
      const validatedProject = towerProjectEntrySchema.parse(model.project);
      const validatedBlueprint = towerBlueprintSchema.parse(model.blueprint);
      const files: Record<string, Uint8Array> = {};

      const entryBytes = encodeBoundedYaml(validatedProject, "tower.yaml");
      const existingEntry = await tryReadBytes(
        bundle,
        bundle.manifest.entry,
        signal,
      );
      if (!existingEntry || !bytesEqual(existingEntry, entryBytes)) {
        files[bundle.manifest.entry] = entryBytes;
      }

      // 1. Symmetric Blueprint slot persistence
      const existingBpMetaBytes = await tryReadBytes(
        bundle,
        BLUEPRINT_META_PATH,
        signal,
      );
      let prevBpMeta: BlueprintSlotMeta | null = null;
      if (existingBpMetaBytes) {
        try {
          prevBpMeta = blueprintSlotMetaSchema.parse(
            parseYaml(existingBpMetaBytes),
          );
        } catch {
          prevBpMeta = null;
        }
      }

      const rawBpMeta = blueprintSlotMetaSchema.parse(model.blueprintMeta);
      let nextBpMeta: BlueprintSlotMeta = rawBpMeta;
      let bpInlinedNewFiles = false;
      const bpSlotPrefix = rawBpMeta.activeBundlePath
        ? `${rawBpMeta.activeBundlePath}/`
        : null;
      const bpSlotAlreadyInBundle =
        bpSlotPrefix !== null &&
        bundle.files.some((filePath) => filePath.startsWith(bpSlotPrefix));
      const bpSlotUnchanged =
        prevBpMeta !== null &&
        rawBpMeta.activeBundlePath === prevBpMeta.activeBundlePath &&
        rawBpMeta.bundleCid === prevBpMeta.bundleCid;

      if (
        rawBpMeta.inlined &&
        rawBpMeta.activeBundlePath &&
        !bpSlotAlreadyInBundle &&
        !bpSlotUnchanged
      ) {
        const staged = options.getStagedInlineFiles?.(
          rawBpMeta.activeBundlePath,
          rawBpMeta.bundleCid,
        );
        if (staged) {
          for (const [relPath, fileBytes] of Object.entries(staged)) {
            files[`${rawBpMeta.activeBundlePath}/${relPath}`] = fileBytes;
          }
          bpInlinedNewFiles = true;
        } else if (options.inspector?.hasSource) {
          const collected =
            await options.inspector.collectBundleFilesForInlining(
              rawBpMeta.bundleCid,
              {
                maxFiles: maxInlineFiles,
                maxTotalBytes: maxInlineBytes,
                ...(signal ? { signal } : {}),
              },
            );
          if (collected.ok) {
            for (const [relPath, fileBytes] of Object.entries(
              collected.files,
            )) {
              files[`${rawBpMeta.activeBundlePath}/${relPath}`] = fileBytes;
            }
            bpInlinedNewFiles = true;
          } else {
            const materialized = await materializeBlueprintBundle(
              validatedBlueprint,
              blueprintTypeDef,
            );
            if (materialized.cid === rawBpMeta.bundleCid) {
              for (const [relPath, fileBytes] of Object.entries(
                materialized.files,
              )) {
                files[`${rawBpMeta.activeBundlePath}/${relPath}`] = fileBytes;
              }
              bpInlinedNewFiles = true;
            } else {
              const { activeBundlePath: _drop, ...withoutActive } = rawBpMeta;
              void _drop;
              nextBpMeta = { ...withoutActive, inlined: false };
            }
          }
        } else {
          const materialized = await materializeBlueprintBundle(
            validatedBlueprint,
            blueprintTypeDef,
          );
          if (materialized.cid === rawBpMeta.bundleCid) {
            for (const [relPath, fileBytes] of Object.entries(
              materialized.files,
            )) {
              files[`${rawBpMeta.activeBundlePath}/${relPath}`] = fileBytes;
            }
            bpInlinedNewFiles = true;
          } else {
            const { activeBundlePath: _drop, ...withoutActive } = rawBpMeta;
            void _drop;
            nextBpMeta = { ...withoutActive, inlined: false };
          }
        }
      } else {
        const bpCidChanged = rawBpMeta.bundleCid !== prevBpMeta?.bundleCid;
        const needsBpInline =
          bpCidChanged ||
          (!rawBpMeta.activeBundlePath &&
            (rawBpMeta.inlined || prevBpMeta === null));

        if (needsBpInline) {
          let inlinedFiles: Readonly<Record<string, Uint8Array>> | undefined;
          if (options.inspector?.hasSource) {
            const collected =
              await options.inspector.collectBundleFilesForInlining(
                rawBpMeta.bundleCid,
                {
                  maxFiles: maxInlineFiles,
                  maxTotalBytes: maxInlineBytes,
                  ...(signal ? { signal } : {}),
                },
              );
            if (collected.ok) {
              inlinedFiles = collected.files;
            }
          }
          if (!inlinedFiles) {
            const materialized = await materializeBlueprintBundle(
              validatedBlueprint,
              blueprintTypeDef,
            );
            if (materialized.cid === rawBpMeta.bundleCid) {
              inlinedFiles = materialized.files;
            }
          }
          if (inlinedFiles) {
            const existingSlots = scanExistingSlots(
              bundle.files,
              BLUEPRINT_BUNDLES_PREFIX,
              [prevBpMeta?.activeBundlePath, rawBpMeta.activeBundlePath],
            );
            const slot = nextVersionSlot(existingSlots, now());
            const slotPath = `${BLUEPRINT_BUNDLES_PREFIX}${slot}`;
            for (const [relPath, fileBytes] of Object.entries(inlinedFiles)) {
              files[`${slotPath}/${relPath}`] = fileBytes;
            }
            nextBpMeta = {
              ...rawBpMeta,
              activeBundlePath: slotPath,
              inlined: true,
            };
            bpInlinedNewFiles = true;
          } else {
            const { activeBundlePath: _drop, ...withoutActive } = rawBpMeta;
            void _drop;
            nextBpMeta = { ...withoutActive, inlined: false };
          }
        }
      }

      const encodedBpMeta = encodeBoundedYaml(nextBpMeta, BLUEPRINT_META_PATH);
      if (
        bpInlinedNewFiles ||
        !existingBpMetaBytes ||
        !bytesEqual(existingBpMetaBytes, encodedBpMeta)
      ) {
        files[BLUEPRINT_META_PATH] = encodedBpMeta;
      }

      // 2. Symmetric Deliverable slot persistence
      const savedDeliverables: Record<string, LayerDeliverableMeta> = {};
      for (const [layerId, rawMeta] of Object.entries(model.deliverables)) {
        const metaPath = `deliverables/${layerId}/meta.yaml`;
        const existingMetaBytes = await tryReadBytes(bundle, metaPath, signal);
        let prevMeta: LayerDeliverableMeta | null = null;
        if (existingMetaBytes) {
          try {
            prevMeta = layerDeliverableMetaSchema.parse(
              parseYaml(existingMetaBytes),
            );
          } catch {
            prevMeta = null;
          }
        }

        let nextMeta: LayerDeliverableMeta = rawMeta;
        let inlinedNewFiles = false;
        const slotPrefix = rawMeta.activeBundlePath
          ? `${rawMeta.activeBundlePath}/`
          : null;
        const slotAlreadyInBundle =
          slotPrefix !== null &&
          bundle.files.some((filePath) => filePath.startsWith(slotPrefix));
        const slotUnchanged =
          prevMeta !== null &&
          rawMeta.activeBundlePath === prevMeta.activeBundlePath &&
          rawMeta.bundleCid === prevMeta.bundleCid;

        if (
          rawMeta.inlined &&
          rawMeta.activeBundlePath &&
          rawMeta.bundleCid &&
          !slotAlreadyInBundle &&
          !slotUnchanged
        ) {
          const staged = options.getStagedInlineFiles?.(
            rawMeta.activeBundlePath,
            rawMeta.bundleCid,
          );
          if (staged) {
            for (const [relPath, fileBytes] of Object.entries(staged)) {
              files[`${rawMeta.activeBundlePath}/${relPath}`] = fileBytes;
            }
            inlinedNewFiles = true;
          } else if (options.inspector?.hasSource) {
            const collected =
              await options.inspector.collectBundleFilesForInlining(
                rawMeta.bundleCid,
                {
                  maxFiles: maxInlineFiles,
                  maxTotalBytes: maxInlineBytes,
                  ...(signal ? { signal } : {}),
                },
              );
            if (collected.ok) {
              for (const [relPath, fileBytes] of Object.entries(
                collected.files,
              )) {
                files[`${rawMeta.activeBundlePath}/${relPath}`] = fileBytes;
              }
              inlinedNewFiles = true;
            } else {
              const { activeBundlePath: _drop, ...withoutActive } = rawMeta;
              void _drop;
              nextMeta = {
                ...withoutActive,
                inlined: false,
              };
            }
          }
        } else {
          const bundleCidChanged =
            rawMeta.bundleCid !== undefined &&
            rawMeta.bundleCid !== prevMeta?.bundleCid;
          const needsInline =
            rawMeta.bundleCid !== undefined &&
            options.inspector?.hasSource === true &&
            (bundleCidChanged ||
              (!rawMeta.activeBundlePath &&
                (rawMeta.inlined || prevMeta === null)));

          if (needsInline && rawMeta.bundleCid) {
            const collected =
              await options.inspector.collectBundleFilesForInlining(
                rawMeta.bundleCid,
                {
                  maxFiles: maxInlineFiles,
                  maxTotalBytes: maxInlineBytes,
                  ...(signal ? { signal } : {}),
                },
              );
            if (collected.ok) {
              const existingSlots = scanExistingSlots(
                bundle.files,
                `deliverables/${layerId}/bundles/`,
                [prevMeta?.activeBundlePath, rawMeta.activeBundlePath],
              );
              const slot = nextVersionSlot(existingSlots, now());
              const slotPath = `deliverables/${layerId}/bundles/${slot}`;
              for (const [relPath, fileBytes] of Object.entries(
                collected.files,
              )) {
                files[`${slotPath}/${relPath}`] = fileBytes;
              }
              nextMeta = {
                ...rawMeta,
                activeBundlePath: slotPath,
                inlined: true,
              };
              inlinedNewFiles = true;
            } else {
              const { activeBundlePath: _drop, ...withoutActive } = rawMeta;
              void _drop;
              nextMeta = {
                ...withoutActive,
                inlined: false,
              };
            }
          }
        }

        savedDeliverables[layerId] = nextMeta;
        const encodedMeta = encodeBoundedYaml(
          nextMeta,
          `deliverable meta ${layerId}`,
        );
        if (
          inlinedNewFiles ||
          !existingMetaBytes ||
          !bytesEqual(existingMetaBytes, encodedMeta)
        ) {
          files[metaPath] = encodedMeta;
        }
      }

      const savedModel: TowerModel = {
        project: validatedProject,
        blueprintMeta: nextBpMeta,
        blueprint: validatedBlueprint,
        deliverables: savedDeliverables,
      };

      const inspections: Record<string, DeliverableInspection> = {};
      if (options.inspector?.hasSource) {
        const inlineApps = await options.inspector.resolveInlineApps(
          bundle.cid,
          signal,
        );
        for (const layer of savedModel.blueprint.layers) {
          const meta = savedModel.deliverables[layer.id];
          if (!meta?.bundleCid) continue;
          const inlineAppCid = inlineApps.layerAppCids[layer.id];
          const inspected = await options.inspector.inspectLayer(layer, meta, {
            ...(inlineAppCid ? { inlineAppCid } : {}),
            ...(signal ? { signal } : {}),
          });
          if (inspected) {
            inspections[layer.id] = inspected;
          }
        }
      }

      const targetPreviewPath =
        bundle.manifest.preview ?? DEFAULT_TOWER_PREVIEW_PATH;
      const previewPatch = createCardPreviewPatch({
        previewPath: targetPreviewPath,
        preview: {
          title: validatedProject.title,
          description: buildPreviewDescription(savedModel, inspections),
          layout: "compact",
        },
      });
      Object.assign(files, previewPatch);

      return bundle.manifest.preview === undefined
        ? { files, previewPath: targetPreviewPath }
        : { files };
    },
  };
}

export const towerCodec: EditableCodec<TowerModel, EditableSavePatch> =
  createTowerCodec();
