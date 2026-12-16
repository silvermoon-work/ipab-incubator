# 测试范围：Tower App 基于 IPAB Embedded App Session 的开放式层渲染改造

> 本测试范围依据 [requirements/Spec.md](../requirements/Spec.md)、
> [technical-spec/Spec.md](../technical-spec/Spec.md) 与
> [technical-spec/Supplemental.md](../technical-spec/Supplemental.md)
> 编制，采用「实现测试（自动化）」与「部署测试（端到端／手工）」双顶层结构与 BDD
> 树形分组；具体前置条件、操作步骤与预期结果见
> [test-spec/Spec.md](../test-spec/Spec.md)。

## 实现测试（自动化）

- **Tower v2 全 YAML Bundle 编解码与自闭环内联**
  - **全 YAML 数据模型与版本槽位持久化**
    - `TC-01` 全 YAML 读写、顺序+UTC 时间戳槽位与 Card Preview 生成：验证
      `tower.yaml`、`blueprint/blueprint.yaml`、`deliverables/<layerId>/meta.yaml`
      的 YAML 编解码、递增版本槽位内联写回、超预算外部引用降级及根目录
      `.bundle-preview.yaml` 更新。
  - **按层内联 App 与删层封存**
    - `TC-02` 按层内联 App 三级解析、CAS 去重与删层整袋保留/挂回：验证
      `blueprint/apps/<layerId>/` 约定优先解析及三级回退、多层的 CAS
      CID 去重，以及删层保留整个 `deliverables/<layerId>/`
      档案袋与挂回恢复历史。
- **基于只追加 `consensusEvents[]` 的状态归约（State Reducing）**
  - **多级共识演进与精确 Schema 合规**
    - `TC-03` 多级水位爬升、精确 Schema
      CID 校验与不可达处理：验证针对同版本逐条追加 `supervisor` → `director` →
      `stakeholder` 事件的水位归约、精确 Schema
      CID 匹配/开放探索层豁免，以及缺失与不可达 Bundle 的状态判定。
  - **前提失效联动与非重估字段隔离**
    - `TC-04` 重估信号联动与非破坏性变更隔离：验证下层变更
      `base_changed`、本层 Prompt 变更 `prompt_changed`（含 Diff）、未决意见
      `revision_requested`
      触发重估与重确认，同时确保修改层名、`typeLabel`、`embed`
      提示或内联 App 槽位不误触重估。
- **`ipab.embed/v1` 通道桥接与生命周期协商**
  - **通道转发与 `scoped-app` 权限降级**
    - `TC-05` `ipab.embed/v1` 通道转发、`scoped-app` 边界与未授权降级：验证
      `open` / `rpc` / `events` / `detach` 转发与 `embedId`
      会话归属校验、`scoped-app` 错误透传，以及缺失 `session.embed` 能力时返回含
      `IPAB_SESSION_EMBED_ALLOWLIST` 指引的 `capability_not_granted` 响应。
  - **父子会话关闭协商**
    - `TC-06` `onShutdownRequest`
      关闭协商与活跃子会话清理：验证收到宿主关闭请求时在 `graceMs`
      内并行对所有活跃 `embedId` 发送 `negotiate-close`
      卸载，确保无孤儿嵌入式子会话残留。
- **前端嵌入式交付物宿主与交互闭环**
  - **Mode A 宿主桥接、切层竞态与聚焦模式**
    - `TC-07` `<EmbeddedDeliverableFrame />`
      挂载、快速切层防竞态与聚焦热切换：验证基于
      `createEmbeddedSessionHostBridge` 的 Mode A `frameUrl`
      挂载、连续快速切层的 `generation` 防串台丢弃、聚焦模式
      `updateControlParams` 热切换及只读/可写模式切换。
  - **裸 CID 编辑器委派回流**
    - `TC-08` 裸 CID 子 Editor `save`
      双路径回流与全塔联动重估：验证始终以裸不可变 `bundleCid`
      启动子 Editor、通过 `transport.rpc` 拦截 `save`/`open_save` 与
      `onStatusChanged` 读取 `retainedBundleCid`
      双路径去重回写新槽位并触发本层待确认与上层 `base_changed`。
  - **Card Preview 三处复用与全量降级体验**
    - `TC-09` Card
      Preview 三处复用、共识历史时间线与统一降级视图：验证左栏倒塔脊柱、底部未归属抽屉与右栏加载/降级态的 Card
      Preview 渲染、可展开共识历史时间线，以及覆盖全部 `EmbedDegradedReason`
      / 错误码与未授权提示的降级面板。
- **Supervisor MCP 工具契约与人机协同**
  - **v2 查询与操作工具集**
    - `TC-10` Supervisor MCP 工具契约、缩略图按需隔离与控塔纪律：验证
      `read_tower`、`read_layer`、`read_layer_preview`、`put_deliverable`、`refresh_deliverables`、`confirm_consensus`、`update_blueprint`、`get_focus_context`
      与通用 `anchor` 意见及模型上下文同步。

## 部署测试（端到端／手工）

- **单根自闭环异构示范塔构建与本地 Swarm 发布**
  - **构建与绑定校验**
    - `TC-11`
      三层异构单根自闭环 CAR 构建、本地 Swarm 发布与 Schema 绑定：验证打包
      `open-note`、`uml-editor`（含 PNG 预览图）与 `weekly-draft-editor`
      三层示范塔与重估示范塔 CAR，发布至 `local`
      Swarm 并完成精确 Schema 到 App 的绑定校验。
- **真实 IPAB Daemon 嵌入式会话端到端验收**
  - **授权态异构嵌入与全链路持久化**
    - `TC-12` 授权白名单下的真实异构内嵌渲染、编辑保存与重开无损验收：验证在配置
      `IPAB_SESSION_EMBED_ALLOWLIST` 的真实 Daemon 与 MCP
      App 会话中完成三层异构子 App 实时渲染、聚焦切换、子 Editor 编辑回流、Tower 保存重开无损及跨层重估联动。
  - **未授权与受限态降级对照**
    - `TC-13` 未授权白名单与受限场景的真实降级对照验收：验证未配置
      `IPAB_SESSION_EMBED_ALLOWLIST` 及无绑定 App / headless /
      CSP 受限层在真实工作台中的非阻塞降级卡片、排查指令提示与其余层正常控塔能力。
