import { randomUUID } from "node:crypto";
import { runKernelApp, type KernelApp } from "@ipab/app-sdk";
import type { KernelClient } from "@ipab/kernel-client";
import {
  createMcpAppServer,
  createMcpKernelApp,
  type McpAppToolBinding,
  type ReadAppAsset,
} from "@ipab/mcp-apps-sdk";
import {
  assertExactBundleCid,
  createKernelBundleLoader,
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
} from "@ipab/viewer-sdk";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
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

export interface EditableCodec<Model> extends ViewerCodec<Model> {
  save?(
    model: Readonly<Model>,
    context: { bundle: ViewerBundleReader; signal?: AbortSignal },
  ): EditableCodecSaveOutput | Promise<EditableCodecSaveOutput>;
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

export function createKernelEditableStorage(
  client: KernelClient,
): EditableViewerStorage {
  const loader = createKernelBundleLoader(client);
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

export async function createEditableViewerSession<Model>(options: {
  viewer: EditableViewerDefinition<Model>;
  bundleCid: string;
  storage: EditableViewerStorage;
  readOnly?: boolean;
  signal?: AbortSignal;
}): Promise<EditableViewerSession<Model>> {
  const { viewer, storage, readOnly = false } = options;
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
          throw new Error("Viewer session is read-only.");
        }
        signal?.throwIfAborted();
        const op = viewer.operators?.[name];
        if (!op) throw new Error(`Unknown operator: ${name}`);
        const parsed: unknown = op.input.parse(input);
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
        if (readOnly) {
          throw new Error("Viewer session is read-only.");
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
        const newCid = assertExactBundleCid(
          await storage.save({
            baseCid: bundle.cid,
            baseBundle: bundle,
            files,
            ...(previewPath !== undefined ? { previewPath } : {}),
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

  if (!session.readOnly) {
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
    name: "session_suspend",
    description: "Suspend the current Viewer UI connection.",
    inputSchema: emptyInputSchema,
    visibility: ["app"],
    handler: () => {
      const payload = {
        status: "suspended" as const,
        bundleCid: session.bundleCid,
        revision: session.revision,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
      };
    },
  });

  tools.push({
    name: "close",
    description: "Close the active Viewer session.",
    inputSchema: emptyInputSchema,
    visibility: ["app"],
    handler: async () => {
      await session.close();
      const payload = {
        status: "closed" as const,
        bundleCid: session.bundleCid,
        revision: session.revision,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
      };
    },
  });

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
