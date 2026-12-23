import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { importer } from "ipfs-unixfs-importer";
import { fixedSize } from "ipfs-unixfs-importer/chunker";
import { balanced } from "ipfs-unixfs-importer/layout";
import { EvalError, EXIT_USAGE } from "./errors.js";

const PMO_UNIXFS_OPTIONS = {
  cidVersion: 1 as const,
  rawLeaves: true,
  reduceSingleLeafToSelf: false,
  shardSplitThresholdBytes: 262_144,
  shardSplitStrategy: "block-bytes" as const,
  shardFanoutBits: 8,
  fileImportConcurrency: 1,
  blockWriteConcurrency: 1,
  chunker: fixedSize({ chunkSize: 262_144 }),
  layout: balanced({ maxChildrenPerNode: 174 }),
};

interface MemoryBlockstore {
  put(
    cid: { toV1(): { toString(): string } },
    value: Uint8Array | AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  ): Promise<unknown>;
  get(cid: { toV1(): { toString(): string } }): Promise<Uint8Array>;
}

function createMemoryBlockstore(): MemoryBlockstore {
  const blocks = new Map<string, Uint8Array>();
  return {
    async put(cid, value) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      const iterable = value instanceof Uint8Array ? [value] : value;
      for await (const part of iterable) {
        chunks.push(part);
        total += part.length;
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        bytes.set(part, offset);
        offset += part.length;
      }
      blocks.set(cid.toV1().toString(), bytes);
      return cid;
    },
    get(cid) {
      const bytes = blocks.get(cid.toV1().toString());
      if (!bytes) {
        return Promise.reject(
          new Error(`Missing block ${cid.toV1().toString()}`),
        );
      }
      return Promise.resolve(bytes);
    },
  };
}

export async function computeBundleCidFromFiles(
  files: ReadonlyMap<string, Uint8Array>,
): Promise<string> {
  const encoded = await encodeBundleCar(memoryTree(files));
  try {
    return encoded.cid.toString();
  } finally {
    await encoded.close();
  }
}

export async function computePmoBytesCid(bytes: Uint8Array): Promise<string> {
  const blockstore = createMemoryBlockstore();
  let root: { toV1(): { toString(): string } } | undefined;
  for await (const entry of importer(
    [{ content: bytes }],
    blockstore as never,
    {
      ...PMO_UNIXFS_OPTIONS,
      wrapWithDirectory: false,
    },
  )) {
    root = entry.cid;
  }
  if (!root) {
    throw new EvalError(
      "CID_ERROR",
      "Failed to compute PMO UnixFS CID for content.",
      EXIT_USAGE,
    );
  }
  return root.toV1().toString();
}

export async function computePmoFileCid(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  return computePmoBytesCid(bytes);
}

interface UnixfsCandidate {
  path: string;
  content?: AsyncGenerator<Uint8Array>;
}

async function collectPmoEntries(
  rootDir: string,
  relDir: string,
  out: UnixfsCandidate[],
): Promise<void> {
  const fullDir = relDir ? join(rootDir, relDir) : rootDir;
  const entries = await readdir(fullDir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === ".DS_Store") continue;
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    const fullPath = join(fullDir, entry.name);
    if (entry.isDirectory()) {
      out.push({ path: relPath });
      await collectPmoEntries(rootDir, relPath, out);
    } else if (entry.isFile()) {
      out.push({
        path: relPath,
        content: (async function* () {
          yield await readFile(fullPath);
        })(),
      });
    }
  }
}

export async function computePmoDirectoryCid(dirPath: string): Promise<string> {
  const candidates: UnixfsCandidate[] = [];
  await collectPmoEntries(dirPath, "", candidates);
  if (candidates.length === 0) {
    throw new EvalError(
      "CID_ERROR",
      `Cannot compute PMO UnixFS CID for empty directory: ${dirPath}`,
      EXIT_USAGE,
    );
  }
  candidates.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const blockstore = createMemoryBlockstore();
  let root: { toV1(): { toString(): string } } | undefined;
  for await (const entry of importer(candidates, blockstore as never, {
    ...PMO_UNIXFS_OPTIONS,
    wrapWithDirectory: true,
  })) {
    root = entry.cid;
  }
  if (!root) {
    throw new EvalError(
      "CID_ERROR",
      `Failed to compute PMO UnixFS CID for directory: ${dirPath}`,
      EXIT_USAGE,
    );
  }
  return root.toV1().toString();
}
