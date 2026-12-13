# 补充技术设计：工程治理、ELK 布局、多文件构建与部署验收

本文档回应 `research-scope/Spec.md` 中标记为 `[ ]`
的补充工程问题（Q6–Q8），并记录 Phase 2 Agent 视觉读图的扩展预留接口。

---

## 1. 工作区配置、脚本规范与 90% 覆盖率测试策略（回应 Q6）

### 1.1 Monorepo 联动配置

引入 `packages/uml-core`、`bundles/uml-viewer`、`bundles/uml-editor`
时需同步保持以下根配置一致：

- **`pnpm-workspace.yaml`**：`packages` 包含 `packages/*` 与 `bundles/*`。
- **根目录 `package.json`**：`clean` 脚本同步清理
  `{packages,bundles}/*/{dist,coverage,.turbo}`。
- **`turbo.json`**：`//#lint-workspace` 的 `inputs` 纳入
  `packages/*/dist/**/*.d.{ts,cts,mts}`，保证先构建共享核心包再做类型感知 ESLint。
- **`eslint.config.js`**：保留 `recommendedTypeChecked`
  与全部 4 条严格规则（`consistent-type-imports`、`no-confusing-void-expression`、`no-unnecessary-condition`、`only-throw-error`）；为浏览器 UI 目录补充
  `globals.browser` 语言环境配置（不削弱任何类型规则）。
- **`engines.node` 一致性**：所有新增包（含私有包
  `packages/uml-core`、`bundles/uml-viewer`、`bundles/uml-editor`）均声明
  `"engines": { "node": ">=22.20.0" }`，与全仓既有代码包最小 Node 版本保持一致。

### 1.2 无冒号脚本与一对一入口约定

遵循仓库 `AGENTS.md` 约定，新增包均采用无冒号脚本名，每条脚本精确为
`node scripts/<same-name>.mjs`（无参数），共享实现集中于
`scripts/lib/tasks.mjs`：

- `packages/uml-core`：`build`、`typecheck`、`test`、`test-ci`、`test-coverage`。
  - `build` 使用 `tsc --project tsconfig.build.json` 输出 ESM `.js` + `.d.ts` +
    `.d.ts.map` + `.js.map` 至 `dist/`（同时保留静态 JSON Schema 与 CSS 文件）。
- `bundles/uml-viewer` &
  `bundles/uml-editor`：`build`、`ipab-prebuild`、`typecheck`、`test`、`test-ci`、`test-coverage`。
- 所有 Vitest 脚本均显式传入
  `--root . --config ../../vitest.config.ts`，沿用根目录统一 90% 四项全局覆盖率门槛（`branches`、`functions`、`lines`、`statements`
  均 ≥ 90%）。

### 1.3 分层测试与 90% 覆盖率保障策略

| 包 / 模块                                                                                                                          | 测试标签        | 环境           | 覆盖重点                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/uml-core` 纯逻辑（Schema、校验、Backbone、Queries、Operators、ELK 布局、时序几何、SVG 导出、Mermaid 互操作、上下文映射） | `unit`          | Node           | 全分支输入、合法/非法引用、循环复合状态、局部子图裁剪、Mermaid 往返与行号报错、跨图双向链接                                                                                                              |
| `packages/uml-core` React UI（`UmlStudioApp`、`StateDiagramCanvas`、`SequenceDiagramCanvas`、`Inspector`）                         | `unit` / `mock` | `jsdom`        | 通过轻量 DOM polyfill（`ResizeObserver`、`SVGElement` 尺寸）与模拟 `ViewerViewRuntime` / `EditorViewRuntime` 验证双模式渲染、点击选中触发 `scheduleModelContext`、跨图跳转、拖拽/排序/表单编辑与错误提示 |
| `bundles/uml-viewer` & `bundles/uml-editor` 服务端与前端入口                                                                       | `unit` / `mock` | Node + `jsdom` | `createViewerMcpServer` 严格只读边界、`createEditorMcpServer` 串行 Operators 与 `save`/`close`、Codec `load`/`save` 往返、前端 `bootViewerView` / `bootEditorView` 挂载                                  |
| CAR 构建与示例 Bundle 回读                                                                                                         | `release-e2e`   | Node           | 真实执行 `prepareApp` + `bundle assemble` + 示例 `order-checkout.car` 打包与离线回读校验                                                                                                                 |

---

## 2. `elkjs` 双环境确定性布局策略（回应 Q7）

### 2.1 运行时引入与确定性配置

- 统一从 `elkjs/lib/elk.bundled.js` 创建实例（不启用 Web Worker，消除 Node.js
  22 与 jsdom/浏览器行为差异）。
- 固定 ELK 布局选项，确保同一份 `UmlStateMachine`
  在任意平台、任意运行次数下输出完全一致的坐标：
  ```ts
  const ELK_BASE_OPTIONS = {
    "elk.algorithm": "layered",
    "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    "elk.layered.crossingMinimization.semiInteractive": "true",
    "elk.spacing.nodeNode": "48",
    "elk.layered.spacing.nodeNodeBetweenLayers": "72",
    "elk.padding": "[top=44,left=24,bottom=24,right=24]",
  } as const;
  ```
- `elk.direction` 由 `StateView.layout.direction`（`"RIGHT"` 或
  `"DOWN"`）直接映射。

### 2.2 节点尺寸估算、复合状态与自环边

- **确定性尺寸估算**（不依赖浏览器字体测量）：
  - `initial`：`20 × 20`；`final`：`24 × 24`；`choice`：`44 × 44`；
  - `normal`：宽度 `clamp(160, maxLineChars * 8 + 32, 320)`，高度
    `46 + actionLineCount * 20`（统计 `entryAction`、`doActivity`、`exitAction`
    非空项）；
  - `composite`：由 ELK 根据子节点与 `elk.padding` 自动计算外框，最小
    `220 × 140`。
- **复合状态坐标规范**：子状态存储相对父 `composite` 节点的局部坐标（与
  `@xyflow/react` `parentId` 坐标系一致），`exportSvg`
  渲染时通过累加祖先偏移量转为绝对 SVG 坐标。
- **自环边处理**：输入 ELK 前将 `sourceStateId === targetStateId`
  的自环边单独提取（避免不同版本分层算法产生抖动），布局完成后按目标节点右上角外延固定几何控制点生成平滑三次贝塞尔回路，并在回路外侧放置标签锚点。

---

## 3. 多文件 Vite `resources/mcp` 构建、示例 Bundle 与 `local` Swarm 部署流（回应 Q8）

### 3.1 App Bundle 预构建与装配管线

`bundles/uml-viewer` 与 `bundles/uml-editor` 共用同类构建步骤（实现于各自
`scripts/lib/tasks.mjs`）：

1. **`ipab-prebuild`**（由 `prepareApp` 注入 `IPAB_BUILD_DIR` 环境变量调用）：
   - **Node 入口**：`esbuild` 打包 `src/main.ts` →
     `$IPAB_BUILD_DIR/app.cjs`（`platform: "node"`、`format: "cjs"`、`target: "node22.20"`、`bundle: true`）。
   - **多文件浏览器资源**：`vite.build` 以 `base: "./"` 将
     `src/view/index.html`（及 React + `@xyflow/react` + `elkjs` + CSS）构建至
     `$IPAB_BUILD_DIR/mcp/`，产出 `index.html` 与 `assets/*.js` /
     `assets/*.css`。
2. **`build`**：
   - 使用 `esbuild` 轻量打包定义入口并调用 `@ipab/open-sdk` 的
     `supportedTypes(definition)` 提取精确 `uml-studio` Bundle Type；
   - 调用 `@ipab/cli/devtools` 的
     `prepareApp(root, { replace: true, supportedTypes })` 生成
     `dist/prepared-app/`；
   - 调用 `@ipab/cli`
     `bundle assemble dist/prepared-app --output dist/app.car --no-import --replace`
     生成自包含 `dist/app.car`；
   - `bundles/uml-editor` 额外使用 `packages/uml-core` 的示例构造器与
     `@ipab/cli` `bundle build`
     生成多图示例内容 Bundle：`bundles/uml-editor/dist/samples/order-checkout.car`。

### 3.2 多图示例 UML Bundle：订单结账系统（Order Checkout System）

示例 Bundle 内含同一份 Logic
Backbone 与两张紧密关联的视图，用于自动化测试与本地人工验收：

- **共享 Entities（5 个）**：`customer`（`actor`）、`checkout-ui`（`component`）、`order-service`（`service`）、`payment-gateway`（`external`）、`inventory-service`（`service`）。
- **共享 Events（5 个）**：`submit-order`、`authorize-payment`、`payment-approved`、`payment-declined`、`ship-order`。
- **State Machine（`order-lifecycle`）+ State View（`view-order-state`）**：
  - 覆盖全部 5 种状态类型：`initial` → `pending`（普通态，含
    `entry`/`do`/`exit`）→ `processing`（复合态，内含子状态 `payment-pending` 与
    `reserving-stock`，以及 `payment-pending` 支付重试自环边）→
    `payment-decision`（`choice` 分支）→ `confirmed` / `failed` → `shipped` →
    `final`。
- **Interaction（`checkout-payment-flow`）+ Sequence
  View（`view-checkout-seq`）**：
  - 覆盖 4 个参与者（`customer`、`checkout-ui`、`order-service`、`payment-gateway`）、同步/异步/返回/自调用消息、`alt`（支付通过 vs 支付拒绝）与
    `opt`（库存预占）组合片段、注释，以及真实跨图链接：
    - 消息 `Submit Order` / `Payment Approved` / `Payment Declined` 分别经
      `triggersTransition` 绑定至 `order-lifecycle` 的对应迁移；
    - 2 个状态不变式（`Order == Processing`、`Order == Confirmed`）经 `stateRef`
      绑定至 `order-lifecycle` 的对应状态。

### 3.3 `local` Swarm 部署与端到端验收流程

在 `deployment` 阶段执行以下可复现命令闭环（使用工作区
`@ipab/cli@0.1.0-rc.22`）：

1. 确认本地 IPAB Daemon 运行（必要时 `ipab daemon run`
   启动前台或后台 Daemon，并通过状态命令确认健康）。
2. 将构建产物导入并发布至 `local` Swarm：
   - `uml-viewer` App Bundle → 记录 CID 并挂载至 Swarm 路径（如
     `apps/uml-viewer`）；
   - `uml-editor` App Bundle → 记录 CID 并挂载至 Swarm 路径（如
     `apps/uml-editor`）；
   - `order-checkout` 示例 UML Content Bundle → 记录 CID 并挂载至 Swarm 路径（如
     `samples/order-checkout`）。
3. 为 `uml-studio` 的 `typeCid` 注册 Viewer 与 Editor
   Binding（`ipab binding ...`），确认解析路由正确。
4. 分别以查看模式（`uml-viewer`）与编辑模式（`uml-editor`）打开
   `order-checkout`，使用 `ipab session view <sessionId> --no-open`
   获取 Daemon 托管 URL，验证：
   - `/ui/r/<assetsBundleCid>/index.html` 及关联 `assets/*.js`、`assets/*.css`
     返回 HTTP 200 与正确 MIME；
   - 浏览器中双视图正常渲染、跨图跳转可用、导出 SVG/Mermaid 正常、Editor 保存生成新 Checkpoint
     CID。

---

## 4. Phase 2 扩展预留：Agent 视觉读图（`render_view_snapshot`）

`@ipab/open-sdk@0.1.0-rc.4` 的 `ViewerQuery` / `EditorQuery`
当前将工具返回值封装为 `content: [{ type: "text", text }]` +
`structuredContent`。为使 Phase 2 引入 Agent PNG 视觉审查时零架构返工，Phase
1 在 `packages/uml-core` 中严格锁定以下衔接契约：

1. `exportSvg(doc, { viewId, elementIds, padding })`
   保持纯 TypeScript、确定性像素尺寸（明确
   `width`、`height`、`viewBox`）与自包含内嵌 CSS，不依赖任何外部字体或网络资源，可直接喂入 Phase
   2 的无头 SVG→PNG 光栅化器（如 `@resvg/resvg-js`）。
2. 局部子图参数 `elementIds` 与 `get_view` / `inspect_element` /
   `scheduleModelContext` 使用完全同一套稳定元素 ID，使 Phase 2 的
   `render_view_snapshot({ viewId, elementIds, scale })`
   能够让 Agent 先读 Backbone 摘要，再精准放大查看某局部子图的 PNG 截图。
