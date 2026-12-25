import { z } from "zod";

function isRetiredTarget(target: string): boolean {
  return /^ipab:/i.test(target.trim());
}

export const targetCidSchema = z
  .string()
  .min(1)
  .refine(
    (target) => !isRetiredTarget(target),
    "Unsupported target URI scheme. Provide a CID, not an ipab: URI.",
  );

export const singleTreeTargetSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (target) =>
      !isRetiredTarget(target) &&
      (!/^[a-z][a-z0-9+.-]*:\/\//i.test(target) ||
        target.startsWith("ipfs://")),
    "Unsupported target URI scheme. Use a single-tree path, CID, or ipfs:// CID reference.",
  );

export const embedOpenInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("target"),
    target: singleTreeTargetSchema,
    appCid: targetCidSchema.nullable().optional(),
    newSession: z.boolean().optional(),
    viewUri: z.string().min(1).nullable().optional(),
    readOnly: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal("session"),
    sessionId: z.string().min(1),
    viewUri: z.string().min(1).nullable().optional(),
    readOnly: z.boolean().optional(),
  }),
]);
export type TowerEmbedOpenRequest = z.infer<typeof embedOpenInputSchema>;

export const consensusLevelSchema = z.enum([
  "supervisor",
  "director",
  "stakeholder",
]);
export type ConsensusLevel = z.infer<typeof consensusLevelSchema>;

export const layerIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    "Layer id must use lowercase letters, digits, hyphens, or underscores.",
  );

export const VERSION_SLOT_RE = /^v(\d{4})-\d{8}-\d{6}z$/;

export function nextVersionSlot(
  existingSlots: readonly string[],
  date: Date = new Date(),
): string {
  let maxSeq = 0;
  for (const slot of existingSlots) {
    const match = VERSION_SLOT_RE.exec(slot);
    if (!match) continue;
    const seq = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(seq) && seq > maxSeq) {
      maxSeq = seq;
    }
  }
  const nextSeq = String(maxSeq + 1).padStart(4, "0");
  const yyyy = String(date.getUTCFullYear()).padStart(4, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mi = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `v${nextSeq}-${yyyy}${mm}${dd}-${hh}${mi}${ss}z`;
}

export function extractSlotFromActivePath(
  activeBundlePath?: string,
): string | undefined {
  if (!activeBundlePath) return undefined;
  const parts = activeBundlePath.split("/").filter(Boolean);
  const last = parts.at(-1);
  return last && VERSION_SLOT_RE.test(last) ? last : undefined;
}

export const layerEmbedHintsSchema = z
  .object({
    appCid: targetCidSchema.optional(),
    viewUri: z.string().min(1).optional(),
    defaultReadOnly: z.boolean().optional(),
  })
  .strict();
export type LayerEmbedHints = z.infer<typeof layerEmbedHintsSchema>;

export const blueprintLayerSchema = z
  .object({
    id: layerIdSchema,
    name: z.string().min(1).max(120),
    expectedSchemaCid: z.string().min(1).nullable(),
    typeLabel: z.string().min(1).max(120),
    prompt: z.string().min(1).max(12000),
    consensusLevel: consensusLevelSchema,
    embed: layerEmbedHintsSchema.optional(),
  })
  .strict();
export type BlueprintLayer = z.infer<typeof blueprintLayerSchema>;

export const towerBlueprintSchema = z
  .object({
    kind: z.literal("tower-blueprint"),
    version: z.literal(1),
    title: z.string().min(1).max(200),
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
  })
  .strict();
export type TowerBlueprint = z.infer<typeof towerBlueprintSchema>;

export const blueprintSlotMetaSchema = z
  .object({
    kind: z.literal("tower-blueprint-meta"),
    version: z.literal(3),
    activeBundlePath: z.string().min(1).optional(),
    bundleCid: targetCidSchema,
    inlined: z.boolean(),
    editorAppCid: targetCidSchema.optional(),
    targetUri: singleTreeTargetSchema.optional(),
    updatedAt: z.string().min(1).optional(),
    updatedBy: z.enum(["director", "supervisor", "embedded_app"]).optional(),
  })
  .strict();
export type BlueprintSlotMeta = z.infer<typeof blueprintSlotMetaSchema>;

export const consensusEventSchema = z
  .object({
    at: z.string().min(1),
    deliverableCid: z.string().min(1),
    bundleSlot: z.string().min(1).optional(),
    schemaCid: z.string().min(1),
    achievedLevel: consensusLevelSchema,
    confirmedBy: z.enum([
      "supervisor",
      "director",
      "director_proxy_stakeholder",
    ]),
    promptHash: z.string().min(1),
    promptSnapshot: z.string(),
    baseSnapshots: z.record(z.string(), z.string()),
    note: z.string().max(2000).optional(),
  })
  .strict();
export type ConsensusEvent = z.infer<typeof consensusEventSchema>;

export const layerFeedbackItemSchema = z
  .object({
    id: z.string().min(1),
    message: z.string().min(1).max(4000),
    anchor: z.string().min(1).max(200).optional(),
    createdAt: z.string().min(1),
    resolved: z.boolean(),
    resolvedAt: z.string().optional(),
  })
  .strict();
export type LayerFeedbackItem = z.infer<typeof layerFeedbackItemSchema>;

export const layerEvaluationRecordSchema = z
  .object({
    recommendation: z.enum(["reconfirm", "revise"]),
    summary: z.string().min(1).max(4000),
    evaluatedAt: z.string().min(1),
    deliverableCid: z.string().min(1),
    promptHash: z.string().min(1),
  })
  .strict();
export type LayerEvaluationRecord = z.infer<typeof layerEvaluationRecordSchema>;

export const layerDeliverableMetaSchema = z
  .object({
    kind: z.literal("tower-layer-meta"),
    version: z.literal(3),
    layerId: layerIdSchema,
    activeBundlePath: z.string().min(1).optional(),
    bundleCid: targetCidSchema.optional(),
    inlined: z.boolean(),
    targetUri: singleTreeTargetSchema.optional(),
    title: z.string().min(1).max(200).optional(),
    baseRefs: z.record(z.string(), z.string()),
    updatedAt: z.string().min(1).optional(),
    updatedBy: z
      .enum(["director", "supervisor", "worker", "embedded_app"])
      .optional(),
    consensusEvents: z.array(consensusEventSchema),
    feedback: z.array(layerFeedbackItemSchema),
    evaluation: layerEvaluationRecordSchema.optional(),
  })
  .strict();
export type LayerDeliverableMeta = z.infer<typeof layerDeliverableMetaSchema>;

export const focusStateSchema = z
  .object({
    target: z.enum(["layer", "blueprint"]),
    layerId: layerIdSchema.nullable(),
    menuOpen: z.boolean().optional(),
    menuTab: z.enum(["nav", "consensus", "session"]).optional(),
  })
  .strict()
  .refine(
    (value) => (value.target === "layer" ? value.layerId !== null : true),
    "layerId is required when focus target is 'layer'.",
  );
export type FocusState = z.infer<typeof focusStateSchema>;

export const blueprintChangeSchema = z
  .object({
    actor: z.enum(["director", "supervisor_authorized", "embedded_app"]),
    summary: z.string().min(1).max(1000),
    at: z.string().min(1),
  })
  .strict();
export type BlueprintChange = z.infer<typeof blueprintChangeSchema>;

export const towerProjectEntrySchema = z
  .object({
    kind: z.literal("tower-project"),
    version: z.literal(3),
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    lastBlueprintChange: blueprintChangeSchema.optional(),
  })
  .strict();
export type TowerProjectEntry = z.infer<typeof towerProjectEntrySchema>;

export const deliverablePreviewThumbnailSchema = z
  .object({
    path: z.string().min(1),
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/avif"]),
    bytes: z.number().int().nonnegative(),
    alt: z.string(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    dataUrl: z.string().min(1).optional(),
  })
  .strict();
export type DeliverablePreviewThumbnail = z.infer<
  typeof deliverablePreviewThumbnailSchema
>;

export const deliverablePreviewCardSchema = z
  .object({
    cid: z.string().min(1),
    schemaCid: z.string().min(1),
    contentType: z.string().min(1),
    title: z.string(),
    description: z.string(),
    layout: z.enum(["compact", "large"]),
    thumbnail: deliverablePreviewThumbnailSchema.nullable(),
    source: z.enum(["preview-file", "manifest-fallback"]),
    degradedReason: z.string().nullable(),
  })
  .strict();
export type DeliverablePreviewCard = z.infer<
  typeof deliverablePreviewCardSchema
>;

export const deliverableInspectionSchema = z
  .object({
    bundleCid: z.string().min(1),
    reachable: z.boolean(),
    actualSchemaCid: z.string().min(1).optional(),
    contentType: z.string().min(1).optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    preview: deliverablePreviewCardSchema.optional(),
    files: z.array(z.string()),
    inlinedAppCid: z.string().min(1).optional(),
    resolvedAppCid: z.string().min(1).nullable(),
    appSource: z.enum(["inline", "blueprint", "unresolved"]),
    error: z.string().optional(),
  })
  .strict();
export type DeliverableInspection = z.infer<typeof deliverableInspectionSchema>;

export const blueprintInspectionSchema = z
  .object({
    bundleCid: z.string().min(1),
    reachable: z.boolean(),
    actualSchemaCid: z.string().min(1).optional(),
    contentType: z.string().min(1).optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    preview: deliverablePreviewCardSchema.optional(),
    files: z.array(z.string()),
    inlinedAppCid: z.string().min(1).optional(),
    resolvedAppCid: z.string().min(1).nullable(),
    appSource: z.enum(["inline", "blueprint_meta", "unresolved"]),
    error: z.string().optional(),
  })
  .strict();
export type BlueprintInspection = z.infer<typeof blueprintInspectionSchema>;

export const towerModelSchema = z
  .object({
    project: towerProjectEntrySchema,
    blueprintMeta: blueprintSlotMetaSchema,
    blueprint: towerBlueprintSchema,
    deliverables: z.record(z.string(), layerDeliverableMetaSchema),
  })
  .strict();
export type TowerModel = z.infer<typeof towerModelSchema>;

export const CONSENSUS_RANK: Readonly<Record<ConsensusLevel, number>> = {
  supervisor: 1,
  director: 2,
  stakeholder: 3,
};

export const CONSENSUS_LEVEL_SHORT: Readonly<Record<ConsensusLevel, string>> = {
  supervisor: "Sup",
  director: "Dir",
  stakeholder: "Stk",
};

export const CONSENSUS_LEVEL_LABEL: Readonly<Record<ConsensusLevel, string>> = {
  supervisor: "Supervisor",
  director: "Director",
  stakeholder: "Stakeholder",
};

export function resolveLayerAppCid(
  layer: Pick<BlueprintLayer, "embed">,
  inlineAppCid?: string,
): {
  readonly appCid: string | null;
  readonly source: "inline" | "blueprint" | "unresolved";
} {
  if (inlineAppCid) {
    return { appCid: inlineAppCid, source: "inline" };
  }
  const configured = layer.embed?.appCid?.trim();
  if (configured) {
    return { appCid: configured, source: "blueprint" };
  }
  return { appCid: null, source: "unresolved" };
}

export function resolveBlueprintAppCid(
  blueprintMeta: Pick<BlueprintSlotMeta, "editorAppCid">,
  inlineBlueprintAppCid?: string,
): {
  readonly appCid: string | null;
  readonly source: "inline" | "blueprint_meta" | "unresolved";
} {
  if (inlineBlueprintAppCid) {
    return { appCid: inlineBlueprintAppCid, source: "inline" };
  }
  const configured = blueprintMeta.editorAppCid?.trim();
  if (configured) {
    return { appCid: configured, source: "blueprint_meta" };
  }
  return { appCid: null, source: "unresolved" };
}

export function buildBlueprintPreviewDescription(
  blueprint: Readonly<TowerBlueprint>,
): string {
  const chain = blueprint.layers
    .map(
      (layer, index) =>
        `L${String(index + 1)} ${layer.name}(${CONSENSUS_LEVEL_SHORT[layer.consensusLevel]})`,
    )
    .join(" → ");
  const header = `共 ${String(blueprint.layers.length)} 层 · ${chain}`;
  const desc = blueprint.description?.trim() ?? "";
  const combined = desc.length > 0 ? `${header}｜${desc}` : header;
  return combined.length > 1000 ? `${combined.slice(0, 997)}...` : combined;
}

export function createEmptyLayerMeta(layerId: string): LayerDeliverableMeta {
  return {
    kind: "tower-layer-meta",
    version: 3,
    layerId,
    inlined: false,
    baseRefs: {},
    consensusEvents: [],
    feedback: [],
  };
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x1_0000_0000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entryValue]) => [key, canonicalize(entryValue)] as const);
    return Object.fromEntries(entries);
  }
  return value;
}

export function hashCanonical(value: unknown): string {
  return `sha256:${sha256Hex(JSON.stringify(canonicalize(value)))}`;
}

export function shortHash(hash: string): string {
  const clean = hash.startsWith("sha256:") ? hash.slice(7) : hash;
  return clean.slice(0, 8);
}

export function shortCid(cid: string): string {
  if (cid.length <= 18) return cid;
  return `${cid.slice(0, 10)}…${cid.slice(-6)}`;
}

/**
 * Only hashes expectedSchemaCid and trimmed prompt; changing name, typeLabel,
 * or embed hints never invalidates existing consensus.
 */
export function hashLayerPrompt(
  layer: Pick<BlueprintLayer, "expectedSchemaCid" | "prompt">,
): string {
  return hashCanonical({
    expectedSchemaCid: layer.expectedSchemaCid,
    prompt: layer.prompt.trim(),
  });
}

export function hashTowerModel(model: TowerModel): string {
  return hashCanonical(model);
}
