import { z } from "zod";

export const MIN_BLUEPRINT_LAYERS = 1;
export const MAX_BLUEPRINT_LAYERS = 20;
export const MAX_BLUEPRINT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_BLUEPRINT_PREVIEW_PATH = ".bundle-preview.yaml";

export const LAYER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const consensusLevelSchema = z.enum([
  "supervisor",
  "director",
  "stakeholder",
]);
export type ConsensusLevel = z.infer<typeof consensusLevelSchema>;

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

export const CONSENSUS_LEVEL_HINT: Readonly<Record<ConsensusLevel, string>> = {
  supervisor: "Supervisor（向下闭合 · 自动校验通过即达标）",
  director: "Director（向下闭合 · 需 Director 确认）",
  stakeholder: "Stakeholder（向下闭合 · 需关键干系人拍板）",
};

export const layerIdSchema = z
  .string()
  .regex(
    LAYER_ID_PATTERN,
    "Layer id must use lowercase letters, digits, hyphens, or underscores.",
  );

export const layerEmbedHintsSchema = z
  .object({
    appCid: z.string().min(1).optional(),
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
      .min(MIN_BLUEPRINT_LAYERS)
      .max(MAX_BLUEPRINT_LAYERS)
      .refine(
        (layers) =>
          new Set(layers.map((layer) => layer.id)).size === layers.length,
        "Blueprint layer ids must be unique.",
      ),
  })
  .strict();
export type TowerBlueprint = z.infer<typeof towerBlueprintSchema>;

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

export function hashBlueprintModel(
  blueprint: Readonly<TowerBlueprint>,
): string {
  return `sha256:${sha256Hex(JSON.stringify(canonicalize(blueprint)))}`;
}

function slugifyAscii(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, 64);
}

export function makeUniqueLayerId(
  existingIds: Iterable<string>,
  preferredName?: string,
  fallbackIndex?: number,
): string {
  const taken = new Set(existingIds);
  const baseFromName = preferredName ? slugifyAscii(preferredName) : "";
  const base =
    baseFromName.length > 0
      ? baseFromName
      : `layer-${String(fallbackIndex ?? taken.size + 1)}`;
  if (!taken.has(base)) {
    return base;
  }
  let suffix = 2;
  for (;;) {
    const tag = `-${String(suffix)}`;
    const candidate = `${base.slice(0, 64 - tag.length)}${tag}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
    suffix += 1;
  }
}

export function createEmptyLayer(
  existingIds: Iterable<string>,
  indexHint?: number,
): BlueprintLayer {
  const existing = [...existingIds];
  const nextNumber = indexHint ?? existing.length + 1;
  return {
    id: makeUniqueLayerId(existing, undefined, nextNumber),
    name: `新层 ${String(nextNumber)}`,
    expectedSchemaCid: null,
    typeLabel: "Open Bundle",
    prompt: "明确本层交付物的目标、关键内容与验收标准。",
    consensusLevel: "director",
  };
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
