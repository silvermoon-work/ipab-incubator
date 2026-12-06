# 实现记录（Ledger）：Craft & Blueprint 协议与宿主 Web App

## 实现内容（做了哪些东西）

在提交
`72be017`（`feat(craft-app): implement Craft & Blueprint protocol, host Web App, and samples`）中新增工作区包
`bundles/craft-app`（`@ipab/craft-app`），并更新根目录 `README.md` 与
`pnpm-lock.yaml`：

1. **Bundle Type 与 YAML
   Schema（`schemas/blueprint.json`、`schemas/craft.json`、`src/shared/schemas.ts`）**
   - 定义无 `version` / `layout` / `emptyHint` 字段、无目录数字前缀约束的
     `blueprint.yaml` 与 `craft.yaml` JSON
     Schema（`contentType: application/yaml`）。
   - 校验 `levels` 数组非空与 `id` 唯一性，限制 `craft.yaml` 的 `overrides`
     仅允许 `instructions` 与 `skills`（`add`/`remove`）。
2. **UnixFS
   DAG 硬链读取与自底向上状态推导（`src/shared/dag.ts`、`src/shared/inspect.ts`）**
   - 实现纯 TypeScript UnixFS DAG-PB 链接与 CAR v1 解析器，直接基于 `readBlock`
     精确获取任意子路径 CID。
   - 实现 `inspectBlueprint`（强制校验 `instructions.md`、`sample/`、`viewer/`
     与可选 `skills/`）与 `inspectCraft`（自底向上推导 `unstarted` / `unreached`
     / `inheriting` / `stale` / `synced` / `error` 及
     `nextFocusLevelId`，合并项目级 `overrides` 并与 `levels/` 物理隔离）。
3. **宿主 React 依赖注入与 Craft Web
   App（`src/shared/CraftApp.tsx`、`src/server/craft-server.ts`、`src/server/main.ts`、`src/web/main.ts`）**
   - 服务端基于 `@ipab/web-app-sdk` 的 `runWebApp` 提供首屏 SSR 与白名单
     `viewer/<viewerCid>/<entry>`
     ESM 资源分发（`text/javascript; charset=utf-8` + `immutable` 缓存头）。
   - 前端按需通过原生 ESM `import()` 加载各层 `viewer/`，注入
     `{ React, createElement, Fragment }` 并在 `ViewerErrorBoundary` 内嵌渲染
     `content/` 与 `sample/`；未共识层忠实提示沿用下层表达；无隐式 Default
     Viewer。
4. **端到端示范蓝图与多状态造物 CAR（`src/shared/samples.ts`、`scripts/lib/tasks.mjs`）**
   - 通过 `@ipab/bundle-builder` 的 `imports` 硬链构建 `dist/app.car` 与
     `dist/samples/{blueprint,craft-level0,craft-synced,craft-stale}.car`。
   - 全部 package scripts 遵循无冒号命名与 `node scripts/<same-name>.mjs`
     约定，仅消费已发布的 `@ipab/*` npm 包。

## 测试用例变更记录

- 新增：
  - `bundles/craft-app/test/dag.test.ts`（UnixFS DAG-PB / CAR
    v1 读取与错误处理）
  - `bundles/craft-app/test/protocol.test.ts`（覆盖 `TC-001`–`TC-013`）
  - `bundles/craft-app/test/server.test.ts`（覆盖 `TC-014` 及服务端 SSR / RPC）
  - `bundles/craft-app/test/viewer-ui.test.tsx`（覆盖 `TC-015`–`TC-017`
    及浏览器加载器/水合）
  - `bundles/craft-app/test/e2e-build.test.ts`（覆盖
    `TC-018`–`TC-019`，`release-e2e` 标签）
- 修改：无
- 删除：无
- 提交 commit：`72be017`

## 验证记录（验了哪些东西）

针对提交 `72be017` 执行以下本地全量验证并全部通过：

1. **根目录全量门禁 `pnpm check`**：
   - `format-check`（Prettier）：全部文件通过
   - `build`（Turbo 5/5 包，含 `@ipab/craft-app` 构建 `dist/app.car`
     与 4 个示范 CAR）：通过
   - `typecheck`（根 `tsc` + Turbo 5/5 包严格类型检查）：通过
   - `lint`（ESLint type-checked，`--max-warnings=0`）：0 error, 0 warning
   - `test-ci`（Turbo 全工作区 `unit` / `mock` 测试，10/10 任务）：全部通过
2. **包级全量测试与覆盖率 `pnpm --filter @ipab/craft-app test-coverage`**（含
   `release-e2e`）：
   - 5 个测试文件、15 条测试全部通过
   - 覆盖率全部高于 90% 门槛：Statements `97.06%`、Branches `90.96%`、Functions
     `98.87%`、Lines `97.85%`
