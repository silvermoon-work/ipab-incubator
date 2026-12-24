# Tower Viewer (`@ipab/tower-viewer`)

基于 `@ipab/viewer-sdk@0.3.0-rc.0` 与 Kernel ABI
1.0.0 的共识之塔工作台。浏览器只读浏览，
Agent 通过 MCP 修改、保存和加载 Bundle；内容级 Citation 点选由内嵌子 Viewer 负责。

## 数据与后端能力

保留 Tower Project v3 的对称 DAG 格式：

- `tower.yaml`：项目标题、描述与 Blueprint 变更审计；
- `blueprint/meta.yaml` 与 `blueprint/bundles/<slot>/`：独立 Blueprint Bundle
  的只追加内联版本；
- `deliverables/<layerId>/meta.yaml` 与 `bundles/<slot>/`：交付物、
  共识历史、修订意见、重估建议与版本槽位；删层时保留历史档案；
- `apps/blueprint/` 与 `apps/layers/<layerId>/`：对应的内联 App；
- `.bundle-preview.yaml`：Agent 保存时刷新项目 Card Preview。

`defineViewer` / `runViewer`
统一声明模型、codec、queries、operators 和离线视图，
无需启动独立 Web/MCP HTTP 端口：

- 只读 queries，`visibility: ["model", "app"]`：`read_tower`、`read_layer`、
  `read_layer_preview`、`get_focus_context`。`set_focus` 仅同步易失浏览焦点，
  不修改文档或 dirty/revision；`embed_open`、`embed_rpc`、`embed_events`、
  `embed_detach` 用于只读嵌入浏览，打开子会话时强制 `readOnly: true`。
- Agent-only operators，`visibility: ["model"]`：`put_deliverable`、
  `put_blueprint`、`update_blueprint`、`confirm_consensus`、
  `submit_reevaluation`、`add_feedback`、`resolve_feedback`、
  `refresh_deliverables`。继续执行模型 Hash 冲突检查、Schema 校验与授权纪律。
- SDK 内置 Agent-only 工具：`save`、`load_bundle({ bundleCid, force? })`、
  `set_citations`。未保存修改会阻止加载，只有明确 `force: true` 才允许丢弃；
  Citation 指令不改变文档 revision/dirty。

未经 Director 明确授权，Agent 不得主动修改 Blueprint 或确认共识。
前端不提供编辑表单、手工绑定、共识确认、意见写入、只读切换或保存入口，
也不调用 `runtime.apply` / `runtime.save`，不再保留 mutation queue。

## 只读工作台与内嵌子 Viewer

- 保留全屏嵌入画布、可拖动 Floating Capsule、三 Tab Floating Menu、
  最多三个子视图的 Keep-Alive/LRU 与先 detach 后 open 的生命周期协调。
- 「塔导航」浏览 Blueprint、各层、Card Preview 与历史产物；「共识与意见」
  查看状态、信号、规则差异、base 血缘、Supervisor 建议、意见及共识历史；
  「会话」展示 `revision`、`dirty`、`confirmedCid`、Bundle/App 与会话状态。
  刷新仅执行只读查询。Agent 的修改、保存和加载通过 runtime 订阅同步。
- 外层 Tower Viewer 不挂载独立 Citation 选择器，所有内容点选与引用统一由
  内嵌子 Viewer（Blueprint / Wiki / UML / Weekly Draft 等）承担，避免双层
  Citation FAB 冲突。

当前 Kernel ABI 1.0.0 宿主暂不提供 `session.embed` 嵌入式子会话通道，
Tower Viewer 自动降级为安全 Card Preview、Schema CID、文件清单、
Blueprint 只读摘要及独立打开命令；不因此启用任何前端写能力，关闭/退出仍回收子会话。

## 构建与验证

工作区依赖由主控统一安装。样例 CAR 构建依赖已经构建好的
`uml-viewer`、`weekly-draft-viewer` 的 App CAR、UML 的
`dist/samples/order-checkout.car`，以及已从 `silvermoon-work/ipab-apps`
毕业的 `@ipab/wiki-viewer` App CAR（通过环境变量 `IPAB_WIKI_VIEWER_CAR`
指定路径，或使用同级检出 `../ipab-apps/bundles/wiki-viewer/dist/app.car`；
构建脚本会校验其为有效的 `system-app.v1` / `wiki-viewer` ESM
CAR，不再回退为空占位）。

```sh
pnpm --filter @ipab/tower-viewer build
pnpm --filter @ipab/tower-viewer typecheck
pnpm --filter @ipab/tower-viewer test
pnpm --filter @ipab/tower-viewer test-coverage
npx eslint bundles/tower-viewer --max-warnings=0
npx prettier --check bundles/tower-viewer
```

产物为 `dist/app.car` 和 `dist/samples/` 中的 Blueprint、Wiki、UML、Weekly
与常规/重估示范塔 CAR。L1 简报采用 Wiki Schema，入口 `wiki.yaml` 通过
`home` 和 `nav` 指向 `brief.md`，并内联 `@ipab/wiki-viewer` App。
测试覆盖 codec 无损保存/重开、Agent operators、
MCP visibility、save/load_bundle/force/set_citations、只读 UI、嵌入桥接与
Citation DOM/编号同步、反向展开聚焦及卸载清理。
