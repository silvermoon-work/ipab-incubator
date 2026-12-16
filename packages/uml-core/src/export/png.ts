import type { CallToolResult } from "@ipab/open-sdk/viewer";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import type { UmlDocument } from "../schema.js";
import { loadResvgFontBuffers, loadResvgWasmBytes } from "./png-assets.js";
import { exportSvg } from "./svg.js";

export const DEFAULT_SNAPSHOT_SCALE = 1.5;
export const MIN_SNAPSHOT_SCALE = 0.25;
export const MAX_SNAPSHOT_SCALE = 3;
export const DEFAULT_SNAPSHOT_MAX_WIDTH = 1400;
export const MIN_SNAPSHOT_MAX_WIDTH = 200;
export const MAX_SNAPSHOT_MAX_WIDTH = 2400;
export const DEFAULT_SNAPSHOT_PADDING = 24;
export const DEFAULT_SNAPSHOT_BACKGROUND = "#ffffff";
export const OPEN_SDK_MAX_TOOL_RESULT_BYTES = 786_432;
export const DEFAULT_SNAPSHOT_BUDGET_BYTES = 740_000;
export const PREVIEW_THUMBNAIL_MAX_BYTES = 524_288;
export const DEFAULT_PREVIEW_THUMBNAIL_MAX_WIDTH = 960;
export const DEFAULT_PREVIEW_THUMBNAIL_MAX_HEIGHT = 640;
export const DEFAULT_PREVIEW_THUMBNAIL_MAX_SCALE = 1.5;
export const PREVIEW_SNAPSHOT_MAX_COUNT = 64;
export const PREVIEW_SNAPSHOT_MAX_SVG_BYTES = 524_288;
export const PREVIEW_SNAPSHOT_MAX_RASTER_BYTES = 1_048_576;

const MAX_DOWNSCALE_ATTEMPTS = 5;
const DOWNSCALE_FACTOR = 0.72;
const MAX_PREVIEW_ALT_LENGTH = 256;
const MAX_PREVIEW_TITLE_LENGTH = 200;
const MAX_PREVIEW_DIMENSION = 16_384;
const MAX_SNAPSHOT_ID_LENGTH = 64;

export interface RenderSvgToPngOptions {
  targetWidth?: number;
  background?: string;
}

export interface RenderSvgToPngResult {
  png: Uint8Array;
  width: number;
  height: number;
}

export interface RenderViewSnapshotOptions {
  viewId: string;
  elementIds?: readonly string[];
  padding?: number;
  scale?: number;
  maxWidth?: number;
  background?: string;
  maxResultBytes?: number;
}

export interface RenderPreviewThumbnailOptions {
  viewId?: string;
  maxWidth?: number;
  maxHeight?: number;
  maxBytes?: number;
  padding?: number;
  background?: string;
}

export interface RenderPreviewThumbnailResult {
  png: Uint8Array;
  width: number;
  height: number;
  viewId: string;
  viewKind: "state" | "sequence";
  viewTitle: string;
  alt: string;
  downscaled: boolean;
}

export interface RenderPreviewSnapshotsOptions {
  maxSnapshots?: number;
  maxSvgBytes?: number;
  maxRasterBytes?: number;
  padding?: number;
  background?: string;
}

export interface RenderPreviewSnapshotItem {
  id: string;
  title: string;
  alt: string;
  width: number;
  height: number;
  extension: "svg" | "png";
  mimeType: "image/svg+xml" | "image/png";
  bytes: Uint8Array;
  viewId: string;
  viewKind: "state" | "sequence";
}

let initPromise: Promise<Uint8Array[]> | undefined;

async function ensureResvgInitialized(): Promise<Uint8Array[]> {
  if (!initPromise) {
    initPromise = (async () => {
      const [wasmBytes, fontBuffers] = await Promise.all([
        loadResvgWasmBytes(),
        loadResvgFontBuffers(),
      ]);
      await initWasm(wasmBytes);
      return fontBuffers;
    })();
  }
  return initPromise;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundScale(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Pure-Node, zero-DOM offline SVG-to-PNG rasterizer powered by `@resvg/resvg-wasm`
 * and embedded DejaVu Sans / DejaVu Sans Mono TTF fonts.
 */
export async function renderSvgToPng(
  svg: string,
  options: RenderSvgToPngOptions = {},
): Promise<RenderSvgToPngResult> {
  const fontBuffers = await ensureResvgInitialized();
  const resvg = new Resvg(svg, {
    background: options.background ?? DEFAULT_SNAPSHOT_BACKGROUND,
    fitTo:
      options.targetWidth !== undefined
        ? { mode: "width", value: Math.max(1, Math.round(options.targetWidth)) }
        : { mode: "original" },
    font: {
      fontBuffers,
      defaultFontFamily: "DejaVu Sans",
      sansSerifFamily: "DejaVu Sans",
      monospaceFamily: "DejaVu Sans Mono",
    },
  });

  try {
    const rendered = resvg.render();
    try {
      return {
        png: rendered.asPng(),
        width: rendered.width,
        height: rendered.height,
      };
    } finally {
      rendered.free();
    }
  } finally {
    resvg.free();
  }
}

/**
 * Render a full UML State/Sequence view or cropped `elementIds` subgraph to an
 * MCP `CallToolResult` containing an inline `image/png` block and geometry
 * metadata, automatically downscaling when needed to stay under the 768 KiB
 * `@ipab/open-sdk` tool result budget.
 */
export async function renderViewSnapshot(
  doc: UmlDocument,
  options: RenderViewSnapshotOptions,
): Promise<CallToolResult> {
  const view = doc.views.find((v) => v.id === options.viewId);
  if (!view) {
    throw new Error(`View "${options.viewId}" not found.`);
  }

  const svgResult = exportSvg(doc, {
    viewId: options.viewId,
    ...(options.elementIds !== undefined
      ? { elementIds: options.elementIds }
      : {}),
    padding: options.padding ?? DEFAULT_SNAPSHOT_PADDING,
  });

  const requestedScale = clamp(
    options.scale ?? DEFAULT_SNAPSHOT_SCALE,
    MIN_SNAPSHOT_SCALE,
    MAX_SNAPSHOT_SCALE,
  );
  const maxWidth = Math.round(
    clamp(
      options.maxWidth ?? DEFAULT_SNAPSHOT_MAX_WIDTH,
      MIN_SNAPSHOT_MAX_WIDTH,
      MAX_SNAPSHOT_MAX_WIDTH,
    ),
  );
  const background = options.background ?? DEFAULT_SNAPSHOT_BACKGROUND;
  const budgetBytes = options.maxResultBytes ?? DEFAULT_SNAPSHOT_BUDGET_BYTES;

  let targetWidth = Math.max(
    1,
    Math.min(Math.round(svgResult.width * requestedScale), maxWidth),
  );

  for (let attempt = 0; attempt <= MAX_DOWNSCALE_ATTEMPTS; attempt += 1) {
    const downscaled = attempt > 0;
    const rendered = await renderSvgToPng(svgResult.svg, {
      targetWidth,
      background,
    });
    const appliedScale = roundScale(rendered.width / svgResult.width);
    const pngBase64 = Buffer.from(rendered.png).toString("base64");
    const isCropped =
      options.elementIds !== undefined && options.elementIds.length > 0;
    const scopeLabel = isCropped
      ? `cropped ${view.kind} subgraph`
      : `full ${view.kind} view`;
    const summaryText = `Rendered ${scopeLabel} "${view.id}" (${String(rendered.width)}x${String(rendered.height)} PNG, ${String(svgResult.exportedElementIds.length)} elements, scale ${String(appliedScale)}${downscaled ? ", downscaled to fit payload budget" : ""}).`;

    const result: CallToolResult = {
      content: [
        { type: "text", text: summaryText },
        { type: "image", data: pngBase64, mimeType: "image/png" },
      ],
      structuredContent: {
        documentId: doc.id,
        modelDigest: `sha256:${createHash("sha256").update(JSON.stringify(doc)).digest("hex")}`,
        sessionId: null,
        revision: null,
        identitySource:
          "model-digest; host sessionId/revision unavailable in SDK query context",
        viewId: view.id,
        viewKind: view.kind,
        width: rendered.width,
        height: rendered.height,
        appliedScale,
        downscaled,
        viewBox: svgResult.viewBox,
        includedElementIds: svgResult.exportedElementIds,
        pngBytes: rendered.png.byteLength,
      },
    };

    const payloadBytes = Buffer.byteLength(JSON.stringify(result), "utf8");
    if (payloadBytes <= budgetBytes || attempt === MAX_DOWNSCALE_ATTEMPTS) {
      return result;
    }

    targetWidth = Math.max(1, Math.round(targetWidth * DOWNSCALE_FACTOR));
  }

  /* c8 ignore next */
  throw new Error("Unreachable snapshot downscale state.");
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

/**
 * Render an offline PNG card preview thumbnail for a UML document, fitting
 * within the IPAB Bundle Preview 512 KiB budget and balanced card aspect bounds.
 * Returns `null` for 0-view documents so callers can gracefully degrade to a
 * compact text-only preview manifest.
 */
export async function renderDocumentPreviewThumbnail(
  doc: UmlDocument,
  options: RenderPreviewThumbnailOptions = {},
): Promise<RenderPreviewThumbnailResult | null> {
  if (doc.views.length === 0) {
    if (options.viewId !== undefined) {
      throw new Error(`View "${options.viewId}" not found.`);
    }
    return null;
  }

  const padding = options.padding ?? DEFAULT_SNAPSHOT_PADDING;
  let selectedView = doc.views[0]!;
  let svgResult: ReturnType<typeof exportSvg>;

  if (options.viewId !== undefined) {
    const found = doc.views.find((v) => v.id === options.viewId);
    if (!found) {
      throw new Error(`View "${options.viewId}" not found.`);
    }
    selectedView = found;
    svgResult = exportSvg(doc, { viewId: selectedView.id, padding });
  } else {
    svgResult = exportSvg(doc, { viewId: selectedView.id, padding });
    if (svgResult.exportedElementIds.length === 0) {
      for (let i = 1; i < doc.views.length; i += 1) {
        const candidate = doc.views[i]!;
        const candidateSvg = exportSvg(doc, { viewId: candidate.id, padding });
        if (candidateSvg.exportedElementIds.length > 0) {
          selectedView = candidate;
          svgResult = candidateSvg;
          break;
        }
      }
    }
  }

  const maxWidth = Math.max(
    1,
    Math.round(options.maxWidth ?? DEFAULT_PREVIEW_THUMBNAIL_MAX_WIDTH),
  );
  const maxHeight = Math.max(
    1,
    Math.round(options.maxHeight ?? DEFAULT_PREVIEW_THUMBNAIL_MAX_HEIGHT),
  );
  const maxBytes = Math.max(
    1,
    Math.round(options.maxBytes ?? PREVIEW_THUMBNAIL_MAX_BYTES),
  );
  const background = options.background ?? DEFAULT_SNAPSHOT_BACKGROUND;

  const fitScale = Math.min(
    maxWidth / svgResult.width,
    maxHeight / svgResult.height,
    DEFAULT_PREVIEW_THUMBNAIL_MAX_SCALE,
  );
  let targetWidth = Math.max(1, Math.round(svgResult.width * fitScale));

  const extraCount = doc.views.length - 1;
  const extraSuffix =
    extraCount > 0
      ? ` (+${String(extraCount)} more ${extraCount === 1 ? "view" : "views"})`
      : "";
  const alt = truncateText(
    `UML ${selectedView.kind} diagram: ${selectedView.title}${extraSuffix}`,
    MAX_PREVIEW_ALT_LENGTH,
  );

  for (let attempt = 0; attempt <= MAX_DOWNSCALE_ATTEMPTS; attempt += 1) {
    const rendered = await renderSvgToPng(svgResult.svg, {
      targetWidth,
      background,
    });
    if (rendered.png.byteLength <= maxBytes) {
      return {
        png: rendered.png,
        width: rendered.width,
        height: rendered.height,
        viewId: selectedView.id,
        viewKind: selectedView.kind,
        viewTitle: selectedView.title,
        alt,
        downscaled: attempt > 0,
      };
    }
    targetWidth = Math.max(1, Math.round(targetWidth * DOWNSCALE_FACTOR));
  }

  throw new Error(
    `Rendered UML preview thumbnail exceeds maximum size of ${String(maxBytes)} bytes.`,
  );
}

function normalizeSnapshotId(
  rawId: string,
  index: number,
  seen: Set<string>,
): string {
  const cleaned = rawId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^[^a-z0-9]+/u, "")
    .slice(0, MAX_SNAPSHOT_ID_LENGTH);
  const base = cleaned || `view-${String(index + 1)}`;
  if (!seen.has(base)) {
    seen.add(base);
    return base;
  }
  for (let suffix = 2; ; suffix += 1) {
    const tag = `-${String(suffix)}`;
    const candidate = `${base.slice(0, MAX_SNAPSHOT_ID_LENGTH - tag.length)}${tag}`;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      return candidate;
    }
  }
}

/**
 * Render ordered multi-view Bundle Preview snapshots for every view in a UML
 * document. Emits lossless Safe Static SVG (`image/svg+xml`) by default and
 * automatically falls back to raster PNG (`image/png`) if an individual view's
 * SVG exceeds the SVG byte budget.
 */
export async function renderDocumentPreviewSnapshots(
  doc: UmlDocument,
  options: RenderPreviewSnapshotsOptions = {},
): Promise<RenderPreviewSnapshotItem[]> {
  if (doc.views.length === 0) {
    return [];
  }

  const maxSnapshots = Math.max(
    1,
    Math.round(options.maxSnapshots ?? PREVIEW_SNAPSHOT_MAX_COUNT),
  );
  const maxSvgBytes = Math.max(
    1,
    Math.round(options.maxSvgBytes ?? PREVIEW_SNAPSHOT_MAX_SVG_BYTES),
  );
  const maxRasterBytes = Math.max(
    1,
    Math.round(options.maxRasterBytes ?? PREVIEW_SNAPSHOT_MAX_RASTER_BYTES),
  );
  const padding = options.padding ?? DEFAULT_SNAPSHOT_PADDING;
  const seenIds = new Set<string>();
  const items: RenderPreviewSnapshotItem[] = [];
  const encoder = new TextEncoder();

  for (let i = 0; i < Math.min(doc.views.length, maxSnapshots); i += 1) {
    const view = doc.views[i]!;
    const id = normalizeSnapshotId(view.id, i, seenIds);
    const rawTitle = view.title.trim() || view.id;
    const title = truncateText(rawTitle, MAX_PREVIEW_TITLE_LENGTH);
    const alt = truncateText(
      `UML ${view.kind} diagram: ${rawTitle}`,
      MAX_PREVIEW_ALT_LENGTH,
    );
    const svgResult = exportSvg(doc, { viewId: view.id, padding });
    const svgBytes = encoder.encode(svgResult.svg);

    if (svgBytes.byteLength <= maxSvgBytes) {
      items.push({
        id,
        title,
        alt,
        width: clamp(Math.round(svgResult.width), 1, MAX_PREVIEW_DIMENSION),
        height: clamp(Math.round(svgResult.height), 1, MAX_PREVIEW_DIMENSION),
        extension: "svg",
        mimeType: "image/svg+xml",
        bytes: svgBytes,
        viewId: view.id,
        viewKind: view.kind,
      });
      continue;
    }

    const fallback = await renderDocumentPreviewThumbnail(doc, {
      viewId: view.id,
      maxWidth: DEFAULT_SNAPSHOT_MAX_WIDTH,
      maxHeight: DEFAULT_SNAPSHOT_MAX_WIDTH,
      maxBytes: maxRasterBytes,
      padding,
      ...(options.background !== undefined
        ? { background: options.background }
        : {}),
    });
    /* c8 ignore next 3 */
    if (fallback === null) {
      continue;
    }
    items.push({
      id,
      title,
      alt,
      width: fallback.width,
      height: fallback.height,
      extension: "png",
      mimeType: "image/png",
      bytes: fallback.png,
      viewId: view.id,
      viewKind: view.kind,
    });
  }

  return items;
}
import { createHash } from "node:crypto";
