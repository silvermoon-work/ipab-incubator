# 测试规格（索引）：Tower App 基于 IPAB Embedded App Session 的开放式层渲染改造

> 本索引对应 [test-scope/Spec.md](../test-scope/Spec.md) 中的全部 13
> 条测试用例，每条用例独立维护于
> `./cases/TC-XX.md`，包含完整的前置条件、操作步骤与预期结果。

## 公共测试环境与前置条件

- **Node.js 与包管理器**：遵循仓库根 `.node-version` 与 `package.json` 指定的
  `pnpm` 版本。
- **核心 SDK 版本对齐**：`@ipab/cli@0.1.0-rc.25`、`@ipab/open-sdk@0.1.0-rc.7`、`@ipab/mcp-apps-sdk@0.1.0-rc.4`、`@ipab/app-sdk@0.1.0-rc.2`、`@ipab/bundle@0.1.0-rc.15`、`@ipab/bundle-builder@0.1.0-rc.15`、`@ipab/ipfs-store@0.1.0-rc.10`。
- **自动化测试入口**：`pnpm check` 及 `@ipab/tower-app` 定向单元测试（Vitest）。
- **部署端到端环境**：本机运行最新 `@ipab/cli@0.1.0-rc.25` Daemon，具备可用
  `local` Swarm 与内置仓库零端口 MCP
  App（`@ipab/open-note`、`@ipab/uml-editor`、`@ipab/weekly-draft-editor`）。

## 测试用例索引

| 用例编号 | 用例名称                                                        | 测试类别      | 所属大类 | 详细规格                           |
| -------- | --------------------------------------------------------------- | ------------- | -------- | ---------------------------------- |
| TC-01    | 全 YAML 读写、顺序+UTC 时间戳槽位与 Card Preview 生成           | `unit`        | 实现测试 | [cases/TC-01.md](./cases/TC-01.md) |
| TC-02    | 按层内联 App 三级解析、CAS 去重与删层整袋保留/挂回              | `unit`        | 实现测试 | [cases/TC-02.md](./cases/TC-02.md) |
| TC-03    | 多级水位爬升、精确 Schema CID 校验与不可达处理                  | `unit`        | 实现测试 | [cases/TC-03.md](./cases/TC-03.md) |
| TC-04    | 重估信号联动与非破坏性变更隔离                                  | `unit`        | 实现测试 | [cases/TC-04.md](./cases/TC-04.md) |
| TC-05    | `ipab.embed/v1` 通道转发、`scoped-app` 边界与未授权降级         | `mock`        | 实现测试 | [cases/TC-05.md](./cases/TC-05.md) |
| TC-06    | `onShutdownRequest` 关闭协商与活跃子会话清理                    | `mock`        | 实现测试 | [cases/TC-06.md](./cases/TC-06.md) |
| TC-07    | `<EmbeddedDeliverableFrame />` 挂载、快速切层防竞态与聚焦热切换 | `mock`        | 实现测试 | [cases/TC-07.md](./cases/TC-07.md) |
| TC-08    | 裸 CID 子 Editor `save` 双路径回流与全塔联动重估                | `mock`        | 实现测试 | [cases/TC-08.md](./cases/TC-08.md) |
| TC-09    | Card Preview 三处复用、共识历史时间线与统一降级视图             | `mock`        | 实现测试 | [cases/TC-09.md](./cases/TC-09.md) |
| TC-10    | Supervisor MCP 工具契约、缩略图按需隔离与控塔纪律               | `mock`        | 实现测试 | [cases/TC-10.md](./cases/TC-10.md) |
| TC-11    | 三层异构单根自闭环 CAR 构建、本地 Swarm 发布与 Schema 绑定      | `release-e2e` | 部署测试 | [cases/TC-11.md](./cases/TC-11.md) |
| TC-12    | 授权白名单下的真实异构内嵌渲染、编辑保存与重开无损验收          | `manual`      | 部署测试 | [cases/TC-12.md](./cases/TC-12.md) |
| TC-13    | 未授权白名单与受限场景的真实降级对照验收                        | `manual`      | 部署测试 | [cases/TC-13.md](./cases/TC-13.md) |
