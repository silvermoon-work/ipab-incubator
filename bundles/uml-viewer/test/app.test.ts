import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectSafeThumbnailMime,
  parseBundleManifest,
  parseBundlePreview,
  validateSnapshotBytes,
} from "@ipab/bundle";
import {
  parseUmlDocument,
  validateUmlDocument,
  updateStateLayout,
} from "@ipab/uml-core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { UML_VIEWER_URI, supportedTypes, umlViewer } from "../src/app.js";

const cli = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);

describe(
  "TC-017: UML Viewer CAR, sample bundle & ipab-kernel E2E",
  { tags: ["release-e2e"] },
  () => {
    it("packages multi-file offline resources/mcp assets, validates order-checkout.car, edits via ipab-kernel IPC, saves & reopens losslessly", async () => {
      const mcpDir = fileURLToPath(
        new URL("../dist/prepared-app/resources/mcp", import.meta.url),
      );
      const indexHtml = await readFile(join(mcpDir, "index.html"), "utf8");
      const assetFiles = await readdir(join(mcpDir, "assets"));
      const jsAssets = assetFiles.filter((f) => f.endsWith(".js"));
      const cssAssets = assetFiles.filter((f) => f.endsWith(".css"));

      expect(jsAssets.length).toBeGreaterThanOrEqual(1);
      expect(cssAssets.length).toBeGreaterThanOrEqual(1);
      expect(indexHtml).toContain("./assets/");
      expect(indexHtml).not.toMatch(/https?:\/\//i);
      expect(indexHtml).not.toMatch(/(?:src|href)="\/assets\//);

      const expectedTypeCid = (await supportedTypes(umlViewer))[0]!.typeCid;

      const work = await mcpFixture(cli);
      try {
        const sampleCar = fileURLToPath(
          new URL("../dist/samples/order-checkout.car", import.meta.url),
        );
        const appCar = fileURLToPath(
          new URL("../dist/app.car", import.meta.url),
        );

        // Import and inspect pre-built sample content bundle
        const importedCid = await work.importCar(sampleCar);
        const inspected = await work.inspectBundle(importedCid);
        expect(inspected.schemaCid).toBe(expectedTypeCid);

        // Read sample content bundle files from Kernel and verify parse + semantic validation
        const sampleDoc = parseUmlDocument(
          JSON.parse(
            (await work.readBundleFile(importedCid, "diagram.json")).toString(
              "utf8",
            ),
          ),
        );
        expect(sampleDoc.backbone.entities).toHaveLength(5);
        expect(sampleDoc.backbone.events).toHaveLength(5);
        expect(sampleDoc.views).toHaveLength(2);
        expect(validateUmlDocument(sampleDoc).valid).toBe(true);

        // Verify pre-built order-checkout.car carries a valid Bundle Preview manifest and PNG thumbnail
        const sampleManifest = parseBundleManifest(
          await work.readBundleFile(importedCid, ".bundle.yaml"),
        );
        expect(sampleManifest.preview).toBe(".bundle-preview.yaml");
        const samplePreview = parseBundlePreview(
          await work.readBundleFile(importedCid, sampleManifest.preview!),
        );
        expect(samplePreview.layout).toBe("large");
        expect(samplePreview.thumbnail?.path).toBe("preview/thumbnail.png");
        const initialThumbBytes = await work.readBundleFile(
          importedCid,
          samplePreview.thumbnail!.path,
        );
        expect(
          detectSafeThumbnailMime(
            new Uint8Array(initialThumbBytes),
            samplePreview.thumbnail!.path,
          ),
        ).toBe("image/png");
        expect(samplePreview.snapshots).toHaveLength(2);
        const initialStateSnap = samplePreview.snapshots!.find(
          (s) => s.id === "view-order-state",
        );
        const initialSeqSnap = samplePreview.snapshots!.find(
          (s) => s.id === "view-checkout-seq",
        );
        expect(initialStateSnap?.path).toBe(
          "preview/snapshots/view-order-state.svg",
        );
        expect(initialSeqSnap?.path).toBe(
          "preview/snapshots/view-checkout-seq.svg",
        );
        const initialStateSvgBytes = await work.readBundleFile(
          importedCid,
          initialStateSnap!.path,
        );
        const initialSeqSvgBytes = await work.readBundleFile(
          importedCid,
          initialSeqSnap!.path,
        );
        expect(
          validateSnapshotBytes(
            new Uint8Array(initialStateSvgBytes),
            initialStateSnap!.path,
          ),
        ).toBe("image/svg+xml");
        expect(
          validateSnapshotBytes(
            new Uint8Array(initialSeqSvgBytes),
            initialSeqSnap!.path,
          ),
        ).toBe("image/svg+xml");

        // Start real ipab-kernel session with uml-viewer
        const session = await work.startMcpSession(appCar, [importedCid]);

        const resContent = z
          .object({
            contents: z.array(
              z.object({
                text: z.string(),
                mimeType: z.string(),
                _meta: z
                  .object({ ui: z.object({ assetEntry: z.string() }) })
                  .optional(),
              }),
            ),
          })
          .parse(await session.readResource(UML_VIEWER_URI)).contents[0]!;
        expect(resContent.mimeType).toBe("text/html;profile=mcp-app");
        expect(resContent._meta?.ui.assetEntry).toBe(
          "resources/mcp/index.html",
        );
        expect(resContent.text).toContain("./assets/");

        // Apply write operators through real Kernel IPC MCP channel
        const addState = await session.callTool(
          "upsert_state",
          {
            stateMachineId: "order-lifecycle",
            state: {
              id: "cancelled",
              name: "Cancelled",
              kind: "normal",
            },
          },
          { caller: "model" },
        );
        expect(addState.isError, JSON.stringify(addState)).not.toBe(true);

        const layoutOp = await session.callTool(
          "auto_layout_state_view",
          { viewId: "view-order-state" },
          { caller: "model" },
        );
        expect(layoutOp.isError, JSON.stringify(layoutOp)).not.toBe(true);

        const stateResult = await session.callTool(
          "session_state",
          {},
          { caller: "app" },
        );
        expect(stateResult.isError, JSON.stringify(stateResult)).not.toBe(true);
        const current = z
          .object({ model: z.unknown() })
          .parse(stateResult.structuredContent);
        const currentDoc = parseUmlDocument(current.model);
        const stateView = currentDoc.views.find(
          (v) => v.id === "view-order-state",
        );
        if (stateView?.kind !== "state") throw new Error("Missing state view");
        const compound = stateView.layout.nodes.processing!;
        const choice = stateView.layout.nodes["payment-decision"]!;
        const layoutInput = {
          viewId: stateView.id,
          nodes: {
            processing: {
              ...compound,
              x: compound.x + 180,
              y: compound.y + 120,
            },
            "payment-decision": { ...choice, y: choice.y + 240 },
          },
        };
        const moved = await session.callTool(
          "update_state_layout",
          layoutInput,
          { caller: "model" },
        );
        expect(moved.isError, JSON.stringify(moved)).not.toBe(true);
        const expectedSavedDoc = updateStateLayout(currentDoc, layoutInput);
        expect(expectedSavedDoc.backbone).toEqual(currentDoc.backbone);
        expect(expectedSavedDoc.views[1]).toEqual(currentDoc.views[1]);

        // Verify standalone bundled app.cjs renders real offline PNG after edits
        const snapshot = await session.callTool(
          "render_view_snapshot",
          {
            viewId: "view-order-state",
            elementIds: ["cancelled"],
            scale: 1,
          },
          { caller: "model" },
        );
        expect(snapshot.isError, JSON.stringify(snapshot)).not.toBe(true);
        expect(snapshot.structuredContent).toMatchObject({
          documentId: currentDoc.id,
          viewId: "view-order-state",
          viewKind: "state",
          sessionId: null,
          revision: null,
        });
        expect(
          z
            .object({ modelDigest: z.string() })
            .parse(snapshot.structuredContent).modelDigest,
        ).toMatch(/^sha256:[a-f0-9]{64}$/);
        const snapshotContent = snapshot.content ?? [];
        const snapshotImg = snapshotContent.find((c) => c.type === "image");
        expect(snapshotImg?.mimeType).toBe("image/png");
        expect(
          Buffer.from(snapshotImg?.data ?? "", "base64")
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ),
        ).toBe(true);

        // Verify Agent-only set_citations works over real Kernel IPC MCP channel
        const cited = await session.callTool(
          "set_citations",
          {
            citations: [
              {
                locator: "uml/view/view-order-state/state/cancelled",
                label: "Cancelled",
                kind: "state",
              },
            ],
            panelOpen: true,
            focus: 1,
          },
          { caller: "model" },
        );
        expect(cited.isError, JSON.stringify(cited)).not.toBe(true);

        // Save new Checkpoint CID via Agent-only caller (UI caller must not allow save)
        const uiSaveDenied = await session.callTool(
          "save",
          {},
          { caller: "app" },
        );
        expect(uiSaveDenied.isError).toBe(true);

        const savedRes = await session.callTool(
          "save",
          {},
          { caller: "model" },
        );
        expect(savedRes.isError, JSON.stringify(savedRes)).not.toBe(true);
        const saved = z
          .object({
            status: z.literal("saved"),
            bundleCid: z.string(),
            revision: z.number(),
          })
          .parse(savedRes.structuredContent);
        expect(saved.revision).toBe(3);

        // Verify exact schemaCid preserved on saved bundle and persisted diagram.json matches
        const savedInspect = await work.inspectBundle(saved.bundleCid);
        expect(savedInspect.schemaCid).toBe(expectedTypeCid);

        const savedDoc = parseUmlDocument(
          JSON.parse(
            (
              await work.readBundleFile(saved.bundleCid, "diagram.json")
            ).toString("utf8"),
          ),
        );
        expect(savedDoc).toEqual(expectedSavedDoc);
        expect(
          savedDoc.backbone.stateMachines[0]?.states.some(
            (s) => s.id === "cancelled",
          ),
        ).toBe(true);
        expect(validateUmlDocument(savedDoc).valid).toBe(true);

        // Verify saved Checkpoint updated the Bundle Preview thumbnail to reflect edits
        const savedManifest = parseBundleManifest(
          await work.readBundleFile(saved.bundleCid, ".bundle.yaml"),
        );
        expect(savedManifest.preview).toBe(".bundle-preview.yaml");
        const savedPreview = parseBundlePreview(
          await work.readBundleFile(saved.bundleCid, savedManifest.preview!),
        );
        expect(savedPreview.layout).toBe("large");
        expect(savedPreview.thumbnail?.path).toBe("preview/thumbnail.png");
        const updatedThumbBytes = await work.readBundleFile(
          saved.bundleCid,
          savedPreview.thumbnail!.path,
        );
        expect(
          detectSafeThumbnailMime(
            new Uint8Array(updatedThumbBytes),
            savedPreview.thumbnail!.path,
          ),
        ).toBe("image/png");
        expect(Buffer.compare(updatedThumbBytes, initialThumbBytes)).not.toBe(
          0,
        );
        expect(savedPreview.snapshots).toHaveLength(2);
        const updatedStateSnap = savedPreview.snapshots!.find(
          (s) => s.id === "view-order-state",
        );
        const updatedStateSvgBytes = await work.readBundleFile(
          saved.bundleCid,
          updatedStateSnap!.path,
        );
        expect(
          validateSnapshotBytes(
            new Uint8Array(updatedStateSvgBytes),
            updatedStateSnap!.path,
          ),
        ).toBe("image/svg+xml");
        expect(
          Buffer.compare(updatedStateSvgBytes, initialStateSvgBytes),
        ).not.toBe(0);
        expect(updatedStateSvgBytes.toString("utf8")).toContain("Cancelled");

        // Close session and confirm it submits saved.bundleCid
        const closed = await session.callTool("close", {}, { caller: "app" });
        expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
        expect(closed.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: saved.bundleCid,
        });
        await session.stop();
        const firstExit = await session.waitForExit();
        expect(firstExit.process.state).toMatchObject({
          kind: "exited",
          exit: { kind: "code", code: 0 },
        });

        // Reopen saved CID to verify end-to-end persistence
        const reopened = await work.startMcpSession(appCar, [saved.bundleCid]);
        const reopenedState = await reopened.callTool(
          "inspect_element",
          { elementId: "cancelled", viewId: "view-order-state" },
          { caller: "model" },
        );
        expect(reopenedState.isError, JSON.stringify(reopenedState)).not.toBe(
          true,
        );
        await reopened.callTool("close", {}, { caller: "app" });
        await reopened.stop();
        const exitedReopened = await reopened.waitForExit();
        expect(exitedReopened.process.state).toMatchObject({
          kind: "exited",
          exit: { kind: "code", code: 0 },
        });
      } finally {
        await work.close();
      }
    }, 90_000);
  },
);
