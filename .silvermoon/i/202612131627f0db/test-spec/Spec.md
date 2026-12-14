# 测试规格（索引）：Agent-Native UML Studio（Phase 1）与 Open SDK rc.4 升级

本文档承接
[test-scope/Spec.md](../test-scope/Spec.md)，为每条测试场景建立独立用例文件（`cases/TC-*.md`），分别记录前置条件、操作步骤与可客观验证的预期结果。

## 公共测试环境与前置条件

拒收返工以 Open SDK `0.1.0-rc.5`、MCP Apps SDK `0.1.0-rc.2`、
CLI `0.1.0-rc.23` 为当前基线；下列 rc.4 迁移用例保留历史目的，不回退依赖。
新增拒收回归用例必须先于重新部署验收执行，不能用覆盖率或静态资源 HTTP 200 替代。

- Node.js 版本匹配根目录 `.node-version`（`>=22.20.0`），使用根目录
  `package.json` 指定的 `pnpm` 与工作区 `catalog`
  锁定依赖（`@ipab/open-sdk@0.1.0-rc.4`、`@ipab/mcp-apps-sdk@0.1.0-rc.1`、`@ipab/cli@0.1.0-rc.22`）；
- 自动化测试通过 Vitest（`--root . --config ../../vitest.config.ts`）执行，纯逻辑运行于 Node 环境，React 画布与前端挂载测试运行于
  `jsdom` 环境，不依赖外部网络；
- 部署测试使用本地构建产物
  `bundles/uml-viewer/dist/app.car`、`bundles/uml-editor/dist/app.car` 与
  `bundles/uml-editor/dist/samples/order-checkout.car`，配合本地
  `@ipab/cli@0.1.0-rc.22` 与 `local` Swarm Daemon 执行。

## 实现测试（自动化）

| 编号     | 所属模块                  | 测试用例                                                                                                  | 标签                            |
| -------- | ------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `TC-001` | 存量迁移（`rc.3 → rc.4`） | [TC-001：`bundles/weekly-draft-editor` 迁移至 `rc.4` 并通过单测与构建](./cases/TC-001.md)                 | `unit` / `mock` / `release-e2e` |
| `TC-002` | 存量迁移（`rc.3 → rc.4`） | [TC-002：`bundles/bug-app` 迁移至 `rc.4` 并通过单测与构建](./cases/TC-002.md)                             | `unit` / `mock` / `release-e2e` |
| `TC-003` | `uml-core` 模型与校验     | [TC-003：合法单 Bundle 多图 `diagram.json` 通过 Schema 与语义校验](./cases/TC-003.md)                     | `unit`                          |
| `TC-004` | `uml-core` 模型与校验     | [TC-004：重复 ID、循环复合状态与非法跨图引用显式报错](./cases/TC-004.md)                                  | `unit`                          |
| `TC-005` | `uml-core` 模型与校验     | [TC-005：Backbone 删除算子的引用保护与级联清理契约](./cases/TC-005.md)                                    | `unit`                          |
| `TC-006` | `uml-core` 布局与双画布   | [TC-006：`elkjs` 状态图确定性布局、复合状态与自环边几何](./cases/TC-006.md)                               | `unit`                          |
| `TC-007` | `uml-core` 布局与双画布   | [TC-007：时序图纯几何引擎（激活条、6 类消息、片段与不变式）](./cases/TC-007.md)                           | `unit`                          |
| `TC-008` | `uml-core` 布局与双画布   | [TC-008：State Diagram 画布在 Viewer/Editor 双模式下的交互与只读边界](./cases/TC-008.md)                  | `unit` / `mock`                 |
| `TC-009` | `uml-core` 布局与双画布   | [TC-009：Sequence Diagram 画布在 Viewer/Editor 双模式下的交互与排序编辑](./cases/TC-009.md)               | `unit` / `mock`                 |
| `TC-010` | 选区上下文映射            | [TC-010：画布点击选中经 `scheduleModelContext` 推送结构化 Backbone 与跨图上下文](./cases/TC-010.md)       | `unit` / `mock`                 |
| `TC-011` | 选区上下文映射            | [TC-011：画布清空选中与视图切换时的上下文刷新行为](./cases/TC-011.md)                                     | `unit` / `mock`                 |
| `TC-012` | SVG 与 Mermaid 互操作     | [TC-012：纯 TypeScript 无 DOM 确定性整图 SVG 导出（State & Sequence）](./cases/TC-012.md)                 | `unit`                          |
| `TC-013` | SVG 与 Mermaid 互操作     | [TC-013：按 `elementIds` 裁剪局部子图 SVG 导出与紧致 `viewBox`](./cases/TC-013.md)                        | `unit`                          |
| `TC-014` | SVG 与 Mermaid 互操作     | [TC-014：`stateDiagram-v2` 与 `sequenceDiagram` Mermaid 双向导入/导出及报错](./cases/TC-014.md)           | `unit`                          |
| `TC-015` | 两层 App Bundle 与门禁    | [TC-015：`bundles/uml-viewer` 严格只读 MCP Server 契约验证](./cases/TC-015.md)                            | `unit` / `mock`                 |
| `TC-016` | 两层 App Bundle 与门禁    | [TC-016：`bundles/uml-editor` 串行 Operators、`save` 生命周期与 Codec 往返](./cases/TC-016.md)            | `unit` / `mock`                 |
| `TC-017` | 两层 App Bundle 与门禁    | [TC-017：Vite 多文件 `resources/mcp` 构建、`app.car` 与 `order-checkout.car` 装配校验](./cases/TC-017.md) | `release-e2e`                   |
| `TC-018` | 两层 App Bundle 与门禁    | [TC-018：仓库根目录全量 `pnpm check` 与 `pnpm test-coverage`（≥ 90%）通过](./cases/TC-018.md)             | `unit` / `mock` / `release-e2e` |
| `TC-022` | 统一几何拒收回归          | [TC-022：拖拽、复合状态、自环、长标签与自动布局的一致几何](./cases/TC-022.md)                             | `unit` / `mock`                 |
| `TC-023` | 快照身份                  | [TC-023：快照身份与宿主元数据边界](./cases/TC-023.md)                                                     | `unit` / `release-e2e`          |

## 部署测试（端到端／手工）

| 编号     | 所属场景                 | 测试用例                                                                                                            | 验证方式     |
| -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------- | ------------ |
| `TC-019` | `local` Swarm 发布与绑定 | [TC-019：发布 `uml-viewer`、`uml-editor` 与 `order-checkout` 至 `local` Swarm 并注册 Binding](./cases/TC-019.md)    | 端到端 CLI   |
| `TC-020` | 多文件托管与只读查看     | [TC-020：以 `uml-viewer` 打开示例 Bundle 并验证 `/ui/r/<assetsBundleCid>/` 多文件托管与只读交互](./cases/TC-020.md) | 端到端／手工 |
| `TC-021` | 多文件托管与可写编辑     | [TC-021：以 `uml-editor` 打开示例 Bundle 并验证画布编辑、自动布局、Mermaid 导入与 `save` 持久化](./cases/TC-021.md) | 端到端／手工 |
| `TC-024` | 真实画布与生命周期       | [TC-024：真实浏览器几何对照、保存重开与关闭边界](./cases/TC-024.md)                                                 | 端到端／手工 |
