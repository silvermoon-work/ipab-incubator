import { afterEach, describe, expect, it } from "vitest";
import { encodeSchema } from "@ipab/bundle/data";
import {
  createViewerSession,
  type ViewerBundleReader,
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

function streamOf(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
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
): Promise<ViewerBundleReader> {
  const schemaBlock = await encodeSchema(wikiBundleType);
  const files: Record<string, string> = {
    "wiki.yaml": WIKI_YAML,
    "overview.md":
      "# Overview\n\n## Key Findings\nSee [ARCH-002](./issues/ARCH-002.md) and [Appendix](./appendix.md)." +
      extra,
    "issues/ARCH-002.md":
      "# ARCH-002 Security Boundary\n\n## Impact\nBack to [Overview](../overview.md).",
    "appendix.md": "# Appendix\n\nExtra auto-discovered notes.",
    "findings.yaml": "count: 1\nitems:\n  - ARCH-002\n",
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
      expect("save" in wikiViewer.codecs[0]).toBe(false);
      expect(wikiViewer.operators).toBeUndefined();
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
});
