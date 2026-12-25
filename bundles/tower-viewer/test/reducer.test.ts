import { encodeSchema } from "@ipab/bundle";
import type { ViewerBundleReader } from "@ipab/viewer-sdk";
import { CID } from "multiformats/cid";
import { describe, expect, it, vi } from "vitest";
import { createTowerCodec } from "../src/server/format.js";
import {
  createBundleInspector,
  type VfsNode,
  type VfsSource,
} from "../src/server/inspector.js";
import {
  DEFAULT_BLUEPRINT_BUNDLE_TYPE,
  materializeBlueprintBundle,
} from "../src/shared/blueprint-bundle.js";
import {
  blueprintSlotMetaSchema,
  buildBlueprintPreviewDescription,
  createEmptyLayerMeta,
  extractSlotFromActivePath,
  hashLayerPrompt,
  layerDeliverableMetaSchema,
  nextVersionSlot,
  resolveBlueprintAppCid,
  resolveLayerAppCid,
  shortCid,
  shortHash,
  towerBlueprintSchema,
  towerProjectEntrySchema,
  VERSION_SLOT_RE,
  type DeliverableInspection,
  type TowerBlueprint,
  type TowerModel,
} from "../src/shared/model.js";
import { reduceTowerState } from "../src/shared/reducer.js";
import {
  buildCarBundle,
  buildWikiContentCar,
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
    resolvedAppCid: null,
    appSource: "unresolved",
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
        return Promise.reject(
          Object.assign(new Error(`Bundle not found: ${target}`), {
            code: "ENOENT",
          }),
        );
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
        return Promise.reject(
          Object.assign(new Error(`Path not found: ${target}/${clean}`), {
            code: "ENOENT",
          }),
        );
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
): ViewerBundleReader {
  return {
    cid,
    typeCid: "bafyreitowerv3",
    type: { contentType: "application/yaml" },
    manifest: {
      title: "Test Tower v3",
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

/**
 * Decodes dag-pb PBNode links (field 2 -> sub-field 1 Hash, sub-field 2 Name)
 * from real CAR blocks to resolve exact UnixFS directory entry CIDs.
 */
function decodeDagPbLinks(blockBytes: Uint8Array): Map<string, string> {
  const links = new Map<string, string>();
  const readVarint = (buf: Uint8Array, pos: number): [number, number] => {
    let val = 0;
    let shift = 0;
    let idx = pos;
    while (idx < buf.length) {
      const b = buf[idx++]!;
      val += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return [val, idx];
      shift += 7;
    }
    throw new Error("Unexpected EOF in protobuf varint");
  };

  let offset = 0;
  while (offset < blockBytes.length) {
    const [tag, afterTag] = readVarint(blockBytes, offset);
    const field = tag >> 3;
    const wire = tag & 0x7;
    offset = afterTag;
    if (wire === 2) {
      const [len, start] = readVarint(blockBytes, offset);
      const slice = blockBytes.subarray(start, start + len);
      offset = start + len;
      if (field === 2) {
        let hashBytes: Uint8Array | undefined;
        let name = "";
        let sub = 0;
        while (sub < slice.length) {
          const [subTag, subAfter] = readVarint(slice, sub);
          const subField = subTag >> 3;
          const subWire = subTag & 0x7;
          sub = subAfter;
          if (subWire === 2) {
            const [subLen, subStart] = readVarint(slice, sub);
            const subVal = slice.subarray(subStart, subStart + subLen);
            sub = subStart + subLen;
            if (subField === 1) hashBytes = subVal;
            if (subField === 2) name = new TextDecoder().decode(subVal);
          } else if (subWire === 0) {
            const [, nextSub] = readVarint(slice, sub);
            sub = nextSub;
          } else {
            break;
          }
        }
        if (hashBytes && name) {
          links.set(name, CID.decode(hashBytes).toV1().toString());
        }
      }
    } else if (wire === 0) {
      const [, next] = readVarint(blockBytes, offset);
      offset = next;
    } else {
      break;
    }
  }
  return links;
}

function resolveCarPathCid(
  rootCid: string,
  blocks: ReadonlyMap<string, Uint8Array>,
  relativePath: string,
): string | undefined {
  let current = rootCid;
  for (const segment of relativePath.split("/").filter(Boolean)) {
    const block = blocks.get(current);
    if (!block) return undefined;
    const links = decodeDagPbLinks(block);
    const next = links.get(segment);
    if (!next) return undefined;
    current = next;
  }
  return current;
}

describe(
  "TC-04: tower-project v3 symmetric slots, materializeBlueprintBundle, and offline self-contained loading",
  { tags: ["unit"] },
  () => {
    it("round-trips YAML scalars and rejects legacy v2 or forbidden focus/blueprintPath fields", () => {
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
        extractSlotFromActivePath("blueprint/bundles/v0001-20261215-063000z"),
      ).toBe("v0001-20261215-063000z");
      expect(
        extractSlotFromActivePath("blueprint/bundles/invalid"),
      ).toBeUndefined();

      // Reject v2 project, blueprintPath, and focus
      expect(() =>
        towerProjectEntrySchema.parse({
          kind: "tower-project",
          version: 2,
          title: "Legacy v2",
          blueprintPath: "blueprint/blueprint.yaml",
        }),
      ).toThrow();
      expect(() =>
        towerProjectEntrySchema.parse({
          kind: "tower-project",
          version: 3,
          title: "Has Focus",
          focus: { target: "layer", layerId: "l1" },
        }),
      ).toThrow();
      expect(() =>
        towerProjectEntrySchema.parse({
          kind: "tower-project",
          version: 3,
          title: "Has BlueprintPath",
          blueprintPath: "blueprint/blueprint.yaml",
        }),
      ).toThrow();
      expect(() =>
        towerBlueprintSchema.parse({
          kind: "tower-blueprint",
          version: 2,
          title: "Legacy Blueprint v2",
          layers: [
            {
              id: "l1",
              name: "L1",
              expectedSchemaCid: null,
              typeLabel: "Open",
              prompt: "P1",
              consensusLevel: "director",
            },
          ],
        }),
      ).toThrow();
      expect(() =>
        blueprintSlotMetaSchema.parse({
          kind: "tower-blueprint-meta",
          version: 2,
          bundleCid: "bafy-bp",
          inlined: true,
        }),
      ).toThrow();
      expect(() =>
        layerDeliverableMetaSchema.parse({
          kind: "tower-layer-meta",
          version: 2,
          layerId: "l1",
          inlined: false,
          baseRefs: {},
          consensusEvents: [],
          feedback: [],
        }),
      ).toThrow();
    });

    it("rejects retired targets and fields in v3 metadata", () => {
      for (const [schema, value] of [
        [
          blueprintSlotMetaSchema,
          {
            kind: "tower-blueprint-meta",
            version: 3,
            bundleCid: "bafy-bp",
            inlined: false,
          },
        ],
        [
          layerDeliverableMetaSchema,
          {
            kind: "tower-layer-meta",
            version: 3,
            layerId: "l1",
            inlined: false,
            baseRefs: {},
            consensusEvents: [],
            feedback: [],
          },
        ],
      ] as const) {
        expect(
          schema.parse({ ...value, targetUri: "/tree/target" }).targetUri,
        ).toBe("/tree/target");
        expect(() =>
          schema.parse({ ...value, targetUri: "ipab://local/tree/target" }),
        ).toThrow(/Unsupported target URI scheme/);
        expect(() => schema.parse({ ...value, swarm: "local" })).toThrow(
          /swarm/,
        );
      }
    });

    it("loads offline self-contained v3 towers with zero VFS calls, falls back to VFS when inlined=false, and rejects v2 bundles", async () => {
      const bpV1: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: "Offline Blueprint v1",
        description: "Self-contained",
        layers: [
          {
            id: "l1-brief",
            name: "需求定位",
            expectedSchemaCid: null,
            typeLabel: "Markdown Brief",
            prompt: "第一行提示\n第二行提示",
            consensusLevel: "director",
          },
        ],
      };
      const materializedBp = await materializeBlueprintBundle(
        bpV1,
        DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      );
      const bpSlotPath = `blueprint/bundles/${SLOT_V1}`;

      const v3Files = new Map<string, Uint8Array>([
        [
          "tower.yaml",
          encodeYaml({
            kind: "tower-project",
            version: 3,
            title: "Offline Tower v3",
          }),
        ],
        [
          "blueprint/meta.yaml",
          encodeYaml({
            kind: "tower-blueprint-meta",
            version: 3,
            activeBundlePath: bpSlotPath,
            bundleCid: materializedBp.cid,
            inlined: true,
            targetUri: "/blueprints/brief",
          }),
        ],
        ...Object.entries(materializedBp.files).map(
          ([rel, bytes]) => [`${bpSlotPath}/${rel}`, bytes] as const,
        ),
        [
          "deliverables/l1-brief/meta.yaml",
          encodeYaml({
            ...createEmptyLayerMeta("l1-brief"),
            activeBundlePath: `deliverables/l1-brief/bundles/${SLOT_V1}`,
            bundleCid: "bafy-d1",
            inlined: true,
          }),
        ],
      ]);

      // 1. Offline load (inspector.hasSource === false) -> succeeds with zero VFS calls
      const offlineCodec = createTowerCodec({
        inspector: createBundleInspector(undefined),
      });
      const loadedOffline = await offlineCodec.load(
        makeReader("bafy-tower-v3", v3Files),
        {},
      );
      expect(loadedOffline.project.version).toBe(3);
      expect(loadedOffline.blueprint.version).toBe(1);
      expect(loadedOffline.blueprint.layers[0]?.prompt).toBe(
        "第一行提示\n第二行提示",
      );
      expect(loadedOffline.blueprintMeta.inlined).toBe(true);
      expect(loadedOffline.blueprintMeta.targetUri).toBe("/blueprints/brief");

      // Even with a VFS spy attached, inlined=true MUST NOT touch external VFS
      const vfsGetSpy = vi.fn(() => Promise.reject(new Error("Must not call")));
      const spyCodec = createTowerCodec({
        inspector: createBundleInspector({ get: vfsGetSpy }),
      });
      await spyCodec.load(makeReader("bafy-tower-v3", v3Files), {});
      expect(vfsGetSpy).not.toHaveBeenCalled();

      for (const [path, field] of [
        ["blueprint/meta.yaml", "bundleCid"],
        ["deliverables/l1-brief/meta.yaml", "bundleCid"],
        ["blueprint/meta.yaml", "editorAppCid"],
      ] as const) {
        const meta = parseYaml(v3Files.get(path)!) as Record<string, unknown>;
        const invalidFiles = new Map(v3Files);
        invalidFiles.set(
          path,
          encodeYaml({
            ...meta,
            ...(field === "bundleCid" ? { inlined: false } : {}),
            [field]: "ipab://local/d1",
          }),
        );
        await expect(
          spyCodec.load(makeReader("bafy-tower-v3", invalidFiles), {}),
        ).rejects.toThrow(
          new RegExp(`${field}[\\s\\S]*Unsupported target URI scheme`),
        );
      }
      const invalidBlueprint = new Map(v3Files);
      invalidBlueprint.set(
        `${bpSlotPath}/blueprint.yaml`,
        encodeYaml({
          ...bpV1,
          layers: bpV1.layers.map((layer) => ({
            ...layer,
            embed: { appCid: "ipab://local/apps/editor" },
          })),
        }),
      );
      await expect(
        spyCodec.load(makeReader("bafy-tower-v3", invalidBlueprint), {}),
      ).rejects.toThrow(/appCid[\s\S]*Unsupported target URI scheme/);
      expect(vfsGetSpy).not.toHaveBeenCalled();

      // 2. Reject v2 tower fixture cleanly
      const v2Files = new Map<string, Uint8Array>([
        [
          "tower.yaml",
          encodeYaml({
            kind: "tower-project",
            version: 2,
            title: "Legacy v2 Tower",
            blueprintPath: "blueprint/blueprint.yaml",
            focus: {
              layerId: "l1-brief",
              pane: "deliverable",
              focusMode: false,
            },
          }),
        ],
        [
          "blueprint/blueprint.yaml",
          encodeYaml({
            kind: "tower-blueprint",
            version: 2,
            title: "Legacy BP",
            layers: bpV1.layers,
          }),
        ],
      ]);
      await expect(
        offlineCodec.load(makeReader("bafy-tower-v2", v2Files), {}),
      ).rejects.toThrow();

      // 3. External blueprint (inlined === false): fails offline, succeeds via VFS inspector
      const externalFiles = new Map(v3Files);
      externalFiles.set(
        "blueprint/meta.yaml",
        encodeYaml({
          kind: "tower-blueprint-meta",
          version: 3,
          bundleCid: materializedBp.cid,
          inlined: false,
        }),
      );
      await expect(
        offlineCodec.load(makeReader("bafy-tower-ext", externalFiles), {}),
      ).rejects.toThrow(/VFS source/i);

      const onlineVfs = makeMemoryVfs({
        [materializedBp.cid]: materializedBp.files,
      });
      const onlineCodec = createTowerCodec({
        inspector: createBundleInspector(onlineVfs),
      });
      const loadedExternal = await onlineCodec.load(
        makeReader("bafy-tower-ext", externalFiles),
        {},
      );
      expect(loadedExternal.blueprint.title).toBe("Offline Blueprint v1");
      expect(loadedExternal.blueprintMeta.inlined).toBe(false);

      // 4. Reject inlined=true without activeBundlePath and mismatched deliverable layerId
      const missingActivePathFiles = new Map(v3Files);
      missingActivePathFiles.set(
        "blueprint/meta.yaml",
        encodeYaml({
          kind: "tower-blueprint-meta",
          version: 3,
          bundleCid: materializedBp.cid,
          inlined: true,
        }),
      );
      await expect(
        offlineCodec.load(
          makeReader("bafy-bad-bp", missingActivePathFiles),
          {},
        ),
      ).rejects.toThrow(/activeBundlePath/i);

      const mismatchedDeliverableFiles = new Map(v3Files);
      mismatchedDeliverableFiles.set(
        "deliverables/l1-brief/meta.yaml",
        encodeYaml({
          ...createEmptyLayerMeta("wrong-layer"),
          inlined: false,
        }),
      );
      await expect(
        offlineCodec.load(
          makeReader("bafy-bad-del", mismatchedDeliverableFiles),
          {},
        ),
      ).rejects.toThrow(/does not match layerId/i);
    });

    it("writes monotonic same-second symmetric slots for deliverables and blueprint, guarantees byte-exact materialized CID in CAR, and degrades over-budget deliverables", async () => {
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

      const bp1: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: "Blueprint v1",
        layers: [
          {
            id: "l1-brief",
            name: "需求定位",
            expectedSchemaCid: noteSchemaCid,
            typeLabel: "Markdown Brief",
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
      };
      const bp2: TowerBlueprint = {
        ...bp1,
        title: "Blueprint v2 (external put_blueprint)",
      };
      const bp3: TowerBlueprint = {
        ...bp1,
        title: "Blueprint v3 (materialized)",
        description: "验证字节级 CID 一致性",
      };

      const [mat1, mat2, mat3] = await Promise.all([
        materializeBlueprintBundle(bp1, DEFAULT_BLUEPRINT_BUNDLE_TYPE),
        materializeBlueprintBundle(bp2, DEFAULT_BLUEPRINT_BUNDLE_TYPE),
        materializeBlueprintBundle(bp3, DEFAULT_BLUEPRINT_BUNDLE_TYPE),
      ]);

      expect(Object.keys(mat3.files).sort()).toEqual([
        ".bundle-preview.yaml",
        ".bundle-type.yaml",
        ".bundle.yaml",
        "blueprint.yaml",
      ]);

      const initialModel: TowerModel = {
        project: {
          kind: "tower-project",
          version: 3,
          title: "Symmetric v3 Tower",
          description: "Verify slots, materialization, and preview",
        },
        blueprintMeta: {
          kind: "tower-blueprint-meta",
          version: 3,
          activeBundlePath: "blueprint/bundles/v0001-20261215-063000z",
          bundleCid: mat1.cid,
          inlined: true,
        },
        blueprint: bp1,
        deliverables: {
          "l1-brief": {
            kind: "tower-layer-meta",
            version: 3,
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
            version: 3,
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
        [
          ".bundle.yaml",
          encodeYaml({
            title: initialModel.project.title,
            description: initialModel.project.description,
            entry: "tower.yaml",
            type: ".bundle-type.yaml",
          }),
        ],
        [
          ".bundle-type.yaml",
          encoder.encode(
            JSON.stringify({ contentType: "application/yaml" }) + "\n",
          ),
        ],
        ["tower.yaml", encodeYaml(initialModel.project)],
        ["blueprint/meta.yaml", encodeYaml(initialModel.blueprintMeta)],
        ...Object.entries(mat1.files).map(
          ([rel, bytes]) =>
            [`blueprint/bundles/v0001-20261215-063000z/${rel}`, bytes] as const,
        ),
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
      ]);

      const vfs = makeMemoryVfs(
        {
          "bafy-tower-1": Object.fromEntries(initialBundleMap),
          [mat1.cid]: mat1.files,
          [mat2.cid]: mat2.files,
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
        maxInlineBytes: 1500, // Enough for blueprint & normal notes, rejects hugeFiles
      });

      // Step 1: Write D2 + BP2 in UTC second -> v0002-20261215-063000z for BOTH
      const reader1 = makeReader("bafy-tower-1", initialBundleMap);
      const loaded1 = await codec.load(reader1, {});
      const model2: TowerModel = {
        ...structuredClone(loaded1),
        blueprintMeta: {
          ...loaded1.blueprintMeta,
          bundleCid: mat2.cid,
        },
        blueprint: bp2,
      };
      model2.deliverables["l1-brief"]!.bundleCid = "bafy-d2";

      const patch2 = await codec.save!(model2, { bundle: reader1 });
      expect(patch2.previewPath).toBe(".bundle-preview.yaml");
      expect(
        patch2.files[
          "deliverables/l1-brief/bundles/v0002-20261215-063000z/.bundle.yaml"
        ],
      ).toBeDefined();
      expect(
        patch2.files["blueprint/bundles/v0002-20261215-063000z/blueprint.yaml"],
      ).toBeDefined();
      // Historical v0001 & untouched l2-other must NOT be modified
      expect(
        patch2.files[
          "deliverables/l1-brief/bundles/v0001-20261215-063000z/.bundle.yaml"
        ],
      ).toBeUndefined();
      expect(
        patch2.files["blueprint/bundles/v0001-20261215-063000z/blueprint.yaml"],
      ).toBeUndefined();
      expect(patch2.files["deliverables/l2-other/meta.yaml"]).toBeUndefined();

      const bundleMap2 = new Map(initialBundleMap);
      for (const [k, v] of Object.entries(patch2.files)) {
        if (v === null) bundleMap2.delete(k);
        else bundleMap2.set(k, v);
      }
      const reader2 = makeReader(
        "bafy-tower-2",
        bundleMap2,
        ".bundle-preview.yaml",
      );

      // Step 2: Same UTC second -> D3 (v0003), BP3 via materializeBlueprintBundle (v0003), and HUGE on l2 (over budget -> inlined: false)
      const loaded2 = await codec.load(reader2, {});
      const model3: TowerModel = {
        ...structuredClone(loaded2),
        blueprintMeta: {
          ...loaded2.blueprintMeta,
          bundleCid: mat3.cid, // Not in VFS -> triggers materializeBlueprintBundle path!
        },
        blueprint: bp3,
      };
      model3.deliverables["l1-brief"]!.bundleCid = "bafy-d3";
      model3.deliverables["l2-other"]!.bundleCid = "bafy-huge";

      const patch3 = await codec.save!(model3, { bundle: reader2 });
      expect(patch3.previewPath).toBeUndefined();
      expect(
        patch3.files[
          "deliverables/l1-brief/bundles/v0003-20261215-063000z/note.json"
        ],
      ).toBeDefined();
      expect(
        patch3.files["blueprint/bundles/v0003-20261215-063000z/blueprint.yaml"],
      ).toBeDefined();

      const metaBp3 = parseYaml(patch3.files["blueprint/meta.yaml"]!) as Record<
        string,
        unknown
      >;
      expect(metaBp3["activeBundlePath"]).toBe(
        "blueprint/bundles/v0003-20261215-063000z",
      );
      expect(metaBp3["bundleCid"]).toBe(mat3.cid);
      expect(metaBp3["inlined"]).toBe(true);

      const metaL2 = parseYaml(
        patch3.files["deliverables/l2-other/meta.yaml"]!,
      ) as Record<string, unknown>;
      expect(metaL2["inlined"]).toBe(false);
      expect(metaL2["activeBundlePath"]).toBeUndefined();
      expect(metaL2["bundleCid"]).toBe("bafy-huge");

      // Step 3: Pack full resulting Tower into a real IPFS CAR and verify exact byte-level DirEntry CID parity!
      const bundleMap3 = new Map(bundleMap2);
      for (const [k, v] of Object.entries(patch3.files)) {
        if (v === null) bundleMap3.delete(k);
        else bundleMap3.set(k, v);
      }
      const packedTowerCar = await buildCarBundle(
        Object.fromEntries(bundleMap3),
      );
      const resolvedSlotCid = resolveCarPathCid(
        packedTowerCar.cid,
        packedTowerCar.blocks,
        "blueprint/bundles/v0003-20261215-063000z",
      );
      expect(resolvedSlotCid).toBe(mat3.cid);

      // Step 4: Verify .bundle-preview.yaml
      const previewYaml = parseYaml(
        patch3.files[".bundle-preview.yaml"]!,
      ) as Record<string, unknown>;
      expect(previewYaml["layout"]).toBe("compact");
      expect(previewYaml["title"]).toBe("Symmetric v3 Tower");
      expect(String(previewYaml["description"])).toContain("已共识");

      // Verify nextVersionSlot sequence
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
  "TC-05: Top-level apps/ inline App ownership and 3-tier resolution priority",
  { tags: ["unit"] },
  () => {
    it("scans apps/blueprint and apps/layers/<layerId>, resolves 3-tier priority cleanly, and ignores legacy blueprint/apps/", async () => {
      const appNote = await buildWikiContentCar({
        schema: { contentType: "application/yaml" },
        bundleTitle: "Mock App Bundle",
        bundleDescription: "Shared App Bundle for CAS dedup",
        documentTitle: "App",
        markdownBody: "App body",
      });
      const bp = {
        kind: "tower-blueprint" as const,
        version: 1 as const,
        title: "TC-05 BP",
        layers: [
          {
            id: "l1-brief",
            name: "L1",
            expectedSchemaCid: null,
            typeLabel: "Markdown Brief",
            prompt: "P1",
            consensusLevel: "director" as const,
            embed: { appCid: "APP_L1_BLUEPRINT" },
          },
          {
            id: "l2-arch",
            name: "L2",
            expectedSchemaCid: null,
            typeLabel: "UML",
            prompt: "P2",
            consensusLevel: "director" as const,
          },
        ],
      };
      const matBp = await materializeBlueprintBundle(
        bp,
        DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      );

      // 1. Complete inline fixture
      const fullInlineVfs = makeMemoryVfs(
        {
          "bafy-tower-inline": {
            "apps/blueprint/.bundle.yaml": encodeYaml({ title: "bp-app" }),
            "apps/layers/l1-brief/.bundle.yaml": encodeYaml({ title: "l1" }),
            "apps/layers/l2-arch/.bundle.yaml": encodeYaml({ title: "l2" }),
          },
          [matBp.cid]: matBp.files,
          "bafy-d1": {
            ".bundle.yaml": encodeYaml({
              title: "D1",
              description: "D1",
              entry: "note.json",
              type: ".bundle-type.yaml",
            }),
            ".bundle-type.yaml": new TextEncoder().encode(
              JSON.stringify(NOTE_SCHEMA),
            ),
            "note.json": new TextEncoder().encode(
              JSON.stringify({ title: "D1", text: "body" }),
            ),
          },
        },
        {
          "bafy-tower-inline:apps/blueprint": "APP_BP_INLINE",
          "bafy-tower-inline:apps/layers/l1-brief": "APP_L1_INLINE",
          "bafy-tower-inline:apps/layers/l2-arch": "APP_L2_INLINE",
        },
      );

      const inlineInspector = createBundleInspector(fullInlineVfs);
      const inlineApps =
        await inlineInspector.resolveInlineApps("bafy-tower-inline");
      expect(inlineApps).toEqual({
        blueprintAppCid: "APP_BP_INLINE",
        layerAppCids: {
          "l1-brief": "APP_L1_INLINE",
          "l2-arch": "APP_L2_INLINE",
        },
      });

      // Priority 1: inline overrides blueprintMeta.editorAppCid & layer.embed.appCid
      const bpInlineInsp = await inlineInspector.inspectBlueprintBundle(
        matBp.cid,
        {
          blueprintMeta: { editorAppCid: "APP_BP_META" },
          ...(inlineApps.blueprintAppCid
            ? { inlineBlueprintAppCid: inlineApps.blueprintAppCid }
            : {}),
        },
      );
      expect(bpInlineInsp.reachable).toBe(true);
      expect(bpInlineInsp.resolvedAppCid).toBe("APP_BP_INLINE");
      expect(bpInlineInsp.appSource).toBe("inline");

      const l1InlineAppCid = inlineApps.layerAppCids["l1-brief"];
      const l1InlineInsp = await inlineInspector.inspectLayer(
        bp.layers[0],
        { ...createEmptyLayerMeta("l1-brief"), bundleCid: "bafy-d1" },
        l1InlineAppCid ? { inlineAppCid: l1InlineAppCid } : undefined,
      );
      expect(l1InlineInsp?.resolvedAppCid).toBe("APP_L1_INLINE");
      expect(l1InlineInsp?.appSource).toBe("inline");

      // Priority 2: fallback to blueprintMeta.editorAppCid & layer.embed.appCid
      const bpMetaInsp = await inlineInspector.inspectBlueprintBundle(
        matBp.cid,
        { blueprintMeta: { editorAppCid: "APP_BP_META" } },
      );
      expect(bpMetaInsp.resolvedAppCid).toBe("APP_BP_META");
      expect(bpMetaInsp.appSource).toBe("blueprint_meta");

      const l1BpInsp = await inlineInspector.inspectLayer(bp.layers[0], {
        ...createEmptyLayerMeta("l1-brief"),
        bundleCid: "bafy-d1",
      });
      expect(l1BpInsp?.resolvedAppCid).toBe("APP_L1_BLUEPRINT");
      expect(l1BpInsp?.appSource).toBe("blueprint");

      // No explicit candidate: leave the default lookup to the host.
      const bpDefaultInsp = await inlineInspector.inspectBlueprintBundle(
        matBp.cid,
        { blueprintMeta: {} },
      );
      expect(bpDefaultInsp.resolvedAppCid).toBeNull();
      expect(bpDefaultInsp.appSource).toBe("unresolved");

      const l2DefaultInsp = await inlineInspector.inspectLayer(bp.layers[1], {
        ...createEmptyLayerMeta("l2-arch"),
        bundleCid: "bafy-d1",
      });
      expect(l2DefaultInsp?.resolvedAppCid).toBeNull();
      expect(l2DefaultInsp?.appSource).toBe("unresolved");

      // Direct pure resolver checks
      expect(
        resolveBlueprintAppCid({ editorAppCid: "APP_BP_META" }, "APP_BP_IN"),
      ).toEqual({ appCid: "APP_BP_IN", source: "inline" });
      expect(resolveBlueprintAppCid({ editorAppCid: "APP_BP_META" })).toEqual({
        appCid: "APP_BP_META",
        source: "blueprint_meta",
      });
      expect(resolveBlueprintAppCid({})).toEqual({
        appCid: null,
        source: "unresolved",
      });
      expect(
        resolveLayerAppCid({ embed: { appCid: "APP_CUSTOM" } }, undefined),
      ).toEqual({ appCid: "APP_CUSTOM", source: "blueprint" });
      expect(resolveLayerAppCid({}, undefined)).toEqual({
        appCid: null,
        source: "unresolved",
      });

      // Legacy v2 path isolation: blueprint/apps/l1-brief MUST be completely ignored
      const legacyVfs = makeMemoryVfs(
        {
          "bafy-tower-legacy-path": {
            "blueprint/apps/l1-brief/.bundle.yaml": encodeYaml({
              title: "legacy",
            }),
          },
          "bafy-d1": {
            ".bundle.yaml": encodeYaml({
              title: "D1",
              description: "D1",
              entry: "note.json",
              type: ".bundle-type.yaml",
            }),
            ".bundle-type.yaml": new TextEncoder().encode(
              JSON.stringify(NOTE_SCHEMA),
            ),
            "note.json": new TextEncoder().encode(
              JSON.stringify({ title: "D1", text: "body" }),
            ),
          },
        },
        {
          "bafy-tower-legacy-path:blueprint/apps/l1-brief": "APP_LEGACY_V2",
        },
      );
      const legacyInspector = createBundleInspector(legacyVfs);
      const legacyApps = await legacyInspector.resolveInlineApps(
        "bafy-tower-legacy-path",
      );
      expect(legacyApps).toEqual({
        blueprintAppCid: undefined,
        layerAppCids: {},
      });
      expect(legacyApps.layerAppCids["l1-brief"]).toBeUndefined();

      // Verify CAS dedup inside a real CAR with top-level apps/layers/*
      const dedupTowerCar = await buildCarBundle(
        {
          ".bundle.yaml": stringifyYaml({
            title: "Dedup Tower v3",
            description: "CAS dedup test",
            entry: "tower.yaml",
            type: ".bundle-type.yaml",
          }),
          ".bundle-type.yaml": stringifyYaml({
            contentType: "application/yaml",
          }),
          "tower.yaml": stringifyYaml({
            kind: "tower-project",
            version: 3,
            title: "Dedup Tower v3",
          }),
        },
        [
          {
            path: "apps/layers/l1",
            cid: appNote.cid,
            blocks: appNote.blocks,
          },
          {
            path: "apps/layers/l2",
            cid: appNote.cid,
            blocks: appNote.blocks,
          },
        ],
      );
      expect(
        resolveCarPathCid(
          dedupTowerCar.cid,
          dedupTowerCar.blocks,
          "apps/layers/l1",
        ),
      ).toBe(appNote.cid);
      expect(
        resolveCarPathCid(
          dedupTowerCar.cid,
          dedupTowerCar.blocks,
          "apps/layers/l2",
        ),
      ).toBe(appNote.cid);
    });
  },
);

describe(
  "TC-06: Blueprint live State Reducing and orphan archival / reattach",
  { tags: ["unit"] },
  () => {
    function makeBaseConsensusModel() {
      const l1 = {
        id: "l1-brief",
        name: "需求定位",
        expectedSchemaCid: SCHEMA_NOTE,
        typeLabel: "Markdown Brief",
        prompt: "Prompt 1",
        consensusLevel: "director" as const,
      };
      const l2 = {
        id: "l2-arch",
        name: "系统架构",
        expectedSchemaCid: SCHEMA_UML,
        typeLabel: "UML Studio",
        prompt: "Prompt 2",
        consensusLevel: "director" as const,
      };
      const l3 = {
        id: "l3-delivery",
        name: "交付周报",
        expectedSchemaCid: SCHEMA_DRAFT,
        typeLabel: "Weekly Draft",
        prompt: "Prompt 3",
        consensusLevel: "director" as const,
      };

      const model: TowerModel = {
        project: {
          kind: "tower-project",
          version: 3,
          title: "TC-06 Tower",
        },
        blueprintMeta: {
          kind: "tower-blueprint-meta",
          version: 3,
          activeBundlePath: `blueprint/bundles/${SLOT_V1}`,
          bundleCid: "bafy-bp-v1",
          inlined: true,
        },
        blueprint: {
          kind: "tower-blueprint",
          version: 1,
          title: "TC-06 BP",
          layers: [l1, l2, l3],
        },
        deliverables: {
          "l1-brief": {
            ...createEmptyLayerMeta("l1-brief"),
            activeBundlePath: `deliverables/l1-brief/bundles/${SLOT_V1}`,
            bundleCid: "bafy-d1",
            inlined: true,
            consensusEvents: [
              {
                at: "2026-12-15T06:00:00.000Z",
                deliverableCid: "bafy-d1",
                bundleSlot: SLOT_V1,
                schemaCid: SCHEMA_NOTE,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l1),
                promptSnapshot: l1.prompt,
                baseSnapshots: {},
              },
            ],
          },
          "l2-arch": {
            ...createEmptyLayerMeta("l2-arch"),
            activeBundlePath: `deliverables/l2-arch/bundles/${SLOT_V1}`,
            bundleCid: "bafy-d2",
            inlined: true,
            baseRefs: { "l1-brief": "bafy-d1" },
            consensusEvents: [
              {
                at: "2026-12-15T06:01:00.000Z",
                deliverableCid: "bafy-d2",
                bundleSlot: SLOT_V1,
                schemaCid: SCHEMA_UML,
                achievedLevel: "supervisor",
                confirmedBy: "supervisor",
                promptHash: hashLayerPrompt(l2),
                promptSnapshot: l2.prompt,
                baseSnapshots: { "l1-brief": "bafy-d1" },
              },
              {
                at: "2026-12-15T06:02:00.000Z",
                deliverableCid: "bafy-d2",
                bundleSlot: SLOT_V1,
                schemaCid: SCHEMA_UML,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l2),
                promptSnapshot: l2.prompt,
                baseSnapshots: { "l1-brief": "bafy-d1" },
              },
            ],
            feedback: [
              {
                id: "fb-resolved-1",
                message: "历史意见已处理",
                createdAt: "2026-12-15T06:01:30.000Z",
                resolved: true,
                resolvedAt: "2026-12-15T06:01:45.000Z",
              },
            ],
          },
          "l3-delivery": {
            ...createEmptyLayerMeta("l3-delivery"),
            activeBundlePath: `deliverables/l3-delivery/bundles/${SLOT_V1}`,
            bundleCid: "bafy-d3",
            inlined: true,
            baseRefs: { "l1-brief": "bafy-d1", "l2-arch": "bafy-d2" },
            consensusEvents: [
              {
                at: "2026-12-15T06:03:00.000Z",
                deliverableCid: "bafy-d3",
                bundleSlot: SLOT_V1,
                schemaCid: SCHEMA_DRAFT,
                achievedLevel: "director",
                confirmedBy: "director",
                promptHash: hashLayerPrompt(l3),
                promptSnapshot: l3.prompt,
                baseSnapshots: { "l1-brief": "bafy-d1", "l2-arch": "bafy-d2" },
              },
            ],
          },
        },
      };

      const inspections: Record<string, DeliverableInspection> = {
        "l1-brief": makeInspection("bafy-d1", SCHEMA_NOTE),
        "l2-arch": makeInspection("bafy-d2", SCHEMA_UML),
        "l3-delivery": makeInspection("bafy-d3", SCHEMA_DRAFT),
      };

      return { model, inspections };
    }

    it("isolates non-destructive fields, reacts to prompt/schema/order/base/level changes, and archives & reattaches orphaned layers losslessly", () => {
      // 1. Non-destructive edits (name, typeLabel, embed.defaultReadOnly) keep all 3 layers in consensus
      const { model: m1, inspections: ins1 } = makeBaseConsensusModel();
      const origL2Hash = hashLayerPrompt(m1.blueprint.layers[1]!);
      m1.blueprint.layers[1] = {
        ...m1.blueprint.layers[1]!,
        name: "系统架构（改名）",
        typeLabel: "UML Studio v2",
        prompt: "  Prompt 2  \n",
        embed: { defaultReadOnly: true },
      };
      expect(hashLayerPrompt(m1.blueprint.layers[1])).toBe(origL2Hash);
      const r1 = reduceTowerState(m1, ins1);
      expect(r1.consensusCount).toBe(3);
      expect(r1.layers.every((l) => l.status === "consensus")).toBe(true);
      expect(r1.layers.every((l) => l.signals.length === 0)).toBe(true);

      // 2. Prompt edit triggers prompt_changed + promptDiff on L2; L1 unaffected
      const { model: m2, inspections: ins2 } = makeBaseConsensusModel();
      m2.blueprint.layers[1] = {
        ...m2.blueprint.layers[1]!,
        prompt: "Prompt 2 updated with security boundary",
      };
      const r2 = reduceTowerState(m2, ins2);
      expect(r2.layers[0]?.status).toBe("consensus");
      expect(r2.layers[1]?.status).toBe("needs_reevaluation");
      expect(r2.layers[1]?.signals.map((s) => s.code)).toContain(
        "prompt_changed",
      );
      expect(r2.layers[1]?.promptDiff).toEqual({
        previous: "Prompt 2",
        current: "Prompt 2 updated with security boundary",
      });

      // 3. expectedSchemaCid mismatch -> invalid(type_mismatch); null (open layer) -> no type_mismatch
      const { model: m3, inspections: ins3 } = makeBaseConsensusModel();
      m3.blueprint.layers[1] = {
        ...m3.blueprint.layers[1]!,
        expectedSchemaCid: SCHEMA_CUSTOM,
      };
      const r3Mismatch = reduceTowerState(m3, ins3);
      expect(r3Mismatch.layers[1]?.status).toBe("invalid");
      expect(r3Mismatch.layers[1]?.signals[0]?.code).toBe("type_mismatch");
      expect(r3Mismatch.layers[1]?.canConfirmConsensus).toBe(false);

      m3.blueprint.layers[1] = {
        ...m3.blueprint.layers[1],
        expectedSchemaCid: null,
      };
      const r3Open = reduceTowerState(m3, ins3);
      expect(r3Open.layers[1]?.status).not.toBe("invalid");
      expect(
        r3Open.layers[1]?.signals.some((s) => s.code === "type_mismatch"),
      ).toBe(false);

      // 4a. Swapping L2 and L3 order -> base_changed on affected layers
      const { model: m4, inspections: ins4 } = makeBaseConsensusModel();
      const [l1, l2, l3] = m4.blueprint.layers;
      m4.blueprint.layers = [l1!, l3!, l2!];
      const r4Order = reduceTowerState(m4, ins4);
      expect(r4Order.layers[0]?.status).toBe("consensus");
      expect(r4Order.layers[1]?.status).toBe("needs_reevaluation");
      expect(r4Order.layers[1]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );
      expect(r4Order.layers[2]?.status).toBe("needs_reevaluation");
      expect(r4Order.layers[2]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );

      // 4b. Updating L1 deliverable to D1_V2 -> L2 & L3 immediately get base_changed
      const { model: m4b, inspections: ins4b } = makeBaseConsensusModel();
      m4b.deliverables["l1-brief"]!.bundleCid = "bafy-d1-v2";
      ins4b["l1-brief"] = makeInspection("bafy-d1-v2", SCHEMA_NOTE);
      const r4b = reduceTowerState(m4b, ins4b);
      expect(r4b.layers[0]?.status).toBe("awaiting_consensus");
      expect(r4b.layers[0]?.signals.map((s) => s.code)).toContain(
        "content_changed",
      );
      expect(r4b.layers[1]?.status).toBe("needs_reevaluation");
      expect(r4b.layers[1]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );
      expect(r4b.layers[2]?.status).toBe("needs_reevaluation");
      expect(r4b.layers[2]?.signals.map((s) => s.code)).toContain(
        "base_changed",
      );

      // 5. Raising consensusLevel on L3 from director -> stakeholder -> awaiting_consensus(level_insufficient)
      const { model: m5, inspections: ins5 } = makeBaseConsensusModel();
      m5.blueprint.layers[2] = {
        ...m5.blueprint.layers[2]!,
        consensusLevel: "stakeholder",
      };
      const r5 = reduceTowerState(m5, ins5);
      expect(r5.layers[2]?.status).toBe("awaiting_consensus");
      expect(r5.layers[2]?.achievedLevel).toBe("director");
      expect(r5.layers[2]?.signals.map((s) => s.code)).toContain(
        "level_insufficient",
      );

      // 6. Delete l2-arch -> preserved as orphan with 2 consensusEvents & 1 feedback; reattach -> restored 100%
      const { model: m6, inspections: ins6 } = makeBaseConsensusModel();
      const removedLayer = m6.blueprint.layers[1]!;
      m6.blueprint.layers = [m6.blueprint.layers[0]!, m6.blueprint.layers[2]!];
      const r6Deleted = reduceTowerState(m6, ins6);
      expect(r6Deleted.orphanedDeliverables).toHaveLength(1);
      expect(r6Deleted.orphanedDeliverables[0]?.layerId).toBe("l2-arch");
      expect(r6Deleted.orphanedDeliverables[0]?.bundleCid).toBe("bafy-d2");
      expect(r6Deleted.orphanedDeliverables[0]?.consensusCount).toBe(2);
      expect(r6Deleted.orphanedDeliverables[0]?.meta.feedback).toHaveLength(1);

      // Reattach l2-arch with original layerId & schema -> leaves orphans, restores full history
      m6.blueprint.layers = [
        m6.blueprint.layers[0]!,
        removedLayer,
        m6.blueprint.layers[1]!,
      ];
      const r6Reattached = reduceTowerState(m6, ins6);
      expect(r6Reattached.orphanedDeliverables).toHaveLength(0);
      expect(r6Reattached.layers[1]?.layerId).toBe("l2-arch");
      expect(r6Reattached.layers[1]?.currentDeliverableCid).toBe("bafy-d2");
      expect(r6Reattached.layers[1]?.consensusHistory).toHaveLength(2);
      expect(r6Reattached.layers[1]?.status).toBe("consensus");
      expect(m6.deliverables["l2-arch"]?.feedback).toHaveLength(1);
    });

    it("handles missing deliverables and unreachable external bundles cleanly", () => {
      const model: TowerModel = {
        project: { kind: "tower-project", version: 3, title: "Edge Tower" },
        blueprintMeta: {
          kind: "tower-blueprint-meta",
          version: 3,
          bundleCid: "bafy-bp",
          inlined: true,
          activeBundlePath: `blueprint/bundles/${SLOT_V1}`,
        },
        blueprint: {
          kind: "tower-blueprint",
          version: 1,
          title: "Edge BP",
          layers: [
            {
              id: "l1",
              name: "Missing Layer",
              expectedSchemaCid: SCHEMA_NOTE,
              typeLabel: "Markdown Brief",
              prompt: "P1",
              consensusLevel: "director",
            },
            {
              id: "l2",
              name: "Offline Layer",
              expectedSchemaCid: SCHEMA_UML,
              typeLabel: "UML",
              prompt: "P2",
              consensusLevel: "director",
            },
          ],
        },
        deliverables: {
          l2: {
            ...createEmptyLayerMeta("l2"),
            bundleCid: "bafy-offline",
            inlined: false,
          },
        },
      };
      const reduced = reduceTowerState(model, {
        l2: {
          bundleCid: "bafy-offline",
          reachable: false,
          files: [],
          resolvedAppCid: null,
          appSource: "unresolved",
          error: "Offline block missing",
        },
      });
      expect(reduced.layers[0]?.status).toBe("missing");
      expect(reduced.layers[1]?.status).toBe("invalid");
      expect(reduced.layers[1]?.signals[0]?.code).toBe("bundle_unreachable");
      expect(reduced.layers[1]?.canConfirmConsensus).toBe(false);

      // Additional yaml.ts, model.ts, and reducer.ts edge branches
      expect(
        stringifyYaml({
          ctrl: "a\x01b",
          leading: " indented\nline2",
          emptyArr: [],
          emptyObj: {},
          nestedEmpty: [{}],
          bool: true,
          num: 42,
          nil: null,
        }),
      ).toContain("emptyArr: []");

      // Unreachable without custom error message + orphan without bundleCid + currentLowerBaseSnapshots with missing lower
      model.deliverables["orphan-empty"] = createEmptyLayerMeta("orphan-empty");
      const reduced2 = reduceTowerState(model, {
        l2: {
          bundleCid: "bafy-offline",
          reachable: false,
          files: [],
          resolvedAppCid: null,
          appSource: "unresolved",
        },
      });
      expect(reduced2.layers[1]?.signals[0]?.detail).toContain(
        "无法从当前存储读取",
      );
      expect(reduced2.orphanedDeliverables[0]?.title).toBe("orphan-empty");

      // Extra model.ts & reducer.ts helpers: nextVersionSlot invalid slot, shortCid short string, shortHash without prefix, buildBlueprintPreviewDescription > 1000 chars
      expect(nextVersionSlot(["not-a-slot", "v0002-20261215-060000z"])).toMatch(
        /^v0003-/,
      );
      expect(extractSlotFromActivePath("no/valid/slot")).toBeUndefined();
      expect(shortCid("short-cid")).toBe("short-cid");
      expect(shortHash("abcdef0123456789")).toBe("abcdef01");
      expect(
        buildBlueprintPreviewDescription({
          ...model.blueprint,
          description: "x".repeat(1200),
        }).length,
      ).toBe(1000);
      expect(
        stringifyYaml({
          arr: [1, "a\nb", true, { k: "v" }],
          empty: "",
        }),
      ).toContain('empty: ""');
    });
  },
);
