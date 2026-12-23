import { createHash } from "node:crypto";
import { parseData, safePath } from "@ipab/bundle";
import {
  pathsConflict,
  readViewerFile,
  type ViewerBundleReader,
} from "@ipab/viewer-sdk";
import type {
  EditableFilePatch,
  EditableSaveContext,
} from "./editable-runtime.js";
import {
  parseWikiManifest,
  type WikiFullModel,
  type WikiManifest,
  type WikiModel,
} from "../shared/model.js";
import {
  buildWikiModel,
  isMarkdownPath,
  normalizeWikiPath,
  toLightWikiModel,
  type RawWikiFile,
} from "../shared/wiki-index.js";

const MAX_MANIFEST_BYTES = 512 * 1024;
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;

// Keep full page bodies in server memory only; `session_state` transmits the
// lightweight `WikiModel` (~25 KB) so large wikis never exceed the 1 MiB IPC frame limit.
interface WikiSnapshot {
  readonly full: WikiFullModel;
  readonly manifest: WikiManifest;
  readonly files: readonly RawWikiFile[];
  readonly entryPath: string;
  readonly typePath: string;
}

// Content-derived keys survive SDK cloning and save/load roundtrips without
// sharing mutable drafts between sessions opened from the same Bundle.
const snapshots = new Map<string, WikiSnapshot>();

export function getFullWikiModel(model: WikiModel): WikiFullModel {
  const existing = snapshots.get(model.contentKey);
  if (existing) return existing.full;
  return {
    contentKey: model.contentKey,
    title: model.title,
    description: model.description,
    home: model.home,
    nav: model.nav,
    pages: { [model.initialPage.path]: model.initialPage },
    orderedPaths: model.orderedPaths,
    stats: model.stats,
  };
}

function decodeUtf8(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch (cause) {
    throw new Error(`Wiki file must be valid UTF-8: ${path}`, { cause });
  }
}

function cacheSnapshot(input: Omit<WikiSnapshot, "full">): WikiModel {
  const files = [...input.files].sort((a, b) => a.path.localeCompare(b.path));
  const contentKey = createHash("sha256")
    .update(
      JSON.stringify([input.entryPath, input.typePath, input.manifest, files]),
    )
    .digest("hex");
  const full = buildWikiModel({
    contentKey,
    manifest: input.manifest,
    files,
  });
  snapshots.set(contentKey, { ...input, files, full });
  return toLightWikiModel(full);
}

function requireSnapshot(model: WikiModel): WikiSnapshot {
  const snapshot = snapshots.get(model.contentKey);
  if (!snapshot) {
    throw new Error("Wiki content snapshot is unavailable; reload the Bundle.");
  }
  return snapshot;
}

export function updateWikiPage(
  model: WikiModel,
  path: string,
  content: string,
): WikiModel {
  const snapshot = requireSnapshot(model);
  safePath(path);
  if (
    [snapshot.entryPath, snapshot.typePath, ".bundle.yaml"].some((reserved) =>
      pathsConflict(path, reserved),
    )
  ) {
    throw new Error(`Cannot edit Wiki or Bundle metadata as a page: ${path}`);
  }
  if (!Object.hasOwn(snapshot.full.pages, path)) {
    throw new Error(`Wiki page not found: ${path}`);
  }
  const bytes = new TextEncoder().encode(content);
  if (bytes.byteLength > MAX_PAGE_BYTES) {
    throw new Error(
      `Wiki page exceeds ${String(MAX_PAGE_BYTES)} bytes: ${path}`,
    );
  }
  if (decodeUtf8(bytes, path) !== content) {
    throw new Error(`Wiki page must contain valid Unicode: ${path}`);
  }
  return cacheSnapshot({
    manifest: snapshot.manifest,
    files: snapshot.files.map((file) =>
      file.path === path && file.content !== content
        ? { path, content, sizeBytes: bytes.byteLength }
        : file,
    ),
    entryPath: snapshot.entryPath,
    typePath: snapshot.typePath,
  });
}

export async function saveWikiBundle(
  model: WikiModel,
  { bundle, signal }: EditableSaveContext,
): Promise<EditableFilePatch> {
  signal?.throwIfAborted();
  const { full } = requireSnapshot(model);
  const files: Record<string, Uint8Array> = {};
  for (const page of Object.values(full.pages)) {
    const stream = await bundle.readFile(page.path, signal ? { signal } : {});
    const original = await readViewerFile(stream, MAX_PAGE_BYTES, signal);
    if (decodeUtf8(original, page.path) !== page.content) {
      files[page.path] = new TextEncoder().encode(page.content);
    }
  }
  signal?.throwIfAborted();
  return files;
}

export async function loadWikiBundle(
  bundle: ViewerBundleReader,
  options: { readonly signal?: AbortSignal } = {},
): Promise<WikiModel> {
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const readOptions = { signal };

  const entryStream = await bundle.readFile(bundle.manifest.entry, readOptions);
  const entryBytes = await readViewerFile(
    entryStream,
    MAX_MANIFEST_BYTES,
    signal,
  );
  signal.throwIfAborted();

  const rawManifest = parseData(entryBytes, bundle.type.contentType);
  const manifest = parseWikiManifest(rawManifest);

  // Collect all markdown files in the bundle plus any explicit non-markdown
  // attachment paths referenced in manifest.home or manifest.nav.
  const bundleFiles = new Set<string>(bundle.files);
  const pathsToLoad = new Set<string>();

  for (const file of bundle.files) {
    if (file === bundle.manifest.entry) continue;
    if (file.startsWith(".")) continue;
    if (isMarkdownPath(file)) {
      pathsToLoad.add(file);
    }
  }

  const registerReferenced = (rawPath: string): void => {
    const normalized = normalizeWikiPath(rawPath);
    if (bundleFiles.has(normalized)) {
      pathsToLoad.add(normalized);
    }
  };

  registerReferenced(manifest.home);
  for (const group of manifest.nav ?? []) {
    for (const item of group.items) {
      registerReferenced(item.path);
    }
  }

  const sortedPaths = [...pathsToLoad].sort((a, b) => a.localeCompare(b));
  const rawFiles: RawWikiFile[] = [];

  for (const path of sortedPaths) {
    signal.throwIfAborted();
    const stream = await bundle.readFile(path, readOptions);
    const bytes = await readViewerFile(stream, MAX_PAGE_BYTES, signal);
    const content = decodeUtf8(bytes, path);
    rawFiles.push({
      path,
      content,
      sizeBytes: bytes.byteLength,
    });
  }

  return cacheSnapshot({
    manifest,
    files: rawFiles,
    entryPath: bundle.manifest.entry,
    typePath: bundle.manifest.type,
  });
}
