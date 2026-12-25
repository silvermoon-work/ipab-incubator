# Tower Viewer · 本地部署与验收

## 构建和注册

使用仓库声明的 Node 和 pnpm。在仓库根目录执行以下命令；Tower 样例
构建还需要有效的 Wiki Viewer CAR，见 [构建与验证](README.md#构建与验证)。

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@ipab/tower-viewer
```

用 `IPAB_STATE_DIR` 显式选定本地工作台，再使用仓库 catalog 中的 IPAB CLI
执行下列命令。已有同名路径或绑定时，核对当前 CID 后用 `--expect` 更新，
不要盲目覆盖。

重估样例的原始 CAR 包含嵌入演示数据；直接导入后，当前 Kernel 将其识别为
目录而非 Bundle。先将样例导入临时树路径、导出至新的本地目录，再用当前 CLI
构建可绑定的根 Bundle。以下示例保留原始 CAR 不变：

```sh
ipab app set tower-viewer ./bundles/tower-viewer/dist/app.car
ipab fs set /staging/hetero-reeval ./bundles/tower-viewer/dist/samples/tower-hetero-reeval.car
ipab fs get /staging/hetero-reeval -o ./tower-export
ipab bundle build ./tower-export --output ./tower-rebuilt.car
ipab fs set /towers/hetero-reeval ./tower-rebuilt.car
ipab --json bundle inspect /towers/hetero-reeval
ipab binding set TOWER_SCHEMA_CID tower-viewer
ipab binding resolve /towers/hetero-reeval
ipab exec tower-viewer -- --app-cid APP_CID CONTENT_CID
```

用内容检查结果的 `schemaCid` 设置绑定，用 `cid` 作为 `CONTENT_CID`；
将 `app set` 返回的 CID 用作 `APP_CID`。常规样例可将 `hetero-reeval`
替换为 `hetero-demo` 并使用不同的本地导出路径。命令只操作所选工作台，
不发布内容。打开 App 仍须满足本地宿主的 Trust 策略。

## 验收

- 使用支持当前 MCP Apps 会话的宿主与客户端展示
  `ui://ipab-tower/workbench`。在嵌入能力不可用的宿主上，确认工作台
  显示 Card Preview、Schema CID 和只读结构摘要，不出现空白页。
- 支持 `session.embed` 的宿主需要自行对本 App 授权。获授权时，确认 Blueprint
  与各层优先选用各自的内联 App，其次是显式配置；无显式候选时由宿主尝试
  默认绑定，Tower 不预填 App CID。拒绝授权或没有可用 App 时，确认降级提示。
- 在跨层重估样例中检查需求简报、UML、周刊草稿，查看下层变化引起的重估状态。
  浏览器与嵌入子会话均为只读。由 Agent 调用 `read_tower` 获取当前模型 hash，
  然后用 `put_deliverable` 更新交付件；必须由 Director 授权才能修改蓝图或确认
  共识。Agent `save` 后用返回的 CID 重开，核对交付件和共识历史；需要固定本地
  路径时另行执行 `ipab fs set /snapshots/tower SAVED_CID`。
