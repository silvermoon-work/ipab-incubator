import {
  detectSafeThumbnailMime,
  normalizeBundlePreview,
  safePath,
  validateBundleSnapshotPath,
  validateBundleThumbnailPath,
  validateSnapshotBytes,
  type BundlePreviewMetadata,
  type BundlePreviewSnapshot,
} from "@ipab/bundle/data";
import {
  readOpenFile,
  type BundleCodec,
  type BundleTypeDefinition,
  type OpenFilePatch,
  type OpenSavePatch,
} from "@ipab/open-sdk/editor";
import {
  assertValidUmlDocument,
  parseUmlDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import {
  renderDocumentPreviewSnapshots,
  renderDocumentPreviewThumbnail,
} from "@ipab/uml-core/render";
import typeDefinition from "../schemas/uml-studio.json" with { type: "json" };

export const MAX_UML_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const DEFAULT_UML_PREVIEW_PATH = ".bundle-preview.yaml";
export const DEFAULT_UML_PREVIEW_DIR = "preview";
export const FALLBACK_UML_PREVIEW_DIR = "uml-preview";
export const DEFAULT_UML_THUMBNAIL_PATH = `${DEFAULT_UML_PREVIEW_DIR}/thumbnail.png`;
const MAX_PREVIEW_TITLE_LENGTH = 200;
const MAX_PREVIEW_DESCRIPTION_LENGTH = 1000;

export const umlStudioType: BundleTypeDefinition = typeDefinition;

function truncatePreviewText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

function pathsConflict(a: string, b: string): boolean {
  const lowerA = a.toLowerCase();
  const lowerB = b.toLowerCase();
  return (
    lowerA === lowerB ||
    lowerA.startsWith(`${lowerB}/`) ||
    lowerB.startsWith(`${lowerA}/`)
  );
}

function resolvePreviewAssetDir(
  previewPath: string,
  forbiddenPaths: readonly string[],
): string {
  const blocked = [previewPath, ...forbiddenPaths];
  if (!blocked.some((path) => pathsConflict(DEFAULT_UML_PREVIEW_DIR, path))) {
    return DEFAULT_UML_PREVIEW_DIR;
  }
  return FALLBACK_UML_PREVIEW_DIR;
}

function encodePreviewManifestYaml(preview: BundlePreviewMetadata): Uint8Array {
  const lines: string[] = [];
  if (preview.title !== undefined) {
    lines.push(`title: ${JSON.stringify(preview.title)}`);
  }
  if (preview.description !== undefined) {
    lines.push(`description: ${JSON.stringify(preview.description)}`);
  }
  if (preview.layout !== undefined) {
    lines.push(`layout: ${preview.layout}`);
  }
  if (preview.thumbnail !== undefined) {
    lines.push(
      "thumbnail:",
      `  path: ${JSON.stringify(preview.thumbnail.path)}`,
      `  alt: ${JSON.stringify(preview.thumbnail.alt)}`,
      `  width: ${String(preview.thumbnail.width)}`,
      `  height: ${String(preview.thumbnail.height)}`,
    );
  }
  if (preview.snapshots !== undefined && preview.snapshots.length > 0) {
    lines.push("snapshots:");
    for (const snap of preview.snapshots) {
      lines.push(
        `  - id: ${JSON.stringify(snap.id)}`,
        `    path: ${JSON.stringify(snap.path)}`,
        `    title: ${JSON.stringify(snap.title)}`,
        `    alt: ${JSON.stringify(snap.alt)}`,
        `    width: ${String(snap.width)}`,
        `    height: ${String(snap.height)}`,
      );
    }
  }
  return new TextEncoder().encode(`${lines.join("\n")}\n`);
}

function summarizeUmlDescription(doc: UmlDocument): string {
  const explicit = doc.description?.trim();
  if (explicit) {
    return truncatePreviewText(explicit, MAX_PREVIEW_DESCRIPTION_LENGTH);
  }
  if (doc.views.length === 0) {
    return "Empty UML Studio document";
  }
  const kinds = [...new Set(doc.views.map((view) => view.kind))].join(", ");
  return `${String(doc.views.length)} UML ${doc.views.length === 1 ? "diagram" : "diagrams"} (${kinds})`;
}

export async function buildUmlCardPreviewPatch(
  doc: UmlDocument,
  options: {
    readonly previewPath?: string;
    readonly forbiddenThumbnailPaths?: readonly string[];
    readonly signal?: AbortSignal;
  } = {},
): Promise<OpenFilePatch> {
  options.signal?.throwIfAborted();
  const previewPath = safePath(options.previewPath ?? DEFAULT_UML_PREVIEW_PATH);
  const [thumbnail, renderedSnapshots] = await Promise.all([
    renderDocumentPreviewThumbnail(doc),
    renderDocumentPreviewSnapshots(doc),
  ]);
  options.signal?.throwIfAborted();

  const rawTitle = doc.title.trim();
  const title = rawTitle
    ? truncatePreviewText(rawTitle, MAX_PREVIEW_TITLE_LENGTH)
    : undefined;
  const description = summarizeUmlDescription(doc);

  if (thumbnail === null) {
    const normalized = normalizeBundlePreview({
      ...(title !== undefined ? { title } : {}),
      description,
      layout: "compact",
    });
    return Object.freeze({
      [previewPath]: encodePreviewManifestYaml(normalized),
    });
  }

  const assetDir = resolvePreviewAssetDir(
    previewPath,
    options.forbiddenThumbnailPaths ?? [],
  );
  const thumbnailPath = validateBundleThumbnailPath(
    `${assetDir}/thumbnail.png`,
  );
  detectSafeThumbnailMime(thumbnail.png, thumbnailPath);

  const patch: Record<string, Uint8Array> = {
    [thumbnailPath]: new Uint8Array(thumbnail.png),
  };

  const snapshotEntries: BundlePreviewSnapshot[] = [];
  for (const snap of renderedSnapshots) {
    const snapPath = validateBundleSnapshotPath(
      `${assetDir}/snapshots/${snap.id}.${snap.extension}`,
    );
    validateSnapshotBytes(snap.bytes, snapPath);
    snapshotEntries.push({
      id: snap.id,
      path: snapPath,
      title: snap.title,
      alt: snap.alt,
      width: snap.width,
      height: snap.height,
    });
    patch[snapPath] = new Uint8Array(snap.bytes);
  }

  const normalized = normalizeBundlePreview({
    ...(title !== undefined ? { title } : {}),
    description,
    layout: "large",
    thumbnail: {
      path: thumbnailPath,
      alt: thumbnail.alt,
      width: thumbnail.width,
      height: thumbnail.height,
    },
    ...(snapshotEntries.length > 0 ? { snapshots: snapshotEntries } : {}),
  });

  patch[previewPath] = encodePreviewManifestYaml(normalized);
  return Object.freeze(patch);
}

export const umlEditorCodec: BundleCodec<UmlDocument, OpenSavePatch> = {
  type: umlStudioType,
  async load(bundle, { signal }) {
    const stream = await bundle.readFile(
      bundle.manifest.entry,
      signal ? { signal } : {},
    );
    const bytes = await readOpenFile(stream, MAX_UML_DOCUMENT_BYTES, signal);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const raw: unknown = JSON.parse(text);
    const parsed = parseUmlDocument(raw);
    return assertValidUmlDocument(parsed);
  },
  async save(model, { bundle, signal }) {
    signal?.throwIfAborted();
    const validated = assertValidUmlDocument(parseUmlDocument(model));
    const bytes = new TextEncoder().encode(
      `${JSON.stringify(validated, null, 2)}\n`,
    );
    if (bytes.length > MAX_UML_DOCUMENT_BYTES) {
      throw new Error(
        `Encoded UML document exceeds ${String(MAX_UML_DOCUMENT_BYTES)} bytes.`,
      );
    }
    const targetPreviewPath =
      bundle.manifest.preview ?? DEFAULT_UML_PREVIEW_PATH;
    const previewPatch = await buildUmlCardPreviewPatch(validated, {
      previewPath: targetPreviewPath,
      forbiddenThumbnailPaths: [bundle.manifest.entry, bundle.manifest.type],
      ...(signal ? { signal } : {}),
    });
    const files: OpenFilePatch = {
      [bundle.manifest.entry]: bytes,
      ...previewPatch,
    };
    return bundle.manifest.preview === undefined
      ? { files, previewPath: targetPreviewPath }
      : { files };
  },
};
