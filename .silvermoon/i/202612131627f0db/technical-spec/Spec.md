# 核心技术设计：Agent-Native UML Studio 与统一几何返工

## 返工契约（Q9–Q11；优先于下文迁移历史）

当前运行基线为 Open SDK rc.5 / MCP Apps SDK rc.2 / CLI rc.23，不升级依赖。
保留 React Flow 的拖拽、选择、连接与视口管理；不以更换技术栈替代根因修复。

- 在 `packages/uml-core/src/layout/` 提供确定性 State 几何解析，输出绝对节点框、
  完整边路径和标签矩形/锚点。React Flow 与 `exportSvg` 必须消费同一结果；
  PNG 仅光栅化该 SVG。Sequence 继续共用 `computeSequenceGeometry`。
- 所有节点种类在浏览器使用解析后的明确宽高，子节点保存父局部坐标。
  自环、折线路径、`waypoints` 与 `labelOffset` 不得被 UI 另行计算覆盖。
- 画布表面配色与 SVG/PNG 保持一致：State 与 Sequence 画布区域统一采用浅色纸张底
  （`#ffffff`）及浅色网格点，未选中状态迁移边与箭头统一为 `#1e293b`（选中高亮
  `#2563eb`），避免暗色宿主主题下初态圆点与连线对比度失效；外围工具栏、侧栏与
  Inspector 仍跟随宿主亮/暗主题。
- `update_state_layout` 识别端点及祖先移动：共同平移的路由整体平移；
  单端或大小变化的路由重新锚定/路由，自环重算。显式提供的新边布局保留优先权。
  拖拽中预览与松手提交使用相同变换，不能只在导出时修补陈旧坐标。
- ELK 输入须包含真实尺寸与迁移标签占位，自环预留空间；共享标签放置应避免
  状态文本、其他标签和无关边。布局报告增加标签/边问题，不将节点无碰撞等同可读。
- 几何输出暴露稳定元素 ID，浏览器及 SVG 均可读出节点框、边路径和标签框；
  回归使用模型坐标，消除 viewport 缩放/平移后误差上限为 1 CSS px。
  字体/主题差异单独记录，不接受几何差异。
- `render_view_snapshot` 明确 `viewId` 与模型身份。已检查发布的
  `ViewerQuery.execute` 上下文仅含 `signal`，没有权威 sessionId/revision；
  不引入重复修订计数器或信任调用者填写的身份。此 SDK 接口缺口须交主会话协调，
  在获得公开能力之前明确标为未满足的重验门槛。
- 生命周期调查仅检查 UML 的显式关闭入口与发布 SDK 行为；无外仓授权不修改
  Daemon/Open SDK。无法从 `app_exit(0)`
  唯一归因时保留“原因未确认”，不写修复成功。

本文档回应 `research-scope/Spec.md`
中标记为「用户关注」的核心问题（Q1–Q5），给出全仓依赖升级方案、两层 App
Bundle 架构、「单 Bundle 多图」Schema 与跨图语义模型、双画布交互架构、纯 TS
SVG 导出与 Mermaid 双向互操作设计，以及存量 Open SDK Bundle 的 `rc.3 → rc.4`
迁移方案。工程包配置、90% 覆盖率测试策略、`elkjs` 确定性布局细节与 `local`
Swarm 部署流程见 [Supplemental.md](./Supplemental.md)。

---

## 1. 全仓升级与 Open SDK `rc.4` 两层架构及多文件托管（回应 Q1）

### 1.1 `pnpm-workspace.yaml` 升级与包拓扑

在根目录 `pnpm-workspace.yaml` 中：

1. 将 `packages` 扩展为同时包含 `packages/*` 与 `bundles/*`：
   ```yaml
   packages:
     - packages/*
     - bundles/*
   ```
2. 升级 `catalog` 至目标稳定/RC 版本，并新增 UML 画布与布局依赖：
   - `@ipab/open-sdk`: `0.1.0-rc.4`
   - `@ipab/mcp-apps-sdk`: `0.1.0-rc.1`
   - `@ipab/cli`: `0.1.0-rc.22`
   - `@xyflow/react`: `13.1.0`（peer 要求 `react >= 18`，兼容当前
     `react@19.3.1`）
   - `elkjs`: `0.12.2`（使用纯 JS `elk.bundled.js`，Node
     22 与浏览器零 Worker 依赖）
3. 同步更新 `minimumReleaseAgeExclude`，纳入新发布 RC 包（含
   `@ipab/open-sdk@0.1.0-rc.4`、`@ipab/mcp-apps-sdk@0.1.0-rc.1`、`@ipab/cli@0.1.0-rc.22`
   及 CLI 传递依赖 `@ipab/hub-protocol@0.1.0-rc.1`）。

新增工作区包布局：

| 包路径               | 包名               | 私有 | 职责                                                                                                                                                                                             |
| -------------------- | ------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/uml-core`  | `@ipab/uml-core`   | 是   | 领域 Schema（Zod + JSON Schema Bundle Type）、校验、跨图解析、Backbone 查询与纯函数算子、`elkjs` 与时序图几何引擎、纯 TS SVG 导出、Mermaid 双向互操作、共享 React 双画布 UI 组件及选区上下文映射 |
| `bundles/uml-viewer` | `@ipab/uml-viewer` | 是   | 只读 UML Viewer IPAB App Bundle（`@ipab/open-sdk/viewer` + `@ipab/open-sdk/viewer/view`），复用 `packages/uml-core`                                                                              |
| `bundles/uml-editor` | `@ipab/uml-editor` | 是   | 可写 UML Editor IPAB App Bundle（`@ipab/open-sdk/editor` + `@ipab/open-sdk/editor/view`），复用 `packages/uml-core` 并产出自包含多图示例 Bundle CAR                                              |

### 1.2 两层 Viewer / Editor 契约边界

`@ipab/open-sdk@0.1.0-rc.4`
将只读查看器与可写编辑器拆分为两个明确的子路径入口，均通过零端口 `ipab.mcp`
通道运行：

- **只读 Viewer（`bundles/uml-viewer`）**：
  - 服务端引入
    `@ipab/open-sdk/viewer`：`defineViewer({ name, version, model, codecs, queries, views })`
    与 `runViewer({ viewer })`。
  - `ViewerCodec<UmlDocument>` 仅实现 `load(bundle, { signal })`，不包含
    `save`。
  - `createViewerMcpServer` 自动注册：所有声明的只读
    `queries`（`readOnlyHint: true`、`visibility: ["model", "app"]`）、内置
    `session_state`（返回 `{ model, meta: ViewerSessionMeta }`）与
    `close`（提交原始不可变输入 `bundleCid`）。**绝不注册**
    `operators`、`save`、`session_suspend` 或草稿恢复工具。
  - 前端引入
    `@ipab/open-sdk/viewer/view`：`bootViewerView({ appInfo, container, mount })`，向挂载函数提供严格缩窄的
    `ViewerViewRuntime<UmlDocument>`（仅含
    `current`、`hostContext`、`subscribe`、`subscribeHostContext`、`scheduleModelContext`、`query`、`close`，类型层与运行层均无
    `apply` 和 `save`）。

- **可写 Editor（`bundles/uml-editor`）**：
  - 服务端引入
    `@ipab/open-sdk/editor`：`defineEditor({ name, version, model, codecs, queries, operators, views })`
    与 `runEditor({ editor })`。
  - `BundleCodec<UmlDocument>` 在 `load` 基础上提供
    `save(model, { bundle, signal }) => OpenFilePatch`，将规范化 JSON 写回
    `[bundle.manifest.entry]`（即 `diagram.json`）。
  - `EditorOperator<UmlDocument, Input>` 必须是纯状态迁移函数
    `apply(prev, input, { signal }) => next`，由 `OpenSession`
    单一串行队列线性化执行。
  - `createEditorMcpServer` 自动注册：`queries`、仅在 `!session.readOnly`
    时暴露的 `operators`、内置 `session_state`（含
    `revision`、`confirmedCid`、`dirty`、`readOnly`、`target`、`pendingDraft`）、唯一确认持久化工具
    `save`（支持本地 Checkpoint 或对可写 Swarm Target URI 的原子 CAS 写回，返回
    `saved | unchanged | conflict`）、`close`、`session_suspend`
    及存在待恢复草稿时的 `restore_draft` / `discard_draft`。
  - 前端引入
    `@ipab/open-sdk/editor/view`：`bootEditorView({ appInfo, container, mount })`，提供
    `EditorViewRuntime<UmlDocument>`（扩展 `apply(operator, input)` 与
    `save({ expectCid? })`）。

### 1.3 多文件 `resources/mcp` 静态资源托管

`@ipab/open-sdk@0.1.0-rc.4` 在 `buildOpenMcpServer` 中会将
`ViewerViewDeclaration.entry` / `EditorViewDeclaration.entry` 自动映射为
`@ipab/mcp-apps-sdk@0.1.0-rc.1` 的 `McpAppViewDefinition.assetEntry`：

- `uml-viewer`
  声明：`{ resourceUri: "ui://ipab-uml/viewer", name: "uml-viewer", entry: "resources/mcp/index.html" }`。
- `uml-editor`
  声明：`{ resourceUri: "ui://ipab-uml/editor", name: "uml-editor", entry: "resources/mcp/index.html" }`。
- `ipab.yaml` 中声明 `resources: [mcp]`。
- Vite 构建配置 `base: "./"`，将 `index.html`、`assets/*.js`、`assets/*.css`（含
  `@xyflow/react/dist/style.css`）多文件输出至 `$IPAB_BUILD_DIR/mcp/`。
- `@ipab/cli@0.1.0-rc.22` Daemon 读取 `assetEntry` 后将整个 `resources/mcp`
  目录资产作为不可变子 DAG 在 `/ui/r/<assetsBundleCid>/`
  路由下直接托管，彻底消除 React + React Flow +
  ELK 单文件 HTML 内联体积膨胀问题，同时保持 100% 离线自包含（无任何外部 CDN 请求）。

---

## 2. 「单 Bundle 多图」数据模型、MCP 接口与选区上下文映射（回应 Q3）

### 2.1 Bundle Type Schema（`diagram.json`）

UML Content Bundle 采用 `contentType: application/json`，入口文件为
`diagram.json`，通过单一 JSON Schema Bundle
Type 文件（`packages/uml-core/schemas/uml-studio.json`）生成精确 `typeCid`，供
`uml-viewer` 与 `uml-editor` 共同注册 `supportedTypes`。

顶层文档结构 `UmlDocument`：

```ts
export interface UmlDocument {
  schemaVersion: "1.0";
  id: string;
  title: string;
  description?: string;
  backbone: LogicBackbone;
  views: UmlView[];
}
```

### 2.2 纯语义 Logic Backbone 定义

```ts
export interface LogicBackbone {
  entities: UmlEntity[];
  events: UmlEvent[];
  stateMachines: UmlStateMachine[];
  interactions: UmlInteraction[];
}

export type UmlEntityKind =
  "actor" | "service" | "component" | "database" | "external";

export interface UmlEntity {
  id: string;
  name: string;
  kind: UmlEntityKind;
  stereotype?: string;
  description?: string;
}

export interface UmlEvent {
  id: string;
  name: string;
  payload?: string;
  description?: string;
}

export type UmlStateKind =
  "initial" | "normal" | "final" | "choice" | "composite";

export interface UmlState {
  id: string;
  name: string;
  kind: UmlStateKind;
  parentStateId?: string;
  entryAction?: string;
  doActivity?: string;
  exitAction?: string;
  description?: string;
}

export interface UmlTransition {
  id: string;
  sourceStateId: string;
  targetStateId: string;
  eventId?: string;
  trigger?: string;
  guard?: string;
  action?: string;
  description?: string;
}

export interface UmlStateMachine {
  id: string;
  name: string;
  ownerEntityId?: string;
  description?: string;
  states: UmlState[];
  transitions: UmlTransition[];
}

export type UmlMessageKind =
  "sync" | "async" | "reply" | "create" | "destroy" | "self";

export type UmlFragmentKind = "alt" | "opt" | "loop" | "par";

export interface UmlParticipant {
  id: string;
  entityId: string;
  alias?: string;
  order: number;
}

export interface UmlTransitionRef {
  stateMachineId: string;
  transitionId: string;
}

export interface UmlStateRef {
  stateMachineId: string;
  stateId: string;
}

export interface UmlMessage {
  id: string;
  order: number;
  fromParticipantId: string;
  toParticipantId: string;
  kind: UmlMessageKind;
  label: string;
  eventId?: string;
  triggersTransition?: UmlTransitionRef;
  fragmentOperandId?: string;
  description?: string;
}

export interface UmlFragmentOperand {
  id: string;
  guard?: string;
  messageIds: string[];
}

export interface UmlFragment {
  id: string;
  kind: UmlFragmentKind;
  label: string;
  operands: UmlFragmentOperand[];
}

export interface UmlStateInvariant {
  id: string;
  participantId: string;
  afterMessageOrder: number;
  label: string;
  stateRef?: UmlStateRef;
}

export interface UmlNote {
  id: string;
  text: string;
  targetParticipantIds: string[];
  afterMessageOrder?: number;
}

export interface UmlInteraction {
  id: string;
  name: string;
  description?: string;
  participants: UmlParticipant[];
  messages: UmlMessage[];
  fragments: UmlFragment[];
  stateInvariants: UmlStateInvariant[];
  notes: UmlNote[];
}
```

### 2.3 解耦的 Views 与布局元数据

```ts
export interface Point2D {
  x: number;
  y: number;
}

export interface StateNodeLayout {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface StateEdgeLayout {
  waypoints?: Point2D[];
  labelOffset?: Point2D;
}

export interface StateView {
  id: string;
  kind: "state";
  title: string;
  stateMachineId: string;
  layout: {
    direction: "RIGHT" | "DOWN";
    nodes: Record<string, StateNodeLayout>;
    edges: Record<string, StateEdgeLayout>;
  };
}

export interface SequenceView {
  id: string;
  kind: "sequence";
  title: string;
  interactionId: string;
  layout: {
    participantOrder?: string[];
    participantSpacing?: number;
    messageSpacing?: number;
    collapsedFragmentIds?: string[];
  };
}

export type UmlView = StateView | SequenceView;
```

### 2.4 引用完整性与删除语义

`validateUmlDocument(doc)`
执行以下确定性校验并返回结构化诊断数组（`code`、`path`、`message`、`severity: "error" | "warning"`）：

1. **ID 唯一性**：`entities`、`events`、`stateMachines`、`interactions`、`views`
   各自集合内 ID 唯一；每个 `stateMachine` 内 `states`/`transitions`
   ID 唯一；每个 `interaction` 内
   `participants`/`messages`/`fragments`/`operands`/`stateInvariants`/`notes`
   ID 唯一。
2. **复合状态层级无环**：`state.parentStateId` 必须指向同一 `stateMachine` 内
   `kind === "composite"` 的状态，且不得形成自引用或祖先循环。
3. **迁移端点与事件合法性**：`transition.sourceStateId`、`targetStateId`
   必须存在；若声明 `eventId`，必须在 `backbone.events` 中存在。
4. **时序图内部引用**：`participant.entityId` 必须在 `backbone.entities`
   中存在；`message.fromParticipantId`/`toParticipantId`
   必须存在（`kind === "self"` 时两端须相同）；`fragment.operands[].messageIds`
   须指向本交互内有效消息；`stateInvariant.participantId` 与
   `note.targetParticipantIds` 须存在。
5. **跨图语义关联校验**：
   - `message.triggersTransition` 指向的 `{ stateMachineId, transitionId }`
     必须存在；
   - `stateInvariant.stateRef` 指向的 `{ stateMachineId, stateId }` 必须存在；
   - `view.stateMachineId` / `view.interactionId` 必须指向存在的 Backbone 模型。
6. **删除算子契约**：
   - 删除 `entity` 时，若仍被某 `participant` 或 `stateMachine.ownerEntityId`
     引用则显式报错拒绝（防误删破坏跨图语义）；
   - 删除 `state` 时，级联移除以其为端点或子节点的
     `transitions`/子状态布局，并清除指向该状态的 `stateInvariant.stateRef`；
   - 删除 `transition` 时，级联清除指向该迁移的 `message.triggersTransition`
     与对应边布局。

### 2.5 MCP Queries 与 Operators 清单

**只读 Queries（`uml-viewer` 与 `uml-editor` 共享注册）**：

| Query 名称             | 输入关键字段                                                                         | 返回内容                                                                                        | 视图绑定                                            |
| ---------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `get_document_summary` | `{}`                                                                                 | 文档标题、描述、Backbone 统计、视图列表、跨图链接计数                                           | `viewUri` 指向对应 `ui://ipab-uml/{viewer\|editor}` |
| `get_backbone`         | `{ section?: "all" \| "entities" \| "events" \| "stateMachines" \| "interactions" }` | 完整或按段过滤的纯语义 Logic Backbone                                                           | —                                                   |
| `get_view`             | `{ viewId: string }`                                                                 | 目标视图配置、对应 `stateMachine`/`interaction` 语义切片、解析后的跨图链接列表                  | —                                                   |
| `inspect_element`      | `{ elementId: string; viewId?: string }`                                             | 指定元素的完整语义对象、所在视图布局、相邻关系与跨图双向链接                                    | —                                                   |
| `validate_document`    | `{}`                                                                                 | `{ valid: boolean; errors: Diagnostic[]; warnings: Diagnostic[] }`                              | —                                                   |
| `export_svg`           | `{ viewId: string; elementIds?: string[]; padding?: number }`                        | `{ svg: string; width: number; height: number; viewBox: string; exportedElementIds: string[] }` | —                                                   |
| `export_mermaid`       | `{ viewId: string }`                                                                 | `{ mermaid: string; diagramType: "stateDiagram-v2" \| "sequenceDiagram"; warnings: string[] }`  | —                                                   |

**可写 Operators（仅 `uml-editor` 在可写会话注册，全部纯函数 `prev → next`）**：

| 分类           | Operator 名称                                                                                                                                                                                                                                      | 核心行为                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 文档与基础语义 | `update_document_meta`、`upsert_entity`、`delete_entity`、`upsert_event`、`delete_event`                                                                                                                                                           | 维护文档元信息及共享实体/事件字典                                                                |
| 状态机语义     | `upsert_state`、`delete_state`、`upsert_transition`、`delete_transition`                                                                                                                                                                           | 增改删状态、复合父子关系、entry/do/exit 与迁移边                                                 |
| 时序图语义     | `upsert_participant`、`reorder_participants`、`delete_participant`、`upsert_message`、`reorder_messages`、`delete_message`、`upsert_fragment`、`delete_fragment`、`upsert_state_invariant`、`delete_state_invariant`、`upsert_note`、`delete_note` | 维护参与者、消息顺序与跨图 `triggersTransition`、组合片段、带 `stateRef` 的状态不变式及注释      |
| 视图与布局     | `create_view`、`delete_view`、`update_state_layout`、`auto_layout_state_view`、`update_sequence_layout`                                                                                                                                            | 增删视图、持久化节点/边位置与对齐结果、运行 `elkjs` 自动布局、调整时序图顺序与间距               |
| 互操作导入     | `import_mermaid`                                                                                                                                                                                                                                   | 解析 `stateDiagram-v2` 或 `sequenceDiagram` 文本，合并/新建至 Backbone + View 并自动计算初始布局 |

### 2.6 选区到 Logic Backbone 的上下文映射（`scheduleModelContext`）

当用户在 State Diagram 或 Sequence Diagram 画布点击任意元素时，共享 UI 壳调用
`buildSelectionModelContext(doc, activeViewId, selection)`
构造标准化载荷，并通过
`runtime.scheduleModelContext(params, { debounceMs: 150 })` 推送给宿主 AI
Agent：

```ts
export interface SelectionModelContextPayload {
  documentId: string;
  documentTitle: string;
  activeView: { id: string; kind: "state" | "sequence"; title: string };
  selection: {
    elementKind:
      | "state"
      | "transition"
      | "participant"
      | "message"
      | "fragment"
      | "stateInvariant"
      | "note";
    elementId: string;
    label: string;
  } | null;
  semanticSlice: Record<string, unknown>;
  crossViewLinks: Array<{
    relation:
      | "triggersTransition"
      | "triggeredByMessage"
      | "stateInvariantRef"
      | "observedByInvariant"
      | "entityParticipant"
      | "ownedStateMachine";
    targetViewId: string;
    targetViewKind: "state" | "sequence";
    targetElementId: string;
    summary: string;
  }>;
}
```

- **双通道承载**：`content`
  填入可读的精炼自然语言摘要（`[{ type: "text", text }]`），`structuredContent`
  填入上述精确 JSON，确保各类 MCP Host 均可无损消费。
- **双向跨图推导**：
  - 在时序图点击带 `triggersTransition` 的消息 → `crossViewLinks`
    自动包含关联状态机视图的 `transition` 及源/目标状态；
  - 在状态图点击某 `transition` 或 `state` → 反向扫描所有 `interactions`，在
    `crossViewLinks` 中列出所有触发该迁移的消息及观测该状态的不变式；
  - 点击画布空白处 → 发送 `selection: null` 的视图级摘要上下文（或在关闭时清空为
    `null`）。

---

## 3. 双画布交互架构设计（回应 Q2）

### 3.1 统一三栏工作台壳（Viewer / Editor 参数化复用）

`packages/uml-core` 导出
`<UmlStudioApp mode="viewer" | "editor" runtime={...} />`，由
`bundles/uml-viewer` 与 `bundles/uml-editor` 的极薄前端入口各自注入
`ViewerViewRuntime` 或 `EditorViewRuntime`：

1. **顶部工具栏**：多视图标签切换（State /
   Sequence 一键切换）、模式与状态徽标（Viewer 显示只读与 Bundle
   CID 摘要；Editor 显示 revision、`dirty` 标记、`Save`
   按钮与 CAS 冲突提示）、画布缩放/适应视图、导出 SVG
   / 导出 Mermaid 按钮（双端可用）、自动布局与导入 Mermaid 按钮（仅 Editor 可见）、关闭会话按钮。
2. **左侧 Backbone 导航栏**：树状展示 Entities、Events、State
   Machines、Interactions 与 Views 列表；选中任意跨图元素可快速聚焦；Editor 模式提供快捷新建按钮。
3. **中央交互画布**：按当前视图 `kind` 切换渲染 `<StateDiagramCanvas />` 或
   `<SequenceDiagramCanvas />`。
4. **右侧属性与跨图检查器（Inspector）**：展示当前选中元素的语义详情与
   **Cross-View Links**
   跳转卡片（点击直接切换至目标视图并高亮选中目标元素）；Editor 模式下直接提供受控表单以调用对应 Operator 修改属性、绑定
   `triggersTransition`/`stateRef` 或删除元素。

### 3.2 State Diagram 画布（`@xyflow/react` + `elkjs`）

- **自定义节点类型（`nodeTypes`）**：
  - `initial`：实心圆点（直径 20px），仅提供源连接手柄；
  - `final`：双圈牛眼（直径 24px），仅提供目标连接手柄；
  - `choice`：菱形决策节点（44×44px），多出边展示 `[guard]` 条件；
  - `normal`：圆角 UML 状态盒，顶部标题栏 + 可选分隔线下的
    `entry / ...`、`do / ...`、`exit / ...` 行为区 + 跨图关联角标；
  - `composite`：可嵌套容器节点（利用 React Flow `parentId` 与
    `extent: "parent"`），带虚线/浅底内部区域展示子状态机。
- **自定义边类型（`edgeTypes`）**：
  - 标准迁移边与自环均使用共享 State 几何的路径及标签锚点，不再调用
    React Flow `getBezierPath` 生成另一套路径；保留可点击标签与跨图标记。
  - 自环使用共享三次贝塞尔控制点，避开节点边框与内部文字。
- **Viewer vs Editor 行为差异**：
  - Viewer：`nodesDraggable={false}`、`nodesConnectable={false}`、`elementsSelectable={true}`，支持平移、缩放、点击选中与跨图高亮；
  - Editor：启用节点拖拽（松手后提交
    `update_state_layout`）、手柄连线创建迁移（调用
    `upsert_transition`）、多选对齐工具（左对齐/水平居中/顶对齐/等距分布）以及一键
    `elkjs` 自动布局（调用 `auto_layout_state_view`）。

### 3.3 Sequence Diagram 画布（纯 React SVG 交互组件）

不引入重型第三方时序图黑盒，采用「**纯函数几何引擎 + 声明式 React
SVG 交互层**」双层分离设计：

- **纯函数几何引擎 `computeSequenceGeometry(doc, view)`**：
  - 输入 `UmlDocument` 与
    `SequenceView`，确定性输出每个参与者的 X 坐标与头部包围盒、生命线起止 Y、嵌套调用栈自动推导的激活条矩形列表（`activations`）、每条消息的起止坐标与箭头类型、每个
    `alt`/`opt`/`loop`/`par`
    组合片段的外框与操作数虚线分隔线（`fragments`）、状态不变式六边形坐标（`invariants`）、注释折角框坐标（`notes`）以及画布总
    `width`/`height`。
  - **单一真相源**：交互式 `<SequenceDiagramCanvas />` 与无 DOM 的纯 TS
    `exportSvg` 共用同一份 `computeSequenceGeometry`
    输出，保证屏幕所见与导出 SVG 像素级一致。
- **交互能力**：
  - 缩放/平移容器包裹 SVG，每个图元绑定 `data-uml-id` 与点击选中回调；
  - 带 `triggersTransition` 的消息与带 `stateRef`
    的状态不变式渲染醒目的跨图链接图标，支持单击选中推送上下文、双击或从 Inspector 跳转到状态图对应元素；
  - Editor 模式在参与者头与消息行提供左移/右移、上移/下移按钮及拖拽排序，触发
    `reorder_participants` / `reorder_messages`。

---

## 4. 确定性 SVG 导出与 Mermaid 双向互操作（回应 Q4）

### 4.1 纯 TypeScript 确定性 SVG 导出（整图 + 局部子图）

模块位置：`packages/uml-core/src/export/svg.ts`。

- **零 DOM 依赖**：通过受控字符串构造器与严格 XML 转义（`escapeXml`）直接输出标准 SVG
  1.1 字符串，在 Node.js（MCP `export_svg` Query）与浏览器（下载
  `.svg`）输出逐字节一致。
- **自包含样式**：内嵌极简 `<style>` 与 `<defs>`（箭头
  `marker`：实心箭头、空心箭头、返回虚线箭头），采用系统无衬线字体栈，无外链资源。
- **确定性布局回退**：导出 State View 时，若某状态在 `view.layout.nodes`
  中尚未持久化坐标，自动调用确定性回退布局补齐后再渲染。
- **局部子图导出（`elementIds?: string[]`）**：
  - 当传入非空 `elementIds` 时，执行语义闭包裁剪：
    - **State View**：选中状态自动补全其祖先 `composite`
      容器以及两端均在集合内的迁移边；选中迁移边自动补全其 `sourceStateId` 与
      `targetStateId` 状态（及其祖先复合容器）。
    - **Sequence View**：选中消息/片段/不变式/注释自动补全其涉及的
      `participants`；选中参与者自动保留两端均在所选参与者内的消息与关联不变式/片段。
  - 按裁剪后图元的最小包围盒加上 `padding`（默认 `24px`）重算紧致
    `viewBox="minX minY width height"`，同时返回 `exportedElementIds` 列表。
  - 每个语义图元 `<g>` 均标注 `data-uml-id` 与 `data-uml-kind`，为 Phase
    2 栅格化 PNG 给 Agent 视觉审查保留完整结构映射。

### 4.2 Mermaid 双向导入/导出

模块位置：`packages/uml-core/src/interop/mermaid.ts`。

- **导出 `exportMermaid(doc, viewId)`**：
  - **State View → `stateDiagram-v2`**：
    - `initial` 节点映射为 `[*]`，`final` 节点映射为 `[*]`；
    - `choice` 节点输出 `state <id> <<choice>>`；
    - `composite` 节点递归输出 `state "<name>" as <id> { ... }`；
    - `normal` 节点输出 `state "<name>" as <id>`，若有
      `entryAction`/`doActivity`/`exitAction` 则补充
      `<id> : entry / ...`、`<id> : do / ...`、`<id> : exit / ...`；
    - 迁移输出
      `<src> --> <dst> : <trigger> [<guard>] / <action>`（缺省段自动省略）。
  - **Sequence View → `sequenceDiagram`**：
    - 按 `participantOrder` 输出 `actor <id> as <name>`（当关联
      `entity.kind === "actor"`）或 `participant <id> as <name>`；
    - 按 `message.order` 输出 6 类箭头：`sync` → `->>`、`async` → `-)`、`reply`
      → `-->>`、`create` → `create participant` + `->>`、`destroy` → `->>` +
      `destroy`、`self` → `->>`（自指）；
    - 组合片段输出 `alt` / `else`、`opt`、`loop`、`par` / `and` 与 `end`；
    - 状态不变式以规范注释格式输出
      `Note over <p>: <<state>> <label>`，普通注释输出
      `Note over <p1,p2>: <text>`。
  - 对于 Mermaid 语法无法原生承载的扩展字段（如精确 `triggersTransition`
    ID 或手动坐标），导出结果在 `warnings` 中显式声明，避免静默丢信息。

- **导入 `importMermaid(source, options)`**：
  - 采用纯 TypeScript 逐行词法/状态机解析器（零浏览器依赖，单测全覆盖），自动识别首行
    `stateDiagram-v2` / `stateDiagram` 或 `sequenceDiagram`。
  - 解析失败时抛出携带行号（`Line <N>: ...`）的结构化语法错误。
  - 成功解析后生成规范 `UmlStateMachine` + `StateView` 或 `UmlInteraction` +
    `SequenceView`（同时复用或补充 `backbone.entities` 与
    `backbone.events`），合并至当前 `UmlDocument` 并返回
    `{ document, viewId, warnings }`；在 `import_mermaid`
    Operator 中对新建状态图自动触发一次 `elkjs` 布局。

---

## 5. 现有 Open SDK Bundles（`bug-app` 与 `weekly-draft-editor`）迁移方案（回应 Q5）

`@ipab/open-sdk@0.1.0-rc.4` 移除了 `rc.3` 的
`defineFormat`、`defineAction`、`defineOpenApp`、`runMcpApp` 与
`defineMcpApp`（从 `@ipab/open-sdk/mcp-apps`），统一采用 `defineEditor` +
`runEditor` + `bootEditorView` 模型。两款既有 Bundle 的精确改造如下：

### 5.1 `bundles/weekly-draft-editor` 迁移

| 文件/模块                          | `rc.3` 现状                                                             | `rc.4` 目标实现                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/format.ts`                    | `defineFormat`                                                          | 导出满足 `BundleCodec<Draft>` 的 `draftCodec`（`type`、`load`、`save`）                                                                                                                                                                                                                                                                                                           |
| `src/app.ts` + `src/interfaces.ts` | `defineAction` + `defineOpenApp` + `defineMcpApp`                       | 合并为 `defineEditor`（`@ipab/open-sdk/editor`）：`codecs: [draftCodec]`、`queries: { read_draft, validate_submission, prepare_contribution }`（其中 `read_draft` 绑定 `viewUri: DRAFT_VIEW_URI`）、`operators: { update_draft }`（纯函数返回新 `Draft` 而非就地 `Object.assign`）、`views: [{ resourceUri: DRAFT_VIEW_URI, name: "editor", entry: "resources/mcp/index.html" }]` |
| `src/main.ts`                      | `runMcpApp({ app, mcpApp })`                                            | `runEditor({ editor: draftEditor })`                                                                                                                                                                                                                                                                                                                                              |
| `src/browser.ts` + `src/page.ts`   | `connectMcpAppView` + 手写 1500ms 轮询 + `checkpoint`/`finish`/`cancel` | `bootEditorView`（`@ipab/open-sdk/editor/view`），直接订阅 `runtime.subscribe`，用 `runtime.apply("update_draft", ...)`、`runtime.query("validate_submission", {})`、`runtime.save()` 与 `runtime.close()` 替代旧协议                                                                                                                                                             |
| `scripts/lib/tasks.mjs`            | 单文件 `mcp/draft.js` 注入 `renderEditor`                               | 预构建输出 `mcp/index.html` 与 `mcp/draft.js`（多文件 `assetEntry`）；`supportedTypes(draftEditor)`                                                                                                                                                                                                                                                                               |
| `test/*.test.ts`                   | 测试旧 `draftApp` / `draftMcpApp` / `connectMcpAppView`                 | 更新为 `createOpenSession`、`createEditorMcpServer` 与 `EditorViewRuntime` 断言，保持四项覆盖率 ≥ 90%                                                                                                                                                                                                                                                                             |

### 5.2 `bundles/bug-app` 迁移

| 文件/模块                                         | `rc.3` 现状                                                                                          | `rc.4` 目标实现                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ipab.yaml`                                       | `resources: [web]`                                                                                   | 迁移为 `resources: [mcp]`                                                                                                                                                                                                                                                                                                                                                                   |
| `src/app.ts` + `src/web.ts`                       | `defineOpenApp` + 自定义 `bugMethods` 分片上传/读取 + `renderBug` 内联 CSS/JS                        | 迁移为 `defineEditor`（`@ipab/open-sdk/editor`）：`codecs: [bugCodec]`、`queries: { read_bug, read_media }`（`read_bug` 绑定 `viewUri: BUG_VIEW_URI`）、`operators: { update_bug, attach_media }`（均改为不可变返回新 `BugModel`，`attach_media` 保留 32 MiB 校验与 SHA-256 媒体路径去重）、`views: [{ resourceUri: BUG_VIEW_URI, name: "bug-editor", entry: "resources/mcp/index.html" }]` |
| `src/main.ts`                                     | `runMcpApp`                                                                                          | `runEditor({ editor: bugEditor })`                                                                                                                                                                                                                                                                                                                                                          |
| `src/browser.ts`                                  | `connectMcpAppView` + `upload_start`/`upload_chunk`/`upload_finish` + `checkpoint`/`finish`/`cancel` | `bootEditorView`（`@ipab/open-sdk/editor/view`），使用 `runtime.current`/`runtime.subscribe`、`runtime.apply("update_bug", ...)`、`runtime.apply("attach_media", ...)`、`runtime.query("read_media", ...)`、`runtime.save()` 与 `runtime.close()`                                                                                                                                           |
| `scripts/ipab-prebuild.mjs` & `scripts/build.mjs` | 输出 `web/bug.js` 与 `web/bug.css`                                                                   | 输出 `mcp/index.html`、`mcp/bug.js`、`mcp/bug.css`（相对路径引用，由 Daemon `/ui/r/<assetsBundleCid>/` 托管）；调用 `supportedTypes(bugEditor)`                                                                                                                                                                                                                                             |
| `test/*.test.ts`                                  | 测试旧 `bugApp` / `bugMcpApp` / 分片方法                                                             | 更新为 `rc.4` `createOpenSession`、`createEditorMcpServer` 与 `mountBug`（基于 `EditorViewRuntime`），验证附件校验、图片/视频预览、保存与冲突处理，保持覆盖率 ≥ 90%                                                                                                                                                                                                                         |

### 5.3 其他既有 Bundles 兼容性

`bundles/markdown-reader`（直接使用
`@ipab/mcp-apps-sdk`）、`bundles/craft-app`（`@ipab/web-app-sdk`）与
`bundles/office-opener` 不依赖 `@ipab/open-sdk`；升级
`@ipab/mcp-apps-sdk@0.1.0-rc.1` 与 `@ipab/cli@0.1.0-rc.22` 后需通过全仓
`pnpm check` 与 `pnpm test-coverage` 验证零回归。
