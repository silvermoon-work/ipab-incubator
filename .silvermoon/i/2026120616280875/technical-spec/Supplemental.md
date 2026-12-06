# 补充技术设计：包结构、示例造物与构建验证

本文档回应 `research-scope/Spec.md` 中的补充工程问题（Q6–Q7），明确
`bundles/craft-app` 的代码组织、脚本约定、示例数据与端到端构建流程。

---

## 1. 包定位与目录结构（回应 Q6）

在 `bundles/` 下新增工作区包 `bundles/craft-app`（包名
`@ipab/craft-app`，`private: true`，`engines.node: ">=22.20.0"`），与
`bundles/markdown-reader`、`bundles/weekly-draft-editor` 保持一致的工程形态：

```text
bundles/craft-app/
├── .bundle.yaml                 # App 源码 Bundle 清单
├── .bundle-type.yaml            # App 源码 Bundle Type
├── ipab.yaml                    # entry: app.cjs, resources: [web], supportedSchemas: [schemas/craft.json]
├── index.html                   # Craft 宿主前端入口 HTML
├── package.json                 # 全量无冒号脚本，均为 node scripts/<same-name>.mjs
├── README.md                    # 使用与本地验收说明
├── tsconfig.json                # 继承根 tsconfig，启用 react-jsx 与 DOM
├── tsconfig.server.json         # 服务端类型检查配置
├── tsconfig.web.json            # 前端类型检查配置
├── vite.config.mjs              # Vite 8 构建配置（base: "./", dedupe react）
├── schemas/
│   ├── blueprint.json           # Blueprint Bundle Type JSON Schema
│   └── craft.json               # Craft Bundle Type JSON Schema（供 ipab.yaml supportedSchemas 引用）
├── scripts/
│   ├── build.mjs                # 打包 dist/app.car 与 dist/samples/*.car
│   ├── ipab-prebuild.mjs        # esbuild 打包 app.cjs + Vite 打包 web/
│   ├── typecheck.mjs
│   ├── test.mjs
│   ├── test-ci.mjs
│   ├── test-coverage.mjs
│   └── lib/
│       └── tasks.mjs            # 共享构建与测试脚本实现
├── src/
│   ├── shared/
│   │   ├── dag.ts               # 纯 TS UnixFS DAG-PB 链接与目录解析器
│   │   ├── types.ts             # Blueprint / Craft / DerivedState / Viewer 契约类型
│   │   ├── schemas.ts           # blueprint.yaml 与 craft.yaml Schema 定义与校验
│   │   ├── inspect.ts           # Blueprint 校验、Craft 解析、Overrides 合并与自底向上状态推导
│   │   ├── samples.ts           # 端到端示范 Blueprint 与多状态示范 Craft CAR 构造器
│   │   └── CraftApp.tsx         # Craft 宿主 React UI（楼层导航、状态总览、Viewer 注入与错误边界、指引/Sample 预览）
│   ├── server/
│   │   ├── main.ts              # IPAB App 入口：读取 craft CID、SSR 首屏、启动 runWebApp
│   │   └── craft-server.ts      # 服务端 DAG 适配、白名单 viewer 资源分发与 RPC handler
│   └── web/
│       ├── main.ts              # 浏览器水合、connectWebApp 与原生 ESM Viewer 动态加载器
│       └── style.css            # 宿主样式
└── test/
    ├── dag.test.ts              # DAG-PB 解析与硬链 CID 解析单测
    ├── protocol.test.ts         # Schema、Blueprint/Craft 校验、状态推导、Overrides 隔离与蓝图升级单测
    ├── server.test.ts           # 服务端资源白名单、Viewer 分发与 RPC 测试
    ├── viewer-ui.test.tsx       # React 依赖注入、内嵌渲染、未共识沿用提示、Sample 预览与 ErrorBoundary 测试（jsdom）
    └── e2e-build.test.ts        # 真实 CAR 构建与 @ipab/cli 校验（标记 release-e2e 与单元构建测试）
```

## 2. 端到端示范 Blueprint 与多状态 Craft（回应 Q7）

在 `src/shared/samples.ts`
中提供确定性、纯内存可构造的示范数据工厂（同时供测试与 `scripts/build.mjs`
复用）：

1. **示范 Blueprint（`product-launch-blueprint`）**：
   - `overview.md`：介绍三层渐进具象化工作法；
   - `levels/vision/`（核心定位）：`instructions.md` + Markdown `sample/` + ESM
     React `viewer/` + `skills/positioning-review/`；
   - `levels/structure/`（内容结构）：`instructions.md` + YAML `sample/` + ESM
     React `viewer/`；
   - `levels/page/`（发布页文案）：`instructions.md` + Markdown `sample/` + ESM
     React `viewer/`。
2. **多状态示范 Craft**：
   - `craft-level0.car`：仅完成 `vision`，`structure` 与 `page`
     省略（`inheriting`，优先迭代 `structure`）；
   - `craft-synced.car`：三层全部同步，并带有 `overrides/vision/`（覆盖
     `instructions.md` 并增删 `skills`）；
   - `craft-stale.car`：`vision` 更新为新版内容后，`structure/base` 仍指向旧
     `vision` 层壳（`structure` 为 `stale`，优先迭代 `structure`）。

## 3. 离线构建与门禁对齐

- `scripts/build.mjs`：
  1. 调用 `@ipab/cli/devtools` 的 `prepareApp` 生成 `dist/prepared-app/`；
  2. 调用 `@ipab/cli`（`--no-import --replace`）打包 `dist/app.car`；
  3. 调用 `buildSampleCars()` 将上述 4 个示范 CAR 写入 `dist/samples/`。
- 所有 `src/**/*.{ts,tsx}` 均纳入根 `eslint.config.js` 严格类型检查与
  `vitest.config.ts` 90% 覆盖率门禁（`branches` / `functions` / `lines` /
  `statements` ≥ 90%）。
- 根目录 `README.md` 补充 `Craft App (@ipab/craft-app)` 链接。
