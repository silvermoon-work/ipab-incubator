# Tower of Consensus Workbench (`@ipab/tower-app`) · 部署与验收指引（Deployment）

本文档用于跨设备同步后的**一键验收环境准备**（可直接交给本机 Agent
执行）以及 **Director 实操验收指引**。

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
3. 确认本机 IPAB Daemon 已启动且版本兼容 `@ipab/cli@0.1.0-rc.23`（可通过
   `ipab daemon status` 或 `ipab_daemon_status` MCP 工具检查；若本机全局 CLI
   版本过旧，可用 `pnpm --filter @ipab/tower-app exec ipab ...`
   调用工作区 CLI）。

### Step 1：构建 App Bundle 与两份 Slides 示范项目 Bundle

```sh
pnpm --filter @ipab/tower-app build
```

构建成功会在 `bundles/tower-app/dist/` 生成三份通过 Schema 校验的 CAR：

- `bundles/tower-app/dist/app.car` — `@ipab/tower-app`（原生零端口 MCP App）
- `bundles/tower-app/dist/samples/slides-tower-demo.car` — 常规 3 层 Slides
  示范项目（L1/L2 已共识，L3 6 页交互式 Slides 待 Director 拍板）
- `bundles/tower-app/dist/samples/slides-tower-reeval.car` — 跨层重估示范项目
  （模拟 L1 新增「12 分钟演示约束」+ L3 Prompt 经授权调整，附带 Supervisor
  对 L2 建议重确认、对 L3 建议修订的评估）

### Step 2：发布至 `local` Swarm 并注册 Schema → App 默认绑定

优先使用本仓库工作区 CLI（或等价的 IPAB MCP 工具）发布到 `local` Swarm：

```sh
# 1. 发布 App Bundle 并记录输出的 Content CID（记为 <APP_CID>）
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish apps/tower-app ./bundles/tower-app/dist/app.car

# 2. 发布两份 Slides 示范项目 Bundle
#    精确 Schema CID（tower-project.json）：
#    bafyreihmqozb52mhqkxfetdfmrkydaum2fkqgj5lez7tti47mxckm5il3e
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish towers/slides-demo ./bundles/tower-app/dist/samples/slides-tower-demo.car
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish towers/slides-reeval ./bundles/tower-app/dist/samples/slides-tower-reeval.car

# 3. 绑定精确 Schema CID 到 Tower Workbench App（若已存在则加 --replace）
pnpm --filter @ipab/tower-app exec ipab --swarm local binding set bafyreihmqozb52mhqkxfetdfmrkydaum2fkqgj5lez7tti47mxckm5il3e <APP_CID> --replace
```

> 备选：如果不想发布到 Swarm，仅做单机快速导入，也可以直接：
>
> ```sh
> pnpm --filter @ipab/tower-app exec ipab bundle import ./bundles/tower-app/dist/app.car
> pnpm --filter @ipab/tower-app exec ipab bundle import ./bundles/tower-app/dist/samples/slides-tower-reeval.car
> ```

### Step 3：拉起 MCP App 会话交给 Director 验收

**优先以 MCP Apps 方式打开 UI**（而非直接弹窗开外部浏览器）：

- 若宿主支持 `ipab` MCP 工具：
  1. 调用 `session_open` 打开 `ipab://local/towers/slides-reeval`（以及可选的
     `ipab://local/towers/slides-demo`），拿到 `sessionId`；
  2. 调用 `session_view`（`viewUri: "ui://ipab-tower/workbench"`）在 MCP Apps
     内嵌面板中为用户展示工作台；
  3. 同步向用户回报活跃的 `sessionId`
     与两份示范项目路径，告知随时可以开始人机协同验收。
- 若通过 CLI 命令行启动：
  ```sh
  # 打开跨层重估示范项目（推荐先试这个）
  pnpm --filter @ipab/tower-app exec ipab --swarm local open ipab://local/towers/slides-reeval

  # 或打开常规 3 层 Slides 示范项目
  pnpm --filter @ipab/tower-app exec ipab --swarm local open ipab://local/towers/slides-demo
  ```

### Step 4：准备完成后，Agent 扮演 Supervisor 的协作纪律

验收过程中，请遵循以下 **Supervisor 守塔规则** 与 Director 协同：

- 随时用 `get_focus_context` 或自动同步的 Model Context 感知 Director
  当前正在看的层与 Slides 页码；
- 日常执行只调用 `read_tower`、`read_layer`、`put_deliverable`、
  `record_supervisor_acceptance`、`submit_reevaluation`、`resolve_feedback`；
- **硬纪律**：未经 Director 明确授权，**绝不主动调用** `update_blueprint` 或
  `confirm_consensus`；经 Director 口头授权代改蓝图时，必须传
  `actor: "supervisor_authorized"` 与清晰的 `changeSummary`。

---

## 二、给 Director（用户本人）的实操验收 Instructions

打开工作台后，可以按下面 6 个动作顺序完整体验一轮，重点找找“观塔 → 审 Slides
→ 聚焦沟通 → 改塔重估”的手感：

### 1. 3 秒巡塔（`slides-reeval` 示范项目）

- 扫一眼顶栏：`1/3 已共识`、`2 层待重估` 及最优先卡点提示。
- 扫一眼左栏**自上而下倒塔脊柱**（L1 → L2 → L3）：每层展示层名、Type
  （`Markdown` / `Slides`）、目标共识水位（`Sup` / `Dir` /
  `Stk`）、状态灯和重估原因简标（`下层已更新` / `Prompt 已变`）。

### 2. 体验跨层重估与「直接重确认」

- 点选 **L2 逐页叙事大纲**：
  - 在右侧**交付物面**顶部查看归约条、`base 血缘`（L1 标 `↻`
    表示下层已变化）以及绿底的
    **Supervisor 重估建议**（“6 页大纲适配 12 分钟约束，建议直接重确认”）。
  - 点击右上角 **「直接重确认共识」** → 观察 L2 立刻转绿，全塔变为
    `2/3 已共识 · 1 层待重估`。

### 3. 审阅 16:9 交互式 Slides + 聚焦预览协同

- 点选 **L3 演示文稿 Slides**：
  - 点击顶部重估信号标签（`Prompt 已变 ▾`）展开 **Prompt
    Diff**，直观对照上次共识时的 Prompt 与 Supervisor 经授权补充的新规则。
  - 在 16:9 舞台区用按钮、底部缩略图条或键盘 `←` / `→`
    翻看 6 页 Slides，切换演讲备注。
  - 点击右上角 **「聚焦预览」**：左栏与规则壳收起，完整画布留给当前页 Slides。
  - **测试人机协同**：翻到第 5 页后，直接对会话里的 Agent（Supervisor）说：“我现在看着这一页，帮我把演讲备注加上预计讲解时间，并把单人自用 MVP 的约束补进右栏要点里。”
  - 观察 Agent 调 `get_focus_context` + `put_deliverable`
    后，工作台**无需手动刷新**即实时呈现新版 Slides。

### 4. 留修订意见 & 确认共识

- 在聚焦模式或常规视图下点
  **「留意见待修订」**，对当前 Slide 留一条具体意见，观察 L3 自动亮起
  `有修订意见` 信号。
- 满意后点击 **「确认达成共识」**，系统自动关闭未解决意见并将全塔推至
  `3/3 已共识`。

### 5. 动态改塔（规则面 + 插层/删层与历史抽屉）

- 切到
  **「规则面」**：查看顶部的「最近蓝图变更（Supervisor 经授权代改）」记录；试着调高某层共识水位（如
  `Director` → `Stakeholder`），验证内容无需重做，仅需代理确认。
- 在左栏点 **「+ 增层」** 插入一层（如 `演讲逐字稿`），观察新层自动呈现
  `缺内容`。
- 在左栏点击某层卡片上的 **`×` 删除层**：展开底部 **「历史 / 未归属产物」**
  抽屉，验证旧交付物按正交模型完好保留，并可一键 **「作为新层挂回塔尾」**。

### 6. 原子保存持久化（Save）

- 点击顶栏 **「Save」**：确认顶部状态栏返回新的不可变 Bundle CID 与 `rev`
  版本号；如通过 `ipab://local/towers/...` 打开，将自动原子 CAS 写回 Swarm。
- 如需关闭会话，点击 **「关闭会话」**。

---

## 三、验收反馈重点（供下一轮迭代）

体验完一轮后，你可以重点记录以下维度发回讨论：

1. **信息密度与倒塔手感**：左栏信号够不够直观，是否过密或缺少某项关键信息；
2. **两面检视（交付物面 / 规则面）的切换频率**：改规则与看产物的动线是否顺畅；
3. **聚焦模式与 Agent 对话配合度**：边看 Slides 边口头指挥 Supervisor 的体验有哪些断点；
4. **向 Iteration
   2（面向甲方 Stakeholder 视图）演进**：聚焦模式距离“直接给客户看”还缺什么。
