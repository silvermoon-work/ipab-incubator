# 补充设计：Embedded App Session 协议接入、回流机制与工程升级方案

> 本文件回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为 `[ ]`
> 的 5 个工程支撑问题，与核心设计 [Spec.md](./Spec.md) 配套。

---

## 其他补充问题（调研结果与架构方案）

### 补充问题 1：`ipab.embed/v1` 通道服务端接入与 `@ipab/cli@0.1.0-rc.24` 平台边界

#### 源码实测事实（`@ipab/cli@0.1.0-rc.24`）

1. **精确通道与方法契约**（`dist/daemon-embed-session.js`）：
   - 通道名：`IPAB_EMBED_CHANNEL_NAME = "ipab.embed/v1"`，要求能力：`IPAB_EMBED_CAPABILITY = "session.embed"`。
   - 支持标准 JSON-RPC 2.0 请求
     `{ jsonrpc: "2.0", id, method, params }`，**4 个裸方法名**为：
     - `"open"`：`EmbedSessionOpenRequest`（`scoped-app` 仅允许
       `kind: "target"`；`kind: "session"` 会返回 `EMBED_FORBIDDEN`）→ 返回
       `EmbedSessionHandle`（`mcp-app` / `web-app` / `none`）。
     - `"rpc"`：`{ embedId, payload: EmbedJsonRpcRequest }` → 转发
       `tools/call`、`resources/read`、`ui/update-model-context`、`tools/list`、`resources/list`；当
       `readOnly: true` 时自动拦截写工具并返回 `EMBED_READ_ONLY`。
     - `"events"`：`{ embedId, afterSeq?, timeoutMs? }` → 长轮询返回
       `{ embedId, seq, snapshot, events }`。
     - `"detach"`：`{ embedId, dirtyPolicy?: "negotiate-close" | "keep-detached", graceMs?: number }`
       → 返回 `EmbedDetachResult`。
   - 默认配额：`maxEmbedDepth: 1`、`maxEmbedsPerParent: 4`、`ephemeralCleanupGraceMs: 1500`。
2. **重要平台现状披露（`cli@0.1.0-rc.24` 第三方 App 权限缺口）**：
   经逐行核验 `@ipab/cli@0.1.0-rc.24` 源码：
   - `ipab.yaml`（`dist/app-authoring.js`）目前仅允许 `entry` / `resources` /
     `supportedSchemas` / `app` / `build`，尚无 `capabilities` 声明字段；
   - `DaemonService`（`dist/daemon-api.js:5309,6449`）实例化第三方 Open App 的
     `ContextHandler` 时 `grantedCapabilities` 默认为空集合，导致第三方 App 调用
     `context.openChannel("ipab.embed/v1")` 在当前 `rc.24` 生产 Daemon 中会收到
     `CHANNEL_FORBIDDEN`；
   - `daemon-static-assets.js`（第 125、292 行）仅对
     `isSessionEmbedCapable(sessionId)`（当前仅内建 System
     Console 或测试注入）的宿主 `/ui/r/` 响应放开
     `frame-src http://127.0.0.1:<port>/ui/r/`，否则默认为 `frame-src 'none'`。

#### 工程应对策略：协议完整落地 + 零阻塞优雅降级

1. **服务端完整接入 `ipab.embed/v1`**：
   - 在 Tower App 服务端封装 `EmbedChannelBridge`：启动时检测
     `context.capabilities.has("session.embed")` 并延迟打开
     `context.openChannel("ipab.embed/v1")`；
   - 通过 MCP Query/Operator 封装
     `embed_open`、`embed_rpc`、`embed_events`、`embed_detach`
     四个桥接入口（并在服务端严格校验 `embedId` 归属当前 Tower 会话、管理活跃
     `embedId` 集合）；
   - 当宿主机 Daemon 尚未授予 `session.embed`（或抛出
     `CHANNEL_FORBIDDEN`）时，桥接明确返回
     `{ available: false, reason: "capability_not_granted", message: "..." }`，绝不崩溃 Tower 主会话。
2. **完整测试与前瞻就绪**：
   - 单元测试与集成测试用标准 `ipab.embed/v1` JSON-RPC 假通道 +
     `createEmbeddedSessionHostBridge` 端到端验证全部生命周期与状态机；
   - 在当前 `cli@0.1.0-rc.24` 真实 Daemon 中，Tower 工作台自动无缝降级为「Bundle
     Card Preview 富卡片 + 文件清单 + 独立打开命令」视图，一旦上游
     `@ipab/cli`（如 `rc.25`）向声明能力的第三方 Open App 开放 `session.embed` +
     `allowEmbedFrames`，Tower
     App 无需改写协议代码即可直接亮起完整交互式子 App 内嵌渲染。
   - **上游 `silvermoon-work/ipab`
     放开第三方 App 嵌入与运行期 O(1) 硬链保存的 4 处最小坐标**（供后续上游跟进）：
     1. `app-authoring.ts` / `ipab.yaml` 允许声明可选
        `capabilities: ["session.embed"]`；
     2. `daemon-api.ts` 将 App 声明并经策略允许的能力传入
        `ContextHandler({ grantedCapabilities })`；
     3. `daemon-static-assets.ts` 将持有 `session.embed` 的会话标记为
        `isSessionEmbedCapable`，放行其 `/ui/r/` 的 `frame-src`；
     4. `space.ts` 的 `deriveBundle` 支持 `{ cid: string }` 子树硬链条目（与
        Layer 0 `OutputContent` 对齐），使运行态内联大体积 App Bundle 与子
        Content Bundle 升级为 O(1) 零字节拷贝。

---

### 补充问题 2：前端 `createEmbeddedSessionHostBridge` 挂载、切层、聚焦与降级

#### 调研事实（`@ipab/mcp-apps-sdk@0.1.0-rc.3`）

- 沙箱化 MCP App 父视图**必须使用 Mode A**：调用
  `createEmbeddedSessionHostBridge({ handle, iframe, container, transport, controlParams, generation, onStateChange, onReady, onStatusChanged, onClosed, onError })`，由桥接内部把
  **`iframe.src = handle.frameUrl`** 挂载到同 Daemon 静态资产
  `/ui/r/<assetsCid>/...`，并通过 `transport: { rpc, events }`
  经由父 MCP 工具转发至 Daemon。
- **不能**在沙箱化 MCP App 中直接用 `handle.embedShellUrl`（其带
  `X-Frame-Options: SAMEORIGIN` 与
  `frame-ancestors 'self'`，仅供同源 Daemon 页面使用）。

#### 设计结论

1. **受控单活子会话与 generation 防竞态**：
   - Tower 前端封装 `<EmbeddedDeliverableFrame />` React 组件，维护单调递增
     `generationRef`；
   - 切换层或当前层 `bundleCid` 变更时：先递增 `generation`，dispose 旧
     `EmbeddedSessionHostBridge` 并异步调用
     `embed_detach(prevEmbedId, { dirtyPolicy: "negotiate-close" })`，再按新层
     `bundleCid`（及 `embed.appCid` / `embed.viewUri` / `readOnly`）调用
     `embed_open`；任何过期 `generation`
     的异步返回直接丢弃，杜绝快速切层时的串台与配额耗尽（远低于
     `maxEmbedsPerParent = 4`）。
2. **尺寸与模式策略**：
   - **常规「交付物面」**：`sizing: { mode: "auto-height", width: { kind: "fill" }, minHeight: 460, maxHeight: 1600, initialHeight: 560 }`、`displayMode: "inline"`；
   - **「聚焦预览」模式**：`sizing: { mode: "fixed", width: { kind: "fill" }, height: viewportHeight - 64 }`、`displayMode: "fullscreen"`，通过
     `bridge.updateControlParams(...)` 热切换，不重新销毁子会话。
   - **只读/编辑切换**：在交付物面顶部提供清晰的「只读预览 / 允许编辑」切换开关，同步透传到
     `readOnly`（切为可写时需重新 `embed_open` 以解除 Daemon 侧
     `EMBED_READ_ONLY` 拦截）。
3. **统一降级视图（融合 Card Preview）**：
   - 覆盖全部
     `EmbedDegradedReason`（`blocked-by-host-csp`、`mount-timeout`、`init-timeout`、`web-app-only`、`no-ui`、`child-crashed`）、`EmbedErrorCode`（`EMBED_NO_APP_BOUND`、`EMBED_FORBIDDEN`、`EMBED_CYCLE_DETECTED`、`EMBED_MAX_DEPTH_EXCEEDED`
     等）及 `capability_not_granted`；
   - 降级面板统一展示：**① 明确的中文原因与排查提示 → ② 该层 Bundle 的 Card
     Preview 富卡片（标题、描述、静态缩略图）→ ③ 精确 Schema CID、Bundle
     CID、文件清单与可一键复制的 `ipab open` 独立打开命令**。

---

### 补充问题 3：嵌入式子 App 编辑保存后的新 Bundle CID 回流与关闭协商

#### 调研事实

- 可写子 App 执行 `save` 后，Daemon 会更新 `session.confirmedCid` 并立即唤醒
  `events` 长轮询，触发 `createEmbeddedSessionHostBridge` 的
  **`onStatusChanged(snapshot)`** 回调；
- `snapshot.confirmedCid` 在本地 Checkpoint 或 Swarm
  CAS 写回后立刻包含最新不可变 Bundle CID，`snapshot.dirty` 回到
  `false`；`onClosed` 不携带 CID，因此**必须以 `onStatusChanged(snapshot)`
  为准**捕获新 CID。
- `@ipab/app-sdk@0.1.0-rc.1` 与 `@ipab/open-sdk@0.1.0-rc.6` 提供了
  `runEditor({ onShutdownRequest })`，用于响应 `user_close` / `idle_timeout` /
  `daemon_shutdown` / `embed_parent_cleanup`。

#### 设计结论

1. **可嵌套 Editor Wrapper 铁律（裸 CID 嵌入 + 无侵入委派多版本 `Save`）**：
   - Tower 调用 `ipab.embed/v1` `open`
     启动内嵌子 Editor 时，**始终传入该层内联子 Bundle 的裸不可变
     `bundleCid`（`D1`），绝不传入可写外部 Swarm URI**；
   - 因此内嵌子 Editor 运行于无写目标态（`meta.target === null`）：用户在子 Editor 中点击
     `Save` 时，子 Editor **绝不会覆写任何 Swarm 路径或旧版本
     `D1`**，而是在 IPAB Store 中派生出一个全新的不可变 Checkpoint
     CID（`D2`，`uri: null`）；
   - 这使外层 Tower 对任意标准 IPAB Open Editor 形成零改造、可嵌套的 **Editor
     Wrapper**——路径管理、多版本槽位归档与最外层原子 CAS 持久化完全收口在 Tower 宿主中。
2. **新 CID 自动回流为新版本槽位与防抖去重**：
   - 当 `<EmbeddedDeliverableFrame />` 在 `onStatusChanged(snapshot)` 中观测到
     `snapshot.confirmedCid` 非空且与当前层生效 `bundleCid` 不同（且
     `!snapshot.dirty`）时，自动调用 Tower Operator
     `put_deliverable`（`updatedBy: "embedded_app"`，`bundleCid: snapshot.confirmedCid`）；
   - 原槽位（如 `v0001-...`）保持原封不动，新版本 `D2` 在 Tower `Save`
     时自动落入下一个顺序+时间戳槽位（如 `v0002-...`）；
   - 服务端重新检视新 `bundleCid` 的 Schema CID 与最新 Card Preview（例如
     `uml-editor` 保存后新生成的 `preview/thumbnail.png`
     会同步刷新左栏缩略图！），并立即执行 State Reducing：
     - 本层转为 `awaiting_consensus`（等待该层目标水位确认）；
     - 所有依赖本层的上层自动亮起 `base_changed` 重估信号！
3. **父子关闭协商（`onShutdownRequest`）**：
   - Tower 服务端在 `runEditor({ editor: towerEditor, onShutdownRequest })`
     中注册清理逻辑：收到关闭请求时，在 `graceMs` 内并行向所有尚未卸载的
     `embedId` 发送
     `detach({ embedId, dirtyPolicy: "negotiate-close", graceMs })`，再交由
     `OpenSession` 完成父会话正常收尾。

---

### 补充问题 4：Supervisor MCP 工具契约与人机焦点上下文演进

#### 工具清单变更（v1 → v2）

| 工具类型 | 工具名                                                                                                                                                | v2 变化说明                                                                                                                                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query    | `read_tower`                                                                                                                                          | 返回 `{ hash, project, blueprint, deliverables, inspections, reduced, embedAvailable }`（`inspections` 包含每层真实 Schema CID 与 Card Preview 元数据，不把大体积 thumbnail base64 灌入 LLM 文本上下文；缩略图按需通过专用轻量 Query `read_layer_preview` 读取给 UI） |
| Query    | `read_layer`                                                                                                                                          | 返回单层蓝图规则、`LayerDeliverableRef`、`DeliverableInspection`（不含大缩略图字节）、归约状态、Prompt Diff、`base` 血缘、重估建议与开放意见                                                                                                                          |
| Query    | `read_layer_preview`                                                                                                                                  | **新增（供前端 UI 展示缩略图）**：按 `bundleCid` 返回经校验的 `DeliverablePreviewCard`（含 `thumbnail.dataUrl`）                                                                                                                                                      |
| Query    | `get_focus_context`                                                                                                                                   | 返回 `{ hash, focus, activeLayer, activeInspection, nextAction }`；移除 v1 的 Slides 专属 `activeSlide`                                                                                                                                                               |
| Query    | `embed_open` / `embed_rpc` / `embed_events` / `embed_detach`                                                                                          | **新增（面向前端视图的嵌入桥接）**：转发 `ipab.embed/v1` 请求并维护活跃子会话表                                                                                                                                                                                       |
| Operator | `put_deliverable`                                                                                                                                     | 参数由 `{ deliverableType, title, content }` 升级为 `{ expectedModelHash, layerId, bundleCid, targetUri?, swarm?, title?, updatedBy?, baseRefs? }`，写入后即时触发服务端 Bundle 检视与归约                                                                            |
| Operator | `refresh_deliverables`                                                                                                                                | **新增**：显式刷新指定或全部层的外部 Bundle 检视缓存与 Card Preview（用于 Swarm 离线同步补齐原本不可达的 CID）                                                                                                                                                        |
| Operator | `record_supervisor_acceptance` / `confirm_consensus` / `submit_reevaluation` / `update_blueprint` / `add_feedback` / `resolve_feedback` / `set_focus` | 保留核心职责与「**未经 Director 授权不得主动调用 `update_blueprint` / `confirm_consensus`**」纪律；`add_feedback` 将 `slideIndex` 改为通用可选 `anchor?: string`                                                                                                      |

- **Model Context 同步**：前端仍通过 `runtime.scheduleModelContext(...)`
  推送当前层 ID、名称、归约状态、期望/实际 Schema CID、当前 `bundleCid`、`pane`
  与 `focusMode`，让 Director 与 Supervisor 保持无缝单对话协同。

---

### 补充问题 5：仓库 SDK 升级兼容性与跨类型示范共识之塔选型

#### 升级现状核验

- 仓库 `origin/main` 已在 `pnpm-workspace.yaml` 与 `pnpm-lock.yaml` 中完成升级：
  - `@ipab/open-sdk@0.1.0-rc.6`、`@ipab/mcp-apps-sdk@0.1.0-rc.3`、`@ipab/app-sdk@0.1.0-rc.1`、`@ipab/cli@0.1.0-rc.24`、`@ipab/bundle@0.1.0-rc.14`、`@ipab/bundle-builder@0.1.0-rc.14`、`@ipab/web-app-sdk@0.1.0-rc.2`；
- 经逐包检查，本仓库已有 Bundles 全部兼容该组版本，无破坏性冲突；`@ipab/tower-app`
  只需在 `package.json` 中显式引入 `@ipab/app-sdk` 与
  `@ipab/mcp-apps-sdk`（`catalog:`）以使用类型安全接口即可。

#### 跨类型示范共识之塔选型（零自造领域 App，全用仓库已有真实零端口 MCP App！）

构建 2 份开箱可验的 **3 层异构 Bundle 示范项目**（横跨
**3 种完全不同的精确 Schema CID**，且全部使用本仓库已有、已升级至 `rc.6`
的真实零端口 MCP App）：

| 层序   | 层名                | 期望交付物类型（仓库已有 App）          | 精确 Schema 文件                                        | 示范亮点                                                                                                                                    |
| ------ | ------------------- | --------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **L1** | 需求与构思定位      | `@ipab/open-note`（v1 Note）            | `bundles/open-note/schemas/note-v1.json`                | 轻量 Markdown/文本构思层，作为最底层 `base` 源头                                                                                            |
| **L2** | 系统架构与交互设计  | `@ipab/uml-editor` / `@ipab/uml-viewer` | `bundles/uml-editor/schemas/uml-studio.json`            | 多图 UML（状态图 + 时序图），**自带真实 `.bundle-preview.yaml` + `preview/thumbnail.png` 缩略图**，完整验证 Card Preview 渲染与跨类型嵌入！ |
| **L3** | 发布周报 / 交付说明 | `@ipab/weekly-draft-editor`             | `bundles/weekly-draft-editor/schemas/contribution.json` | 面向外部/团队的最终交付说明草稿，与 L1/L2 构成清晰的自上而下演绎链                                                                          |

构建产出（`bundles/tower-app/dist/samples/`）：

1. **独立内容 Bundle CAR**（同时作为单根硬链源与测试夹具）：
   `l1-brief-note.car`（及更新版 `l1-brief-note-v2.car`）、
   `l2-architecture-uml.car`（带 PNG Card Preview 缩略图）、
   `l3-delivery-draft.car`；
2. **`tower-hetero-demo.car`（单根完全自闭环 CAR）**：通过
   `encodeBundleCar(..., { imports })` 将 3 层 Content Bundle 硬链内联至
   `deliverables/<layerId>/bundles/v0001-20261215-060000z/`，并将
   `open-note`、`uml-editor`、`weekly-draft-editor` 三个 App Bundle
   按层标识硬链内联至 `blueprint/apps/<layerId>/`（L1/L2 已达 Director 共识，L3
   等待 Director 拍板）；
3. **`tower-hetero-reeval.car`（单根自闭环跨层重估示范 CAR）**：同样完整内联全部
   Content Bundle 与 App Bundle，L1 在 `v0001-20261215-060000z` 之上新增
   `v0002-20261215-063000z`（`l1-brief-note-v2`）并切为当前活跃版本 + L3
   Prompt 经授权更新，自动触发 L2 `base_changed` 与 L3
   `base_changed + prompt_changed`，并附 Supervisor 评估建议。
