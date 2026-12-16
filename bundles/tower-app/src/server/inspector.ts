import { readBoundedStream, type DirEntry, type VfsNode } from "@ipab/app-sdk";
import {
  detectSafeThumbnailMime,
  encodeSchema,
  parseBundleManifest,
  parseBundlePreview,
  parseBundleType,
  parseData,
  PREVIEW_THUMBNAIL_DEFAULT_BYTES,
  validateBundleThumbnailPath,
  type BundleManifest,
} from "@ipab/bundle/data";
import {
  resolveLayerAppCid,
  type BlueprintLayer,
  type DeliverableInspection,
  type DeliverablePreviewCard,
  type LayerDeliverableMeta,
} from "../shared/model.js";

export const MAX_BUNDLE_MANIFEST_BYTES = 64 * 1024;
export const MAX_BUNDLE_TYPE_BYTES = 256 * 1024;
export const MAX_PREVIEW_MANIFEST_BYTES = 16 * 1024;
export const MAX_PREVIEW_THUMBNAIL_BYTES = PREVIEW_THUMBNAIL_DEFAULT_BYTES; // 512 KiB
export const DEFAULT_INLINE_MAX_FILES = 2048;
export const DEFAULT_INLINE_MAX_BYTES = 64 * 1024 * 1024; // 64 MiB

export interface VfsSource {
  get(
    target: string,
    path?: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<VfsNode>;
}

export interface BundleCollectResultOk {
  readonly ok: true;
  readonly files: Record<string, Uint8Array>;
  readonly totalBytes: number;
  readonly fileCount: number;
}

export interface BundleCollectResultExceeded {
  readonly ok: false;
  readonly reason: string;
}

export type BundleCollectResult =
  BundleCollectResultOk | BundleCollectResultExceeded;

export interface BundleInspector {
  readonly hasSource: boolean;
  resolveDirEntryCid(
    rootCid: string,
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<string | undefined>;
  listDirEntries(
    rootCid: string,
    relativePath?: string,
    signal?: AbortSignal,
  ): Promise<readonly DirEntry[]>;
  resolveInlineAppCids(
    towerCid: string,
    signal?: AbortSignal,
  ): Promise<Record<string, string>>;
  resolveActiveDeliverableCid(
    towerCid: string | undefined,
    meta: LayerDeliverableMeta,
    signal?: AbortSignal,
  ): Promise<string | undefined>;
  inspectBundle(
    bundleCid: string,
    options?: { readonly force?: boolean; readonly signal?: AbortSignal },
  ): Promise<DeliverableInspection>;
  inspectLayer(
    layer: Pick<BlueprintLayer, "id" | "embed"> | undefined,
    meta: LayerDeliverableMeta | undefined,
    options?: {
      readonly towerCid?: string;
      readonly inlineAppCid?: string;
      readonly force?: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<DeliverableInspection | undefined>;
  getPreviewCard(
    bundleCid: string,
    options?: { readonly force?: boolean; readonly signal?: AbortSignal },
  ): Promise<DeliverablePreviewCard | null>;
  collectBundleFilesForInlining(
    bundleCid: string,
    options?: {
      readonly maxFiles?: number;
      readonly maxTotalBytes?: number;
      readonly signal?: AbortSignal;
    },
  ): Promise<BundleCollectResult>;
  clearCache(bundleCid?: string): void;
}

export function stripThumbnailDataUrl(
  inspection: DeliverableInspection,
): DeliverableInspection {
  if (!inspection.preview?.thumbnail?.dataUrl) {
    return inspection;
  }
  const { dataUrl: _omitted, ...thumbnailMeta } = inspection.preview.thumbnail;
  void _omitted;
  return {
    ...inspection,
    preview: {
      ...inspection.preview,
      thumbnail: thumbnailMeta,
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readVfsFile(
  source: VfsSource,
  targetCid: string,
  path: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const node = await source.get(targetCid, path, signal ? { signal } : {});
  if (node.type !== "file") {
    throw new Error(`Expected file at ${path}, found directory.`);
  }
  return readBoundedStream(node.content, maxBytes, signal ? { signal } : {});
}

async function readPreviewCard(
  source: VfsSource,
  bundleCid: string,
  manifest: BundleManifest,
  schemaCid: string,
  contentType: string,
  signal?: AbortSignal,
): Promise<DeliverablePreviewCard> {
  const fallback: DeliverablePreviewCard = {
    cid: bundleCid,
    schemaCid,
    contentType,
    title: manifest.title,
    description: manifest.description,
    layout: "compact",
    thumbnail: null,
    source: "manifest-fallback",
    degradedReason: null,
  };

  if (!manifest.preview) {
    return fallback;
  }

  let previewBytes: Uint8Array;
  try {
    previewBytes = await readVfsFile(
      source,
      bundleCid,
      manifest.preview,
      MAX_PREVIEW_MANIFEST_BYTES,
      signal,
    );
  } catch (error) {
    const msg = errorMessage(error);
    return {
      ...fallback,
      degradedReason: msg.toLowerCase().includes("exceed")
        ? "PREVIEW_MANIFEST_TOO_LARGE"
        : "PREVIEW_MANIFEST_MISSING",
    };
  }

  let title = manifest.title;
  let description = manifest.description;
  let layout: "compact" | "large" = "compact";
  let thumbnailSpec:
    | {
        readonly path: string;
        readonly alt: string;
        readonly width: number | null;
        readonly height: number | null;
      }
    | undefined;

  try {
    const parsed = parseBundlePreview(previewBytes, MAX_PREVIEW_MANIFEST_BYTES);
    title = parsed.title ?? manifest.title;
    description = parsed.description ?? manifest.description;
    layout = parsed.layout ?? "compact";
    thumbnailSpec = parsed.thumbnail;
  } catch {
    let degradedReason: string = "PREVIEW_MANIFEST_INVALID";
    // Graceful fallback: keep valid text fields even if thumbnail.path was invalid
    try {
      const raw = parseData(previewBytes, "application/yaml");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const record = raw as Record<string, unknown>;
        if (typeof record["title"] === "string" && record["title"].trim()) {
          title = record["title"].trim();
        }
        if (
          typeof record["description"] === "string" &&
          record["description"].trim()
        ) {
          description = record["description"].trim();
        }
        if (record["layout"] === "large" || record["layout"] === "compact") {
          layout = record["layout"];
        }
        if (record["thumbnail"] !== undefined) {
          degradedReason = "THUMBNAIL_PATH_INVALID";
        }
      }
    } catch {
      degradedReason = "PREVIEW_MANIFEST_INVALID";
    }
    return {
      cid: bundleCid,
      schemaCid,
      contentType,
      title,
      description,
      layout,
      thumbnail: null,
      source: "preview-file",
      degradedReason,
    };
  }

  if (!thumbnailSpec) {
    return {
      cid: bundleCid,
      schemaCid,
      contentType,
      title,
      description,
      layout,
      thumbnail: null,
      source: "preview-file",
      degradedReason: null,
    };
  }

  let validatedPath: string;
  try {
    validatedPath = validateBundleThumbnailPath(thumbnailSpec.path, manifest);
  } catch {
    return {
      cid: bundleCid,
      schemaCid,
      contentType,
      title,
      description,
      layout,
      thumbnail: null,
      source: "preview-file",
      degradedReason: "THUMBNAIL_PATH_INVALID",
    };
  }

  let thumbBytes: Uint8Array;
  try {
    thumbBytes = await readVfsFile(
      source,
      bundleCid,
      validatedPath,
      MAX_PREVIEW_THUMBNAIL_BYTES,
      signal,
    );
  } catch (error) {
    const msg = errorMessage(error);
    return {
      cid: bundleCid,
      schemaCid,
      contentType,
      title,
      description,
      layout,
      thumbnail: null,
      source: "preview-file",
      degradedReason: msg.toLowerCase().includes("exceed")
        ? "THUMBNAIL_TOO_LARGE"
        : "THUMBNAIL_MISSING",
    };
  }

  if (thumbBytes.byteLength === 0) {
    return {
      cid: bundleCid,
      schemaCid,
      contentType,
      title,
      description,
      layout,
      thumbnail: null,
      source: "preview-file",
      degradedReason: "THUMBNAIL_EMPTY",
    };
  }

  let mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/avif";
  try {
    mimeType = detectSafeThumbnailMime(thumbBytes, validatedPath);
  } catch {
    return {
      cid: bundleCid,
      schemaCid,
      contentType,
      title,
      description,
      layout,
      thumbnail: null,
      source: "preview-file",
      degradedReason: "THUMBNAIL_MIME_UNSUPPORTED",
    };
  }

  const dataUrl = `data:${mimeType};base64,${bytesToBase64(thumbBytes)}`;
  return {
    cid: bundleCid,
    schemaCid,
    contentType,
    title,
    description,
    layout,
    thumbnail: {
      path: validatedPath,
      mimeType,
      bytes: thumbBytes.byteLength,
      alt: thumbnailSpec.alt,
      width: thumbnailSpec.width,
      height: thumbnailSpec.height,
      dataUrl,
    },
    source: "preview-file",
    degradedReason: null,
  };
}

export function createBundleInspector(
  sourceProvider?: VfsSource | (() => VfsSource | undefined),
): BundleInspector {
  const getSource = (): VfsSource | undefined =>
    typeof sourceProvider === "function" ? sourceProvider() : sourceProvider;

  const cache = new Map<string, DeliverableInspection>();

  const listDirEntries = async (
    rootCid: string,
    relativePath?: string,
    signal?: AbortSignal,
  ): Promise<readonly DirEntry[]> => {
    const source = getSource();
    if (!source) return [];
    try {
      const node = await source.get(
        rootCid,
        relativePath,
        signal ? { signal } : {},
      );
      return node.type === "directory" ? node.entries : [];
    } catch {
      return [];
    }
  };

  const resolveDirEntryCid = async (
    rootCid: string,
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    const clean = relativePath.replace(/^\/+|\/+$/g, "");
    if (!clean) return rootCid;
    const parts = clean.split("/");
    const entryName = parts.pop()!;
    const parentPath = parts.length > 0 ? parts.join("/") : undefined;
    const entries = await listDirEntries(rootCid, parentPath, signal);
    const match = entries.find((entry) => entry.name === entryName);
    return match?.cid;
  };

  const resolveInlineAppCids = async (
    towerCid: string,
    signal?: AbortSignal,
  ): Promise<Record<string, string>> => {
    const entries = await listDirEntries(towerCid, "blueprint/apps", signal);
    const result: Record<string, string> = {};
    for (const entry of entries) {
      if (entry.type === "directory") {
        result[entry.name] = entry.cid;
      }
    }
    return result;
  };

  const resolveActiveDeliverableCid = async (
    towerCid: string | undefined,
    meta: LayerDeliverableMeta,
    signal?: AbortSignal,
  ): Promise<string | undefined> => {
    if (towerCid && meta.activeBundlePath) {
      const dirCid = await resolveDirEntryCid(
        towerCid,
        meta.activeBundlePath,
        signal,
      );
      if (dirCid) return dirCid;
    }
    return meta.bundleCid;
  };

  const inspectBundle = async (
    bundleCid: string,
    options: { readonly force?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<DeliverableInspection> => {
    if (!options.force) {
      const cached = cache.get(bundleCid);
      if (cached) return cached;
    }

    const source = getSource();
    if (!source) {
      return {
        bundleCid,
        reachable: false,
        files: [],
        appSource: "swarm_default",
        error: "Bundle inspector has no VFS source available.",
      };
    }

    let rootNode: VfsNode;
    try {
      rootNode = await source.get(
        bundleCid,
        undefined,
        options.signal ? { signal: options.signal } : {},
      );
    } catch (error) {
      return {
        bundleCid,
        reachable: false,
        files: [],
        appSource: "swarm_default",
        error: errorMessage(error),
      };
    }

    if (rootNode.type !== "directory") {
      return {
        bundleCid,
        reachable: false,
        files: [],
        appSource: "swarm_default",
        error: "Target CID is not a directory Bundle.",
      };
    }

    const files = rootNode.entries
      .map((entry) =>
        entry.type === "directory" ? `${entry.name}/` : entry.name,
      )
      .sort((a, b) => a.localeCompare(b));

    let manifest: BundleManifest;
    try {
      const manifestBytes = await readVfsFile(
        source,
        bundleCid,
        ".bundle.yaml",
        MAX_BUNDLE_MANIFEST_BYTES,
        options.signal,
      );
      manifest = parseBundleManifest(manifestBytes, MAX_BUNDLE_MANIFEST_BYTES);
    } catch (error) {
      return {
        bundleCid,
        reachable: false,
        files,
        appSource: "swarm_default",
        error: `Invalid or missing .bundle.yaml: ${errorMessage(error)}`,
      };
    }

    let actualSchemaCid: string;
    let contentType: string;
    try {
      const typeBytes = await readVfsFile(
        source,
        bundleCid,
        manifest.type,
        MAX_BUNDLE_TYPE_BYTES,
        options.signal,
      );
      const bundleType = parseBundleType(typeBytes, MAX_BUNDLE_TYPE_BYTES);
      const schemaBlock = await encodeSchema(bundleType);
      actualSchemaCid = schemaBlock.cid.toV1().toString();
      contentType = bundleType.contentType;
    } catch (error) {
      return {
        bundleCid,
        reachable: false,
        title: manifest.title,
        description: manifest.description,
        files,
        appSource: "swarm_default",
        error: `Invalid or missing bundle type (${manifest.type}): ${errorMessage(error)}`,
      };
    }

    const preview = await readPreviewCard(
      source,
      bundleCid,
      manifest,
      actualSchemaCid,
      contentType,
      options.signal,
    );

    const inspection: DeliverableInspection = {
      bundleCid,
      reachable: true,
      actualSchemaCid,
      contentType,
      title: preview.title || manifest.title,
      description: preview.description || manifest.description,
      preview,
      files,
      appSource: "swarm_default",
    };

    cache.set(bundleCid, inspection);
    return inspection;
  };

  const inspectLayer = async (
    layer: Pick<BlueprintLayer, "id" | "embed"> | undefined,
    meta: LayerDeliverableMeta | undefined,
    options: {
      readonly towerCid?: string;
      readonly inlineAppCid?: string;
      readonly force?: boolean;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<DeliverableInspection | undefined> => {
    if (!meta) return undefined;
    const bundleCid = await resolveActiveDeliverableCid(
      options.towerCid,
      meta,
      options.signal,
    );
    if (!bundleCid) return undefined;

    const base = await inspectBundle(bundleCid, {
      ...(options.force !== undefined ? { force: options.force } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });

    const resolvedApp = layer
      ? resolveLayerAppCid(layer, options.inlineAppCid)
      : options.inlineAppCid
        ? { appCid: options.inlineAppCid, source: "inline" as const }
        : { source: "swarm_default" as const };

    return {
      ...base,
      ...(options.inlineAppCid ? { inlinedAppCid: options.inlineAppCid } : {}),
      ...(resolvedApp.appCid ? { resolvedAppCid: resolvedApp.appCid } : {}),
      appSource: resolvedApp.source,
    };
  };

  const getPreviewCard = async (
    bundleCid: string,
    options: { readonly force?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<DeliverablePreviewCard | null> => {
    const inspection = await inspectBundle(bundleCid, options);
    return inspection.reachable && inspection.preview
      ? inspection.preview
      : null;
  };

  const collectBundleFilesForInlining = async (
    bundleCid: string,
    options: {
      readonly maxFiles?: number;
      readonly maxTotalBytes?: number;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<BundleCollectResult> => {
    const source = getSource();
    if (!source) {
      return {
        ok: false,
        reason: "No VFS source available to inline bundle files.",
      };
    }

    const maxFiles = options.maxFiles ?? DEFAULT_INLINE_MAX_FILES;
    const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_INLINE_MAX_BYTES;
    const files: Record<string, Uint8Array> = {};
    let fileCount = 0;
    let totalBytes = 0;

    const walk = async (dirPath?: string): Promise<string | null> => {
      options.signal?.throwIfAborted();
      let node: VfsNode;
      try {
        node = await source.get(
          bundleCid,
          dirPath,
          options.signal ? { signal: options.signal } : {},
        );
      } catch (error) {
        return `Unable to read bundle ${bundleCid}${dirPath ? `/${dirPath}` : ""}: ${errorMessage(error)}`;
      }
      if (node.type !== "directory") {
        return `Expected directory while traversing ${bundleCid}${dirPath ? `/${dirPath}` : ""}`;
      }

      for (const entry of node.entries) {
        const relPath = dirPath ? `${dirPath}/${entry.name}` : entry.name;
        if (entry.type === "directory") {
          const err = await walk(relPath);
          if (err) return err;
          continue;
        }
        fileCount += 1;
        if (fileCount > maxFiles) {
          return `Bundle exceeds inline file budget (${String(maxFiles)} files).`;
        }
        if (
          entry.size !== undefined &&
          totalBytes + entry.size > maxTotalBytes
        ) {
          return `Bundle exceeds inline byte budget (${String(maxTotalBytes)} bytes).`;
        }
        const remaining = maxTotalBytes - totalBytes;
        let bytes: Uint8Array;
        try {
          bytes = await readVfsFile(
            source,
            bundleCid,
            relPath,
            remaining,
            options.signal,
          );
        } catch (error) {
          return `Unable to read file ${relPath}: ${errorMessage(error)}`;
        }
        totalBytes += bytes.byteLength;
        if (totalBytes > maxTotalBytes) {
          return `Bundle exceeds inline byte budget (${String(maxTotalBytes)} bytes).`;
        }
        files[relPath] = bytes;
      }
      return null;
    };

    const error = await walk();
    if (error) {
      return { ok: false, reason: error };
    }
    return { ok: true, files, totalBytes, fileCount };
  };

  return {
    get hasSource() {
      return getSource() !== undefined;
    },
    resolveDirEntryCid,
    listDirEntries,
    resolveInlineAppCids,
    resolveActiveDeliverableCid,
    inspectBundle,
    inspectLayer,
    getPreviewCard,
    collectBundleFilesForInlining,
    clearCache(bundleCid?: string) {
      if (bundleCid) {
        cache.delete(bundleCid);
      } else {
        cache.clear();
      }
    },
  };
}
