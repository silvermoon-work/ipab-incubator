import { createHash } from "node:crypto";
import { parseData, safePath } from "@ipab/bundle/data";
import { readViewerFile, type ViewerBundleReader } from "@ipab/viewer-sdk";
import {
  normalizeDocPath,
  parseArenaData,
  type ArenaModel,
  type ProposalCandidateRef,
  type ProposalDocument,
} from "../shared/model.js";

const MAX_ENTRY_BYTES = 1024 * 1024;
export const MAX_DOC_BYTES = 2 * 1024 * 1024;

interface ArenaSnapshot {
  readonly docs: Readonly<Record<string, ProposalDocument>>;
}

const snapshots = new Map<string, ArenaSnapshot>();

function decodeUtf8(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch (cause) {
    throw new Error(`Arena document must be valid UTF-8: ${path}`, { cause });
  }
}

export function getProposalDocument(
  model: ArenaModel,
  rawPath: string,
): ProposalDocument {
  const snapshot = snapshots.get(model.contentKey);
  if (!snapshot) {
    throw new Error(
      "Arena document snapshot is unavailable; reload the Bundle.",
    );
  }
  const normalized = normalizeDocPath(rawPath);
  const doc = snapshot.docs[normalized];
  if (!doc) {
    throw new Error(`Arena document not found: ${rawPath}`);
  }
  return doc;
}

export async function loadArenaBundle(
  bundle: ViewerBundleReader,
  options: { readonly signal?: AbortSignal } = {},
): Promise<ArenaModel> {
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const readOptions = { signal };

  const entryStream = await bundle.readFile(bundle.manifest.entry, readOptions);
  const entryBytes = await readViewerFile(entryStream, MAX_ENTRY_BYTES, signal);
  signal.throwIfAborted();

  const rawEntry = parseData(entryBytes, bundle.type.contentType);
  const data = parseArenaData(rawEntry);

  const reqPath = normalizeDocPath(data.requirementsPath);
  safePath(reqPath);

  const refsByDocPath = new Map<string, ProposalCandidateRef[]>();
  const docPaths = new Set<string>([reqPath]);

  for (const round of data.rounds) {
    for (const candidate of round.candidates) {
      const normalized = normalizeDocPath(candidate.docPath);
      safePath(normalized);
      docPaths.add(normalized);
      const list = refsByDocPath.get(normalized) ?? [];
      list.push({
        roundId: round.id,
        roundTitle: round.title,
        blindId: candidate.blindId,
        id: candidate.id,
        label: candidate.label,
        ...(candidate.isAnchor !== undefined
          ? { isAnchor: candidate.isAnchor }
          : {}),
      });
      refsByDocPath.set(normalized, list);
    }
  }

  const bundleFiles = new Set<string>(bundle.files);
  const sortedPaths = [...docPaths].sort((a, b) => a.localeCompare(b));
  const docs: Record<string, ProposalDocument> = {};
  const hash = createHash("sha256").update(entryBytes);

  for (const docPath of sortedPaths) {
    signal.throwIfAborted();
    if (!bundleFiles.has(docPath)) {
      throw new Error(
        `Referenced arena document is missing from Bundle: ${docPath}`,
      );
    }
    const stream = await bundle.readFile(docPath, readOptions);
    const bytes = await readViewerFile(stream, MAX_DOC_BYTES, signal);
    const content = decodeUtf8(bytes, docPath);
    hash.update(docPath).update(bytes);

    const candidates = refsByDocPath.get(docPath) ?? [];
    const isRequirements = docPath === reqPath;
    const title = isRequirements
      ? "Requirements Specification"
      : (candidates[0]?.label ?? docPath);

    docs[docPath] = {
      docPath,
      title,
      kind: isRequirements ? "requirements" : "proposal",
      bytes: bytes.byteLength,
      content,
      candidates,
    };
  }

  const contentKey = hash.digest("hex");
  snapshots.set(contentKey, { docs });

  return {
    contentKey,
    data,
    availableDocs: sortedPaths,
  };
}
