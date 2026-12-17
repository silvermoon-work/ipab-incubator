import { readFile } from "node:fs/promises";
import { encodeSchema } from "@ipab/bundle/data";
import {
  createViewerMcpServer,
  createViewerSession,
  type ViewerBundleReader,
  type ViewerStorage,
} from "@ipab/viewer-sdk";
import {
  createOrderCheckoutSampleDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { UML_VIEWER_URI, supportedTypes, umlViewer } from "../src/app.js";
import { MAX_UML_DOCUMENT_BYTES, umlViewerCodec } from "../src/codec.js";

function streamFromBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function createViewerFixture(
  doc: UmlDocument,
  extraDocs: Record<string, UmlDocument> = {},
) {
  const typeCid = (await encodeSchema(umlViewerCodec.type)).cid.toString();
  const inputCid = (
    await encodeSchema({
      contentType: "application/json",
      schema: { const: "uml-viewer-input" },
    })
  ).cid.toString();
  const docsByCid = new Map<string, UmlDocument>([[inputCid, doc]]);
  for (const [cid, extraDoc] of Object.entries(extraDocs)) {
    docsByCid.set(cid, extraDoc);
  }
  let submittedCid: string | undefined;

  const storage: ViewerStorage = {
    open(cid) {
      const matched = docsByCid.get(cid);
      if (!matched) {
        return Promise.reject(new Error(`Unexpected CID: ${cid}`));
      }
      const payload = new TextEncoder().encode(
        `${JSON.stringify(matched, null, 2)}\n`,
      );
      return Promise.resolve({
        cid,
        typeCid,
        type: umlViewerCodec.type,
        manifest: {
          title: matched.title,
          description: matched.description ?? "",
          entry: "diagram.json",
          type: ".bundle-type.yaml",
        },
        files: ["diagram.json"],
        readFile(path) {
          if (path !== "diagram.json") {
            return Promise.reject(new Error(`Missing file: ${path}`));
          }
          return Promise.resolve(streamFromBytes(payload));
        },
      });
    },
    save() {
      return Promise.reject(new Error("Read-only viewer prohibits saving"));
    },
    submit(cid) {
      submittedCid = cid;
      return Promise.resolve();
    },
  };

  const session = await createViewerSession({
    viewer: umlViewer,
    bundleCid: inputCid,
    storage,
  });

  const server = createViewerMcpServer(umlViewer, session, {
    readAppAsset: (entry) => {
      if (entry === "resources/mcp/index.html") {
        return Promise.resolve(
          new TextEncoder().encode(
            '<!doctype html><html><body><div id="app"></div></body></html>',
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected asset: ${entry}`));
    },
  });

  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "uml-viewer-test", version: "1.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    typeCid,
    inputCid,
    session,
    server,
    client,
    submitted: () => submittedCid,
    async dispose() {
      await client.close();
      await server.close();
    },
  };
}

describe("UML Viewer schema & codec", { tags: ["unit"] }, () => {
  it("keeps schemas/uml-studio.json byte-identical to packages/uml-core/schemas/uml-studio.json", async () => {
    const [coreSchema, viewerSchema] = await Promise.all([
      readFile(
        new URL(
          "../../../packages/uml-core/schemas/uml-studio.json",
          import.meta.url,
        ),
      ),
      readFile(new URL("../schemas/uml-studio.json", import.meta.url)),
    ]);
    expect(Buffer.compare(viewerSchema, coreSchema)).toBe(0);

    const types = await supportedTypes(umlViewer);
    expect(types).toHaveLength(1);
    const expectedCid = (
      await encodeSchema(umlViewerCodec.type)
    ).cid.toString();
    expect(types[0]?.typeCid).toBe(expectedCid);
  });

  it("loads valid UML documents and enforces UTF-8, JSON, schema, semantic, and 4 MiB limits", async () => {
    const sample = createOrderCheckoutSampleDocument();
    const makeReader = (bytes: Uint8Array): ViewerBundleReader => ({
      cid: "bafy-test",
      typeCid: "bafy-type",
      type: umlViewerCodec.type,
      manifest: {
        title: "Test",
        description: "",
        entry: "diagram.json",
        type: ".bundle-type.yaml",
      },
      files: ["diagram.json"],
      readFile: () => Promise.resolve(streamFromBytes(bytes)),
    });

    const controller = new AbortController();
    const loaded = await umlViewerCodec.load(
      makeReader(new TextEncoder().encode(JSON.stringify(sample))),
      { signal: controller.signal },
    );
    expect(loaded).toEqual(sample);

    // Invalid UTF-8
    await expect(
      umlViewerCodec.load(makeReader(new Uint8Array([0xff, 0xfe, 0xfd])), {}),
    ).rejects.toThrow();

    // Invalid JSON
    await expect(
      umlViewerCodec.load(
        makeReader(new TextEncoder().encode("{not-json")),
        {},
      ),
    ).rejects.toThrow();

    // Schema error
    await expect(
      umlViewerCodec.load(
        makeReader(new TextEncoder().encode(JSON.stringify({ bad: true }))),
        {},
      ),
    ).rejects.toThrow();

    // Semantic validation error (dangling transition target)
    const broken = structuredClone(sample);
    broken.backbone.stateMachines[0]!.transitions[0]!.targetStateId =
      "non-existent-state";
    await expect(
      umlViewerCodec.load(
        makeReader(new TextEncoder().encode(JSON.stringify(broken))),
        {},
      ),
    ).rejects.toThrow();

    // Exceeds MAX_UML_DOCUMENT_BYTES
    const oversized = new Uint8Array(MAX_UML_DOCUMENT_BYTES + 16);
    oversized.fill(0x20);
    await expect(
      umlViewerCodec.load(makeReader(oversized), {}),
    ).rejects.toThrow();

    // ViewerCodec strictly has no save method
    expect("save" in umlViewerCodec).toBe(false);
  });
});

describe(
  "TC-015: UML Viewer strictly read-only MCP Server contract",
  { tags: ["unit"] },
  () => {
    it("registers read-only queries and viewer lifecycle tools without write/save/draft tools", async () => {
      const sample = createOrderCheckoutSampleDocument();
      const fx = await createViewerFixture(sample);
      try {
        expect(fx.session.readOnly).toBe(true);

        const listed = await fx.client.listTools();
        const toolNames = listed.tools.map((t) => t.name).sort();
        const expectedQueries = [
          "export_mermaid",
          "export_svg",
          "get_backbone",
          "get_document_summary",
          "get_view",
          "inspect_element",
          "inspect_view_layout",
          "render_view_snapshot",
          "validate_document",
        ];

        expect(toolNames).toEqual(
          [
            ...expectedQueries,
            "close",
            "load_bundle",
            "session_state",
            "session_suspend",
            "set_citations",
          ].sort(),
        );

        // Verify zero forbidden write/save/draft tools
        for (const forbidden of [
          "save",
          "restore_draft",
          "discard_draft",
          "upsert_state",
          "delete_state",
          "upsert_transition",
          "import_mermaid",
          "auto_layout_state_view",
        ]) {
          expect(toolNames).not.toContain(forbidden);
        }

        // Verify every query is annotated readOnlyHint: true and visible to both model & app
        for (const q of expectedQueries) {
          const tool = listed.tools.find((t) => t.name === q);
          expect(tool?.annotations?.readOnlyHint).toBe(true);
          expect(
            (tool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui
              ?.visibility,
          ).toEqual(["model", "app"]);
        }

        // Verify model-only built-in tools
        for (const modelTool of ["load_bundle", "set_citations"]) {
          const tool = listed.tools.find((t) => t.name === modelTool);
          expect(
            (tool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui
              ?.visibility,
          ).toEqual(["model"]);
        }

        // Verify view resource URI
        const resources = await fx.client.listResources();
        expect(resources.resources.map((r) => r.uri)).toContain(UML_VIEWER_URI);
        const readRes = await fx.client.readResource({ uri: UML_VIEWER_URI });
        const content = readRes.contents[0] as {
          mimeType?: string;
          text?: string;
          _meta?: { ui?: { assetEntry?: string } };
        };
        expect(content.mimeType).toBe("text/html;profile=mcp-app");
        expect(content._meta?.ui?.assetEntry).toBe("resources/mcp/index.html");
        expect(content.text).toContain('<div id="app"></div>');

        // Verify session_state returns ViewerSessionMeta with readOnly: true
        const stateRes = await fx.client.callTool({
          name: "session_state",
          arguments: {},
        });
        expect(stateRes.isError).not.toBe(true);
        const stateObj = z
          .object({
            model: z.object({ id: z.string() }),
            meta: z.record(z.string(), z.unknown()),
          })
          .parse(stateRes.structuredContent);
        expect(stateObj.model.id).toBe(sample.id);
        expect(stateObj.meta).toMatchObject({
          status: "open",
          readOnly: true,
          dirty: false,
          revision: 0,
          confirmedCid: fx.inputCid,
          bundle: { cid: fx.inputCid, typeCid: fx.typeCid },
        });

        // Call every read-only query
        const summaryRes = await fx.client.callTool({
          name: "get_document_summary",
          arguments: {},
        });
        expect(summaryRes.isError).not.toBe(true);
        expect(summaryRes.structuredContent).toMatchObject({
          id: "doc-order-checkout",
          counts: { entities: 5, events: 5, views: 2 },
        });

        const backboneAll = await fx.client.callTool({
          name: "get_backbone",
          arguments: {},
        });
        expect(backboneAll.isError).not.toBe(true);
        expect(backboneAll.structuredContent).toHaveProperty("entities");

        const backboneEntities = await fx.client.callTool({
          name: "get_backbone",
          arguments: { section: "entities" },
        });
        expect(backboneEntities.isError).not.toBe(true);
        expect(backboneEntities.structuredContent).not.toHaveProperty("events");

        const viewRes = await fx.client.callTool({
          name: "get_view",
          arguments: { viewId: "view-order-state" },
        });
        expect(viewRes.isError).not.toBe(true);
        expect(viewRes.structuredContent).toHaveProperty("stateMachine");

        const inspectElem = await fx.client.callTool({
          name: "inspect_element",
          arguments: { elementId: "pending", viewId: "view-order-state" },
        });
        expect(inspectElem.isError).not.toBe(true);
        expect(inspectElem.structuredContent).toMatchObject({
          elementId: "pending",
          elementKind: "state",
        });

        const inspectEntity = await fx.client.callTool({
          name: "inspect_element",
          arguments: { elementId: "order-service" },
        });
        expect(inspectEntity.isError).not.toBe(true);
        expect(inspectEntity.structuredContent).toMatchObject({
          elementKind: "entity",
        });

        const layoutRes = await fx.client.callTool({
          name: "inspect_view_layout",
          arguments: { viewId: "view-order-state" },
        });
        expect(layoutRes.isError).not.toBe(true);
        expect(layoutRes.structuredContent).toMatchObject({
          viewId: "view-order-state",
          kind: "state",
        });

        const validRes = await fx.client.callTool({
          name: "validate_document",
          arguments: {},
        });
        expect(validRes.isError).not.toBe(true);
        expect(validRes.structuredContent).toMatchObject({
          valid: true,
          errors: [],
        });

        const svgFull = await fx.client.callTool({
          name: "export_svg",
          arguments: { viewId: "view-order-state" },
        });
        expect(svgFull.isError).not.toBe(true);
        expect(
          z.object({ svg: z.string() }).parse(svgFull.structuredContent).svg,
        ).toContain("<svg");

        const svgCrop = await fx.client.callTool({
          name: "export_svg",
          arguments: {
            viewId: "view-order-state",
            elementIds: ["pending", "confirmed"],
            padding: 16,
          },
        });
        expect(svgCrop.isError).not.toBe(true);
        expect(
          z
            .object({ exportedElementIds: z.array(z.string()) })
            .parse(svgCrop.structuredContent).exportedElementIds,
        ).toContain("pending");

        const mermaidRes = await fx.client.callTool({
          name: "export_mermaid",
          arguments: { viewId: "view-checkout-seq" },
        });
        expect(mermaidRes.isError).not.toBe(true);
        expect(mermaidRes.structuredContent).toMatchObject({
          diagramType: "sequenceDiagram",
        });

        const snapshotFull = await fx.client.callTool({
          name: "render_view_snapshot",
          arguments: { viewId: "view-order-state" },
        });
        expect(snapshotFull.isError).not.toBe(true);
        expect(snapshotFull.structuredContent).toMatchObject({
          viewId: "view-order-state",
          viewKind: "state",
          downscaled: false,
        });
        const fullContent = snapshotFull.content as Array<{
          type: string;
          mimeType?: string;
          data?: string;
        }>;
        const fullImage = fullContent.find((c) => c.type === "image");
        expect(fullImage?.mimeType).toBe("image/png");
        expect(
          Buffer.from(fullImage?.data ?? "", "base64")
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ),
        ).toBe(true);

        const snapshotCrop = await fx.client.callTool({
          name: "render_view_snapshot",
          arguments: {
            viewId: "view-checkout-seq",
            elementIds: ["msg-authorize-payment"],
            padding: 16,
            scale: 1,
            maxWidth: 800,
          },
        });
        expect(snapshotCrop.isError).not.toBe(true);
        expect(snapshotCrop.structuredContent).toMatchObject({
          viewId: "view-checkout-seq",
          viewKind: "sequence",
        });

        // close submits original immutable input bundleCid
        const closeRes = await fx.client.callTool({
          name: "close",
          arguments: {},
        });
        expect(closeRes.isError).not.toBe(true);
        expect(closeRes.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: fx.inputCid,
        });
        expect(fx.submitted()).toBe(fx.inputCid);
      } finally {
        await fx.dispose();
      }
    });

    it("supports built-in set_citations and load_bundle live sync", async () => {
      const firstDoc = createOrderCheckoutSampleDocument();
      const secondDoc = structuredClone(firstDoc);
      secondDoc.id = "doc-order-checkout-v2";
      secondDoc.title = "Order Checkout System v2";
      const secondCid = (
        await encodeSchema({
          contentType: "application/json",
          schema: { const: "uml-viewer-input-v2" },
        })
      ).cid.toString();

      const fx = await createViewerFixture(firstDoc, {
        [secondCid]: secondDoc,
      });
      try {
        // set_citations pushes directive without bumping revision or dirty
        const citeRes = await fx.client.callTool({
          name: "set_citations",
          arguments: {
            citations: [
              {
                locator: "uml/view/view-order-state/state/pending",
                label: "Pending",
                kind: "state",
              },
            ],
            panelOpen: true,
            focus: "uml/view/view-order-state/state/pending",
          },
        });
        expect(citeRes.isError).not.toBe(true);

        const stateAfterCite = await fx.client.callTool({
          name: "session_state",
          arguments: {},
        });
        expect(stateAfterCite.structuredContent).toMatchObject({
          meta: {
            revision: 0,
            dirty: false,
            readOnly: true,
            citations: {
              seq: 1,
              panelOpen: true,
              focus: "uml/view/view-order-state/state/pending",
              citations: [
                {
                  locator: "uml/view/view-order-state/state/pending",
                  label: "Pending",
                  kind: "state",
                },
              ],
            },
          },
        });

        // load_bundle swaps model in place and increments revision
        const loadRes = await fx.client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: secondCid },
        });
        expect(loadRes.isError).not.toBe(true);

        const summaryAfterLoad = await fx.client.callTool({
          name: "get_document_summary",
          arguments: {},
        });
        expect(summaryAfterLoad.isError).not.toBe(true);
        expect(summaryAfterLoad.structuredContent).toMatchObject({
          id: "doc-order-checkout-v2",
          title: "Order Checkout System v2",
        });

        const stateAfterLoad = await fx.client.callTool({
          name: "session_state",
          arguments: {},
        });
        expect(stateAfterLoad.structuredContent).toMatchObject({
          model: { id: "doc-order-checkout-v2" },
          meta: {
            revision: 1,
            dirty: false,
            readOnly: true,
            confirmedCid: secondCid,
            bundle: { cid: secondCid, typeCid: fx.typeCid },
          },
        });

        const closeRes = await fx.client.callTool({
          name: "close",
          arguments: {},
        });
        expect(closeRes.isError).not.toBe(true);
        expect(closeRes.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: secondCid,
        });
        expect(fx.submitted()).toBe(secondCid);
      } finally {
        await fx.dispose();
      }
    });
  },
);
