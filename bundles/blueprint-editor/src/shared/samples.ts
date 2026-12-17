import type { BundleType } from "@ipab/bundle/data";
import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { createCardPreviewPatch } from "@ipab/open-sdk/editor";
import {
  buildBlueprintPreviewDescription,
  DEFAULT_BLUEPRINT_PREVIEW_PATH,
  towerBlueprintSchema,
  type TowerBlueprint,
} from "./model.js";
import { encodeYaml } from "./yaml.js";

const UTF8_ENCODER = new TextEncoder();

export interface BuiltBlueprintCar {
  readonly cid: string;
  readonly carBytes: Uint8Array;
  readonly files: Readonly<Record<string, Uint8Array>>;
}

async function collectStream(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        total += chunk.byteLength;
        chunks.push(chunk);
      },
    }),
  );
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function buildBlueprintBundleFiles(
  blueprint: TowerBlueprint,
  schema: BundleType,
): Readonly<Record<string, Uint8Array>> {
  const validated = towerBlueprintSchema.parse(blueprint);
  const previewPatch = createCardPreviewPatch({
    previewPath: DEFAULT_BLUEPRINT_PREVIEW_PATH,
    preview: {
      title: validated.title,
      description: buildBlueprintPreviewDescription(validated),
      layout: "compact",
    },
  });
  return {
    ".bundle.yaml": encodeYaml({
      title: validated.title,
      description: validated.description ?? "",
      entry: "blueprint.yaml",
      type: ".bundle-type.yaml",
      preview: DEFAULT_BLUEPRINT_PREVIEW_PATH,
    }),
    ".bundle-type.yaml": UTF8_ENCODER.encode(
      `${JSON.stringify(schema, null, 2)}\n`,
    ),
    "blueprint.yaml": encodeYaml(validated),
    ...previewPatch,
  };
}

export async function buildBlueprintContentCar(
  blueprint: TowerBlueprint,
  schema: BundleType,
): Promise<BuiltBlueprintCar> {
  const files = buildBlueprintBundleFiles(blueprint, schema);
  const encoded = await encodeBundleCar(
    memoryTree(new Map(Object.entries(files))),
  );
  try {
    const carBytes = await collectStream(encoded.stream);
    return {
      cid: encoded.cid.toV1().toString(),
      carBytes,
      files,
    };
  } finally {
    await encoded.close();
  }
}

export interface DemoBlueprintOptions {
  readonly noteSchemaCid?: string | null;
  readonly umlSchemaCid?: string | null;
  readonly weeklySchemaCid?: string | null;
}

export function createDemoBlueprintModel(
  options: DemoBlueprintOptions = {},
): TowerBlueprint {
  return towerBlueprintSchema.parse({
    kind: "tower-blueprint",
    version: 1,
    title: "三层异构共识之塔蓝图",
    description:
      "涵盖需求定位（Open Note）、架构设计（UML Studio）与交付周报（Weekly Draft）的三层异构蓝图模板。",
    layers: [
      {
        id: "l1-brief",
        name: "需求定位",
        expectedSchemaCid: options.noteSchemaCid ?? null,
        typeLabel: "Open Note",
        prompt: [
          "明确本次项目的需求定位、核心目标与边界约束：",
          "1. 阐述核心问题域与预期价值；",
          "2. 界定范围边界与不做清单；",
          "3. 给出关键验收标准。",
        ].join("\n"),
        consensusLevel: "director",
      },
      {
        id: "l2-architecture",
        name: "系统架构",
        expectedSchemaCid: options.umlSchemaCid ?? null,
        typeLabel: "UML Studio",
        prompt: [
          "基于 L1 需求定位设计可落地的系统架构与核心交互：",
          "1. 覆盖核心状态机与关键时序视图；",
          "2. 明确数据模型、接口契约与故障降级路径；",
          "3. 产出静态缩略图便于快速巡检。",
        ].join("\n"),
        consensusLevel: "director",
      },
      {
        id: "l3-delivery",
        name: "交付周报",
        expectedSchemaCid: options.weeklySchemaCid ?? null,
        typeLabel: "Weekly Draft",
        prompt: [
          "依据 L1 需求与 L2 架构撰写面向团队的交付说明：",
          "1. 清晰呈现核心成果与验证路径；",
          "2. 保持术语与架构完全对齐；",
          "3. 附带上线风险提示与协作指引。",
        ].join("\n"),
        consensusLevel: "stakeholder",
      },
    ],
  });
}
