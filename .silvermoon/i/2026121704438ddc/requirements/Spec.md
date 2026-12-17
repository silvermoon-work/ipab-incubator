# 需求规格：Tower Workbench 悬浮极简重构与 Blueprint 独立 Bundle / Editor 化

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）

## 问题背景

1. **现有 `@ipab/tower-app` v2 界面壳层过重，严重挤压交付物画布**：
   当前工作台同时常驻「顶部栏 + 状态横幅 + 固定左侧倒塔脊柱 + 右侧交付物/规则 Tab
   栏 + 常驻重估面板」五层框架壳子，加上内嵌子 App 自身的顶部工具栏，形成明显的视觉套娃。真正需要被审阅与编辑的交付物画布被压缩在狭小视口中，还被迫引入“普通/聚焦”双模式来缓解空间不足，造成心智沉重与模式割裂。
2. **内容面与控制面编辑心智割裂**：
   v2 虽已将交付物彻底开放为通过 `ipab.embed/v1` 内嵌的外部 IPAB Content
   Bundle，却仍将 Blueprint 编辑硬编码在 `tower-app` 内部的 `RulePane`
   表单中。这不仅让 `tower-app` 保留了厚重的表单 UI，也导致 Blueprint
   无法作为独立的 IPAB Content Bundle 被单独编辑、沉淀、版本化与跨项目复用。
3. **保存链路割裂，存在额外心智负担**：
   当 Director 在内嵌子 App 中完成编辑并保存生成新的内容 Bundle CID
   后，新版本回流至 `tower-app`
   仍需用户再手动点击一次父包的保存按钮才能落盘，容易遗漏提交或产生“已保存但父项目未持久化”的错觉；同时常驻状态横幅长期占据版面却多为低频反馈。

## 核心目标与预期结果

### 1. 全屏画布优先，消除壳层与双模式割裂

- **100% 视口直面内容**：工作台视口全屏呈现当前选中的层交付物或 Blueprint
  编辑界面，彻底移除常驻顶栏、常驻状态横幅、固定左侧脊柱、交付物/规则双 Tab
  切换栏，以及“普通模式 / 聚焦预览模式”的双模式割裂。
- **默认收起导航**：打开 Tower
  工作台时默认收起导航菜单，让 Director 第一时间直面当前焦点内容本身。

### 2. 立体可拖动 Floating Capsule（悬浮胶囊）

- **唯一常驻控件**：全屏画布之上仅保留一枚悬浮胶囊作为唯一常驻导航入口。
- **自由拖动与防 iframe 冲突**：
  - 支持在画布可视区域内任意拖动并约束在视口安全边界内，确保永不与内嵌子
    App 自身工具栏发生位置冲突；
  - 拖动过程中启用透明全屏事件遮罩，彻底防止底层 iframe 吞掉指针事件导致拖拽卡顿或脱手。
- **一眼可读的状态编码**：
  - 胶囊文字直观标示当前焦点（例如 `L2 · 系统架构`、`Blueprint · 塔结构`）；
  - 胶囊主色/状态指示灯直接映射当前层共识状态（已共识 / 待确认 / 待重估 /
    缺失 / 异常）。
- **鲜明的立体悬浮质感**：通过多层柔和投影、磨砂玻璃背景、细腻高光描边以及悬停/拖拽时的微浮起动效，让用户一眼清晰感知胶囊与展开面板“飘在背后交付物画布之上”，与底层内容形成明确的空间层次区分。

### 3. 单一 Floating Menu（方案 B）

- **单一立体悬浮面板**：点击悬浮胶囊后，在胶囊附近自动避让视口边缘展开单一立体悬浮面板；点击画布空白处、按下
  `Esc` 键或再次点击胶囊即收起。不额外滑出侧边抽屉，保持交互模型极简收敛。
- **简洁三 Tab 收纳全部控塔能力**：
  - **「塔导航」**：提供 `Blueprint · 塔结构`
    入口、严格线性的塔层列表（直观展示层序、名称、共识水位与状态灯），以及删层后保留的「历史 / 未归属产物」折叠区（支持查看与一键挂回）；
  - **「共识与意见」**：展示当前层归约状态、重估信号（如 `prompt_changed` /
    `base_changed` / 未解决意见）、`base` 跨层血缘、Supervisor
    重估建议、只追加共识历史时间线，并提供确认共识、留意见、解决意见与手动绑定
    CID 等操作；
  - **「会话」**：收纳刷新检视、关闭会话等极简会话级操作。
- **语言与文案统一**：全界面统一使用中文，按钮与标签文案简短直观，不混用冗长术语或中英夹杂。

### 4. 控制面同构：Blueprint 成为独立 Content Bundle 与独立 Open App

- **新建 `@ipab/blueprint-editor` 工作区包（`bundles/blueprint-editor/`）**：
  - 定义独立的 `blueprint` Content Bundle Schema（全 YAML 格式），支持作为一等
    IPAB 内容制品被独立打开、编辑、版本化与跨项目共享复用；
  - 实现独立的 Open App（MCP App），既可在 IPAB 中单独启动编辑任意 Blueprint
    Bundle，也可由 `tower-app` 通过 `ipab.embed/v1` 全屏内嵌渲染。
- **全屏同构编辑体验**：
  - 在 `tower-app` 的「塔导航」中点击「Blueprint / 塔结构」，主画布即通过
    `ipab.embed/v1` 全屏加载 `@ipab/blueprint-editor`；
  - 支持增删层、调整线性层序、编辑期望精确 Schema
    CID（或留空为开放层）、类型标签（`typeLabel`）、三档向下闭合共识水位、嵌入提示（`embed`）与多行
    Prompt；
  - 当宿主未将 `tower-app` 加入 `session.embed`
    白名单或目标 App 不可用时，工作台与 Blueprint 入口均优雅降级为可读的结构摘要与独立打开指引，绝不白屏。
- **`tower-project` 干净对称的数据模型**：
  - 不为未发布接口保留旧版兼容层，将 `tower-project`
    演进为干净无历史包袱的对称结构；
  - Blueprint 与 `deliverables/<layerId>/`
    完全对称地作为项目内的独立 Content Bundle 槽位管理（基于 CAS
    内联历史版本槽位，保留演进轨迹）；
  - 保留正交归约能力：删层后原交付物孤儿产物袋与共识历史完整封存不丢失；修改
    Blueprint 的 Prompt、层序、期望 Schema 或增删层保存回流后，立即触发全塔实时
    State Reducing。

### 5. 自动联动保存与轻量 Toast 反馈

- **子 App 保存自动联动父包落盘**：当内嵌子 App（任一层交付物 Editor 或
  Blueprint Editor）完成保存并产生新 Content Bundle CID 回流父包后，`tower-app`
  **自动联动触发 `save()`**，原子落盘生成新的父包 Checkpoint
  CID，消除“子包存完父包还要再点一次保存”的割裂感。
- **浮层原子操作即改即存**：悬浮面板内的所有单步原子操作（确认共识、提交意见、解决意见、绑定
  CID、将历史未归属产物挂回指定层等）在状态更新成功后同样自动触发保存。
- **轻量悬浮 Toast 替代常驻横幅**：
  - 移除顶部常驻状态横幅，改为不占版面的极轻量悬浮 Toast；
  - 成功类反馈（如“已自动保存”）2–3 秒自动淡出；
  - 错误或并发保存冲突类反馈常驻显示、支持手动关闭，并提供清晰的「重试保存」操作。

### 6. Supervisor MCP Server 协同升级

- 适配对称的独立 Blueprint Bundle 存储结构与最新 `tower-project`
  模型，保持并精简 Supervisor MCP 工具集，继续严格遵守“未经 Director
  授权不得主动改塔”的控制面纪律。
- 升级 `get_focus_context` 与
  `set_focus`，使其能够准确表达并切换当前焦点究竟位于「某具体交付物层（含层
  ID、Schema CID、当前 Bundle CID）」还是「Blueprint（含当前 Blueprint Bundle
  CID）」，保持人机协同视角一致。

## 范围与非目标

### 本次范围

- 新建 `bundles/blueprint-editor/`（`@ipab/blueprint-editor`）：独立 Blueprint
  Content Bundle Schema 定义、YAML 编解码、独立/内嵌双用编辑器 Web UI、MCP
  App 服务端与构建产物（`dist/app.car` 及示例 Blueprint CAR）。
- 重构 `bundles/tower-app/`（`@ipab/tower-app`）：
  - 移除硬编码的 `RulePane` 与五层重壳，落地全屏画布 + 立体可拖动 Floating
    Capsule + 单一三 Tab Floating Menu + 轻量 Toast；
  - 演进 `tower-project` 对称槽位模型、State Reducer 与自动联动保存闭环；
  - 升级 Supervisor MCP Server 工具与焦点上下文同步；
  - 重建示例 CAR 资产（覆盖三层异构交付物 + 独立 Blueprint Bundle 内联及内联
    `@ipab/blueprint-editor`）。
- 完整测试与门禁：新增并更新单元测试与组件交互测试，确保全仓 `pnpm check`
  通过。
- 真实环境验收：在本地 `local` Swarm 导入构建产物并完成 MCP
  Apps 真实端到端验收。

### 非目标（明确排除）

- **不做 Stakeholder 演示模式或单层产物导出分发**：面向甲方的展示态与单层分发机制留待后续结合部署站统一设计。
- **不向后兼容未发布的旧版 `tower-project`
  v2 结构**：旧版未对外发布，本次直接采用干净对称的新结构，不增加历史迁移或双格式兼容代码。
- **不修改 `D:\Code\ipab` 核心仓库**：完全基于现有已发布 IPAB SDK / CLI /
  Daemon 能力实现。
- **不触碰无关工作区或未跟踪包**：改动严格限定在本次目标包、必要的根工作区配置与对应文档内。

## 验收标准

1. **全屏画布与立体悬浮视觉分层**：
   - 打开工作台默认收起菜单，100% 视口直接展示当前层交付物或 Blueprint，界面不再出现顶部栏、常驻状态横幅、固定左侧脊柱、交付物/规则双
     Tab 及“普通/聚焦”模式切换；
   - 悬浮胶囊与展开后的单一面板具备清晰的多层投影、磨砂玻璃与高光描边立体质感，一眼可区分于底层画布；全界面按钮文案简短且统一使用中文。
2. **悬浮胶囊自由拖动与防 iframe 冲突**：
   - 胶囊可在视口内自由拖拽并自动限制在边界内，拖动经过内嵌 iframe 区域时流畅不丢事件、不卡顿，且不会遮挡或干扰子 App 内部工具栏；
   - 胶囊文字与状态色随当前所在层（交付物层或 Blueprint）及共识状态实时准确更新。
3. **单一 Floating Menu 交互闭环**：
   - 点击胶囊在附近自动避让视口边缘展开单一悬浮面板，点击画布空白处、按
     `Esc` 或再次点击胶囊均可可靠收起，无额外侧边抽屉弹出；
   - 「塔导航」「共识与意见」「会话」三个 Tab 完整覆盖切层、进 Blueprint、挂回历史孤儿产物、查看重估信号与
     `base`
     血缘、查看共识时间线、确认共识、留意见/解决意见、绑定 CID、刷新与关闭会话等全部操作。
4. **Blueprint 独立 Bundle 与 `@ipab/blueprint-editor` 双用**：
   - `@ipab/blueprint-editor` 可作为独立 Open App 直接打开并编辑一个独立的
     Blueprint Content Bundle（YAML），保存后生成新的独立 Blueprint Bundle CID；
   - 在 `tower-app` 中切换至 `Blueprint · 塔结构` 时，主画布通过
     `ipab.embed/v1` 全屏内嵌该编辑器，完整支持增删层、调序、期望 Schema
     CID（含开放层）、类型标签、共识水位、嵌入提示与多行 Prompt 编辑；
   - 未加入 `session.embed`
     白名单时优雅降级显示结构化只读摘要与独立打开指引，不白屏、不阻塞控塔。
5. **对称槽位模型与实时 State Reducing**：
   - `tower-project`
     以对称方式内联保存 Blueprint 与各层交付物的历史版本槽位（CAS
     内联），不含旧版 v2 兼容代码；
   - 修改 Blueprint 的 Prompt、层序、期望 Schema、共识水位或增删层，以及更新下层交付物后，Reducer
     立即实时算出正确的重估信号与各层共识状态；删除层后原交付物与共识历史仍完整保存在未归属产物区并可挂回。
6. **自动联动保存与 Toast 反馈**：
   - 在内嵌交付物子 App 或内嵌 Blueprint
     Editor 中保存产生新 CID 回流后，`tower-app`
     自动触发 `save()` 并落盘新的父包 Checkpoint CID，无需用户二次手动点击保存；
   - 在悬浮面板执行确认共识、留意见、解决意见、绑定 CID、挂回未归属产物等单步操作后同样自动保存；
   - 成功 Toast 在 2–3 秒内自动淡出；错误或保存冲突 Toast 常驻显示，支持手动关闭并提供「重试保存」动作。
7. **Supervisor MCP Server 协同一致**：
   - Supervisor
     MCP 工具适配新对称 Blueprint 结构，读写交付物、提交重估建议与授权控塔行为符合预期；
   - `get_focus_context` 与 `set_focus`
     能准确返回与切换「具体交付物层」及「Blueprint」两类焦点。
8. **工程门禁、示例资产与本地 Swarm 真实验收**：
   - 示例 CAR 已按新模型重建（包含三层异构交付物与独立 Blueprint Bundle 内联）；
   - 新增/更新的单元测试与组件测试全部通过，且全仓 `pnpm check` 零错误通过；
   - 在本地 `local` Swarm 完成导入与 MCP
     Apps 真实端到端打开、编辑、联动保存与控塔验收。
