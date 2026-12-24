import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { runKernelApp, type KernelApp } from "@ipab/app-sdk";
import {
  encodeSchema,
  parseBundleManifest,
  parseBundleType,
  safePath,
} from "@ipab/bundle";
import type { KernelClient } from "@ipab/kernel-client";
import {
  createMcpAppServer,
  createMcpKernelApp,
  type McpAppToolBinding,
  type ReadAppAsset,
} from "@ipab/mcp-apps-sdk";
import {
  assertExactBundleCid,
  parseViewerInput,
  readViewerFile,
  supportedTypes,
  type SetCitationsInput,
  type ViewerBundleLoader,
  type ViewerBundleReader,
  type ViewerCitationDirectiveItem,
  type ViewerCitationsDirective,
  type ViewerCodec,
  type ViewerDefinition,
  type ViewerSessionMeta,
  type ViewerSessionState,
} from "@ipab/viewer-sdk";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export type EditableFilePatch = Record<string, Uint8Array | null>;

export interface EditableSchema<T> {
  parse(value: unknown): T;
}

export interface EditableCodec<Model> extends ViewerCodec<Model> {
  save?(
    model: Readonly<Model>,
    context: { bundle: ViewerBundleReader; signal?: AbortSignal },
  ): EditableFilePatch | Promise<EditableFilePatch>;
}

export interface EditableOperator<Model, Input = unknown> {
  readonly description: string;
  readonly input: EditableSchema<Input>;
  readonly apply: {
    bivarianceHack(
      previous: Readonly<Model>,
      input: Input,
    ): { model: Model } | Promise<{ model: Model }>;
  }["bivarianceHack"];
}

export interface EditableViewerDefinition<
  Model,
> extends ViewerDefinition<Model> {
  readonly codecs: readonly [EditableCodec<Model>, ...EditableCodec<Model>[]];
  readonly operators?: Readonly<
    Record<string, EditableOperator<Model, unknown>>
  >;
}

export interface EditableViewerStorage extends ViewerBundleLoader {
  save(options: {
    baseBundle: ViewerBundleReader;
    files: EditableFilePatch;
    signal?: AbortSignal;
  }): Promise<string>;
}

export type EditableSaveResult =
  | {
      readonly status: "saved";
      readonly bundleCid: string;
      readonly revision: number;
    }
  | {
      readonly status: "unchanged";
      readonly bundleCid: string;
      readonly revision: number;
    };

export interface EditableViewerSession<Model> {
  readonly viewer: EditableViewerDefinition<Model>;
  readonly bundle: ViewerBundleReader;
  readonly model: Readonly<Model>;
  readonly bundleCid: string;
  readonly revision: number;
  readonly dirty: boolean;
  readonly status: "open" | "closing" | "closed";
  state(): ViewerSessionState<Model>;
  subscribe(listener: (state: ViewerSessionState<Model>) => void): () => void;
  query(
    name: string,
    input?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<CallToolResult>;
  apply(
    name: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<{ revision: number; bundleCid: string }>;
  save(signal?: AbortSignal): Promise<EditableSaveResult>;
  loadBundle(
    bundleCid: string,
    options?: { force?: boolean; signal?: AbortSignal },
  ): Promise<{ revision: number; bundleCid: string }>;
  setCitations(input: SetCitationsInput): ViewerSessionState<Model>;
  close(): Promise<void>;
}

const MAX_SAVE_FILE_BYTES = 64 * 1024 * 1024;
const MAX_TRAVERSAL_DEPTH = 32;
const MAX_TRAVERSAL_ENTRIES = 10_000;
const LIST_PAGE_LIMIT = 256;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_TYPE_BYTES = 1024 * 1024;
const VIEW_ASSET_DIR = "resources/mcp";
const emptyInputSchema = z.object({}).strict();
const uiAssetChunkInputSchema = z
  .object({
    part: z.number().int().min(0),
  })
  .strict();
const loadBundleInputSchema = z
  .object({
    bundleCid: z.string().min(1),
    force: z.boolean().optional(),
  })
  .strict();

const setCitationsInputSchema = z
  .object({
    citations: z
      .array(
        z
          .object({
            locator: z.string().min(1),
            ref: z.number().int().positive().optional(),
            label: z.string().min(1).optional(),
            kind: z.string().min(1).optional(),
            excerpt: z.string().min(1).optional(),
            region: z
              .object({
                x: z.number().finite(),
                y: z.number().finite(),
                width: z.number().finite().positive(),
                height: z.number().finite().positive(),
                unit: z.enum(["ratio", "px"]).optional(),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    panelOpen: z.boolean().optional(),
    picking: z.boolean().optional(),
    focus: z.union([z.string().min(1), z.number().int().positive()]).optional(),
    scroll: z.boolean().optional(),
  })
  .strict();

async function listKernelBundleFiles(
  client: KernelClient,
  cid: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const files: string[] = [];
  let visitedEntries = 0;

  async function walk(
    dirPath: string | undefined,
    depth: number,
  ): Promise<void> {
    signal?.throwIfAborted();
    if (depth > MAX_TRAVERSAL_DEPTH) {
      throw new Error(
        `Bundle directory depth exceeds limit of ${String(MAX_TRAVERSAL_DEPTH)}`,
      );
    }
    const targetPath = dirPath === undefined ? "/" : `/${dirPath}`;
    let after: string | null = null;
    for (;;) {
      signal?.throwIfAborted();
      const page = await client.content.list(
        {
          target: { root: cid, path: targetPath },
          after,
          limit: LIST_PAGE_LIMIT,
        },
        signal ? { signal } : undefined,
      );
      for (const entry of page.entries) {
        signal?.throwIfAborted();
        visitedEntries += 1;
        if (visitedEntries > MAX_TRAVERSAL_ENTRIES) {
          throw new Error(
            `Bundle directory traversal exceeds limit of ${String(MAX_TRAVERSAL_ENTRIES)} entries`,
          );
        }
        const relativePath =
          dirPath === undefined ? entry.name : `${dirPath}/${entry.name}`;
        const validatedPath = safePath(relativePath);
        if (entry.kind === "file" || entry.kind === "block") {
          files.push(validatedPath);
        } else {
          await walk(validatedPath, depth + 1);
        }
      }
      if (page.next === null) break;
      after = page.next;
    }
  }

  await walk(undefined, 0);
  files.sort();
  return files;
}

async function openKernelBundle(
  client: KernelClient,
  cid: string,
  options: { readonly signal?: AbortSignal } = {},
): Promise<ViewerBundleReader> {
  const normalizedCid = assertExactBundleCid(cid);
  options.signal?.throwIfAborted();
  const callOpts = options.signal ? { signal: options.signal } : undefined;

  const inspection = await client.content.inspect(
    { target: { root: normalizedCid, path: "/" } },
    callOpts,
  );
  // ipab-kernel@0.3.x reports raw-leaf UnixFS v1 bundles as directory + invalidManifest.
  if (
    inspection.node.kind !== "bundle" &&
    !(inspection.node.kind === "directory" && inspection.node.invalidManifest)
  ) {
    throw new Error(
      `Expected a bundle at ${normalizedCid}, got ${inspection.node.kind}`,
    );
  }

  const files = await listKernelBundleFiles(
    client,
    normalizedCid,
    options.signal,
  );
  const fileSet = new Set(files);

  const readFile = async (
    path: string,
    readOptions: { readonly signal?: AbortSignal } = {},
  ): Promise<ReadableStream<Uint8Array>> => {
    readOptions.signal?.throwIfAborted();
    const validated = safePath(path);
    if (!fileSet.has(validated)) {
      throw new Error(`Bundle file "${validated}" not found`);
    }
    const download = await client.downloadFile({
      target: { root: normalizedCid, path: `/${validated}` },
      ...(readOptions.signal ? { signal: readOptions.signal } : {}),
    });
    return Readable.toWeb(download.stream) as ReadableStream<Uint8Array>;
  };

  const manifest = parseBundleManifest(
    await readViewerFile(
      await readFile(".bundle.yaml", options),
      MAX_MANIFEST_BYTES,
      options.signal,
    ),
  );
  if (!fileSet.has(safePath(manifest.entry))) {
    throw new Error(`Bundle entry "${manifest.entry}" not found`);
  }
  if (
    manifest.preview !== undefined &&
    !fileSet.has(safePath(manifest.preview))
  ) {
    throw new Error(`Bundle preview "${manifest.preview}" not found`);
  }

  const type = parseBundleType(
    await readViewerFile(
      await readFile(manifest.type, options),
      MAX_TYPE_BYTES,
      options.signal,
    ),
  );
  const typeCid = (await encodeSchema(type)).cid.toV1().toString();
  if (inspection.node.kind === "bundle" && typeCid !== inspection.node.tid) {
    throw new Error(
      `Bundle type CID mismatch: schema evaluated to ${typeCid} but kernel reported ${inspection.node.tid}`,
    );
  }

  return {
    cid: normalizedCid,
    manifest,
    type,
    typeCid,
    files: Object.freeze([...files]),
    readFile,
  };
}

export function createKernelEditableStorage(
  client: KernelClient,
): EditableViewerStorage {
  return {
    open(cid, options) {
      return openKernelBundle(client, cid, options);
    },
    async save({ baseBundle, files, signal }) {
      signal?.throwIfAborted();
      const nextFiles: Record<string, Uint8Array> = {};
      for (const path of baseBundle.files) {
        signal?.throwIfAborted();
        if (Object.hasOwn(files, path)) continue;
        const stream = await baseBundle.readFile(
          path,
          signal ? { signal } : {},
        );
        nextFiles[path] = await readViewerFile(
          stream,
          MAX_SAVE_FILE_BYTES,
          signal,
        );
      }
      for (const [path, bytes] of Object.entries(files)) {
        if (bytes !== null) nextFiles[path] = bytes;
      }
      const callOpts = signal ? { signal } : undefined;
      const prefix = `/_saves/${randomUUID()}`;
      const changes: Array<{
        kind: "bind";
        path: string;
        cid: string;
        expect: { kind: "any" };
      }> = [];
      for (const [relPath, bytes] of Object.entries(nextFiles)) {
        signal?.throwIfAborted();
        const uploaded = await client.uploadFile(bytes, callOpts);
        changes.push({
          kind: "bind",
          path: `${prefix}/${relPath}`,
          cid: uploaded.cid,
          expect: { kind: "any" },
        });
      }
      const committed = await client.content.commit(
        { expectedHead: null, changes },
        callOpts,
      );
      const inspected = await client.content.inspect(
        { target: { root: committed.headCid, path: prefix } },
        callOpts,
      );
      return inspected.cid;
    },
  };
}

async function resolveCodec<Model>(
  viewer: EditableViewerDefinition<Model>,
  typeCid: string,
): Promise<EditableCodec<Model>> {
  const supported = await supportedTypes(viewer);
  const index = supported.findIndex((entry) => entry.typeCid === typeCid);
  if (index === -1) {
    throw new Error(
      `Unsupported bundle type CID "${typeCid}" for viewer "${viewer.name}"`,
    );
  }
  return viewer.codecs[index]!;
}

export async function createEditableViewerSession<Model>(options: {
  viewer: EditableViewerDefinition<Model>;
  bundleCid: string;
  storage: EditableViewerStorage;
  signal?: AbortSignal;
}): Promise<EditableViewerSession<Model>> {
  const { viewer, storage } = options;
  let bundleCid = assertExactBundleCid(options.bundleCid);
  options.signal?.throwIfAborted();
  let bundle = await storage.open(
    bundleCid,
    options.signal ? { signal: options.signal } : undefined,
  );
  let codec = await resolveCodec(viewer, bundle.typeCid);
  let model = structuredClone(
    viewer.model.parse(
      await codec.load(
        bundle,
        options.signal ? { signal: options.signal } : {},
      ),
    ),
  );
  const sessionId = randomUUID();
  let revision = 0;
  let dirty = false;
  let status: "open" | "closing" | "closed" = "open";
  let citations: ViewerCitationsDirective | null = null;
  let citationsSeq = 0;
  let mutationChain: Promise<void> = Promise.resolve();
  const listeners = new Set<(state: ViewerSessionState<Model>) => void>();

  function snapshot(): ViewerSessionState<Model> {
    const meta: ViewerSessionMeta = {
      revision,
      bundleCid,
      readOnly: true,
      status,
      bundle: {
        cid: bundle.cid,
        typeCid: bundle.typeCid,
        title: bundle.manifest.title,
        description: bundle.manifest.description,
      },
      citations: citations ? structuredClone(citations) : null,
    };
    return { model: structuredClone(model), meta };
  }

  function notify() {
    const next = snapshot();
    for (const listener of [...listeners]) {
      listener(structuredClone(next));
    }
  }

  function assertOpen() {
    if (status !== "open") {
      throw new Error(`Viewer session is ${status}`);
    }
  }

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = mutationChain.then(fn, fn);
    mutationChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return {
    viewer,
    get bundle() {
      return bundle;
    },
    get model() {
      return structuredClone(model);
    },
    get bundleCid() {
      return bundleCid;
    },
    get revision() {
      return revision;
    },
    get dirty() {
      return dirty;
    },
    get status() {
      return status;
    },
    state: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async query(name, input = {}, signal) {
      assertOpen();
      const queryDef = viewer.queries?.[name];
      if (!queryDef) throw new Error(`Unknown query: ${name}`);
      const parsed: unknown = queryDef.input.parse(input);
      return await queryDef.execute(structuredClone(model), parsed, {
        sessionId,
        revision,
        signal: signal ?? new AbortController().signal,
      });
    },
    apply(name, input, signal) {
      return serialize(async () => {
        assertOpen();
        signal?.throwIfAborted();
        const op = viewer.operators?.[name];
        if (!op) throw new Error(`Unknown operator: ${name}`);
        const parsed = op.input.parse(input);
        const result = await op.apply(structuredClone(model), parsed);
        model = structuredClone(viewer.model.parse(result.model));
        revision += 1;
        dirty = true;
        notify();
        return { revision, bundleCid };
      });
    },
    save(signal) {
      return serialize(async () => {
        assertOpen();
        signal?.throwIfAborted();
        if (!dirty) {
          return { status: "unchanged", bundleCid, revision };
        }
        if (!codec.save) {
          throw new Error(`Viewer "${viewer.name}" does not support saving.`);
        }
        const files = await codec.save(structuredClone(model), {
          bundle,
          ...(signal ? { signal } : {}),
        });
        const newCid = assertExactBundleCid(
          await storage.save({
            baseBundle: bundle,
            files,
            ...(signal ? { signal } : {}),
          }),
        );
        bundle = await storage.open(newCid, signal ? { signal } : undefined);
        bundleCid = newCid;
        dirty = false;
        notify();
        return { status: "saved", bundleCid: newCid, revision };
      });
    },
    loadBundle(nextCid, loadOptions = {}) {
      return serialize(async () => {
        assertOpen();
        const { force = false, signal } = loadOptions;
        signal?.throwIfAborted();
        if (dirty && !force) {
          throw new Error(
            "Session has unsaved edits; pass force: true to discard them.",
          );
        }
        const normalized = assertExactBundleCid(nextCid);
        const nextBundle = await storage.open(
          normalized,
          signal ? { signal } : undefined,
        );
        const nextCodec = await resolveCodec(viewer, nextBundle.typeCid);
        const nextModel = structuredClone(
          viewer.model.parse(
            await nextCodec.load(nextBundle, signal ? { signal } : {}),
          ),
        );
        bundle = nextBundle;
        codec = nextCodec;
        bundleCid = normalized;
        model = nextModel;
        dirty = false;
        citations = null;
        revision += 1;
        notify();
        return { revision, bundleCid };
      });
    },
    setCitations(input) {
      assertOpen();
      citationsSeq += 1;
      citations = {
        seq: citationsSeq,
        ...(input.citations !== undefined
          ? {
              citations: input.citations.map((item, idx) => ({
                ...item,
                ref: item.ref ?? idx + 1,
              })),
            }
          : {}),
        ...(input.panelOpen !== undefined
          ? { panelOpen: input.panelOpen }
          : {}),
        ...(input.picking !== undefined ? { picking: input.picking } : {}),
        ...(input.focus !== undefined ? { focus: input.focus } : {}),
        ...(input.scroll !== undefined ? { scroll: input.scroll } : {}),
      };
      notify();
      return snapshot();
    },
    async close() {
      if (status === "closed") return;
      status = "closing";
      notify();
      await mutationChain;
      status = "closed";
      notify();
      listeners.clear();
    },
  };
}

function toToolInputSchema(parser: EditableSchema<unknown>) {
  const schema = parser instanceof z.ZodType ? parser : z.looseObject({});
  return z.looseObject({}).meta(z.toJSONSchema(schema, { io: "input" }));
}

function normalizeCitationsInput(
  parsed: z.infer<typeof setCitationsInputSchema>,
): SetCitationsInput {
  return {
    ...(parsed.citations !== undefined
      ? {
          citations: parsed.citations.map(
            (item): ViewerCitationDirectiveItem => ({
              locator: item.locator,
              ...(item.ref !== undefined ? { ref: item.ref } : {}),
              ...(item.label !== undefined ? { label: item.label } : {}),
              ...(item.kind !== undefined ? { kind: item.kind } : {}),
              ...(item.excerpt !== undefined ? { excerpt: item.excerpt } : {}),
              ...(item.region !== undefined
                ? {
                    region: {
                      x: item.region.x,
                      y: item.region.y,
                      width: item.region.width,
                      height: item.region.height,
                      ...(item.region.unit !== undefined
                        ? { unit: item.region.unit }
                        : {}),
                    },
                  }
                : {}),
            }),
          ),
        }
      : {}),
    ...(parsed.panelOpen !== undefined ? { panelOpen: parsed.panelOpen } : {}),
    ...(parsed.picking !== undefined ? { picking: parsed.picking } : {}),
    ...(parsed.focus !== undefined ? { focus: parsed.focus } : {}),
    ...(parsed.scroll !== undefined ? { scroll: parsed.scroll } : {}),
  };
}

function formatErrorResult(error: unknown) {
  const message =
    error instanceof Error && error.name !== "ZodError"
      ? error.message.slice(0, 2048)
      : "Tool input or execution validation failed";
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

export function createEditableViewerMcpServer<Model>(
  viewer: EditableViewerDefinition<Model>,
  session: EditableViewerSession<Model>,
  options: { readAppAsset?: ReadAppAsset } = {},
): McpServer {
  const views = (viewer.views ?? []).map((view) => ({
    resourceUri: view.resourceUri,
    name: view.name,
    assetEntry: view.entry,
    ...(view.assetRoot !== undefined ? { assetRoot: view.assetRoot } : {}),
    ...(view.description !== undefined
      ? { description: view.description }
      : {}),
    prefersBorder: true,
  }));

  const tools: McpAppToolBinding[] = [];

  for (const [name, queryDef] of Object.entries(viewer.queries ?? {})) {
    tools.push({
      name,
      description: queryDef.description,
      inputSchema: toToolInputSchema(queryDef.input),
      visibility: ["model", "app"],
      annotations: { readOnlyHint: true },
      ...(queryDef.viewUri !== undefined ? { viewUri: queryDef.viewUri } : {}),
      handler: async (input, context) => {
        try {
          return await session.query(
            name,
            input as Record<string, unknown>,
            context.signal,
          );
        } catch (error) {
          return formatErrorResult(error);
        }
      },
    });
  }

  for (const [name, opDef] of Object.entries(viewer.operators ?? {})) {
    tools.push({
      name,
      description: opDef.description,
      inputSchema: toToolInputSchema(opDef.input),
      visibility: ["model"],
      handler: async (input, context) => {
        try {
          const result = await session.apply(name, input, context.signal);
          return {
            isError: false,
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
          };
        } catch (error) {
          return formatErrorResult(error);
        }
      },
    });
  }

  tools.push({
    name: "save",
    description:
      "Save current in-memory edits as a new immutable IPAB content Bundle CID.",
    inputSchema: emptyInputSchema,
    visibility: ["model"],
    handler: async (_input, context) => {
      try {
        const result = await session.save(context.signal);
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  });

  tools.push({
    name: "load_bundle",
    description: "Reload the Viewer session from an exact content Bundle CID.",
    inputSchema: loadBundleInputSchema,
    visibility: ["model"],
    handler: async (input, context) => {
      try {
        const parsed = loadBundleInputSchema.parse(input);
        const result = await session.loadBundle(parsed.bundleCid, {
          ...(parsed.force !== undefined ? { force: parsed.force } : {}),
          ...(context.signal ? { signal: context.signal } : {}),
        });
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  });

  tools.push({
    name: "set_citations",
    description:
      "Control highlighted citations ([1], [2], ...) and the Citations panel in the open Viewer UI without changing document revision.",
    inputSchema: setCitationsInputSchema,
    visibility: ["model"],
    handler: (input) => {
      try {
        const parsed = setCitationsInputSchema.parse(input);
        const next = session.setCitations(normalizeCitationsInput(parsed));
        return {
          isError: false,
          content: [{ type: "text", text: "Updated viewer citations" }],
          structuredContent: {
            citations: next.meta.citations,
            revision: next.meta.revision,
            bundleCid: next.meta.bundleCid,
          },
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  });

  tools.push({
    name: "session_state",
    description:
      "Read the current IPAB Viewer session model and session metadata.",
    inputSchema: emptyInputSchema,
    visibility: ["app"],
    annotations: { readOnlyHint: true },
    handler: () => {
      const current = session.state();
      const payload = { model: current.model, meta: current.meta };
      return {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
      };
    },
  });

  tools.push({
    name: "close",
    description: "Close the Viewer session and return the latest bundle CID.",
    inputSchema: emptyInputSchema,
    visibility: ["app"],
    handler: async () => {
      try {
        await session.close();
        const result = {
          status: "closed" as const,
          bundleCid: session.bundleCid,
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  });

  if (options.readAppAsset) {
    const readAppAsset = options.readAppAsset;
    const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
    const readAssetText = async (assetPath: string): Promise<string> => {
      const value = await readAppAsset(assetPath);
      return typeof value === "string" ? value : utf8Decoder.decode(value);
    };
    tools.push({
      name: "ui_asset_chunk",
      description:
        "Read one base64-encoded chunk of the Viewer MCP App HTML bundle.",
      inputSchema: uiAssetChunkInputSchema,
      visibility: ["app"],
      annotations: { readOnlyHint: true },
      handler: async (input) => {
        try {
          const parsed = uiAssetChunkInputSchema.parse(input);
          const manifest = JSON.parse(
            await readAssetText(`${VIEW_ASSET_DIR}/ui-manifest.json`),
          ) as {
            readonly chunked: boolean;
            readonly count: number;
            readonly totalBytes: number;
          };
          if (
            !manifest.chunked ||
            parsed.part < 0 ||
            parsed.part >= manifest.count
          ) {
            throw new RangeError(
              `UI asset chunk ${String(parsed.part)} out of range (count=${String(manifest.count)})`,
            );
          }
          const dataBase64 = await readAssetText(
            `${VIEW_ASSET_DIR}/ui-chunk-${String(parsed.part)}.b64`,
          );
          const payload = {
            part: parsed.part,
            count: manifest.count,
            totalBytes: manifest.totalBytes,
            dataBase64,
          };
          return {
            content: [],
            structuredContent: payload,
          };
        } catch (error) {
          return formatErrorResult(error);
        }
      },
    });
  }

  return createMcpAppServer(
    {
      serverInfo: { name: viewer.name, version: viewer.version },
      ...(viewer.assetRoot !== undefined
        ? { assetRoot: viewer.assetRoot }
        : {}),
      views,
      tools,
    },
    options,
  );
}

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

export function parseEditableViewerInput(
  argv: readonly string[],
  explicitBundleCid?: string,
): { bundleCid: string } {
  return parseViewerInput(stripIpabHostMarkers(argv), explicitBundleCid);
}

export function createEditableViewerKernelApp<Model>(options: {
  viewer: EditableViewerDefinition<Model>;
  bundleCid?: string;
  argv?: readonly string[];
  appCid?: string;
  storage?: EditableViewerStorage;
  readAppAsset?: ReadAppAsset;
  onDiagnostic?: (message: string) => void;
}): KernelApp {
  return createMcpKernelApp({
    ...(options.appCid !== undefined ? { appCid: options.appCid } : {}),
    ...(options.readAppAsset !== undefined
      ? { readAppAsset: options.readAppAsset }
      : {}),
    ...(options.onDiagnostic !== undefined
      ? { onDiagnostic: options.onDiagnostic }
      : {}),
    createServer: async (ctx) => {
      const { bundleCid } = parseEditableViewerInput(
        options.argv ?? ctx.argv,
        options.bundleCid,
      );
      const storage =
        options.storage ?? createKernelEditableStorage(ctx.kernel.client);
      const session = await createEditableViewerSession({
        viewer: options.viewer,
        bundleCid,
        storage,
        signal: ctx.kernel.signal,
      });
      const readAppAsset = options.readAppAsset ?? ctx.readAppAsset;
      const server = createEditableViewerMcpServer(options.viewer, session, {
        ...(readAppAsset !== undefined ? { readAppAsset } : {}),
      });
      const origClose = server.close.bind(server);
      server.close = async () => {
        await session.close();
        await origClose();
      };
      return server;
    },
  });
}

export async function runEditableViewer<Model>(options: {
  viewer: EditableViewerDefinition<Model>;
}): Promise<void> {
  await runKernelApp(createEditableViewerKernelApp(options));
}
