# 测试规格（索引）：Tower Workbench 悬浮极简重构与 Blueprint 独立 Bundle / Editor 化

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）
>
> 本索引与 [test-scope/Spec.md](../test-scope/Spec.md) 中的全部 14
> 条测试用例一一对应，每条用例独立维护于
> `./cases/TC-XX.md`，包含完整的目标与关联规范、前置条件、操作步骤与可客观核验的预期结果。

## 公共测试环境与前置条件

- **Node.js 与包管理器**：遵循仓库根 `.node-version` 与 `package.json` 指定的
  `pnpm` 版本，包运行环境约束为 `engines.node >= 22.20.0`。
- **核心 SDK 版本对齐**（见根 `pnpm-workspace.yaml`
  `catalog:`）：`@ipab/cli@0.1.0-rc.25`、`@ipab/open-sdk@0.1.0-rc.11`、`@ipab/mcp-apps-sdk@0.1.0-rc.6`、`@ipab/app-sdk@0.1.0-rc.2`、`@ipab/bundle@0.1.0-rc.15`、`@ipab/bundle-builder@0.1.0-rc.15`、`@ipab/ipfs-store@0.1.0-rc.10`。
- **自动化测试入口**：全仓 `pnpm check` 及
  `@ipab/blueprint-editor`、`@ipab/tower-app`
  定向 Vitest 单元／组件／集成测试（四项全局覆盖率阈值均为 `90%`）。
- **部署端到端环境**：本机运行 `@ipab/cli@0.1.0-rc.25` IPAB Daemon，具备可用
  `local` Swarm、支持 MCP Apps 视图的宿主客户端，以及仓库内置零端口 MCP
  App（`@ipab/blueprint-editor`、`@ipab/open-note`、`@ipab/uml-editor`、`@ipab/weekly-draft-editor`、`@ipab/tower-app`）。

## 测试用例索引

| 用例编号 | 用例名称                                                                            | 测试类别      | 所属大类 | 详细规格                           |
| -------- | ----------------------------------------------------------------------------------- | ------------- | -------- | ---------------------------------- |
| TC-01    | 独立 Blueprint Schema 校验、确定性 YAML 往返与 Card Preview 生成                    | `unit`        | 实现测试 | [cases/TC-01.md](./cases/TC-01.md) |
| TC-02    | Blueprint Editor MCP 工具契约（`read_blueprint` / `update_blueprint` CAS / `save`） | `mock`        | 实现测试 | [cases/TC-02.md](./cases/TC-02.md) |
| TC-03    | Blueprint Editor 独立与内嵌双用 UI 交互                                             | `mock`        | 实现测试 | [cases/TC-03.md](./cases/TC-03.md) |
| TC-04    | `tower-project` v3 对称槽位结构、`materializeBlueprintBundle` 与离线自闭环加载      | `unit`        | 实现测试 | [cases/TC-04.md](./cases/TC-04.md) |
| TC-05    | `apps/` 内联 App 归属与三级解析优先级                                               | `unit`        | 实现测试 | [cases/TC-05.md](./cases/TC-05.md) |
| TC-06    | Blueprint 变更实时 State Reducing 与孤儿产物封存挂回                                | `unit`        | 实现测试 | [cases/TC-06.md](./cases/TC-06.md) |
| TC-07    | Supervisor MCP 工具集、授权控制面纪律与双焦点模型                                   | `mock`        | 实现测试 | [cases/TC-07.md](./cases/TC-07.md) |
| TC-08    | 全屏无壳画布与立体可拖动 Floating Capsule 交互                                      | `mock`        | 实现测试 | [cases/TC-08.md](./cases/TC-08.md) |
| TC-09    | 单一三 Tab Floating Menu 四象限避让定位与全中文闭环                                 | `mock`        | 实现测试 | [cases/TC-09.md](./cases/TC-09.md) |
| TC-10    | 串行自动联动保存队列、回流去重与轻量悬浮 Toast                                      | `mock`        | 实现测试 | [cases/TC-10.md](./cases/TC-10.md) |
| TC-11    | 通用 `EmbedSlotKey` Keep-Alive 池配额淘汰、串行闸门与未授权降级视图                 | `mock`        | 实现测试 | [cases/TC-11.md](./cases/TC-11.md) |
| TC-12    | 全仓 `pnpm check` 门禁与 v3 自闭环 CAR 资产构建校验                                 | `release-e2e` | 部署测试 | [cases/TC-12.md](./cases/TC-12.md) |
| TC-13    | 本地 `local` Swarm 发布绑定与 `@ipab/blueprint-editor` 独立打开验收                 | `manual`      | 部署测试 | [cases/TC-13.md](./cases/TC-13.md) |
| TC-14    | 本地 `local` Swarm 授权/未授权态下的 Tower MCP Apps 端到端验收                      | `manual`      | 部署测试 | [cases/TC-14.md](./cases/TC-14.md) |
