import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeSchema, type BundleType } from "@ipab/bundle/data";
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
import { stringifyYaml } from "../src/shared/yaml.js";

const BUNDLE_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));
const BUNDLES_DIR = resolve(BUNDLE_ROOT, "..");

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

describe(
  "Tower v3 sample CAR suite and Blueprint schema parity",
  { tags: ["unit"] },
  () => {
    it("keeps DEFAULT_BLUEPRINT_BUNDLE_TYPE byte-identical to bundles/blueprint-viewer/schemas/blueprint.json", async () => {
      const viewerBlueprintSchema = readJson<BundleType>(
        resolve(BUNDLES_DIR, "blueprint-viewer", "schemas", "blueprint.json"),
      );
      expect(DEFAULT_BLUEPRINT_BUNDLE_TYPE).toEqual(viewerBlueprintSchema);

      const [a, b] = await Promise.all([
        encodeSchema(DEFAULT_BLUEPRINT_BUNDLE_TYPE),
        encodeSchema(viewerBlueprintSchema),
      ]);
      expect(a.cid.toV1().toString()).toBe(b.cid.toV1().toString());
    });

    it("builds self-contained v3 demo & reeval CAR suites with symmetric blueprint/deliverable slots and top-level apps/", async () => {
      const towerSchema = readJson<BundleType>(
        resolve(BUNDLE_ROOT, "schemas", "tower-project.json"),
      );
      const blueprintSchema = readJson<BundleType>(
        resolve(BUNDLES_DIR, "blueprint-viewer", "schemas", "blueprint.json"),
      );
      const markdownSchema = readJson<BundleType>(
        resolve(BUNDLES_DIR, "markdown-viewer", "schemas", "markdown.json"),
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

      // Build lightweight valid CARs for external dependencies (plus real blueprint-viewer app.car)
      const blueprintViewerAppBytes = readFileSync(
        resolve(BUNDLES_DIR, "blueprint-viewer", "dist", "app.car"),
      );
      const [umlSample, markdownViewerApp, umlApp, weeklyApp] =
        await Promise.all([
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
              title: "Mock Markdown Viewer App",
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
        blueprintSchema,
        markdownSchema,
        umlSchema,
        weeklySchema,
        umlSampleCarBytes: umlSample.carBytes,
        blueprintViewerAppCarBytes: blueprintViewerAppBytes,
        markdownViewerAppCarBytes: markdownViewerApp.carBytes,
        umlViewerAppCarBytes: umlApp.carBytes,
        weeklyDraftViewerAppCarBytes: weeklyApp.carBytes,
      });

      const blueprintViewerApp = extractCarV1(blueprintViewerAppBytes);

      // Verify independent Blueprint CAR matches materializeBlueprintBundle
      const demoBp = createHeteroDemoBlueprint({
        markdownSchemaCid: suite.schemas.markdownSchemaCid,
        umlSchemaCid: suite.schemas.umlSchemaCid,
        weeklySchemaCid: suite.schemas.weeklySchemaCid,
      });
      const materialized = await materializeBlueprintBundle(
        demoBp,
        blueprintSchema,
      );
      expect(suite.blueprintDemo.cid).toBe(materialized.cid);
      expect(suite.blueprintReeval.cid).not.toBe(suite.blueprintDemo.cid);

      // Demo tower CAR must self-contain blueprintDemo, L1, L2, L3, and all 4 Apps
      for (const cid of [
        suite.blueprintDemo.cid,
        suite.l1BriefNote.cid,
        suite.l2ArchitectureUml.cid,
        suite.l3DeliveryDraft.cid,
        blueprintViewerApp.cid,
        markdownViewerApp.cid,
        umlApp.cid,
        weeklyApp.cid,
      ]) {
        expect(suite.towerHeteroDemo.blocks.has(cid)).toBe(true);
      }

      // Reeval tower CAR must self-contain BOTH blueprint v1/v2, BOTH L1 v1/v2, L2, L3, and all 4 Apps
      for (const cid of [
        suite.blueprintDemo.cid,
        suite.blueprintReeval.cid,
        suite.l1BriefNote.cid,
        suite.l1BriefNoteV2.cid,
        suite.l2ArchitectureUml.cid,
        suite.l3DeliveryDraft.cid,
        blueprintViewerApp.cid,
        markdownViewerApp.cid,
        umlApp.cid,
        weeklyApp.cid,
      ]) {
        expect(suite.towerHeteroReeval.blocks.has(cid)).toBe(true);
      }

      expect(SLOT_V2.localeCompare(SLOT_V1)).toBeGreaterThan(0);

      const demoModel = createHeteroTowerDemoModel({
        markdownSchemaCid: suite.schemas.markdownSchemaCid,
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
          actualSchemaCid: suite.schemas.markdownSchemaCid,
          files: [],
          resolvedAppCid: markdownViewerApp.cid,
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
  },
);
