# 核心技术设计：Craft & Blueprint 协议与宿主 Web App

本文档回应 `research-scope/Spec.md` 中标记为「用户关注」的问题（Q1–Q5），定义
`blueprint` 与 `craft` 的精确 Schema、UnixFS DAG
硬链结构、自底向上状态推导算法、项目级覆盖隔离规则，以及宿主 React
依赖注入的 Viewer 加载契约。工程包结构与构建验证见
[Supplemental.md](./Supplemental.md)。

---

## 1. Bundle Type 与 YAML Schema 规范（回应 Q1）

所有 `blueprint` 与 `craft` Bundle 均采用
`contentType: application/yaml`，通过同目录单文件 `.bundle-type.yaml`（JSON
Schema draft 2020-12）绑定规范 `schemaCid`。

**全局约束**：

- **无 `version` 字段**：Bundle 的 CID 即不可变版本，Schema 通过
  `additionalProperties: false` 显式禁止 `version`、`layout`、`emptyHint`
  等字段。
- **无目录数字前缀**：楼层目录名直接使用稳定 `id`（正则
  `^[a-z][a-z0-9-]{0,63}$`），顺序唯一由 `blueprint.yaml` 的 `levels` 数组决定。

### 1.1 `blueprint.yaml` Schema

```yaml
title: 产品发布方案蓝图
summary: 从核心定位到内容结构再到发布页文案的三层渐进造物方案
levels:
  - id: vision
    title: 核心定位
    goal: 明确目标受众、核心痛点与价值主张
  - id: structure
    title: 内容结构
    goal: 基于核心定位规划章节编排与信息层级
  - id: page
    title: 发布页文案
    goal: 基于内容结构产出可直接发布的完整文案
```

对应 `.bundle-type.yaml`（核心约束）：

- `contentType: application/yaml`
- `type: object`，`additionalProperties: false`，`required: [title, summary, levels]`
- `title`: `string`，`minLength: 1`
- `summary`: `string`
- `levels`: `array`，`minItems: 1`，元素为
  `{ id, title, goal }`（均为非空字符串，`id` 满足
  `^[a-z][a-z0-9-]{0,63}$`，`additionalProperties: false`）；语义校验层额外强制
  `id` 在 `levels` 内全局唯一。

### 1.2 `craft.yaml` Schema

```yaml
title: IPAB Craft 示例项目
summary: 演示多层渐进具象化与下层变更向上传导
overrides:
  vision:
    instructions: true
    skills:
      add:
        - custom-review
      remove:
        - positioning-review
```

对应 `.bundle-type.yaml`（核心约束）：

- `contentType: application/yaml`
- `type: object`，`additionalProperties: false`，`required: [title, summary]`
- `title`: `string`，`minLength: 1`
- `summary`: `string`
- `overrides`: 可选 `object`，键名须满足 `^[a-z][a-z0-9-]{0,63}$`，值仅允许：
  - `instructions`: `boolean`（可选；为 `true` 时读取
    `overrides/<id>/instructions.md` 覆盖蓝图指令）
  - `skills`: 可选 `object`（`additionalProperties: false`），仅允许
    `add: string[]`、`remove: string[]`
- **严格覆盖边界**：Schema 与语义校验禁止在 `craft.yaml` 或 `overrides/`
  中声明/修改 `levels` 顺序、`sample` 或 `viewer`；若 `overrides` 引用了
  `blueprint.yaml` 中不存在的 `level id`，判定为显式结构错误。

---

## 2. 目录布局与 UnixFS DAG 硬链结构（回应 Q2、Q5）

### 2.1 `blueprint` 目录与硬链

```text
<blueprint>/
├── .bundle.yaml                 # entry: blueprint.yaml, type: .bundle-type.yaml
├── .bundle-type.yaml
├── blueprint.yaml
├── overview.md                  # 可选：整体方法论说明
└── levels/
    └── <id>/
        ├── instructions.md      # 必填：本层讨论指引、共识标准与 Agent 指令
        ├── sample/              # 必填：DAG 硬链 → 合法、自包含的示范 Content Bundle
        ├── viewer/              # 必填：DAG 硬链 → 合法的 Viewer Content Bundle
        └── skills/              # 可选：目录，子项 <skill-name>/ 为 Skill Bundle DAG 硬链
```

- `sample/` 与 `viewer/` 必须是可被 `@ipab/bundle` `openBundle`
  成功打开的独立有效 Bundle（各自包含 `.bundle.yaml` 与单文件
  `.bundle-type.yaml`）。
- 缺失 `instructions.md`、`sample/` 或
  `viewer/`，或其指向的子 DAG 无法解析为有效 Bundle 时，蓝图校验显式失败。

### 2.2 `craft` 目录与硬链

```text
<craft>/
├── .bundle.yaml                 # entry: craft.yaml, type: .bundle-type.yaml
├── .bundle-type.yaml
├── craft.yaml
├── blueprint/                   # 必填：DAG 硬链 → Blueprint Bundle
├── overrides/                   # 可选：项目级覆盖，与 levels/ 物理隔离
│   └── <id>/
│       ├── instructions.md      # 可选：项目级指令覆盖
│       └── skills/              # 可选：<skill-name>/ DAG 硬链
└── levels/                      # 可选：缺省表示从 Level 0 尚未开始
    ├── <id-0>/
    │   └── content/             # 必填：DAG 硬链 → Level 0 产物 Bundle
    ├── <id-1>/                  # 省略，或直接硬链至 levels/<id-0> 整壳，或为独立层壳：
    │   ├── content/             # 必填：DAG 硬链 → Level 1 产物 Bundle
    │   └── base/                # 必填：DAG 硬链 → levels/<id-0> 完整层壳
    └── ...
```

### 2.3 `overrides/` 隔离不变量（回应 Q5）

构造 `craft` 时，使用 `@ipab/bundle-builder` 的
`encodeBundleCar(tree, { imports })`
将每个已落定层壳作为独立 UnixFS 子 DAG 挂载至 `levels/<id>`，并将上一层的
`levels/<id-i>/base` 直接硬链到 `CID(levels/<id-(i-1)>)`。

由于 UnixFS DAG-PB 目录节点的 CID 仅由该目录自身的子项名称与子项 CID 决定，修改
`craft.yaml` 或 `overrides/<id>/` 仅改变 `overrides/` 与 `craft`
根节点的 CID，**任意 `levels/<id>` 层壳的 CID 保持逐字节恒等不变**。

---

## 3. DAG 读取与自底向上状态推导算法（回应 Q3）

### 3.1 基于 `readBlock` 的精确子路径 CID 解析

服务端封装 `DagReader` 接口：

```ts
export interface DagReader {
  readBlock(
    cid: string,
    options?: { signal?: AbortSignal },
  ): Promise<Uint8Array>;
}
```

- 生产运行时直接适配 `ipab.readBlock`；单元测试直接适配内存块存储或 CAR 块映射。
- 内置纯 TypeScript 的 DAG-PB（codec
  `0x70`）与 UnixFS 目录链接解析器：从任意根 CID 沿路径段逐级读取
  `PBLink { Hash, Name, Tsize }`，返回精确的规范 CIDv1 字符串，并支持枚举目录直接子项（名称 + 子 CID）。
- 对于需要校验内部完整性的子 Bundle（`blueprint/`、`sample/`、`viewer/`、`levels/<id>/content`、`skills/<name>`），直接调用
  `@ipab/bundle` 的 `openBundle(CID.parse(subCid), { resolveCid })`。

### 3.2 自底向上状态推导规则

设 `blueprint.levels = [L_0, L_1, ..., L_{n-1}]`，逐层推导状态对象
`DerivedLevelState`：

| 楼层               | 条件                                                                                                     | 推导状态                                                              | 说明                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `L_0`              | `levels/<L_0.id>` 不存在                                                                                 | `unstarted`                                                           | 尚未落定第 0 层；`shellCid = null`                                                                           |
| `L_0`              | `levels/<L_0.id>` 存在，但缺 `content/` 或 `content/` 非有效可读 Bundle                                  | `error`                                                               | 显式结构错误                                                                                                 |
| `L_0`              | `levels/<L_0.id>/content` 为有效可读 Bundle                                                              | `synced`                                                              | 已落定；`effectiveLevelId = L_0.id`                                                                          |
| `L_i`（$i \ge 1$） | `levels/<L_i.id>` 不存在，或 `prev.shellCid != null && CID(levels/<L_i.id>) === prev.shellCid`           | `inheriting`（若下层存在有效表达）或 `unreached`（若下层未落定/出错） | 未形成本层共识；`inheriting` 时记录 `inheritedFromLevelId = prev.effectiveLevelId` 与 `inheritedViaHardlink` |
| `L_i`（$i \ge 1$） | `levels/<L_i.id>` 存在且不等于下层壳，但缺 `content/` 或 `content/` 无效，或缺 `base/` 或 `base/` 不可读 | `error`                                                               | 显式结构错误（绝不静默匹配）                                                                                 |
| `L_i`（$i \ge 1$） | `prev.shellCid === null \|\| CID(levels/<L_i.id>/base) !== prev.shellCid`                                | `stale`                                                               | 下层已变更（或蓝图增删/重排楼层导致基座失配），需复核翻修                                                    |
| `L_i`（$i \ge 1$） | `CID(levels/<L_i.id>/base) === prev.shellCid`                                                            | `synced`                                                              | 本层与直接下层壳精确同步                                                                                     |

**优先迭代位置（`nextFocusLevelId`）**：

- 按 `0 .. n-1` 顺序取第一个 `status !== "synced"` 的楼层作为
  `nextFocusLevelId`；
- 若全部为 `synced`，则 `nextFocusLevelId = null`，整体状态
  `overallStatus = "all-synced"`；
- 若任意层为 `error`，整体状态 `overallStatus = "error"`；否则为
  `"in-progress"`。

**Overrides 合并规则**：

- 若 `overrides.<id>.instructions === true`，必须存在可读的
  `overrides/<id>/instructions.md`，合并后替换蓝图原指令并标记
  `instructionsOverridden: true`；若声明为 `true` 但文件缺失则显式报错。
- `skills` 合并：先取蓝图 `levels/<id>/skills/` 的全部 Skill，移除
  `overrides.<id>.skills.remove` 中指定的名称，再追加
  `overrides.<id>.skills.add` 中对应 `overrides/<id>/skills/<name>/`
  的有效 Skill Bundle（缺失或重名冲突时显式报错）。

---

## 4. Viewer 模块契约与宿主 React 依赖注入（回应 Q4）

### 4.1 Viewer Bundle 契约

每个 `blueprint/levels/<id>/viewer/` 均为独立 IPAB Content Bundle：

- `.bundle.yaml`：`entry: viewer.mjs`，`type: .bundle-type.yaml`
- `.bundle-type.yaml`：`contentType: text/javascript`
- `viewer.mjs`：标准浏览器 ESM 模块，默认导出工厂函数 `createViewer(deps)`（支持
  `export default function createViewer(deps)`）：

```ts
export interface ViewerHostDeps {
  readonly React: typeof import("react");
  readonly createElement: typeof import("react").createElement;
  readonly Fragment: typeof import("react").Fragment;
}

export interface CraftViewerBundleView {
  readonly cid: string;
  readonly title: string;
  readonly description: string;
  readonly entry: string;
  readonly contentType: string;
  readonly files: readonly string[];
}

export interface CraftViewerProps {
  readonly bundle: CraftViewerBundleView;
  readonly entryText: string;
  readonly filesText: Readonly<Record<string, string>>;
  readonly mode: "content" | "sample";
  readonly level: {
    readonly id: string;
    readonly title: string;
    readonly goal: string;
  };
}

export type CraftViewerFactory = (
  deps: ViewerHostDeps,
) => import("react").ComponentType<CraftViewerProps>;
```

### 4.2 宿主安全加载与内嵌渲染机制

1. **无隐式 Default Viewer**：宿主绝不内置默认回退渲染器。若蓝图缺失
   `viewer/`、模块加载失败、或未导出函数，宿主在渲染区显示明确错误状态。
2. **内容寻址资源分发**：服务端在 `runWebApp({ readResource })`
   中仅开放经当前已加载 `craft` 白名单登记的 `viewerCid`（路径形如
   `viewer/<viewerCid>/<entryPath>`），以
   `Content-Type: text/javascript; charset=utf-8` 与
   `Cache-Control: public, max-age=31536000, immutable`
   返回对应字节流，防止任意 CID 越权读取。
3. **浏览器动态加载与隔离**：
   - 前端按 `viewerCid` 缓存已加载的 Component；
   - 通过原生 `import(/* @vite-ignore */ resourceUrl)` 加载 ESM 模块，校验
     `default`（或具名 `createViewer`）为函数，调用
     `factory({ React, createElement, Fragment })` 获取 React Component；
   - 在宿主 React `ErrorBoundary`
     内渲染该 Component，运行时异常仅影响当前预览区，不崩溃宿主导航与状态面板。
4. **未共识层展示**：
   - 当用户选中状态为 `inheriting`
     的楼层时，顶部横幅忠实提示“本层尚未形成共识，当前沿用下层「\<下层标题\>」表达”，主内容区加载**被沿用层**的
     `viewer/` 渲染被沿用层的 `content/`；
   - 同时提供切换标签，允许随时查看本层 `goal`、合并后的 `instructions.md`、关联
     `skills`，以及使用**本层** `viewer/` 渲染本层 `sample/` 的示范预览。
