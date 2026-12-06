# 测试规格（索引）：Craft & Blueprint 协议与宿主 Web App

本文档承接
`test-scope/Spec.md`，为每条测试场景建立独立用例文件（`cases/TC-*.md`）。

## 公共测试环境与前置条件

- Node.js 版本匹配根目录 `.node-version`（`>=22.20.0`），使用 `pnpm`
  工作区与已发布 `@ipab/*` 包；
- 自动化测试运行于 Vitest（含 `jsdom` 前端组件环境）与内存 UnixFS
  DAG 块存储，不依赖外部网络；
- 部署测试使用本地构建产物 `bundles/craft-app/dist/app.car` 及
  `bundles/craft-app/dist/samples/*.car`。

## 实现测试（自动化）

- **协议 Schema 与结构校验**
  - [TC-001：合法 `blueprint.yaml` 与 `craft.yaml` 通过校验](./cases/TC-001.md)
  - [TC-002：禁止字段与非法/重复 `level id` 显式报错](./cases/TC-002.md)
  - [TC-003：`blueprint` 缺失必填资产或损坏时显式报错](./cases/TC-003.md)
  - [TC-004：`craft` Level 0 缺 `content/` 或不可读时显式报错](./cases/TC-004.md)
  - [TC-005：`craft` 非 0 层缺 `content/` 或 `base/` 时显式报错](./cases/TC-005.md)
- **UnixFS DAG 硬链与自底向上状态推导**
  - [TC-006：`levels/` 为空时 Level 0 为 `unstarted`](./cases/TC-006.md)
  - [TC-007：仅完成 Level 0 且上层目录省略时推导为 `inheriting`](./cases/TC-007.md)
  - [TC-008：未共识上层直接硬链下层壳时推导为 `inheriting`](./cases/TC-008.md)
  - [TC-009：全部楼层逐级同步时 `nextFocusLevelId` 为 `null`](./cases/TC-009.md)
  - [TC-010：下层更新导致上层 `base/` 落后时推导为 `stale`](./cases/TC-010.md)
  - [TC-011：切换新 `blueprint`（增删/重排楼层）准确推导状态](./cases/TC-011.md)
- **项目级 `overrides` 合并与 CID 隔离**
  - [TC-012：修改 `overrides/` 不改变任何 `levels/<id>` 层壳 CID](./cases/TC-012.md)
  - [TC-013：`overrides` 覆盖 `instructions.md` 与增减 `skills` 及非法引用报错](./cases/TC-013.md)
- **Viewer 契约、宿主 React 注入与 UI 渲染**
  - [TC-014：服务端仅分发白名单 `viewerCid` 资源并拒绝越权请求](./cases/TC-014.md)
  - [TC-015：宿主向 `viewer/` 注入 React 依赖并内嵌渲染 `content/`](./cases/TC-015.md)
  - [TC-016：未共识 `inheriting` 层展示沿用提示、下层渲染及本层指引与 `sample/` 预览](./cases/TC-016.md)
  - [TC-017：`viewer/` 缺失、工厂非法或渲染异常时显式报错且不崩溃宿主](./cases/TC-017.md)
- **示例造物构建与全量工程门禁**
  - [TC-018：端到端构建 `app.car` 与多状态示范 CAR 并通过根 `pnpm check`](./cases/TC-018.md)

## 部署测试（端到端／手工）

- **本地 IPAB 真实构建与运行验收**
  - [TC-019：使用本地 `@ipab/cli` 检查 `app.car` 与示范 CAR 元数据](./cases/TC-019.md)
  - [TC-020：本地启动 Craft 宿主 Web App 打开多状态示范 `craft` 并在浏览器验收](./cases/TC-020.md)
