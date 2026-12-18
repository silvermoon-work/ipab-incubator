import { afterEach, describe, expect, it } from "vitest";
import { encodeSchema } from "@ipab/bundle/data";
import {
  createViewerSession,
  type ViewerBundleReader,
  type ViewerFilePatch,
  type ViewerStorage,
} from "@ipab/viewer-sdk";
import { createViewerMcpServer, MCP_APPS_MIME_TYPE } from "@ipab/viewer-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  resetActivePageState,
  supportedTypes,
  WIKI_VIEWER_ENTRY,
  WIKI_VIEWER_URI,
  wikiBundleType,
  wikiViewer,
} from "../src/server/app.js";

const SAMPLE_CID =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

const WIKI_YAML = [
  "title: IPAB Core Review Wiki",
  "description: Architecture review knowledge base",
  "home: overview.md",
  "nav:",
  "  - title: Executive Summary",
  "    items:",
  "      - title: Overview",
  "        path: overview.md",
  "  - title: Critical Blockers",
  "    items:",
  "      - title: ARCH-002 Security",
  "        path: issues/ARCH-002.md",
  "        badge: P0",
  "  - title: Data",
  "    collapsed: true",
  "    items:",
  "      - title: Findings",
  "        path: findings.yaml",
].join("\n");

function streamOf(text: string | Uint8Array): ReadableStream<Uint8Array> {
  const bytes =
    typeof text === "string" ? new TextEncoder().encode(text) : text;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function createMockBundle(
  cid = SAMPLE_CID,
  extra = "",
  overrides: Record<string, string | Uint8Array> = {},
): Promise<ViewerBundleReader> {
  const schemaBlock = await encodeSchema(wikiBundleType);
  const files: Record<string, string | Uint8Array> = {
    "wiki.yaml": WIKI_YAML,
    "overview.md":
      "# Overview\n\n## Key Findings\nSee [ARCH-002](./issues/ARCH-002.md) and [Appendix](./appendix.md)." +
      extra,
    "issues/ARCH-002.md":
      "# ARCH-002 Security Boundary\n\n## Impact\nBack to [Overview](../overview.md).",
    "appendix.md": "# Appendix\n\nExtra auto-discovered notes.",
    "findings.yaml": "count: 1\nitems:\n  - ARCH-002\n",
    ...overrides,
  };

  return {
    cid,
    typeCid: schemaBlock.cid.toString(),
    type: wikiBundleType,
    manifest: {
      title: "IPAB Core Review Wiki",
      description: "Architecture review knowledge base",
      entry: "wiki.yaml",
      type: ".bundle-type.yaml",
    },
    files: Object.keys(files),
    readFile(path) {
      const content = files[path];
      if (content === undefined) {
        return Promise.reject(new Error(`Missing file: ${path}`));
      }
      return Promise.resolve(streamOf(content));
    },
  };
}

function createMockStorage(bundle: ViewerBundleReader): ViewerStorage {
  return {
    open: () => Promise.resolve(bundle),
    save: () => Promise.reject(new Error("Read-only viewer")),
    submit: () => Promise.resolve(),
  };
}

describe("wiki-viewer MCP server", { tags: ["unit"] }, () => {
  afterEach(() => {
    resetActivePageState();
  });

  it("derives canonical supportedTypes schema CID", async () => {
    const types = await supportedTypes(wikiViewer);
    expect(types).toHaveLength(1);
    expect(types[0]?.type.contentType).toBe("application/yaml");
    expect(types[0]?.typeCid).toMatch(/^bafyrei/);
  });

  it("exposes overview, read_page, search_wiki, navigate_page, and UI resource", async () => {
    const bundle = await createMockBundle();
    const nextCid =
      "bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
    const nextBundle = await createMockBundle(
      nextCid,
      "\nUpdated bundle content.",
    );
    const session = await createViewerSession({
      viewer: wikiViewer,
      storage: {
        ...createMockStorage(bundle),
        open: (cid) => Promise.resolve(cid === nextCid ? nextBundle : bundle),
      },
      bundleCid: SAMPLE_CID,
      readOnly: true,
    });

    const server = createViewerMcpServer(wikiViewer, session, {
      readAppAsset: (assetPath) => {
        if (assetPath === WIKI_VIEWER_ENTRY) {
          return Promise.resolve(
            new TextEncoder().encode(
              "<!doctype html><div id='wiki-root'></div>",
            ),
          );
        }
        return Promise.reject(new Error(`Unexpected asset: ${assetPath}`));
      },
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "wiki-test-client", version: "0.0.0" });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      expect("save" in wikiViewer.codecs[0]).toBe(true);
      const { tools } = await client.listTools();
      for (const name of [
        "get_wiki_overview",
        "read_page",
        "search_wiki",
        "navigate_page",
      ]) {
        const tool = tools.find((tool) => tool.name === name);
        expect(tool?.annotations?.readOnlyHint).toBe(true);
        expect(tool?._meta?.ui).toMatchObject({ visibility: ["model", "app"] });
      }
      expect(tools.some((tool) => tool.name === "save")).toBe(false);
      expect(tools.some((tool) => tool.name === "update_page")).toBe(false);
      await expect(
        session.apply("update_page", {
          path: "overview.md",
          content: "Forbidden",
        }),
      ).rejects.toThrow(/Read-only/);
      await expect(session.save()).rejects.toThrow(/Read-only/);
      for (const name of ["load_bundle", "set_citations"]) {
        expect(
          tools.find((tool) => tool.name === name)?._meta?.ui,
        ).toMatchObject({ visibility: ["model"] });
      }
      // 0. session_state returns lightweight model (only initialPage body, not all pages)
      const stateRes = await client.callTool({
        name: "session_state",
        arguments: {},
      });
      const stateSc = stateRes.structuredContent as Record<string, unknown>;
      const stateModel = stateSc.model as Record<string, unknown>;
      expect(stateModel.pageIndex).toBeDefined();
      expect(stateModel.pages).toBeUndefined();
      expect((stateModel.initialPage as Record<string, unknown>).path).toBe(
        "overview.md",
      );
      expect(JSON.stringify(stateModel)).not.toContain(
        "Extra auto-discovered notes.",
      );

      // 1. Overview
      const overview = await client.callTool({
        name: "get_wiki_overview",
        arguments: {},
      });
      const overviewSc = overview.structuredContent as Record<string, unknown>;
      expect(overviewSc.title).toBe("IPAB Core Review Wiki");
      expect(overviewSc.activePath).toBe("overview.md");
      expect(overviewSc.activeSeq).toBe(0);
      expect((overviewSc.stats as Record<string, number>).totalPages).toBe(4);

      // 2. Read page with backlinks and headings
      const readRes = await client.callTool({
        name: "read_page",
        arguments: { path: "issues/ARCH-002.md" },
      });
      const readSc = readRes.structuredContent as Record<string, unknown>;
      expect(readSc.path).toBe("issues/ARCH-002.md");
      expect(readSc.badge).toBe("P0");
      expect(readSc.backlinks).toEqual([
        {
          path: "overview.md",
          title: "Overview",
          groupTitle: "Executive Summary",
        },
      ]);

      // 3. Search
      const searchRes = await client.callTool({
        name: "search_wiki",
        arguments: { query: "security boundary", limit: 5 },
      });
      const searchSc = searchRes.structuredContent as Record<string, unknown>;
      expect(searchSc.totalHits).toBe(1);

      // 4. Navigate page updates activePath & activeSeq
      const navRes = await client.callTool({
        name: "navigate_page",
        arguments: { path: "issues/ARCH-002" },
      });
      const navSc = navRes.structuredContent as Record<string, unknown>;
      expect(navSc.activePath).toBe("issues/ARCH-002.md");
      expect(navSc.activeSeq).toBe(1);

      const overviewAfter = await client.callTool({
        name: "get_wiki_overview",
        arguments: {},
      });
      const afterSc = overviewAfter.structuredContent as Record<
        string,
        unknown
      >;
      expect(afterSc.activePath).toBe("issues/ARCH-002.md");
      expect(afterSc.activeSeq).toBe(1);

      // 5. viewState bidirectional sync via get_view_state / set_view_state
      const initialViewState = await client.callTool({
        name: "get_view_state",
        arguments: {},
      });
      expect(initialViewState.structuredContent).toMatchObject({
        viewState: { activePage: "overview.md" },
      });

      const updatedViewState = await client.callTool({
        name: "set_view_state",
        arguments: { state: { activePage: "issues/ARCH-002.md" } },
      });
      expect(updatedViewState.isError).not.toBe(true);
      expect(session.state().meta.viewState).toEqual({
        activePage: "issues/ARCH-002.md",
      });
      expect(session.revision).toBe(0);
      expect(session.dirty).toBe(false);

      // 6. UI resource served with MCP Apps MIME type
      const resource = await client.readResource({ uri: WIKI_VIEWER_URI });
      expect(resource.contents[0]?.mimeType).toBe(MCP_APPS_MIME_TYPE);

      const cited = await client.callTool({
        name: "set_citations",
        arguments: {
          citations: [
            { locator: "wiki/overview.md/heading/overview", ref: 1 },
            { locator: "wiki/overview.md/heading/key-findings", ref: 2 },
          ],
          panelOpen: true,
          picking: true,
          focus: 2,
        },
      });
      expect(cited.isError).not.toBe(true);
      expect(session.state().meta.citations).toMatchObject({
        seq: 1,
        panelOpen: true,
        picking: true,
        focus: 2,
        citations: [{ ref: 1 }, { ref: 2 }],
      });
      expect(session.revision).toBe(0);
      expect(session.dirty).toBe(false);

      const loaded = await client.callTool({
        name: "load_bundle",
        arguments: { bundleCid: nextCid },
      });
      expect(loaded.isError).not.toBe(true);
      expect(session.state().meta).toMatchObject({
        revision: 1,
        confirmedCid: nextCid,
        dirty: false,
        bundle: { cid: nextCid },
        viewState: { activePage: "overview.md" },
      });
      const updatedPage = await client.callTool({
        name: "read_page",
        arguments: { path: "overview.md" },
      });
      const updatedContent = updatedPage.structuredContent as Record<
        string,
        unknown
      >;
      expect(updatedContent.content).toContain("Updated bundle content.");
      const updatedOverview = await client.callTool({
        name: "get_wiki_overview",
        arguments: {},
      });
      expect(updatedOverview.structuredContent).toMatchObject({
        activePath: "overview.md",
      });
    } finally {
      await client.close();
      await server.close();
      await session.close();
    }
  });

  it("edits through model-only MCP tools, isolates drafts, and saves lossless reloadable Bundles", async () => {
    const binary = new Uint8Array([0, 0xff, 0x80]);
    const input = await createMockBundle(SAMPLE_CID, "", {
      ".private.txt": "private companion",
      "assets/logo.bin": binary,
      "unlisted.txt": "unlisted companion",
    });
    const bundles = new Map([[input.cid, input]]);
    const patches: ViewerFilePatch[] = [];
    let failSave = true;
    const storage: ViewerStorage = {
      open(cid) {
        const reader = bundles.get(cid);
        if (!reader) throw new Error(`Unknown Bundle: ${cid}`);
        return Promise.resolve(reader);
      },
      async save({ baseCid, files }) {
        if (failSave) throw new Error("storage offline");
        const base = bundles.get(baseCid);
        if (!base) throw new Error(`Unknown base: ${baseCid}`);
        const cid = (
          await encodeSchema({
            contentType: "application/json",
            schema: { const: `wiki-save-${String(bundles.size)}` },
          })
        ).cid.toString();
        patches.push(files);
        bundles.set(cid, {
          ...base,
          cid,
          readFile: (path, options) =>
            Object.hasOwn(files, path)
              ? Promise.resolve(streamOf(files[path]!))
              : base.readFile(path, options),
        });
        return cid;
      },
      submit: () => Promise.resolve(),
    };
    const session = await createViewerSession({
      viewer: wikiViewer,
      bundleCid: SAMPLE_CID,
      storage,
    });
    const independent = await createViewerSession({
      viewer: wikiViewer,
      bundleCid: SAMPLE_CID,
      storage,
    });
    const server = createViewerMcpServer(wikiViewer, session);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "wiki-editor-test", version: "0.0.0" });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    const updates: Array<{ revision: number; dirty: boolean }> = [];
    const unsubscribe = session.subscribe((state) => {
      updates.push(state.meta);
    });
    try {
      const { tools } = await client.listTools();
      for (const name of ["update_page", "save"]) {
        const tool = tools.find((tool) => tool.name === name);
        expect(tool?._meta?.ui).toMatchObject({ visibility: ["model"] });
        expect(tool?.annotations?.readOnlyHint).not.toBe(true);
      }
      const edited = await client.callTool({
        name: "update_page",
        arguments: {
          path: "./issues/ARCH-002",
          content: "# Revised\n\n## Fresh heading\n\nQuasar marker.",
        },
      });
      expect(edited.isError).not.toBe(true);
      expect(session.state().meta).toMatchObject({
        revision: 1,
        dirty: true,
        confirmedCid: SAMPLE_CID,
      });
      await client.callTool({
        name: "update_page",
        arguments: {
          path: "issues/ARCH-002.md",
          content: "# Revised\n\n## Fresh heading\n\nQuasar marker.",
        },
      });
      expect(session.revision).toBe(1);
      const replaceUnsaved = await client.callTool({
        name: "load_bundle",
        arguments: { bundleCid: SAMPLE_CID },
      });
      expect(replaceUnsaved.isError).toBe(true);
      expect(session.dirty).toBe(true);
      expect(
        session.state().model.pageIndex["overview.md"]?.backlinkCount,
      ).toBe(0);
      const read = await client.callTool({
        name: "read_page",
        arguments: { path: "issues/ARCH-002.md" },
      });
      expect(read.structuredContent).toMatchObject({
        content: "# Revised\n\n## Fresh heading\n\nQuasar marker.",
        headings: [
          { text: "Revised", id: "revised" },
          { text: "Fresh heading", id: "fresh-heading" },
        ],
      });
      await client.callTool({
        name: "navigate_page",
        arguments: { path: "issues/ARCH-002.md" },
      });
      const active = await client.callTool({
        name: "get_wiki_overview",
        arguments: {},
      });
      expect(active.structuredContent).toMatchObject({
        activePath: "issues/ARCH-002.md",
      });
      const search = await client.callTool({
        name: "search_wiki",
        arguments: { query: "quasar" },
      });
      expect(search.structuredContent).toMatchObject({ totalHits: 1 });
      const other = await independent.query("read_page", {
        path: "issues/ARCH-002.md",
      });
      expect(other.structuredContent?.content).toContain("Security Boundary");
      expect(independent.dirty).toBe(false);
      expect(JSON.stringify(session.state().model)).not.toContain(
        "Quasar marker",
      );
      const beforeSave = session.state().model;
      const failedSave = await client.callTool({ name: "save", arguments: {} });
      expect(failedSave.isError).toBe(true);
      expect(JSON.stringify(failedSave)).toContain("storage offline");
      expect(session.dirty).toBe(true);
      expect(session.confirmedCid).toBe(SAMPLE_CID);
      failSave = false;
      const saved = await client.callTool({ name: "save", arguments: {} });
      expect(saved.isError).not.toBe(true);
      expect(session.dirty).toBe(false);
      expect(session.confirmedCid).not.toBe(SAMPLE_CID);
      expect(Object.keys(patches[0]!)).toEqual(["issues/ARCH-002.md"]);
      const persisted = await storage.open(session.confirmedCid, {});
      expect(
        await new Response(await persisted.readFile("wiki.yaml")).text(),
      ).toBe(WIKI_YAML);
      expect(
        await new Response(await persisted.readFile(".private.txt")).text(),
      ).toBe("private companion");
      expect(
        await new Response(await persisted.readFile("unlisted.txt")).text(),
      ).toBe("unlisted companion");
      expect(
        new Uint8Array(
          await new Response(
            await persisted.readFile("assets/logo.bin"),
          ).arrayBuffer(),
        ),
      ).toEqual(binary);
      const reopened = await createViewerSession({
        viewer: wikiViewer,
        bundleCid: session.confirmedCid,
        storage,
      });
      try {
        expect(reopened.state().model).toEqual(beforeSave);
      } finally {
        await reopened.close();
      }
      await client.callTool({
        name: "update_page",
        arguments: { path: "findings.yaml", content: "count: 2\n" },
      });
      const savedAgain = await client.callTool({ name: "save", arguments: {} });
      expect(savedAgain.isError).not.toBe(true);
      expect(Object.keys(patches[1]!).sort()).toEqual([
        "findings.yaml",
        "issues/ARCH-002.md",
      ]);
      expect(updates).toContainEqual(
        expect.objectContaining({ revision: 1, dirty: true }),
      );
      expect(updates).toContainEqual(
        expect.objectContaining({ revision: 2, dirty: false }),
      );
      const invalid = await client.callTool({
        name: "update_page",
        arguments: { path: "../outside.md", content: "" },
      });
      expect(invalid.isError).toBe(true);
      expect(session.revision).toBe(2);
    } finally {
      unsubscribe();
      await client.close();
      await server.close();
      await session.abort();
      await independent.close();
    }
  });
});
