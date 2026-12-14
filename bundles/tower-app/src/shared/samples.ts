import {
  hashDeliverableContent,
  hashLayerPrompt,
  type BlueprintLayer,
  type LayerDeliverable,
  type SlidesDeck,
  type TowerModel,
} from "./model.js";

const SAMPLE_TIME = "2026-12-14T10:00:00.000Z";

const L1_PROMPT = `提炼本次演讲的核心主张、目标受众、痛点场景与核心收益。
要求：
1. 明确受众角色（FDE、独立开发者、AI 落地负责人）；
2. 用不超过 300 字讲清楚“为什么需要共识之塔”；
3. 列出 3 条观众离场后必须记住的核心结论。`;

const L2_PROMPT = `基于 L1 的定位文档，输出 6 页逐页叙事大纲（Markdown）。
要求：
1. 每页写明页标题、叙事目标、核心论点与预计版式；
2. 控制单页信息密度，避免把 2 个观点挤在同一页；
3. 第 4 页必须完整呈现四角色与三档共识水位。`;

const L3_PROMPT = `严格依据 L2 的逐页叙事大纲生成交互式 Slides JSON（符合 SlidesDeck 契约）。
要求：
1. 共 6 页，覆盖 cover / bullets / two-column / metrics / quote 等多样版式；
2. 每页正文精炼上屏，补充演讲者备注（notes）方便现场发挥；
3. 风格选择 ivory 或 slate，保持克制与高对比度。`;

const L1_CONTENT = `# 演讲定位：用「共识之塔」驾驭 AI 时代的数字制品交付

## 目标受众
- 深入客户现场的 **FDE（Forward Deployed Engineer）**
- 面向特定客户定制交付应用、文档与 Slides 的 **独立开发者**

## 核心痛点
当 AI Agent 接管了大部分执行工作后，交付瓶颈不再是“写得不够快”，而是：
1. **共识漂移**：底层前提改了，上层产物还在沿用过期假设；
2. **流程僵化**：固定阶段模板锁死项目，没法按客户画像动态剪裁；
3. **沟通割裂**：甲方不想看工程状态机，执行 Agent 不需要背全局心智。

## 观众带走的 3 条结论
- **双边封装**：塔只架在 Director（控塔）与 Supervisor（守塔）之间；
- **向下闭合水位**：按层灵活设定 \`Supervisor / Director / Stakeholder\` 三档共识；
- **正交 State Reducing**：改塔、增删层、改 Prompt 都能被精准归约为最小必要重估动作。`;

const L2_CONTENT = `# 6 页逐页叙事大纲

## Slide 1 · 封面（cover）
- **标题**：共识之塔（Tower of Consensus）
- **副标题**：面向 AI 时代 Digital Artifacts 交付的元方法论与 Director 工作台
- **叙事目标**：建立“自抽象到具体逐层盖楼”的核心隐喻。

## Slide 2 · 痛点拆解（bullets）
- **标题**：AI 执行提速 10 倍后，为什么交付仍然失控？
- **要点**：需求模糊、跨层返工、角色边界不清、甲方被迫直面工程细节。

## Slide 3 · 双边封装与四角色（two-column）
- **左栏（人的一侧）**：Stakeholder（价值裁判，被调用）与 Director（价值探查，操控塔）。
- **右栏（Agent 一侧）**：Supervisor（遵循塔推进迭代）与 Worker（单次上下文执行）。

## Slide 4 · 三档共识水位与正交归约（metrics）
- **核心指标卡片**：4 个职能角色 · 3 档向下闭合水位 · 4 项单层共识前置条件 · 0 并行分支心智负担。

## Slide 5 · Director 工作台演示（two-column）
- **左栏**：倒塔脊柱 + 两面检视（交付物面 / 规则面），3 秒看清卡点与重估信号。
- **右栏**：聚焦模式直接面对内嵌预览页，与 Supervisor 共享同一页焦点上下文。

## Slide 6 · 收束金句（quote）
- **金句**：塔是 Director 的方向盘，也是 Supervisor 的规则来源。`;

const L3_SLIDES: SlidesDeck = {
  title: "共识之塔：面向 AI 时代的数字制品交付",
  subtitle: "元方法论与 Director 工作台实战",
  theme: "ivory",
  slides: [
    {
      id: "s1-cover",
      layout: "cover",
      kicker: "TOWER OF CONSENSUS · META-METHODOLOGY",
      title: "共识之塔",
      subtitle:
        "面向 AI 时代 Digital Artifacts 交付的元方法论与 Director 工作台",
      notes:
        "开场 30 秒：我们从软件工程实践一路收敛到通用的制品交付模型——无论交付的是软件、方案文档还是眼前的这份 Slides，本质都是逐层建立共识。",
    },
    {
      id: "s2-pain",
      layout: "bullets",
      kicker: "01 · 为什么需要新方法论",
      title: "AI 执行提速 10 倍后，为什么交付仍然失控？",
      subtitle: "瓶颈已经从「产出速度」转移到了「跨层共识的维护成本」",
      bullets: [
        "底层前提一改，上层大纲与成品静默过期，返工靠人肉记忆追踪",
        "固定工作流模板锁死项目，无法针对不同客户画像动态增删环节",
        "甲方（Stakeholder）被迫面对工程细节，执行 Agent 被全局状态淹没",
        "Director 缺少一个能「一眼观塔、随时调塔、精准看波及面」的控制面",
      ],
      notes:
        "重点讲第一条：我们在真实客户落地时，最痛的不是 Agent 写不出来，而是聊完第三轮客户改了一个前提，上面四份材料不知道哪些还算数。",
    },
    {
      id: "s3-roles",
      layout: "two-column",
      kicker: "02 · 四角色模型与双边封装",
      title: "塔只存在于 Director 与 Supervisor 之间",
      subtitle: "向上封装 Stakeholder，向下封装 Worker，职责边界清晰干净",
      columns: [
        {
          heading: "人的一侧（价值与控塔）",
          points: [
            "Stakeholder：最终买单者与价值裁判，不感知塔，只在关键层被调用",
            "Director：深入现场望闻问切，操控塔的结构、规则与共识水位",
            "个人创作时，一人可兼任 Stakeholder 与 Director，先自用跑通闭环",
          ],
        },
        {
          heading: "Agent 一侧（守塔与执行）",
          points: [
            "Supervisor：遵循当前 Blueprint 推进状态归约、验收与重估",
            "Worker：AI Subagent 或人类协作者，只聚焦单次任务上下文",
            "硬纪律：未经 Director 授权，Supervisor 绝不擅自修改塔的结构",
          ],
        },
      ],
      notes:
        "强调「职能角色」而非写死身份：Worker 甚至可以是外包插画师或现场勘察人员。",
    },
    {
      id: "s4-reducer",
      layout: "metrics",
      kicker: "03 · 核心机制",
      title: "向下闭合水位 × 正交 State Reducing",
      subtitle: "Blueprint 与 Deliverables 彻底解耦，中途变塔无损归约",
      metrics: [
        {
          label: "线性主脊",
          value: "1 条线",
          note: "无并行层、无分支，把 Director 控塔心智降到最低",
        },
        {
          label: "共识水位",
          value: "3 档闭合",
          note: "Supervisor < Director < Stakeholder 逐级向下闭合",
        },
        {
          label: "前置条件",
          value: "4 项归约",
          note: "内容存在 · 类型合规 · 前提未失效 · 水位达标",
        },
        {
          label: "重估信号",
          value: "2 类联动",
          note: "Prompt 变更与下层 base 引用更新精准亮灯",
        },
      ],
      notes:
        "举例说明：删层不丢旧 Deliverables；调高水位不触发重做，只需 Director 补一次确认。",
    },
    {
      id: "s5-workbench",
      layout: "two-column",
      kicker: "04 · Director 工作台体验",
      title: "一个 Project Bundle，双端实时共享真相",
      subtitle:
        "基于 IPAB Open SDK：Web UI 面向 Director，MCP Tools 面向 Supervisor",
      columns: [
        {
          heading: "日常巡塔与控塔",
          points: [
            "左栏自上而下倒塔脊柱：3 秒扫清每层水位与重估原因",
            "右栏两面检视：交付物面自带归约与 base 血缘，规则面专心调塔",
            "关键节点一键 Checkpoint，固化不可变 Project Bundle CID",
          ],
        },
        {
          heading: "聚焦预览与协同",
          points: [
            "一键聚焦当前层内嵌预览（如眼前的 Slides 舞台），隐去工程壳",
            "聚焦态与当前页码同步至 MCP 上下文，口头指代即改即看",
            "天然延展至面向甲方的价值确认视图与代理落账",
          ],
        },
      ],
      notes:
        "可以在现场直接点一下顶部「聚焦预览」，展示左栏收起后如何直接翻页并同步页码给 Supervisor。",
    },
    {
      id: "s6-closing",
      layout: "quote",
      kicker: "05 · 总结",
      title: "把方向盘交回给人类导演",
      quote: {
        text: "塔是 Director 的操纵对象（控制面），也是 Supervisor 的规则来源（执行面）。",
        attribution: "Tower of Consensus · 元方法论核心公理",
      },
      notes:
        "收尾互动：现在就可以在工作台里试着修改 L1 定位或 L3 的 Prompt，亲眼看一次跨层重估归约如何实时发生。",
    },
  ],
};

function makeBaseLayers(): BlueprintLayer[] {
  return [
    {
      id: "idea-brief",
      name: "想法与受众定位",
      deliverableType: "markdown",
      prompt: L1_PROMPT,
      consensusLevel: "director",
    },
    {
      id: "story-outline",
      name: "逐页叙事大纲",
      deliverableType: "markdown",
      prompt: L2_PROMPT,
      consensusLevel: "director",
    },
    {
      id: "deck-slides",
      name: "演示文稿 Slides",
      deliverableType: "slides",
      prompt: L3_PROMPT,
      consensusLevel: "director",
    },
  ];
}

export function createSlidesTowerDemo(): TowerModel {
  const layers = makeBaseLayers();
  const [l1, l2, l3] = layers as [
    BlueprintLayer,
    BlueprintLayer,
    BlueprintLayer,
  ];

  const d1: LayerDeliverable = {
    kind: "tower-deliverable",
    version: 1,
    layerId: l1.id,
    deliverableType: "markdown",
    title: "演讲定位与受众定义",
    content: L1_CONTENT,
    baseRefs: {},
    updatedAt: SAMPLE_TIME,
    updatedBy: "director",
  };
  const d1Hash = hashDeliverableContent(d1);

  const d2: LayerDeliverable = {
    kind: "tower-deliverable",
    version: 1,
    layerId: l2.id,
    deliverableType: "markdown",
    title: "6 页叙事大纲",
    content: L2_CONTENT,
    baseRefs: { [l1.id]: d1Hash },
    updatedAt: SAMPLE_TIME,
    updatedBy: "supervisor",
  };
  const d2Hash = hashDeliverableContent(d2);

  const d3: LayerDeliverable = {
    kind: "tower-deliverable",
    version: 1,
    layerId: l3.id,
    deliverableType: "slides",
    title: "共识之塔演讲 Slides（6 页）",
    content: `${JSON.stringify(L3_SLIDES, null, 2)}\n`,
    baseRefs: { [l1.id]: d1Hash, [l2.id]: d2Hash },
    updatedAt: SAMPLE_TIME,
    updatedBy: "supervisor",
  };
  const d3Hash = hashDeliverableContent(d3);

  return {
    project: {
      kind: "tower-project",
      version: 1,
      title: "《共识之塔》主题演讲 Slides",
      description:
        "3 层线性 Slides 交付示范项目：L1/L2 已达成 Director 共识，L3 交互式演示文稿已通过 Supervisor 验收，等待 Director 审阅确认。",
      blueprintPath: "blueprint/blueprint.json",
      state: {
        consensus: {
          [l1.id]: {
            achievedLevel: "director",
            deliverableHash: d1Hash,
            promptHash: hashLayerPrompt(l1),
            promptSnapshot: l1.prompt,
            baseSnapshots: {},
            confirmedAt: SAMPLE_TIME,
            confirmedBy: "director",
          },
          [l2.id]: {
            achievedLevel: "director",
            deliverableHash: d2Hash,
            promptHash: hashLayerPrompt(l2),
            promptSnapshot: l2.prompt,
            baseSnapshots: { [l1.id]: d1Hash },
            confirmedAt: SAMPLE_TIME,
            confirmedBy: "director",
          },
          [l3.id]: {
            achievedLevel: "supervisor",
            deliverableHash: d3Hash,
            promptHash: hashLayerPrompt(l3),
            promptSnapshot: l3.prompt,
            baseSnapshots: { [l1.id]: d1Hash, [l2.id]: d2Hash },
            confirmedAt: SAMPLE_TIME,
            confirmedBy: "supervisor",
            note: "已核对 6 页结构与 L2 大纲一致，版式与演讲备注完整。",
          },
        },
        feedback: [],
        evaluations: {},
        focus: {
          layerId: l3.id,
          pane: "deliverable",
          focusMode: false,
          slideIndex: 0,
        },
      },
    },
    blueprint: {
      kind: "tower-blueprint",
      version: 1,
      title: "Slides 交付标准三层塔",
      description: "想法定位 → 逐页叙事大纲 → 交互式 Slides 成品",
      layers,
    },
    deliverables: {
      [l1.id]: d1,
      [l2.id]: d2,
      [l3.id]: d3,
    },
  };
}

export function createSlidesTowerReevalDemo(): TowerModel {
  const model = createSlidesTowerDemo();
  const [l1, l2, l3] = model.blueprint.layers as [
    BlueprintLayer,
    BlueprintLayer,
    BlueprintLayer,
  ];
  const d1 = model.deliverables[l1.id]!;
  const d3 = model.deliverables[l3.id]!;

  // Update L1 content (triggers base_changed on L2 and L3) and confirm L1 again
  const updatedD1: LayerDeliverable = {
    ...d1,
    content: `${d1.content}\n\n## 新增演示约束\n- 现场演示时长压缩至 **12 分钟**，需在第 5 页明确强调“单人自用 MVP 优先于复杂企业流程”。`,
    updatedAt: "2026-12-14T11:30:00.000Z",
    updatedBy: "director",
  };
  const updatedD1Hash = hashDeliverableContent(updatedD1);

  // Update L3 prompt (triggers prompt_changed on L3 in addition to base_changed)
  const updatedL3Prompt = `${l3.prompt}\n4. 控制整体演示节奏在 12 分钟内，每页备注标注预计讲解时间。`;

  const updatedL3: BlueprintLayer = {
    ...l3,
    prompt: updatedL3Prompt,
  };

  return {
    project: {
      ...model.project,
      title: "《共识之塔》主题演讲 Slides（重估演练）",
      description:
        "模拟 L1 新增「12 分钟演示约束」且 L3 Prompt 调整后的跨层重估状态，可直观体验下层联动与 Supervisor 重估建议。",
      state: {
        ...model.project.state,
        consensus: {
          ...model.project.state.consensus,
          [l1.id]: {
            achievedLevel: "director",
            deliverableHash: updatedD1Hash,
            promptHash: hashLayerPrompt(l1),
            promptSnapshot: l1.prompt,
            baseSnapshots: {},
            confirmedAt: "2026-12-14T11:31:00.000Z",
            confirmedBy: "director",
          },
        },
        evaluations: {
          [l2.id]: {
            recommendation: "reconfirm",
            summary:
              "已核对 L1 新增的 12 分钟约束：当前 L2 的 6 页大纲结构恰好适配 12 分钟（每页约 2 分钟），无需重写大纲，建议 Director 直接重确认。",
            evaluatedAt: "2026-12-14T11:33:00.000Z",
            deliverableHash: hashDeliverableContent(model.deliverables[l2.id]!),
            promptHash: hashLayerPrompt(l2),
          },
          [l3.id]: {
            recommendation: "revise",
            summary:
              "L3 的 Prompt 新增了「每页备注标注预计讲解时间」要求，且第 5 页尚未体现单人自用 MVP 约束，建议修订 Slides 后再确认。",
            evaluatedAt: "2026-12-14T11:34:00.000Z",
            deliverableHash: hashDeliverableContent(d3),
            promptHash: hashLayerPrompt(updatedL3),
          },
        },
        focus: {
          layerId: l2.id,
          pane: "deliverable",
          focusMode: false,
          slideIndex: 0,
        },
        lastBlueprintChange: {
          actor: "supervisor_authorized",
          summary:
            "经 Director 授权，在 L3 Prompt 补充 12 分钟讲解节奏与备注计时要求",
          at: "2026-12-14T11:32:00.000Z",
        },
      },
    },
    blueprint: {
      ...model.blueprint,
      layers: [l1, l2, updatedL3],
    },
    deliverables: {
      ...model.deliverables,
      [l1.id]: updatedD1,
    },
  };
}
