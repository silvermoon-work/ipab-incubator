# 调研范围

> 本文件是 `research-scope`
> 阶段的主入口，只列出待调研的关键问题清单（不含风险或结论）。标记 `[x]`
> 为用户明确关注的核心问题，将在 `technical-spec/Spec.md` 中重点展开；标记 `[ ]`
> 为 Agent 补充调研项，将在 `technical-spec/Supplemental.md` 中沉淀。

## 待调研关键问题

| 用户关注 | 调研问题                                                                                                                                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [x]      | **Tower Project Bundle 的顶层目录与物理结构如何定义**：三正交单元（Blueprint、各层 Deliverables、Project State）在 Bundle DAG 中应如何组织（入口 manifest / `tower.json`、子目录边界、独立子 Bundle 与正交演化方式）？                                                                            |
| [x]      | **各层交付物（Deliverables）在 Tower Bundle 中的承载形态**：应采用「保存 IPAB Bundle CID / Swarm Target URI 引用」、「在 Tower Bundle DAG 中内嵌/硬链子 Bundle 目录树」，还是支持组合形态？不同形态对离线自包含、IPFS/Swarm 复用、`deriveBundle` 增量持久化及 Embedded App Session 挂载有何影响？ |
| [x]      | **Blueprint 层的开放类型契约与精确 Schema 校验机制**：Blueprint 每层应如何声明期望的精确 Schema（Type CID）及辅助元数据（类型展示名、可选显式 `appCid` / `viewUri` / 默认读写模式），Tower 宿主又如何可靠读取目标交付物 Bundle 的真实 Schema CID 以执行 State Reducing？                          |
| [x]      | **基于不可变 Bundle CID 的 `base` 血缘、共识落账与未归属历史模型**：当各层交付物本身由不可变 Bundle CID 标识时，跨层 `base` 引用、Prompt 快照、三档向下闭合共识记录及删层后的历史产物抽屉数据结构应如何精简与定型？                                                                               |
| [ ]      | **`ipab.embed/v1` 通道在 `@ipab/open-sdk@0.1.0-rc.6` 与 `@ipab/cli@0.1.0-rc.24` 中的服务端接入方式**：Tower Editor 进程如何开启 `ipab.embed/v1` 通道、校验 `session.embed` 能力，并将 `open` / `rpc` / `events` / `detach` 安全桥接给前端视图？                                                   |
| [ ]      | **前端 `createEmbeddedSessionHostBridge` 接入与切层/聚焦/降级行为**：如何管理多层切换时的 generation 防竞态、尺寸协商（`auto-height` vs `fixed`）、聚焦预览全画布呈现，以及所有 `EmbedDegradedReason` 与错误码的降级 UI？                                                                         |
| [ ]      | **嵌入式子 App 编辑保存后的新 Bundle CID 回流与父子关闭协商**：用户在嵌入式可写子 App 保存产生新 `confirmedCid` / `outputCid` 时，Tower 宿主如何监听 `status-changed` / `closed` 事件将其回写到当前层并联动重估，以及如何实现 `onShutdownRequest` 与 `dirtyPolicy` 清理？                         |
| [ ]      | **Supervisor MCP 工具契约与人机焦点上下文演进**：交付物切换为 IPAB Bundle 引用后，`read_tower` / `read_layer` / `put_deliverable` / `get_focus_context` 与 `scheduleModelContext` 应如何定义以保持单对话高效协同与「未经授权不改塔」纪律？                                                        |
| [ ]      | **仓库升级至最新 `@ipab/*` rc 版本的兼容性与跨类型示范塔选型**：升级 `open-sdk@0.1.0-rc.6`、`mcp-apps-sdk@0.1.0-rc.3`、`app-sdk@0.1.0-rc.1`、`cli@0.1.0-rc.24`、`bundle@0.1.0-rc.14` 对已有 Bundles 的影响，以及选取哪些真实 IPAB Bundle App 组合构建开箱可验的示范共识之塔？                     |
