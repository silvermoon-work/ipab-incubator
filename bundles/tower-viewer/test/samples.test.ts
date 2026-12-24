import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openBundle } from "@ipab/bundle";
import { encodeSchema, type BundleType } from "@ipab/bundle";
import { CID } from "multiformats/cid";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BLUEPRINT_BUNDLE_TYPE,
  materializeBlueprintBundle,
} from "../src/shared/blueprint-bundle.js";
import { reduceTowerState } from "../src/shared/reducer.js";
import {
  buildCarBundle,
  buildHeteroSampleSuite,
  createHeteroDemoBlueprint,
  createHeteroTowerDemoModel,
  extractCarV1,
  SLOT_V1,
  SLOT_V2,
} from "../src/shared/samples.js";
import { parseYaml, stringifyYaml } from "../src/shared/yaml.js";

const BUNDLE_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));
const BUNDLES_DIR = resolve(BUNDLE_ROOT, "..");

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

describe(
  "Tower v3 sample CAR suite and self-contained Blueprint schema",
  { tags: ["unit"] },
  () => {
    it("encodes self-contained DEFAULT_BLUEPRINT_BUNDLE_TYPE deterministically", async () => {
      const [a, b] = await Promise.all([
        encodeSchema(DEFAULT_BLUEPRINT_BUNDLE_TYPE),
        encodeSchema(DEFAULT_BLUEPRINT_BUNDLE_TYPE),
      ]);
      expect(a.cid.toV1().toString()).toBe(b.cid.toV1().toString());
      expect(DEFAULT_BLUEPRINT_BUNDLE_TYPE.contentType).toBe(
        "application/yaml",
      );
    });

    it("builds self-contained v3 demo & reeval CAR suites with symmetric blueprint/deliverable slots and top-level apps/", async () => {
      const towerSchema = readJson<BundleType>(
        resolve(BUNDLE_ROOT, "schemas", "tower-project.json"),
      );
      const wikiSchema = readJson<BundleType>(
        resolve(BUNDLE_ROOT, "schemas", "wiki.json"),
      );
      const umlSchema = readJson<BundleType>(
        resolve(BUNDLES_DIR, "uml-viewer", "schemas", "uml-studio.json"),
      );
      const weeklySchema = readJson<BundleType>(
        resolve(
          BUNDLES_DIR,
          "weekly-draft-viewer",
          "schemas",
          "contribution.json",
        ),
      );

      // Build lightweight valid CARs for external dependencies
      const [umlSample, wikiViewerApp, umlApp, weeklyApp] = await Promise.all([
        buildCarBundle({
          ".bundle.yaml": stringifyYaml({
            title: "Mock UML Sample",
            description: "UML Architecture",
            entry: "uml.json",
            type: ".bundle-type.yaml",
          }),
          ".bundle-type.yaml": `${JSON.stringify(umlSchema, null, 2)}\n`,
          "uml.json": `${JSON.stringify({
            schemaVersion: "1.0",
            id: "arch-demo",
            title: "Architecture Demo",
            backbone: {
              entities: [],
              events: [],
              stateMachines: [],
              interactions: [],
            },
            views: [],
          })}\n`,
        }),
        buildCarBundle({
          ".bundle.yaml": stringifyYaml({
            title: "Mock Wiki Viewer App",
            description: "App",
            entry: "app.cjs",
            type: ".bundle-type.yaml",
          }),
          ".bundle-type.yaml": `${JSON.stringify({ contentType: "application/javascript" })}\n`,
          "app.cjs": "module.exports = {};\n",
        }),
        buildCarBundle({
          ".bundle.yaml": stringifyYaml({
            title: "Mock UML App",
            description: "App",
            entry: "app.cjs",
            type: ".bundle-type.yaml",
          }),
          ".bundle-type.yaml": `${JSON.stringify({ contentType: "application/javascript" })}\n`,
          "app.cjs": "module.exports = { app: 'uml' };\n",
        }),
        buildCarBundle({
          ".bundle.yaml": stringifyYaml({
            title: "Mock Weekly App",
            description: "App",
            entry: "app.cjs",
            type: ".bundle-type.yaml",
          }),
          ".bundle-type.yaml": `${JSON.stringify({ contentType: "application/javascript" })}\n`,
          "app.cjs": "module.exports = { app: 'weekly' };\n",
        }),
      ]);

      const suite = await buildHeteroSampleSuite({
        towerSchema,
        wikiSchema,
        umlSchema,
        weeklySchema,
        umlSampleCarBytes: umlSample.carBytes,
        wikiViewerAppCarBytes: wikiViewerApp.carBytes,
        umlViewerAppCarBytes: umlApp.carBytes,
        weeklyDraftViewerAppCarBytes: weeklyApp.carBytes,
      });

      const expectedBlueprintSchema = await encodeSchema(
        DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      );
      expect(suite.schemas.blueprintSchemaCid).toBe(
        expectedBlueprintSchema.cid.toV1().toString(),
      );
      const expectedWikiSchema = await encodeSchema(wikiSchema);
      expect(suite.schemas.wikiSchemaCid).toBe(
        expectedWikiSchema.cid.toV1().toString(),
      );
      for (const sample of [suite.l1BriefNote, suite.l1BriefNoteV2]) {
        const bundle = await openBundle(CID.parse(sample.cid), {
          resolveCid(cid) {
            const block = sample.blocks.get(cid.toV1().toString());
            if (!block)
              throw new Error(`Missing sample block: ${cid.toString()}`);
            return Promise.resolve(block);
          },
        });
        expect(bundle.validation.status).toBe("validated");
        expect(bundle.schema.cid.toV1().toString()).toBe(
          suite.schemas.wikiSchemaCid,
        );
        expect(bundle.manifest.entry).toBe("wiki.yaml");
        expect(bundle.files).toContain("brief.md");
        const manifest = parseYaml(
          new Uint8Array(
            await new Response(
              await bundle.readFile(bundle.manifest.entry),
            ).arrayBuffer(),
          ),
        ) as Record<string, unknown>;
        expect(manifest).toMatchObject({
          home: "brief.md",
          nav: [
            {
              title: "L1 简报",
              items: [{ title: manifest["title"], path: "brief.md" }],
            },
          ],
        });
        const brief = await new Response(
          await bundle.readFile("brief.md"),
        ).text();
        expect(brief).toContain(`# ${String(manifest["title"])}\n`);
        expect(brief).toContain("核心目标");
      }
      expect(suite.l1BriefNoteV2.cid).not.toBe(suite.l1BriefNote.cid);

      // Verify independent Blueprint CAR matches materializeBlueprintBundle
      const demoBp = createHeteroDemoBlueprint({
        wikiSchemaCid: suite.schemas.wikiSchemaCid,
        umlSchemaCid: suite.schemas.umlSchemaCid,
        weeklySchemaCid: suite.schemas.weeklySchemaCid,
      });
      const materialized = await materializeBlueprintBundle(demoBp);
      expect(suite.blueprintDemo.cid).toBe(materialized.cid);
      expect(suite.blueprintReeval.cid).not.toBe(suite.blueprintDemo.cid);

      // Demo tower CAR must self-contain blueprintDemo, L1, L2, L3, and all 3 layer Apps
      for (const cid of [
        suite.blueprintDemo.cid,
        suite.l1BriefNote.cid,
        suite.l2ArchitectureUml.cid,
        suite.l3DeliveryDraft.cid,
        wikiViewerApp.cid,
        umlApp.cid,
        weeklyApp.cid,
      ]) {
        expect(suite.towerHeteroDemo.blocks.has(cid)).toBe(true);
      }

      // Reeval tower CAR must self-contain BOTH blueprint v1/v2, BOTH L1 v1/v2, L2, L3, and all 3 layer Apps
      for (const cid of [
        suite.blueprintDemo.cid,
        suite.blueprintReeval.cid,
        suite.l1BriefNote.cid,
        suite.l1BriefNoteV2.cid,
        suite.l2ArchitectureUml.cid,
        suite.l3DeliveryDraft.cid,
        wikiViewerApp.cid,
        umlApp.cid,
        weeklyApp.cid,
      ]) {
        expect(suite.towerHeteroReeval.blocks.has(cid)).toBe(true);
      }

      expect(SLOT_V2.localeCompare(SLOT_V1)).toBeGreaterThan(0);

      const demoModel = createHeteroTowerDemoModel({
        wikiSchemaCid: suite.schemas.wikiSchemaCid,
        umlSchemaCid: suite.schemas.umlSchemaCid,
        weeklySchemaCid: suite.schemas.weeklySchemaCid,
        blueprintBundleCid: suite.blueprintDemo.cid,
        l1BundleCid: suite.l1BriefNote.cid,
        l2BundleCid: suite.l2ArchitectureUml.cid,
        l3BundleCid: suite.l3DeliveryDraft.cid,
      });
      const reduced = reduceTowerState(demoModel, {
        "l1-brief": {
          bundleCid: suite.l1BriefNote.cid,
          reachable: true,
          actualSchemaCid: suite.schemas.wikiSchemaCid,
          files: [],
          resolvedAppCid: wikiViewerApp.cid,
          appSource: "inline",
        },
        "l2-architecture": {
          bundleCid: suite.l2ArchitectureUml.cid,
          reachable: true,
          actualSchemaCid: suite.schemas.umlSchemaCid,
          files: [],
          resolvedAppCid: umlApp.cid,
          appSource: "inline",
        },
        "l3-delivery": {
          bundleCid: suite.l3DeliveryDraft.cid,
          reachable: true,
          actualSchemaCid: suite.schemas.weeklySchemaCid,
          files: [],
          resolvedAppCid: weeklyApp.cid,
          appSource: "inline",
        },
      });
      expect(reduced.consensusCount).toBe(2);
      expect(reduced.nextAction.layerId).toBe("l3-delivery");

      // Exercise extractCarV1 malformed-CAR guards and buildWeeklyDraftContentCar without authors
      expect(() => extractCarV1(new Uint8Array([0xff, 0x01]))).toThrow();
      expect(() =>
        extractCarV1(
          new Uint8Array([
            0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01,
          ]),
        ),
      ).toThrow();
      expect(() => extractCarV1(new Uint8Array([0x02, 0xa0, 0xa0]))).toThrow(
        /root CID/i,
      );
      expect(() =>
        extractCarV1(new Uint8Array([0x01, 0x00, 0x05, 0x01])),
      ).toThrow(/Truncated/i);
      expect(() =>
        extractCarV1(new Uint8Array([0x01, 0x00, 0x02, 0x00, 0x00])),
      ).toThrow(/Unsupported CAR CID version/i);
    }, 30_000);

    it("embeds a real graduated @ipab/wiki-viewer CAR in built dist/samples/tower-hetero-demo.car", async () => {
      const demoCarPath = resolve(
        BUNDLE_ROOT,
        "dist",
        "samples",
        "tower-hetero-demo.car",
      );
      const { cid: rootCid, blocks } = extractCarV1(readFileSync(demoCarPath));
      const towerBundle = await openBundle(CID.parse(rootCid), {
        resolveCid(cid) {
          const block = blocks.get(cid.toV1().toString());
          if (!block) {
            return Promise.reject(
              new Error(`Missing tower block: ${cid.toString()}`),
            );
          }
          return Promise.resolve(block);
        },
      });
      expect(towerBundle.files).toContain("apps/layers/l1-brief/.bundle.yaml");
      expect(towerBundle.files).toContain(
        "apps/layers/l1-brief/resources/system-app.json",
      );
      const embeddedManifest = parseYaml(
        new Uint8Array(
          await new Response(
            await towerBundle.readFile("apps/layers/l1-brief/.bundle.yaml"),
          ).arrayBuffer(),
        ),
      ) as Record<string, unknown>;
      expect(embeddedManifest["entry"]).toBe("app.mjs");
      const systemApp = JSON.parse(
        await new Response(
          await towerBundle.readFile(
            "apps/layers/l1-brief/resources/system-app.json",
          ),
        ).text(),
      ) as Record<string, unknown>;
      expect(systemApp).toMatchObject({
        format: 1,
        name: "wiki-viewer",
      });
    });
  },
);
