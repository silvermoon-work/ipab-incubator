import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectSafeThumbnailMime,
  parseBundleManifest,
  parseBundlePreview,
  validateSnapshotBytes,
} from "@ipab/bundle/data";
import {
  parseUmlDocument,
  validateUmlDocument,
  updateStateLayout,
} from "@ipab/uml-core";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { UML_EDITOR_URI, supportedTypes, umlEditor } from "../src/app.js";

describe(
  "TC-017: UML Editor CAR, sample bundle & Daemon E2E",
  { tags: ["release-e2e"] },
  () => {
    it("packages multi-file offline resources/mcp assets, validates order-checkout.car, edits via Daemon MCP, saves & reopens losslessly", async () => {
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

      const expectedTypeCid = (await supportedTypes(umlEditor))[0]!.typeCid;

      const cli = join(
        dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
        "dist",
        "main.js",
      );
      const work = await mcpFixture(cli);
      try {
        const sampleCar = fileURLToPath(
          new URL("../dist/samples/order-checkout.car", import.meta.url),
        );
        const appCar = fileURLToPath(
          new URL("../dist/app.car", import.meta.url),
        );

        // Import and inspect pre-built sample content bundle
        const importedCid = z
          .object({ cid: z.string() })
          .parse(await work.command(["bundle", "import", sampleCar])).cid;
        const inspected = z
          .object({ schemaCid: z.string() })
          .parse(await work.command(["bundle", "inspect", importedCid]));
        expect(inspected.schemaCid).toBe(expectedTypeCid);

        // Extract sample content bundle offline and verify parse + semantic validation
        const extractedSample = join(work.root, "sample-extracted");
        await work.command([
          "fs",
          "get",
          importedCid,
          "--output",
          extractedSample,
        ]);
        const sampleDoc = parseUmlDocument(
          JSON.parse(
            await readFile(join(extractedSample, "diagram.json"), "utf8"),
          ),
        );
        expect(sampleDoc.backbone.entities).toHaveLength(5);
        expect(sampleDoc.backbone.events).toHaveLength(5);
        expect(sampleDoc.views).toHaveLength(2);
        expect(validateUmlDocument(sampleDoc).valid).toBe(true);

        // Verify pre-built order-checkout.car carries a valid Bundle Preview manifest and PNG thumbnail
        const sampleManifest = parseBundleManifest(
          await readFile(join(extractedSample, ".bundle.yaml")),
        );
        expect(sampleManifest.preview).toBe(".bundle-preview.yaml");
        const samplePreview = parseBundlePreview(
          await readFile(join(extractedSample, sampleManifest.preview!)),
        );
        expect(samplePreview.layout).toBe("large");
        expect(samplePreview.thumbnail?.path).toBe("preview/thumbnail.png");
        const initialThumbBytes = await readFile(
          join(extractedSample, samplePreview.thumbnail!.path),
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
        const initialStateSvgBytes = await readFile(
          join(extractedSample, initialStateSnap!.path),
        );
        const initialSeqSvgBytes = await readFile(
          join(extractedSample, initialSeqSnap!.path),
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

        // Start real zero-port Daemon session with uml-editor
        const started = await work.client.callTool({
          name: "session_exec",
          arguments: {
            app: appCar,
            argv: [importedCid],
            openBrowser: false,
          },
        });
        expect(started.isError, JSON.stringify(started)).not.toBe(true);
        const { sessionId } = z
          .object({ sessionId: z.string(), webUrl: z.null() })
          .parse(started.structuredContent);

        const viewed = await work.client.callTool({
          name: "session_view",
          arguments: { sessionId, viewUri: UML_EDITOR_URI },
        });
        expect(viewed.isError, JSON.stringify(viewed)).not.toBe(true);

        const { webUrl } = z
          .object({ webUrl: z.string().url() })
          .parse(
            await work.command(["session", "view", sessionId, "--no-open"]),
          );
        const hostRes = await fetch(webUrl);
        expect(hostRes.status).toBe(200);
        expect(await hostRes.text()).toContain("iframe");

        const resource = await work.client.callTool({
          name: "session_ui_read_resource",
          arguments: { sessionId, uri: UML_EDITOR_URI },
        });
        expect(resource.isError, JSON.stringify(resource)).not.toBe(true);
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
          .parse(resource.structuredContent).contents[0]!;
        expect(resContent.mimeType).toBe("text/html;profile=mcp-app");
        expect(resContent._meta?.ui.assetEntry).toBe(
          "resources/mcp/index.html",
        );
        expect(resContent.text).toContain("./assets/");

        // Apply write operators through real zero-port MCP channel
        const addState = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId,
            tool: "upsert_state",
            arguments: {
              stateMachineId: "order-lifecycle",
              state: {
                id: "cancelled",
                name: "Cancelled",
                kind: "normal",
              },
            },
          },
        });
        expect(addState.isError, JSON.stringify(addState)).not.toBe(true);

        const layoutOp = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId,
            tool: "auto_layout_state_view",
            arguments: { viewId: "view-order-state" },
          },
        });
        expect(layoutOp.isError, JSON.stringify(layoutOp)).not.toBe(true);

        const stateResult = await work.client.callTool({
          name: "session_ui_call",
          arguments: { sessionId, tool: "session_state", arguments: {} },
        });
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
        const moved = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId,
            tool: "update_state_layout",
            arguments: layoutInput,
          },
        });
        expect(moved.isError, JSON.stringify(moved)).not.toBe(true);
        const expectedSavedDoc = updateStateLayout(currentDoc, layoutInput);
        expect(expectedSavedDoc.backbone).toEqual(currentDoc.backbone);
        expect(expectedSavedDoc.views[1]).toEqual(currentDoc.views[1]);

        // Verify standalone bundled app.cjs renders real offline PNG after edits
        const snapshot = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId,
            tool: "render_view_snapshot",
            arguments: {
              viewId: "view-order-state",
              elementIds: ["cancelled"],
              scale: 1,
            },
          },
        });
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
        const snapshotContent = snapshot.content as Array<{
          type: string;
          mimeType?: string;
          data?: string;
        }>;
        const snapshotImg = snapshotContent.find((c) => c.type === "image");
        expect(snapshotImg?.mimeType).toBe("image/png");
        expect(
          Buffer.from(snapshotImg?.data ?? "", "base64")
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ),
        ).toBe(true);

        // Verify Agent-only set_citations works over real zero-port MCP channel
        const cited = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId,
            tool: "set_citations",
            arguments: {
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
          },
        });
        expect(cited.isError, JSON.stringify(cited)).not.toBe(true);

        // Save new Checkpoint CID via Agent-only session_call (UI session_ui_call must not allow save)
        const uiSaveDenied = await work.client.callTool({
          name: "session_ui_call",
          arguments: { sessionId, tool: "save", arguments: {} },
        });
        expect(uiSaveDenied.isError).toBe(true);

        const savedRes = await work.client.callTool({
          name: "session_call",
          arguments: { sessionId, tool: "save", arguments: {} },
        });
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
        const savedInspect = z
          .object({ schemaCid: z.string() })
          .parse(await work.command(["bundle", "inspect", saved.bundleCid]));
        expect(savedInspect.schemaCid).toBe(expectedTypeCid);

        const exportedDir = join(work.root, "saved-exported");
        await work.command([
          "fs",
          "get",
          saved.bundleCid,
          "--output",
          exportedDir,
        ]);
        const savedDoc = parseUmlDocument(
          JSON.parse(await readFile(join(exportedDir, "diagram.json"), "utf8")),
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
          await readFile(join(exportedDir, ".bundle.yaml")),
        );
        expect(savedManifest.preview).toBe(".bundle-preview.yaml");
        const savedPreview = parseBundlePreview(
          await readFile(join(exportedDir, savedManifest.preview!)),
        );
        expect(savedPreview.layout).toBe("large");
        expect(savedPreview.thumbnail?.path).toBe("preview/thumbnail.png");
        const updatedThumbBytes = await readFile(
          join(exportedDir, savedPreview.thumbnail!.path),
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
        const updatedStateSvgBytes = await readFile(
          join(exportedDir, updatedStateSnap!.path),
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
        const closed = await work.client.callTool({
          name: "session_ui_call",
          arguments: { sessionId, tool: "close", arguments: {} },
        });
        expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
        expect(closed.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: saved.bundleCid,
        });

        // Reopen saved CID to verify end-to-end persistence
        const reopened = await work.client.callTool({
          name: "session_exec",
          arguments: {
            app: appCar,
            argv: [saved.bundleCid],
            openBrowser: false,
          },
        });
        expect(reopened.isError, JSON.stringify(reopened)).not.toBe(true);
        const reopenedId = z
          .object({ sessionId: z.string() })
          .parse(reopened.structuredContent).sessionId;
        const reopenedState = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId: reopenedId,
            tool: "inspect_element",
            arguments: { elementId: "cancelled", viewId: "view-order-state" },
          },
        });
        expect(reopenedState.isError, JSON.stringify(reopenedState)).not.toBe(
          true,
        );
        await work.client.callTool({
          name: "session_ui_call",
          arguments: { sessionId: reopenedId, tool: "close", arguments: {} },
        });
        await vi.waitFor(
          async () => {
            const inspectedReopened = await work.client.callTool({
              name: "session_inspect",
              arguments: { sessionId: reopenedId },
            });
            const parsed = z
              .object({
                session: z.object({
                  status: z.string(),
                  outputCid: z.string().nullable().optional(),
                }),
              })
              .parse(inspectedReopened.structuredContent);
            expect(parsed.session.status).toBe("finished");
            expect(parsed.session.outputCid).toBe(saved.bundleCid);
          },
          { timeout: 10_000 },
        );
      } finally {
        await work.close();
      }
    }, 90_000);
  },
);
