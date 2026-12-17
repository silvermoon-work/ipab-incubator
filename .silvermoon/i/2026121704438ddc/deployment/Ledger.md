# 部署记录（Ledger）：Tower Workbench v3 悬浮极简重构与独立 Blueprint Editor（本地 `local` Swarm）

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）
>
> 本阶段保持默认 `consensus` 策略：先由 Agent 完成本地 `local`
> Swarm 部署与自测并提交准确元组，等待用户亲手在 MCP
> Apps 中体验并明确验收后再记录 `accept`（`authority: "user"`）。

## 部署内容（部署了哪些东西）

- **交付提交**：
  - `c61390c`：`feat(tower-app,blueprint-editor): implement v3 floating UX, independent Blueprint Bundle/Editor, and auto-save`
  - `ed2ad30`：`docs(tower-floating-blueprint): record implementation Ledger for v3`
  - `ae4c370`：`chore(tower-floating-blueprint): submit and accept implementation (delegated)`
  - 现场体验修复：`fix(tower-app): toggle FloatingMenu solely via onClick so pointerup+click never double-toggles`（修复真实浏览器中
    `pointerup` 后 microtask 清除抑制标记导致紧随 `click`
    二次切换使胶囊点不开的回归，并补齐真实 `pointerup → microtask → click`
    回归测试）
- **目标环境**：本机 `local` Swarm（`ipab` CLI `0.1.0`，PID `28920`，已启用
  `IPAB_SESSION_EMBED_ALLOWLIST=bafybeidh3axnqcethmn3mog7l6ewcmr2dqdargsi2svhvs5rglt3kz64pq`）。
- **已导入与发布的 v3 App / Content Bundle 清单**：

| Swarm 路径 / 名称                   | 类型                            | Content CID                                                   | Schema CID                                                    | 大小 / 块数              |
| ----------------------------------- | ------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------ |
| `ipab/apps/blueprint-editor`        | App Bundle（Blueprint Editor）  | `bafybeibllxolowmmnrktzgaiybto3rpyv3wqzvgcqgwpp74znmpdjwdjcm` | `bafyreifualoac4ddlzl63jlfstz4xsq75cai5t6ywu3j3khhyukoccmybm` | `1,541,677 B` / 61 blk   |
| `ipab/apps/tower-app`               | App Bundle（Tower v3）          | `bafybeidh3axnqcethmn3mog7l6ewcmr2dqdargsi2svhvs5rglt3kz64pq` | `bafyreifualoac4ddlzl63jlfstz4xsq75cai5t6ywu3j3khhyukoccmybm` | `2,453,877 B` / 76 blk   |
| `ipab://local/blueprints/demo`      | Content Bundle（Blueprint v1）  | `bafybeiab2jch3bl7ivzfmda24e5a6lwr7j4bqd2ymy6oaiofd3ityc2uzy` | `bafyreid6ddjzaxii2u6xwtvd7645dkctqshbonm4lzmlxkqpkdvi6sbk74` | `5,700 B` / 6 blk        |
| `ipab://local/towers/hetero-demo`   | Content Bundle（Tower v3）      | `bafybeiez2qwc7exzeek6yjnlfffq7uj5vnl63gnp6fouiwcuivdlitknu4` | `bafyreib2p3d5bk2pb42vrv45l4fcdywnzzuos5tgnmmlcteicxtpdy5s4q` | `14,176,666 B` / 278 blk |
| `ipab://local/towers/hetero-reeval` | Content Bundle（Tower v3 重估） | `bafybeiet2jh54tcd2raukel3myrf3wsw3c7ll5itklkf3dnvq7zvv6pzyu` | `bafyreib2p3d5bk2pb42vrv45l4fcdywnzzuos5tgnmmlcteicxtpdy5s4q` | `14,182,087 B` / 283 blk |

- **Schema → App 默认绑定（`local` Swarm）**：
  - Blueprint
    v1（`bafyreid6ddjzaxii2u6xwtvd7645dkctqshbonm4lzmlxkqpkdvi6sbk74`）→
    `blueprint-editor`（`bafybeibllxolowmmnrktzgaiybto3rpyv3wqzvgcqgwpp74znmpdjwdjcm`）
  - Tower Project
    v3（`bafyreib2p3d5bk2pb42vrv45l4fcdywnzzuos5tgnmmlcteicxtpdy5s4q`）→
    `tower-app`（`bafybeidh3axnqcethmn3mog7l6ewcmr2dqdargsi2svhvs5rglt3kz64pq`）
- **当前已拉起的授权态 MCP Apps 活跃体验会话**：
  - 会话 ID：`b8605411-399a-4d72-9e29-4e8d1c7d4615`
  - 目标：`ipab://local/towers/hetero-reeval`（View：`ui://ipab-tower/workbench`，已验证
    `embedAvailable: true`）

## Agent 自测记录（验了哪些东西）

1. **全仓工程门禁（`TC-12`）**：
   - `pnpm check`（`format-check` + 全仓 13 个包 `build` + `typecheck` +
     `lint --max-warnings=0` + `test-ci`）退出码 `0` 全部通过；
   - `@ipab/blueprint-editor` 覆盖率：Statements `97.57%` / Branches `90.93%` /
     Functions `100%` / Lines `99.19%`；
   - `@ipab/tower-app` 覆盖率：Statements `97.03%` / Branches `90.16%` /
     Functions `96.50%` / Lines `98.13%`。
2. **本地 `local` Swarm 独立 Blueprint 验收（`TC-13`）**：
   - 成功导入 5 份 CAR（全部返回 `validation.status: "validated"`）并完成
     `app_set`、`app_associate` 与 `fs_set`；
   - 不传 `app` 参数调用
     `session_open(target="ipab://local/blueprints/demo", openBrowser=false)`
     自动按精确 Schema 解析并打开 `@ipab/blueprint-editor`；调用
     `read_blueprint` 准确返回 3 层蓝图结构与规范 SHA-256 哈希。
3. **本地 `local` Swarm Tower v3 MCP Apps 自测（`TC-14`）**：
   - 不传 `app` 参数调用
     `session_open(target="ipab://local/towers/hetero-reeval", openBrowser=false)`
     自动解析并打开 `@ipab/tower-app` v3（会话
     `3e693db6-41d1-4ed8-bcf4-1f92ddc58913`）；
   - 调用 `read_tower`、`get_focus_context` 与 `set_focus` 核验：
     - `project.version === 3`，`blueprintContext.activeBundlePath === "blueprint/bundles/v0002-20261215-063000z"`，`blueprintContext.resolvedAppCid === "bafybeibllxolowmmnrktzgaiybto3rpyv3wqzvgcqgwpp74znmpdjwdjcm"`（`appSource: "inline"`）；
     - `l2-architecture` 内联 App
       `resolvedAppCid === "bafybeics6u6fz2j3nuvnogvjkokh53zkqmquyzewlb5guhmlmzxrqih3yy"`（`appSource: "inline"`），状态为
       `needs_reevaluation`（`base_changed`），附 Supervisor `reconfirm`
       重估建议；
     - 双焦点 `target: "blueprint"` 与 `target: "layer"` 无脏态切换正常；
     - 当前本机默认 Daemon 尚未配置
       `IPAB_SESSION_EMBED_ALLOWLIST`，`embedAvailable: false`，工作台进入非阻塞的全屏结构化只读降级视图（交付物 Card
       Preview & Blueprint 结构化层表）。

## 用户验收指引

1. **直接体验当前已打开的 v3 跨层重估示范（会话
   `3e693db6-41d1-4ed8-bcf4-1f92ddc58913`）**：
   - 验证打开即
     **100% 全屏画布、默认收起导航**，无旧版顶部栏/状态横幅/固定左脊柱/双模式；
   - **拖拽立体悬浮胶囊**：按住右下角磨砂玻璃悬浮胶囊自由拖动到任意位置，观察多层投影与微浮起动效、拖动时不误触展开菜单、拖到边缘自动限位；
   - **单一三 Tab Floating
     Menu**：点击胶囊在就近象限弹出悬浮菜单，体验「塔导航」（切换
     `Blueprint · 塔结构` / `L1` / `L2` /
     `L3`）、「共识与意见」（查看重估信号、Supervisor 建议、共识历史、执行确认/留意见观察自动保存与轻量悬浮 Toast）、「会话」；验证点击画布空白处或按
     `Esc` 收起。
2. **如需在当前本机开启实时嵌入式子 App 渲染（授权态 `TC-14` 全量闭环）**：
   ```powershell
   $env:IPAB_SESSION_EMBED_ALLOWLIST = "bafybeihto2nh2qp3betpuf65wic35tasvjjvikkf5e5fzst25mgvjcmkla"
   ipab daemon restart
   ```
   重启 Daemon 后重新通过 MCP Apps 打开 `ipab://local/towers/hetero-reeval` 或
   `ipab://local/towers/hetero-demo`，可体验：
   - L1（Open Note）、L2（UML Studio）、L3（Weekly Draft）与 **Blueprint
     · 塔结构（`@ipab/blueprint-editor`）** 全屏实时内嵌切换；
   - 跨 iframe 流畅拖拽悬浮胶囊（Drag Shield 防吞事件）；
   - 在任意内嵌子 App 或 Blueprint
     Editor 内编辑并点击「保存」，验证父包自动联动保存落盘与轻量 Toast 提示。
3. **体验独立打开 Blueprint Editor（`TC-13`）**：
   - 通过 MCP Apps 打开 `ipab://local/blueprints/demo`，验证
     `@ipab/blueprint-editor` 独立双栏编辑、增删层、调序与保存。

亲手体验确认无误后，请告知是否接受 `deployment` 检查点（我将记录
`authority: "user"`
接受事件）；如对悬浮质感、交互细节或功能有任何微调意见，随时告诉我直接迭代。
