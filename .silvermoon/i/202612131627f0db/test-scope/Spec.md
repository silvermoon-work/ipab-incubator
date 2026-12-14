# 测试范围：Agent-Native UML Studio（Phase 1）与 Open SDK rc.4 升级

本文档按「实现测试（自动化）」与「部署测试（端到端／手工）」两个顶层分类，以 BDD 树形结构列出计划覆盖的全部测试场景与用例，对应需求验收标准与技术规格。

## 实现测试（自动化）

- **全仓依赖升级与存量 Open SDK Bundle 迁移（`rc.3 → rc.4`）**
  - **`bundles/weekly-draft-editor` 迁移验证**
    - `TC-001`：`weekly-draft-editor` 迁移至
      `defineEditor`/`runEditor`/`bootEditorView` 与多文件 `resources/mcp`
      后，全部查询、更新、保存冲突处理与构建通过验证。
  - **`bundles/bug-app` 迁移验证**
    - `TC-002`：`bug-app` 迁移至 `defineEditor`/`runEditor`/`bootEditorView` 与
      `resources/mcp` 后，故障单读写、媒体附件校验与读取及构建通过验证。
- **`packages/uml-core` 数据模型、校验与跨图语义关联**
  - **Schema 与引用完整性校验**
    - `TC-003`：包含共享 Logic Backbone、State/Sequence 双视图及跨图链接的合法
      `diagram.json` 通过解析与校验。
    - `TC-004`：重复 ID、复合状态循环嵌套、悬空端点引用或非法跨图关联（`triggersTransition`/`stateRef`）触发显式结构化错误。
    - `TC-005`：删除被引用 `entity` 显式拒绝，删除 `state`/`transition`
      时正确级联清理关联边、布局与跨图引用。
- **`packages/uml-core` 布局引擎与双画布交互（Viewer / Editor）**
  - **确定性布局与几何计算**
    - `TC-006`：`elkjs`
      状态图自动布局在重复执行下产出确定性坐标，正确计算复合状态边界与自环边控制点。
    - `TC-007`：时序图纯函数几何引擎准确计算参与者泳道、嵌套激活条、6 类消息箭头、`alt`/`opt`/`loop`/`par`
      片段、状态不变式与注释位置。
  - **双画布组件交互与只读/可写边界**
    - `TC-008`：State
      Diagram 画布在 Viewer 模式下禁用拖拽/连线仅允许选中与跨图跳转，在 Editor 模式下支持拖拽持久化、连线新建迁移、对齐与自动布局。
    - `TC-009`：Sequence
      Diagram 画布在 Viewer 模式下支持点击选中与不变式跨图跳转，在 Editor 模式下支持参与者排序、消息排序与检查器表单编辑。
- **选中态到 Logic Backbone 的上下文映射**
  - **双向跨图解析与防抖推送**
    - `TC-010`：点击 State 或 Sequence 画布元素时，经
      `runtime.scheduleModelContext(...)` 推送包含 `selection`、`semanticSlice`
      与双向 `crossViewLinks` 的防抖上下文。
    - `TC-011`：点击画布空白区域或切换视图时正确清空选区并更新视图级上下文。
- **确定性 SVG 导出与 Mermaid 双向互操作**
  - **拒收回归：人机视觉一致性**
    - `TC-022`：State 画布、SVG、PNG 使用一致的尺寸、父子坐标、边和标签；choice、
      自环及复合父节点移动后同步，长标签与自动布局具有可检查的遮挡结果。
    - `TC-023`：快照声明实际模型身份与可用宿主元数据，陈旧/不可获得的修订不可伪装成功。
  - **纯 TypeScript SVG 导出**
    - `TC-012`：纯 TS
      SVG 导出器在无 DOM 环境下为 State 与 Sequence 视图生成确定性自包含完整 SVG。
    - `TC-013`：传入 `elementIds` 进行局部子图导出时，精确补全语义闭包并重算紧致
      `viewBox`。
  - **Mermaid 双向导入/导出**
    - `TC-014`：`stateDiagram-v2` 与 `sequenceDiagram`
      双向导入/导出保持核心语义往返一致，非法语法输出带行号的明确错误。
- **两层 IPAB App Bundles（`uml-viewer` & `uml-editor`）与全仓工程门禁**
  - **MCP Server 契约与 Codec 往返**
    - `TC-015`：`bundles/uml-viewer` 通过 `createViewerMcpServer`
      仅暴露只读 Queries、`session_state` 与
      `close`，严格不包含 Operators、`save` 或草稿工具。
    - `TC-016`：`bundles/uml-editor` 通过 `createEditorMcpServer`
      暴露全部 Queries、串行 Operators 与 `save`/`close`/`session_suspend`
      生命周期，且 Codec `load`/`save` 往返无损。
  - **多文件构建、示例 CAR 与全局门禁**
    - `TC-017`：`uml-viewer`、`uml-editor` 的 Vite 多文件资源正确输出至
      `resources/mcp/` 并装配为 `dist/app.car`，同时产出可离线校验的
      `order-checkout.car` 多图示例 Bundle。
    - `TC-018`：仓库根目录 `pnpm check` 与
      `pnpm test-coverage`（所有包四项覆盖率 ≥ 90%）全部通过。

## 部署测试（端到端／手工）

- **本地 `local` Swarm 发布与 Binding 注册**
  - **发布与绑定闭环**
    - `TC-019`：使用本地 `@ipab/cli@0.1.0-rc.22` 与运行中的 Daemon，将
      `uml-viewer`、`uml-editor` 及 `order-checkout` 示例 Bundle 发布至 `local`
      Swarm 并注册 Viewer/Editor Binding。
- **端到端多文件托管与浏览器交互验收**
  - **拒收后的真实画面与生命周期回归**
    - `TC-024`：真实浏览器逐图元对照 SVG/PNG，拖拽、自动布局、保存重开后保持几何与
      跨图语义；关闭视图不应无提示丢失编辑，外部宿主问题保留最小证据与责任边界。
  - **只读查看与可写编辑验证**
    - `TC-020`：通过 `uml-viewer` 打开 `order-checkout`
      示例 Bundle，验证 Daemon 经 `/ui/r/<assetsBundleCid>/`
      托管多文件静态资源，双视图渲染、跨图跳转、SVG/Mermaid 导出可用且无写入口。
    - `TC-021`：通过 `uml-editor` 打开 `order-checkout`
      示例 Bundle，验证画布拖拽/自动布局/属性编辑/Mermaid 导入、选区上下文同步及
      `save` 持久化新不可变 Bundle CID。
