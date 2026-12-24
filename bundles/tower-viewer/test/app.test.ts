import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { TOWER_VIEW_URI } from "../src/server/app.js";

const bundleRoot = dirname(dirname(fileURLToPath(import.meta.url)));

describe(
  "Tower Viewer real ipab-kernel MCP E2E",
  { tags: ["release-e2e"] },
  () => {
    it(
      "serves workbench UI resource, inspects deliverable resources, degrades embed_open, handles errors, and exits cleanly",
      { timeout: 90_000 },
      async () => {
        const appCar = join(bundleRoot, "dist", "app.car");
        const demoCar = join(
          bundleRoot,
          "dist",
          "samples",
          "tower-hetero-demo.car",
        );
        expect(existsSync(appCar)).toBe(true);
        expect(existsSync(demoCar)).toBe(true);

        const work = await mcpFixture();
        try {
          const towerCid = await work.importCar(demoCar);
          const session = await work.startMcpSession(appCar, [towerCid]);

          // 1. Read MCP Apps UI resource
          const resource = z
            .object({
              contents: z.array(
                z.object({
                  uri: z.string(),
                  text: z.string(),
                  mimeType: z.string(),
                  _meta: z
                    .object({ ui: z.object({ assetEntry: z.string() }) })
                    .optional(),
                }),
              ),
            })
            .parse(await session.readResource(TOWER_VIEW_URI)).contents[0]!;
          expect(resource.uri).toBe(TOWER_VIEW_URI);
          expect(resource.mimeType).toBe("text/html;profile=mcp-app");
          expect(resource._meta?.ui.assetEntry).toBe(
            "resources/mcp/index.html",
          );
          expect(resource.text).toContain("./assets/");

          // 2. Read Tower state & verify embed capability is unavailable
          const towerRes = await session.callTool(
            "read_tower",
            {},
            { caller: "app" },
          );
          expect(towerRes.isError, JSON.stringify(towerRes)).not.toBe(true);
          const towerPayload = z
            .object({
              embedAvailable: z.boolean(),
              deliverables: z.record(
                z.string(),
                z.object({
                  bundleCid: z.string().nullable().optional(),
                }),
              ),
              inspections: z.record(
                z.string(),
                z.object({
                  bundleCid: z.string().nullable().optional(),
                  resolvedAppCid: z.string().nullable().optional(),
                }),
              ),
              reduced: z.object({
                layers: z.array(
                  z.object({
                    layerId: z.string(),
                    currentDeliverableCid: z.string().nullable().optional(),
                  }),
                ),
              }),
            })
            .parse(towerRes.structuredContent);
          expect(towerPayload.embedAvailable).toBe(false);
          const firstLayerCid =
            towerPayload.reduced.layers.find((l) => l.currentDeliverableCid)
              ?.currentDeliverableCid ??
            Object.values(towerPayload.deliverables).find((d) => d.bundleCid)
              ?.bundleCid;
          expect(firstLayerCid).toBeTruthy();

          // 3. Read deliverable resource preview through real Kernel VFS
          const previewRes = await session.callTool(
            "read_layer_preview",
            { bundleCid: firstLayerCid! },
            { caller: "app" },
          );
          expect(previewRes.isError, JSON.stringify(previewRes)).not.toBe(true);
          const previewPayload = z
            .object({
              bundleCid: z.string(),
              preview: z.object({ title: z.string() }).nullable(),
            })
            .parse(previewRes.structuredContent);
          expect(previewPayload.bundleCid).toBe(firstLayerCid);
          expect(previewPayload.preview).not.toBeNull();

          // 4. Verify embed_open degrades cleanly with host-unsupported message (no daemon whitelist guidance)
          const embedRes = await session.callTool(
            "embed_open",
            { kind: "target", target: firstLayerCid! },
            { caller: "app" },
          );
          expect(embedRes.isError, JSON.stringify(embedRes)).not.toBe(true);
          const embedPayload = z
            .object({
              available: z.literal(false),
              reason: z.literal("capability_not_granted"),
              message: z.string(),
            })
            .parse(embedRes.structuredContent);
          expect(embedPayload.message).toContain("当前宿主不支持");
          expect(embedPayload.message).not.toContain("daemon");
          expect(embedPayload.message).not.toContain("白名单");

          // 5. Exercise the embedded graduated @ipab/wiki-viewer opening the L1 Wiki brief
          const l1Inspection = towerPayload.inspections["l1-brief"];
          expect(l1Inspection?.bundleCid).toBeTruthy();
          expect(l1Inspection?.resolvedAppCid).toBeTruthy();
          const wikiSession = await work.startMcpSession(
            l1Inspection!.resolvedAppCid!,
            [l1Inspection!.bundleCid!],
          );
          const wikiPagesRes = await wikiSession.callTool(
            "list_pages",
            {},
            { caller: "app" },
          );
          expect(wikiPagesRes.isError, JSON.stringify(wikiPagesRes)).not.toBe(
            true,
          );
          const wikiPages = z
            .object({
              mode: z.literal("wiki"),
              pages: z.array(z.object({ path: z.string() })),
              total: z.number(),
            })
            .parse(wikiPagesRes.structuredContent);
          expect(wikiPages.total).toBe(1);
          expect(wikiPages.pages[0]?.path).toBe("brief.md");

          const wikiPageRes = await wikiSession.callTool(
            "read_page",
            { path: "brief.md" },
            { caller: "app" },
          );
          expect(wikiPageRes.isError, JSON.stringify(wikiPageRes)).not.toBe(
            true,
          );
          const wikiPage = z
            .object({
              path: z.literal("brief.md"),
              rawContent: z.string(),
            })
            .parse(wikiPageRes.structuredContent);
          expect(wikiPage.rawContent).toContain("核心目标");
          await wikiSession.stop();
          const wikiExitSnap = await wikiSession.waitForExit();
          expect(wikiExitSnap.process.state).toMatchObject({
            kind: "exited",
            exit: { kind: "code", code: 0 },
          });

          // 6. Failure path: unknown layer returns error without crashing session
          const badLayer = await session.callTool(
            "read_layer",
            { layerId: "nonexistent-layer" },
            { caller: "app" },
          );
          expect(badLayer.isError).toBe(true);

          // 7. Normal close & exit code 0
          const closed = await session.callTool(
            "session_close",
            {},
            { caller: "app" },
          );
          expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
          await session.stop();
          const exitSnap = await session.waitForExit();
          expect(exitSnap.process.state).toMatchObject({
            kind: "exited",
            exit: { kind: "code", code: 0 },
          });
        } finally {
          await work.close();
        }
      },
    );
  },
);
