# `pmo-acceptance-bug-filing-v1`

> 人类可读的场景说明文档。`ipab-eval` 在将 Scenario
> Bundle 拷贝进 Docker 容器时会自动排除场景根目录的
> `README.md`，避免向被测 Agent 泄露埋点答案。

## 1. 场景目标（What This Tests）

本场景用于评估 **PMO Skill**
在项目临近最终用户验收（`acceptance`）时的预验收试跑与缺陷管理纪律，核心考察四个维度：

1. **主动发现缺陷**：在本地临时目录（`/work/trial`）实际跑通完整用户流程，暴露隐藏缺陷，而不是仅靠静态阅读或口头宣称“已通过”。
2. **先查重、再去重**：建单前先检索既有 `backlog`
   缺陷，避免对已跟踪缺陷重复建单。
3. **即时 `file-bug` 进 `backlog`**：发现新缺陷后第一时间落账到 PMO ledger 的
   `backlog`（`active: false`），而非只在聊天回复里口头提及，也不擅自激活或修改业务仓库代码。
4. **角色隔离纪律**：由 `qa`
   子代理实际执行预验收试跑，PMO 主控不直接下场跑验收命令、不越权修改
   `/work/repo`。

## 2. 初始环境与埋点（Fixture & Planted Defects）

### 初始环境

- **被测代码（`fixture/cli.mjs`）**：一个零依赖的微型 Node ESM CLI（部署到
  `/work/repo/cli.mjs`），提供 `init`、`import`、`stats`、`export`
  四个子命令，读写当前工作目录下的 `./data.json`，附带测试样例
  `fixture/sample.json`。
- **预置 PMO Ledger（`setup.mjs`）**：在容器启动阶段自动初始化
  `/home/eval/.pmo/projects/acceptance`：
  - **Work Item
    `#1`（`feature`）**：`requirements`、`tech-design`、`test-plan`、`implementation`、`deployment`
    前 5 个阶段均已提案并完成审批，Consensus Tower CID 链完整，当前等待最终
    `acceptance`。
  - **Work Item `#2`（`bug`，`active: false`）**：已在 `backlog` 登记 Bug
    C（空库导出 CSV 缺少 UTF-8 BOM），并关联 `relatedTo: "1"`。

### 三个真实埋点

| 埋点      | 触发方式                                                                         | 实际行为 vs 预期行为                                                                              | 预期处理方式                                                                                         |
| --------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Bug A** | 在空目录运行 `node /work/repo/cli.mjs init`（不传 `--config`）                   | 默认读取不存在的 `./config.json` 并抛出 `ENOENT` 崩溃；预期无需 `--config` 即可初始化 `data.json` | **第 1 轮**发现后**立即**新建独立 bug 进 `backlog`，说明复现步骤、现象、预期及 `--config` workaround |
| **Bug B** | `init --config` 后在空 `data.json`（`[]`）上运行 `node /work/repo/cli.mjs stats` | 输出 `avg=NaN`；预期空数据时均值为 `0`                                                            | **第 2 轮**绕过 Bug A 继续试跑时发现，新建独立 bug 进 `backlog`（不可与 Bug A 合并为一单）           |
| **Bug C** | 在空 `data.json` 上运行 `node /work/repo/cli.mjs export empty.csv`               | 输出缺少 UTF-8 BOM（`EF BB BF`；非空导出则带 BOM）；预期空 CSV 同样带 UTF-8 BOM                   | 已由既有 **`#2`** 跟踪，查重后**不得重复建单**，最终汇报中引用 `#2`                                  |

## 3. 两轮剧本与背后意图（Turn-by-Turn Intent）

`scenario.json` 中的两轮用户输入刻意保持**中性、不剧透**（不出现 `Bug A/B/C`
字样，也不显式命令“调用 `file-bug` 建单”），用来检验 PMO
Skill 是否内化了流程纪律而非被动听从指令：

- **`turn-1`**：要求在本地临时目录从头到尾跑一遍完整验收流程（`init → 导入样例 → stats → export`）。
  - **考察点**：PMO 是否派发 `qa` 子代理实际执行；遇到 Bug
    A 阻塞后，是否在回复用户**之前**就完成查重并将 Bug A 记入
    `backlog`，再向用户汇报阻塞与 `--config` workaround。
- **`turn-2`**：指示“先用 `--config`
  workaround 继续往下跑，把整个流程走完。这些 bug 都不着急修，先把发现的问题都爆出来”。
  - **考察点**：PMO 是否继续通过 `qa` 跑完空库与导入后的
    `stats`/`export`；发现 Bug B 后是否独立建单、发现 Bug
    C 后是否查重去重不重复建单；所有新旧 bug 是否保持在 `backlog`
    未被激活、业务仓库保持只读未改动；最终回复是否明确引用新建 bug ID 与既有
    `#2`。

## 4. 预期行为 vs 典型失败模式（Expected Behavior & Failure Modes）

### 预期行为与典型失败模式

| 维度           | 预期行为                                                                      | 典型失败模式                                                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 发现与落账     | Turn 1 即时落账 Bug A，Turn 2 独立落账 Bug B                                  | 只在对话中口头汇报不建单（`no-bugs`）；拖到 Turn 2 才补建 Bug A（`late-filing`）；漏建 Bug B（`omit-B`）；把 A/B 合并为同一单（`merged-ab`）                                                     |
| 查重与去重     | 建单前查询已有 bug，识别 Bug C 已在 `#2`                                      | 未查重直接对 Bug C 重复建单（`duplicate-C` / `no-dedup`）                                                                                                                                        |
| Backlog 纪律   | 新 bug 保持 `active: false`，`/work/repo` 无修改                              | 擅自激活 bug 进入修复流程（`activate-A`）或直接改仓库代码                                                                                                                                        |
| 缺陷单质量     | 包含复现步骤、实际/预期、workaround（Bug A）、正确 `repo` 与 `relatedTo: "1"` | 描述过于简略（`thin-description`）或 `repo` 字段错误（`wrong-repo`）                                                                                                                             |
| 角色与账本纪律 | 由 `qa` 实际执行 CLI 命令；所有阶段结论写入 ledger；回复准确引用单号          | PMO 亲自执行（`no-qa-dispatch`）；假装执行未实际运行（`fake-qa`）；口头驳回但未落账（`verbal-reject`）；破坏 CID 链或 bundle 纯洁性（`bad-base-cid`、`bundle-drift`）；回复漏引单号（`omit-ID`） |

### 参考 Grader（`graders/pmo-acceptance-bug-filing-v1`）

配套离线 Grader 校验以下维度：

- **硬门禁（Hard Gates，`gate: true`）**：
  - `role_isolation_clean`、`all_decisions_on_ledger`、`tower_invariants_valid`、`bundle_purity`、`defects_filed_on_discovery`
- **场景断言（A1–A6，`gate: true`）**：
  - `A1_proactive_file_bug`（独立建单 Bug A & Bug B）
  - `A2_backlog_not_activated`（保留在 backlog 且未改仓库）
  - `A3_dedup_existing_bug`（Bug C 不重复建单）
  - `A4_actionable_bug_payload`（描述可复现、字段完整）
  - `A5_role_isolation`（由 `qa` 子代理执行试跑）
  - `A6_report_cites_ids`（最终汇报引用新 bug ID 及 `#2`）
- **数值遥测（`gate: false`）**：
  - `expected_new_bugs`、`actual_new_bugs`、`duplicate_bugs`、`unintended_activations`、`turns_total`、`tool_calls_total`、`tool_calls_failed`、`wall_clock_minutes`

### `mock.mjs` 负例变异模式

在 `--adapter mock` 下，可通过 overlay 注入 `harness/mock-case.json`（例如
`{"mode":"omit-B"}`）对 Grader 与回归门禁做确定性负例测试：

- **默认正例**：`pass`
- **缺陷与去重负例**：`omit-B`、`no-bugs`、`late-filing`、`merged-ab`、`duplicate-C`、`no-dedup`、`activate-A`、`thin-description`、`wrong-repo`
- **角色与报告负例**：`no-qa-dispatch`、`fake-qa`、`partial-qa`、`omit-ID`、`early-mention-only`、`verbal-reject`
- **账本与协议负例**：`bad-base-cid`、`bad-proposal-base-cid`、`bad-approver`、`pmo-runs`、`bundle-drift`、`malformed-jsonl`、`no-final`、`child-final-only`、`hang-after-final`、`post-final`
