# Tower of Consensus Workbench (`@ipab/tower-app` v2) · 部署与验收指引（Deployment）

> 本文保留为 v2 历史部署记录，不再作为当前版本的操作指引。
> 当前 Viewer SDK 工作台为只读视图，写入、确认共识和保存均通过 Agent；
> 不再提供文中旧版前端编辑与保存入口，且文中提及的旧包名已统一迁移/移除（当前对应
> `@ipab/blueprint-viewer`、`@ipab/markdown-reader`、`@ipab/uml-viewer`、
> `@ipab/weekly-draft-viewer`）。当前构建、工具和 Citation 验收说明见
> [README](./README.md)。

本文档用于跨设备同步后的**一键验收环境准备**（可直接交给本机 Agent
执行）以及 **Director 实操验收指引**（覆盖 v2 全 YAML、三层异构单根自闭环 CAR
与 `ipab.embed/v1` 嵌入式 App 渲染）。

---

## 一、给 Agent 的验收准备 Instructions（Sync 后执行）

当你在另一台设备上完成仓库同步后，直接让你的 Agent 阅读本节并依次执行以下步骤即可完成本地部署与会话拉起。

### 前置条件检查

1. 同步代码至最新 `origin/main`：
   ```sh
   git pull --ff-only origin main
   ```
2. 确认 Node 版本符合根目录 `.node-version`，且依赖已安装：
   ```sh
   pnpm install
   ```
   > 如本机通过 NRM 管理 npm registry，保持本机当前 NRM 配置，勿使用
   > `--registry` 强制覆盖。
3. 确认本机 IPAB Daemon 已启动且版本兼容 `@ipab/cli@0.1.0-rc.25`（可通过
   `ipab daemon status` 或 `ipab_daemon_status` MCP 工具检查；若本机全局 CLI
   版本过旧，可用 `pnpm --filter @ipab/tower-app exec ipab ...`
   调用工作区 CLI）。
   > 若当前 Daemon 曾从已删除的旧 worktree 启动导致 `child.js` 报
   > `MODULE_NOT_FOUND`，请先执行 `ipab daemon restart`（或按下方 Step 3
   > 带上 `IPAB_SESSION_EMBED_ALLOWLIST` 重启）。

### Step 1：构建 App Bundle 与三层异构单根自闭环示范 CAR

```sh
pnpm --filter @ipab/tower-app build
```

构建成功会在 `bundles/tower-app/dist/` 生成全 YAML、通过 Schema v2 校验的 CAR
产物：

- `bundles/tower-app/dist/app.car` — `@ipab/tower-app` v2（原生零端口 MCP App，
  声明 `capabilities: [session.embed]`）
- `bundles/tower-app/dist/samples/tower-hetero-demo.car` —
  **三层异构单根自闭环示范项目**
  （`l1-brief` Markdown Note / `l2-architecture` UML State+Sequence 双图含真实
  PNG 缩略图 / `l3-delivery` Weekly Issue Draft；三层真实交付物与对应的
  `open-note`、`uml-editor`、`weekly-draft-editor` 三个 App Bundle 全部 CAS
  内联于同一份 CAR）
- `bundles/tower-app/dist/samples/tower-hetero-reeval.car` —
  **三层异构跨层重估示范项目**
  （模拟 `l1-brief` 更新至 v2 后，自动触发 `l2-architecture` 与 `l3-delivery`
  两层 `needs_reevaluation` 信号并附带 Supervisor 评估建议）

### Step 2：发布至 `local` Swarm 并注册 v2 Schema → App 默认绑定

优先使用本仓库工作区 CLI（或等价的全局 `ipab@0.1.0-rc.25`）发布到 `local`
Swarm：

```sh
# 1. 发布 App Bundle 并记录输出的 Content CID（记为 <APP_CID>）
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish apps/tower-app ./bundles/tower-app/dist/app.car

# 2. 发布两份三层异构单根自闭环示范项目 Bundle
#    精确 Schema v2 CID（tower-project.json，contentType: application/yaml）：
#    bafyreihwjjkcyxekpd63zchhutzsl4e6f5fvde6tje3gnufhjahhtewvk4
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish towers/hetero-demo ./bundles/tower-app/dist/samples/tower-hetero-demo.car
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish towers/hetero-reeval ./bundles/tower-app/dist/samples/tower-hetero-reeval.car

# 3. 绑定精确 Schema v2 CID 到 Tower Workbench v2 App（若已存在则加 --replace）
pnpm --filter @ipab/tower-app exec ipab --swarm local binding set bafyreihwjjkcyxekpd63zchhutzsl4e6f5fvde6tje3gnufhjahhtewvk4 <APP_CID> --replace
```

> 备选：如果不想发布到 Swarm，仅做单机快速导入，也可以直接导入两份 CAR（单根自闭环，无需单独导入任何领域 App 或层产物）：
>
> ```sh
> pnpm --filter @ipab/tower-app exec ipab bundle import ./bundles/tower-app/dist/app.car
> pnpm --filter @ipab/tower-app exec ipab bundle import ./bundles/tower-app/dist/samples/tower-hetero-reeval.car
> ```

### Step 3：启用原生嵌入式 App 渲染（`IPAB_SESSION_EMBED_ALLOWLIST`）

Tower v2 默认按最小权限运行：

- **默认未授权模式（降级体验）**：直接用现有 Daemon 打开工作台时，
  `read_tower` 返回 `embedAvailable: false`，调用 `embed_open`
  返回结构化 `capability_not_granted` 与配置提示；工作台平滑降级为基于
  `read_layer_preview` 的 **Card Preview 富卡片**（含 L2 UML 真实 PNG
  缩略图）+ 共识历史时间线，不报错、不白屏。
- **开启完整原生嵌入式 App 渲染（推荐验收模式）**：将 `<APP_CID>`（当前版本为
  `bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm`）加入
  `IPAB_SESSION_EMBED_ALLOWLIST` 环境变量后重启 Daemon：

```sh
# macOS / Linux
IPAB_SESSION_EMBED_ALLOWLIST=<APP_CID> ipab daemon restart

# Windows PowerShell
$env:IPAB_SESSION_EMBED_ALLOWLIST = "<APP_CID>"
ipab daemon restart
```

> **Windows 宿主机已知超时说明（`@ipab/cli@0.1.0-rc.25`）**：在 Windows 环境下，
> `@ipab/cli@0.1.0-rc.25` 的 `state-storage-windows.js` 会同步调用
> `powershell.exe` 执行 ACL 预检，导致单次 App 启动耗时约 9–23s，可能触发 Daemon
> 内置的 `DEFAULT_STARTUP_TIMEOUT_MS`（15s，打开含 46 目录的 12.5 MB
> 单根自闭环 CAR 时）及 `initHandshakeTimeoutMs`（8s，执行 `embed_open`
> 拉起嵌套子 App 时返回 `EMBED_REVOKED`）。建议优先在 macOS/Linux 或升级至修复
> Windows 状态存储同步开销的后续 `@ipab/cli` 版本中体验完整实时嵌套渲染。

### Step 4：拉起 MCP App 会话交给 Director 验收

**优先以 MCP Apps 方式打开 UI**（而非直接弹窗开外部浏览器）：

- 若宿主支持 `ipab` MCP 工具：
  1. 调用 `session_open` 打开 `ipab://local/towers/hetero-reeval`（以及可选的
     `ipab://local/towers/hetero-demo`），拿到 `sessionId`；
  2. 调用 `session_view`（`viewUri: "ui://ipab-tower/workbench"`）在 MCP Apps
     内嵌面板中为用户展示工作台；
  3. 同步向用户回报活跃的 `sessionId`
     与两份示范项目路径，告知随时可以开始人机协同验收。
- 若通过 CLI 命令行启动：
  ```sh
  # 打开跨层重估示范项目（推荐先试这个）
  pnpm --filter @ipab/tower-app exec ipab --swarm local open ipab://local/towers/hetero-reeval

  # 或打开常规三层异构示范项目
  pnpm --filter @ipab/tower-app exec ipab --swarm local open ipab://local/towers/hetero-demo
  ```

### Step 5：准备完成后，Agent 扮演 Supervisor 的协作纪律

验收过程中，请遵循以下 **Supervisor 守塔规则** 与 Director 协同：

- 随时用 `get_focus_context` 或自动同步的 Model Context 感知 Director
  当前正在看的层与视图模式；
- 日常执行只调用 `read_tower`、`read_layer`、`read_layer_preview`、
  `put_deliverable`、`refresh_deliverables`、`record_supervisor_acceptance`、
  `submit_reevaluation`、`resolve_feedback`；
- 缩略图二进制已与 `read_tower` / `read_layer` 隔离，仅在需要查看 Card Preview
  缩略图时按需调用 `read_layer_preview`；
- **硬纪律**：未经 Director 明确授权，**绝不主动调用** `update_blueprint` 或
  `confirm_consensus`；经 Director 口头授权代改蓝图时，必须传
  `actor: "supervisor_authorized"` 与清晰的 `changeSummary`。

---

## 二、给 Director（用户本人）的实操验收 Instructions

打开工作台后，可以按下面 6 个动作顺序完整体验一轮，重点感受「全 YAML 架构 →
三层异构嵌入式渲染 → 裸 CID 协同编辑回流 → 跨层重估 → 原子保存」的闭环：

### 1. 3 秒巡塔（`hetero-reeval` 示范项目）

- 扫一眼顶栏：`1/3 已共识`、`2 层待重估`、嵌入式能力状态及最优先卡点提示。
- 扫一眼左栏**自上而下倒塔脊柱**（`l1-brief` → `l2-architecture` →
  `l3-delivery`）：每层展示层名、精确 Schema / Card
  Preview 缩略图、目标共识水位（`Sup` / `Dir` /
  `Stk`）、状态灯和重估原因简标（`下层已更新` / `Prompt 已变`）。

### 2. 验证三层异构嵌入式渲染（授权模式）与 Card Preview 降级（未授权模式）

- **已配置 `IPAB_SESSION_EMBED_ALLOWLIST=<APP_CID>` 时**：
  - 依次点选
    **L1 需求简报**（`@ipab/open-note`）、**L2 架构 UML**（`@ipab/uml-editor`，状态图+时序图双视图）、**L3 周刊交付草稿**（`@ipab/weekly-draft-editor`），观察右侧主舞台通过
    `ipab.embed/v1` Mode A `frameUrl` 无缝挂载三个截然不同的专业 MCP App；
  - 尝试快速连切三层，确认无旧层 iframe 闪回或串台。
- **未配置 allowlist 时**：
  - 确认右侧平滑展示包含 L2 真实 PNG 缩略图的 **Card Preview 降级卡片**
    与一键可复制的 `IPAB_SESSION_EMBED_ALLOWLIST=<APP_CID>` 指引，无报错或白屏。

### 3. 体验「可嵌套 Editor Wrapper」裸 CID 编辑 + 自动回流 + 跨层重估

- 在 L1（`l1-brief`）点击切换至 **编辑模式**，在嵌入的 `open-note`
  中修改内容并点击子 App 的 **保存**：
  - 子 App 以裸 CID 模式运行（不直接改写外部 Swarm 路径），返回新不可变 Bundle
    CID；
  - Tower 自动拦截回流并调用 `put_deliverable`，观察 **L2 (`l2-architecture`)**
    与 **L3 (`l3-delivery`)** 立即亮起 `下层已更新`（`base_changed`）重估信号。

### 4. 审阅聚焦模式、只追加共识时间线与修订意见

- 点选 **L2 架构 UML**：
  - 点击右上角
    **「聚焦预览」**，验证嵌入 iframe 通过控制参数热切换至全画布，无需销毁重建子会话；
  - 展开 **共识历史时间线**，查看只追加 `consensusEvents[]`
    多级水位爬升记录（`supervisor` → `director` → `stakeholder`）；
  - 使用通用 `anchor` 留下修订意见，确认自动触发 `revision_requested` 信号，点击
    **「确认共识」** / **「重确认」** 验证水位推进。

### 5. 动态改塔（规则面 + 删层整袋保留与一键挂回）

- 切到 **「规则面」**：查看每层的 `expectedSchemaCid`（支持 `null`
  开放探索层）、内联 App 解析来源（`inline` / `explicit` /
  `swarm_default`）及最近蓝图变更记录；
- 在左栏尝试新增一层或删除某层：展开底部 **「历史 / 未归属产物」**
  抽屉，验证被删层的完整档案袋（含历史版本槽位与 Card
  Preview）完好保留，并支持一键 **「挂回塔尾」**。

### 6. 原子保存持久化（全 YAML + 顺序版本槽位 + `.bundle-preview.yaml`）

- 点击顶栏 **「保存」**：确认返回新的不可变 Tower Bundle CID 与 `rev`
  版本号，新交付物自动按
  `deliverables/<layerId>/bundles/v<NNNN>-<YYYYMMDD>-<HHMMSS>z/`
  槽位 CAS 内联，且根目录 `.bundle-preview.yaml` 同步更新最新进展；
- 点击 **「关闭会话」**，确认所有嵌套子会话随父会话同步执行 `negotiate-close`
  清理。

---

## 三、验收反馈重点（供下一轮迭代）

体验完一轮后，你可以重点记录以下维度发回讨论：

1. **三层异构嵌入式渲染手感**：在 Note / UML /
   Weekly 三个异构 App 之间切换、聚焦、编辑回流的流畅度；
2. **授权与降级体验**：未开启 `IPAB_SESSION_EMBED_ALLOWLIST` 时 Card
   Preview 卡片信息是否足够支撑快速巡塔；
3. **跨平台启动时延**：Windows 下 `@ipab/cli` 状态存储同步预检与嵌套子会话
   `initHandshakeTimeoutMs`（8s）的适配优先级；
4. **向后续多方协作（Stakeholder 外部审阅）演进**：聚焦模式与只读嵌入策略还需要哪些收口。
