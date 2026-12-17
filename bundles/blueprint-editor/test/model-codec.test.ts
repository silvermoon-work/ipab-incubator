import {
  encodeSchema,
  inspectSchema,
  parseBundlePreview,
  parseData,
  validateSchemaValue,
} from "@ipab/bundle/data";
import type { OpenBundleReader } from "@ipab/open-sdk/editor";
import { describe, expect, it } from "vitest";
import blueprintSchemaJson from "../schemas/blueprint.json" with { type: "json" };
import { createBlueprintCodec } from "../src/server/format.js";
import {
  buildBlueprintPreviewDescription,
  createEmptyLayer,
  DEFAULT_BLUEPRINT_PREVIEW_PATH,
  hashBlueprintModel,
  makeUniqueLayerId,
  MAX_BLUEPRINT_BYTES,
  towerBlueprintSchema,
  type BlueprintLayer,
  type TowerBlueprint,
} from "../src/shared/model.js";
import {
  buildBlueprintBundleFiles,
  buildBlueprintContentCar,
  createDemoBlueprintModel,
} from "../src/shared/samples.js";
import { encodeYaml, parseYaml, stringifyYaml } from "../src/shared/yaml.js";

function toStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function makeLayer(
  id: string,
  overrides: Partial<BlueprintLayer> = {},
): BlueprintLayer {
  return {
    id,
    name: `层 ${id}`,
    expectedSchemaCid: "bafyreib-exact-schema-01",
    typeLabel: "Open Note",
    prompt: "默认层规则提示词",
    consensusLevel: "director",
    ...overrides,
  };
}

const VALID_3_LAYER_BLUEPRINT: TowerBlueprint = {
  kind: "tower-blueprint",
  version: 1,
  title: "三层异构共识之塔蓝图",
  description: "验证多行 prompt、开放层与精确 Schema 的标准三层蓝图。",
  layers: [
    {
      id: "l1-brief",
      name: "需求定位",
      expectedSchemaCid: null,
      typeLabel: "Open Bundle",
      prompt: [
        "明确项目定位与边界：",
        "- 核心问题域",
        "- 关键成功指标",
        "- 中文多行与列表",
      ].join("\n"),
      consensusLevel: "supervisor",
    },
    {
      id: "l2-architecture",
      name: "系统架构",
      expectedSchemaCid: "bafyreib-uml-schema-02",
      typeLabel: "UML Studio",
      prompt: "绘制状态机与时序视图，确保可追溯。\n补充容错路径说明。",
      consensusLevel: "director",
      embed: {
        appCid: "bafybei-uml-editor-01",
        viewUri: "ui://ipab-uml-editor/editor",
        defaultReadOnly: false,
      },
    },
    {
      id: "l3-delivery",
      name: "交付周报",
      expectedSchemaCid: "bafyreib-weekly-schema-03",
      typeLabel: "Weekly Draft",
      prompt: "汇总里程碑进展并附风险清单。",
      consensusLevel: "stakeholder",
      embed: {
        defaultReadOnly: true,
      },
    },
  ],
};

function makeMemoryBundle(options: {
  readonly cid: string;
  readonly typeCid: string;
  readonly files: Readonly<Record<string, Uint8Array>>;
  readonly preview?: string;
}): OpenBundleReader {
  return {
    cid: options.cid,
    typeCid: options.typeCid,
    type: blueprintSchemaJson,
    manifest: {
      title: VALID_3_LAYER_BLUEPRINT.title,
      description: VALID_3_LAYER_BLUEPRINT.description ?? "",
      entry: "blueprint.yaml",
      type: ".bundle-type.yaml",
      ...(options.preview !== undefined ? { preview: options.preview } : {}),
    },
    files: Object.keys(options.files),
    readFile(path) {
      const bytes = options.files[path];
      if (!bytes) {
        return Promise.reject(new Error(`Missing file: ${path}`));
      }
      return Promise.resolve(toStream(bytes));
    },
  };
}

describe(
  "TC-01: Blueprint Schema validation, deterministic YAML round-trip, and Card Preview codec",
  { tags: ["unit"] },
  () => {
    it("encodes exact schema CID and validates legal boundaries while rejecting invalid fixtures", async () => {
      const encoded1 = await encodeSchema(blueprintSchemaJson);
      const encoded2 = await encodeSchema(blueprintSchemaJson);
      const schemaCid = encoded1.cid.toV1().toString();
      expect(schemaCid).toBe(encoded2.cid.toV1().toString());
      expect(schemaCid.startsWith("bafyr")).toBe(true);

      const definitions = inspectSchema(blueprintSchemaJson.schema);
      const validateJsonSchema = (value: unknown) => {
        let steps = 0;
        validateSchemaValue(definitions, value, {
          depth: 64,
          charge() {
            steps += 1;
            if (steps > 100_000) throw new Error("budget exceeded");
          },
        });
      };

      // Valid 3-layer blueprint (including open layer expectedSchemaCid: null)
      expect(
        towerBlueprintSchema.safeParse(VALID_3_LAYER_BLUEPRINT).success,
      ).toBe(true);
      expect(() => {
        validateJsonSchema(VALID_3_LAYER_BLUEPRINT);
      }).not.toThrow();

      // Legal 1-layer and 20-layer boundaries
      const oneLayer: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: "单层蓝图",
        layers: [makeLayer("l1-only", { expectedSchemaCid: null })],
      };
      const twentyLayers: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: "二十层蓝图",
        layers: Array.from({ length: 20 }, (_, i) =>
          makeLayer(`layer-${String(i + 1)}`),
        ),
      };
      expect(towerBlueprintSchema.safeParse(oneLayer).success).toBe(true);
      expect(towerBlueprintSchema.safeParse(twentyLayers).success).toBe(true);
      expect(() => {
        validateJsonSchema(oneLayer);
      }).not.toThrow();
      expect(() => {
        validateJsonSchema(twentyLayers);
      }).not.toThrow();

      // Invalid: 0 layers
      const zeroLayers = { ...oneLayer, layers: [] };
      expect(towerBlueprintSchema.safeParse(zeroLayers).success).toBe(false);
      expect(() => {
        validateJsonSchema(zeroLayers);
      }).toThrow();

      // Invalid: 21 layers
      const twentyOneLayers = {
        ...oneLayer,
        layers: Array.from({ length: 21 }, (_, i) =>
          makeLayer(`layer-${String(i + 1)}`),
        ),
      };
      expect(towerBlueprintSchema.safeParse(twentyOneLayers).success).toBe(
        false,
      );
      expect(() => {
        validateJsonSchema(twentyOneLayers);
      }).toThrow();

      // Invalid: duplicate layer ids (enforced by Zod refinement)
      const duplicateIds = {
        ...oneLayer,
        layers: [makeLayer("dup-id"), makeLayer("dup-id")],
      };
      expect(towerBlueprintSchema.safeParse(duplicateIds).success).toBe(false);

      // Invalid: bad layer ids (uppercase, spaces, leading hyphen)
      for (const badId of ["UpperCase", "has space", "-leading"]) {
        const invalid = { ...oneLayer, layers: [makeLayer(badId)] };
        expect(towerBlueprintSchema.safeParse(invalid).success).toBe(false);
        expect(() => {
          validateJsonSchema(invalid);
        }).toThrow();
      }

      // Invalid: empty string expectedSchemaCid
      const emptySchemaCid = {
        ...oneLayer,
        layers: [makeLayer("l1-bad", { expectedSchemaCid: "" })],
      };
      expect(towerBlueprintSchema.safeParse(emptySchemaCid).success).toBe(
        false,
      );
      expect(() => {
        validateJsonSchema(emptySchemaCid);
      }).toThrow();

      // Invalid: extra undeclared root or layer property
      const extraRoot = { ...oneLayer, unexpected: true };
      const extraLayer = {
        ...oneLayer,
        layers: [{ ...makeLayer("l1-extra"), extraProp: 1 }],
      };
      expect(towerBlueprintSchema.safeParse(extraRoot).success).toBe(false);
      expect(towerBlueprintSchema.safeParse(extraLayer).success).toBe(false);
      expect(() => {
        validateJsonSchema(extraRoot);
      }).toThrow();
      expect(() => {
        validateJsonSchema(extraLayer);
      }).toThrow();
    });

    it("computes deterministic canonical SHA-256 hashes independent of key order", () => {
      const reordered: TowerBlueprint = {
        layers: VALID_3_LAYER_BLUEPRINT.layers.map((layer) => ({
          consensusLevel: layer.consensusLevel,
          prompt: layer.prompt,
          typeLabel: layer.typeLabel,
          expectedSchemaCid: layer.expectedSchemaCid,
          name: layer.name,
          id: layer.id,
          ...(layer.embed ? { embed: { ...layer.embed } } : {}),
        })),
        description: VALID_3_LAYER_BLUEPRINT.description,
        title: VALID_3_LAYER_BLUEPRINT.title,
        version: 1,
        kind: "tower-blueprint",
      };

      const hash1 = hashBlueprintModel(VALID_3_LAYER_BLUEPRINT);
      const hash2 = hashBlueprintModel(reordered);
      expect(hash1).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(hash1).toBe(hash2);

      const changedPrompt: TowerBlueprint = {
        ...VALID_3_LAYER_BLUEPRINT,
        layers: [
          {
            ...VALID_3_LAYER_BLUEPRINT.layers[0]!,
            prompt: "修改后的提示词",
          },
          ...VALID_3_LAYER_BLUEPRINT.layers.slice(1),
        ],
      };
      expect(hashBlueprintModel(changedPrompt)).not.toBe(hash1);

      const changedLevel: TowerBlueprint = {
        ...VALID_3_LAYER_BLUEPRINT,
        layers: [
          {
            ...VALID_3_LAYER_BLUEPRINT.layers[0]!,
            consensusLevel: "stakeholder",
          },
          ...VALID_3_LAYER_BLUEPRINT.layers.slice(1),
        ],
      };
      expect(hashBlueprintModel(changedLevel)).not.toBe(hash1);
    });

    it("round-trips multiline prompts as YAML block literals and enforces 2 MiB size limit", () => {
      const yamlText = stringifyYaml(VALID_3_LAYER_BLUEPRINT);
      expect(yamlText).toMatch(/prompt: \|-?\n/);

      const bytes = encodeYaml(VALID_3_LAYER_BLUEPRINT);
      const viaBundleData = parseData(bytes, "application/yaml");
      const viaParseYaml = parseYaml(bytes);

      expect(viaBundleData).toEqual(VALID_3_LAYER_BLUEPRINT);
      expect(viaParseYaml).toEqual(VALID_3_LAYER_BLUEPRINT);

      // Edge scalars and structures for deterministic serializer
      const edgeObj = {
        emptyArr: [],
        emptyObj: {},
        reservedKey: { true: "yes" },
        trailingNewline: "line1\nline2\n",
        multiTrailing: "line1\n\n",
        indentedFirst: "  indented\nline2",
        controlChars: "a\rb\x00c\n",
        scalars: [null, true, false, 42, Number.NaN, "plain_text", "a: b"],
        emptyItemObj: [{}],
      };
      const edgeBytes = encodeYaml(edgeObj);
      expect(edgeBytes.byteLength).toBeGreaterThan(0);

      // 2 MiB guard on parseYaml and encodeYaml
      const oversizedBytes = new Uint8Array(MAX_BLUEPRINT_BYTES + 1);
      expect(() => parseYaml(oversizedBytes)).toThrow(/exceeds/i);
      const oversizedModel = {
        data: "x".repeat(MAX_BLUEPRINT_BYTES + 16),
      };
      expect(() => encodeYaml(oversizedModel)).toThrow(/exceeds/i);
    });

    it("generates unique slug layer IDs and default empty layers cleanly", () => {
      expect(makeUniqueLayerId([], "System Design!")).toBe("system-design");
      expect(makeUniqueLayerId(["system-design"], "System Design!")).toBe(
        "system-design-2",
      );
      expect(
        makeUniqueLayerId(
          ["system-design", "system-design-2"],
          "System Design!",
        ),
      ).toBe("system-design-3");
      expect(makeUniqueLayerId([], "纯中文名", 4)).toBe("layer-4");

      const empty = createEmptyLayer(["layer-1", "layer-2"]);
      expect(empty.id).toBe("layer-3");
      expect(empty.expectedSchemaCid).toBeNull();
      expect(empty.typeLabel).toBe("Open Bundle");
      expect(empty.consensusLevel).toBe("director");
      expect(empty.name.length).toBeGreaterThan(0);
      expect(empty.prompt.length).toBeGreaterThan(0);
    });

    it("maintains Card Preview with deterministic 1000-char truncation and zero redundant patches", async () => {
      const codec = createBlueprintCodec();
      const typeCid = (await encodeSchema(blueprintSchemaJson)).cid
        .toV1()
        .toString();

      // Missing entry file rejected by load()
      const missingEntryBundle = makeMemoryBundle({
        cid: "bafy-missing",
        typeCid,
        files: {},
      });
      await expect(codec.load(missingEntryBundle, {})).rejects.toThrow(
        /Missing required Blueprint entry file/,
      );

      // BUNDLE_NO_PREVIEW: initial save creates .bundle-preview.yaml and sets previewPath
      const initialYaml = encodeYaml(VALID_3_LAYER_BLUEPRINT);
      const bundleNoPreview = makeMemoryBundle({
        cid: "bafy-no-preview",
        typeCid,
        files: { "blueprint.yaml": initialYaml },
      });
      const loaded = await codec.load(bundleNoPreview, {});
      expect(loaded).toEqual(VALID_3_LAYER_BLUEPRINT);

      const firstPatch = await codec.save!(loaded, { bundle: bundleNoPreview });
      expect(firstPatch.previewPath).toBe(DEFAULT_BLUEPRINT_PREVIEW_PATH);
      expect(firstPatch.files["blueprint.yaml"]).toBeUndefined();
      const previewBytes = firstPatch.files[DEFAULT_BLUEPRINT_PREVIEW_PATH];
      expect(previewBytes).toBeDefined();

      const parsedPreview = parseBundlePreview(previewBytes!);
      expect(parsedPreview.title).toBe(VALID_3_LAYER_BLUEPRINT.title);
      expect(parsedPreview.layout).toBe("compact");
      expect(parsedPreview.description).toBe(
        `共 3 层 · L1 需求定位(Sup) → L2 系统架构(Dir) → L3 交付周报(Stk)｜${VALID_3_LAYER_BLUEPRINT.description!}`,
      );

      // Second save with identical blueprint.yaml & .bundle-preview.yaml yields zero file writes
      const bundleAlreadySynced = makeMemoryBundle({
        cid: "bafy-synced",
        typeCid,
        preview: DEFAULT_BLUEPRINT_PREVIEW_PATH,
        files: {
          "blueprint.yaml": initialYaml,
          [DEFAULT_BLUEPRINT_PREVIEW_PATH]: previewBytes!,
        },
      });
      const secondPatch = await codec.save!(loaded, {
        bundle: bundleAlreadySynced,
      });
      expect(secondPatch.previewPath).toBeUndefined();
      expect(Object.keys(secondPatch.files)).toEqual([]);

      // Long description (> 1000 chars) deterministically truncated with "..."
      const longBlueprint: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: "超长蓝图预览测试",
        description: "长描述".repeat(400),
        layers: Array.from({ length: 10 }, (_, idx) =>
          makeLayer(`layer-${String(idx + 1)}`, {
            name: `架构验证阶段名称${String(idx + 1)}`,
          }),
        ),
      };
      const truncatedDesc = buildBlueprintPreviewDescription(longBlueprint);
      expect(truncatedDesc.length).toBeLessThanOrEqual(1000);
      expect(truncatedDesc.endsWith("...")).toBe(true);
      const longPatch = await codec.save!(longBlueprint, {
        bundle: bundleNoPreview,
      });
      const longPreview = parseBundlePreview(
        longPatch.files[DEFAULT_BLUEPRINT_PREVIEW_PATH]!,
      );
      expect(longPreview.description).toBe(truncatedDesc);

      // BUNDLE_WITH_PREVIEW preserves custom manifest.preview path
      const customPreviewPath = "meta/card-preview.yaml";
      const bundleCustomPreview = makeMemoryBundle({
        cid: "bafy-custom-preview",
        typeCid,
        preview: customPreviewPath,
        files: {
          "blueprint.yaml": initialYaml,
          [customPreviewPath]: previewBytes!,
        },
      });
      const renamed: TowerBlueprint = {
        ...VALID_3_LAYER_BLUEPRINT,
        title: "重命名后的三层蓝图",
      };
      const customPatch = await codec.save!(renamed, {
        bundle: bundleCustomPreview,
      });
      expect(customPatch.previewPath).toBeUndefined();
      expect(customPatch.files["blueprint.yaml"]).toBeDefined();
      expect(customPatch.files[customPreviewPath]).toBeDefined();
      expect(
        parseBundlePreview(customPatch.files[customPreviewPath]!).title,
      ).toBe("重命名后的三层蓝图");
    });

    it("builds a pure-YAML Blueprint Content Bundle CAR without any App binaries", async () => {
      const defaultDemo = createDemoBlueprintModel();
      expect(
        defaultDemo.layers.every((l) => l.expectedSchemaCid === null),
      ).toBe(true);
      const minimalNoDesc: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: "无说明单层蓝图",
        layers: [makeLayer("l1-minimal", { expectedSchemaCid: null })],
      };
      expect(
        Object.keys(
          buildBlueprintBundleFiles(minimalNoDesc, blueprintSchemaJson),
        ),
      ).toContain(".bundle.yaml");

      const demo = createDemoBlueprintModel({
        noteSchemaCid: "bafyreib-note-cid",
        umlSchemaCid: "bafyreib-uml-cid",
        weeklySchemaCid: "bafyreib-weekly-cid",
      });
      const files = buildBlueprintBundleFiles(demo, blueprintSchemaJson);
      expect(Object.keys(files).sort()).toEqual([
        ".bundle-preview.yaml",
        ".bundle-type.yaml",
        ".bundle.yaml",
        "blueprint.yaml",
      ]);

      const car = await buildBlueprintContentCar(demo, blueprintSchemaJson);
      expect(car.cid.startsWith("bafy")).toBe(true);
      expect(car.carBytes.byteLength).toBeGreaterThan(0);
      expect(car.carBytes.byteLength).toBeLessThan(10 * 1024);
    });
  },
);
