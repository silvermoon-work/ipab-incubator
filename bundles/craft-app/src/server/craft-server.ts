import { Readable } from "node:stream";
import { openBundle } from "@ipab/bundle";
import type { KernelClient } from "@ipab/kernel-client";
import {
  defineWebAppMethod,
  type JsonValue,
  type WebAppResource,
} from "@ipab/web-app-sdk";
import { CID } from "multiformats/cid";
import { extractCarV1Blocks } from "../shared/dag.js";
import { inspectCraft } from "../shared/inspect.js";
import type { CraftInspection, DagReader } from "../shared/types.js";

export interface CraftHostContext extends DagReader {
  readonly appCid: string;
  inspectBundle(
    reference: string,
    options?: { signal?: AbortSignal; swarm?: string },
  ): Promise<{
    cid: string;
    targetCid: string;
    title: string;
    description: string;
    entry: string;
    contentType: string;
    schemaCid: string;
    files: string[];
  }>;
  readFile(
    rootCid: string,
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>>;
}

export function createKernelCraftHostContext(
  client: KernelClient,
  appCid: string,
): CraftHostContext {
  const blockCache = new Map<string, Uint8Array>();

  return {
    appCid,
    async readBlock(cid, options) {
      const cached = blockCache.get(cid);
      if (cached) {
        return cached;
      }
      const download = await client.downloadCar({
        target: { root: cid, path: "/" },
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      const chunks: Uint8Array[] = [];
      for await (const chunk of download.stream) {
        chunks.push(
          chunk instanceof Uint8Array
            ? chunk
            : new Uint8Array(chunk as ArrayBufferLike),
        );
      }
      const combined = Buffer.concat(chunks);
      const { blocks } = extractCarV1Blocks(
        new Uint8Array(
          combined.buffer,
          combined.byteOffset,
          combined.byteLength,
        ),
      );
      for (const [blockCid, bytes] of blocks) {
        blockCache.set(blockCid, bytes);
      }
      const block = blockCache.get(cid);
      if (!block) {
        throw new Error(`Block not found in CAR export: ${cid}`);
      }
      return block;
    },
    async inspectBundle(reference, options) {
      let target: { root: string | null; path: string };
      try {
        CID.parse(reference);
        target = { root: reference, path: "/" };
      } catch {
        target = {
          root: null,
          path: reference.startsWith("/") ? reference : `/${reference}`,
        };
      }
      const inspection = await client.content.inspect(
        { target },
        options?.signal ? { signal: options.signal } : undefined,
      );
      const node = inspection.node;
      if (node.kind === "bundle") {
        return {
          cid: inspection.cid,
          targetCid: inspection.cid,
          title: node.manifest.title,
          description: node.manifest.description,
          entry: node.manifest.entry,
          contentType: node.manifest.type,
          schemaCid: node.tid,
          files: [],
        };
      }
      return {
        cid: inspection.cid,
        targetCid: inspection.cid,
        title: "",
        description: "",
        entry: "",
        contentType: "",
        schemaCid: "",
        files: [],
      };
    },
    async readFile(rootCid, path, options) {
      const download = await client.downloadFile({
        target: {
          root: rootCid,
          path: path.startsWith("/") ? path : `/${path}`,
        },
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      return Readable.toWeb(download.stream) as ReadableStream<Uint8Array>;
    },
  };
}

export async function readTextStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  maxBytes = 512 * 1024,
): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        size += chunk.byteLength;
        if (size > maxBytes) {
          throw new Error(`Text stream exceeds ${maxBytes} bytes`);
        }
        text += decoder.decode(chunk, { stream: true });
      },
    }),
    signal ? { signal } : undefined,
  );
  return text + decoder.decode();
}

export async function loadCraftInspection(
  context: CraftHostContext,
  reference: string,
  signal?: AbortSignal,
): Promise<CraftInspection> {
  const meta = await context.inspectBundle(
    reference,
    signal ? { signal } : undefined,
  );
  return inspectCraft(context, meta.cid, signal);
}

export function createViewerResourceReader(
  reader: DagReader,
  inspection: CraftInspection,
): (
  resourcePath: string,
  options: { signal: AbortSignal },
) => Promise<WebAppResource | null> {
  const allowedViewers = new Map<string, string>();
  for (const level of inspection.blueprint.levels) {
    allowedViewers.set(level.viewer.cid, level.viewer.entry);
  }

  return async (resourcePath, { signal }) => {
    const normalized = resourcePath.replace(/^\/+/u, "");
    if (
      !normalized.startsWith("viewer/") ||
      normalized.includes("..") ||
      normalized.includes("\\")
    ) {
      return null;
    }
    const rest = normalized.slice("viewer/".length);
    const slashIndex = rest.indexOf("/");
    if (slashIndex <= 0) return null;
    const viewerCid = rest.slice(0, slashIndex);
    const filePath = rest.slice(slashIndex + 1);
    const allowedEntry = allowedViewers.get(viewerCid);
    if (!allowedEntry || filePath !== allowedEntry) {
      return null;
    }

    const bundle = await openBundle(CID.parse(viewerCid), {
      resolveCid(cid, options) {
        return reader.readBlock(cid.toV1().toString(), options);
      },
      signal,
    });
    const stream = await bundle.readFile(filePath, { signal });
    return {
      contentType: "text/javascript; charset=utf-8",
      body: stream,
      cacheControl: "public, max-age=31536000, immutable",
    };
  };
}

export function serializeCraftState(inspection: CraftInspection): string {
  return JSON.stringify(inspection)
    .replace(/</gu, "\\u003c")
    .replace(/\u2028/gu, "\\u2028")
    .replace(/\u2029/gu, "\\u2029");
}

export function createCraftMethods(inspection: CraftInspection) {
  return {
    getState: defineWebAppMethod({
      request: {
        parse(value: unknown): null {
          if (value !== null && value !== undefined) {
            throw new Error("getState takes no arguments");
          }
          return null;
        },
      },
      response: {
        parse(value: unknown): JsonValue {
          return value as JsonValue;
        },
      },
      handle() {
        return JSON.parse(JSON.stringify(inspection)) as JsonValue;
      },
    }),
  };
}
