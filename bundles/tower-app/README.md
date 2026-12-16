# Tower of Consensus Workbench (`@ipab/tower-app` v2)

面向 **Director** 的「共识之塔（Tower of Consensus）」开放式 Open App 工作台与
**Supervisor** MCP Server。v2 彻底移除了硬编码的领域渲染器，升级为基于
**IPAB Embedded App Session（`ipab.embed/v1`）** 的开放式层渲染宿主，支持任意
IPAB Content Bundle 按精确 Schema CID 纳入共识之塔流转。

## 核心特性

- **全 YAML 单项目 Project Bundle（`kind: "tower-project", version: 2`）**：
  - `tower.yaml`：极简项目全局入口（标题、描述、`blueprintPath`、焦点上下文与最近蓝图变更审计）；
  - `blueprint/blueprint.yaml`：线性塔蓝图（层序、期望精确 Schema CID / `null`
    开放探索层、展示标签、多行 `|` Prompt、三档向下闭合水位、嵌入提示）；
  - `blueprint/apps/<layerId>/`：按层 1:1 约定硬链内联的查验/编辑 App
    Bundle（CAS 自动去重，三级解析优先内联 → 蓝图 `embed.appCid` →
    Swarm 默认绑定）；
  - `deliverables/<layerId>/meta.yaml` +
    `bundles/v<NNNN>-<YYYYMMDD>-<HHMMSS>z/`：单层自包含档案袋（含只追加
    `consensusEvents[]` 共识历史、通用 `anchor`
    修订意见、Supervisor 重估建议及顺序+UTC 时间戳内联版本槽位），删层时整袋完好封存；
  - `.bundle-preview.yaml`：`save()` 时通过 `createCardPreviewPatch`
    刷新项目自身的 Card Preview 进度摘要。
- **实时 State Reducing**：按「内容存在且可达 → 精确 Schema
  CID 合规 → 前提未失效（Prompt / 下层 `base`
  CID 变更 / 修订意见）→ 只追加共识事件最高有效水位达标」四项前置条件实时归约每层状态与下一步最优先动作。
- **Director 工作台（Web UI）**：
  - 左栏**自上而下倒塔脊柱**：展示 Card
    Preview 缩略图与摘要、内联/外部标记、类型标签、水位、状态灯、重估信号及底部「历史 / 未归属产物」抽屉（含过往共识次数与一键挂回）；
  - 右栏**两面检视**：交付物面内嵌 `<EmbeddedDeliverableFrame />`（基于
    `createEmbeddedSessionHostBridge` Mode A
    `frameUrl`，支持防竞态切层、聚焦热切换、只读/编辑切换、裸 CID 子 Editor 保存双路径回流以及全错误/未授权白名单优雅降级）+ 可展开的**只追加共识历史时间线**；规则面支持编辑精确 Schema
    CID、`typeLabel`、`embed` 提示与 Prompt；
  - **聚焦预览模式**：收起左脊与规则壳，通过 `updateControlParams`
    热切全画布尺寸，并将当前层、Schema CID 与 Bundle CID 同步到 MCP 焦点上下文。
- **Supervisor MCP Server（零端口 MCP App）**：基于 `@ipab/open-sdk/editor` 声明
  `capabilities: [session.embed]`，提供查询与视图工具（`read_tower`、`read_layer`、`read_layer_preview`、`get_focus_context`、`set_focus`、`embed_open`、`embed_rpc`、`embed_events`、`embed_detach`）与写入工具（`put_deliverable`、`refresh_deliverables`、`record_supervisor_acceptance`、`submit_reevaluation`、`add_feedback`、`resolve_feedback`，以及受 Director 授权纪律约束的控制面工具
  `update_blueprint`、`confirm_consensus`），并接入 `onShutdownRequest`
  关闭协商清理全部活跃子嵌入会话。

## 构建、部署与验收

```powershell
pnpm install
pnpm --filter @ipab/tower-app build
```

构建产物位于 `bundles/tower-app/dist/`：

- `dist/app.car`：Tower Workbench v2 Open App Bundle（含
  `resources/ipab-capabilities.v1.json` 声明 `session.embed`）
- `dist/samples/l1-brief-note.car` & `l1-brief-note-v2.car`：L1 Open Note
  v1 交付物
- `dist/samples/l2-architecture-uml.car`：L2 UML Studio 交付物（自带
  `.bundle-preview.yaml` 与 `preview/thumbnail.png`）
- `dist/samples/l3-delivery-draft.car`：L3 Weekly Draft 交付物
- `dist/samples/tower-hetero-demo.car`：3 层异构单根自闭环示范塔（内联全部 3 层内容 Bundle +
  3 个对应 MCP App）
- `dist/samples/tower-hetero-reeval.car`：跨层重估示范塔（含 L1 `v0001`/`v0002`
  双槽位 + L3 Prompt 变更 + Supervisor 评估建议）

如需在本地 Daemon 启用原生嵌入式 App 渲染，请配置环境变量：

```powershell
$env:IPAB_SESSION_EMBED_ALLOWLIST = "<TOWER_APP_CID>"
```

未配置白名单时，工作台自动降级展示安全 Card Preview 富卡片、精确 Schema
CID、文件清单与独立打开命令，不影响控塔与共识确认。

## 验证

```powershell
pnpm --filter @ipab/tower-app typecheck
pnpm --filter @ipab/tower-app test
pnpm check
```
