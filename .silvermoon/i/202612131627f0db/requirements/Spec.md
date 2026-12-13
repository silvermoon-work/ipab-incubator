# 需求规格：Agent-Native UML Studio（Phase 1）与 IPAB Open SDK rc.4 全仓升级

## 问题背景

在人机协作的软件架构与系统设计中，UML 状态图（State Diagram）与时序图（Sequence
Diagram）经常用于描述同一套业务系统的动态行为。然而传统绘图工具或纯文本图表工具存在显著断层：

1. **多图割裂、语义脱节**：状态图与时序图往往分别保存为独立文件，消息触发状态迁移、某时刻对象处于特定状态不变式等跨图逻辑依赖人工同步，修改一处极易导致另一张图过时。
2. **Agent 难以兼顾视觉与语义**：仅靠文本 DSL（如 Mermaid）缺乏画布交互与选中上下文，人类调整布局或框选某个元素时，AI
   Agent 无法直接感知「当前选中的图形元素对应哪段领域语义及其跨图影响面」。
3. **只读查看与可写编辑边界混杂**：此前仓库中的 Open SDK 应用基于
   `@ipab/open-sdk@0.1.0-rc.3` 构建，尚未拆分只读 Viewer 与可写 Editor
   两层契约，也不支持 `@ipab/mcp-apps-sdk@0.1.0-rc.1` 引入的 `resources/mcp`
   多文件静态资源托管（导致复杂 React 画布难以摆脱单文件内联包袱）。

因此，需要将本仓库统一升级至最新 IPAB RC 技术栈（`@ipab/open-sdk@0.1.0-rc.4`、
`@ipab/mcp-apps-sdk@0.1.0-rc.1`、`@ipab/cli@0.1.0-rc.22`），迁移既有 Open SDK
Bundle，并在该栈上实现 **Agent-Native UML Studio（Phase 1）**。

## 目标与预期结果

1. **全仓升级至最新 IPAB RC 栈并完成存量迁移**
   - 在根目录 `pnpm-workspace.yaml` 的 `catalog` 中将核心包升级至
     `@ipab/open-sdk@0.1.0-rc.4`、`@ipab/mcp-apps-sdk@0.1.0-rc.1`、
     `@ipab/cli@0.1.0-rc.22`（并同步维护必要的 `minimumReleaseAgeExclude`
     条目）。
   - 将既有 Open SDK Bundle（`bundles/bug-app` 与
     `bundles/weekly-draft-editor`）从
     `rc.3` 平滑迁移至 `rc.4` 的 `defineEditor` / `runEditor` / `bootEditorView`
     及 `resources/mcp` 托管契约，保证全仓既有能力与门禁不受破坏。

2. **单 Bundle 多图（Logic Backbone + Decoupled Views）数据模型**
   - 一个 UML 内容 Bundle（入口 `diagram.json`）内部维护一份共享的纯语义
     **Logic
     Backbone**（`entities`、`events`、`stateMachines`、`interactions`，以及跨图语义关联如
     `message.triggersTransition`、`stateInvariant.stateRef`），并挂载多个解耦的
     **Views**（`state` 视图与 `sequence`
     视图），各视图仅保存自身布局与展示元数据。
   - 语义修改在 Backbone 生效并即时反映到所有关联视图；拖拽、对齐、排序等布局操作仅更新目标视图的
     `layout`，不污染领域语义。

3. **两层 IPAB App Bundles 与共享核心包**
   - 新增私有工作区核心包 `packages/uml-core`，封装 Schema/校验、Backbone
     领域模型、布局引擎、交互式双画布 UI、SVG 导出器、Mermaid 双向互操作与选中上下文映射。
   - 构建 `bundles/uml-viewer`（基于 `@ipab/open-sdk/viewer` 与
     `@ipab/open-sdk/viewer/view` 的严格只读查看器）与
     `bundles/uml-editor`（基于
     `@ipab/open-sdk/editor` 与 `@ipab/open-sdk/editor/view`
     的可写编辑器），均采用
     Vite 多文件构建至 `resources/mcp/` 并通过 `assetEntry` 由 Daemon 在
     `/ui/r/<assetsBundleCid>/` 下离线托管。

4. **交互式双画布与选区到 Backbone 上下文映射**
   - **State Diagram 画布**（`@xyflow/react` + `elkjs`）：支持初始态、普通态（含
     `entry`/`do`/`exit`
     分区）、终态、条件分支（`choice`）、复合状态（`composite`）、迁移边（`trigger [guard] / action`）与自环边；编辑模式下支持节点拖拽、手柄连线、对齐与一键自动布局。
   - **Sequence Diagram 画布**（交互式 React
     SVG 组件）：支持参与者/角色（Actor）、生命线、自动激活条、6 类消息（同步/异步/返回/创建/销毁/自调用）、组合片段（`alt`/`opt`/`loop`/`par`）、状态不变式与注释；编辑模式下支持参与者与消息顺序调整及属性编辑。
   - **选中态上下文同步**：在任一画布点击任意元素，均通过
     `runtime.scheduleModelContext(...)` 向宿主 AI
     Agent 推送结构化上下文（`selection` + `semanticSlice` +
     `crossViewLinks`），支持从跨图链接一键跳转至另一视图中的关联元素。

5. **确定性 SVG 导出与 Mermaid 双向互操作**
   - 纯 TypeScript 确定性
     **SVG 导出**（零 DOM 依赖，Node/浏览器双端一致），同时支持整图导出与按
     `elementIds` 裁剪的局部子图导出，为 Phase
     2 的 Agent 视觉读图打下直接复用基础。
   - **Mermaid 双向导入/导出**：支持 `stateDiagram-v2` 与 `sequenceDiagram`
     的解析导入（合并至 Backbone 并生成/更新 View）及确定性导出。

6. **本地 `local` Swarm 部署与真实端到端验证**
   - 构建 `bundles/uml-viewer/dist/app.car`、`bundles/uml-editor/dist/app.car`
     以及一份丰富的多图示例 UML Bundle（如「订单结账系统 / Order Checkout
     System」，在同一
     Backbone 上关联订单生命周期状态图与结账支付时序图）。
   - 将两个 App Bundle 与示例内容 Bundle 发布至 `local`
     Swarm、注册 Viewer/Editor
     Binding，并通过本地 Daemon 实际打开验证查看与编辑闭环。

## 范围与非目标

### 包含范围

- `pnpm-workspace.yaml` 目录与 `catalog` 升级（新增 `packages/*`，升级 IPAB
  RC 栈并引入 `@xyflow/react`、`elkjs`）；
- `bundles/bug-app` 与 `bundles/weekly-draft-editor` 的 `rc.3 → rc.4`
  完整代码、构建脚本与测试迁移；
- `packages/uml-core`、`bundles/uml-viewer`、`bundles/uml-editor`
  的完整源码、Schema、构建管线、多图示例 Bundle 与自动化测试；
- 根级工程配置联动更新（`package.json`、`turbo.json`、`eslint.config.js`、`README.md`
  等直接受影响文档）；
- 本地 `local` Swarm 发布、Binding 注册与端到端打开验收。

### 明确非目标（Phase 1 不包含）

- **暂不实现 Agent PNG 读图工具**：`render_view_snapshot` 返回 MCP `image`
  内容块的能力延后至 Phase 2（待 `@ipab/open-sdk` 原生支持 `image`
  内容块后接入）；Phase
  1 仅交付纯 TypeScript 确定性 SVG 导出（含局部子图裁剪）作为其前置底座。
- **暂不扩展其他 UML 图种**：Class、Component、Deployment、Activity、Use Case
  等图种延后至 Phase 2+。
- **不修改 `ipab`
  核心仓库**，不跨仓库引用核心源码路径，不向 npm 公共仓库发布任何包。
- 不实现远程多人实时协同编辑或云端鉴权服务。

## 验收标准

1. **升级与存量迁移**：
   - `pnpm-workspace.yaml` 已锁定 `@ipab/open-sdk@0.1.0-rc.4`、
     `@ipab/mcp-apps-sdk@0.1.0-rc.1`、`@ipab/cli@0.1.0-rc.22`；
   - `bundles/bug-app` 与 `bundles/weekly-draft-editor` 均使用 `rc.4`
     `defineEditor`/`runEditor`/`bootEditorView`
     构建并通过全部单元测试与集成测试。
2. **协议、模型与双层 App 边界**：
   - 单个 UML Content Bundle（`diagram.json`）可同时承载共享 Logic Backbone
     与至少 State + Sequence 两类视图，并准确校验跨图语义引用；
   - `bundles/uml-viewer` 严格只读（MCP 工具集中绝不出现写 Operators、`save`
     或草稿恢复工具）；
   - `bundles/uml-editor` 完整支持串行 Operators、`save`（Checkpoint /
     CAS 写回）与 `close`。
3. **画布、上下文与互操作**：
   - State Diagram 与 Sequence Diagram 画布均可交互渲染与切换；点击元素会向
     `runtime.scheduleModelContext(...)` 推送含 `selection`、`semanticSlice` 与
     `crossViewLinks` 的结构化上下文；
   - 纯 TS SVG 导出器支持整图与 `elementIds` 局部子图确定性导出；Mermaid
     `stateDiagram-v2` 与 `sequenceDiagram`
     支持双向导入/导出且往返保持核心语义。
4. **工程质量与部署闭环**：
   - 根目录 `pnpm check` 与 `pnpm test-coverage`（各包
     `branches`/`functions`/`lines`/`statements` 均 ≥ 90%）全部通过；
   - `uml-viewer`、`uml-editor` 与多图示例 UML Bundle 成功发布至 `local`
     Swarm、注册 Binding，并通过本地 Daemon 经 `/ui/r/<assetsBundleCid>/`
     正常打开渲染。
