import { openBundle } from "@ipab/bundle";
import {
  defineWebAppMethod,
  type JsonValue,
  type WebAppResource,
} from "@ipab/web-app-sdk";
import { CID } from "multiformats/cid";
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
