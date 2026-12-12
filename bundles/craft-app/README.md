# Craft App (`@ipab/craft-app`)

## MCP migration status: BLOCKED

Craft retains its existing Web App SDK implementation, SSR and native browser
ESM viewer loading. Its MCP Apps migration is deferred until core Daemon CSP and
resource delivery support native ESM without narrowing the viewer contract.
There is no reduced renderer or automatic fallback. CLI `0.1.0-rc.21` builds the
prepared App with `bundle assemble`; this upgrade does not migrate Craft to MCP
Apps.

通用分层造物（**Craft &
Blueprint**）协议校验、Merkle 层壳自底向上状态推导与宿主可视化 Web App。

## 特性

- **无版本号字段 / 无目录数字前缀**：`blueprint.yaml` 与 `craft.yaml`
  以 CID 作为不可变版本，楼层顺序唯一由 `blueprint.yaml` 的 `levels` 数组决定。
- **共识即入层 & 整壳硬链推导**：基于 UnixFS DAG `readBlock` 精确比对
  `CID(levels/<L_i>)` 与 `CID(levels/<L_i>/base)`，自动识别
  `unstarted`、`unreached`、`inheriting`、`stale`、`synced`、`error`
  及优先迭代位置。
- **`overrides/` 物理隔离**：项目级仅允许覆盖 `instructions.md` 与增减
  `skills/`，修改不改变任何 `levels/<id>/` 层壳 CID。
- **确定性内嵌 Viewer**：宿主向各层硬链的 `blueprint/levels/<id>/viewer/`
  注入 React 依赖并内嵌渲染，不依赖任何隐式 Default Viewer。

## 构建与本地验证

```sh
pnpm --filter @ipab/craft-app build
pnpm --filter @ipab/craft-app test
```

构建后将生成：

- `dist/app.car`：Craft 宿主 IPAB App Bundle
- `dist/samples/blueprint.car`：三层示范蓝图 Bundle
- `dist/samples/craft-level0.car`：仅完成 Level 0 的示范 Craft
- `dist/samples/craft-synced.car`：三层全部同步且含项目级 `overrides`
  的示范 Craft
- `dist/samples/craft-stale.car`：下层更新导致上层 `base` 落后的示范 Craft
