# 补充设计：Embedded App Session 协议接入、回流机制与工程升级方案

> 本文件回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为 `[ ]`
> 的 5 个工程支撑问题，与核心设计 [Spec.md](./Spec.md) 配套。

---

## 其他补充问题（调研结果与架构方案）

### 补充问题 1：`ipab.embed/v1` 通道服务端接入与 `@ipab/cli@0.1.0-rc.25` 授权机制

#### 源码实测事实（`@ipab/cli@0.1.0-rc.25`）

1. **精确通道与方法契约**（`dist/daemon-embed-session.js`）：
   - 通道名：`IPAB_EMBED_CHANNEL_NAME = "ipab.embed/v1"`，要求能力：`IPAB_EMBED_CAPABILITY = "session.embed"`。
   - 支持标准 JSON-RPC 2.0 请求
     `{ jsonrpc: "2.0", id, method, params }`，**4 个裸方法名**为：
     - `"open"`：`EmbedSessionOpenRequest`（`scoped-app` 仅允许
       `kind: "target"`；`kind: "session"` 与嵌入内建 `console` 均返回
       `EMBED_FORBIDDEN`）→ 返回 `EmbedSessionHandle`（`mcp-app` / `web-app` /
       `none`）。
     - `"rpc"`：`{ embedId, payload: EmbedJsonRpcRequest }` → 转发
       `tools/call`、`resources/read`、`ui/update-model-context`、`tools/list`（仅返回含
       `app` 可见性的工具）、`resources/list`；当 `readOnly: true`
       时自动拦截写工具（含
       `save`/`open_save`/`open_finish`/`save_draft`/`update_draft`/`clear_draft`）并返回
       `EMBED_READ_ONLY`；可写会话执行 `save`/`open_save` 时，Daemon 内核通过
       `retainEmbedSave` 自动向父会话移交新保存 Bundle CID 的持有权并填充
       `snapshot.retainedBundleCid`。
     - `"events"`：`{ embedId, afterSeq?, timeoutMs? }` → 长轮询返回
       `{ embedId, seq, snapshot, events }`。
     - `"detach"`：`{ embedId, dirtyPolicy?: "negotiate-close" | "keep-detached", graceMs? }`
       → 返回 `EmbedDetachResult`。
   - **嵌套与配额约束**（`rc.25` 已移除硬编码
     `maxEmbedDepth`）：改由每级父 App 独立申请授权 + `validateAttachGraph`
     图不变量保障（禁止直接自嵌入 `EMBED_SELF_FORBIDDEN`、禁止会话祖先环
     `EMBED_CYCLE_DETECTED`、禁止任意嵌入路径上出现同名 App
     `EMBED_SELF_APP_FORBIDDEN`；单父同时活跃含在途打开上限
     `maxEmbedsPerParent = 4`）。
2. **第三方 Open App 的双锁授权与 `viewGrant` CSP 放行（`cli@0.1.0-rc.25`
   已完整打通！）**：
   - **第一把锁（App Manifest 声明）**：`ipab.yaml` 新增顶层字段
     `capabilities: ["session.embed"]`；`prepareApp` 自动生成规范化的
     `resources/ipab-capabilities.v1.json`（`{"version":1,"capabilities":["session.embed"]}\n`），无需修改
     `app.json`；
   - **第二把锁（Daemon 运行时白名单）**：启动 IPAB Daemon 时通过环境变量
     `IPAB_SESSION_EMBED_ALLOWLIST=<towerAppCid>`（逗号分隔的规范 CIDv1）授权该 App；
     Daemon 同时校验两把锁通过后，即向该普通 App 注入
     `grantedCapabilities = Set(["session.embed"])`（严格以最小权限 `scoped-app`
     角色运行，绝不提升为 `privileged-console`）；
   - **动态 `viewGrant` 放行 `frame-src` CSP**：Daemon 为持 `session.embed`
     能力的活跃会话自动签发每视图一次性令牌
     `?viewGrant=<24B base64url>`（TTL
     15 分钟，切换视图/关闭即吊销），静态资源服务校验通过后对父视图 `/ui/r/`
     自动放行
     `frame-src http://127.0.0.1:<port>/ui/r/ http://localhost:<port>/ui/r/`。

#### 工程接入策略：原生直通 + 未授权时零阻塞优雅降级

1. **声明并接入 `ipab.embed/v1`**：
   - 在 `bundles/tower-app/ipab.yaml` 声明 `capabilities: ["session.embed"]`；
   - 在 Tower App 服务端封装 `EmbedChannelBridge`：启动时检测
     `context.capabilities.has("session.embed")` 并延迟打开
     `context.openChannel("ipab.embed/v1")`；
   - 通过 MCP Query 封装
     `embed_open`、`embed_rpc`、`embed_events`、`embed_detach`
     四个桥接入口，并在服务端严格校验 `embedId` 归属当前 Tower 会话、管理活跃
     `embedId` 集合；
   - 当宿主机 Daemon 尚未将该 Tower App CID 加入
     `IPAB_SESSION_EMBED_ALLOWLIST`（或抛出 `CHANNEL_FORBIDDEN`）时，桥接返回
     `{ available: false, reason: "capability_not_granted", appCid, message }`，前端展示
     Card Preview 富卡片并给出精确的 `IPAB_SESSION_EMBED_ALLOWLIST=<appCid>`
     配置指引，绝不阻塞主会话。
2. **可选上游性能优化保留项**：
   - `deriveBundle` 在 `cli@0.1.0-rc.25` 中仍为 `Uint8Array`
     文件字节替换，尚不支持 `{ cid }`
     子树硬链；我们拍板的顺序+UTC 时间戳槽位（`deliverables/<layerId>/bundles/v<NNNN>-<YYYYMMDD>-<HHMMSS>z/`）已在
     `rc.25` 下实现零残留、零搬运的自闭环保存，后续上游补齐 `{ cid }`
     硬链后可零 Schema 变更无缝升级为 O(1) 拷贝。

---

### 补充问题 2：前端 `createEmbeddedSessionHostBridge` 挂载、切层、聚焦与降级

#### 调研事实（`@ipab/mcp-apps-sdk@0.1.0-rc.4`）

- 沙箱化 MCP App 父视图**必须使用 Mode A**：调用
  `createEmbeddedSessionHostBridge({ handle, iframe, container, transport, controlParams, generation, onStateChange, onReady, onStatusChanged, onClosed, onError })`，由桥接内部把
  **`iframe.src = handle.frameUrl`**（带 Daemon 签发的
  `?viewGrant=...`）挂载到同 Daemon 静态资产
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
     `bundleCid`（及内联 `blueprint/apps/<layerId>/` App CID、`embed.viewUri` /
     `readOnly`）调用 `embed_open`；任何过期 `generation`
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
     `EmbedDegradedReason`（`blocked-by-host-csp`、`mount-timeout`、`init-timeout`、`web-app-only`、`no-ui`、`child-crashed`）、`EmbedErrorCode`（`EMBED_NO_APP_BOUND`、`EMBED_FORBIDDEN`、`EMBED_CYCLE_DETECTED`、`EMBED_SELF_FORBIDDEN`、`EMBED_SELF_APP_FORBIDDEN`、`EMBED_QUOTA_EXCEEDED`
     等）及 `capability_not_granted`；
   - 降级面板统一展示：**① 明确的中文原因与排查提示（未授权时直接给出
     `IPAB_SESSION_EMBED_ALLOWLIST` 命令）→ ② 该层 Bundle 的 Card
     Preview 富卡片（标题、描述、静态缩略图）→ ③ 精确 Schema CID、Bundle
     CID、文件清单与可一键复制的 `ipab open` 独立打开命令**。

---

### 补充问题 3：嵌入式子 App 编辑保存后的新 Bundle CID 委派回流与关闭协商

#### 调研事实（`@ipab/cli@0.1.0-rc.25` + `@ipab/mcp-apps-sdk@0.1.0-rc.4`）

- 当子 Editor 前端点击 `Save` 时，发起的 JSON-RPC 请求
  `{ method: "tools/call", params: { name: "save" | "open_save", ... } }`
  与其返回值（`structuredContent: { status: "saved", bundleCid: D2, uri: null }`）**100% 穿过父↔子
  `embed_rpc` IPC 转发层**；
- Daemon 在转发 `save` / `open_save` 成功时，**同步通过 `retainEmbedSave` 将新
  `bundleCid` 的临时保留权移交给父会话**，并在子会话快照中填充
  `snapshot.retainedBundleCid`（以及
  `snapshot.confirmedCid`），确保即使子会话随即卸载或关闭，父会话（Tower）仍能安全读取
  `D2` 并落盘为新的内联槽位！
- `@ipab/app-sdk@0.1.0-rc.2` 与 `@ipab/open-sdk@0.1.0-rc.7` 提供了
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
     CID（`D2`，`uri: null`），并由 Daemon 将 `D2`
     的保留权直接移交给父会话 Tower；
   - 这使外层 Tower 对任意标准 IPAB Open Editor 形成零改造、可嵌套的 **Editor
     Wrapper**——路径管理、多版本槽位归档与最外层原子 CAS 持久化完全收口在 Tower 宿主中，且 Tower 严格保持
     `scoped-app` 最小权限，无需监控全局 Daemon 会话。
2. **双路径捕获新 CID（父↔子 `rpc` IPC 中间件为主 + `events` 快照兜底）**：
   - **主路径（IPC 修饰拦截）**：`<EmbeddedDeliverableFrame />` 在
     `transport.rpc` 转发层直接检测
     `method === "tools/call"` 且工具名为 `save` / `open_save` 的成功返回：若
     `structuredContent.status === "saved"` 且 `bundleCid`
     不同于当前层生效 CID，立即回调
     Tower Operator `put_deliverable`（`updatedBy: "embedded_app"`,
     `bundleCid: D2`）；
   - **兜底路径（`onStatusChanged`）**：若外部 Agent 直接通过 MCP 驱动子会话保存，前端在
     `onStatusChanged(snapshot)` 中捕获
     `snapshot.retainedBundleCid ?? snapshot.confirmedCid`（且
     `!snapshot.dirty`）变化并去重触发同一 `put_deliverable` 流程；
   - 原槽位（如 `v0001-...`）保持原封不动，新版本 `D2` 在 Tower `Save`
     时自动落入下一个顺序+时间戳槽位（如 `v0002-...`）；
   - 服务端重新检视新 `bundleCid` 的精确 Schema CID 与最新 Card Preview（例如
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

| 工具类型 | 工具名                                                                                                                                                | v2 变化说明                                                                                                                                                                                                                                                                   |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query    | `read_tower`                                                                                                                                          | 返回 `{ hash, project, blueprint, deliverables, inspections, reduced, embedAvailable, appCid }`（`inspections` 包含每层真实 Schema CID、内联 App CID 与 Card Preview 元数据，不把大体积 thumbnail base64 灌入 LLM 文本上下文；缩略图按需通过 `read_layer_preview` 读取给 UI） |
| Query    | `read_layer`                                                                                                                                          | 返回单层蓝图规则、`LayerDeliverableMeta`、`DeliverableInspection`（不含大缩略图字节）、归约状态、Prompt Diff、`base` 血缘、共识事件史、重估建议与开放意见                                                                                                                     |
| Query    | `read_layer_preview`                                                                                                                                  | **新增（供前端 UI 展示缩略图）**：按 `bundleCid` 返回经校验的 `DeliverablePreviewCard`（含 `thumbnail.dataUrl`）                                                                                                                                                              |
| Query    | `get_focus_context`                                                                                                                                   | 返回 `{ hash, focus, activeLayer, activeInspection, nextAction }`；移除 v1 的 Slides 专属 `activeSlide`                                                                                                                                                                       |
| Query    | `embed_open` / `embed_rpc` / `embed_events` / `embed_detach`                                                                                          | **新增（面向前端视图的嵌入桥接）**：转发 `ipab.embed/v1` 请求并维护活跃子会话表                                                                                                                                                                                               |
| Operator | `put_deliverable`                                                                                                                                     | 参数由 `{ deliverableType, title, content }` 升级为 `{ expectedModelHash, layerId, bundleCid, targetUri?, swarm?, title?, updatedBy?, baseRefs? }`，写入后即时触发服务端 Bundle 检视与归约                                                                                    |
| Operator | `refresh_deliverables`                                                                                                                                | **新增**：显式刷新指定或全部层的外部 Bundle 检视缓存与 Card Preview（用于 Swarm 离线同步补齐原本不可达的 CID）                                                                                                                                                                |
| Operator | `record_supervisor_acceptance` / `confirm_consensus` / `submit_reevaluation` / `update_blueprint` / `add_feedback` / `resolve_feedback` / `set_focus` | 保留核心职责与「**未经 Director 授权不得主动调用 `update_blueprint` / `confirm_consensus`**」纪律；`add_feedback` 将 `slideIndex` 改为通用可选 `anchor?: string`                                                                                                              |

- **Model Context 同步**：前端仍通过 `runtime.scheduleModelContext(...)`
  推送当前层 ID、名称、归约状态、期望/实际 Schema CID、当前 `bundleCid`、`pane`
  与 `focusMode`，让 Director 与 Supervisor 保持无缝单对话协同。

---

### 补充问题 5：仓库 SDK 升级兼容性与跨类型示范共识之塔选型

#### 升级计划与兼容性核验

在实现阶段同步将 `pnpm-workspace.yaml` 与 `pnpm-lock.yaml` 升级至刚发布的最新
`rc` 组合（并把 `@ipab/app-protocol@0.1.0-rc.0` 加入
`minimumReleaseAgeExclude`）：

| 包名                   | 当前版本      | 目标版本      | 影响评估                                                                                                                                        |
| ---------------------- | ------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ipab/cli`            | `0.1.0-rc.24` | `0.1.0-rc.25` | 新增第三方 `capabilities: ["session.embed"]`、`IPAB_SESSION_EMBED_ALLOWLIST`、UUID Session ID、`retainEmbedSave`；现有测试无硬编码 `sN`，零破坏 |
| `@ipab/open-sdk`       | `0.1.0-rc.6`  | `0.1.0-rc.7`  | 仅依赖升级，零 API 破坏                                                                                                                         |
| `@ipab/mcp-apps-sdk`   | `0.1.0-rc.3`  | `0.1.0-rc.4`  | 新增 `EmbedSessionSnapshot.retainedBundleCid`，`IFRAME_LOAD_ERROR` 脱敏 `viewGrant`，零破坏                                                     |
| `@ipab/app-sdk`        | `0.1.0-rc.1`  | `0.1.0-rc.2`  | 透传 `@ipab/app-protocol@0.1.0-rc.0`，零 API 破坏                                                                                               |
| `@ipab/bundle`         | `0.1.0-rc.14` | `0.1.0-rc.15` | Card Preview 新增多图 `snapshots` 支持；本仓库无手工构造 `BundleCardPreview`，零破坏                                                            |
| `@ipab/bundle-builder` | `0.1.0-rc.14` | `0.1.0-rc.15` | 可选 `snapshotFiles` 扩展，零破坏                                                                                                               |
| `@ipab/ipfs-store`     | `0.1.0-rc.9`  | `0.1.0-rc.10` | 零破坏                                                                                                                                          |
| `@ipab/web-app-sdk`    | `0.1.0-rc.2`  | `0.1.0-rc.3`  | 零破坏                                                                                                                                          |

`@ipab/tower-app` 在 `package.json` 中显式引入
`@ipab/app-sdk`、`@ipab/mcp-apps-sdk`
与 `@ipab/bundle-builder`（`catalog:`），并在 `ipab.yaml` 中声明
`capabilities: ["session.embed"]`。

#### 跨类型示范共识之塔选型（零自造领域 App，全用仓库已有真实零端口 MCP App！）

构建 2 份开箱可验的 **3 层异构 Bundle 示范项目**（横跨
**3 种完全不同的精确 Schema CID**，且全部使用本仓库已有、已升级至 `rc.7`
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
