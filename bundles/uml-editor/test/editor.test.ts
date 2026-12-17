import { readFile } from "node:fs/promises";
import {
  detectSafeThumbnailMime,
  encodeSchema,
  parseBundlePreview,
  validateSnapshotBytes,
} from "@ipab/bundle/data";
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
import { UML_EDITOR_URI, supportedTypes, umlEditor } from "../src/app.js";
import {
  DEFAULT_UML_PREVIEW_PATH,
  DEFAULT_UML_THUMBNAIL_PATH,
  MAX_UML_DOCUMENT_BYTES,
  buildUmlCardPreviewPatch,
  umlEditorCodec,
} from "../src/codec.js";

function streamFromBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function createEditorFixture(
  doc: UmlDocument,
  options: {
    readOnly?: boolean;
    target?: { uri: string; writable: boolean };
  } = {},
) {
  const typeCid = (await encodeSchema(umlEditorCodec.type)).cid.toString();
  const inputCid = (
    await encodeSchema({
      contentType: "application/json",
      schema: { const: "uml-editor-input" },
    })
  ).cid.toString();
  const states = new Map<string, Record<string, Uint8Array>>([
    [
      inputCid,
      {
        "diagram.json": new TextEncoder().encode(
          `${JSON.stringify(doc, null, 2)}\n`,
        ),
        "notes.txt": new TextEncoder().encode("preserved companion file"),
      },
    ],
  ]);

  const manifestPreviews = new Map<string, string | undefined>([
    [inputCid, undefined],
  ]);

  let submittedCid: string | undefined;
  let currentRemoteCid = inputCid;

  const storage: ViewerStorage = {
    open(cid) {
      const files = states.get(cid);
      if (!files) {
        return Promise.reject(new Error(`Missing snapshot: ${cid}`));
      }
      const preview = manifestPreviews.get(cid);
      return Promise.resolve({
        cid,
        typeCid,
        type: umlEditorCodec.type,
        manifest: {
          title: doc.title,
          description: doc.description ?? "",
          entry: "diagram.json",
          type: ".bundle-type.yaml",
          ...(preview !== undefined ? { preview } : {}),
        },
        files: Object.keys(files),
        readFile(path) {
          const entry = files[path];
          if (!entry) {
            return Promise.reject(new Error(`Missing file: ${path}`));
          }
          return Promise.resolve(streamFromBytes(entry));
        },
      });
    },
    async save({ baseCid, files, previewPath }) {
      const nextCid = (
        await encodeSchema({
          contentType: "application/json",
          schema: { const: `uml-editor-rev-${String(states.size)}` },
        })
      ).cid.toString();
      states.set(nextCid, { ...states.get(baseCid), ...files });
      manifestPreviews.set(
        nextCid,
        previewPath ?? manifestPreviews.get(baseCid),
      );
      return nextCid;
    },
    submit(cid) {
      submittedCid = cid;
      return Promise.resolve();
    },
    ...(options.target
      ? {
          getOpenTarget: () =>
            Promise.resolve({
              ...options.target!,
              baseCid: currentRemoteCid,
            }),
          saveOpenTarget: ({ cid, expectCid }) => {
            if (expectCid !== currentRemoteCid) {
              return Promise.resolve({
                status: "conflict" as const,
                uri: options.target!.uri,
                baseCid: expectCid,
                localCid: cid,
                remoteCid: currentRemoteCid,
              });
            }
            const previousCid = currentRemoteCid;
            currentRemoteCid = cid;
            return Promise.resolve({
              status: "saved" as const,
              uri: options.target!.uri,
              cid,
              previousCid,
            });
          },
        }
      : {}),
  };

  const session = await createViewerSession({
    viewer: umlEditor,
    bundleCid: inputCid,
    storage,
    ...(options.readOnly !== undefined ? { readOnly: options.readOnly } : {}),
  });

  const server = createViewerMcpServer(umlEditor, session, {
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
  const client = new Client({ name: "uml-editor-test", version: "1.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    typeCid,
    inputCid,
    session,
    storage,
    states,
    server,
    client,
    submitted: () => submittedCid,
    advanceRemote(cid: string) {
      currentRemoteCid = cid;
    },
    async dispose() {
      await client.close();
      await server.close();
    },
  };
}

describe("UML Editor schema & codec", { tags: ["unit"] }, () => {
  it("keeps schemas/uml-studio.json byte-identical to uml-core and uml-viewer", async () => {
    const [coreSchema, viewerSchema, editorSchema] = await Promise.all([
      readFile(
        new URL(
          "../../../packages/uml-core/schemas/uml-studio.json",
          import.meta.url,
        ),
      ),
      readFile(
        new URL("../../uml-viewer/schemas/uml-studio.json", import.meta.url),
      ),
      readFile(new URL("../schemas/uml-studio.json", import.meta.url)),
    ]);
    expect(Buffer.compare(editorSchema, coreSchema)).toBe(0);
    expect(Buffer.compare(editorSchema, viewerSchema)).toBe(0);

    const types = await supportedTypes(umlEditor);
    expect(types).toHaveLength(1);
    const expectedCid = (
      await encodeSchema(umlEditorCodec.type)
    ).cid.toString();
    expect(types[0]?.typeCid).toBe(expectedCid);
  });

  it("performs lossless load/save round-trip and enforces size and validation guards", async () => {
    const sample = createOrderCheckoutSampleDocument();
    const makeReader = (bytes: Uint8Array): ViewerBundleReader => ({
      cid: "bafy-test",
      typeCid: "bafy-type",
      type: umlEditorCodec.type,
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
    const loaded = await umlEditorCodec.load(
      makeReader(new TextEncoder().encode(JSON.stringify(sample))),
      { signal: controller.signal },
    );
    expect(loaded).toEqual(sample);

    const patch = await umlEditorCodec.save!(loaded, {
      bundle: makeReader(new Uint8Array()),
    });
    const savedBytes = patch.files["diagram.json"];
    expect(savedBytes).toBeDefined();
    expect(patch.previewPath).toBe(DEFAULT_UML_PREVIEW_PATH);
    const previewYamlBytes = patch.files[DEFAULT_UML_PREVIEW_PATH];
    const thumbBytes = patch.files[DEFAULT_UML_THUMBNAIL_PATH];
    expect(previewYamlBytes).toBeDefined();
    expect(thumbBytes).toBeDefined();
    const parsedPreview = parseBundlePreview(previewYamlBytes!);
    expect(parsedPreview.layout).toBe("large");
    expect(parsedPreview.thumbnail?.path).toBe(DEFAULT_UML_THUMBNAIL_PATH);
    expect(parsedPreview.thumbnail?.width).toBeGreaterThan(0);
    expect(parsedPreview.thumbnail?.height).toBeGreaterThan(0);
    expect(
      detectSafeThumbnailMime(thumbBytes!, DEFAULT_UML_THUMBNAIL_PATH),
    ).toBe("image/png");
    expect(parsedPreview.snapshots).toHaveLength(2);
    for (const snap of parsedPreview.snapshots ?? []) {
      const snapBytes = patch.files[snap.path];
      expect(snapBytes).toBeDefined();
      expect(validateSnapshotBytes(snapBytes!, snap.path)).toBe(
        "image/svg+xml",
      );
    }

    const reloaded = await umlEditorCodec.load(makeReader(savedBytes!), {});
    expect(reloaded).toEqual(sample);

    // Existing manifest.preview updates in place without re-emitting previewPath
    const existingPreviewReader: ViewerBundleReader = {
      ...makeReader(new Uint8Array()),
      manifest: {
        title: "Test",
        description: "",
        entry: "diagram.json",
        type: ".bundle-type.yaml",
        preview: "preview/card.yaml",
      },
    };
    const inPlacePatch = await umlEditorCodec.save!(loaded, {
      bundle: existingPreviewReader,
    });
    expect(inPlacePatch.previewPath).toBeUndefined();
    expect(inPlacePatch.files["preview/card.yaml"]).toBeDefined();
    expect(inPlacePatch.files["uml-preview/thumbnail.png"]).toBeDefined();
    expect(
      inPlacePatch.files["uml-preview/snapshots/view-order-state.svg"],
    ).toBeDefined();

    // Conflicting previewPath falls back to non-conflicting asset directory
    const conflictPatch = await buildUmlCardPreviewPatch(loaded, {
      previewPath: "preview",
    });
    expect(conflictPatch["uml-preview/thumbnail.png"]).toBeDefined();
    expect(
      conflictPatch["uml-preview/snapshots/view-checkout-seq.svg"],
    ).toBeDefined();

    // 0-view document degrades gracefully to compact text-only preview without thumbnail or snapshots
    const emptyDoc = createOrderCheckoutSampleDocument();
    emptyDoc.views = [];
    delete emptyDoc.description;
    const emptyPatch = await buildUmlCardPreviewPatch(emptyDoc);
    const emptyPreview = parseBundlePreview(
      emptyPatch[DEFAULT_UML_PREVIEW_PATH]!,
    );
    expect(emptyPreview.layout).toBe("compact");
    expect(emptyPreview.thumbnail).toBeUndefined();
    expect(emptyPreview.snapshots).toBeUndefined();
    expect(emptyPreview.description).toBe("Empty UML Studio document");

    // Long title & auto-generated description summary
    const longTitleDoc = createOrderCheckoutSampleDocument();
    longTitleDoc.title = "T".repeat(240);
    delete longTitleDoc.description;
    const longPatch = await buildUmlCardPreviewPatch(longTitleDoc);
    const longPreview = parseBundlePreview(
      longPatch[DEFAULT_UML_PREVIEW_PATH]!,
    );
    expect(longPreview.title?.length).toBe(200);
    expect(longPreview.description).toContain("2 UML diagrams");

    // Invalid UTF-8 & oversized load
    await expect(
      umlEditorCodec.load(makeReader(new Uint8Array([0xff, 0xfe])), {}),
    ).rejects.toThrow();

    const oversized = new Uint8Array(MAX_UML_DOCUMENT_BYTES + 16);
    oversized.fill(0x20);
    await expect(
      umlEditorCodec.load(makeReader(oversized), {}),
    ).rejects.toThrow();

    // Oversized save rejected
    const huge = structuredClone(sample);
    for (let i = 0; i < 2500; i += 1) {
      huge.backbone.entities.push({
        id: `ent-pad-${String(i)}`,
        name: `Entity ${String(i)}`,
        kind: "service",
        description: "x".repeat(1800),
      });
    }
    await expect(
      umlEditorCodec.save!(huge, { bundle: makeReader(new Uint8Array()) }),
    ).rejects.toThrow("exceeds");
  });
});

describe(
  "TC-016: UML Editor serialized operators, save lifecycle, conflict, and read-only boundary",
  { tags: ["unit"] },
  () => {
    it("hides all write operators and save in readOnly: true sessions while keeping queries, load_bundle, and set_citations", async () => {
      const fx = await createEditorFixture(
        createOrderCheckoutSampleDocument(),
        { readOnly: true },
      );
      try {
        const toolNames = (await fx.client.listTools()).tools.map(
          (t) => t.name,
        );
        expect(toolNames).toContain("get_document_summary");
        expect(toolNames).toContain("load_bundle");
        expect(toolNames).toContain("set_citations");
        expect(toolNames).toContain("session_state");
        expect(toolNames).toContain("close");
        expect(toolNames).toContain("session_suspend");
        expect(toolNames).not.toContain("save");
        expect(toolNames).not.toContain("upsert_state");
        expect(toolNames).not.toContain("import_mermaid");
      } finally {
        await fx.dispose();
      }
    });

    it("enforces Agent-only visibility for operators/save/load_bundle/set_citations and supports set_citations & load_bundle(force)", async () => {
      const sample = createOrderCheckoutSampleDocument();
      const fx = await createEditorFixture(sample);
      try {
        const listed = await fx.client.listTools();
        const byName = new Map(listed.tools.map((t) => [t.name, t]));
        const visibilityOf = (name: string) =>
          (
            byName.get(name)?._meta as
              { ui?: { visibility?: string[] } } | undefined
          )?.ui?.visibility;

        // Read-only queries are visible to both model and app
        expect(visibilityOf("get_document_summary")).toEqual(["model", "app"]);
        expect(
          byName.get("get_document_summary")?.annotations?.readOnlyHint,
        ).toBe(true);
        expect(visibilityOf("inspect_element")).toEqual(["model", "app"]);

        // Write operators, save, load_bundle, and set_citations are Agent-only
        for (const agentOnlyTool of [
          "upsert_state",
          "update_document_meta",
          "save",
          "load_bundle",
          "set_citations",
        ]) {
          expect(visibilityOf(agentOnlyTool), agentOnlyTool).toEqual(["model"]);
        }

        // Session lifecycle tools remain App-only
        for (const appOnlyTool of [
          "session_state",
          "close",
          "session_suspend",
        ]) {
          expect(visibilityOf(appOnlyTool), appOnlyTool).toEqual(["app"]);
        }

        // set_citations updates citations directive without bumping revision or dirty state
        const citeRes = await fx.client.callTool({
          name: "set_citations",
          arguments: {
            citations: [
              {
                locator: "uml/view/view-order-state/state/pending",
                label: "Pending",
                kind: "state",
              },
              {
                locator:
                  "uml/view/view-checkout-seq/message/msg-authorize-payment",
                label: "authorizePayment()",
                kind: "message",
              },
            ],
            panelOpen: true,
            picking: true,
            focus: 2,
            scroll: false,
          },
        });
        expect(citeRes.isError, JSON.stringify(citeRes)).not.toBe(true);
        expect(fx.session.revision).toBe(0);
        expect(fx.session.dirty).toBe(false);
        const stateAfterCite = await fx.client.callTool({
          name: "session_state",
          arguments: {},
        });
        expect(stateAfterCite.structuredContent).toMatchObject({
          meta: {
            revision: 0,
            dirty: false,
            citations: {
              seq: 1,
              panelOpen: true,
              picking: true,
              focus: 2,
              scroll: false,
            },
          },
        });

        // Create an alternate bundle snapshot in storage to test load_bundle(force)
        const alternateDoc = structuredClone(sample);
        alternateDoc.title = "Reloaded Order Flow";
        const alternateCid = await fx.storage.save({
          baseCid: fx.inputCid,
          files: {
            "diagram.json": new TextEncoder().encode(
              `${JSON.stringify(alternateDoc, null, 2)}\n`,
            ),
          },
        });

        // Make session dirty first -> load_bundle without force is rejected
        const editRes = await fx.client.callTool({
          name: "update_document_meta",
          arguments: { title: "Unsaved Draft Title" },
        });
        expect(editRes.isError).not.toBe(true);
        expect(fx.session.dirty).toBe(true);

        const blockedLoad = await fx.client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: alternateCid },
        });
        expect(blockedLoad.isError).toBe(true);
        expect(fx.session.model.title).toBe("Unsaved Draft Title");

        // load_bundle with force: true discards unsaved edits and switches bundleCid in place
        const forcedLoad = await fx.client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: alternateCid, force: true },
        });
        expect(forcedLoad.isError, JSON.stringify(forcedLoad)).not.toBe(true);
        expect(fx.session.dirty).toBe(false);
        expect(fx.session.confirmedCid).toBe(alternateCid);
        expect(fx.session.model.title).toBe("Reloaded Order Flow");
      } finally {
        await fx.dispose();
      }
    });

    it("executes concurrent operators serially, exercises all queries & operators, saves & reloads losslessly, and handles target conflicts", async () => {
      const sample = createOrderCheckoutSampleDocument();
      const fx = await createEditorFixture(sample, {
        target: { uri: "ipab://local/samples/order-checkout", writable: true },
      });
      try {
        const listed = await fx.client.listTools();
        const toolNames = listed.tools.map((t) => t.name);
        expect(toolNames).toContain("save");
        expect(toolNames).toContain("session_suspend");
        expect(toolNames).toContain("close");
        expect(toolNames).toContain("session_state");

        // Verify view resource URI
        const readRes = await fx.client.readResource({ uri: UML_EDITOR_URI });
        const content = readRes.contents[0] as {
          mimeType?: string;
          _meta?: { ui?: { assetEntry?: string } };
        };
        expect(content.mimeType).toBe("text/html;profile=mcp-app");
        expect(content._meta?.ui?.assetEntry).toBe("resources/mcp/index.html");

        // Unchanged save before any edits
        const unchanged = await fx.client.callTool({
          name: "save",
          arguments: {},
        });
        expect(unchanged.isError).not.toBe(true);
        expect(unchanged.structuredContent).toMatchObject({
          status: "unchanged",
          bundleCid: fx.inputCid,
        });

        // Exercise all 9 read-only queries on editor
        for (const [name, args] of [
          ["get_document_summary", {}],
          ["get_backbone", {}],
          ["get_backbone", { section: "events" }],
          ["get_view", { viewId: "view-order-state" }],
          [
            "inspect_element",
            { elementId: "pending", viewId: "view-order-state" },
          ],
          ["inspect_element", { elementId: "order-service" }],
          ["inspect_view_layout", { viewId: "view-checkout-seq" }],
          ["validate_document", {}],
          ["export_svg", { viewId: "view-order-state" }],
          [
            "export_svg",
            {
              viewId: "view-order-state",
              elementIds: ["pending"],
              padding: 12,
            },
          ],
          ["export_mermaid", { viewId: "view-order-state" }],
          ["render_view_snapshot", { viewId: "view-order-state" }],
          [
            "render_view_snapshot",
            {
              viewId: "view-checkout-seq",
              elementIds: ["msg-authorize-payment"],
              padding: 16,
              scale: 1,
              maxWidth: 800,
            },
          ],
        ] as const) {
          const res = await fx.client.callTool({
            name,
            arguments: { ...args },
          });
          expect(res.isError, `${name}: ${JSON.stringify(res)}`).not.toBe(true);
        }

        // Fire concurrent write operators to verify serial queue linearization
        const concurrentResults = await Promise.all([
          fx.client.callTool({
            name: "upsert_state",
            arguments: {
              stateMachineId: "order-lifecycle",
              state: {
                id: "refunded",
                name: "Refunded",
                kind: "normal",
                entryAction: "issueRefund()",
              },
            },
          }),
          fx.client.callTool({
            name: "upsert_transition",
            arguments: {
              stateMachineId: "order-lifecycle",
              transition: {
                id: "tr-confirmed-refunded",
                sourceStateId: "confirmed",
                targetStateId: "refunded",
                trigger: "refund",
              },
            },
          }),
          fx.client.callTool({
            name: "auto_layout_state_view",
            arguments: {
              viewId: "view-order-state",
              direction: "DOWN",
            },
          }),
          fx.client.callTool({
            name: "import_mermaid",
            arguments: {
              source: "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Published",
              viewId: "view-imported-mermaid",
              title: "Imported State",
              mergeIntoBackbone: true,
            },
          }),
        ]);

        for (const r of concurrentResults) {
          expect(r.isError, JSON.stringify(r)).not.toBe(true);
        }

        expect(fx.session.revision).toBe(4);
        expect(fx.session.dirty).toBe(true);

        // Exercise all remaining operators cleanly
        const callOp = async (name: string, args: Record<string, unknown>) => {
          const res = await fx.client.callTool({ name, arguments: args });
          expect(res.isError, `${name}: ${JSON.stringify(res)}`).not.toBe(true);
          return res;
        };

        await callOp("update_document_meta", {
          title: "Order Checkout Studio",
          description: "Updated description",
        });
        await callOp("update_document_meta", {});

        await callOp("upsert_entity", {
          id: "audit-log",
          name: "Audit Log",
          kind: "database",
        });
        await callOp("upsert_event", {
          id: "audit-recorded",
          name: "Audit Recorded",
        });
        await callOp("create_state_machine", {
          id: "sm-audit",
          name: "Audit Lifecycle",
          ownerEntityId: "audit-log",
          description: "Tracks audit entries",
        });
        await callOp("create_state_machine", {
          id: "sm-minimal",
          name: "Minimal SM",
        });
        await callOp("upsert_state", {
          stateMachineId: "sm-audit",
          state: { id: "s-open", name: "Open", kind: "normal" },
        });
        await callOp("upsert_state", {
          stateMachineId: "sm-audit",
          state: { id: "s-closed", name: "Closed", kind: "final" },
        });
        await callOp("upsert_transition", {
          stateMachineId: "sm-audit",
          transition: {
            id: "tr-audit-close",
            sourceStateId: "s-open",
            targetStateId: "s-closed",
            eventId: "audit-recorded",
          },
        });
        await callOp("create_view", {
          id: "view-audit-state",
          kind: "state",
          title: "Audit State View",
          stateMachineId: "sm-audit",
          layout: {
            direction: "RIGHT",
            nodes: {
              "s-open": { x: 10, y: 20, width: 160, height: 50 },
              "s-closed": { x: 240, y: 60, width: 24, height: 24 },
            },
            edges: {},
          },
        });
        await callOp("update_state_layout", {
          viewId: "view-audit-state",
          direction: "RIGHT",
          nodes: { "s-open": { x: 20, y: 20, width: 160, height: 50 } },
          edges: { "tr-audit-close": { waypoints: [{ x: 190, y: 45 }] } },
        });
        await callOp("update_state_layout", { viewId: "view-audit-state" });
        await callOp("align_state_nodes", {
          viewId: "view-audit-state",
          stateIds: ["s-open", "s-closed"],
          mode: "top",
        });
        await callOp("auto_layout_state_view", {
          viewId: "view-audit-state",
        });

        await callOp("create_interaction", {
          id: "int-audit",
          name: "Audit Flow",
          description: "Audit sequence",
        });
        await callOp("create_interaction", {
          id: "int-minimal",
          name: "Minimal Flow",
        });
        await callOp("upsert_participant", {
          interactionId: "int-audit",
          participant: { id: "p-order", entityId: "order-service", order: 0 },
        });
        await callOp("upsert_participant", {
          interactionId: "int-audit",
          participant: {
            id: "p-audit",
            entityId: "audit-log",
            alias: "Audit DB",
            order: 1,
          },
        });
        await callOp("reorder_participants", {
          interactionId: "int-audit",
          participantIds: ["p-audit", "p-order"],
        });
        await callOp("upsert_message", {
          interactionId: "int-audit",
          message: {
            id: "m-write",
            order: 1,
            fromParticipantId: "p-order",
            toParticipantId: "p-audit",
            kind: "sync",
            label: "writeAudit()",
          },
        });
        await callOp("upsert_message", {
          interactionId: "int-audit",
          message: {
            id: "m-ack",
            order: 2,
            fromParticipantId: "p-audit",
            toParticipantId: "p-order",
            kind: "reply",
            label: "ok",
          },
        });
        await callOp("reorder_messages", {
          interactionId: "int-audit",
          messageIds: ["m-ack", "m-write"],
        });
        await callOp("link_message_transition", {
          interactionId: "int-audit",
          messageId: "m-write",
          triggersTransition: {
            stateMachineId: "sm-audit",
            transitionId: "tr-audit-close",
          },
        });
        await callOp("link_message_transition", {
          interactionId: "int-audit",
          messageId: "m-write",
          triggersTransition: null,
        });
        await callOp("upsert_fragment", {
          interactionId: "int-audit",
          fragment: {
            id: "frag-opt",
            kind: "opt",
            label: "If enabled",
            operands: [
              { id: "op-1", guard: "enabled", messageIds: ["m-write"] },
            ],
          },
        });
        await callOp("upsert_state_invariant", {
          interactionId: "int-audit",
          stateInvariant: {
            id: "inv-closed",
            participantId: "p-audit",
            afterMessageOrder: 1,
            label: "Closed",
            stateRef: { stateMachineId: "sm-audit", stateId: "s-closed" },
          },
        });
        await callOp("upsert_note", {
          interactionId: "int-audit",
          note: {
            id: "note-1",
            text: "Immutable log entry",
            targetParticipantIds: ["p-audit"],
          },
        });
        await callOp("update_sequence_layout", {
          viewId: "view-checkout-seq",
          layout: { participantSpacing: 220, messageSpacing: 60 },
        });
        await callOp("import_mermaid", {
          source: "sequenceDiagram\n  Alice->>Bob: Hello",
        });

        // Cleanup operators
        await callOp("delete_note", {
          interactionId: "int-audit",
          noteId: "note-1",
        });
        await callOp("delete_state_invariant", {
          interactionId: "int-audit",
          stateInvariantId: "inv-closed",
        });
        await callOp("delete_fragment", {
          interactionId: "int-audit",
          fragmentId: "frag-opt",
        });
        await callOp("delete_message", {
          interactionId: "int-audit",
          messageId: "m-ack",
        });
        await callOp("delete_participant", {
          interactionId: "int-audit",
          participantId: "p-audit",
        });
        await callOp("delete_transition", {
          stateMachineId: "sm-audit",
          transitionId: "tr-audit-close",
        });
        await callOp("delete_state", {
          stateMachineId: "sm-audit",
          stateId: "s-closed",
        });
        await callOp("delete_view", { viewId: "view-audit-state" });
        await callOp("delete_event", { eventId: "audit-recorded" });
        await callOp("upsert_entity", {
          id: "temp-unused",
          name: "Temp",
          kind: "component",
        });
        await callOp("delete_entity", { entityId: "temp-unused" });

        // Save Checkpoint & verify lossless reload through umlEditorCodec.load
        const savedRes = await fx.client.callTool({
          name: "save",
          arguments: {},
        });
        expect(savedRes.isError).not.toBe(true);
        const saved = z
          .object({
            status: z.literal("saved"),
            bundleCid: z.string(),
            revision: z.number(),
            uri: z.string(),
          })
          .parse(savedRes.structuredContent);
        expect(fx.session.dirty).toBe(false);
        expect(fx.session.confirmedCid).toBe(saved.bundleCid);

        const persistedReader = await fx.storage.open(saved.bundleCid, {});
        const reloaded = await umlEditorCodec.load(persistedReader, {});
        expect(reloaded).toEqual(fx.session.model);
        expect(persistedReader.files).toContain("notes.txt");

        // Simulate remote concurrent target update -> save returns status: "conflict"
        await callOp("update_document_meta", {
          title: "Order Checkout Conflict Edit",
        });
        fx.advanceRemote("bafy-remote-concurrent-update");
        const conflictRes = await fx.client.callTool({
          name: "save",
          arguments: {},
        });
        expect(conflictRes.isError).not.toBe(true);
        expect(conflictRes.structuredContent).toMatchObject({
          status: "conflict",
          uri: "ipab://local/samples/order-checkout",
          remoteCid: "bafy-remote-concurrent-update",
        });
        // confirmedCid must not advance on conflict
        expect(fx.session.confirmedCid).toBe(saved.bundleCid);

        // close submits last confirmedCid
        const closedRes = await fx.client.callTool({
          name: "close",
          arguments: {},
        });
        expect(closedRes.isError).not.toBe(true);
        expect(closedRes.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: saved.bundleCid,
        });
        expect(fx.submitted()).toBe(saved.bundleCid);
      } finally {
        await fx.dispose();
      }
    });
  },
);
