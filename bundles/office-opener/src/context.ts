import { Readable } from "node:stream";
import type { KernelClient } from "@ipab/kernel-client";

export interface BundleInspection {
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
    reference: string,
    options?: { signal?: AbortSignal; swarm?: string },
  ): Promise<BundleInspection>;
  readFile(
    cid: string,
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>>;
}

function normalizeKernelPath(path: string): string {
  const trimmed = path.replace(/^\/+/, "");
  return trimmed.length === 0 ? "/" : `/${trimmed}`;
}

export function createKernelAppContext(client: KernelClient): AppContext {
  return {
    async inspectBundle(reference, options) {
      const isSwarmPath =
        reference.startsWith("ipab://") || reference.startsWith("/");
      const target = isSwarmPath
        ? {
            root: null,
            path: normalizeKernelPath(
              reference.startsWith("ipab://")
                ? reference.slice("ipab://".length).replace(/^[^/]*\//, "")
                : reference,
            ),
          }
        : { root: reference, path: "/" };
      const inspected = await client.content.inspect(
        { target },
        options?.signal ? { signal: options.signal } : undefined,
      );
      if (inspected.node.kind !== "bundle") {
        throw new Error(
          `Expected a Bundle at ${reference}, got ${inspected.node.kind}.`,
        );
      }
      const { manifest, tid } = inspected.node;
      return {
        targetCid: inspected.cid,
        cid: inspected.cid,
        title: manifest.title,
        description: manifest.description,
        entry: manifest.entry,
        contentType: manifest.type,
        schemaCid: tid,
        files: [manifest.entry],
      };
    },
    async readFile(cid, path, options) {
      const download = await client.downloadFile({
        target: { root: cid, path: normalizeKernelPath(path) },
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      return Readable.toWeb(download.stream) as ReadableStream<Uint8Array>;
    },
  };
}
