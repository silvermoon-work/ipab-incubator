# Tower of Consensus Workbench (`@ipab/tower-app` v3)

面向 **Director** 的「共识之塔（Tower of Consensus）」零壳层全屏沉浸式 Open App
工作台与 **Supervisor** MCP Server。v3 将 Blueprint 升级为独立 Content Bundle
（由 `@ipab/blueprint-editor` 双用编辑），并将工作台重构为 **100% 全屏画布 +
立体可拖动 Floating Capsule + 单一三 Tab Floating Menu（方案 B）+
单通道串行自动联动保存与轻量悬浮 Toast**。

## 核心特性

- **v3 对称 DAG Project Bundle（`kind: "tower-project", version: 3`）**：
  - `tower.yaml`：极简项目全局入口（标题、描述与 `lastBlueprintChange`
    变更审计；易失焦点 `focus` 仅存于服务端会话内存，不污染文档）；
  - `blueprint/meta.yaml` +
    `blueprint/bundles/v<NNNN>-<YYYYMMDD>-<HHMMSS>z/`：独立 Blueprint Content
    Bundle 的 CAS 对称内联版本槽位（与 `deliverables/<layerId>/` 结构 100%
    对称，只追加永不覆盖）；
  - `deliverables/<layerId>/meta.yaml` +
    `bundles/v<NNNN>-<YYYYMMDD>-<HHMMSS>z/`：单层自包含档案袋（含只追加
    `consensusEvents[]` 共识历史、通用 `anchor` 修订意见、Supervisor
    重估建议及顺序 + UTC 时间戳内联版本槽位），删层时整袋完好封存；
  - `apps/blueprint/` 与 `apps/layers/<layerId>/`：顶层统一归属的内联 App
    Bundle 目录（CAS 自动去重，三级解析优先内联 → 蓝图 / Meta 指定 →
    Swarm 默认绑定）；
  - `.bundle-preview.yaml`：`save()` 时通过 `createCardPreviewPatch`
    自动刷新项目自身的 Card Preview 进度摘要。
- **零壳层全屏画布与立体悬浮交互（Director Web UI）**：
  - **100% 全屏无壳画布（`.tower-canvas-root`）**：彻底移除顶栏、常驻横幅、固定左侧脊柱、交付物/规则双
    Tab、`.embed-frame-bar`
    及普通/聚焦双模式切换；默认菜单收起，直面当前聚焦的交付物或
    Blueprint 编辑器画布，所有内嵌 iframe 采用 `displayMode: "fullscreen"` 并随
    `window.resize` 热更新高度；
  - **立体可拖动 Floating Capsule**：磨砂玻璃表面 + 顶部内高光 +
    三层物理立体阴影 + 6 色状态色编码（`consensus`
    `#10B981`、`needs_reevaluation` `#F59E0B`、`awaiting_consensus`
    `#3B82F6`、`missing` `#64748B`、`invalid` `#EF4444`、`blueprint`
    `#6366F1`）；默认停泊右下角安全区，支持 `5px`
    点击/拖动阈值区分、拖拽期全屏 `Drag Shield` 防底层 iframe 吞事件及
    `pointercancel`/`lostpointercapture`/`window.blur` 兜底清理；
  - **单一三 Tab Floating Menu（方案 B）**：四象限自动避让定位（上下翻转 +
    动态限高 + 水平安全 Clamp），支持点击画布遮罩 / `Esc`
    / 再点胶囊三种可靠关闭途径；内置「**塔导航**」（Blueprint
    入口 + 线性
    `L1..Ln` + 历史产物挂回）、「**共识与意见**」（状态条、主次操作、内联迷你表单、重估信号与
    `promptDiff`、`base`
    血缘、Supervisor 建议、未解决意见与共识历史）与「**会话**」（只读/可编辑热切换、Checkpoint/Bundle/App
    元信息、刷新/保存/关闭）；
  - **串行自动联动保存与轻量悬浮 Toast**：通过 `createSerialMutationQueue`
    严格 FIFO 串行调度子 App 保存回流与浮层原子操作（执行期 Late Hash
    Binding 杜绝伪 CAS 冲突），业务写入后自动触发 `client.save()`；成功 Toast
    `2500ms` 自动淡出，错误/冲突 Toast 常驻并提供仅重放 `save()`
    的「重试保存」；
  - **通用 `EmbedSlotKey` Keep-Alive 会话池**：防碰撞槽位键（`"blueprint"` 与
    `"layer:<id>"`）、上限 3 的稳定 DOM 插入序 LRU 缓存与共享
    `embedLifecycleGate` 串行先 `detach` 后
    `open`（杜绝 3→4 瞬态配额超限），并为交付物与
    Blueprint 双场景提供结构化只读降级视图（含白名单配置与 `ipab open`
    一键复制）。
- **Supervisor MCP Server（零端口 MCP App）**：基于 `@ipab/open-sdk/editor`
  声明
  `capabilities: [session.embed]`，提供双焦点上下文工具（`get_focus_context`、`set_focus`）、查询与传输代理（`read_tower`、`read_layer`、`read_layer_preview`、`embed_open`、`embed_rpc`、`embed_events`、`embed_detach`）及写入工具（`put_deliverable`、`put_blueprint`、`update_blueprint`、`confirm_consensus`、`submit_reevaluation`、`add_feedback`、`resolve_feedback`、`refresh_deliverables`），并接入
  `onShutdownRequest` 关闭协商安全回收全部活跃子嵌入会话。

## 构建、部署与验收

```powershell
pnpm install
pnpm --filter @ipab/tower-app build
```

构建产物位于 `bundles/tower-app/dist/`：

- `dist/app.car`：Tower Workbench v3 Open App Bundle（含
  `resources/ipab-capabilities.v1.json` 声明 `session.embed`）
- `dist/samples/blueprint-demo.car` &
  `dist/samples/blueprint-reeval.car`：独立 3
  层 Blueprint Content Bundle v1 / v2
- `dist/samples/l1-brief-note.car` & `dist/samples/l1-brief-note-v2.car`：L1
  Open Note v1 / v2 交付物
- `dist/samples/l2-architecture-uml.car`：L2 UML Studio 交付物（自带
  `.bundle-preview.yaml` 与 `preview/thumbnail.png`）
- `dist/samples/l3-delivery-draft.car`：L3 Weekly Draft 交付物
- `dist/samples/tower-hetero-demo.car`：3 层异构 v3 对称自闭环示范塔（内联
  Blueprint v1 + 3 层内容 Bundle + `apps/blueprint/` + `apps/layers/*`）
- `dist/samples/tower-hetero-reeval.car`：v3 跨层重估示范塔（内联 Blueprint
  v1/v2 双槽位 + L1 v1/v2 双槽位 + Supervisor 重估建议）

如需在本地 Daemon 启用原生嵌入式 App 渲染，请配置环境变量：

```powershell
$env:IPAB_SESSION_EMBED_ALLOWLIST = "<TOWER_APP_CID>"
```

未配置白名单时，交付物层自动降级展示安全 Card Preview 富卡片、精确 Schema
CID、文件清单与独立打开命令；Blueprint 入口自动降级展示结构化只读层表与独立打开命令，均不影响悬浮胶囊控塔与共识确认。

## 验证

```powershell
pnpm --filter @ipab/tower-app typecheck
pnpm --filter @ipab/tower-app test
pnpm --filter @ipab/tower-app test-coverage
pnpm check
```
