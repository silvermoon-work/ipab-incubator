import { randomUUID } from "node:crypto";
import { getAppContext, hasAppContext, type VfsNode } from "@ipab/app-sdk";
import type { BundleType } from "@ipab/bundle/data";
import {
  defineViewer,
  type CallToolResult,
  type ViewerDefinition,
} from "@ipab/viewer-sdk";
import { z } from "zod";
import { materializeBlueprintBundle } from "../shared/blueprint-bundle.js";
import {
  blueprintLayerSchema,
  consensusLevelSchema,
  createEmptyLayerMeta,
  extractSlotFromActivePath,
  focusStateSchema,
  hashLayerPrompt,
  hashTowerModel,
  layerIdSchema,
  nextVersionSlot,
  resolveBlueprintAppCid,
  resolveLayerAppCid,
  shortCid,
  towerBlueprintSchema,
  towerModelSchema,
  type BlueprintInspection,
  type BlueprintSlotMeta,
  type DeliverableInspection,
  type FocusState,
  type TowerModel,
} from "../shared/model.js";
import {
  currentLowerBaseSnapshots,
  reduceTowerState,
  resolveAuthoritativeCid,
  type ReducedTowerState,
} from "../shared/reducer.js";
import { createEmbedChannelBridge, type EmbedBridge } from "./embed-bridge.js";
import { BLUEPRINT_BUNDLES_PREFIX, createTowerCodec } from "./format.js";
import {
  createBundleInspector,
  stripThumbnailDataUrl,
  type BundleInspector,
  type TowerInlineApps,
  type VfsSource,
} from "./inspector.js";

export { supportedTypes } from "@ipab/viewer-sdk";

export const TOWER_VIEW_URI = "ui://ipab-tower/workbench" as const;

const emptyInput = z.object({}).strict();

export const readLayerInputSchema = z
  .object({
    layerId: layerIdSchema,
  })
  .strict();

export const readLayerPreviewInputSchema = z
  .object({
    bundleCid: z.string().min(1),
  })
  .strict();

export const embedOpenInputSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("target"),
      target: z.string().min(1),
      swarm: z.string().min(1).nullable().optional(),
      appCid: z.string().min(1).nullable().optional(),
      newSession: z.boolean().optional(),
      viewUri: z.string().min(1).nullable().optional(),
      readOnly: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("session"),
      sessionId: z.string().min(1),
      viewUri: z.string().min(1).nullable().optional(),
      readOnly: z.boolean().optional(),
    })
    .strict(),
]);

export const embedRpcInputSchema = z
  .object({
    embedId: z.string().min(1),
    payload: z
      .object({
        jsonrpc: z.literal("2.0"),
        id: z.union([z.string(), z.number(), z.null()]).optional(),
        method: z.string().min(1),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();

export const embedEventsInputSchema = z
  .object({
    embedId: z.string().min(1),
    afterSeq: z.number().int().nonnegative().optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .strict();

export const embedDetachInputSchema = z
  .object({
    embedId: z.string().min(1),
    dirtyPolicy: z.enum(["negotiate-close", "keep-detached"]).optional(),
    graceMs: z.number().int().positive().optional(),
  })
  .strict();

export const putDeliverableInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    bundleCid: z.string().min(1),
    targetUri: z.string().min(1).optional(),
    swarm: z.string().min(1).optional(),
    title: z.string().min(1).max(200).optional(),
    updatedBy: z
      .enum(["director", "supervisor", "worker", "embedded_app"])
      .default("supervisor"),
    baseRefs: z.record(z.string(), z.string()).optional(),
  })
  .strict();

export const putBlueprintInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    bundleCid: z.string().min(1),
    updatedBy: z
      .enum(["director", "supervisor", "embedded_app"])
      .default("embedded_app"),
    changeSummary: z.string().min(1).max(1000).optional(),
  })
  .strict();

export const refreshDeliverablesInputSchema = z
  .object({
    layerId: layerIdSchema.optional(),
    includeBlueprint: z.boolean().optional(),
  })
  .strict();

export const confirmConsensusInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    level: consensusLevelSchema.optional(),
    note: z.string().max(2000).optional(),
    resolveOpenFeedback: z.boolean().optional(),
  })
  .strict();

export const submitReevaluationInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    recommendation: z.enum(["reconfirm", "revise"]),
    summary: z.string().min(1).max(4000),
  })
  .strict();

export const updateBlueprintInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    layers: z
      .array(blueprintLayerSchema)
      .min(1)
      .max(20)
      .refine(
        (layers) =>
          new Set(layers.map((layer) => layer.id)).size === layers.length,
        "Blueprint layer ids must be unique.",
      ),
    actor: z.enum(["director", "supervisor_authorized"]).default("director"),
    changeSummary: z.string().min(1).max(1000),
  })
  .strict();

export const addFeedbackInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    message: z.string().min(1).max(4000),
    anchor: z.string().min(1).max(200).optional(),
  })
  .strict();

export const resolveFeedbackInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema.optional(),
    feedbackId: z.string().min(1),
  })
  .strict();

export const setFocusInputSchema = z
  .object({
    focus: focusStateSchema,
  })
  .strict();

function assertHash(
  model: Readonly<TowerModel>,
  expectedModelHash: string,
): void {
  const actual = hashTowerModel(model);
  if (actual !== expectedModelHash) {
    throw new Error(
      "Tower state conflict: another actor updated the tower. Reload before applying changes.",
    );
  }
}

function findLayerIndex(model: Readonly<TowerModel>, layerId: string): number {
  const index = model.blueprint.layers.findIndex(
    (layer) => layer.id === layerId,
  );
  if (index < 0) {
    throw new Error(`Layer not found in active blueprint: ${layerId}`);
  }
  return index;
}

function okResult(structuredContent: Record<string, unknown>): CallToolResult {
  return {
    content: [],
    structuredContent,
  };
}

function createInMemoryBundleVfs(
  bundleCid: string,
  files: Readonly<Record<string, Uint8Array>>,
): VfsSource {
  return {
    get(target, relPath) {
      if (target !== bundleCid) {
        return Promise.reject(new Error(`Unknown staged bundle: ${target}`));
      }
      const clean = (relPath ?? "").replace(/^\/+|\/+$/g, "");
      if (clean && files[clean]) {
        const bytes = files[clean];
        return Promise.resolve({
          type: "file",
          cid: `bafyfile-${clean}`,
          size: bytes.byteLength,
          content: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
        } satisfies VfsNode);
      }
      const prefix = clean ? `${clean}/` : "";
      const seen = new Map<string, "file" | "directory">();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf("/");
        if (slash >= 0) seen.set(rest.slice(0, slash), "directory");
        else seen.set(rest, "file");
      }
      if (seen.size === 0 && clean) {
        return Promise.reject(new Error(`Missing staged path: ${clean}`));
      }
      return Promise.resolve({
        type: "directory",
        cid: bundleCid,
        entries: [...seen.entries()].map(([name, type]) => ({
          name,
          type,
          cid: `bafy-${name}`,
        })),
      } satisfies VfsNode);
    },
  };
}

export interface CreateTowerViewerOptions {
  readonly inspector?: BundleInspector;
  readonly embedBridge?: EmbedBridge;
  readonly now?: () => Date;
  readonly maxInlineFiles?: number;
  readonly maxInlineBytes?: number;
  readonly blueprintTypeDef?: BundleType;
}

export function createTowerViewer(
  options: CreateTowerViewerOptions = {},
): ViewerDefinition<TowerModel> {
  const defaultContextProvider = () =>
    hasAppContext() ? getAppContext() : undefined;

  const inspector =
    options.inspector ?? createBundleInspector(defaultContextProvider);
  const embedBridge =
    options.embedBridge ?? createEmbedChannelBridge(defaultContextProvider);
  const now = options.now ?? (() => new Date());

  let loadedTowerCid: string | undefined;
  let sessionFocus: FocusState | undefined;
  let inlineAppsCache: TowerInlineApps = { layerAppCids: {} };
  const knownBlueprintSlots = new Set<string>();
  const knownSlotsByLayer = new Map<string, Set<string>>();
  const stagedInlineFiles = new Map<
    string,
    Readonly<Record<string, Uint8Array>>
  >();

  const recordSlot = (layerId: string, slot: string) => {
    let set = knownSlotsByLayer.get(layerId);
    if (!set) {
      set = new Set<string>();
      knownSlotsByLayer.set(layerId, set);
    }
    set.add(slot);
  };

  const baseCodec = createTowerCodec({
    inspector,
    now,
    ...(options.maxInlineFiles !== undefined
      ? { maxInlineFiles: options.maxInlineFiles }
      : {}),
    ...(options.maxInlineBytes !== undefined
      ? { maxInlineBytes: options.maxInlineBytes }
      : {}),
    ...(options.blueprintTypeDef !== undefined
      ? { blueprintTypeDef: options.blueprintTypeDef }
      : {}),
    getStagedInlineFiles: (activeBundlePath, bundleCid) =>
      stagedInlineFiles.get(`${activeBundlePath}::${bundleCid}`),
  });

  const codec: typeof baseCodec = {
    type: baseCodec.type,
    async load(bundle, ctx) {
      loadedTowerCid = bundle.cid;
      sessionFocus = undefined;
      knownBlueprintSlots.clear();
      knownSlotsByLayer.clear();
      stagedInlineFiles.clear();
      for (const filePath of bundle.files) {
        const bpMatch = /^blueprint\/bundles\/([^/]+)\//.exec(filePath);
        if (bpMatch) {
          knownBlueprintSlots.add(bpMatch[1]!);
          continue;
        }
        const match =
          /^deliverables\/([a-z0-9][a-z0-9_-]{0,63})\/bundles\/([^/]+)\//.exec(
            filePath,
          );
        if (match) {
          recordSlot(match[1]!, match[2]!);
        }
      }
      if (inspector.hasSource) {
        inlineAppsCache = await inspector.resolveInlineApps(
          bundle.cid,
          ctx.signal,
        );
      } else {
        inlineAppsCache = { layerAppCids: {} };
      }
      return baseCodec.load(bundle, ctx);
    },
    save(model, ctx) {
      if (!baseCodec.save) {
        throw new Error("Tower codec is missing save handler.");
      }
      return baseCodec.save(model, ctx);
    },
  };

  function resolveCurrentFocus(
    model: Readonly<TowerModel>,
    reduced: ReducedTowerState,
  ): FocusState {
    if (sessionFocus) {
      if (sessionFocus.target === "blueprint") {
        return sessionFocus;
      }
      if (
        sessionFocus.layerId !== null &&
        model.blueprint.layers.some((l) => l.id === sessionFocus!.layerId)
      ) {
        return sessionFocus;
      }
    }
    const defaultLayerId =
      reduced.nextAction.layerId ?? model.blueprint.layers[0]!.id;
    return {
      target: "layer",
      layerId: defaultLayerId,
    };
  }

  async function inspectBlueprintState(
    model: Readonly<TowerModel>,
    opts: {
      readonly forceBlueprint?: boolean;
      readonly forceAll?: boolean;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<BlueprintInspection> {
    const bpMeta = model.blueprintMeta;
    const inlineBlueprintAppCid = inlineAppsCache.blueprintAppCid;

    const stagedKey = bpMeta.activeBundlePath
      ? `${bpMeta.activeBundlePath}::${bpMeta.bundleCid}`
      : undefined;
    const stagedFiles = stagedKey
      ? stagedInlineFiles.get(stagedKey)
      : undefined;
    if (stagedFiles) {
      const stagedInspector = createBundleInspector(
        createInMemoryBundleVfs(bpMeta.bundleCid, stagedFiles),
      );
      const inspected = await stagedInspector.inspectBlueprintBundle(
        bpMeta.bundleCid,
        {
          blueprintMeta: bpMeta,
          ...(inlineBlueprintAppCid ? { inlineBlueprintAppCid } : {}),
          force: true,
          ...(opts.signal ? { signal: opts.signal } : {}),
        },
      );
      return stripThumbnailDataUrl(inspected);
    }

    if (inspector.hasSource) {
      const inspected = await inspector.inspectBlueprint(bpMeta, {
        ...(loadedTowerCid ? { towerCid: loadedTowerCid } : {}),
        ...(inlineBlueprintAppCid ? { inlineBlueprintAppCid } : {}),
        force: opts.forceBlueprint === true || opts.forceAll === true,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      return stripThumbnailDataUrl(inspected);
    }

    const resolvedApp = resolveBlueprintAppCid(bpMeta, inlineBlueprintAppCid);
    return {
      bundleCid: bpMeta.bundleCid,
      reachable: bpMeta.inlined,
      title: model.blueprint.title,
      ...(model.blueprint.description
        ? { description: model.blueprint.description }
        : {}),
      files: [],
      ...(inlineBlueprintAppCid
        ? { inlinedAppCid: inlineBlueprintAppCid }
        : {}),
      resolvedAppCid: resolvedApp.appCid,
      appSource: resolvedApp.source,
      ...(!bpMeta.inlined
        ? { error: "Bundle inspector has no VFS source available." }
        : {}),
    };
  }

  async function inspectAllLayers(
    model: Readonly<TowerModel>,
    opts: {
      readonly forceLayerId?: string;
      readonly forceAll?: boolean;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<Record<string, DeliverableInspection>> {
    const result: Record<string, DeliverableInspection> = {};
    const layerById = new Map(
      model.blueprint.layers.map((layer) => [layer.id, layer]),
    );
    const allLayerIds = new Set<string>([
      ...model.blueprint.layers.map((l) => l.id),
      ...Object.keys(model.deliverables),
    ]);

    for (const layerId of allLayerIds) {
      const layer = layerById.get(layerId);
      const meta = model.deliverables[layerId];
      const inlineAppCid = inlineAppsCache.layerAppCids[layerId];

      if (!meta) continue;
      const force =
        opts.forceAll === true ||
        (opts.forceLayerId !== undefined && opts.forceLayerId === layerId);

      if (inspector.hasSource) {
        const inspected = await inspector.inspectLayer(layer, meta, {
          ...(loadedTowerCid ? { towerCid: loadedTowerCid } : {}),
          ...(inlineAppCid ? { inlineAppCid } : {}),
          force,
          ...(opts.signal ? { signal: opts.signal } : {}),
        });
        if (inspected) {
          result[layerId] = stripThumbnailDataUrl(inspected);
        }
      } else if (meta.bundleCid) {
        const resolvedApp = layer
          ? resolveLayerAppCid(layer, inlineAppCid)
          : inlineAppCid
            ? { appCid: inlineAppCid, source: "inline" as const }
            : { appCid: null, source: "swarm_default" as const };
        result[layerId] = {
          bundleCid: meta.bundleCid,
          reachable: false,
          files: [],
          ...(inlineAppCid ? { inlinedAppCid: inlineAppCid } : {}),
          resolvedAppCid: resolvedApp.appCid,
          appSource: resolvedApp.source,
          error: "Bundle inspector has no VFS source available.",
        };
      }
    }

    return result;
  }

  async function buildSnapshot(
    model: Readonly<TowerModel>,
    opts: {
      readonly forceLayerId?: string;
      readonly forceBlueprint?: boolean;
      readonly forceAll?: boolean;
      readonly signal?: AbortSignal;
    } = {},
  ) {
    const [inspections, blueprintInspection] = await Promise.all([
      inspectAllLayers(model, opts),
      inspectBlueprintState(model, opts),
    ]);
    const reduced = reduceTowerState(model, inspections);
    return {
      hash: hashTowerModel(model),
      project: model.project,
      blueprintMeta: model.blueprintMeta,
      blueprint: model.blueprint,
      blueprintInspection,
      deliverables: model.deliverables,
      inspections,
      reduced,
      embedAvailable: embedBridge.isAvailable(),
      appCid: embedBridge.getAppCid(),
      focus: resolveCurrentFocus(model, reduced),
    };
  }

  async function validateLayerForConsensus(
    model: Readonly<TowerModel>,
    layerIndex: number,
    signal?: AbortSignal,
  ): Promise<{
    readonly deliverableCid: string;
    readonly actualSchemaCid: string;
    readonly inspections: Record<string, DeliverableInspection>;
  }> {
    const layer = model.blueprint.layers[layerIndex]!;
    const inspections = await inspectAllLayers(model, {
      ...(signal ? { signal } : {}),
    });
    const meta = model.deliverables[layer.id];
    const inspection = inspections[layer.id];
    const deliverableCid = resolveAuthoritativeCid(meta, inspection);
    if (!deliverableCid) {
      throw new Error(
        "Cannot confirm consensus for a layer without a deliverable Bundle CID.",
      );
    }
    if (!inspection || !inspection.reachable) {
      throw new Error(
        `Cannot confirm consensus: Bundle ${deliverableCid} is unreachable.`,
      );
    }
    if (!inspection.actualSchemaCid) {
      throw new Error(
        `Cannot confirm consensus: Bundle ${deliverableCid} has no valid Schema CID.`,
      );
    }
    if (
      layer.expectedSchemaCid !== null &&
      inspection.actualSchemaCid !== layer.expectedSchemaCid
    ) {
      throw new Error(
        `Cannot confirm consensus: type mismatch (expected ${layer.expectedSchemaCid}, got ${inspection.actualSchemaCid}).`,
      );
    }
    return {
      deliverableCid,
      actualSchemaCid: inspection.actualSchemaCid,
      inspections,
    };
  }

  return defineViewer({
    name: "ipab-tower-of-consensus",
    version: "3.0.0",
    model: towerModelSchema,
    codecs: [codec],
    queries: {
      read_tower: {
        description:
          "Read the complete Tower Project v3 state including Blueprint slot metadata, Blueprint v1 rules, Blueprint inspection, Layer Deliverable metadata, inspected exact Schema CIDs & Card Preview metadata (without raw thumbnail base64 bytes), State Reducing progress, orphaned deliverables, ephemeral focus, and embed capability status.",
        input: emptyInput,
        viewUri: TOWER_VIEW_URI,
        execute: async (model, _input, ctx) =>
          okResult(
            await buildSnapshot(model, {
              signal: ctx.signal,
            }),
          ),
      },
      read_layer: {
        description:
          "Read one layer's (or orphaned deliverable's) blueprint rule, deliverable meta, inspection (without bulky thumbnail bytes), reduced status, prompt diff, base links, append-only consensus event history, Supervisor evaluation, and open Director feedback.",
        input: readLayerInputSchema,
        execute: async (model, input, ctx) => {
          const inspections = await inspectAllLayers(model, {
            signal: ctx.signal,
          });
          const reduced = reduceTowerState(model, inspections);
          const reducedLayer = reduced.layers.find(
            (item) => item.layerId === input.layerId,
          );
          if (!reducedLayer) {
            const orphan = reduced.orphanedDeliverables.find(
              (item) => item.layerId === input.layerId,
            );
            if (orphan) {
              return okResult({
                hash: hashTowerModel(model),
                orphaned: true,
                meta: orphan.meta,
                inspection: orphan.inspection ?? null,
              });
            }
            throw new Error(`Unknown layerId: ${input.layerId}`);
          }
          return okResult({
            hash: hashTowerModel(model),
            orphaned: false,
            layer: reducedLayer.layer,
            meta: model.deliverables[input.layerId] ?? null,
            inspection: inspections[input.layerId] ?? null,
            reduced: reducedLayer,
            focus: resolveCurrentFocus(model, reduced),
          });
        },
      },
      read_layer_preview: {
        description:
          "Read the validated DeliverablePreviewCard (including safe thumbnail dataUrl) for a specific deliverable Bundle CID. Intended for UI rendering so read_tower/read_layer stay compact for LLMs.",
        input: readLayerPreviewInputSchema,
        execute: async (_model, input, ctx) => {
          const preview = await inspector.getPreviewCard(input.bundleCid, {
            signal: ctx.signal,
          });
          return okResult({
            bundleCid: input.bundleCid,
            preview,
          });
        },
      },
      get_focus_context: {
        description:
          "Inspect what the Director is currently viewing in the workbench (dual focus: deliverable layer or independent Blueprint viewer, plus Blueprint context and next priority action).",
        input: emptyInput,
        execute: async (model, _input, ctx) => {
          const [inspections, blueprintInspection] = await Promise.all([
            inspectAllLayers(model, { signal: ctx.signal }),
            inspectBlueprintState(model, { signal: ctx.signal }),
          ]);
          const reduced = reduceTowerState(model, inspections);
          const focus = resolveCurrentFocus(model, reduced);
          const activeLayer =
            focus.target === "layer"
              ? (reduced.layers.find(
                  (item) => item.layerId === focus.layerId,
                ) ?? null)
              : null;
          const activeInspection =
            focus.target === "layer" && focus.layerId
              ? (inspections[focus.layerId] ?? null)
              : null;
          return okResult({
            hash: hashTowerModel(model),
            focus,
            activeLayer,
            activeInspection,
            blueprintContext: {
              bundleCid: model.blueprintMeta.bundleCid,
              activeBundlePath: model.blueprintMeta.activeBundlePath ?? null,
              inlined: model.blueprintMeta.inlined,
              title: model.blueprint.title,
              layerCount: model.blueprint.layers.length,
              resolvedAppCid: blueprintInspection.resolvedAppCid,
              appSource: blueprintInspection.appSource,
              lastBlueprintChange: model.project.lastBlueprintChange ?? null,
            },
            nextAction: reduced.nextAction,
          });
        },
      },
      set_focus: {
        description:
          "Update the ephemeral workbench dual-focus state (target: 'layer' | 'blueprint', layerId, menuOpen, menuTab) without mutating or dirtying the persisted Tower document.",
        input: setFocusInputSchema,
        execute: (model, input) => {
          if (input.focus.target === "layer") {
            const exists = model.blueprint.layers.some(
              (layer) => layer.id === input.focus.layerId,
            );
            if (!exists) {
              throw new Error(
                `Layer not found in active blueprint: ${String(input.focus.layerId)}`,
              );
            }
          }
          sessionFocus = input.focus;
          return okResult({
            hash: hashTowerModel(model),
            focus: sessionFocus,
          });
        },
      },
      embed_open: {
        description:
          "Open an Embedded App Session over ipab.embed/v1 for a deliverable or Blueprint Bundle CID (or return structured capability_not_granted / error details for UI fallback).",
        input: embedOpenInputSchema,
        execute: async (_model, input, ctx) => {
          const req =
            input.kind === "target"
              ? {
                  kind: "target" as const,
                  target: input.target,
                  ...(input.swarm !== undefined ? { swarm: input.swarm } : {}),
                  ...(input.appCid !== undefined
                    ? { appCid: input.appCid }
                    : {}),
                  ...(input.newSession !== undefined
                    ? { newSession: input.newSession }
                    : {}),
                  ...(input.viewUri !== undefined
                    ? { viewUri: input.viewUri }
                    : {}),
                  ...(input.readOnly !== undefined
                    ? { readOnly: input.readOnly }
                    : {}),
                }
              : {
                  kind: "session" as const,
                  sessionId: input.sessionId,
                  ...(input.viewUri !== undefined
                    ? { viewUri: input.viewUri }
                    : {}),
                  ...(input.readOnly !== undefined
                    ? { readOnly: input.readOnly }
                    : {}),
                };
          const result = await embedBridge.open(
            { ...req, readOnly: true },
            ctx.signal,
          );
          return okResult({ ...result });
        },
      },
      embed_rpc: {
        description:
          "Forward a JSON-RPC request to an active Embedded App Session owned by this Tower session.",
        input: embedRpcInputSchema,
        execute: async (_model, input, ctx) => {
          const req = {
            embedId: input.embedId,
            payload: {
              jsonrpc: "2.0" as const,
              method: input.payload.method,
              ...(input.payload.id !== undefined
                ? { id: input.payload.id }
                : {}),
              ...(input.payload.params !== undefined
                ? { params: input.payload.params }
                : {}),
            },
          };
          const response = await embedBridge.rpc(req, ctx.signal);
          return okResult({ ...response });
        },
      },
      embed_events: {
        description:
          "Long-poll control events and snapshot updates from an active Embedded App Session owned by this Tower session.",
        input: embedEventsInputSchema,
        execute: async (_model, input, ctx) => {
          const req = {
            embedId: input.embedId,
            ...(input.afterSeq !== undefined
              ? { afterSeq: input.afterSeq }
              : {}),
            ...(input.timeoutMs !== undefined
              ? { timeoutMs: input.timeoutMs }
              : {}),
          };
          const response = await embedBridge.events(req, ctx.signal);
          return okResult({ ...response });
        },
      },
      embed_detach: {
        description:
          "Detach an active Embedded App Session owned by this Tower session.",
        input: embedDetachInputSchema,
        execute: async (_model, input, ctx) => {
          const req = {
            embedId: input.embedId,
            ...(input.dirtyPolicy !== undefined
              ? { dirtyPolicy: input.dirtyPolicy }
              : {}),
            ...(input.graceMs !== undefined ? { graceMs: input.graceMs } : {}),
          };
          const response = await embedBridge.detach(req, ctx.signal);
          return okResult({ ...response });
        },
      },
    },
    operators: {
      put_deliverable: {
        description:
          "Bind or update a layer's deliverable IPAB Content Bundle CID. Immediately inspects the target Bundle for exact Schema CID and Card Preview, snapshots lower-layer base CIDs unless baseRefs is provided, CAS-inlines into deliverables/<layerId>/bundles/<slot>, and reduces Tower state. Requires current expectedModelHash from read_tower.",
        input: putDeliverableInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const next = structuredClone(prev);
          const layerIndex = findLayerIndex(next, input.layerId);
          const existingInspections = await inspectAllLayers(next, {
            ...(signal ? { signal } : {}),
          });
          const baseRefs =
            input.baseRefs ??
            currentLowerBaseSnapshots(next, layerIndex, existingInspections);
          const existingMeta =
            next.deliverables[input.layerId] ??
            createEmptyLayerMeta(input.layerId);

          const {
            evaluation: _clearEval,
            activeBundlePath: prevActivePath,
            ...restMeta
          } = existingMeta;
          void _clearEval;

          const sameCid = existingMeta.bundleCid === input.bundleCid;
          let nextActivePath: string | undefined = sameCid
            ? prevActivePath
            : undefined;
          let nextInlined = sameCid ? existingMeta.inlined : false;

          if (!sameCid && inspector.hasSource) {
            const collected = await inspector.collectBundleFilesForInlining(
              input.bundleCid,
              {
                ...(options.maxInlineFiles !== undefined
                  ? { maxFiles: options.maxInlineFiles }
                  : {}),
                ...(options.maxInlineBytes !== undefined
                  ? { maxTotalBytes: options.maxInlineBytes }
                  : {}),
                ...(signal ? { signal } : {}),
              },
            );
            if (collected.ok) {
              const prevSlot = extractSlotFromActivePath(prevActivePath);
              if (prevSlot) recordSlot(input.layerId, prevSlot);
              const existingSlots = [
                ...(knownSlotsByLayer.get(input.layerId) ?? []),
              ];
              const slot = nextVersionSlot(existingSlots, now());
              recordSlot(input.layerId, slot);
              nextActivePath = `deliverables/${input.layerId}/bundles/${slot}`;
              nextInlined = true;
              stagedInlineFiles.set(
                `${nextActivePath}::${input.bundleCid}`,
                collected.files,
              );
            } else {
              nextActivePath = undefined;
              nextInlined = false;
            }
          }

          next.deliverables[input.layerId] = {
            ...restMeta,
            kind: "tower-layer-meta",
            version: 3,
            layerId: input.layerId,
            bundleCid: input.bundleCid,
            ...(nextActivePath ? { activeBundlePath: nextActivePath } : {}),
            inlined: nextInlined,
            ...(input.targetUri !== undefined
              ? { targetUri: input.targetUri }
              : {}),
            ...(input.swarm !== undefined ? { swarm: input.swarm } : {}),
            ...(input.title !== undefined ? { title: input.title } : {}),
            baseRefs,
            updatedAt: now().toISOString(),
            updatedBy: input.updatedBy,
          };

          const snapshot = await buildSnapshot(next, {
            forceLayerId: input.layerId,
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
      put_blueprint: {
        description:
          "CONTROL PLANE — Bind an independent Tower Blueprint Content Bundle CID (version 1). Validates blueprint.yaml against towerBlueprintSchema, CAS-inlines into blueprint/bundles/<slot>, updates blueprintMeta & blueprint, and immediately recomputes Tower State Reducing. DISCIPLINE: Supervisor MUST NOT call this autonomously without explicit Director authorization.",
        input: putBlueprintInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const nextBlueprint = await inspector.loadBlueprintFromBundle(
            input.bundleCid,
            signal,
          );
          const prevClone = structuredClone(prev);
          const prevMeta = prev.blueprintMeta;
          const sameCid = prevMeta.bundleCid === input.bundleCid;
          let nextActivePath: string | undefined = sameCid
            ? prevMeta.activeBundlePath
            : undefined;
          let nextInlined = sameCid ? prevMeta.inlined : false;

          if (!sameCid && inspector.hasSource) {
            const collected = await inspector.collectBundleFilesForInlining(
              input.bundleCid,
              {
                ...(options.maxInlineFiles !== undefined
                  ? { maxFiles: options.maxInlineFiles }
                  : {}),
                ...(options.maxInlineBytes !== undefined
                  ? { maxTotalBytes: options.maxInlineBytes }
                  : {}),
                ...(signal ? { signal } : {}),
              },
            );
            if (collected.ok) {
              const prevSlot = extractSlotFromActivePath(
                prevMeta.activeBundlePath,
              );
              if (prevSlot) knownBlueprintSlots.add(prevSlot);
              const slot = nextVersionSlot([...knownBlueprintSlots], now());
              knownBlueprintSlots.add(slot);
              nextActivePath = `${BLUEPRINT_BUNDLES_PREFIX}${slot}`;
              nextInlined = true;
              stagedInlineFiles.set(
                `${nextActivePath}::${input.bundleCid}`,
                collected.files,
              );
            } else {
              nextActivePath = undefined;
              nextInlined = false;
            }
          }

          const timestamp = now().toISOString();
          const { activeBundlePath: _dropPrevPath, ...restBpMeta } =
            prevClone.blueprintMeta;
          void _dropPrevPath;
          const updatedMeta: BlueprintSlotMeta = {
            ...restBpMeta,
            kind: "tower-blueprint-meta",
            version: 3,
            bundleCid: input.bundleCid,
            ...(nextActivePath ? { activeBundlePath: nextActivePath } : {}),
            inlined: nextInlined,
            updatedAt: timestamp,
            updatedBy: input.updatedBy,
          };

          const next: TowerModel = {
            ...prevClone,
            project: {
              ...prevClone.project,
              lastBlueprintChange: {
                actor:
                  input.updatedBy === "supervisor"
                    ? "supervisor_authorized"
                    : input.updatedBy,
                summary:
                  input.changeSummary ??
                  `绑定 Blueprint Bundle ${shortCid(input.bundleCid)}`,
                at: timestamp,
              },
            },
            blueprintMeta: updatedMeta,
            blueprint: nextBlueprint,
          };

          const snapshot = await buildSnapshot(next, {
            forceBlueprint: true,
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
      refresh_deliverables: {
        description:
          "Force-refresh cached Bundle inspections (exact Schema CID & Card Preview) for one layer, the Blueprint Bundle, or all Bundles, e.g. after Swarm sync makes previously unreachable CIDs available.",
        input: refreshDeliverablesInputSchema,
        async apply(prev, input, { signal }) {
          if (input.layerId) {
            const meta = prev.deliverables[input.layerId];
            if (meta?.bundleCid) {
              inspector.clearCache(meta.bundleCid);
            }
          }
          if (input.includeBlueprint) {
            inspector.clearCache(prev.blueprintMeta.bundleCid);
          }
          const refreshAll = !input.layerId && !input.includeBlueprint;
          if (refreshAll) {
            inspector.clearCache();
          }
          const snapshot = await buildSnapshot(prev, {
            ...(input.layerId ? { forceLayerId: input.layerId } : {}),
            ...(input.includeBlueprint || refreshAll
              ? { forceBlueprint: true }
              : {}),
            ...(refreshAll ? { forceAll: true } : {}),
            ...(signal ? { signal } : {}),
          });
          return {
            model: prev,
            result: okResult(snapshot),
          };
        },
      },
      confirm_consensus: {
        description:
          "CONTROL PLANE — Append a ConsensusEvent on a valid layer without ever overwriting consensusEvents[]. Passing level='supervisor' (or omitting level on a supervisor-target layer) allows Supervisor to record verification autonomously. DISCIPLINE: Supervisor MUST NOT call this autonomously for level='director' or 'stakeholder' (or omit level on director/stakeholder layers); only call when the Director explicitly approves confirming this layer.",
        input: confirmConsensusInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const next = structuredClone(prev);
          const layerIndex = findLayerIndex(next, input.layerId);
          const layer = next.blueprint.layers[layerIndex]!;
          const { deliverableCid, actualSchemaCid, inspections } =
            await validateLayerForConsensus(next, layerIndex, signal);
          const achievedLevel = input.level ?? layer.consensusLevel;
          const confirmedBy =
            achievedLevel === "stakeholder"
              ? "director_proxy_stakeholder"
              : achievedLevel === "supervisor"
                ? "supervisor"
                : "director";
          const meta =
            next.deliverables[layer.id] ?? createEmptyLayerMeta(layer.id);
          const baseSnapshots = currentLowerBaseSnapshots(
            next,
            layerIndex,
            inspections,
          );
          meta.baseRefs = baseSnapshots;
          const timestamp = now().toISOString();
          const slot = extractSlotFromActivePath(meta.activeBundlePath);
          meta.consensusEvents.push({
            at: timestamp,
            deliverableCid,
            ...(slot ? { bundleSlot: slot } : {}),
            schemaCid: actualSchemaCid,
            achievedLevel,
            confirmedBy,
            promptHash: hashLayerPrompt(layer),
            promptSnapshot: layer.prompt,
            baseSnapshots,
            ...(input.note ? { note: input.note } : {}),
          });
          const shouldResolveFeedback =
            input.resolveOpenFeedback ?? achievedLevel !== "supervisor";
          if (achievedLevel !== "supervisor") {
            delete meta.evaluation;
          }
          if (shouldResolveFeedback) {
            for (const item of meta.feedback) {
              if (!item.resolved) {
                item.resolved = true;
                item.resolvedAt = timestamp;
              }
            }
          }
          next.deliverables[layer.id] = meta;
          const snapshot = await buildSnapshot(next, {
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
      submit_reevaluation: {
        description:
          "Submit Supervisor's re-evaluation assessment (reconfirm or revise) when a layer has prompt_changed or base_changed signals, helping the Director decide whether to reconfirm or request a revision.",
        input: submitReevaluationInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const next = structuredClone(prev);
          const layerIndex = findLayerIndex(next, input.layerId);
          const layer = next.blueprint.layers[layerIndex]!;
          const meta = next.deliverables[layer.id];
          if (!meta?.bundleCid) {
            throw new Error(
              "Cannot evaluate a layer with no existing deliverable Bundle CID.",
            );
          }
          meta.evaluation = {
            recommendation: input.recommendation,
            summary: input.summary,
            evaluatedAt: now().toISOString(),
            deliverableCid: meta.bundleCid,
            promptHash: hashLayerPrompt(layer),
          };
          const snapshot = await buildSnapshot(next, {
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
      update_blueprint: {
        description:
          "CONTROL PLANE — Modify the Tower Blueprint (add/remove/reorder layers, edit expectedSchemaCid, typeLabel, Prompts, consensusLevel, embed hints, or reattach orphaned deliverables). Materializes a real independent Blueprint Content Bundle (version 1) into blueprint/bundles/<slot> and updates blueprintMeta. Deleting a layer preserves its deliverables/<layerId>/ folder intact as an orphan. DISCIPLINE: Supervisor MUST NOT call this autonomously without explicit Director authorization; pass actor='supervisor_authorized' when acting on Director's instruction.",
        input: updateBlueprintInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const prevClone = structuredClone(prev);
          const nextDescription =
            input.description !== undefined
              ? input.description
              : prevClone.blueprint.description;
          const nextBlueprint = towerBlueprintSchema.parse({
            kind: "tower-blueprint",
            version: 1,
            title: input.title ?? prevClone.blueprint.title,
            ...(nextDescription !== undefined
              ? { description: nextDescription }
              : {}),
            layers: input.layers,
          });

          const materialized = await materializeBlueprintBundle(
            nextBlueprint,
            options.blueprintTypeDef,
          );
          const prevSlot = extractSlotFromActivePath(
            prev.blueprintMeta.activeBundlePath,
          );
          if (prevSlot) knownBlueprintSlots.add(prevSlot);
          const slot = nextVersionSlot([...knownBlueprintSlots], now());
          knownBlueprintSlots.add(slot);
          const nextActivePath = `${BLUEPRINT_BUNDLES_PREFIX}${slot}`;
          stagedInlineFiles.set(
            `${nextActivePath}::${materialized.cid}`,
            materialized.files,
          );

          const timestamp = now().toISOString();
          const next: TowerModel = {
            ...prevClone,
            project: {
              ...prevClone.project,
              lastBlueprintChange: {
                actor: input.actor,
                summary: input.changeSummary,
                at: timestamp,
              },
            },
            blueprint: nextBlueprint,
            blueprintMeta: {
              ...prevClone.blueprintMeta,
              kind: "tower-blueprint-meta",
              version: 3,
              activeBundlePath: nextActivePath,
              bundleCid: materialized.cid,
              inlined: true,
              updatedAt: timestamp,
              updatedBy:
                input.actor === "supervisor_authorized"
                  ? "supervisor"
                  : "director",
            },
          };

          const snapshot = await buildSnapshot(next, {
            forceBlueprint: true,
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
      add_feedback: {
        description:
          "Add a Director revision comment on a layer (optionally referencing a generic anchor such as a view name, section, or diagram element).",
        input: addFeedbackInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const next = structuredClone(prev);
          findLayerIndex(next, input.layerId);
          const meta =
            next.deliverables[input.layerId] ??
            createEmptyLayerMeta(input.layerId);
          meta.feedback.push({
            id: randomUUID(),
            message: input.message.trim(),
            ...(input.anchor ? { anchor: input.anchor.trim() } : {}),
            createdAt: now().toISOString(),
            resolved: false,
          });
          next.deliverables[input.layerId] = meta;
          const snapshot = await buildSnapshot(next, {
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
      resolve_feedback: {
        description:
          "Mark a Director revision feedback item as resolved after addressing it.",
        input: resolveFeedbackInputSchema,
        async apply(prev, input, { signal }) {
          assertHash(prev, input.expectedModelHash);
          const next = structuredClone(prev);
          const searchEntries = input.layerId
            ? [next.deliverables[input.layerId]].filter(
                (m): m is NonNullable<typeof m> => m !== undefined,
              )
            : Object.values(next.deliverables);
          let found = false;
          for (const meta of searchEntries) {
            const target = meta.feedback.find(
              (item) => item.id === input.feedbackId,
            );
            if (target) {
              target.resolved = true;
              target.resolvedAt = now().toISOString();
              found = true;
              break;
            }
          }
          if (!found) {
            throw new Error(`Feedback not found: ${input.feedbackId}`);
          }
          const snapshot = await buildSnapshot(next, {
            ...(signal ? { signal } : {}),
          });
          return {
            model: next,
            result: okResult(snapshot),
          };
        },
      },
    },
    views: [
      {
        name: "workbench",
        resourceUri: TOWER_VIEW_URI,
        description:
          "Tower of Consensus v3 Director Workbench (Full-Screen Canvas, Floating Capsule & 3-Tab Floating Menu, Embedded Deliverables & Blueprint Viewer)",
        entry: "resources/mcp/index.html",
      },
    ],
  });
}

export const towerViewer: ViewerDefinition<TowerModel> = createTowerViewer();
