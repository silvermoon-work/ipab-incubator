import {
  createCardPreviewPatch,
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
import { renderDocumentPreviewThumbnail } from "@ipab/uml-core/render";
import typeDefinition from "../schemas/uml-studio.json" with { type: "json" };

export const MAX_UML_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const DEFAULT_UML_PREVIEW_PATH = ".bundle-preview.yaml";
export const DEFAULT_UML_THUMBNAIL_PATH = "preview/thumbnail.png";
const FALLBACK_UML_THUMBNAIL_PATH = "uml-preview/thumbnail.png";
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

function resolveThumbnailPath(
  previewPath: string,
  forbiddenPaths: readonly string[],
): string {
  const blocked = [previewPath, ...forbiddenPaths];
  if (
    !blocked.some((path) => pathsConflict(DEFAULT_UML_THUMBNAIL_PATH, path))
  ) {
    return DEFAULT_UML_THUMBNAIL_PATH;
  }
  return FALLBACK_UML_THUMBNAIL_PATH;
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
  const previewPath = options.previewPath ?? DEFAULT_UML_PREVIEW_PATH;
  const thumbnail = await renderDocumentPreviewThumbnail(doc);
  options.signal?.throwIfAborted();

  const rawTitle = doc.title.trim();
  const title = rawTitle
    ? truncatePreviewText(rawTitle, MAX_PREVIEW_TITLE_LENGTH)
    : undefined;
  const description = summarizeUmlDescription(doc);

  if (thumbnail === null) {
    return createCardPreviewPatch({
      previewPath,
      preview: {
        ...(title !== undefined ? { title } : {}),
        description,
        layout: "compact",
      },
    });
  }

  const thumbnailPath = resolveThumbnailPath(
    previewPath,
    options.forbiddenThumbnailPaths ?? [],
  );

  return createCardPreviewPatch({
    previewPath,
    preview: {
      ...(title !== undefined ? { title } : {}),
      description,
      layout: "large",
      thumbnail: {
        path: thumbnailPath,
        alt: thumbnail.alt,
        width: thumbnail.width,
        height: thumbnail.height,
      },
    },
    thumbnailBytes: thumbnail.png,
  });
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
