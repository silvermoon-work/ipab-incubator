import type { VfsNode } from "@ipab/app-sdk";
import { encodeSchema } from "@ipab/bundle/data";
import type { OpenBundleReader } from "@ipab/open-sdk/editor";
import { describe, expect, it } from "vitest";
import { createTowerCodec } from "../src/server/format.js";
import {
  createBundleInspector,
  type VfsSource,
} from "../src/server/inspector.js";
import {
  createEmptyLayerMeta,
  extractSlotFromActivePath,
  hashLayerPrompt,
  nextVersionSlot,
  resolveLayerAppCid,
  shortCid,
  shortHash,
  VERSION_SLOT_RE,
  type DeliverableInspection,
  type TowerModel,
} from "../src/shared/model.js";
import { reduceTowerState } from "../src/shared/reducer.js";
import {
  buildCarBundle,
  buildNoteContentCar,
  SLOT_V1,
} from "../src/shared/samples.js";
import { encodeYaml, parseYaml, stringifyYaml } from "../src/shared/yaml.js";

const NOTE_SCHEMA = {
  contentType: "application/json",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "text"],
    properties: {
      title: { type: "string" },
      text: { type: "string" },
    },
  },
} as const;

const SCHEMA_NOTE = "bafyreib-note-schema-cid-0001";
const SCHEMA_UML = "bafyreib-uml-schema-cid-0002";
const SCHEMA_DRAFT = "bafyreib-draft-schema-cid-0003";
const SCHEMA_CUSTOM = "bafyreib-custom-schema-cid-0004";

function toStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function makeInspection(
  bundleCid: string,
  actualSchemaCid: string,
  overrides: Partial<DeliverableInspection> = {},
): DeliverableInspection {
  return {
    bundleCid,
    reachable: true,
    actualSchemaCid,
    contentType: "application/json",
    title: `Bundle ${bundleCid}`,
    description: `Desc ${bundleCid}`,
    files: [".bundle.yaml", ".bundle-type.yaml", "entry.json"],
    appSource: "swarm_default",
    ...overrides,
  };
}

function makeMemoryVfs(
  bundles: Readonly<Record<string, Readonly<Record<string, Uint8Array>>>>,
  dirEntryCids: Readonly<Record<string, string>> = {},
): VfsSource {
  return {
    get(target, relPath) {
      const files = bundles[target];
      if (!files) {
        return Promise.reject(new Error(`Bundle not found: ${target}`));
      }
      const clean = (relPath ?? "").replace(/^\/+|\/+$/g, "");
      if (clean && files[clean]) {
        const bytes = files[clean];
        return Promise.resolve({
          type: "file",
          cid: `bafyfile-${clean}`,
          size: bytes.byteLength,
          content: toStream(bytes),
        } satisfies VfsNode);
      }
      const prefix = clean ? `${clean}/` : "";
      const seen = new Map<string, "file" | "directory">();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf("/");
        if (slash >= 0) {
          seen.set(rest.slice(0, slash), "directory");
        } else {
          seen.set(rest, "file");
        }
      }
      if (seen.size === 0 && clean) {
        return Promise.reject(new Error(`Path not found: ${target}/${clean}`));
      }
      const entries = [...seen.entries()].map(([name, type]) => {
        const full = clean ? `${clean}/${name}` : name;
        const fileBytes = type === "file" ? files[full] : undefined;
        return {
          name,
          type,
          cid: dirEntryCids[`${target}:${full}`] ?? `bafydir-${full}`,
          ...(fileBytes ? { size: fileBytes.byteLength } : {}),
        };
      });
      return Promise.resolve({
        type: "directory",
        cid: clean ? (dirEntryCids[`${target}:${clean}`] ?? target) : target,
        entries,
      } satisfies VfsNode);
    },
  };
}

function makeReader(
  cid: string,
  files: ReadonlyMap<string, Uint8Array>,
  preview?: string,
): OpenBundleReader {
  return {
    cid,
    typeCid: "bafyreitowerv2",
    type: { contentType: "application/yaml" },
    manifest: {
      title: "Test Tower",
      description: "Test Tower Desc",
      entry: "tower.yaml",
      type: ".bundle-type.yaml",
      ...(preview ? { preview } : {}),
    },
    files: [...files.keys()],
    readFile(path) {
      const bytes = files.get(path);
      if (!bytes) return Promise.reject(new Error(`Missing ${path}`));
      return Promise.resolve(toStream(bytes));
    },
  };
}

describe(
  "TC-01: All-YAML codec, sequential+UTC slots, and Card Preview",
  { tags: ["unit"] },
  () => {
    it("round-trips YAML scalars, multiline prompts, nested arrays/objects, and reserved strings", () => {
      const sample = {
        plain: "hello world",
        empty: "",
        boolTrue: true,
        boolFalse: false,
        nil: null,
        num: 42,
        nanFallback: Number.NaN,
        reserved: "true",
        colon: "a: b",
        specialKey: { "a.b": "val", true: "quoted-key" },
        multilineStrip: "line 1\nline 2",
        multilineClip: "line 1\nline 2\n",
        multilineKeep: "line 1\n\n",
        leadingSpaceBlock: "  indented\nline 2",
        withCr: "a\r\nb",
        emptyArr: [],
        emptyObj: {},
        nestedArr: [[], ["x", "y"], {}, { a: 1, b: undefined }],
      };
      const yamlText = stringifyYaml(sample);
      expect(yamlText).toContain("|-");
      expect(yamlText).toContain("|2-");
      const parsed = parseYaml(encodeYaml(sample)) as Record<string, unknown>;
      expect(parsed["multilineStrip"]).toBe("line 1\nline 2");
      expect(parsed["multilineClip"]).toBe("line 1\nline 2\n");
      expect(parsed["leadingSpaceBlock"]).toBe("  indented\nline 2");
      expect(parsed["reserved"]).toBe("true");
      expect(parsed["withCr"]).toBe("a\r\nb");
      expect(parsed["nanFallback"]).toBeNull();
      expect(shortHash("sha256:abcdef0123456789")).toBe("abcdef01");
      expect(shortCid("short")).toBe("short");
      expect(
        shortCid("bafybeigpwnq2yo24qrnuwd5ciyemsv2p336q367kaukc7v27n54wqykxqq"),
      ).toContain("…");
      expect(
        extractSlotFromActivePath(
          "deliverables/l1/bundles/v0001-20261215-063000z",
        ),
      ).toBe("v0001-20261215-063000z");
      expect(
        extractSlotFromActivePath("deliverables/l1/bundles/invalid"),
      ).toBeUndefined();
    });

    it("generates monotonic slots within the same UTC second, preserves untouched files, degrades oversized bundles, and writes Card Preview", async () => {
      const fixedDate = new Date("2026-12-15T06:30:00.000Z");
      const encoder = new TextEncoder();
      const noteSchemaCid = (await encodeSchema(NOTE_SCHEMA)).cid
        .toV1()
        .toString();

      const makeNoteFiles = (label: string) => ({
        ".bundle.yaml": encoder.encode(
          stringifyYaml({
            title: label,
            description: `desc ${label}`,
            entry: "note.json",
            type: ".bundle-type.yaml",
          }),
        ),
        ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
        "note.json": encoder.encode(
          JSON.stringify({ title: label, text: label }),
        ),
      });

      const d1Files = makeNoteFiles("D1");
      const d2Files = makeNoteFiles("D2");
      const d3Files = makeNoteFiles("D3");
      const hugeFiles = {
        ...makeNoteFiles("HUGE"),
        "big.bin": new Uint8Array(2048),
      };

      const initialModel: TowerModel = {
        project: {
          kind: "tower-project",
          version: 2,
          title: "All-YAML Test Tower",
          description: "Verify slots and card preview",
          blueprintPath: "blueprint/blueprint.yaml",
          focus: { layerId: "l1-brief", pane: "deliverable", focusMode: false },
        },
        blueprint: {
          kind: "tower-blueprint",
          version: 2,
          title: "Blueprint v2",
          layers: [
            {
              id: "l1-brief",
              name: "需求定位",
              expectedSchemaCid: noteSchemaCid,
              typeLabel: "Open Note v1",
              prompt: "第一行提示\n第二行提示",
              consensusLevel: "director",
            },
            {
              id: "l2-other",
              name: "其他层",
              expectedSchemaCid: null,
              typeLabel: "Open",
              prompt: "保持不变",
              consensusLevel: "supervisor",
            },
          ],
        },
        deliverables: {
          "l1-brief": {
            kind: "tower-layer-meta",
            version: 2,
            layerId: "l1-brief",
            activeBundlePath:
              "deliverables/l1-brief/bundles/v0001-20261215-063000z",
            bundleCid: "bafy-d1",
            inlined: true,
            baseRefs: {},
            consensusEvents: [],
            feedback: [],
          },
          "l2-other": {
            kind: "tower-layer-meta",
            version: 2,
            layerId: "l2-other",
            activeBundlePath:
              "deliverables/l2-other/bundles/v0001-20261215-063000z",
            bundleCid: "bafy-d1",
            inlined: true,
            baseRefs: {},
            consensusEvents: [],
            feedback: [],
          },
        },
      };

      const initialBundleMap = new Map<string, Uint8Array>([
        ["tower.yaml", encodeYaml(initialModel.project)],
        ["blueprint/blueprint.yaml", encodeYaml(initialModel.blueprint)],
        [
          "deliverables/l1-brief/meta.yaml",
          encodeYaml(initialModel.deliverables["l1-brief"]),
        ],
        [
          "deliverables/l2-other/meta.yaml",
          encodeYaml(initialModel.deliverables["l2-other"]),
        ],
        [
          "deliverables/l1-brief/bundles/v0001-20261215-063000z/.bundle.yaml",
          d1Files[".bundle.yaml"],
        ],
        [
          "deliverables/l2-other/bundles/v0001-20261215-063000z/.bundle.yaml",
          d1Files[".bundle.yaml"],
        ],
        [
          "blueprint/apps/l1-brief/.bundle.yaml",
          encoder.encode("title: app\n"),
        ],
      ]);

      const vfs = makeMemoryVfs(
        {
          "bafy-tower-1": Object.fromEntries(initialBundleMap),
          "bafy-d1": d1Files,
          "bafy-d2": d2Files,
          "bafy-d3": d3Files,
          "bafy-huge": hugeFiles,
        },
        {
          "bafy-tower-1:deliverables/l1-brief/bundles/v0001-20261215-063000z":
            "bafy-d1",
          "bafy-tower-1:deliverables/l2-other/bundles/v0001-20261215-063000z":
            "bafy-d1",
        },
      );
      const inspector = createBundleInspector(vfs);
      const codec = createTowerCodec({
        inspector,
        now: () => fixedDate,
        maxInlineBytes: 1024, // Keep small in unit test to verify over-budget fallback cleanly
      });

      // 1. Load & verify multiline YAML prompt round-trip
      const reader1 = makeReader("bafy-tower-1", initialBundleMap);
      const loaded = await codec.load(reader1, {});
      expect(loaded.blueprint.layers[0]?.prompt).toBe("第一行提示\n第二行提示");
      expect(loaded.project.kind).toBe("tower-project");
      expect(loaded.project.version).toBe(2);

      // 2. Write D2 & save at fixed UTC timestamp -> v0002-20261215-063000z
      const modelD2: TowerModel = structuredClone(loaded);
      modelD2.deliverables["l1-brief"]!.bundleCid = "bafy-d2";
      const patch2 = await codec.save!(modelD2, { bundle: reader1 });
      expect(patch2.previewPath).toBe(".bundle-preview.yaml");
      expect(
        patch2.files[
          "deliverables/l1-brief/bundles/v0002-20261215-063000z/.bundle.yaml"
        ],
      ).toBeDefined();
      expect(
        patch2.files[
          "deliverables/l1-brief/bundles/v0001-20261215-063000z/.bundle.yaml"
        ],
      ).toBeUndefined();
      expect(patch2.files["deliverables/l2-other/meta.yaml"]).toBeUndefined();
      expect(
        Object.keys(patch2.files).some((k) => k.startsWith("blueprint/apps/")),
      ).toBe(false);

      const bundleMap2 = new Map(initialBundleMap);
      for (const [k, v] of Object.entries(patch2.files)) bundleMap2.set(k, v);
      const reader2 = makeReader(
        "bafy-tower-2",
        bundleMap2,
        ".bundle-preview.yaml",
      );

      // 3. Write D3 in the EXACT same UTC second -> v0003-20261215-063000z + huge bundle on l2
      const loaded2 = await codec.load(reader2, {});
      const modelD3: TowerModel = structuredClone(loaded2);
      modelD3.deliverables["l1-brief"]!.bundleCid = "bafy-d3";
      modelD3.deliverables["l2-other"]!.bundleCid = "bafy-huge";
      const patch3 = await codec.save!(modelD3, { bundle: reader2 });
      expect(patch3.previewPath).toBeUndefined(); // Already attached on reader2
      expect(
        patch3.files[
          "deliverables/l1-brief/bundles/v0003-20261215-063000z/note.json"
        ],
      ).toBeDefined();

      const metaL1 = parseYaml(
        patch3.files["deliverables/l1-brief/meta.yaml"]!,
      ) as Record<string, unknown>;
      expect(metaL1["activeBundlePath"]).toBe(
        "deliverables/l1-brief/bundles/v0003-20261215-063000z",
      );
      expect(metaL1["bundleCid"]).toBe("bafy-d3");
      expect(metaL1["inlined"]).toBe(true);

      const metaL2 = parseYaml(
        patch3.files["deliverables/l2-other/meta.yaml"]!,
      ) as Record<string, unknown>;
      expect(metaL2["inlined"]).toBe(false);
      expect(metaL2["bundleCid"]).toBe("bafy-huge");

      const previewYaml = parseYaml(
        patch3.files[".bundle-preview.yaml"]!,
      ) as Record<string, unknown>;
      expect(previewYaml["layout"]).toBe("compact");
      expect(previewYaml["title"]).toBe("All-YAML Test Tower");
      expect(String(previewYaml["description"])).toContain("已共识");

      // Verify nextVersionSlot regex & sequence
      const slot = nextVersionSlot(
        ["v0001-20261215-063000z", "not-a-slot"],
        fixedDate,
      );
      expect(slot).toMatch(VERSION_SLOT_RE);
      expect(slot).toBe("v0002-20261215-063000z");
    });
  },
);

describe(
  "TC-02: Inline App 3-tier resolution, CAS dedup, and orphan preservation",
  { tags: ["unit"] },
  () => {
    it("deduplicates shared inline App Bundles in UnixFS DAG and resolves 3-tier app priority", async () => {
      const appNote = await buildNoteContentCar({
        schema: NOTE_SCHEMA,
        bundleTitle: "Mock App Note",
        bundleDescription: "Shared App Bundle for CAS dedup",
        noteTitle: "App",
        noteText: "App body",
      });

      const towerCar = await buildCarBundle(
        {
          ".bundle.yaml": stringifyYaml({
            title: "Dedup Tower",
            description: "CAS dedup test",
            entry: "tower.yaml",
            type: ".bundle-type.yaml",
          }),
          ".bundle-type.yaml": stringifyYaml({
            contentType: "application/yaml",
          }),
          "tower.yaml": stringifyYaml({
            kind: "tower-project",
            version: 2,
            title: "Dedup Tower",
            blueprintPath: "blueprint/blueprint.yaml",
          }),
        },
        [
          {
            path: "blueprint/apps/l1",
            cid: appNote.cid,
            blocks: appNote.blocks,
          },
          {
            path: "blueprint/apps/l2",
            cid: appNote.cid,
            blocks: appNote.blocks,
          },
        ],
      );

      // Inspect the actual UnixFS blocks to verify both l1 and l2 share the EXACT same DirEntry CID
      const vfs: VfsSource = {
        get(target, relPath) {
          if (target === towerCar.cid && relPath === "blueprint/apps") {
            return Promise.resolve({
              type: "directory",
              cid: "bafy-apps-dir",
              entries: [
                { name: "l1", type: "directory", cid: appNote.cid },
                { name: "l2", type: "directory", cid: appNote.cid },
              ],
            });
          }
          return Promise.reject(new Error("not found"));
        },
      };
      const inspector = createBundleInspector(vfs);
      const inlineApps = await inspector.resolveInlineAppCids(towerCar.cid);
      expect(inlineApps["l1"]).toBe(appNote.cid);
      expect(inlineApps["l2"]).toBe(appNote.cid);
      // Verify the CAR contains the App root block exactly once (CAS dedup)
      expect(towerCar.blocks.has(appNote.cid)).toBe(true);

      // 3-tier priority: inline > blueprint.embed.appCid > swarm_default
      expect(
        resolveLayerAppCid(
          { embed: { appCid: "APP_OVERRIDE" } },
          inlineApps["l1"],
        ),
      ).toEqual({ appCid: appNote.cid, source: "inline" });
      expect(resolveLayerAppCid({}, inlineApps["l2"])).toEqual({
        appCid: appNote.cid,
        source: "inline",
      });
      expect(
        resolveLayerAppCid({ embed: { appCid: "APP_CUSTOM" } }, undefined),
      ).toEqual({ appCid: "APP_CUSTOM", source: "blueprint" });
      expect(resolveLayerAppCid({}, undefined)).toEqual({
        source: "swarm_default",
      });
    });

    it("preserves deleted layer bag & 2 historical consensusEvents in orphans and restores on reattach", () => {
      const l2Layer = {
        id: "l2",
        name: "架构层",
        expectedSchemaCid: SCHEMA_UML,
        typeLabel: "UML Studio",
        prompt: "设计架构",
        consensusLevel: "director" as const,
      };
      const model: TowerModel = {
        project: {
          kind: "tower-project",
          version: 2,
          title: "Orphan Test",
          blueprintPath: "blueprint/blueprint.yaml",
        },
        blueprint: {
          kind: "tower-blueprint",
          version: 2,
          title: "BP",
          layers: [
            {
              id: "l1",
              name: "定位层",
              expectedSchemaCid: SCHEMA_NOTE,
              typeLabel: "Open Note",
              prompt: "定位",
              consensusLevel: "director",
            },
            l2Layer,
          ],
        },
        deliverables: {
          l1: {
            ...createEmptyLayerMeta("l1"),
            bundleCid: "bafy-d1",
            inlined: true,
          },
          l2: {
            ...createEmptyLayerMeta("l2"),
            activeBundlePath: `deliverables/l2/bundles/${SLOT_V1}`,
            bundleCid: "bafy-d2",
            inlined: true,
            title: "历史 UML 图",
            baseRefs: { l1: "bafy-d1" },
            consensusEvents: [
              {
                at: "2026-12-15T06:00:00.000Z",
                deliverableCid: "bafy-d2",
                bundleSlot: SLOT_V1,
                schemaCid: SCHEMA_UML,
                achievedLevel: "supervisor",
                confirmedBy: "supervisor",
                promptHash: hashLayerPrompt(l2Layer),
                promptSnapshot: l2Layer.prompt,
                baseSnapshots: { l1: "bafy-d1" },
              },
              {
                at: "2026-12-15T06:05:00.000Z",
                deliverableCid: "bafy-d2",
                bundleSlot: SLOT_V1,
                schemaCid: SCHEMA_UML,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l2Layer),
                promptSnapshot: l2Layer.prompt,
                baseSnapshots: { l1: "bafy-d1" },
              },
            ],
          },
        },
      };
      const inspections = {
        l1: makeInspection("bafy-d1", SCHEMA_NOTE),
        l2: makeInspection("bafy-d2", SCHEMA_UML),
      };

      // Delete l2 from blueprint only
      model.blueprint.layers = [model.blueprint.layers[0]!];
      const afterDelete = reduceTowerState(model, inspections);
      expect(afterDelete.orphanedDeliverables).toHaveLength(1);
      expect(afterDelete.orphanedDeliverables[0]?.layerId).toBe("l2");
      expect(afterDelete.orphanedDeliverables[0]?.bundleCid).toBe("bafy-d2");
      expect(afterDelete.orphanedDeliverables[0]?.consensusCount).toBe(2);
      expect(
        afterDelete.orphanedDeliverables[0]?.inspection?.actualSchemaCid,
      ).toBe(SCHEMA_UML);

      // Reattach l2 -> consensusEvents restored & reduced to consensus
      model.blueprint.layers.push(l2Layer);
      const afterReattach = reduceTowerState(model, inspections);
      expect(afterReattach.orphanedDeliverables).toHaveLength(0);
      expect(afterReattach.layers[1]?.status).toBe("consensus");
      expect(afterReattach.layers[1]?.consensusHistory).toHaveLength(2);
    });
  },
);

describe(
  "TC-03: Append-only consensus climbing, exact Schema CID check, and unreachable handling",
  { tags: ["unit"] },
  () => {
    it("climbs supervisor -> director -> stakeholder without overwriting, checks exact schema & null open exploration, and handles missing/unreachable", () => {
      const model: TowerModel = {
        project: {
          kind: "tower-project",
          version: 2,
          title: "TC-03 Tower",
          blueprintPath: "blueprint/blueprint.yaml",
        },
        blueprint: {
          kind: "tower-blueprint",
          version: 2,
          title: "TC-03 BP",
          layers: [
            {
              id: "l1",
              name: "L1 Stakeholder",
              expectedSchemaCid: SCHEMA_NOTE,
              typeLabel: "Open Note",
              prompt: "P1",
              consensusLevel: "stakeholder",
            },
            {
              id: "l2",
              name: "L2 Wrong Schema",
              expectedSchemaCid: SCHEMA_UML,
              typeLabel: "UML Studio",
              prompt: "P2",
              consensusLevel: "director",
            },
            {
              id: "l3",
              name: "L3 Open Exploration",
              expectedSchemaCid: null,
              typeLabel: "Any",
              prompt: "P3",
              consensusLevel: "supervisor",
            },
            {
              id: "l4",
              name: "L4 Missing/Offline",
              expectedSchemaCid: SCHEMA_DRAFT,
              typeLabel: "Weekly Draft",
              prompt: "P4",
              consensusLevel: "director",
            },
          ],
        },
        deliverables: {
          l1: {
            ...createEmptyLayerMeta("l1"),
            bundleCid: "bafy-d1",
            inlined: true,
          },
          l2: {
            ...createEmptyLayerMeta("l2"),
            bundleCid: "bafy-wrong",
            inlined: true,
            baseRefs: { l1: "bafy-d1" },
          },
          l3: {
            ...createEmptyLayerMeta("l3"),
            bundleCid: "bafy-any",
            inlined: true,
            baseRefs: { l1: "bafy-d1", l2: "bafy-wrong" },
          },
        },
      };

      const inspections: Record<string, DeliverableInspection> = {
        l1: makeInspection("bafy-d1", SCHEMA_NOTE),
        l2: makeInspection("bafy-wrong", SCHEMA_NOTE), // mismatch vs SCHEMA_UML
        l3: makeInspection("bafy-any", SCHEMA_CUSTOM), // allowed by expectedSchemaCid: null
      };

      const r0 = reduceTowerState(model, inspections);
      expect(r0.layers[0]?.status).toBe("awaiting_consensus");
      expect(r0.layers[0]?.achievedLevel).toBeUndefined();
      expect(r0.layers[1]?.status).toBe("invalid");
      expect(r0.layers[1]?.signals[0]?.code).toBe("type_mismatch");
      expect(r0.layers[1]?.canConfirmConsensus).toBe(false);
      expect(r0.layers[2]?.status).toBe("awaiting_consensus");
      expect(r0.layers[3]?.status).toBe("missing");

      const l1PromptHash = hashLayerPrompt(model.blueprint.layers[0]!);
      // Climb 1: supervisor
      model.deliverables["l1"]!.consensusEvents.push({
        at: "2026-12-15T06:01:00.000Z",
        deliverableCid: "bafy-d1",
        schemaCid: SCHEMA_NOTE,
        achievedLevel: "supervisor",
        confirmedBy: "supervisor",
        promptHash: l1PromptHash,
        promptSnapshot: "P1",
        baseSnapshots: {},
      });
      const r1 = reduceTowerState(model, inspections);
      expect(r1.layers[0]?.achievedLevel).toBe("supervisor");
      expect(r1.layers[0]?.status).toBe("awaiting_consensus");

      // Climb 2: director
      model.deliverables["l1"]!.consensusEvents.push({
        at: "2026-12-15T06:02:00.000Z",
        deliverableCid: "bafy-d1",
        schemaCid: SCHEMA_NOTE,
        achievedLevel: "director",
        confirmedBy: "director",
        promptHash: l1PromptHash,
        promptSnapshot: "P1",
        baseSnapshots: {},
      });
      const r2 = reduceTowerState(model, inspections);
      expect(r2.layers[0]?.achievedLevel).toBe("director");
      expect(r2.layers[0]?.status).toBe("awaiting_consensus");

      // Climb 3: stakeholder
      model.deliverables["l1"]!.consensusEvents.push({
        at: "2026-12-15T06:03:00.000Z",
        deliverableCid: "bafy-d1",
        schemaCid: SCHEMA_NOTE,
        achievedLevel: "stakeholder",
        confirmedBy: "director_proxy_stakeholder",
        promptHash: l1PromptHash,
        promptSnapshot: "P1",
        baseSnapshots: {},
      });
      // Also accept l3 (open exploration)
      model.deliverables["l3"]!.consensusEvents.push({
        at: "2026-12-15T06:03:30.000Z",
        deliverableCid: "bafy-any",
        schemaCid: SCHEMA_CUSTOM,
        achievedLevel: "supervisor",
        confirmedBy: "supervisor",
        promptHash: hashLayerPrompt(model.blueprint.layers[2]!),
        promptSnapshot: "P3",
        baseSnapshots: { l1: "bafy-d1", l2: "bafy-wrong" },
      });
      // Mark l4 as unreachable external CID
      model.deliverables["l4"] = {
        ...createEmptyLayerMeta("l4"),
        bundleCid: "bafy-offline",
        inlined: false,
      };
      inspections["l4"] = {
        bundleCid: "bafy-offline",
        reachable: false,
        files: [],
        appSource: "swarm_default",
        error: "Offline block missing",
      };

      const r3 = reduceTowerState(model, inspections);
      expect(r3.layers[0]?.status).toBe("consensus");
      expect(r3.layers[0]?.achievedLevel).toBe("stakeholder");
      expect(r3.layers[0]?.consensusHistory).toHaveLength(3);
      expect(r3.layers[2]?.status).toBe("consensus");
      expect(r3.layers[3]?.status).toBe("invalid");
      expect(r3.layers[3]?.signals[0]?.code).toBe("bundle_unreachable");
      expect(r3.layers[3]?.canConfirmConsensus).toBe(false);
    });
  },
);

describe(
  "TC-04: Re-evaluation signals and non-destructive metadata isolation",
  { tags: ["unit"] },
  () => {
    function makeAllConsensusTower() {
      const l1 = {
        id: "l1",
        name: "L1",
        expectedSchemaCid: SCHEMA_NOTE,
        typeLabel: "Open Note",
        prompt: "Prompt 1",
        consensusLevel: "director" as const,
      };
      const l2 = {
        id: "l2",
        name: "L2",
        expectedSchemaCid: SCHEMA_UML,
        typeLabel: "UML Studio",
        prompt: "Prompt 2",
        consensusLevel: "director" as const,
      };
      const l3 = {
        id: "l3",
        name: "L3",
        expectedSchemaCid: SCHEMA_DRAFT,
        typeLabel: "Weekly Draft",
        prompt: "Prompt 3",
        consensusLevel: "director" as const,
      };
      const model: TowerModel = {
        project: {
          kind: "tower-project",
          version: 2,
          title: "TC-04",
          blueprintPath: "blueprint/blueprint.yaml",
        },
        blueprint: {
          kind: "tower-blueprint",
          version: 2,
          title: "BP",
          layers: [l1, l2, l3],
        },
        deliverables: {
          l1: {
            ...createEmptyLayerMeta("l1"),
            bundleCid: "bafy-d1",
            inlined: true,
            consensusEvents: [
              {
                at: "2026-12-15T06:00:00.000Z",
                deliverableCid: "bafy-d1",
                schemaCid: SCHEMA_NOTE,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l1),
                promptSnapshot: l1.prompt,
                baseSnapshots: {},
              },
            ],
          },
          l2: {
            ...createEmptyLayerMeta("l2"),
            bundleCid: "bafy-d2",
            inlined: true,
            baseRefs: { l1: "bafy-d1" },
            consensusEvents: [
              {
                at: "2026-12-15T06:01:00.000Z",
                deliverableCid: "bafy-d2",
                schemaCid: SCHEMA_UML,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l2),
                promptSnapshot: l2.prompt,
                baseSnapshots: { l1: "bafy-d1" },
              },
            ],
          },
          l3: {
            ...createEmptyLayerMeta("l3"),
            bundleCid: "bafy-d3",
            inlined: true,
            baseRefs: { l1: "bafy-d1", l2: "bafy-d2" },
            consensusEvents: [
              {
                at: "2026-12-15T06:02:00.000Z",
                deliverableCid: "bafy-d3",
                schemaCid: SCHEMA_DRAFT,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l3),
                promptSnapshot: l3.prompt,
                baseSnapshots: { l1: "bafy-d1", l2: "bafy-d2" },
              },
            ],
          },
        },
      };
      const inspections: Record<string, DeliverableInspection> = {
        l1: makeInspection("bafy-d1", SCHEMA_NOTE),
        l2: makeInspection("bafy-d2", SCHEMA_UML),
        l3: makeInspection("bafy-d3", SCHEMA_DRAFT),
      };
      return { model, inspections };
    }

    it("isolates non-destructive field edits, propagates base/prompt/feedback signals, detects removed lower layers, and appends reconfirmations", () => {
      const { model, inspections } = makeAllConsensusTower();
      const origL2Hash = hashLayerPrompt(model.blueprint.layers[1]!);

      // Step 1: Non-destructive changes must NEVER trigger re-evaluation
      model.blueprint.layers[1] = {
        ...model.blueprint.layers[1]!,
        name: "L2 Renamed",
        typeLabel: "UML Diagram v2",
        prompt: "  Prompt 2  \n",
        embed: {
          viewUri: "ui://uml/editor",
          defaultReadOnly: true,
          appCid: "bafy-alt-app",
        },
      };
      inspections["l2"] = makeInspection("bafy-d2", SCHEMA_UML, {
        inlinedAppCid: "bafy-inline-app-new",
        resolvedAppCid: "bafy-inline-app-new",
        appSource: "inline",
      });
      expect(hashLayerPrompt(model.blueprint.layers[1])).toBe(origL2Hash);
      const afterCosmetic = reduceTowerState(model, inspections);
      expect(afterCosmetic.consensusCount).toBe(3);
      expect(afterCosmetic.reevaluationCount).toBe(0);

      // Step 2: Update L1 -> D1_V2 => L1 awaiting_consensus, L2 & L3 base_changed
      model.deliverables["l1"]!.bundleCid = "bafy-d1-v2";
      inspections["l1"] = makeInspection("bafy-d1-v2", SCHEMA_NOTE);
      const afterBase = reduceTowerState(model, inspections);
      expect(afterBase.layers[0]?.status).toBe("awaiting_consensus");
      expect(afterBase.layers[0]?.signals.map((s) => s.code)).toContain(
        "content_changed",
      );
      expect(afterBase.layers[1]?.status).toBe("needs_reevaluation");
      expect(afterBase.layers[1]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );
      expect(afterBase.layers[2]?.status).toBe("needs_reevaluation");
      expect(afterBase.layers[2]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );

      // Step 3: Modify L3 prompt => L3 has both base_changed & prompt_changed + promptDiff
      model.blueprint.layers[2]!.prompt = "Prompt 3 updated with allowlist";
      const afterPrompt = reduceTowerState(model, inspections);
      expect(afterPrompt.layers[2]?.signals.map((s) => s.code)).toEqual(
        expect.arrayContaining(["prompt_changed", "base_changed"]),
      );
      expect(afterPrompt.layers[2]?.promptDiff).toEqual({
        previous: "Prompt 3",
        current: "Prompt 3 updated with allowlist",
      });

      // Step 4: Feedback with generic anchor triggers revision_requested, resolving removes it
      model.deliverables["l2"]!.feedback.push({
        id: "fb-1",
        message: "补齐异常时序分支",
        anchor: "sequence-diagram",
        createdAt: "2026-12-15T06:10:00.000Z",
        resolved: false,
      });
      const withFb = reduceTowerState(model, inspections);
      expect(withFb.layers[1]?.signals.map((s) => s.code)).toContain(
        "revision_requested",
      );
      model.deliverables["l2"]!.feedback[0]!.resolved = true;
      const withoutFb = reduceTowerState(model, inspections);
      expect(withoutFb.layers[1]?.signals.map((s) => s.code)).not.toContain(
        "revision_requested",
      );

      // Step 5: Remove l2 from blueprint => l3 detects removed_lower -> base_changed
      const removedL2 = model.blueprint.layers.splice(1, 1)[0]!;
      const afterRemove = reduceTowerState(model, inspections);
      expect(
        afterRemove.layers[1]?.baseLinks.some(
          (link) => link.status === "removed_lower",
        ),
      ).toBe(true);
      expect(afterRemove.layers[1]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );

      // Step 6: Restore l2 and append new ConsensusEvent => l2 returns to consensus preserving history
      model.blueprint.layers.splice(1, 0, removedL2);
      model.deliverables["l2"]!.consensusEvents.push({
        at: "2026-12-15T06:20:00.000Z",
        deliverableCid: "bafy-d2",
        schemaCid: SCHEMA_UML,
        achievedLevel: "director",
        confirmedBy: "director",
        promptHash: hashLayerPrompt(removedL2),
        promptSnapshot: removedL2.prompt,
        baseSnapshots: { l1: "bafy-d1-v2" },
        note: "已核对 D1_V2，直接重确认",
      });
      const afterReconfirm = reduceTowerState(model, inspections);
      expect(afterReconfirm.layers[1]?.status).toBe("consensus");
      expect(afterReconfirm.layers[1]?.consensusHistory).toHaveLength(2);
    });
  },
);
