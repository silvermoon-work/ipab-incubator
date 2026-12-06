# 部署记录（Ledger）：Craft & Blueprint 本地构建与验收交付

## 部署内容（部署了哪些东西）

- **交付提交**：`72be017`（代码与测试）、`c5687f3`（实现台账）
- **交付范围**：本地孵化器工作区包
  `bundles/craft-app`（`@ipab/craft-app`，`private: true`；遵循非目标约束，不发布 npm、不部署远端生产环境）
- **本地构建产物**（运行 `pnpm --filter @ipab/craft-app build` 生成）：

| 产物路径                                          | 规范 CID                                                      | Schema CID                                                    | 说明                                                    |
| ------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| `bundles/craft-app/dist/app.car`                  | `bafybeiagpngxicapowirranhgilyuopazvfzes4rnqj6zk27zcaug24kva` | `bafyreifualoac4ddlzl63jlfstz4xsq75cai5t6ywu3j3khhyukoccmybm` | Craft 宿主 IPAB Web App（支持 `schemas/craft.json`）    |
| `bundles/craft-app/dist/samples/blueprint.car`    | `bafybeighph3j2oncd6fpsfmu2l2q42xkwxvvnz6bacuhaagfauef3wrb5e` | `bafyreidnvfvw3omrzblj5cybsi6sswjkhvg2o3mv66rtmmgdvha53evbwi` | 三层示范蓝图（`vision` / `structure` / `page`）         |
| `bundles/craft-app/dist/samples/craft-level0.car` | `bafybeifavalnrgt62tecdwlz5i4xp2wpnzieqer6nrnfg4kek3ywxvxlmu` | `bafyreig52vgpnjaa2kpkhe4eb4tdkxyvip7f7zwgtcgrn7bjbo5ac77lum` | 仅落定 Level 0，上层省略（`inheriting`）                |
| `bundles/craft-app/dist/samples/craft-synced.car` | `bafybeigh622b4x5rnf6qrrhickxilrypbm5f5o6kq5inqnekjwrypxh6uq` | `bafyreig52vgpnjaa2kpkhe4eb4tdkxyvip7f7zwgtcgrn7bjbo5ac77lum` | 三层全同步 + 项目级 `overrides/vision/`                 |
| `bundles/craft-app/dist/samples/craft-stale.car`  | `bafybeifvu24plh6j4wuqrmhulckkkobetvf4daymbp7eilwfqm2okjzmei` | `bafyreig52vgpnjaa2kpkhe4eb4tdkxyvip7f7zwgtcgrn7bjbo5ac77lum` | 底层 `vision` 更新导致 `structure/base` 落后（`stale`） |

## Agent 自测记录（验了哪些东西）

1. **本地 `@ipab/cli` 真实检验（`TC-019`）**：
   - 在隔离 `--state-dir` 下使用
     `bundles/craft-app/node_modules/@ipab/cli/dist/main.js --json bundle inspect <car>`
     逐一检验上述 5 个 CAR 文件，全部返回退出码 `0` 且通过 Bundle /
     Schema 校验；三份示范 Craft 共享完全一致的 `schemaCid`。
2. **端到端测试与全量门禁（`TC-018`）**：
   - `pnpm check`（`format-check`、`build`、`typecheck`、`lint --max-warnings=0`、`test-ci`）：全部通过；
   - `pnpm --filter @ipab/craft-app test-coverage`（含
     `release-e2e`）：5 个测试文件 / 15 条测试全过，覆盖率 Statements `97.06%` /
     Branches `90.96%` / Functions `98.87%` / Lines `97.85%`。

## 用户验收指引（`TC-020`）

请在本仓库根目录依次执行以下命令进行本地人工体验与最终验收：

```sh
# 1. 构建 Craft App 与多状态示范 CAR
pnpm --filter @ipab/craft-app build

# 2. 使用本地 IPAB CLI 在浏览器中分别打开三种演进状态的示范 Craft
# （可使用全局 ipab 或 node bundles/craft-app/node_modules/@ipab/cli/dist/main.js）
ipab exec bundles/craft-app/dist/app.car bundles/craft-app/dist/samples/craft-level0.car
ipab exec bundles/craft-app/dist/app.car bundles/craft-app/dist/samples/craft-synced.car
ipab exec bundles/craft-app/dist/app.car bundles/craft-app/dist/samples/craft-stale.car
```

**验收关注点**：

- `craft-level0.car`：优先迭代指向 `structure`；选中 `structure`
  时顶部忠实提示“本层尚未形成共识，当前沿用下层「核心定位」表达”，并使用
  `vision` 的 Viewer 内嵌渲染下层内容；切换至「Sample 示范预览」标签后使用
  `structure` 自身的 Viewer 渲染示范大纲。
- `craft-synced.car`：三层均为「已同步」，整体状态「全部同步」；切至 `vision`
  的「指引与技能」标签可见「项目级已覆盖」徽标及 `custom-review` 技能。
- `craft-stale.car`：优先迭代指向 `structure` 并显示 `stale` 翻修警告（展示当前
  `base` 与期望下层壳 CID 差异）。

确认无误后，请由用户通过 Silvermoon 接受 `deployment`
检查点（`authority: "user"`）。
