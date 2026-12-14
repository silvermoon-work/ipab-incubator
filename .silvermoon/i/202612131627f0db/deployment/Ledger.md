# 部署记录（Ledger）：Agent-Native UML Studio（Phase 1）本地 `local` Swarm 部署

## 当前验收结论（2026-12-14）：返工后已获用户明确验收通过

用户已就返工后的最新交付物（`s89` Editor / `s88` Viewer，含共享 `state-geometry`
与浅色纸张双画布 + `#1e293b`
边/箭头配色对齐）明确确认：「好嘞，可以先验收通过了。」

- **本轮最终验收产物（专属 `local` 命名空间，未覆盖旧路径或全局绑定）**：
  - `bundles/uml-viewer/dist/app.car`：Content CID
    `bafybeif6b7zbhx77j6gsaxecab4h3j4khmzyoszttnzsu3vk2mivyvew3u`
    （`ipab://local/acceptance/uml-studio/rework-20261214-2313/viewer` /
    `rework-color-20261214-2314/viewer`，MCP Apps 验收会话 `s88`，严格只读）
  - `bundles/uml-editor/dist/app.car`：Content CID
    `bafybeifphhrq57yvtybox7vmnb32uj5jcksaex56u4mslazuwma2to5vam`
    （`ipab://local/acceptance/uml-studio/rework-20261214-2313/editor` /
    `rework-color-20261214-2314/editor`，MCP Apps 验收会话 `s89`，可写）
  - `bundles/uml-editor/dist/samples/order-checkout.car`：Content CID
    `bafybeiads3hsl6uadg4ghmqsk2ezxq2ouvedkn5okhmqcdsyxn3hchu34m`
- **返工与复验事实**：
  - 历史拒收原因与现场证据留存于 [Rework-2026-12-14.md](Rework-2026-12-14.md)；
  - State 与 Sequence
    UI/SVG/PNG 统一单一几何源与浅色纸张画布，外围工具栏/侧栏/Inspector
    保留宿主亮/暗主题，补齐 dirty Close 未保存三选保护；
  - 根 `pnpm check` 退出码 `0`；`@ipab/uml-core`（53 tests）、`@ipab/uml-viewer`
    （11 tests）、`@ipab/uml-editor`（12 tests，含真实 CAR + 隔离 Daemon E2E）
    四项 90% 覆盖率门禁全部通过；
  - **已知后续跟进项（经用户知情并同意先验收通过）**：`TC-023` 的权威
    `sessionId` / `revision` 查询上下文已在 `silvermoon-work/ipab` 的
    `origin/main`
    合入（`e459b2e7ac831a3fceef59a3aafe6703e5489d98`），待下一波 RC 发布
    `@ipab/app-sdk`、
    `@ipab/open-sdk` 与 `@ipab/cli` 后再行接入本仓库。
- **验收记录**：`deployment` 维持 `consensus` 策略，按用户明确同意记录
  `accept`（`authority: "user"`）。

以下保留既有早期部署及自测记录，其中会话、端口、版本和命令属于各自记录时的现场，
不保证仍然有效。

## 部署内容（部署了哪些东西）

- **代码快照**：commit `fe36bfc`（包含 `open-sdk@0.1.0-rc.5` /
  `mcp-apps-sdk@0.1.0-rc.2` / `cli@0.1.0-rc.23` 原生多模态升级、离线 PNG 读图
  `render_view_snapshot` 及 UI
  布局与选区上下文优化）
- **目标环境**：本机 `local`
  Swarm（`https://example.invalid/v1/0000000000000000/0000000000000000`），IPAB
  CLI & Daemon `@ipab/cli@0.1.0-rc.23`。
- **精确 Bundle Type Schema CID（`uml-studio.json`）**：
  - `bafyreichn6orkodoxroxi5hirk66af4y3hpbbrt3jrpe4nuky7kijmbfbm`
- **已注入 `local` Swarm 的最新 App Bundles 与多图示例内容 Bundles**：

| Swarm 路径                                | 类型                   | Artifact CID                                                                                        | Content CID                                                            | 说明                                                                                                                                                                                                            |
| ----------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ipab://local/apps/uml-viewer`            | App Bundle（Viewer）   | `bafybeidhcajxoxqmcpseeqhblnwgdaoth5zbcs75hnwbsfrz5colonpp7u`                                       | `bafybeiajhvqk43mnzj4p23neb3tt6je32kil4fssbkdbah2ubsfmn2crje`          | 严格只读 UML Viewer（`@ipab/open-sdk/viewer`，9 个只读 Query 含 `render_view_snapshot`）                                                                                                                        |
| `ipab://local/apps/uml-editor`            | App Bundle（Editor）   | `bafybeica6cqwzaznjf3wdblfgtrskjxldngzqtn2bylx7sdbm3sl3ulpfe`                                       | `bafybeidmyplyjbpauj2xlzniqln542lrpigvvrq53dvt5gtbu2ad6sglge`          | 可写 UML Editor（`@ipab/open-sdk/editor`，含 `render_view_snapshot` 与全部语义/布局 Operators）                                                                                                                 |
| `ipab://local/diagrams/order-checkout`    | Content Bundle（多图） | `bafybeihk4huvwtzxzrwvbezhks5yp6vjgodymv2gcxaf7wmeyjeucaquiu`                                       | `bafybeiads3hsl6uadg4ghmqsk2ezxq2ouvedkn5okhmqcdsyxn3hchu34m`          | **订单结账系统（Order Checkout System）**：同一 Logic Backbone 下包含「Order Lifecycle」状态图（含复合状态/分支/自环）与「Checkout & Payment Flow」时序图（含激活条/`alt`/`opt` 片段/状态不变式/跨图链接）      |
| `ipab://local/diagrams/ipab-open-session` | Content Bundle（多图） | 初始 `bafybeicd2yk7s7kf4yxxndvkux2tvtrh6knuukzob32eo3ytvazw5nayge`，已通过实时 `save` 原子 CAS 更新 | `bafybeigp3radrzoz6zxkvswtsmt5xrv7kcym3ahoosvzj67kunclfzqwsq`（rev 1） | **IPAB Open Session Collaboration**：在实时 `uml-editor` 会话中经 MCP `auto_layout_state_view`（`elkjs`）自动排版并原子 CAS `save` 写回的双图模型（Open Session 生命周期状态图 + Human & Agent 协同编辑时序图） |

- **Schema → App 默认绑定（`local` Swarm）**：
  - Schema `bafyreichn6orkodoxroxi5hirk66af4y3hpbbrt3jrpe4nuky7kijmbfbm` →
    `bafybeidmyplyjbpauj2xlzniqln542lrpigvvrq53dvt5gtbu2ad6sglge`（最新
    `uml-editor`，默认
    `ipab open` 启动编辑器；加
    `--app bafybeiajhvqk43mnzj4p23neb3tt6je32kil4fssbkdbah2ubsfmn2crje`
    启动最新只读 `uml-viewer`）。
- **已通过 MCP App 拉起的最新活跃会话**：
  - `s46`：`uml-editor` 打开 `ipab://local/diagrams/order-checkout`（已实测
    `render_view_snapshot` 整图与局部子图 PNG 传图）
  - `s47`：`uml-viewer` 打开 `ipab://local/diagrams/order-checkout`（已实测
    `render_view_snapshot` 时序图 PNG 传图）

## Agent 自测记录（验了哪些东西）

全部覆盖 `TC-019`、`TC-020`、`TC-021`：

1. **发布与绑定验证（`TC-019`）**：
   - 执行 `pnpm --filter @ipab/uml-viewer --filter @ipab/uml-editor build`
     重新构建 `app.car` 与 `order-checkout.car` 并通过
     `Entry validation: validated`；
   - 使用 `@ipab/cli@0.1.0-rc.22` 完成
     `fs publish`（`apps/uml-viewer`、`apps/uml-editor`、`diagrams/order-checkout`、`diagrams/ipab-open-session`）与
     `binding set --replace`。
2. **多文件 `/ui/r/` 静态托管与 Viewer 只读边界验证（`TC-020`）**：
   - 验证 Daemon
     `/ui/r/<assetsBundleCid>/index.html`、`assets/index-*.js`（~2.14
     MB，证明突破了旧 2 MiB 单文件 `srcdoc` 上限）与 `assets/index-*.css`（24.6
     KB）全部返回 `HTTP 200 OK` 及精确 MIME / CSP；
   - `ipab session show` 确认 Viewer 会话
     `readOnly: true`，仅暴露 8 个只读 Query 工具（`get_document_summary`、`get_backbone`、`get_view`、`inspect_element`、`inspect_view_layout`、`validate_document`、`export_svg`、`export_mermaid`），零写算子、零
     `save`；
   - 使用本机无头 Edge CDP 访问实时 `s28`
     页面并截屏人工视觉核验：零控制台错误、零未捕获异常，State Diagram（Order
     Lifecycle）与点击切换后的 Sequence Diagram（Checkout & Payment
     Flow，含 Actor、激活条、自调用、`alt`/`opt` 片段、绿色状态不变式与 `⇄`
     跨图徽章）均渲染完整，界面无任何写操作按钮。
3. **Editor MCP 算子与原子 CAS `save` 端到端验证（`TC-021`）**：
   - 在 `uml-editor` 会话中依次通过 `ipab session call`
     实测：`validate_document`（`valid: true`）、`auto_layout_state_view`（`elkjs`
     实时重排并递增
     `revision: 1, dirty: true`）、`inspect_element("st-dirty")`（返回 3 条指向时序图的跨图语义链接
     `observedByInvariant` / `triggeredByMessage`）、`export_mermaid`（输出合法
     `stateDiagram-v2`）、`export_svg` 局部 `elementIds: ["st-open","st-dirty"]`
     裁剪导出（`3628 bytes`, `viewBox="336 31 683.5 217"`）；
   - 执行 `save` 验证冲突保护（`status: "conflict"`）及传入 Artifact `expectCid`
     后原子 CAS 写回 `ipab://local/diagrams/ipab-open-session`
     成功（`status: "saved"`,
     `bundleCid: bafybeigp3radrzoz6zxkvswtsmt5xrv7kcym3ahoosvzj67kunclfzqwsq`）；
   - 关闭会话并重新以 `s30` 打开
     `ipab://local/diagrams/ipab-open-session`，无头 Edge 截屏确认重排后的新版本完整加载。
4. **原生多模态 MCP 读图端到端实测（`rc.5` + `render_view_snapshot`）**：
   - 通过 `ipab-session_call` 在活跃会话 `s46`（Editor）与
     `s47`（Viewer）上实测调用 `render_view_snapshot`：
     - `s46` 状态图整图 `view-order-state`：`1400×236 PNG`（`45,359 bytes`,
       `scale 0.85`），原生 `image/png` 块直达 Agent 视觉上下文；
     - `s46` 状态图局部裁剪
       `elementIds: ["processing","payment-decision","confirmed","failed"]`：`1380×393 PNG`（`35,201 bytes`,
       `scale 1.5`, `viewBox="356 32 920 262"`），自动补全语义闭包并紧致裁剪；
     - `s47` 时序图整图 `view-checkout-seq`：`1400×1385 PNG`（`89,967 bytes`,
       `scale 1.483`），离线内置 DejaVu Sans 字体渲染清晰无缺字。

## 用户验收指引

> 提示：请使用本仓库工作区中的 `@ipab/cli@0.1.0-rc.22`（或先将全局 CLI 升级至
> `0.1.0-rc.22` 并确保 Daemon 为 `rc.22`），本机当前运行中的 Daemon 已重启至
> `0.1.0-rc.22`（端口 `51560`）。

1. **体验只读 UML Viewer（`order-checkout` 双图）**：
   ```sh
   pnpm --filter @ipab/uml-editor exec ipab session view s28
   # 或重新打开：
   pnpm --filter @ipab/uml-editor exec ipab --swarm local open ipab://local/diagrams/order-checkout --app bafybeiawxnqtenluwltm6curkgk3np6ox46cjlrt3eaqv5exyydloaaweu
   ```
   - 预期：可切换「Order Lifecycle」状态图与「Checkout & Payment
     Flow」时序图；点击任意带 `⇄`
     徽章的状态/消息/状态不变式，右侧 Inspector 显示 Logic
     Backbone 语义与可点击的跨图跳转链接；支持 `Export SVG` 与
     `Export Mermaid`，且无任何编辑/保存按钮。
2. **体验可写 UML Editor（`order-checkout` 与 `ipab-open-session`）**：
   ```sh
   pnpm --filter @ipab/uml-editor exec ipab session view s29
   pnpm --filter @ipab/uml-editor exec ipab session view s30
   # 或按默认 Binding 直接打开：
   pnpm --filter @ipab/uml-editor exec ipab --swarm local open ipab://local/diagrams/order-checkout
   pnpm --filter @ipab/uml-editor exec ipab --swarm local open ipab://local/diagrams/ipab-open-session
   ```
   - 预期：支持拖拽状态节点实时跟随、连线新建迁移、一键
     `Auto-Layout`、`+ Add State` /
     `+ Add Message`、右侧 Inspector 编辑属性、`Import Mermaid`
     导入新视图，以及点击 `Save` 持久化为新不可变 Bundle CID。
3. **确认验收**：完成亲手验证后，告知我同意接受 `deployment`，我将为你追加
   `deployment` 的 `accept`（`authority: "user"`）事件并关闭本 Idea 全生命周期。
