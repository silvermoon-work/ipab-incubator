# 调研实证记录：仓库约定与 `@ipab/*` 能力盘点

本文档记录对 `silvermoon-work/ipab-incubator` 仓库与已安装 `@ipab/*`
包的实证检查结果，作为下一阶段 `technical-spec` 的直接依据。

## 1. 已发布 `@ipab/*` 依赖目录（`pnpm-workspace.yaml` catalog）

仓库仅消费 npm 上已发布的 `@ipab/*` 包，不跨仓库引用核心源码：

- `@ipab/bundle`: `0.1.0-rc.11`
- `@ipab/bundle-builder`: `0.1.0-rc.11`
- `@ipab/cli`: `0.1.0-rc.16`
- `@ipab/ipfs-store`: `0.1.0-rc.7`
- `@ipab/open-sdk`: `0.1.0-rc.0`
- `@ipab/web-app-sdk`: `0.1.0-rc.0`
- 配套前端/构建依赖：`react` `19.3.1`、`react-dom` `19.3.1`、`vite`
  `8.3.8`、`esbuild` `0.28.2`、`multiformats` `14.0.5`、`zod`
  `4.6.7`、`react-markdown` `10.1.0`、`remark-gfm` `4.0.1`、`jsdom` `26.1.0`。

## 2. `@ipab/bundle` 对 YAML 与单文件 Bundle Type 的支持（Q1）

检查 `node_modules/@ipab/bundle/dist/parsing.js` 与 `types.d.ts`：

- `dataTypes` 原生包含
  `"application/yaml"`、`"application/json"`、`"application/jsonl"`、`"text/markdown"`。
- 当 `.bundle-type.yaml` 声明 `contentType: application/yaml` 并附带 JSON
  Schema（draft 2020-12）时，`openBundle` / `encodeBundleCar` 会自动以 `yaml`
  解析入口文件并执行 Schema 校验（`validation.status === "validated"`）。
- `.bundle.yaml` 的 `type` 字段指向同目录单文件
  `.bundle-type.yaml`，其规范编码为固定 CID（`schemaCid`），天然满足“样本自带单文件 Bundle
  Type、无需额外独立 Type 文件”的需求。

## 3. `@ipab/bundle-builder` 对 UnixFS DAG 硬链的支持（Q2）

检查 `node_modules/@ipab/bundle-builder/dist/car.d.ts` 与 `car.js`：

- `encodeBundleCar(input, { imports, limits, signal })` 原生接受
  `imports: readonly { path: string; cid: CID; resolveCid(cid, options): Promise<Uint8Array> }[]`。
- 构造 CAR 时，导入的子 DAG 保留其原始 UnixFS CID，并按 `path`
  挂载为对应目录/文件链接（硬链）。
- 同一子 DAG（例如 `levels/<id-0>` 完整层壳）可被同时硬链到：
  - `levels/<id-0>` 本身；
  - `levels/<id-1>/base`（作为上一层依赖的完整下层壳）；
  - 或在未共识时直接硬链为 `levels/<id-1>`（此时
    `CID(levels/<id-1>) === CID(levels/<id-0>)`）。
- 由于 UnixFS 目录节点按子项名称与子项 CID 哈希计算，修改 `craft` 根下的
  `overrides/` 子树仅改变 `overrides/` 与 `craft` 根 CID，**不会改变 `levels/`
  下任何 `<id>` 层壳的 CID**（Q5）。

## 4. `@ipab/cli` 运行时 `AppContext` 能力（Q3）

检查 `node_modules/@ipab/cli/dist/context.d.ts`：

- `ipab.inspectBundle(reference, options)` 返回
  `{ targetCid, cid, title, description, entry, contentType, schemaCid, files, swarm? }`。
- `ipab.readBlock(cid, options)` 返回
  `Promise<Uint8Array>`，允许 App 服务端按 CID 读取任意已授权 DAG 块。
- `ipab.readFile(rootCid, path, options)` 返回
  `Promise<ReadableStream<Uint8Array>>`。
- 结合 `@ipld/dag-pb`（或轻量的 protobuf/UnixFS DAG-PB 链接解析）与
  `multiformats/cid`，服务端可从 `craft`
  根 CID 逐级解析任意子目录/硬链节点的精确 CID（如
  `blueprint`、`levels/<id>`、`levels/<id>/content`、`levels/<id>/base`、`blueprint/levels/<id>/viewer`、`blueprint/levels/<id>/sample`），同时兼容内存块存储（单元测试）与
  `ipab.readBlock`（真实 IPAB 运行时）。

## 5. `@ipab/web-app-sdk` 与内嵌 Viewer 加载模式（Q4）

检查 `bundles/markdown-reader` 与 `@ipab/web-app-sdk/dist/index.d.ts`：

- `runWebApp({ context, frontendRoot, handlers, readResource, renderFrontend })`
  负责在本地回环地址启动 HTTP + WebSocket RPC 服务。
- 关键能力：`readResource(path, { signal })`
  允许服务端向浏览器按路径安全提供动态/内容寻址资源（例如
  `/resources/viewer/<viewerCid>/<file>`，带精确
  `Content-Type: text/javascript; charset=utf-8` 与不可变缓存头）。
- 浏览器端（宿主 Craft App）可通过原生 ESM `import()` 动态加载
  `/resources/viewer/<viewerCid>/<entry>`（或从服务端返回经过校验的模块资源 URL），取得默认导出的 Viewer 工厂函数
  `createViewer(deps)`，向其显式注入宿主 React 依赖（`{ React, jsxRuntime }` 或
  `{ React, createElement, Fragment }`），获得 React
  Component 后直接内嵌渲染到宿主布局中。
- 这样：
  - Viewer Bundle 自身不重复打包 React，避免双 React 实例冲突；
  - 宿主绝不提供隐式 Default Viewer，缺失或无法加载 `viewer/` 时显式报错；
  - 离线环境下所有 Viewer 代码均来自 `blueprint/levels/<id>/viewer/`
    硬链的本地 DAG 块，100% 确定性复现。

## 6. 仓库工程规范与门禁（Q6 / Q7）

- 根目录 `pnpm check`
  依次执行：`format-check`（Prettier）、`build`（Turbo）、`typecheck`（严格 TypeScript：`strict`,
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `verbatimModuleSyntax`）、`lint`（ESLint
  type-checked，`--max-warnings=0`）、`test-ci`（Vitest，过滤
  `(unit or mock) and !release-e2e`）。
- `vitest.config.ts` 要求所有四个覆盖率指标（`branches` / `functions` / `lines`
  / `statements`）均达到 **90%**（`test-coverage`）。
- 按 `AGENTS.md` 与 `bundles/weekly-draft-editor` 示范，新建 `bundles/*` 包的
  `package.json`：
  - `engines.node` 保持 `">=22.20.0"`（与所有现有 `bundles/*` 包一致）；
  - 所有脚本使用无冒号名称，且命令严格为
    `node scripts/<same-name>.mjs`，共享脚本实现放在 `scripts/lib/`；
  - 构建产物 `dist/app.car`（及示例 CAR）由 `scripts/build.mjs` 调用
    `@ipab/cli/devtools` 的 `prepareApp` 与 `@ipab/cli`
    生成，全程离线且无副作用。
