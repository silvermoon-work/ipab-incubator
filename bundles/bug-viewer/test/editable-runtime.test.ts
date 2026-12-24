import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  type KernelAppContext,
} from "@ipab/app-sdk";
import { encodeSchema } from "@ipab/bundle";
import type { KernelClient } from "@ipab/kernel-client";
import type { ViewerBundleReader } from "@ipab/viewer-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createEditableViewerKernelApp,
  createEditableViewerMcpServer,
  createEditableViewerSession,
  createKernelEditableStorage,
  parseEditableViewerInput,
  stripIpabHostMarkers,
  type EditableViewerDefinition,
  type EditableViewerStorage,
} from "../src/editable-runtime.js";

const SAMPLE_BUNDLE_CID =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
const SAMPLE_APP_CID =
  "bafybeihkoviema7g3gxyt6la7vd5ho32ictqbilu3wnlo3rs7ewhnp7lly";

describe(
  "parseEditableViewerInput L1 host launch markers",
  { tags: ["unit"] },
  () => {
    it("ignores --ipab-* host markers while parsing bundle CID", () => {
      expect(
        parseEditableViewerInput([
          "--app-cid",
          SAMPLE_APP_CID,
          SAMPLE_BUNDLE_CID,
          "--ipab-run-id=11111111-1111-4111-8111-111111111111",
          "--ipab-activity-id=22222222-2222-4222-8222-222222222222",
        ]),
      ).toEqual({ bundleCid: SAMPLE_BUNDLE_CID });
      expect(
        stripIpabHostMarkers([
          "--ipab-future-flag",
          SAMPLE_BUNDLE_CID,
          "--unknown",
        ]),
      ).toEqual([SAMPLE_BUNDLE_CID, "--unknown"]);
    });

    it("still rejects unknown flags, malformed markers, and extra args", () => {
      expect(() =>
        parseEditableViewerInput([SAMPLE_BUNDLE_CID, "--unknown"]),
      ).toThrow(/Expected exactly one content Bundle CID/);
      expect(() =>
        parseEditableViewerInput([SAMPLE_BUNDLE_CID, "--ipab-"]),
      ).toThrow(/Expected exactly one content Bundle CID/);
      expect(() =>
        parseEditableViewerInput([SAMPLE_BUNDLE_CID, SAMPLE_APP_CID]),
      ).toThrow(/Expected exactly one content Bundle CID/);
    });
  },
);

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

function toBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function makeCid(seed: string): string {
  const digest = createHash("sha256").update(seed).digest();
  const cidBytes = Buffer.concat([
    Buffer.from([0x01, 0x55, 0x12, 0x20]),
    digest,
  ]);
  return `b${toBase32(cidBytes)}`;
}

function makeStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function makeBundle(
  cid: string,
  typeCid: string,
  files: Record<string, Uint8Array>,
  title = "Test Bundle",
): ViewerBundleReader {
  return {
    cid,
    typeCid,
    type: { contentType: "application/schema+json" },
    files: Object.keys(files),
    manifest: {
      entry: "data.txt",
      type: typeCid,
      title,
      description: "Test description",
    },
    readFile(path) {
      const data = files[path];
      if (!data) throw new Error(`Missing file: ${path}`);
      return Promise.resolve(makeStream(data));
    },
  };
}

interface TestModel {
  text: string;
}

function makeViewer(
  schema: Record<string, unknown>,
  options: { withSave?: boolean } = {},
): EditableViewerDefinition<TestModel> {
  const withSave = options.withSave ?? true;
  return {
    name: "test-editable-viewer",
    version: "1.0.0",
    assetRoot: "resources/mcp",
    model: z.object({ text: z.string() }),
    views: [
      {
        resourceUri: "ui://test/main",
        name: "Main",
        entry: "index.html",
        description: "Main view",
        assetRoot: "resources/mcp",
      },
    ],
    codecs: [
      {
        type: { contentType: "application/schema+json", ...schema },
        async load(bundle) {
          const stream = await bundle.readFile("data.txt");
          const reader = stream.getReader();
          const chunks: Uint8Array[] = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
          }
          return { text: new TextDecoder().decode(Buffer.concat(chunks)) };
        },
        ...(withSave
          ? {
              save(model: Readonly<TestModel>) {
                return {
                  "data.txt": new TextEncoder().encode(model.text),
                  "removed.txt": null,
                };
              },
            }
          : {}),
      },
    ],
    queries: {
      get_text: {
        description: "Get current text",
        input: z.object({ upper: z.boolean().optional() }).strict(),
        viewUri: "ui://test/main",
        execute(model: TestModel, input: { prefix?: string | undefined }) {
          const parsed = input as { upper?: boolean };
          const text = parsed.upper ? model.text.toUpperCase() : model.text;
          return {
            content: [{ type: "text", text }],
            structuredContent: { text },
          };
        },
      },
      custom_schema_query: {
        description: "Query with non-Zod parser",
        input: { parse: (v: unknown) => v },
        execute(model) {
          return { content: [{ type: "text", text: model.text }] };
        },
      },
    },
    operators: {
      set_text: {
        description: "Update text",
        input: z.object({ text: z.string().min(1) }).strict(),
        apply(_previous, input) {
          return { model: { text: (input as { text: string }).text } };
        },
      },
    },
  };
}

describe("bug-viewer editable-runtime", () => {
  it("createKernelEditableStorage uploads kept and patched files and commits new bundle CID", async () => {
    const baseCid = makeCid("base-1");
    const savedCid = makeCid("saved-1");
    const typeCid = makeCid("type-1");
    const headCid = makeCid("head-1");

    const baseBundle = makeBundle(baseCid, typeCid, {
      "keep.txt": new TextEncoder().encode("keep"),
      "data.txt": new TextEncoder().encode("old"),
      "drop.txt": new TextEncoder().encode("drop"),
    });

    const uploadedFiles: Uint8Array[] = [];
    const committedChanges: Array<{ path: string; cid: string }> = [];

    const client = {
      uploadFile: vi.fn((bytes: Uint8Array) => {
        uploadedFiles.push(bytes);
        return Promise.resolve({
          cid: makeCid(`file-${uploadedFiles.length}`),
          size: bytes.byteLength,
        });
      }),
      content: {
        commit: vi.fn(
          ({ changes }: { changes: Array<{ path: string; cid: string }> }) => {
            committedChanges.push(...changes);
            return Promise.resolve({ headCid });
          },
        ),
        inspect: vi.fn(() => Promise.resolve({ cid: savedCid })),
      },
    } as unknown as KernelClient;

    const storage = createKernelEditableStorage(client);
    // Save without signal (exercises no-signal branches)
    const noSignalCid = await storage.save({
      baseBundle,
      files: { "data.txt": new TextEncoder().encode("new") },
    });
    expect(noSignalCid).toBe(savedCid);
    uploadedFiles.length = 0;
    committedChanges.length = 0;

    const controller = new AbortController();
    const outCid = await storage.save({
      baseBundle,
      files: {
        "data.txt": new TextEncoder().encode("new"),
        "drop.txt": null,
      },
      signal: controller.signal,
    });

    expect(outCid).toBe(savedCid);
    expect(uploadedFiles).toHaveLength(2);
    expect(committedChanges.map((c) => c.path.split("/").pop()).sort()).toEqual(
      ["data.txt", "keep.txt"],
    );

    controller.abort();
    await expect(
      storage.save({
        baseBundle,
        files: {},
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it("createKernelEditableStorage.open reconciles raw-leaf directory+invalidManifest bundles and rejects invalid targets", async () => {
    const bundleCid = makeCid("raw-leaf-bundle");
    const typeObject = {
      version: 0,
      contentType: "application/vnd.ipab.test-raw-leaf+json",
    };
    const typeCid = (await encodeSchema(typeObject)).cid.toV1().toString();
    const manifestYaml = [
      "entry: bug.json",
      "type: bug-type.json",
      "preview: preview.json",
      "title: Raw Leaf Bug",
    ].join("\n");

    const fileBytes: Record<string, Uint8Array> = {
      "/.bundle.yaml": new TextEncoder().encode(manifestYaml),
      "/bug.json": new TextEncoder().encode('{"title":"ok"}'),
      "/bug-type.json": new TextEncoder().encode(JSON.stringify(typeObject)),
      "/preview.json": new TextEncoder().encode('{"version":1}'),
      "/media/shot.png": new Uint8Array([1, 2, 3]),
    };

    const makeMockClient = (
      inspectNode: Record<string, unknown>,
      overrideFiles?: Record<string, Uint8Array>,
      extraRootEntries?: Array<{ name: string; kind: string }>,
    ) => {
      const files = overrideFiles ?? fileBytes;
      const rootEntries = extraRootEntries ?? [
        { name: ".bundle.yaml", kind: "block" },
        { name: "bug.json", kind: "block" },
        { name: "bug-type.json", kind: "block" },
        { name: "preview.json", kind: "file" },
        { name: "media", kind: "directory" },
      ];
      return {
        content: {
          inspect: vi.fn(() =>
            Promise.resolve({
              rootCid: bundleCid,
              cid: bundleCid,
              node: inspectNode,
            }),
          ),
          list: vi.fn(
            ({
              target,
              after,
            }: {
              target: { path: string };
              after: string | null;
            }) => {
              if (target.path === "/") {
                if (after === null && rootEntries.length > 2) {
                  return Promise.resolve({
                    entries: rootEntries.slice(0, 2),
                    next: "page-2",
                  });
                }
                return Promise.resolve({
                  entries: after === null ? rootEntries : rootEntries.slice(2),
                  next: null,
                });
              }
              if (target.path === "/media") {
                return Promise.resolve({
                  entries: [{ name: "shot.png", kind: "block" }],
                  next: null,
                });
              }
              return Promise.resolve({ entries: [], next: null });
            },
          ),
        },
        downloadFile: vi.fn(({ target }: { target: { path: string } }) => {
          const data = files[target.path];
          if (!data) {
            return Promise.reject(new Error(`Missing ${target.path}`));
          }
          return Promise.resolve({
            contentLength: data.byteLength,
            stream: Readable.from([Buffer.from(data)]),
          });
        }),
      } as unknown as KernelClient;
    };

    // 1. Raw-leaf UnixFS v1 bundle reported as directory + invalidManifest: true
    const rawStorage = createKernelEditableStorage(
      makeMockClient({
        kind: "directory",
        entries: "5",
        invalidManifest: true,
      }),
    );
    const opened = await rawStorage.open(bundleCid);
    expect(opened.cid).toBe(bundleCid);
    expect(opened.typeCid).toBe(typeCid);
    expect(opened.manifest.entry).toBe("bug.json");
    expect(opened.files).toEqual([
      ".bundle.yaml",
      "bug-type.json",
      "bug.json",
      "media/shot.png",
      "preview.json",
    ]);
    const mediaStream = await opened.readFile("media/shot.png");
    const mediaReader = mediaStream.getReader();
    const firstRead = await mediaReader.read();
    expect(Array.from(firstRead.value ?? [])).toEqual([1, 2, 3]);
    await expect(opened.readFile("missing.txt")).rejects.toThrow(/not found/);

    // 2. Native bundle node succeeds when tid matches and fails on tid mismatch
    const nativeOk = createKernelEditableStorage(
      makeMockClient({
        kind: "bundle",
        tid: typeCid,
        entries: "5",
      }),
    );
    expect((await nativeOk.open(bundleCid)).typeCid).toBe(typeCid);

    const nativeMismatch = createKernelEditableStorage(
      makeMockClient({
        kind: "bundle",
        tid: makeCid("wrong-tid"),
        entries: "5",
      }),
    );
    await expect(nativeMismatch.open(bundleCid)).rejects.toThrow(
      /Bundle type CID mismatch/,
    );

    // 3. Plain directory (invalidManifest: false) and file nodes are rejected
    const plainDir = createKernelEditableStorage(
      makeMockClient({
        kind: "directory",
        entries: "1",
        invalidManifest: false,
      }),
    );
    await expect(plainDir.open(bundleCid)).rejects.toThrow(/Expected a bundle/);

    const fileNode = createKernelEditableStorage(
      makeMockClient({ kind: "file", size: "12" }),
    );
    await expect(fileNode.open(bundleCid)).rejects.toThrow(/Expected a bundle/);

    // 4. Missing entry or preview in manifest is rejected
    const missingEntry = createKernelEditableStorage(
      makeMockClient(
        { kind: "directory", entries: "2", invalidManifest: true },
        fileBytes,
        [
          { name: ".bundle.yaml", kind: "block" },
          { name: "bug-type.json", kind: "block" },
        ],
      ),
    );
    await expect(missingEntry.open(bundleCid)).rejects.toThrow(
      /Bundle entry "bug.json" not found/,
    );

    const missingPreview = createKernelEditableStorage(
      makeMockClient(
        { kind: "directory", entries: "3", invalidManifest: true },
        fileBytes,
        [
          { name: ".bundle.yaml", kind: "block" },
          { name: "bug.json", kind: "block" },
          { name: "bug-type.json", kind: "block" },
        ],
      ),
    );
    await expect(missingPreview.open(bundleCid)).rejects.toThrow(
      /Bundle preview "preview.json" not found/,
    );
  });

  it("createEditableViewerSession supports query, apply, save, loadBundle, setCitations, subscribe, and close", async () => {
    const schema = { contentType: "application/vnd.ipab.test-1+text" };
    const viewer = makeViewer(schema);
    const { supportedTypes } = await import("@ipab/viewer-sdk");
    const typeCid = (await supportedTypes(viewer))[0]!.typeCid;

    const cid1 = makeCid("bundle-1");
    const cid2 = makeCid("bundle-2");
    const cid3 = makeCid("bundle-3");
    const bundles = new Map<string, ViewerBundleReader>([
      [
        cid1,
        makeBundle(cid1, typeCid, {
          "data.txt": new TextEncoder().encode("hello"),
        }),
      ],
      [
        cid2,
        makeBundle(cid2, typeCid, {
          "data.txt": new TextEncoder().encode("world"),
        }),
      ],
      [
        cid3,
        makeBundle(cid3, typeCid, {
          "data.txt": new TextEncoder().encode("other"),
        }),
      ],
    ]);

    const storage: EditableViewerStorage = {
      open: vi.fn((cid: string) => {
        const b = bundles.get(cid);
        if (!b) return Promise.reject(new Error(`Not found: ${cid}`));
        return Promise.resolve(b);
      }),
      save: vi.fn(() => Promise.resolve(cid2)),
    };

    const session = await createEditableViewerSession({
      viewer,
      bundleCid: cid1,
      storage,
      signal: new AbortController().signal,
    });

    expect(session.bundleCid).toBe(cid1);
    expect(session.bundle.cid).toBe(cid1);
    expect(session.model).toEqual({ text: "hello" });
    expect(session.revision).toBe(0);
    expect(session.dirty).toBe(false);
    expect(session.status).toBe("open");

    const states: number[] = [];
    const unsubscribe = session.subscribe((s) => states.push(s.meta.revision));

    // Unchanged save
    await expect(session.save()).resolves.toEqual({
      status: "unchanged",
      bundleCid: cid1,
      revision: 0,
    });

    // Query
    const q = await session.query("get_text", { upper: true });
    expect(q.structuredContent).toEqual({ text: "HELLO" });
    await expect(session.query("missing_query")).rejects.toThrow(
      "Unknown query",
    );

    // Apply operator
    await expect(session.apply("missing_op", {})).rejects.toThrow(
      "Unknown operator",
    );
    const applied = await session.apply("set_text", { text: "world" });
    expect(applied).toEqual({ revision: 1, bundleCid: cid1 });
    expect(session.dirty).toBe(true);

    // loadBundle refused when dirty without force
    await expect(session.loadBundle(cid3)).rejects.toThrow("unsaved edits");

    // Save dirty edits
    const saved = await session.save(new AbortController().signal);
    expect(saved).toEqual({ status: "saved", bundleCid: cid2, revision: 1 });
    expect(session.dirty).toBe(false);

    // Citations
    const cited = session.setCitations({
      citations: [
        {
          locator: "line:1",
          label: "L1",
          kind: "text",
          excerpt: "world",
          region: { x: 0, y: 0, width: 10, height: 10, unit: "px" },
        },
      ],
      panelOpen: true,
      picking: false,
      focus: 1,
      scroll: true,
    });
    expect(cited.meta.citations?.citations?.[0]?.ref).toBe(1);

    // Load new bundle with force
    await session.apply("set_text", { text: "temp" });
    const loaded = await session.loadBundle(cid3, {
      force: true,
      signal: new AbortController().signal,
    });
    expect(loaded).toEqual({ revision: 3, bundleCid: cid3 });
    expect(session.state().meta.citations).toBeNull();

    unsubscribe();
    expect(states.length).toBeGreaterThanOrEqual(4);

    // Close is idempotent and blocks subsequent operations
    await session.close();
    await session.close();
    expect(session.status).toBe("closed");
    await expect(session.query("get_text")).rejects.toThrow(
      "Viewer session is closed",
    );
  });

  it("rejects unsupported bundle type CID and viewer without codec.save", async () => {
    const schema = { contentType: "application/vnd.ipab.test-2+text" };
    const viewer = makeViewer(schema, { withSave: false });
    const { supportedTypes } = await import("@ipab/viewer-sdk");
    const typeCid = (await supportedTypes(viewer))[0]!.typeCid;
    const wrongTypeCid = makeCid("wrong-type");
    const cid1 = makeCid("nosave-1");
    const cidWrong = makeCid("wrong-1");

    const storage: EditableViewerStorage = {
      open: (cid) =>
        Promise.resolve(
          cid === cidWrong
            ? makeBundle(cidWrong, wrongTypeCid, {})
            : makeBundle(cid1, typeCid, {
                "data.txt": new TextEncoder().encode("init"),
              }),
        ),
      save: () => Promise.resolve(cid1),
    };

    await expect(
      createEditableViewerSession({ viewer, bundleCid: cidWrong, storage }),
    ).rejects.toThrow("Unsupported bundle type CID");

    const session = await createEditableViewerSession({
      viewer,
      bundleCid: cid1,
      storage,
    });
    await session.apply("set_text", { text: "edited" });
    await expect(session.save()).rejects.toThrow("does not support saving");
    await session.close();
  });

  it("createEditableViewerMcpServer exposes all tools and handles errors cleanly", async () => {
    const schema = { contentType: "application/vnd.ipab.test-3+text" };
    const viewer = makeViewer(schema);
    const { supportedTypes } = await import("@ipab/viewer-sdk");
    const typeCid = (await supportedTypes(viewer))[0]!.typeCid;

    const cid1 = makeCid("mcp-1");
    const cid2 = makeCid("mcp-2");
    const bundles = new Map<string, ViewerBundleReader>([
      [
        cid1,
        makeBundle(cid1, typeCid, {
          "data.txt": new TextEncoder().encode("alpha"),
        }),
      ],
      [
        cid2,
        makeBundle(cid2, typeCid, {
          "data.txt": new TextEncoder().encode("beta"),
        }),
      ],
    ]);

    const storage: EditableViewerStorage = {
      open: (cid) => {
        const b = bundles.get(cid);
        if (!b) return Promise.reject(new Error(`Missing ${cid}`));
        return Promise.resolve(b);
      },
      save: () => Promise.resolve(cid2),
    };

    const customViewer: EditableViewerDefinition<TestModel> = {
      ...viewer,
      queries: {
        ...viewer.queries,
        custom: {
          description: "Custom schema query",
          viewUri: "ui://test/main",
          input: { parse: (v: unknown) => v },
          execute: (m) => ({
            content: [{ type: "text", text: m.text }],
          }),
        },
      },
    };
    const session = await createEditableViewerSession({
      viewer: customViewer,
      bundleCid: cid1,
      storage,
      signal: new AbortController().signal,
    });
    const server = createEditableViewerMcpServer(customViewer, session, {
      readAppAsset: () =>
        Promise.resolve(new TextEncoder().encode("<html></html>")),
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    const qOk = await client.callTool({ name: "get_text", arguments: {} });
    expect(qOk.isError).toBeFalsy();

    const customOk = await client.callTool({ name: "custom", arguments: {} });
    expect(customOk.isError).toBeFalsy();

    const qErr = await client.callTool({
      name: "get_text",
      arguments: { upper: "bad" },
    });
    expect(qErr.isError).toBe(true);

    const opOk = await client.callTool({
      name: "set_text",
      arguments: { text: "beta" },
    });
    expect(opOk.isError).toBe(false);

    const opErr = await client.callTool({
      name: "set_text",
      arguments: { text: "" },
    });
    expect(opErr.isError).toBe(true);

    const saveOk = await client.callTool({ name: "save", arguments: {} });
    expect(saveOk.isError).toBe(false);

    const loadOk = await client.callTool({
      name: "load_bundle",
      arguments: { bundleCid: cid1, force: true },
    });
    expect(loadOk.isError).toBe(false);

    const loadErr = await client.callTool({
      name: "load_bundle",
      arguments: { bundleCid: "not-a-cid" },
    });
    expect(loadErr.isError).toBe(true);

    const citeOk = await client.callTool({
      name: "set_citations",
      arguments: {
        citations: [
          {
            locator: "p:1",
            ref: 2,
            label: "P1",
            kind: "para",
            excerpt: "alpha",
            region: { x: 1, y: 2, width: 3, height: 4, unit: "ratio" },
          },
        ],
        panelOpen: true,
        picking: true,
        focus: "p:1",
        scroll: false,
      },
    });
    expect(citeOk.isError).toBe(false);

    const citeErr = await client.callTool({
      name: "set_citations",
      arguments: { panelOpen: "nope" },
    });
    expect(citeErr.isError).toBe(true);

    // Empty set_citations exercises omitted optional fields
    const emptyCite = await client.callTool({
      name: "set_citations",
      arguments: {},
    });
    expect(emptyCite.isError).toBe(false);

    const stateRes = await client.callTool({
      name: "session_state",
      arguments: {},
    });
    expect(stateRes.structuredContent).toBeTruthy();

    const closeRes = await client.callTool({ name: "close", arguments: {} });
    expect(closeRes.isError).toBe(false);

    // Save after close hits error path
    const saveAfterClose = await client.callTool({
      name: "save",
      arguments: {},
    });
    expect(saveAfterClose.isError).toBe(true);

    await client.close();
    await server.close();

    // Minimal viewer without views/queries/operators/assetRoot
    const bareViewer: EditableViewerDefinition<TestModel> = {
      name: "bare-viewer",
      version: "1.0.0",
      model: z.object({ text: z.string() }),
      codecs: viewer.codecs,
    };
    const bareSession = await createEditableViewerSession({
      viewer: bareViewer,
      bundleCid: cid1,
      storage,
    });
    const bareServer = createEditableViewerMcpServer(bareViewer, bareSession);
    await bareServer.close();
    await bareSession.close();
  });

  it("createEditableViewerKernelApp initializes and closes session via KernelApp lifecycle", async () => {
    const schema = { contentType: "application/vnd.ipab.test-4+text" };
    const viewer = makeViewer(schema);
    const { supportedTypes } = await import("@ipab/viewer-sdk");
    const typeCid = (await supportedTypes(viewer))[0]!.typeCid;
    const cid1 = makeCid("kapp-1");

    const storage: EditableViewerStorage = {
      open: () =>
        Promise.resolve(
          makeBundle(cid1, typeCid, {
            "data.txt": new TextEncoder().encode("kernel"),
          }),
        ),
      save: () => Promise.resolve(cid1),
    };

    const app = createEditableViewerKernelApp({
      viewer,
      bundleCid: cid1,
      appCid: makeCid("app-cid"),
      storage,
      readAppAsset: () =>
        Promise.resolve(new TextEncoder().encode("<html></html>")),
      onDiagnostic: () => {},
    });

    const controller = new AbortController();
    const ctx = {
      argv: [cid1],
      signal: controller.signal,
      client: {} as KernelClient,
      kernel: {
        client: {} as KernelClient,
        signal: controller.signal,
      },
      sendEvent: vi.fn(),
    } as unknown as KernelAppContext;

    const initResp = await app.request(
      ctx,
      encodePayloadBytes(
        new TextEncoder().encode(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "test", version: "1.0.0" },
            },
          }),
        ),
      ),
    );
    const decoded = JSON.parse(
      new TextDecoder().decode(decodePayloadBytes(initResp)),
    ) as { result?: { serverInfo?: { name?: string } } };
    expect(decoded.result?.serverInfo?.name).toBe("test-editable-viewer");
    await app.stop?.(ctx);

    // Minimal options (no appCid/bundleCid/readAppAsset/onDiagnostic, uses ctx.argv)
    const minimalApp = createEditableViewerKernelApp({ viewer, storage });
    const ctx2 = {
      argv: [cid1],
      signal: controller.signal,
      client: {} as KernelClient,
      kernel: {
        client: {} as KernelClient,
        signal: controller.signal,
      },
      sendEvent: vi.fn(),
    } as unknown as KernelAppContext;
    const initResp2 = await minimalApp.request(
      ctx2,
      encodePayloadBytes(
        new TextEncoder().encode(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "initialize",
            params: {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "test", version: "1.0.0" },
            },
          }),
        ),
      ),
    );
    expect(initResp2).toBeTruthy();
    await minimalApp.stop?.(ctx2);
  });
});
