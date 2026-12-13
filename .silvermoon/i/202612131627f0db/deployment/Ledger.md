# 部署记录（Ledger）：Agent-Native UML Studio（Phase 1）本地 `local` Swarm 部署

## 部署内容（部署了哪些东西）

- **代码快照**：commit `449f3ed`（实现提交
  `b172bbd`、`a4fdabf`、`5d199b4`、`98c96b8`、`1661175`）
- **目标环境**：本机 `local`
  Swarm（`https://example.invalid/v1/0000000000000000/0000000000000000`），IPAB
  CLI & Daemon `@ipab/cli@0.1.0-rc.22`（端口 `51560`，PID
  `56244`；此前旧 Daemon 启动于 `rc.22` 修复之前导致 `resources/mcp/`
  静态路由 404，已完成优雅重启至 `0.1.0-rc.22`）。
- **精确 Bundle Type Schema CID（`uml-studio.json`）**：
  - `bafyreichn6orkodoxroxi5hirk66af4y3hpbbrt3jrpe4nuky7kijmbfbm`
- **已注入 `local` Swarm 的 App Bundles 与多图示例内容 Bundles**：

| Swarm 路径                                | 类型                   | Artifact CID                                                                                        | Content CID                                                            | 说明                                                                                                                                                                                                            |
| ----------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ipab://local/apps/uml-viewer`            | App Bundle（Viewer）   | `bafybeiat66e3uoqkzaudjajkhoqpxjbxs5i52a4b75ergql7vilh4jzzj4`                                       | `bafybeiawxnqtenluwltm6curkgk3np6ox46cjlrt3eaqv5exyydloaaweu`          | 严格只读 UML Viewer（`@ipab/open-sdk/viewer`，多文件 `resources/mcp/` 资产 CID：`bafybeiadcnswko5zwtz5c3wksouamsrn3wrzwomp33bonol7p2ra665ura`）                                                                 |
| `ipab://local/apps/uml-editor`            | App Bundle（Editor）   | `bafybeihdqexexqdl7fe3sd4ndaljrrcwg7azsdlkakwlvuaqaemmqg7pw4`                                       | `bafybeihvzhismnobwzcj4cvvj567giy3u6ngliknk726xyktrmp5vyb6fi`          | 可写 UML Editor（`@ipab/open-sdk/editor`，多文件 `resources/mcp/` 资产 CID：`bafybeichbv5fzi7lo3nrprf2zuc4nzsibmrkcaezxag7ynmoiik4gwntii`）                                                                     |
| `ipab://local/diagrams/order-checkout`    | Content Bundle（多图） | `bafybeihk4huvwtzxzrwvbezhks5yp6vjgodymv2gcxaf7wmeyjeucaquiu`                                       | `bafybeiads3hsl6uadg4ghmqsk2ezxq2ouvedkn5okhmqcdsyxn3hchu34m`          | **订单结账系统（Order Checkout System）**：同一 Logic Backbone 下包含「Order Lifecycle」状态图（含复合状态/分支/自环）与「Checkout & Payment Flow」时序图（含激活条/`alt`/`opt` 片段/状态不变式/跨图链接）      |
| `ipab://local/diagrams/ipab-open-session` | Content Bundle（多图） | 初始 `bafybeicd2yk7s7kf4yxxndvkux2tvtrh6knuukzob32eo3ytvazw5nayge`，已通过实时 `save` 原子 CAS 更新 | `bafybeigp3radrzoz6zxkvswtsmt5xrv7kcym3ahoosvzj67kunclfzqwsq`（rev 1） | **IPAB Open Session Collaboration**：在实时 `uml-editor` 会话中经 MCP `auto_layout_state_view`（`elkjs`）自动排版并原子 CAS `save` 写回的双图模型（Open Session 生命周期状态图 + Human & Agent 协同编辑时序图） |

- **Schema → App 默认绑定（`local` Swarm）**：
  - Schema `bafyreichn6orkodoxroxi5hirk66af4y3hpbbrt3jrpe4nuky7kijmbfbm` →
    `bafybeihvzhismnobwzcj4cvvj567giy3u6ngliknk726xyktrmp5vyb6fi`（`uml-editor`，默认
    `ipab open` 启动编辑器；加
    `--app bafybeiawxnqtenluwltm6curkgk3np6ox46cjlrt3eaqv5exyydloaaweu`
    启动只读查看器）。
- **已预拉起的活跃会话（端口 `51560`）**：
  - `s28`：`uml-viewer` 打开 `ipab://local/diagrams/order-checkout`
  - `s29`：`uml-editor` 打开 `ipab://local/diagrams/order-checkout`
  - `s30`：`uml-editor` 打开
    `ipab://local/diagrams/ipab-open-session`（加载最新 CAS 保存版本
    `bafybeigp3radrzoz6zxkvswtsmt5xrv7kcym3ahoosvzj67kunclfzqwsq`）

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
