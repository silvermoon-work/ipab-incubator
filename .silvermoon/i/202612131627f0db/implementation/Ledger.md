# 实现记录（Ledger）：Agent-Native UML Studio（Phase 1）与 Open SDK rc.4 全仓升级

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
