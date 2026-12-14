# Tower of Consensus Workbench (`@ipab/tower-app`)

面向 **Director** 的「共识之塔（Tower of Consensus）」Open App 工作台与
**Supervisor** MCP Server MVP，内建 **Slides 创作交付**三层示范塔。

## 核心特性

- **单项目 Project Bundle（三正交结构）**：
  - `tower.json`：项目元信息与 State（共识记录、修订意见、重估建议、焦点上下文）；
  - `blueprint/blueprint.json`：线性塔蓝图（层序、Type、Prompt、向下闭合三档共识水位）；
  - `deliverables/<layerId>/deliverable.json`：各阶段独立交付物，删层后保留不丢失。
- **实时 State Reducing**：按「内容存在 → 类型合规 → 前提未失效（Prompt / 下层
  `base`
  变更 / 修订意见）→ 水位达标」四项前置条件实时归约每层状态与下一步最优先动作。
- **Director 工作台（Web UI）**：
  - 左栏**自上而下倒塔脊柱**（层名、Type、水位、状态灯、重估原因简标、增删重排 + 底部历史/未归属产物抽屉）；
  - 右栏**两面检视**：交付物面（含归约与 `base` 血缘条、Prompt
    Diff、Supervisor 重估建议、16:9 交互式 Slides 舞台）与规则面；
  - **聚焦预览模式**：收起左脊与规则壳，聚焦当前层交付物，并将 `layerId` 与当前
    `slideIndex` 实时同步到 MCP 焦点上下文。
- **Supervisor MCP Server（零端口 MCP App）**：基于 `@ipab/open-sdk/editor`
  暴露执行面工具（`read_tower`、`read_layer`、`get_focus_context`、`put_deliverable`、`record_supervisor_acceptance`、`submit_reevaluation`、`resolve_feedback`）、受授权纪律约束的控制面工具（`update_blueprint`、`confirm_consensus`）以及内置交互式视图
  `ui://ipab-tower/workbench`（聚焦状态与当前 Slide 页码实时同步至宿主 Model
  Context）。

### 会话侧焦点上下文

上下文摘要把当前层与页码前置，例如
`L1 想法与受众定位｜已共识 · 交付物面` 或
`L3 · 5/6 页 演示文稿 Slides｜待重估 · 交付物面 · 聚焦预览`，
避免会话气泡截断后只剩通用开场白。详情包含项目、层 / 页 ID、对话示例，并明确区分
**当前选择**与**下一步建议**；原有结构化字段保留，`slideIndex` 仍从 0 开始。
切到规则面时不再把记忆中的 Slides 页当作正在查看的页面。

气泡的展开方式、`UI Data` 标签以及点击回到工作台的交互由会话宿主控制；
当前 SDK 的上下文接口仅提供文本与结构化数据，Tower 不伪造可点击定位按钮。

## 构建、部署与验收

跨设备同步后的 **Agent 验收准备 Instructions** 与 **Director 实操验收指引**
详见 [DEPLOYMENT.md](./DEPLOYMENT.md)。

```powershell
pnpm install
pnpm --filter @ipab/tower-app build
```

构建产物位于 `bundles/tower-app/dist/`：

- `dist/app.car`：Tower Workbench Open App Bundle（零端口 MCP App）
- `dist/samples/slides-tower-demo.car`：3 层 Slides 示范项目（L1/L2 已共识，L3 待 Director 审阅确认）
- `dist/samples/slides-tower-reeval.car`：跨层重估示范项目（L1 更新 + L3
  Prompt 变更，附带 Supervisor 重估建议）

快速发布到 `local` Swarm 并打开：

```powershell
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish apps/tower-app .\bundles\tower-app\dist\app.car
pnpm --filter @ipab/tower-app exec ipab --swarm local fs publish towers/slides-reeval .\bundles\tower-app\dist\samples\slides-tower-reeval.car
pnpm --filter @ipab/tower-app exec ipab --swarm local binding set <SCHEMA_CID> <APP_CID> --replace
pnpm --filter @ipab/tower-app exec ipab --swarm local open ipab://local/towers/slides-reeval
```

## 验证

```powershell
pnpm --filter @ipab/tower-app typecheck
pnpm --filter @ipab/tower-app test
pnpm check
```
