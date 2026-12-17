import { encodeSchema, type BundleType } from "@ipab/bundle/data";
import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { CID } from "multiformats/cid";
import { materializeBlueprintBundle } from "./blueprint-bundle.js";
import {
  hashLayerPrompt,
  towerBlueprintSchema,
  type BlueprintLayer,
  type LayerDeliverableMeta,
  type TowerBlueprint,
  type TowerModel,
} from "./model.js";
import { encodeYaml, stringifyYaml } from "./yaml.js";

const UTF8_ENCODER = new TextEncoder();

export const SAMPLE_TIME_V1 = "2026-12-15T06:00:00.000Z";
export const SAMPLE_TIME_V2 = "2026-12-15T06:30:00.000Z";
export const SLOT_V1 = "v0001-20261215-060000z";
export const SLOT_V2 = "v0002-20261215-063000z";

export interface BuiltCarBundle {
  readonly cid: string;
  readonly carBytes: Uint8Array;
  readonly blocks: Map<string, Uint8Array>;
}

export interface CarImportEntry {
  readonly path: string;
  readonly cid: string;
  readonly blocks: ReadonlyMap<string, Uint8Array>;
}

function readVarint(
  bytes: Uint8Array,
  offset: number,
): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos++]!;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
    if (shift > 53) throw new Error("Varint exceeds safe integer");
  }
  throw new Error("Unexpected EOF reading varint");
}

function extractCarHeaderRoots(headerBytes: Uint8Array): string[] {
  const roots: string[] = [];
  for (let i = 0; i < headerBytes.length - 3; i++) {
    // CBOR Tag 42 (CID): 0xd8 0x2a
    if (headerBytes[i] !== 0xd8 || headerBytes[i + 1] !== 0x2a) continue;
    const majorByte = headerBytes[i + 2]!;
    const majorType = majorByte >> 5;
    if (majorType !== 2) continue;
    const additional = majorByte & 0x1f;
    let len: number;
    let dataStart = i + 3;
    if (additional < 24) {
      len = additional;
    } else if (additional === 24 && i + 3 < headerBytes.length) {
      len = headerBytes[i + 3]!;
      dataStart = i + 4;
    } else if (additional === 25 && i + 4 < headerBytes.length) {
      len = (headerBytes[i + 3]! << 8) | headerBytes[i + 4]!;
      dataStart = i + 5;
    } else {
      continue;
    }
    if (
      len > 1 &&
      dataStart + len <= headerBytes.length &&
      headerBytes[dataStart] === 0x00
    ) {
      try {
        const cid = CID.decode(
          headerBytes.subarray(dataStart + 1, dataStart + len),
        );
        roots.push(cid.toV1().toString());
        i = dataStart + len - 1;
      } catch {
        // Ignore non-CID byte sequences inside header bytes.
      }
    }
  }
  return roots;
}

export function extractCarV1(carBytes: Uint8Array): {
  readonly roots: readonly string[];
  readonly cid: string;
  readonly blocks: Map<string, Uint8Array>;
} {
  const headerLen = readVarint(carBytes, 0);
  const headerEnd = headerLen.next + headerLen.value;
  if (headerEnd > carBytes.length) {
    throw new Error("Invalid CAR v1 header length");
  }
  const roots = extractCarHeaderRoots(
    carBytes.subarray(headerLen.next, headerEnd),
  );
  const blocks = new Map<string, Uint8Array>();
  let pos = headerEnd;
  while (pos < carBytes.length) {
    const section = readVarint(carBytes, pos);
    pos = section.next;
    const end = pos + section.value;
    if (end > carBytes.length) {
      throw new Error("Truncated CAR v1 block section");
    }
    const sectionBytes = carBytes.subarray(pos, end);
    const version = readVarint(sectionBytes, 0);
    if (version.value !== 1) {
      throw new Error(`Unsupported CAR CID version: ${String(version.value)}`);
    }
    const codec = readVarint(sectionBytes, version.next);
    const hashCode = readVarint(sectionBytes, codec.next);
    const hashLen = readVarint(sectionBytes, hashCode.next);
    const cidLen = hashLen.next + hashLen.value;
    const cid = CID.decode(sectionBytes.subarray(0, cidLen)).toV1().toString();
    blocks.set(cid, sectionBytes.slice(cidLen));
    pos = end;
  }
  const rootCid = roots[0];
  if (!rootCid) {
    throw new Error("CAR v1 header contains no root CID");
  }
  return { roots, cid: rootCid, blocks };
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

export async function buildCarBundle(
  files: Readonly<Record<string, string | Uint8Array>>,
  imports: readonly CarImportEntry[] = [],
): Promise<BuiltCarBundle> {
  const map = new Map<string, Uint8Array>();
  for (const [path, value] of Object.entries(files)) {
    map.set(
      path,
      typeof value === "string" ? UTF8_ENCODER.encode(value) : value,
    );
  }
  const encoded = await encodeBundleCar(memoryTree(map), {
    imports: imports.map((item) => ({
      path: item.path,
      cid: CID.parse(item.cid),
      resolveCid(cid) {
        const key = cid.toV1().toString();
        const block = item.blocks.get(key);
        if (!block) {
          return Promise.reject(new Error(`Missing imported block: ${key}`));
        }
        return Promise.resolve(block);
      },
    })),
  });
  try {
    const carBytes = await collectStream(encoded.stream);
    const { blocks } = extractCarV1(carBytes);
    return {
      cid: encoded.cid.toV1().toString(),
      carBytes,
      blocks,
    };
  } finally {
    await encoded.close();
  }
}

export const L1_BRIEF_PROMPT = `明确本次开放式共识之塔改造的需求定位、核心目标与边界约束：
1. 说明为何移除 Tower 内置的领域渲染器，改为基于 IPAB Embedded App Session 的开放式宿主；
2. 明确三层异构交付物（Markdown 简报 → UML 架构 → 发布周报）的自上而下演进链；
3. 列出 Director 与 Supervisor 的协作纪律与核心验收标准。`;

export const L2_ARCH_PROMPT = `基于 L1 需求定位，设计可落地的系统架构与核心交互流程（UML Studio 多视图）：
1. 至少包含核心状态机视图与关键时序交互视图；
2. 体现不可变 Bundle CID 血缘、CAS 自闭环内联与异常降级边界；
3. 随 Bundle 产出 Card Preview 静态缩略图，便于倒塔脊柱 3 秒巡塔。`;

export const L3_DRAFT_PROMPT = `严格依据 L1 需求定位与 L2 架构设计，撰写面向团队的发布周报 / 交付说明草稿：
1. 用清晰结构呈现背景、核心成果与实操验证路径；
2. 正文精炼可读，附明确作者署名；
3. 保持与 L2 架构术语和核心能力完全对齐。`;

export const L3_DRAFT_PROMPT_REEVAL = `${L3_DRAFT_PROMPT}
4. 新增上线风险提示与 IPAB_SESSION_EMBED_ALLOWLIST 授权配置说明，方便跨设备开箱验收。`;

export async function buildMarkdownContentCar(options: {
  readonly schema: BundleType;
  readonly bundleTitle: string;
  readonly bundleDescription: string;
  readonly documentTitle: string;
  readonly markdownBody: string;
}): Promise<BuiltCarBundle> {
  return buildCarBundle({
    ".bundle.yaml": stringifyYaml({
      title: options.bundleTitle,
      description: options.bundleDescription,
      entry: "brief.md",
      type: ".bundle-type.yaml",
    }),
    ".bundle-type.yaml": `${JSON.stringify(options.schema, null, 2)}\n`,
    "brief.md": `# ${options.documentTitle}\n\n${options.markdownBody}\n`,
  });
}

export async function buildWeeklyDraftContentCar(options: {
  readonly schema: BundleType;
  readonly bundleTitle: string;
  readonly bundleDescription: string;
  readonly title: string;
  readonly body: string;
  readonly authors?: readonly string[];
}): Promise<BuiltCarBundle> {
  return buildCarBundle({
    ".bundle.yaml": stringifyYaml({
      title: options.bundleTitle,
      description: options.bundleDescription,
      entry: "contribution.json",
      type: ".bundle-type.yaml",
    }),
    ".bundle-type.yaml": `${JSON.stringify(options.schema, null, 2)}\n`,
    "contribution.json": `${JSON.stringify(
      {
        kind: "weekly-contribution",
        version: 1,
        title: options.title,
        body: options.body,
        ...(options.authors ? { authors: [...options.authors] } : {}),
      },
      null,
      2,
    )}\n`,
  });
}

export interface HeteroBlueprintParams {
  readonly markdownSchemaCid: string;
  readonly umlSchemaCid: string;
  readonly weeklySchemaCid: string;
}

export function createHeteroDemoBlueprint(
  params: HeteroBlueprintParams,
): TowerBlueprint {
  return towerBlueprintSchema.parse({
    kind: "tower-blueprint",
    version: 1,
    title: "三层异构数字制品交付蓝图",
    description:
      "需求定位（Markdown 简报）→ 架构交互（UML Studio）→ 发布周报（Weekly Draft）",
    layers: [
      {
        id: "l1-brief",
        name: "需求与构思定位",
        expectedSchemaCid: params.markdownSchemaCid,
        typeLabel: "Markdown Brief",
        prompt: L1_BRIEF_PROMPT,
        consensusLevel: "director",
      },
      {
        id: "l2-architecture",
        name: "系统架构与交互设计",
        expectedSchemaCid: params.umlSchemaCid,
        typeLabel: "UML Studio",
        prompt: L2_ARCH_PROMPT,
        consensusLevel: "director",
      },
      {
        id: "l3-delivery",
        name: "发布周报与交付说明",
        expectedSchemaCid: params.weeklySchemaCid,
        typeLabel: "Weekly Draft",
        prompt: L3_DRAFT_PROMPT,
        consensusLevel: "director",
      },
    ],
  });
}

export function createHeteroReevalBlueprint(
  params: HeteroBlueprintParams,
): TowerBlueprint {
  const base = createHeteroDemoBlueprint(params);
  const [l1, l2, l3] = base.layers as [
    BlueprintLayer,
    BlueprintLayer,
    BlueprintLayer,
  ];
  return towerBlueprintSchema.parse({
    ...base,
    layers: [
      l1,
      l2,
      {
        ...l3,
        prompt: L3_DRAFT_PROMPT_REEVAL,
      },
    ],
  });
}

export interface HeteroDemoModelParams extends HeteroBlueprintParams {
  readonly blueprintBundleCid: string;
  readonly l1BundleCid: string;
  readonly l2BundleCid: string;
  readonly l3BundleCid: string;
}

export function createHeteroTowerDemoModel(
  params: HeteroDemoModelParams,
): TowerModel {
  const blueprint = createHeteroDemoBlueprint(params);
  const [l1, l2, l3] = blueprint.layers as [
    BlueprintLayer,
    BlueprintLayer,
    BlueprintLayer,
  ];

  const d1Meta: LayerDeliverableMeta = {
    kind: "tower-layer-meta",
    version: 3,
    layerId: l1.id,
    activeBundlePath: `deliverables/${l1.id}/bundles/${SLOT_V1}`,
    bundleCid: params.l1BundleCid,
    inlined: true,
    title: "开放式共识之塔需求定位",
    baseRefs: {},
    updatedAt: SAMPLE_TIME_V1,
    updatedBy: "director",
    consensusEvents: [
      {
        at: SAMPLE_TIME_V1,
        deliverableCid: params.l1BundleCid,
        bundleSlot: SLOT_V1,
        schemaCid: params.markdownSchemaCid,
        achievedLevel: "director",
        confirmedBy: "director",
        promptHash: hashLayerPrompt(l1),
        promptSnapshot: l1.prompt,
        baseSnapshots: {},
        note: "目标与非目标边界清晰，确认立项。",
      },
    ],
    feedback: [],
  };

  const d2Meta: LayerDeliverableMeta = {
    kind: "tower-layer-meta",
    version: 3,
    layerId: l2.id,
    activeBundlePath: `deliverables/${l2.id}/bundles/${SLOT_V1}`,
    bundleCid: params.l2BundleCid,
    inlined: true,
    title: "多视图 UML 架构与交互设计",
    baseRefs: { [l1.id]: params.l1BundleCid },
    updatedAt: SAMPLE_TIME_V1,
    updatedBy: "supervisor",
    consensusEvents: [
      {
        at: SAMPLE_TIME_V1,
        deliverableCid: params.l2BundleCid,
        bundleSlot: SLOT_V1,
        schemaCid: params.umlSchemaCid,
        achievedLevel: "supervisor",
        confirmedBy: "supervisor",
        promptHash: hashLayerPrompt(l2),
        promptSnapshot: l2.prompt,
        baseSnapshots: { [l1.id]: params.l1BundleCid },
        note: "状态图与时序图一致性校验通过，Card Preview 缩略图已生成。",
      },
      {
        at: "2026-12-15T06:05:00.000Z",
        deliverableCid: params.l2BundleCid,
        bundleSlot: SLOT_V1,
        schemaCid: params.umlSchemaCid,
        achievedLevel: "director",
        confirmedBy: "director",
        promptHash: hashLayerPrompt(l2),
        promptSnapshot: l2.prompt,
        baseSnapshots: { [l1.id]: params.l1BundleCid },
        note: "架构图清晰，确认按此方案进入交付说明编写。",
      },
    ],
    feedback: [],
  };

  const d3Meta: LayerDeliverableMeta = {
    kind: "tower-layer-meta",
    version: 3,
    layerId: l3.id,
    activeBundlePath: `deliverables/${l3.id}/bundles/${SLOT_V1}`,
    bundleCid: params.l3BundleCid,
    inlined: true,
    title: "Tower v3 嵌入式应用改造发布周报",
    baseRefs: {
      [l1.id]: params.l1BundleCid,
      [l2.id]: params.l2BundleCid,
    },
    updatedAt: SAMPLE_TIME_V1,
    updatedBy: "supervisor",
    consensusEvents: [
      {
        at: SAMPLE_TIME_V1,
        deliverableCid: params.l3BundleCid,
        bundleSlot: SLOT_V1,
        schemaCid: params.weeklySchemaCid,
        achievedLevel: "supervisor",
        confirmedBy: "supervisor",
        promptHash: hashLayerPrompt(l3),
        promptSnapshot: l3.prompt,
        baseSnapshots: {
          [l1.id]: params.l1BundleCid,
          [l2.id]: params.l2BundleCid,
        },
        note: "已核对周报草稿与 L1 定位、L2 架构一致，提交 Director 审阅拍板。",
      },
    ],
    feedback: [],
  };

  return {
    project: {
      kind: "tower-project",
      version: 3,
      title: "跨类型异构共识之塔示范（Markdown → UML → Weekly）",
      description:
        "3 层异构 IPAB Content Bundle 单根自闭环示范塔：独立 Blueprint Bundle + L1 Markdown 简报、L2 UML Studio（含真实 Card Preview 缩略图）、L3 Weekly Draft，统一内联对应零端口 MCP App 于顶层 apps/。",
    },
    blueprintMeta: {
      kind: "tower-blueprint-meta",
      version: 3,
      activeBundlePath: `blueprint/bundles/${SLOT_V1}`,
      bundleCid: params.blueprintBundleCid,
      inlined: true,
      updatedAt: SAMPLE_TIME_V1,
      updatedBy: "director",
    },
    blueprint,
    deliverables: {
      [l1.id]: d1Meta,
      [l2.id]: d2Meta,
      [l3.id]: d3Meta,
    },
  };
}

export function createHeteroTowerReevalModel(
  params: HeteroDemoModelParams & {
    readonly blueprintV2BundleCid: string;
    readonly l1V2BundleCid: string;
  },
): TowerModel {
  const base = createHeteroTowerDemoModel(params);
  const reevalBlueprint = createHeteroReevalBlueprint(params);
  const [l1, l2, updatedL3] = reevalBlueprint.layers as [
    BlueprintLayer,
    BlueprintLayer,
    BlueprintLayer,
  ];

  const l1Meta = base.deliverables[l1.id]!;
  const updatedL1Meta: LayerDeliverableMeta = {
    ...l1Meta,
    activeBundlePath: `deliverables/${l1.id}/bundles/${SLOT_V2}`,
    bundleCid: params.l1V2BundleCid,
    title: "开放式共识之塔需求定位（v2 增补离线自闭环约束）",
    updatedAt: SAMPLE_TIME_V2,
    updatedBy: "director",
    consensusEvents: [
      ...l1Meta.consensusEvents,
      {
        at: SAMPLE_TIME_V2,
        deliverableCid: params.l1V2BundleCid,
        bundleSlot: SLOT_V2,
        schemaCid: params.markdownSchemaCid,
        achievedLevel: "director",
        confirmedBy: "director",
        promptHash: hashLayerPrompt(l1),
        promptSnapshot: l1.prompt,
        baseSnapshots: {},
        note: "增补单根自闭环 CAR 与未授权优雅降级验收要求。",
      },
    ],
  };

  const l2Meta = base.deliverables[l2.id]!;
  const updatedL2Meta: LayerDeliverableMeta = {
    ...l2Meta,
    evaluation: {
      recommendation: "reconfirm",
      summary:
        "已核对 L1 v2 新增的单根自闭环与降级要求：当前 L2 UML 架构图已涵盖离线内联与降级主链路，无需重绘，建议 Director 直接重确认。",
      evaluatedAt: "2026-12-15T06:33:00.000Z",
      deliverableCid: params.l2BundleCid,
      promptHash: hashLayerPrompt(l2),
    },
  };

  const l3Meta = base.deliverables[updatedL3.id]!;
  const updatedL3Meta: LayerDeliverableMeta = {
    ...l3Meta,
    evaluation: {
      recommendation: "revise",
      summary:
        "L1 已升级至 v2 且 L3 Prompt 新增了 IPAB_SESSION_EMBED_ALLOWLIST 授权指引要求，建议修订周报草稿补齐配置步骤后再确认。",
      evaluatedAt: "2026-12-15T06:34:00.000Z",
      deliverableCid: params.l3BundleCid,
      promptHash: hashLayerPrompt(updatedL3),
    },
  };

  return {
    project: {
      ...base.project,
      title: "跨类型异构共识之塔（跨层重估演练）",
      description:
        "模拟 L1 Markdown 简报演进至 v0002 且独立 Blueprint Bundle 升级至 v0002（L3 Prompt 经授权调整）后的跨层重估状态，完整保留 Blueprint 与 L1 双版本历史槽位与 Supervisor 重估建议。",
      lastBlueprintChange: {
        actor: "supervisor_authorized",
        summary:
          "经 Director 授权，在 L3 Prompt 补充 IPAB_SESSION_EMBED_ALLOWLIST 授权指引要求",
        at: "2026-12-15T06:31:00.000Z",
      },
    },
    blueprintMeta: {
      kind: "tower-blueprint-meta",
      version: 3,
      activeBundlePath: `blueprint/bundles/${SLOT_V2}`,
      bundleCid: params.blueprintV2BundleCid,
      inlined: true,
      updatedAt: SAMPLE_TIME_V2,
      updatedBy: "supervisor",
    },
    blueprint: reevalBlueprint,
    deliverables: {
      [l1.id]: updatedL1Meta,
      [l2.id]: updatedL2Meta,
      [updatedL3.id]: updatedL3Meta,
    },
  };
}

export async function buildTowerCarFromModel(options: {
  readonly model: TowerModel;
  readonly towerSchema: BundleType;
  readonly previewDescription: string;
  readonly imports: readonly CarImportEntry[];
}): Promise<BuiltCarBundle> {
  const files: Record<string, string | Uint8Array> = {
    ".bundle.yaml": stringifyYaml({
      title: options.model.project.title,
      description:
        options.model.project.description ?? options.model.project.title,
      entry: "tower.yaml",
      type: ".bundle-type.yaml",
      preview: ".bundle-preview.yaml",
    }),
    ".bundle-type.yaml": `${JSON.stringify(options.towerSchema, null, 2)}\n`,
    ".bundle-preview.yaml": stringifyYaml({
      title: options.model.project.title,
      description: options.previewDescription,
      layout: "compact",
    }),
    "tower.yaml": encodeYaml(options.model.project),
    "blueprint/meta.yaml": encodeYaml(options.model.blueprintMeta),
  };

  for (const [layerId, meta] of Object.entries(options.model.deliverables)) {
    files[`deliverables/${layerId}/meta.yaml`] = encodeYaml(meta);
  }

  return buildCarBundle(files, options.imports);
}

export interface HeteroSampleSuiteInput {
  readonly towerSchema: BundleType;
  readonly blueprintSchema: BundleType;
  readonly markdownSchema: BundleType;
  readonly umlSchema: BundleType;
  readonly weeklySchema: BundleType;
  readonly umlSampleCarBytes: Uint8Array;
  readonly blueprintViewerAppCarBytes: Uint8Array;
  readonly markdownViewerAppCarBytes: Uint8Array;
  readonly umlViewerAppCarBytes: Uint8Array;
  readonly weeklyDraftViewerAppCarBytes: Uint8Array;
}

export interface HeteroSampleSuiteOutput {
  readonly schemas: {
    readonly towerSchemaCid: string;
    readonly blueprintSchemaCid: string;
    readonly markdownSchemaCid: string;
    readonly umlSchemaCid: string;
    readonly weeklySchemaCid: string;
  };
  readonly blueprintDemo: BuiltCarBundle;
  readonly blueprintReeval: BuiltCarBundle;
  readonly l1BriefNote: BuiltCarBundle;
  readonly l1BriefNoteV2: BuiltCarBundle;
  readonly l2ArchitectureUml: BuiltCarBundle;
  readonly l3DeliveryDraft: BuiltCarBundle;
  readonly towerHeteroDemo: BuiltCarBundle;
  readonly towerHeteroReeval: BuiltCarBundle;
}

export async function buildHeteroSampleSuite(
  input: HeteroSampleSuiteInput,
): Promise<HeteroSampleSuiteOutput> {
  const [
    towerSchemaBlock,
    blueprintSchemaBlock,
    markdownSchemaBlock,
    umlSchemaBlock,
    weeklySchemaBlock,
  ] = await Promise.all([
    encodeSchema(input.towerSchema),
    encodeSchema(input.blueprintSchema),
    encodeSchema(input.markdownSchema),
    encodeSchema(input.umlSchema),
    encodeSchema(input.weeklySchema),
  ]);

  const towerSchemaCid = towerSchemaBlock.cid.toV1().toString();
  const blueprintSchemaCid = blueprintSchemaBlock.cid.toV1().toString();
  const markdownSchemaCid = markdownSchemaBlock.cid.toV1().toString();
  const umlSchemaCid = umlSchemaBlock.cid.toV1().toString();
  const weeklySchemaCid = weeklySchemaBlock.cid.toV1().toString();

  const demoBlueprintObj = createHeteroDemoBlueprint({
    markdownSchemaCid,
    umlSchemaCid,
    weeklySchemaCid,
  });
  const reevalBlueprintObj = createHeteroReevalBlueprint({
    markdownSchemaCid,
    umlSchemaCid,
    weeklySchemaCid,
  });

  const [materializedDemoBp, materializedReevalBp] = await Promise.all([
    materializeBlueprintBundle(demoBlueprintObj, input.blueprintSchema),
    materializeBlueprintBundle(reevalBlueprintObj, input.blueprintSchema),
  ]);

  const blueprintDemo: BuiltCarBundle = {
    cid: materializedDemoBp.cid,
    carBytes: materializedDemoBp.carBytes,
    blocks: extractCarV1(materializedDemoBp.carBytes).blocks,
  };
  const blueprintReeval: BuiltCarBundle = {
    cid: materializedReevalBp.cid,
    carBytes: materializedReevalBp.carBytes,
    blocks: extractCarV1(materializedReevalBp.carBytes).blocks,
  };

  const l1BriefNote = await buildMarkdownContentCar({
    schema: input.markdownSchema,
    bundleTitle: "L1 需求与构思定位（Markdown Brief）",
    bundleDescription: "开放式共识之塔改造成型定位与核心目标",
    documentTitle: "共识之塔 v3：全屏悬浮极简工作台与独立 Blueprint Bundle",
    markdownBody: [
      "核心目标：",
      "1. 移除 Tower Viewer 内部硬编码领域渲染器与静态外壳，提供 100% 全屏嵌入式画布；",
      "2. Blueprint 独立为标准 IPAB Content Bundle（v1），由 @ipab/blueprint-viewer 浏览与协同查看；",
      "3. 单根 CAR 对称内联 Blueprint 槽位、交付物槽位与顶层 apps/，实现离线自闭环。",
    ].join("\n"),
  });

  const l1BriefNoteV2 = await buildMarkdownContentCar({
    schema: input.markdownSchema,
    bundleTitle: "L1 需求与构思定位 v2（增补自闭环与降级约束）",
    bundleDescription: "补充单根自闭环 CAR 与未授权白名单优雅降级要求",
    documentTitle: "共识之塔 v3（修订版）：对称槽位自闭环 + 安全降级",
    markdownBody: [
      "核心目标（v2 修订）：",
      "1. 移除 Tower Viewer 内部硬编码渲染器，基于 ipab.embed/v1 嵌入异构 Viewer App 与 Blueprint Viewer；",
      "2. 单根 CAR 对称内联 blueprint/bundles 与 deliverables/<layerId>/bundles 槽位，统一内联 App 于顶层 apps/；",
      "3. 当 Daemon 尚未配置 IPAB_SESSION_EMBED_ALLOWLIST 时，展示 Card Preview 与结构化 Blueprint 富降级卡片而不阻塞巡塔。",
    ].join("\n"),
  });

  const umlExtracted = extractCarV1(input.umlSampleCarBytes);
  const l2ArchitectureUml: BuiltCarBundle = {
    cid: umlExtracted.cid,
    carBytes: input.umlSampleCarBytes,
    blocks: umlExtracted.blocks,
  };

  const l3DeliveryDraft = await buildWeeklyDraftContentCar({
    schema: input.weeklySchema,
    bundleTitle: "L3 发布周报与交付说明（Weekly Draft）",
    bundleDescription: "面向团队的 Tower v3 开放式层渲染发布周报草稿",
    title: "Tower of Consensus v3：全屏悬浮极简工作台与独立 Blueprint 正式交付",
    body: [
      "本周完成了 @ipab/tower-viewer v3 与 @ipab/blueprint-viewer 改造，使共识之塔彻底实现全屏画布与 Blueprint 独立化。",
      "",
      "主要进展：",
      "- tower-project v3 对称 CAS 槽位结构（blueprint/bundles 与 deliverables/<layerId>/bundles）与顶层 apps/ 内联；",
      "- 新建独立 Viewer App @ipab/blueprint-viewer，支持独立打开与 Tower 内嵌双用查看；",
      "- 支持交付物与 Blueprint 协同变更回流，串行自动联动保存并触发跨层 State Reducing。",
    ].join("\n"),
    authors: ["Tower Core Team"],
  });

  const blueprintViewerApp = extractCarV1(input.blueprintViewerAppCarBytes);
  const markdownViewerApp = extractCarV1(input.markdownViewerAppCarBytes);
  const umlViewerApp = extractCarV1(input.umlViewerAppCarBytes);
  const weeklyDraftViewerApp = extractCarV1(input.weeklyDraftViewerAppCarBytes);

  const appImports: CarImportEntry[] = [
    {
      path: "apps/blueprint",
      cid: blueprintViewerApp.cid,
      blocks: blueprintViewerApp.blocks,
    },
    {
      path: "apps/layers/l1-brief",
      cid: markdownViewerApp.cid,
      blocks: markdownViewerApp.blocks,
    },
    {
      path: "apps/layers/l2-architecture",
      cid: umlViewerApp.cid,
      blocks: umlViewerApp.blocks,
    },
    {
      path: "apps/layers/l3-delivery",
      cid: weeklyDraftViewerApp.cid,
      blocks: weeklyDraftViewerApp.blocks,
    },
  ];

  const demoModel = createHeteroTowerDemoModel({
    markdownSchemaCid,
    umlSchemaCid,
    weeklySchemaCid,
    blueprintBundleCid: blueprintDemo.cid,
    l1BundleCid: l1BriefNote.cid,
    l2BundleCid: l2ArchitectureUml.cid,
    l3BundleCid: l3DeliveryDraft.cid,
  });

  const towerHeteroDemo = await buildTowerCarFromModel({
    model: demoModel,
    towerSchema: input.towerSchema,
    previewDescription:
      "2/3 层已共识 · L3 发布周报与交付说明：待 Director 确认",
    imports: [
      ...appImports,
      {
        path: `blueprint/bundles/${SLOT_V1}`,
        cid: blueprintDemo.cid,
        blocks: blueprintDemo.blocks,
      },
      {
        path: `deliverables/l1-brief/bundles/${SLOT_V1}`,
        cid: l1BriefNote.cid,
        blocks: l1BriefNote.blocks,
      },
      {
        path: `deliverables/l2-architecture/bundles/${SLOT_V1}`,
        cid: l2ArchitectureUml.cid,
        blocks: l2ArchitectureUml.blocks,
      },
      {
        path: `deliverables/l3-delivery/bundles/${SLOT_V1}`,
        cid: l3DeliveryDraft.cid,
        blocks: l3DeliveryDraft.blocks,
      },
    ],
  });

  const reevalModel = createHeteroTowerReevalModel({
    markdownSchemaCid,
    umlSchemaCid,
    weeklySchemaCid,
    blueprintBundleCid: blueprintDemo.cid,
    blueprintV2BundleCid: blueprintReeval.cid,
    l1BundleCid: l1BriefNote.cid,
    l1V2BundleCid: l1BriefNoteV2.cid,
    l2BundleCid: l2ArchitectureUml.cid,
    l3BundleCid: l3DeliveryDraft.cid,
  });

  const towerHeteroReeval = await buildTowerCarFromModel({
    model: reevalModel,
    towerSchema: input.towerSchema,
    previewDescription:
      "1/3 层已共识 · 2 层待重估 · L2 系统架构与交互设计：下层已更新",
    imports: [
      ...appImports,
      {
        path: `blueprint/bundles/${SLOT_V1}`,
        cid: blueprintDemo.cid,
        blocks: blueprintDemo.blocks,
      },
      {
        path: `blueprint/bundles/${SLOT_V2}`,
        cid: blueprintReeval.cid,
        blocks: blueprintReeval.blocks,
      },
      {
        path: `deliverables/l1-brief/bundles/${SLOT_V1}`,
        cid: l1BriefNote.cid,
        blocks: l1BriefNote.blocks,
      },
      {
        path: `deliverables/l1-brief/bundles/${SLOT_V2}`,
        cid: l1BriefNoteV2.cid,
        blocks: l1BriefNoteV2.blocks,
      },
      {
        path: `deliverables/l2-architecture/bundles/${SLOT_V1}`,
        cid: l2ArchitectureUml.cid,
        blocks: l2ArchitectureUml.blocks,
      },
      {
        path: `deliverables/l3-delivery/bundles/${SLOT_V1}`,
        cid: l3DeliveryDraft.cid,
        blocks: l3DeliveryDraft.blocks,
      },
    ],
  });

  return {
    schemas: {
      towerSchemaCid,
      blueprintSchemaCid,
      markdownSchemaCid,
      umlSchemaCid,
      weeklySchemaCid,
    },
    blueprintDemo,
    blueprintReeval,
    l1BriefNote,
    l1BriefNoteV2,
    l2ArchitectureUml,
    l3DeliveryDraft,
    towerHeteroDemo,
    towerHeteroReeval,
  };
}
