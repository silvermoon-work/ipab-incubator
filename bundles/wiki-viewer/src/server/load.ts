import { parseData } from "@ipab/bundle/data";
import { readViewerFile, type ViewerBundleReader } from "@ipab/viewer-sdk";
import {
  parseWikiManifest,
  type WikiFullModel,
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
const MAX_PAGE_BYTES = 2 * 1024 * 1024;

// Keep full page bodies in server memory only; `session_state` transmits the
// lightweight `WikiModel` (~25 KB) so large wikis never exceed the 1 MiB IPC frame limit.
const fullWikiByModel = new WeakMap<WikiModel, WikiFullModel>();
const fullWikiByCid = new Map<string, WikiFullModel>();

export function getFullWikiModel(model: WikiModel): WikiFullModel {
  const existing = fullWikiByModel.get(model) ?? fullWikiByCid.get(model.cid);
  if (existing) return existing;
  return {
    cid: model.cid,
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
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new Error(`Wiki file must be valid UTF-8: ${path}`, { cause });
  }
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

  const full = buildWikiModel({
    cid: bundle.cid,
    manifest,
    files: rawFiles,
  });
  const light = toLightWikiModel(full);
  fullWikiByModel.set(light, full);
  fullWikiByCid.set(full.cid, full);
  return light;
}
