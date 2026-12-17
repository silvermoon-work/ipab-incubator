# 调研范围

> 本文件是 `research-scope`
> 阶段的主入口，只列出待调研的关键问题清单（不含风险或结论）。标记 `[x]`
> 为用户明确关注的核心问题，将在 `technical-spec/Spec.md` 中重点展开；标记 `[ ]`
> 为 Agent 补充调研项，将在 `technical-spec/Supplemental.md` 中沉淀。

## 待调研关键问题

| 用户关注 | 调研问题                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [x]      | **独立 Blueprint Content Bundle 的 Schema 设计与 `@ipab/blueprint-editor` 双用协议契约**：独立的 `blueprint` Content Bundle（`blueprint.yaml` 与 `.bundle-preview.yaml`）应如何定义 Type Schema、YAML 编解码及 Card Preview 生成规则？`@ipab/blueprint-editor` 作为独立 Open App（MCP App）同时支持 IPAB 独立打开与 `ipab.embed/v1` 内嵌时，其在 `save` 回流、`readOnly` 控制及层/Schema/共识水位/嵌入提示/Prompt 编辑交互上应遵循怎样的协议契约？                         |
| [x]      | **`tower-project` 对称槽位结构与内联 App 归属关系设计**：在去除旧版 v2 兼容包袱后，独立 Blueprint Bundle 与 `deliverables/<layerId>/` 在父包 DAG 内应如何实现对称的 CAS 内联存储、版本槽位命名与历史轨迹保留？`blueprint/apps/<layerId>/` 中各层内联 App 与 Blueprint Editor 内联 App 的物理存放位置、解析优先级及归属关系应如何界定，同时确保删层后孤儿产物与共识历史完整封存且 Blueprint 变更即时触发全塔 State Reducing？                                               |
| [x]      | **内嵌子 App 保存回流与浮层原子操作的自动联动保存及并发控制机制**：当内嵌交付物子 App 或 Blueprint Editor 保存产生新 CID 回流父包，或用户在悬浮面板执行确认共识、留意见、解决意见、绑定 CID、挂回未归属产物等单步操作时，父包「绑定新 CID → 重读 inspection / Blueprint → 重算 State Reducing → 自动触发父包 `save()`」应如何串行化调度并与 `expectedModelHash` CAS 并发控制协同？保存成功（自动淡出）与失败/冲突（常驻支持「重试保存」）的轻量悬浮 Toast 交互应如何设计？ |
| [x]      | **立体可拖动 Floating Capsule 与单一三 Tab Floating Menu（方案 B）的视觉分层与防 iframe 拖拽冲突方案**：在移除五层重壳与普通/聚焦双模式、保留全屏画布的前提下，悬浮胶囊与单一三 Tab 面板（「塔导航」「共识与意见」「会话」）如何通过多层柔和投影、磨砂玻璃、高光描边与微浮起动效建立清晰的空间层次？胶囊自由拖动边界约束、经过嵌入式 `<iframe>` 时的透明全屏防吞事件遮罩与 pointer capture 方案，以及面板的视口自动避让定位、状态编码与关闭交互应如何协同设计？            |
| [ ]      | **嵌入式子 App Keep-Alive 会话池配额淘汰与未授权白名单优雅降级策略**：将 `@ipab/blueprint-editor` 纳入嵌入式子 App Keep-Alive 会话池后，会话池的复用键、配额上限与淘汰（`detach` / `dirtyPolicy`）策略应如何与 Daemon `maxEmbedsPerParent` 限制及关闭协商协同？当宿主未授予 `session.embed` 白名单或目标内嵌 App 不可用时，交付物画布与 Blueprint 入口应如何优雅降级为可读结构摘要与独立打开指引？                                                                         |
| [ ]      | **Supervisor MCP Server 工具集适配对称 Blueprint 模型与双焦点模型演进**：面对对称的独立 Blueprint Bundle 槽位结构，Supervisor MCP Server 应如何演进并精简读塔、读写交付物、提交重估建议及授权控塔工具契约以坚守「未经 Director 授权不得主动改塔」纪律？`get_focus_context` 与 `set_focus` 应如何准确表达并切换「具体交付物层（含层 ID、Schema CID、当前 Bundle CID）」与「Blueprint（含当前 Blueprint Bundle CID）」两类焦点？                                             |
| [ ]      | **新增工作区包 `bundles/blueprint-editor/` 的 Monorepo 集成与示例 CAR 依赖链规范**：新增 `bundles/blueprint-editor/`（`@ipab/blueprint-editor`）接入仓库时，应如何对齐 `pnpm-workspace.yaml`、`turbo.json`、`eslint.config.js`、`tsconfig`、`vitest` 共享配置与检查门禁？`blueprint-editor` 的 `dist/app.car` 及示例 Blueprint CAR 与 `tower-app` 示例 CAR（内联异构交付物、独立 Blueprint Bundle 与内联编辑器）之间的构建依赖链应如何组织？                               |
