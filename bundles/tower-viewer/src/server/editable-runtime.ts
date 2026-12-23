import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import { runKernelApp, type KernelApp } from "@ipab/app-sdk";
import {
  encodeSchema,
  parseBundleManifest,
  parseBundleType,
} from "@ipab/bundle";
import type { KernelClient } from "@ipab/kernel-client";
import {
  createMcpAppServer,
  createMcpKernelApp,
  type McpAppToolBinding,
  type ReadAppAsset,
} from "@ipab/mcp-apps-sdk";
import {
  parseViewerInput,
  pathsConflict,
  readViewerFile,
  supportedTypes,
  type SetCitationsInput,
  type ViewerBundleLoader,
  type ViewerBundleReader,
  type ViewerCitationDirectiveItem,
  type ViewerCitationsDirective,
  type ViewerCodec,
  type ViewerDefinition,
  type ViewerQuery,
  type ViewerSessionMeta,
  type ViewerSessionState,
  type ViewerViewDeclaration,
  type ViewerViewStateDeclaration,
} from "@ipab/viewer-sdk";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { CID } from "multiformats/cid";
import { z } from "zod";

export { pathsConflict };

export type EditableFilePatch = Record<string, Uint8Array | null>;

export interface EditableSavePatch {
  readonly files: EditableFilePatch;
  readonly previewPath?: string;
}

export type EditableCodecSaveOutput = EditableFilePatch | EditableSavePatch;

export interface EditableSchema<T> {
  parse(value: unknown): T;
}

export interface EditableSaveContext {
  readonly bundle: ViewerBundleReader;
  readonly signal?: AbortSignal;
}

export interface EditableCodec<
  Model,
  SaveOutput extends EditableCodecSaveOutput = EditableCodecSaveOutput,
> extends ViewerCodec<Model> {
  save?(
    model: Readonly<Model>,
    context: EditableSaveContext,
  ): SaveOutput | Promise<SaveOutput>;
}

export interface EditableOperator<Model, Input = unknown> {
  readonly description: string;
  readonly input: EditableSchema<Input>;
  readonly apply: {
    bivarianceHack(
      previous: Readonly<Model>,
      input: Input,
      context: { readonly signal?: AbortSignal },
    ):
      | { model: Model; result?: CallToolResult }
      | Promise<{ model: Model; result?: CallToolResult }>;
  }["bivarianceHack"];
}

export interface EditableViewerDefinition<
  Model,
> extends ViewerDefinition<Model> {
  readonly codecs: readonly [EditableCodec<Model>, ...EditableCodec<Model>[]];
  readonly operators?: Readonly<
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Record<string, EditableOperator<Model, any>>
  >;
}

export function defineEditableViewer<
  Model,
  QueryInputs extends Readonly<Record<string, unknown>> = Record<never, never>,
  OperatorInputs extends Readonly<Record<string, unknown>> = Record<
    never,
    never
  >,
  ViewState = unknown,
>(definition: {
  readonly name: string;
  readonly version: string;
  readonly assetRoot?: string;
  readonly model: EditableSchema<Model>;
  readonly codecs: readonly [
    EditableCodec<NoInfer<Model>>,
    ...EditableCodec<NoInfer<Model>>[],
  ];
  readonly queries?: {
    readonly [K in keyof QueryInputs]: ViewerQuery<
      NoInfer<Model>,
      QueryInputs[K]
    >;
  };
  readonly operators?: {
    readonly [K in keyof OperatorInputs]: EditableOperator<
      NoInfer<Model>,
      OperatorInputs[K]
    >;
  };
  readonly viewState?: ViewerViewStateDeclaration<NoInfer<Model>, ViewState>;
  readonly views?: readonly ViewerViewDeclaration[];
}): EditableViewerDefinition<Model> {
  return definition;
}

export interface EditableViewerStorage extends ViewerBundleLoader {
  save(options: {
    baseCid: string;
    baseBundle?: ViewerBundleReader;
    files: EditableFilePatch;
    previewPath?: string;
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
  readonly confirmedCid: string;
  readonly revision: number;
  readonly dirty: boolean;
  readonly readOnly: boolean;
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
  ): Promise<{ revision: number; bundleCid: string; result: CallToolResult }>;
  save(signal?: AbortSignal): Promise<EditableSaveResult>;
  loadBundle(
    bundleCid: string,
    options?: { force?: boolean; signal?: AbortSignal },
  ): Promise<{ revision: number; bundleCid: string }>;
  setCitations(input: SetCitationsInput): ViewerSessionState<Model>;
  setViewState(next: unknown): ViewerSessionState<Model>;
  close(): Promise<void>;
}

const MAX_SAVE_FILE_BYTES = 64 * 1024 * 1024;
const emptyInputSchema = z.object({}).strict();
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

function isSavePatch(
  output: EditableCodecSaveOutput,
): output is EditableSavePatch {
  return (
    typeof output === "object" &&
    "files" in output &&
    typeof output.files === "object" &&
    output.files !== null &&
    !(output.files instanceof Uint8Array)
  );
}

function updateManifestPreviewYaml(
  yamlBytes: Uint8Array,
  previewPath: string,
): Uint8Array {
  const text = new TextDecoder().decode(yamlBytes);
  const quoted = JSON.stringify(previewPath);
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((line) => /^\s*preview\s*:/.test(line));
  if (idx >= 0) {
    lines[idx] = `preview: ${quoted}`;
  } else {
    const trimmed = text.endsWith("\n") ? lines.slice(0, -1) : lines;
    trimmed.push(`preview: ${quoted}`, "");
    return new TextEncoder().encode(trimmed.join("\n"));
  }
  return new TextEncoder().encode(lines.join("\n"));
}

const MAX_TRAVERSAL_DEPTH = 16;
const MAX_TRAVERSAL_ENTRIES = 4096;
const LIST_PAGE_LIMIT = 512;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_TYPE_BYTES = 512 * 1024;

function normalizeSafeBundlePath(raw: string): string {
  const trimmed = raw.replace(/^\/+/, "");
  if (
    trimmed.length === 0 ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
  ) {
    throw new Error(`Invalid bundle relative path: "${raw}"`);
  }
  return trimmed;
}

function assertCanonicalCid(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed !== raw || trimmed.length === 0) {
    throw new Error(`Invalid bundle CID: "${raw}"`);
  }
  const parsed = CID.parse(trimmed);
  if (parsed.toString() !== trimmed) {
    throw new Error(`Non-canonical bundle CID: "${raw}"`);
  }
  return trimmed;
}

async function listTowerBundleFiles(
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
    const seenCursors = new Set<string>();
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
        visitedEntries++;
        if (visitedEntries > MAX_TRAVERSAL_ENTRIES) {
          throw new Error(
            `Bundle directory traversal exceeds limit of ${String(MAX_TRAVERSAL_ENTRIES)} entries`,
          );
        }
        const relativePath =
          dirPath === undefined ? entry.name : `${dirPath}/${entry.name}`;
        const validatedPath = normalizeSafeBundlePath(relativePath);
        if (entry.kind === "file") {
          files.push(validatedPath);
        } else if (entry.kind === "directory" || entry.kind === "bundle") {
          await walk(validatedPath, depth + 1);
        } else {
          throw new Error(
            `Unsupported bundle entry kind "${String(entry.kind)}" at "${validatedPath}"`,
          );
        }
      }
      if (page.next === null) {
        break;
      }
      if (
        page.entries.length === 0 ||
        page.next === after ||
        seenCursors.has(page.next)
      ) {
        throw new Error(
          `Non-progressing content.list pagination cursor "${page.next}" at "${targetPath}"`,
        );
      }
      seenCursors.add(page.next);
      after = page.next;
    }
  }
  await walk(undefined, 0);
  files.sort();
  return files;
}

function createTowerKernelBundleLoader(
  client: KernelClient,
): ViewerBundleLoader {
  return {
    async open(cid, options = {}): Promise<ViewerBundleReader> {
      const normalizedCid = assertCanonicalCid(cid);
      options.signal?.throwIfAborted();
      const inspection = await client.content.inspect(
        { target: { root: normalizedCid, path: "/" } },
        options.signal ? { signal: options.signal } : undefined,
      );
      if (inspection.node.kind !== "bundle") {
        throw new Error(
          `Expected a bundle at ${normalizedCid}, got ${inspection.node.kind}`,
        );
      }
      const files = await listTowerBundleFiles(
        client,
        normalizedCid,
        options.signal,
      );
      const fileSet = new Set(files);
      const readFile: ViewerBundleReader["readFile"] = async (
        path,
        readOptions = {},
      ) => {
        readOptions.signal?.throwIfAborted();
        const validated = normalizeSafeBundlePath(path);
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
      const type = parseBundleType(
        await readViewerFile(
          await readFile(manifest.type, options),
          MAX_TYPE_BYTES,
          options.signal,
        ),
      );
      const typeCid = (await encodeSchema(type)).cid.toString();
      if (typeCid !== inspection.node.tid) {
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
    },
  };
}

export function createKernelEditableStorage(
  client: KernelClient,
): EditableViewerStorage {
  const loader = createTowerKernelBundleLoader(client);
  return {
    open(cid, options) {
      return loader.open(cid, options);
    },
    async save({ baseCid, baseBundle, files, previewPath, signal }) {
      signal?.throwIfAborted();
      const resolvedBase =
        baseBundle ??
        (await loader.open(baseCid, signal ? { signal } : undefined));
      const nextFiles: Record<string, Uint8Array> = {};
      for (const path of resolvedBase.files) {
        signal?.throwIfAborted();
        if (Object.hasOwn(files, path)) continue;
        const stream = await resolvedBase.readFile(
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
      if (previewPath !== undefined) {
        if (nextFiles[".bundle.yaml"]) {
          nextFiles[".bundle.yaml"] = updateManifestPreviewYaml(
            nextFiles[".bundle.yaml"],
            previewPath,
          );
        } else if (nextFiles["ipab.yaml"]) {
          nextFiles["ipab.yaml"] = updateManifestPreviewYaml(
            nextFiles["ipab.yaml"],
            previewPath,
          );
        }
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

function resolveInitialViewState<Model>(
  viewer: EditableViewerDefinition<Model>,
  model: Model,
  bundle: ViewerBundleReader,
): unknown {
  if (viewer.viewState === undefined) return undefined;
  const raw: unknown =
    typeof viewer.viewState.initial === "function"
      ? (
          viewer.viewState.initial as (
            m: Readonly<Model>,
            b: ViewerBundleReader,
          ) => unknown
        )(structuredClone(model), bundle)
      : structuredClone(viewer.viewState.initial);
  return structuredClone(viewer.viewState.schema.parse(raw));
}

export async function createEditableViewerSession<Model>(options: {
  viewer: EditableViewerDefinition<Model>;
  bundleCid: string;
  storage: EditableViewerStorage;
  readOnly?: boolean;
  signal?: AbortSignal;
}): Promise<EditableViewerSession<Model>> {
  const { viewer, storage, readOnly = false } = options;
  let bundleCid = options.bundleCid.trim();
  if (!bundleCid) throw new Error("Viewer requires a non-empty bundleCid");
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
  let currentViewState = resolveInitialViewState(viewer, model, bundle);
  let viewStateSeq = 0;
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
      ...(viewer.viewState !== undefined
        ? {
            viewState: structuredClone(currentViewState),
            viewStateSeq,
          }
        : {}),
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
    get confirmedCid() {
      return bundleCid;
    },
    get revision() {
      return revision;
    },
    get dirty() {
      return dirty;
    },
    get readOnly() {
      return readOnly;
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
        if (readOnly) {
          throw new Error("Read-only viewer session.");
        }
        signal?.throwIfAborted();
        const op = viewer.operators?.[name];
        if (!op) throw new Error(`Unknown operator: ${name}`);
        const parsed: unknown = op.input.parse(input);
        const applied = await op.apply(structuredClone(model), parsed, {
          ...(signal ? { signal } : {}),
        });
        const nextModel = structuredClone(viewer.model.parse(applied.model));
        if (!isDeepStrictEqual(model, nextModel)) {
          model = nextModel;
          revision += 1;
          dirty = true;
          notify();
        }
        return {
          revision,
          bundleCid,
          result: applied.result ?? {
            isError: false,
            content: [{ type: "text", text: `Applied ${name}` }],
            structuredContent: { revision, bundleCid },
          },
        };
      });
    },
    save(signal) {
      return serialize(async () => {
        assertOpen();
        if (readOnly) {
          throw new Error("Read-only viewer session.");
        }
        signal?.throwIfAborted();
        if (!dirty) {
          return { status: "unchanged", bundleCid, revision };
        }
        if (!codec.save) {
          throw new Error(`Viewer "${viewer.name}" does not support saving.`);
        }
        const rawOutput = await codec.save(structuredClone(model), {
          bundle,
          ...(signal ? { signal } : {}),
        });
        const files = isSavePatch(rawOutput) ? rawOutput.files : rawOutput;
        const previewPath = isSavePatch(rawOutput)
          ? rawOutput.previewPath
          : undefined;
        const newCid = (
          await storage.save({
            baseCid: bundle.cid,
            baseBundle: bundle,
            files,
            ...(previewPath !== undefined ? { previewPath } : {}),
            ...(signal ? { signal } : {}),
          })
        ).trim();
        if (!newCid) {
          throw new Error("Viewer storage.save returned an empty bundleCid");
        }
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
        const normalized = nextCid.trim();
        if (!normalized) {
          throw new Error("Viewer requires a non-empty bundleCid");
        }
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
        if (viewer.viewState !== undefined) {
          currentViewState = resolveInitialViewState(viewer, model, bundle);
          viewStateSeq += 1;
        }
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
    setViewState(next) {
      assertOpen();
      if (viewer.viewState === undefined) {
        throw new Error("Viewer does not declare viewState");
      }
      const validated: unknown = viewer.viewState.schema.parse(
        structuredClone(next),
      );
      currentViewState = structuredClone(validated);
      viewStateSeq += 1;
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

  if (!session.readOnly) {
    for (const [name, opDef] of Object.entries(viewer.operators ?? {})) {
      tools.push({
        name,
        description: opDef.description,
        inputSchema: toToolInputSchema(opDef.input),
        visibility: ["model"],
        handler: async (input, context) => {
          try {
            const applied = await session.apply(name, input, context.signal);
            return {
              isError: false,
              ...applied.result,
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
  }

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
          content: [
            { type: "text", text: JSON.stringify(next.meta.citations) },
          ],
          structuredContent: {
            citations: next.meta.citations,
          },
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  });

  if (viewer.viewState !== undefined) {
    const viewStateDecl = viewer.viewState;
    const setViewStateInputSchema =
      viewStateDecl.schema instanceof z.ZodType
        ? z.object({ state: viewStateDecl.schema }).strict()
        : z.object({ state: z.unknown() }).strict();

    tools.push({
      name: "get_view_state",
      description: viewStateDecl.description
        ? `Read the current view-level state (non-persistent; does not affect document revision). ${viewStateDecl.description}`
        : "Read the current view-level state (non-persistent; does not affect document revision).",
      inputSchema: emptyInputSchema,
      visibility: ["model", "app"],
      annotations: { readOnlyHint: true },
      handler: () => {
        const current = session.state();
        return {
          isError: false,
          content: [
            { type: "text", text: JSON.stringify(current.meta.viewState) },
          ],
          structuredContent: {
            viewState: current.meta.viewState,
            viewStateSeq: current.meta.viewStateSeq ?? 0,
          },
        };
      },
    });

    tools.push({
      name: "set_view_state",
      description: viewStateDecl.description
        ? `Update the view-level state (non-persistent; does not change document revision) and sync all open Views. ${viewStateDecl.description}`
        : "Update the view-level state (non-persistent; does not change document revision) and sync all open Views.",
      inputSchema: setViewStateInputSchema,
      visibility: ["model", "app"],
      handler: (input) => {
        try {
          const parsed = setViewStateInputSchema.parse(input);
          const next = session.setViewState(parsed.state);
          return {
            isError: false,
            content: [
              { type: "text", text: JSON.stringify(next.meta.viewState) },
            ],
            structuredContent: {
              viewState: next.meta.viewState,
              viewStateSeq: next.meta.viewStateSeq ?? 0,
            },
          };
        } catch (error) {
          return formatErrorResult(error);
        }
      },
    });
  }

  tools.push({
    name: "session_state",
    description:
      "Return the current read-only Viewer session state snapshot for the UI.",
    inputSchema: emptyInputSchema,
    visibility: ["app"],
    annotations: { readOnlyHint: true },
    ...(views[0] !== undefined ? { viewUri: views[0].resourceUri } : {}),
    handler: () => {
      const current = session.state();
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(current) }],
        structuredContent: current as unknown as Record<string, unknown>,
      };
    },
  });

  tools.push({
    name: "session_close",
    description: "Request graceful close of the Viewer session.",
    inputSchema: emptyInputSchema,
    visibility: ["app"],
    handler: async () => {
      await session.close();
      return {
        isError: false,
        content: [{ type: "text", text: "closed" }],
        structuredContent: { status: "closed" },
      };
    },
  });

  return createMcpAppServer(
    {
      serverInfo: {
        name: viewer.name,
        version: viewer.version,
      },
      views,
      tools,
      ...(viewer.assetRoot !== undefined
        ? { assetRoot: viewer.assetRoot }
        : {}),
    },
    options.readAppAsset !== undefined
      ? { readAppAsset: options.readAppAsset }
      : {},
  );
}

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

export function parseEditableViewerInput(argv: readonly string[]): {
  bundleCid: string;
} {
  return parseViewerInput(stripIpabHostMarkers(argv));
}

/* c8 ignore start */
export function createEditableViewerKernelApp<Model>(
  viewerOrFactory:
    | EditableViewerDefinition<Model>
    | ((client: KernelClient) => EditableViewerDefinition<Model>),
): KernelApp {
  return createMcpKernelApp({
    async createServer(ctx) {
      const viewer =
        typeof viewerOrFactory === "function"
          ? viewerOrFactory(ctx.kernel.client)
          : viewerOrFactory;
      const parsed = parseEditableViewerInput(ctx.argv);
      const storage = createKernelEditableStorage(ctx.kernel.client);
      const session = await createEditableViewerSession({
        viewer,
        bundleCid: parsed.bundleCid,
        storage,
        signal: ctx.kernel.signal,
      });
      return createEditableViewerMcpServer(
        viewer,
        session,
        ctx.readAppAsset !== undefined
          ? { readAppAsset: ctx.readAppAsset }
          : {},
      );
    },
  });
}

export async function runEditableViewer<Model>(
  viewerOrFactory:
    | EditableViewerDefinition<Model>
    | ((client: KernelClient) => EditableViewerDefinition<Model>),
): Promise<void> {
  await runKernelApp(createEditableViewerKernelApp(viewerOrFactory));
}
/* c8 ignore stop */
