# 调研范围：Craft & Blueprint 通用分层造物与渐进具象化 Bundle

本文档列出实现 `craft` + `blueprint` 通用分层造物协议与 Craft 宿主可视化 Web App
前需要确认的关键调研问题；针对当前仓库与已发布 `@ipab/*` 包的实证调研记录见
[Findings.md](./Findings.md)。

## 待调研关键问题

| 用户关注 | 编号 | 调研问题                                                                                                                                                                                                                                                                                                                                  |
| -------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [x]      | Q1   | `@ipab/bundle`（`0.1.0-rc.11`）对 `application/yaml` 入口、单文件 `.bundle-type.yaml`（JSON Schema draft 2020-12）与目录树的校验边界是什么？是否支持 `blueprint.yaml` 与 `craft.yaml` 直接作为 Bundle 入口？                                                                                                                              |
| [x]      | Q2   | `@ipab/bundle-builder`（`0.1.0-rc.11`）如何通过 `imports` 构造真正的 UnixFS DAG 硬链（包括同一子 DAG 被 `levels/<id-1>/base` 与 `levels/<id-0>` 复用、以及未共识层直接硬链下层壳）？                                                                                                                                                      |
| [x]      | Q3   | `@ipab/cli`（`0.1.0-rc.16`）运行时注入的 `ipab` `AppContext` 提供了哪些 DAG 读取能力（`inspectBundle`、`readBlock`、`readFile`）？宿主服务端能否直接基于 `readBlock` 解析 UnixFS DAG 目录节点以获取任意子路径的精确 CID，从而严格判定 `CID(levels/<L_i>) == CID(levels/<L_{i-1}>)` 与 `CID(levels/<L_i>/base) == CID(levels/<L_{i-1}>)`？ |
| [x]      | Q4   | Craft 宿主 Web App（基于 `@ipab/web-app-sdk` + React 19 + Vite 8）如何通过 `readResource` / RPC 安全、确定性地向浏览器提供每个楼层硬链的 `blueprint/levels/<id>/viewer/` 模块，并在运行时向 Viewer 工厂函数注入宿主 React 依赖、内嵌渲染为 React Component？                                                                              |
| [x]      | Q5   | 当 `craft` 修改 `overrides/<id>/`（项目级 `instructions.md` 或 `skills/` 增减）时，如何保证 UnixFS Merkle DAG 中任意 `levels/<id>/` 层壳的 CID 完全不变？                                                                                                                                                                                 |
| [ ]      | Q6   | 现有 `bundles/*` 包（`markdown-reader`、`weekly-draft-editor`、`bug-app`、`office-opener`）在 `package.json`、`scripts/*.mjs`、`ipab.yaml`、`tsconfig*.json`、`vite.config.mjs`、Vitest 覆盖率门槛（90%）与 ESLint 严格类型检查上的工程约定是什么？                                                                                       |
| [ ]      | Q7   | `@ipab/cli` 在离线/本地构建与验证阶段如何打包 `app.car` 及示例 `blueprint` / `craft` CAR 文件，并如何在无远程 Swarm 依赖下完成导入与本地验证？                                                                                                                                                                                            |
