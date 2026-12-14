# 实现记录（Ledger）：Agent-Native UML Studio（Phase 1）与 Open SDK rc.4 全仓升级

## 2026-12-14 deployment 拒收后的返工（尚未重新验收）

本节是当前工作区的真实返工记录；下文提交与测试数字属于历史快照。
返工基于 `eb3bd2a`，由主会话统一管理提交和事件。本子会话未 stage、commit、push，
未写 events、未改 deployment、Tower、根配置、依赖声明、默认绑定或现有用户内容。

### 规格与实现

- requirements 移除 PNG 非目标的过时条目，以 Open SDK rc.5 / MCP Apps SDK rc.2 /
  CLI rc.23 为当前交付基线。
- research-scope 新增 Q9–Q11；technical-spec 明确共享几何、快照身份与生命周期
  责任边界；test-scope/test-spec 新增逐例 TC-022、TC-023、TC-024。
- 新增 `packages/uml-core/src/layout/state-geometry.ts`：
  - UI、SVG、PNG 共用绝对节点框、边路径、标签矩形和锚点；
  - 复合父节点移动会同时平移内部路由，单端点/大小变化会重新锚定；
    自环与旧内容中的断开路由不再分别由 UI 和导出器绘制；
  - 标签放置同时检查状态文本区、其他标签及其他边，未解决的冲突仍会报告。
- `StateDiagramCanvas.tsx` 不再调用独立的 `getBezierPath`，所有种类使用明确
  尺寸；节点形状、标题和 action 文本直接复用 SVG 图元生成器，标签也使用同一
  SVG 字体/锚点。React Flow 继续负责交互、视口和连接。
- `operators.ts` 与拖拽预览共用路由变换；Backbone、时序图及跨图语义不被修改。
- `state-elk.ts` 将迁移标签占位交给 ELK 并预留复合容器的自环空间，而非仅拉开
  示例坐标；RIGHT/DOWN 的示例跨度均有小于 4500 的回归约束。
- `queries.ts` 新增 `labelOverlaps`、`edgeNodeIntersections`、
  `labelEdgeIntersections`。负例验证阻挡连线或无法避开的标签会报告问题。
- `png.ts` 增加 `documentId`、SHA-256 `modelDigest` 及明确的宿主元数据缺口，
  不以模型摘要、私有计数器或调用者输入冒充 session/revision。
- `UmlStudioApp.tsx` 的 dirty Close 现在要求 Keep editing / Save and close /
  Discard changes and
  close；保存冲突保持打开，失败显示错误。两包 README 同步边界。
- 现场复验配色对齐（`styles.css`、`StateDiagramCanvas.tsx`、
  `SequenceDiagramCanvas.tsx`）：State 与 Sequence 画布区域统一浅色纸张底
  （`#ffffff` + 浅灰网格点，`data-canvas-surface="light"`），未选中状态迁移边与
  箭头统一为 `#1e293b`（选中高亮 `#2563eb`），与 SVG/PNG 导出完全一致；外围
  工具栏、侧栏与 Inspector 仍跟随宿主亮/暗主题。

### 本次测试用例修改（当前工作区，尚无新增 commit）

修改既有测试，不删除用例或降低门槛：

- `packages/uml-core/test/layout.test.ts`：choice、复合父节点、自环、显式布局、
  断开旧路由、长标签、RIGHT/DOWN 自动布局及视觉诊断负例。
- `packages/uml-core/test/ui-canvas-callbacks.test.tsx`：真实组件传给 React
  Flow 的尺寸与拖拽预览路径必须与 SVG 相同，不再测试已移除的独立路径算法；新增
  浅色纸张画布与 `#1e293b` 边/箭头（选中 `#2563eb`）配色回归测试。
- `packages/uml-core/test/export-interop.test.ts`：显式路径用例使用真实边界端点。
- `packages/uml-core/test/render-png.test.ts`：布局变化改变模型摘要，不伪造宿主修订。
- `packages/uml-core/test/ui-workspace.test.tsx`：dirty Close、Keep editing、
  保存冲突、保存后关闭和关闭失败提示；补充暗色宿主主题下外围壳保持 `dark` 且双
  画布保持 `data-canvas-surface="light"` 的回归断言。
- `bundles/uml-editor/test/app.test.ts`：真实 CAR/Daemon MCP 移动 choice 和复合
  父节点后保存、回读，整份模型与预期相同，Backbone 和时序图未被布局修改污染。

### 已实际执行的验证

使用 Node `26.15.0`、pnpm `11.28.12`，无安装或升级：

- 根 `pnpm check`：退出 `0`，format/build/typecheck/lint/test-ci 通过；
  test-ci 本身不包含 release-e2e，故另执行下列真实 CAR 测试。
- `pnpm --filter @ipab/uml-core test-coverage`：6 文件 / 53 tests，退出 `0`；
  Stmts `98.01%`、Branches `90.64%`、Funcs `97.60%`、Lines `98.82%`。
  新几何模块已确认进入 coverage-final，非排除文件。
- `pnpm --filter @ipab/uml-viewer --filter @ipab/uml-editor test-coverage`：
  Viewer 4 文件 / 11 tests、Editor 4 文件 / 12 tests，均退出 `0`，包含真实
  CAR/隔离 Daemon E2E。Viewer 四项为 `100 / 96.77 / 100 / 100`，
  Editor 为 `100 / 98.24 / 100 / 100`（Stmts / Branches / Funcs / Lines）。
- UML core 与两 App 的 typecheck、UML 范围 type-aware ESLint 通过。
  首次并行 lint 遇到 core dist 正在重建，构建后重跑通过；首次 root check
  发现新增 E2E matcher 的 unsafe assignment，已修复并重跑根检查通过。
- 未重复执行全仓 `pnpm test-coverage`；主会话已知的 Tower 覆盖率阻塞不在
  本次授权修改范围。UML 独立覆盖率通过不代表全仓 coverage 通过。

### 真实浏览器与 SVG/PNG 证据

为不占用尚未协调的共享 Daemon 会话额度，在本地有界 fixture 中挂载生产
`UmlStudioApp` / React Flow 组件，适配器明确不提供真实 MCP 会话或保存。
通过真实鼠标拖动 choice、复合父节点并点击 Auto-Layout：

- 稳定渲染后的 10 个节点框、10 条边路径、7 个标签框与生产 `exportSvg`
  按模型坐标逐项比较，均无超过 1 CSS px 的差异。
- 16 个节点文本锚点也已与 SVG 对照；父移动保留子节点局部坐标，Backbone 不变。
- Sequence 实际浏览器 SVG 的 17 组 / 29 个图元与导出属性比较，无几何差异。
- 真实点击 dirty Close 会显示确认，Keep editing 保持打开。
- 浏览器 Auto-Layout 后模型 SHA-256：
  `ecbc568c5eb39c04094e5be22547366045c514e3b456f4e45b6c1181b09c306d`。
- 浏览器导出的 SVG SHA-256：
  `cb4842086e266f29f4755df59a01872752ba5035135c52a05afd1001bdb175e8`。
  Node 独立产生相同模型和逐字节相同 SVG，并将其光栅化为 `2400 × 213` PNG
  （40472 bytes）；布局报告的节点/标签/边冲突项均为空。
- 本子会话 files 中保留 `uml-rework-geometry-evidence.json`、
  `uml-order-state-shared.svg`、`uml-order-state-shared.png`
  与浏览器复现 fixture。
  浏览器截图工具的捕获出现裁剪/绘制与 DOM 尺寸不一致，原始图片不被当作完整
  画面验收证据。上述是实际浏览器几何对照，不冒称新 CAR 的 MCP Apps 人工验收。

### 本地最终 CAR（已验证，未发布到共享 local 路径）

- `bundles/uml-viewer/dist/app.car`：
  `bafybeif6b7zbhx77j6gsaxecab4h3j4khmzyoszttnzsu3vk2mivyvew3u`。
- `bundles/uml-editor/dist/app.car`：
  `bafybeifphhrq57yvtybox7vmnb32uj5jcksaex56u4mslazuwma2to5vam`。
- `bundles/uml-editor/dist/samples/order-checkout.car`：
  `bafybeiads3hsl6uadg4ghmqsk2ezxq2ouvedkn5okhmqcdsyxn3hchu34m`。
- 三者均 `definition: valid / storage: verified / entry: validated`。

### 生命周期结论与未解除的边界

- 先前 `s81` 于 `2026-12-14T13:56:40.519Z` 记录
  `completed / app_exit / exitCode: 0 / saved: false`，输出仍是旧 CID；
  本子会话没有调用 close/kill。该事实不能唯一证明是谁发起终结。
- UML 旧工具栏确实无条件调用 `runtime.close()`，现已补未保存确认。
  这修复可证实的 UML 入口缺陷，不等于证明它就是 s75/s81 的终结原因。
- 发布 SDK 的 view `dispose()` 关闭客户端；显式 runtime `close()` 才调用领域
  close。Node lifecycle 遇 channel 断开走 abort。没有外仓/宿主日志链证据时，
  不推断 Daemon 或 SDK 已修复，不修改或重启保留中的长期进程。
- 当前 `ViewerQuery.execute` 上下文只有 `signal`，标准 `runEditor` 未暴露
  Query 可用的会话对象；发布 App SDK 公共上下文也没有 sessionId。
  所以权威 `sessionId` / `revision` 绑定仍未满足；快照显式返回 `null`
  并说明原因。
  需要主会话协调公开 SDK/宿主接口，不能在 UML 内伪造通过。
- 新 local 发布、新 Editor/Viewer 会话和用户重新验收仍需主会话协调。
  当前没有记录任何接受，也没有用手工改善示例替代根因修复。

### 本次精确改动文件清单（29 个，不含主会话维护的 deployment）

```text
.silvermoon/i/202612131627f0db/requirements/Spec.md
.silvermoon/i/202612131627f0db/research-scope/Spec.md
.silvermoon/i/202612131627f0db/technical-spec/Spec.md
.silvermoon/i/202612131627f0db/technical-spec/Supplemental.md
.silvermoon/i/202612131627f0db/test-scope/Spec.md
.silvermoon/i/202612131627f0db/test-spec/Spec.md
.silvermoon/i/202612131627f0db/test-spec/cases/TC-022.md
.silvermoon/i/202612131627f0db/test-spec/cases/TC-023.md
.silvermoon/i/202612131627f0db/test-spec/cases/TC-024.md
.silvermoon/i/202612131627f0db/implementation/Ledger.md
bundles/uml-editor/README.md
bundles/uml-editor/test/app.test.ts
bundles/uml-viewer/README.md
packages/uml-core/src/export/png.ts
packages/uml-core/src/export/svg.ts
packages/uml-core/src/index.ts
packages/uml-core/src/layout/state-elk.ts
packages/uml-core/src/layout/state-geometry.ts
packages/uml-core/src/operators.ts
packages/uml-core/src/queries.ts
packages/uml-core/src/ui/SequenceDiagramCanvas.tsx
packages/uml-core/src/ui/StateDiagramCanvas.tsx
packages/uml-core/src/ui/UmlStudioApp.tsx
packages/uml-core/src/ui/styles.css
packages/uml-core/test/export-interop.test.ts
packages/uml-core/test/layout.test.ts
packages/uml-core/test/render-png.test.ts
packages/uml-core/test/ui-canvas-callbacks.test.tsx
packages/uml-core/test/ui-workspace.test.tsx
```

## 实现内容（做了哪些东西）

1. **全仓依赖升级与存量 Open SDK Bundle 迁移**（commit `b172bbd`）：
   - `pnpm-workspace.yaml` 新增 `packages/*` 工作区，升级 catalog 至
     `@ipab/open-sdk@0.1.0-rc.4`、`@ipab/mcp-apps-sdk@0.1.0-rc.1`、
     `@ipab/cli@0.1.0-rc.22`，新增 `@xyflow/react@13.1.0` 与
     `elkjs@0.12.2`，并同步更新
     `minimumReleaseAgeExclude`、`pnpm-lock.yaml`、根
     `package.json`、`turbo.json` 与 `README.md`。
   - 将 `bundles/weekly-draft-editor` 与 `bundles/bug-app` 从
     `open-sdk@0.1.0-rc.3`
     迁移至 `0.1.0-rc.4` 的 `defineEditor` / `runEditor` / `bootEditorView`
     与多文件
     `resources/mcp/` 托管，统一所有脚本为 1:1 `node scripts/<same-name>.mjs`。
2. **共享核心包 `packages/uml-core`（`@ipab/uml-core`）**（commit `a4fdabf`）：
   - 实现单 Bundle 多图 `UmlDocument` Schema（`schemas/uml-studio.json`
     与 Zod 校验）、Logic Backbone + Decoupled
     Views 模型、跨图语义引用校验（`triggersTransition` /
     `stateRef`）与「订单结账系统」多图示例工厂
     `createOrderCheckoutSampleDocument()`。
   - 实现全部只读 Queries、不可变语义/布局 Operators、`elkjs`
     确定性状态图布局、纯函数时序图几何引擎、零
     DOM 纯 TS 确定性 SVG 导出器（支持整图与按 `elementIds`
     局部子图裁剪）、Mermaid
     双向导入/导出器（`stateDiagram-v2` 与 `sequenceDiagram`）与
     `scheduleModelContext`
     选区上下文映射器。
   - 实现共享 React 双画布 UI（`UmlStudioApp`、`StateDiagramCanvas`、`SequenceDiagramCanvas`、
     `InspectorPanel`、`MermaidDialog`、`styles.css`），按 `viewer` / `editor`
     模式严格隔离交互。
3. **两层 IPAB App Bundles（`bundles/uml-viewer` &
   `bundles/uml-editor`）**（commit `5d199b4`）：
   - 实现只读 `bundles/uml-viewer`（`@ipab/open-sdk/viewer` +
     `viewer/view`，严格仅注册只读
     Queries、`session_state` 与 `close`）与可写
     `bundles/uml-editor`（`@ipab/open-sdk/editor`
     - `editor/view`，注册 Queries + 串行 Operators +
       `save`/`close`/`session_suspend`）。
   - 两包均使用 Vite 多文件构建输出至 `resources/mcp/`（`index.html` +
     `assets/*.js` + `assets/*.css`），共享精确 Bundle Type CID
     `bafyreichn6orkodoxroxi5hirk66af4y3hpbbrt3jrpe4nuky7kijmbfbm`；`uml-editor`
     构建同时产出
     `dist/samples/order-checkout.car` 多图示例内容 Bundle。
4. **独立 Code Review 审查与缺陷修复**（commit `98c96b8`）：
   - 修复受控 `<ReactFlow>` 缺少 `onNodesChange` 导致拖拽卡顿的问题；
   - 修复 `+ Add State` / `+ Add Message` 与 `importMermaid`
     在删除元素或视图后的 ID 碰撞覆盖问题；
   - 修复 Inspector 无法清空 State 的 `entryAction` / `doActivity` /
     `exitAction` 以及编辑
     Transition / Message 时丢弃 `description` 的问题；
   - 修复 0 视图文档下点击「Import Mermaid」无响应与 `MermaidDialog`
     报错的问题。
5. **验收反馈 UI 布局优化**（commits `47f6107`、`b850733`）：
   - 移除状态图画布上方拥挤的 bubble 元素条，将当前视图元素大纲（States/Transitions
     与 Participants/Messages/Fragments/Invariants）收进左侧栏可折叠 `Outline`
     树（`Views` 与 `Outline` 默认展开，`Entities`/`Events` 可折叠）；
   - 修复 `html`/`body`/`#app` 与 `.uml-studio`
     视口高度链，使画布 100% 占满视口高度、消除下方留空；
   - 优化 `scheduleModelContext` 文本前缀，以当前选中元素类型与名称开头（如
     `State: Payment Decision` /
     `Message: Submit Order`），提升聊天上下文气泡可读性。
6. **升级 Open SDK `rc.5` 原生多模态契约与离线读图能力**（commits
   `82347bc`、`bba96a8`、`fe36bfc`）：
   - 全仓升级至
     `@ipab/mcp-apps-sdk@0.1.0-rc.2`、`@ipab/open-sdk@0.1.0-rc.5`、`@ipab/cli@0.1.0-rc.23`，完成全部
     8 个包对原生 `CallToolResult`、`{ model, result? }` Operator 及 `isError`
     校验的迁移（含
     `bug-app`、`weekly-draft-editor`、`markdown-reader`、`uml-core`、`uml-viewer`、`uml-editor`）；
   - 在 `packages/uml-core` 新增 Node 专属子路径
     `@ipab/uml-core/render`（`@resvg/resvg-wasm@2.6.2`
     - `dejavu-fonts-ttf@2.37.3`，Brotli 压缩嵌入 `app.cjs` 零运行时
       `node_modules`
       依赖，含 768 KiB `CallToolResult` 字节预算自动降采样保护）；
   - 在 `bundles/uml-viewer`（9 个只读 Query）与 `bundles/uml-editor`
     暴露原生多模态 Query `render_view_snapshot`（支持整图与 `elementIds`
     局部子图裁剪，返回 `text` + `image/png` + `structuredContent`）。

## 测试用例变更记录

- **新增**：
  - `packages/uml-core/test/schema-validate-operators.test.ts`（`TC-003`–`TC-005`）—
    commit `a4fdabf`
  - `packages/uml-core/test/layout.test.ts`（`TC-006`–`TC-007`）— commit
    `a4fdabf`
  - `packages/uml-core/test/export-interop.test.ts`（`TC-012`–`TC-014`）— commit
    `a4fdabf`，回归补充于 commit `98c96b8`
  - `packages/uml-core/test/ui-workspace.test.tsx`（`TC-008`–`TC-011`）— commit
    `a4fdabf`，回归补充于 commit `98c96b8`
  - `packages/uml-core/test/ui-canvas-callbacks.test.tsx`（`TC-008`–`TC-009`）—
    commit `a4fdabf`，回归补充于 commit `98c96b8`
  - `bundles/uml-viewer/test/{viewer,main,app}.test.ts`、`bundles/uml-viewer/test/view.test.tsx`（`TC-015`,
    `TC-017`）— commit `5d199b4`
  - `bundles/uml-editor/test/{editor,main,app}.test.ts`、`bundles/uml-editor/test/view.test.tsx`（`TC-016`,
    `TC-017`）— commit `5d199b4`
- **修改**：
  - `bundles/weekly-draft-editor/test/{app,browser,draft,main}.test.ts`（`TC-001`）—
    commit `b172bbd`
  - `bundles/bug-app/test/{app,browser,bug,fixtures,main}.test.ts`（`TC-002`）—
    commit `b172bbd`
- **删除**：
  - `bundles/bug-app/test/web.test.ts`（对应已移除的旧 `rc.3`
    `src/web.ts`，等效能力已覆盖于 `app.test.ts` / `browser.test.ts`）— commit
    `b172bbd`
- **提交 commit**：`b172bbd`、`a4fdabf`、`5d199b4`、`98c96b8`、`47f6107`、`b850733`、`82347bc`、`bba96a8`、`fe36bfc`

## 验证记录（验了哪些东西）

在包含全部实现、UI 布局优化与 `rc.5`
原生多模态读图 commit（`fe36bfc`）的快照上实际执行全仓门禁，均退出码
`0` 通过（覆盖 `TC-001`–`TC-018` 及 `render_view_snapshot`
单元测试与真实 CAR 集成测试）：

- `pnpm check`（`format-check`、`build` 8/8、`typecheck`
  9/9、`eslint --max-warnings=0`、`test-ci`）：**PASS**（0 errors, 0 warnings）
- `pnpm test-coverage`（含全部 `unit`、`mock` 与真实 CAR / IPAB `release-e2e`
  集成测试，15/15 Turbo tasks）：**PASS**，全部 8 个工作区包四项覆盖率均 ≥ 90%：
  - `@ipab/uml-core`（含 `render-png.test.ts`）：Stmts `98.03%` | Branches
    `90.32%` | Funcs `97.67%` | Lines `98.86%`
  - `@ipab/uml-viewer`：Stmts `100%` | Branches `96.77%` | Funcs `100%` | Lines
    `100%`
  - `@ipab/uml-editor`：Stmts `100%` | Branches `98.24%` | Funcs `100%` | Lines
    `100%`
  - `@ipab/bug-app`：Stmts `98.56%` | Branches `91.16%` | Funcs `100%` | Lines
    `99.74%`
  - `@ipab/weekly-draft-editor`：Stmts `98.82%` | Branches `93.42%` | Funcs
    `100%` | Lines `99.57%`
  - `@ipab/uml-viewer`（11 tests）：Stmts `100%` | Branches `95.65%` | Funcs
    `100%` | Lines `100%`
  - `@ipab/uml-editor`（12 tests）：Stmts `100%` | Branches `97.95%` | Funcs
    `100%` | Lines `100%`
  - `@ipab/bug-app`（15 tests）：Stmts `98.54%` | Branches `91.32%` | Funcs
    `100%` | Lines `99.74%`
  - `@ipab/craft-app`（15 tests）：Stmts `97.06%` | Branches `90.90%` | Funcs
    `98.87%` | Lines `97.85%`
  - `@ipab/markdown-reader`（26 tests）：Stmts `97.68%` | Branches `92.34%` |
    Funcs `97.29%` | Lines `98.21%`
  - `@ipab/office-opener`（22 tests）：Stmts `100%` | Branches `100%` | Funcs
    `100%` | Lines `100%`
  - `@ipab/weekly-draft-editor`（24 tests）：Stmts `99.19%` | Branches `93.75%`
    | Funcs `100%` | Lines `100%`
