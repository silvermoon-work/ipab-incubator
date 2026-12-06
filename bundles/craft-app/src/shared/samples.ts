import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { CID } from "multiformats/cid";
import { extractCarV1Blocks, resolvePathCid, memoryDagReader } from "./dag.js";
import { BLUEPRINT_BUNDLE_TYPE, CRAFT_BUNDLE_TYPE } from "./schemas.js";

const UTF8_ENCODER = new TextEncoder();

export interface BuiltCarBundle {
  readonly cid: string;
  readonly carBytes: Uint8Array;
  readonly blocks: Map<string, Uint8Array>;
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
  imports: readonly {
    path: string;
    cid: string;
    blocks: ReadonlyMap<string, Uint8Array>;
  }[] = [],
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
    const { blocks } = extractCarV1Blocks(carBytes);
    return {
      cid: encoded.cid.toV1().toString(),
      carBytes,
      blocks,
    };
  } finally {
    await encoded.close();
  }
}

export async function buildMarkdownBundle(
  title: string,
  description: string,
  markdown: string,
): Promise<BuiltCarBundle> {
  return buildCarBundle({
    ".bundle.yaml": `title: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\nentry: content.md\ntype: .bundle-type.yaml\n`,
    ".bundle-type.yaml": `contentType: text/markdown\n`,
    "content.md": markdown,
  });
}

export async function buildYamlBundle(
  title: string,
  description: string,
  yamlContent: string,
): Promise<BuiltCarBundle> {
  return buildCarBundle({
    ".bundle.yaml": `title: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\nentry: outline.yaml\ntype: .bundle-type.yaml\n`,
    ".bundle-type.yaml": `contentType: application/yaml\nschema:\n  type: object\n`,
    "outline.yaml": yamlContent,
  });
}

export async function buildViewerBundle(
  title: string,
  description: string,
  viewerSource: string,
): Promise<BuiltCarBundle> {
  return buildCarBundle({
    ".bundle.yaml": `title: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\nentry: viewer.mjs\ntype: .bundle-type.yaml\n`,
    ".bundle-type.yaml": `contentType: text/javascript\n`,
    "viewer.mjs": viewerSource,
  });
}

export async function buildSkillBundle(
  title: string,
  description: string,
  body: string,
): Promise<BuiltCarBundle> {
  return buildCarBundle({
    ".bundle.yaml": `title: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\nentry: SKILL.md\ntype: .bundle-type.yaml\n`,
    ".bundle-type.yaml": `contentType: text/markdown\n`,
    "SKILL.md": body,
  });
}

export const VISION_VIEWER_SOURCE = `export default function createViewer({ createElement }) {
  return function VisionViewer({ bundle, entryText, mode, level }) {
    const lines = entryText.split(/\\r?\\n/).filter((line) => line.trim().length > 0);
    return createElement(
      "section",
      { className: "craft-level-viewer craft-viewer-vision", "data-viewer": "vision", "data-mode": mode },
      createElement("header", { className: "viewer-header" },
        createElement("span", { className: "viewer-badge" }, mode === "sample" ? "Sample 示范 · " + level.title : "核心定位视图"),
        createElement("h3", null, bundle.title),
      ),
      createElement(
        "div",
        { className: "viewer-body" },
        lines.map((line, index) =>
          line.startsWith("# ")
            ? createElement("h4", { key: index }, line.slice(2))
            : line.startsWith("- ")
              ? createElement("li", { key: index }, line.slice(2))
              : createElement("p", { key: index }, line),
        ),
      ),
    );
  };
}
`;

export const STRUCTURE_VIEWER_SOURCE = `export default function createViewer({ createElement }) {
  return function StructureViewer({ bundle, entryText, mode, level }) {
    const lines = entryText.split(/\\r?\\n/).filter((line) => line.trim().length > 0);
    return createElement(
      "section",
      { className: "craft-level-viewer craft-viewer-structure", "data-viewer": "structure", "data-mode": mode },
      createElement("header", { className: "viewer-header" },
        createElement("span", { className: "viewer-badge" }, mode === "sample" ? "Sample 示范 · " + level.title : "内容结构大纲视图"),
        createElement("h3", null, bundle.title),
      ),
      createElement(
        "pre",
        { className: "viewer-code" },
        lines.join("\\n"),
      ),
    );
  };
}
`;

export const PAGE_VIEWER_SOURCE = `export default function createViewer({ createElement }) {
  return function PageViewer({ bundle, entryText, mode, level }) {
    const blocks = entryText.split(/\\r?\\n\\r?\\n/).filter((block) => block.trim().length > 0);
    return createElement(
      "article",
      { className: "craft-level-viewer craft-viewer-page", "data-viewer": "page", "data-mode": mode },
      createElement("header", { className: "viewer-header" },
        createElement("span", { className: "viewer-badge" }, mode === "sample" ? "Sample 示范 · " + level.title : "发布页预览视图"),
        createElement("h3", null, bundle.title),
      ),
      createElement(
        "div",
        { className: "viewer-page-blocks" },
        blocks.map((block, index) => createElement("p", { key: index }, block)),
      ),
    );
  };
}
`;

export async function buildLevelShellCar(options: {
  content: BuiltCarBundle;
  baseShell?: { cid: string; blocks: ReadonlyMap<string, Uint8Array> };
}): Promise<BuiltCarBundle> {
  const imports: {
    path: string;
    cid: string;
    blocks: ReadonlyMap<string, Uint8Array>;
  }[] = [
    {
      path: "content",
      cid: options.content.cid,
      blocks: options.content.blocks,
    },
  ];
  if (options.baseShell) {
    imports.push({
      path: "base",
      cid: options.baseShell.cid,
      blocks: options.baseShell.blocks,
    });
  }
  const wrapper = await buildCarBundle(
    {
      ".bundle.yaml": `title: "Level Shell Wrapper"\ndescription: "Temporary wrapper for building a pure level shell DAG"\nentry: .keep\ntype: .bundle-type.yaml\n`,
      ".bundle-type.yaml": `contentType: text/plain\n`,
      ".keep": "shell",
    },
    imports.map((item) => ({
      ...item,
      path: `shell/${item.path}`,
    })),
  );
  const reader = memoryDagReader(wrapper.blocks);
  const shellCid = await resolvePathCid(reader, wrapper.cid, ["shell"]);
  if (!shellCid) throw new Error("Failed to resolve built level shell CID");
  return {
    cid: shellCid,
    carBytes: wrapper.carBytes,
    blocks: wrapper.blocks,
  };
}

export interface SampleSuite {
  readonly blueprint: BuiltCarBundle;
  readonly crafts: {
    readonly level0: BuiltCarBundle;
    readonly synced: BuiltCarBundle;
    readonly stale: BuiltCarBundle;
  };
}

export async function buildSampleSuite(): Promise<SampleSuite> {
  const visionSample = await buildMarkdownBundle(
    "核心定位示范",
    "示例核心定位文档",
    "# 产品定位示范\n\n- 目标受众：研发与产品协作团队\n- 核心价值：基于内容寻址的可追溯分层造物\n",
  );
  const structureSample = await buildYamlBundle(
    "内容结构示范",
    "示例结构大纲",
    "sections:\n  - hero: 一句话定位与核心价值\n  - workflow: 自底向上盖楼流程\n  - cta: 立即体验\n",
  );
  const pageSample = await buildMarkdownBundle(
    "发布页示范",
    "示例发布页文案",
    "# 示范发布页\n\n从核心思路出发，逐层共识、逐层具象化。\n\n随时回到下层修订抽象，系统自动标记需翻修的上层。\n",
  );

  const visionViewer = await buildViewerBundle(
    "核心定位 Viewer",
    "渲染核心定位 Markdown 卡片",
    VISION_VIEWER_SOURCE,
  );
  const structureViewer = await buildViewerBundle(
    "内容结构 Viewer",
    "渲染内容结构 YAML 大纲",
    STRUCTURE_VIEWER_SOURCE,
  );
  const pageViewer = await buildViewerBundle(
    "发布页 Viewer",
    "渲染发布页文章预览",
    PAGE_VIEWER_SOURCE,
  );

  const positioningSkill = await buildSkillBundle(
    "定位评审 Skill",
    "检查核心定位是否清晰聚焦",
    "# Positioning Review\n\n确认受众、痛点、差异化价值三要素完整。\n",
  );
  const customReviewSkill = await buildSkillBundle(
    "项目定制复核 Skill",
    "项目级追加的合规与术语复核",
    "# Custom Review\n\n确认所有术语与品牌规范一致。\n",
  );

  const blueprintYaml = `title: 产品发布方案蓝图
summary: 从核心定位到内容结构再到发布页文案的三层渐进具象化方案
levels:
  - id: vision
    title: 核心定位
    goal: 明确目标受众、核心痛点与价值主张
  - id: structure
    title: 内容结构
    goal: 基于核心定位规划章节编排与信息层级
  - id: page
    title: 发布页文案
    goal: 基于内容结构产出可直接发布的完整文案
`;

  const blueprint = await buildCarBundle(
    {
      ".bundle.yaml": `title: "产品发布方案蓝图"\ndescription: "三层渐进造物示范蓝图"\nentry: blueprint.yaml\ntype: .bundle-type.yaml\n`,
      ".bundle-type.yaml": JSON.stringify(BLUEPRINT_BUNDLE_TYPE, null, 2),
      "blueprint.yaml": blueprintYaml,
      "overview.md":
        "# 产品发布方案蓝图\n\n本蓝图演示从核心定位（vision）→ 内容结构（structure）→ 发布页文案（page）的三层盖楼演进过程。\n",
      "levels/vision/instructions.md":
        "## 核心定位指引\n\n请与协作者对齐目标用户、核心场景与差异化价值，形成共识后再落定本层。\n",
      "levels/structure/instructions.md":
        "## 内容结构指引\n\n依据已落定的核心定位，定义信息层级、章节顺序与每节要点。\n",
      "levels/page/instructions.md":
        "## 发布页文案指引\n\n严格遵循内容结构，撰写可直接发布的完整文案。\n",
    },
    [
      {
        path: "levels/vision/sample",
        cid: visionSample.cid,
        blocks: visionSample.blocks,
      },
      {
        path: "levels/vision/viewer",
        cid: visionViewer.cid,
        blocks: visionViewer.blocks,
      },
      {
        path: "levels/vision/skills/positioning-review",
        cid: positioningSkill.cid,
        blocks: positioningSkill.blocks,
      },
      {
        path: "levels/structure/sample",
        cid: structureSample.cid,
        blocks: structureSample.blocks,
      },
      {
        path: "levels/structure/viewer",
        cid: structureViewer.cid,
        blocks: structureViewer.blocks,
      },
      {
        path: "levels/page/sample",
        cid: pageSample.cid,
        blocks: pageSample.blocks,
      },
      {
        path: "levels/page/viewer",
        cid: pageViewer.cid,
        blocks: pageViewer.blocks,
      },
    ],
  );

  // Content bundles for Craft levels
  const visionContentV1 = await buildMarkdownBundle(
    "Craft 协议核心定位",
    "第一版核心定位",
    "# Craft & Blueprint 核心定位\n\n- 受众：人机协作创作者与工程团队\n- 痛点：阶段状态与内容脱节、过早伪造成品\n- 价值：共识即入层 + Merkle 层壳硬链自动推导\n",
  );
  const visionContentV2 = await buildMarkdownBundle(
    "Craft 协议核心定位（修订版）",
    "更新后的核心定位，增加多蓝图演进能力",
    "# Craft & Blueprint 核心定位（修订版）\n\n- 受众：人机协作创作者与工程团队\n- 新增：支持蓝图升级与项目级 Overrides 隔离\n- 价值：共识即入层 + Merkle 层壳硬链自动推导\n",
  );
  const structureContent = await buildYamlBundle(
    "Craft 发布页结构",
    "基于第一版核心定位的章节大纲",
    "sections:\n  - hero: 像盖楼一样与 AI 协作创作\n  - principles: 共识即入层、极薄层壳、整壳硬链\n  - demo: 三种演进状态实景演示\n",
  );
  const pageContent = await buildMarkdownBundle(
    "Craft 发布页正文",
    "完整发布页文案",
    "# Craft & Blueprint：渐进具象化造物协议\n\n先对齐核心定位，再打磨结构，最后落定成品。\n\n任何时候回到下层修改思路，上层都会基于 Merkle CID 自动提示需要复核翻修。\n",
  );

  const visionShellV1 = await buildLevelShellCar({ content: visionContentV1 });
  const visionShellV2 = await buildLevelShellCar({ content: visionContentV2 });
  const structureShellFromV1 = await buildLevelShellCar({
    content: structureContent,
    baseShell: visionShellV1,
  });
  const pageShellFromStructure = await buildLevelShellCar({
    content: pageContent,
    baseShell: structureShellFromV1,
  });

  const craftLevel0 = await buildCarBundle(
    {
      ".bundle.yaml": `title: "Craft 示例（仅完成 Level 0）"\ndescription: "仅落定核心定位，上层尚未形成共识"\nentry: craft.yaml\ntype: .bundle-type.yaml\n`,
      ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE, null, 2),
      "craft.yaml": `title: Craft 示例（仅完成 Level 0）\nsummary: 仅落定核心定位层，结构与发布页尚未共识，自动沿用下层表达\n`,
    },
    [
      { path: "blueprint", cid: blueprint.cid, blocks: blueprint.blocks },
      {
        path: "levels/vision",
        cid: visionShellV1.cid,
        blocks: visionShellV1.blocks,
      },
    ],
  );

  const craftSynced = await buildCarBundle(
    {
      ".bundle.yaml": `title: "Craft 示例（全部同步 + Overrides）"\ndescription: "三层全部同步，并演示项目级 overrides 隔离"\nentry: craft.yaml\ntype: .bundle-type.yaml\n`,
      ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE, null, 2),
      "craft.yaml": `title: Craft 示例（全部同步 + Overrides）\nsummary: 三层逐级同步到位，并在项目级覆盖核心定位指引与技能\noverrides:\n  vision:\n    instructions: true\n    skills:\n      add:\n        - custom-review\n      remove:\n        - positioning-review\n`,
      "overrides/vision/instructions.md":
        "## 项目级核心定位指引（已覆盖）\n\n本项目特别强调：所有演示均可离线复现，不依赖外部网络服务。\n",
    },
    [
      { path: "blueprint", cid: blueprint.cid, blocks: blueprint.blocks },
      {
        path: "overrides/vision/skills/custom-review",
        cid: customReviewSkill.cid,
        blocks: customReviewSkill.blocks,
      },
      {
        path: "levels/vision",
        cid: visionShellV1.cid,
        blocks: visionShellV1.blocks,
      },
      {
        path: "levels/structure",
        cid: structureShellFromV1.cid,
        blocks: structureShellFromV1.blocks,
      },
      {
        path: "levels/page",
        cid: pageShellFromStructure.cid,
        blocks: pageShellFromStructure.blocks,
      },
    ],
  );

  const craftStale = await buildCarBundle(
    {
      ".bundle.yaml": `title: "Craft 示例（下层变更待翻修）"\ndescription: "核心定位已修订，内容结构层 base 落后需翻修"\nentry: craft.yaml\ntype: .bundle-type.yaml\n`,
      ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE, null, 2),
      "craft.yaml": `title: Craft 示例（下层变更待翻修）\nsummary: 底层核心定位已升级至修订版，结构层 base 仍指向旧壳，自动标为 stale\n`,
    },
    [
      { path: "blueprint", cid: blueprint.cid, blocks: blueprint.blocks },
      {
        path: "levels/vision",
        cid: visionShellV2.cid,
        blocks: visionShellV2.blocks,
      },
      {
        path: "levels/structure",
        cid: structureShellFromV1.cid,
        blocks: structureShellFromV1.blocks,
      },
      {
        path: "levels/page",
        cid: pageShellFromStructure.cid,
        blocks: pageShellFromStructure.blocks,
      },
    ],
  );

  return {
    blueprint,
    crafts: {
      level0: craftLevel0,
      synced: craftSynced,
      stale: craftStale,
    },
  };
}
