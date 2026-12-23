import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { encodePayloadBytes, decodePayloadBytes } from "@ipab/app-sdk";
import type { BundleType } from "@ipab/bundle";
import type { KernelClient } from "@ipab/kernel-client";
import { supportedTypes, type ViewerBundleReader } from "@ipab/viewer-sdk";
import {
  createEditableViewerKernelApp,
  createEditableViewerMcpServer,
  createEditableViewerSession,
  createKernelEditableStorage,
  defineEditableViewer,
  parseEditableViewerInput,
  stripIpabHostMarkers,
  type EditableViewerDefinition,
  type EditableViewerStorage,
} from "../src/server/editable-runtime.js";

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

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function toBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function makeRawCid(label: string): string {
  const digest = createHash("sha256").update(label).digest();
  const bytes = new Uint8Array(4 + digest.length);
  bytes[0] = 0x01;
  bytes[1] = 0x55;
  bytes[2] = 0x12;
  bytes[3] = 0x20;
  bytes.set(digest, 4);
  return `b${toBase32(bytes)}`;
}

function makeStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function makeBundleReader(
  cid: string,
  typeCid: string,
  files: Record<string, string>,
): ViewerBundleReader {
  const encoded: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) {
    encoded[k] = new TextEncoder().encode(v);
  }
  return {
    cid,
    typeCid,
    type: { contentType: "application/schema+json" },
    manifest: {
      entry: "data.txt",
      type: typeCid,
      title: "Test",
      description: "Desc",
    },
    files: Object.keys(encoded),
    readFile(path: string) {
      const bytes = encoded[path];
      if (!bytes) return Promise.reject(new Error(`Missing file: ${path}`));
      return Promise.resolve(makeStream(bytes));
    },
  };
}

interface TestModel {
  text: string;
}

const TEST_TYPE: BundleType = {
  contentType: "application/vnd.ipab.test-*+text",
};

function makeViewer(
  extra?: Partial<EditableViewerDefinition<TestModel>>,
): EditableViewerDefinition<TestModel> {
  return defineEditableViewer<TestModel>({
    name: "test-wiki-viewer",
    version: "1.0.0",
    assetRoot: "resources/mcp",
    model: z.object({ text: z.string() }),
    viewState: {
      description: "Active page",
      schema: z.object({ page: z.string() }).strict(),
      initial: () => ({ page: "home" }),
    },
    codecs: [
      {
        type: TEST_TYPE,
        async load(bundle) {
          const stream = await bundle.readFile("data.txt", {});
          const reader = stream.getReader();
          const chunks: Uint8Array[] = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
          }
          const total = chunks.reduce((n, c) => n + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          return { text: new TextDecoder().decode(merged) };
        },
        save(model) {
          return {
            files: {
              "data.txt": new TextEncoder().encode(model.text),
              "deleted.txt": null,
            },
            previewPath: "preview.html",
          };
        },
      },
    ],
    views: [
      {
        resourceUri: "ui://test-wiki-viewer/main.html",
        name: "Main",
        entry: "index.html",
        description: "Main view",
        assetRoot: "resources/mcp",
      },
    ],
    queries: {
      get_text: {
        description: "Read text",
        input: z.object({ prefix: z.string().optional() }).strict(),
        viewUri: "ui://test-wiki-viewer/main.html",
        execute(model: TestModel, input: { prefix?: string | undefined }) {
          const prefix = input.prefix ?? "";
          return {
            content: [{ type: "text", text: `${prefix}${model.text}` }],
            structuredContent: { text: `${prefix}${model.text}` },
          };
        },
      },
    },
    operators: {
      set_text: {
        description: "Set text",
        input: z.object({ text: z.string() }).strict(),
        apply(_model: TestModel, input: { text: string }) {
          return { model: { text: input.text }, touchedPaths: ["data.txt"] };
        },
      },
      set_with_result: {
        description: "Set text with custom result",
        input: { parse: (raw: unknown) => raw as { text: string } },
        apply(_model: TestModel, input: { text: string }) {
          return {
            model: { text: input.text },
            touchedPaths: ["data.txt"],
            result: {
              content: [{ type: "text", text: "custom" }],
              structuredContent: { custom: true },
            },
          };
        },
      },
    },
    ...extra,
  });
}

describe("wiki-viewer editable-runtime", () => {
  it("createKernelEditableStorage saves files and updates manifest previewPath", async () => {
    const typeCid = (await supportedTypes(makeViewer()))[0]!.typeCid;
    const cid1 = makeRawCid("wiki-base-1");
    const savedCid = makeRawCid("wiki-saved-1");
    const headCid = makeRawCid("wiki-head-1");

    const uploaded = new Map<string, string>();
    let counter = 0;

    const client = {
      uploadFile(bytes: Uint8Array) {
        const c = makeRawCid(`wiki-up-${++counter}`);
        uploaded.set(c, new TextDecoder().decode(bytes));
        return Promise.resolve({ cid: c });
      },
      content: {
        commit(req: { changes: Array<{ path: string; cid: string }> }) {
          for (const ch of req.changes) {
            const name = ch.path.split("/").pop() ?? "";
            if (name === ".bundle.yaml" || name === "ipab.yaml") {
              uploaded.set(name, uploaded.get(ch.cid) ?? "");
            }
          }
          return Promise.resolve({ headCid });
        },
        inspect() {
          return Promise.resolve({ cid: savedCid });
        },
      },
    } as unknown as KernelClient;

    const storage = createKernelEditableStorage(client);
    const base1 = makeBundleReader(cid1, typeCid, {
      ".bundle.yaml": "title: Wiki\npreview: old.html\n",
      "data.txt": "old",
    });
    expect(
      await storage.save({
        baseCid: cid1,
        baseBundle: base1,
        files: { "data.txt": new TextEncoder().encode("new") },
        previewPath: "next.html",
      }),
    ).toBe(savedCid);
    expect(uploaded.get(".bundle.yaml")).toContain('preview: "next.html"');

    const controller = new AbortController();
    const base2 = makeBundleReader(cid1, typeCid, {
      ".bundle.yaml": "title: Wiki",
      "data.txt": "old",
    });
    await storage.save({
      baseCid: cid1,
      baseBundle: base2,
      files: { "data.txt": new TextEncoder().encode("new") },
      previewPath: "added.html",
      signal: controller.signal,
    });
    expect(uploaded.get(".bundle.yaml")).toContain('preview: "added.html"');

    const base3 = makeBundleReader(cid1, typeCid, {
      "ipab.yaml": "title: Legacy\n",
      "data.txt": "old",
    });
    await storage.save({
      baseCid: cid1,
      baseBundle: base3,
      files: { "data.txt": new TextEncoder().encode("new") },
      previewPath: "legacy.html",
    });
    expect(uploaded.get("ipab.yaml")).toContain('preview: "legacy.html"');

    controller.abort();
    await expect(
      storage.save({
        baseCid: cid1,
        baseBundle: base1,
        files: {},
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it("createEditableViewerSession supports readOnly, viewState, apply, save, citations, loadBundle, and close", async () => {
    const typeCid = (await supportedTypes(makeViewer()))[0]!.typeCid;
    const cid1 = makeRawCid("wiki-s1");
    const cid2 = makeRawCid("wiki-s2");
    const bundles = new Map<string, ViewerBundleReader>([
      [cid1, makeBundleReader(cid1, typeCid, { "data.txt": "hello" })],
      [cid2, makeBundleReader(cid2, typeCid, { "data.txt": "reloaded" })],
    ]);

    const storage: EditableViewerStorage = {
      open(cid) {
        const b = bundles.get(cid);
        if (!b) return Promise.reject(new Error(`Unknown: ${cid}`));
        return Promise.resolve(b);
      },
      save(req) {
        const nextCid = makeRawCid("wiki-s-saved");
        const text = new TextDecoder().decode(req.files["data.txt"]!);
        bundles.set(
          nextCid,
          makeBundleReader(nextCid, typeCid, { "data.txt": text }),
        );
        return Promise.resolve(nextCid);
      },
    };

    const viewer = makeViewer();

    // Read-only session rejects apply and save
    const roSession = await createEditableViewerSession({
      viewer,
      bundleCid: cid1,
      storage,
      readOnly: true,
    });
    expect(roSession.readOnly).toBe(true);
    await expect(roSession.apply("set_text", { text: "x" })).rejects.toThrow(
      /read-only/i,
    );
    await expect(roSession.save()).rejects.toThrow(/read-only/i);
    await roSession.close();

    // Writable session
    const session = await createEditableViewerSession({
      viewer,
      bundleCid: cid1,
      storage,
    });
    expect(session.state().meta.viewState).toEqual({ page: "home" });
    const vs = session.setViewState({ page: "docs" });
    expect(vs.meta.viewState).toEqual({ page: "docs" });

    await session.apply("set_text", { text: "updated" });
    await expect(session.loadBundle(cid2)).rejects.toThrow(/unsaved/i);
    await session.save();
    await session.loadBundle(cid2);
    expect(session.state().model.text).toBe("reloaded");

    session.setCitations({
      panelOpen: true,
      picking: false,
      focus: 1,
      citations: [
        { locator: "data.txt#1", label: "Data", kind: "text", excerpt: "hi" },
      ],
    });

    await expect(session.apply("missing", {})).rejects.toThrow(
      /Unknown operator/,
    );
    await expect(session.query("missing", {})).rejects.toThrow(/Unknown query/);
    await expect(session.loadBundle("not-a-cid")).rejects.toThrow(
      /exact content Bundle CID/,
    );

    const badTypeCid = makeRawCid("wiki-bad-type");
    const badBundleCid = makeRawCid("wiki-bad-bundle");
    bundles.set(badBundleCid, makeBundleReader(badBundleCid, badTypeCid, {}));
    await expect(
      session.loadBundle(badBundleCid, { force: true }),
    ).rejects.toThrow(/Unsupported bundle type/);

    await session.close();
    await expect(session.apply("set_text", { text: "x" })).rejects.toThrow(
      /closed/i,
    );
    await expect(session.save()).rejects.toThrow(/closed/i);
    await expect(session.loadBundle(cid1)).rejects.toThrow(/closed/i);
  });

  it("createEditableViewerMcpServer and createEditableViewerKernelApp handle viewState, readOnly, and session_close", async () => {
    const typeCid = (await supportedTypes(makeViewer()))[0]!.typeCid;
    const cid1 = makeRawCid("wiki-mcp-1");
    const cid2 = makeRawCid("wiki-mcp-2");
    const bundles = new Map<string, ViewerBundleReader>([
      [cid1, makeBundleReader(cid1, typeCid, { "data.txt": "init" })],
      [cid2, makeBundleReader(cid2, typeCid, { "data.txt": "v2" })],
    ]);
    const storage: EditableViewerStorage = {
      open: (cid) => Promise.resolve(bundles.get(cid)!),
      save: (req) => {
        const nextCid = makeRawCid("wiki-mcp-saved");
        bundles.set(
          nextCid,
          makeBundleReader(nextCid, typeCid, {
            "data.txt": new TextDecoder().decode(req.files["data.txt"]!),
          }),
        );
        return Promise.resolve(nextCid);
      },
    };

    const viewer = makeViewer();
    const session = await createEditableViewerSession({
      viewer,
      bundleCid: cid1,
      storage,
    });
    const server = createEditableViewerMcpServer(viewer, session);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(st), client.connect(ct)]);

    expect(
      JSON.stringify(
        (
          await client.callTool({
            name: "get_text",
            arguments: { prefix: ">" },
          })
        ).content,
      ),
    ).toContain(">init");
    expect(
      JSON.stringify(
        (await client.callTool({ name: "get_view_state", arguments: {} }))
          .content,
      ),
    ).toContain("home");
    expect(
      JSON.stringify(
        (
          await client.callTool({
            name: "set_view_state",
            arguments: { state: { page: "guide" } },
          })
        ).content,
      ),
    ).toContain("guide");
    expect(
      (
        await client.callTool({
          name: "set_view_state",
          arguments: { state: { bad: 1 } },
        })
      ).isError,
    ).toBe(true);
    expect(
      (await client.callTool({ name: "set_text", arguments: { text: "a" } }))
        .isError,
    ).toBe(false);
    expect(
      (
        await client.callTool({
          name: "set_with_result",
          arguments: { text: "b" },
        })
      ).structuredContent,
    ).toEqual({ custom: true });
    expect(
      (
        await client.callTool({
          name: "set_text",
          arguments: { text: 123 as unknown as string },
        })
      ).isError,
    ).toBe(true);
    expect(
      (await client.callTool({ name: "save", arguments: {} })).isError,
    ).toBe(false);
    expect(
      (
        await client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: cid2, force: true },
        })
      ).isError,
    ).toBe(false);
    expect(
      (
        await client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: "bad" },
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await client.callTool({
          name: "set_citations",
          arguments: {
            panelOpen: true,
            picking: false,
            citations: [
              {
                locator: "data.txt#1",
                label: "L",
                kind: "text",
                excerpt: "hi",
              },
            ],
          },
        })
      ).isError,
    ).toBe(false);
    expect(
      (await client.callTool({ name: "set_citations", arguments: {} })).isError,
    ).toBe(false);
    expect(
      (await client.callTool({ name: "session_state", arguments: {} }))
        .structuredContent,
    ).toBeTruthy();
    expect(
      (await client.callTool({ name: "session_close", arguments: {} })).isError,
    ).toBe(false);
    expect(
      (await client.callTool({ name: "save", arguments: {} })).isError,
    ).toBe(true);

    await client.close();
    await server.close();

    // KernelApp with readOnly
    const app = createEditableViewerKernelApp({
      viewer,
      storage,
      readOnly: true,
    });
    const controller = new AbortController();
    const ctx = {
      argv: [cid1],
      signal: controller.signal,
      client: {} as KernelClient,
      kernel: { client: {} as KernelClient, signal: controller.signal },
      sendEvent: () => Promise.resolve(),
    };
    const reply = await app.request(
      ctx as never,
      encodePayloadBytes(
        new TextEncoder().encode(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-03-26",
              capabilities: {},
              clientInfo: { name: "test", version: "1.0.0" },
            },
          }),
        ),
      ),
    );
    const decoded = JSON.parse(
      new TextDecoder().decode(decodePayloadBytes(reply)),
    ) as { result?: { serverInfo?: { name?: string } } };
    expect(decoded.result?.serverInfo?.name).toBe("test-wiki-viewer");
    await app.stop?.(ctx as never);

    // Bare viewer without viewState/views/queries/operators
    const bareViewer = defineEditableViewer<TestModel>({
      name: "bare",
      version: "1.0.0",
      model: z.object({ text: z.string() }),
      codecs: viewer.codecs,
    });
    const bareSession = await createEditableViewerSession({
      viewer: bareViewer,
      bundleCid: cid1,
      storage,
    });
    expect(bareSession.bundle.cid).toBe(cid1);
    expect(bareSession.model.text).toBe("init");
    expect(bareSession.bundleCid).toBe(cid1);
    expect(bareSession.status).toBe("open");
    expect(() => bareSession.setViewState({})).toThrow(/does not declare/i);
    const bareServer = createEditableViewerMcpServer(bareViewer, bareSession);
    await bareServer.close();
    await bareSession.close();

    const ipabBase = makeBundleReader(cid1, typeCid, {
      "ipab.yaml": "title: T\n",
      "data.txt": "old",
    });
    const dotBase = makeBundleReader(cid1, typeCid, {
      ".bundle.yaml": "title: T\n",
      "data.txt": "old",
    });
    const mockClient = {
      uploadFile: (bytes: Uint8Array) =>
        Promise.resolve({
          cid: makeRawCid(`f-${bytes.byteLength}`),
          size: bytes.byteLength,
        }),
      content: {
        commit: () => Promise.resolve({ headCid: makeRawCid("head") }),
        inspect: () =>
          Promise.resolve({
            node: {
              kind: "bundle",
              cid: cid1,
              tid: "bafyreibkbxmo7oala3bmzgzfqco3n5enfkvgrduy7xo3obfe53hgzrusom",
              title: "T",
              description: "D",
            },
          }),
        list: () =>
          Promise.resolve({
            entries: [
              {
                name: ".bundle.yaml",
                path: ".bundle.yaml",
                size: 64,
                kind: "file",
                cid: cid1,
              },
              {
                name: "schema.json",
                path: "schema.json",
                size: 32,
                kind: "file",
                cid: typeCid,
              },
              {
                name: "data.txt",
                path: "data.txt",
                size: 2,
                kind: "file",
                cid: cid1,
              },
            ],
            next: null,
          }),
      },
      downloadFile: (req: { target: { path: string } }) =>
        Promise.resolve({
          stream: Readable.from([
            new TextEncoder().encode(
              req.target.path === "/.bundle.yaml"
                ? `type: schema.json\ntitle: T\ndescription: D\nentry: data.txt\n`
                : req.target.path === "/schema.json"
                  ? JSON.stringify({
                      contentType: "application/vnd.ipab.test+text",
                    })
                  : "v1",
            ),
          ]),
        }),
    } as unknown as KernelClient;
    const kernelStorage = createKernelEditableStorage(mockClient);
    await kernelStorage.open(cid1);
    await kernelStorage.save({
      baseCid: cid1,
      baseBundle: ipabBase,
      files: { "data.txt": new TextEncoder().encode("new") },
      previewPath: "p.svg",
      signal: new AbortController().signal,
    });
    await kernelStorage.save({
      baseCid: cid1,
      baseBundle: dotBase,
      files: { "data.txt": new TextEncoder().encode("new") },
      previewPath: "p.svg",
    });
    await kernelStorage.save({
      baseCid: cid1,
      files: { "data.txt": null },
      previewPath: "p.svg",
      signal: new AbortController().signal,
    });
    await kernelStorage.save({
      baseCid: cid1,
      files: { "data.txt": new TextEncoder().encode("x") },
    });
    await kernelStorage.save({
      baseCid: cid1,
      baseBundle: makeBundleReader(cid1, typeCid, { "data.txt": "old" }),
      files: { "data.txt": new TextEncoder().encode("new") },
      previewPath: "p.svg",
    });

    const appWithOpts = createEditableViewerKernelApp({
      viewer: bareViewer,
      bundleCid: cid1,
      appCid: cid1,
      storage: kernelStorage,
      readAppAsset: () => Promise.resolve(new Uint8Array([1])),
      onDiagnostic: () => {},
    });
    expect(appWithOpts).toBeDefined();
  });
});
