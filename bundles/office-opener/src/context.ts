import { Readable } from "node:stream";
import type { KernelClient } from "@ipab/kernel-client";

export interface BundleInspection {
  rootCid: string;
  targetCid: string;
  cid: string;
  title: string;
  description: string;
  entry: string;
  contentType: string;
  schemaCid: string;
  files: string[];
  swarm?: string;
}

export interface AppContext {
  inspectBundle(
    cid: string,
    options?: { signal?: AbortSignal },
  ): Promise<BundleInspection>;
  readFile(
    cid: string,
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>>;
}

export function normalizeEntryPath(entry: string): string {
  if (entry.length === 0 || entry.includes("\0") || entry.includes("\\")) {
    throw new Error(`Invalid bundle entry path: ${entry}`);
  }
  const trimmed = entry.replace(/^\/+/, "");
  if (trimmed.length === 0) {
    throw new Error(`Invalid bundle entry path: ${entry}`);
  }
  const segments = trimmed.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new Error(`Invalid bundle entry path: ${entry}`);
  }
  return `/${segments.join("/")}`;
}

export function createKernelAppContext(client: KernelClient): AppContext {
  return {
    async inspectBundle(cid, options) {
      const inspected = await client.content.inspect(
        { target: { root: cid, path: "/" } },
        options?.signal ? { signal: options.signal } : undefined,
      );
      if (inspected.rootCid !== cid || inspected.cid !== cid) {
        throw new Error("Office Opener requires one exact content Bundle CID.");
      }
      if (inspected.node.kind !== "bundle") {
        throw new Error(
          `Expected a Bundle at ${cid}, got ${inspected.node.kind}.`,
        );
      }
      const { manifest, tid } = inspected.node;
      const entry = normalizeEntryPath(manifest.entry);
      return {
        rootCid: inspected.rootCid,
        targetCid: inspected.cid,
        cid: inspected.cid,
        title: manifest.title,
        description: manifest.description,
        entry,
        contentType: manifest.type,
        schemaCid: tid,
        files: [entry],
      };
    },
    async readFile(cid, path, options) {
      const normalizedPath = normalizeEntryPath(path);
      const download = await client.downloadFile({
        target: { root: cid, path: normalizedPath },
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      return Readable.toWeb(download.stream) as ReadableStream<Uint8Array>;
    },
  };
}
