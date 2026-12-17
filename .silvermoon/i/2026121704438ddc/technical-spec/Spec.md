# 核心技术设计：Tower Workbench 悬浮极简重构与 Blueprint 独立 Bundle / Editor 化

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）
>
> 本文档对应 `research-scope/Spec.md` 中 4 项 `[x]`
> 用户关注的核心架构问题，与同目录的 [Supplemental.md](./Supplemental.md)
> 配套，直接指导 Stage 4（测试规格）与 Stage 5（代码实现）。

---

## 问题 1：独立 Blueprint Content Bundle 的 Schema 设计与 `@ipab/blueprint-editor` 双用协议契约

### 1.1 设计目标与架构原则

1. **控制面与内容面同构**：Blueprint 不再是附着于 `tower-app`
   内部硬编码表单的私有结构，而是一等 IPAB Content
   Bundle（全 YAML），拥有独立的精确 Schema CID、Card Preview 与版本历史。
2. **Blueprint Bundle 轻量纯粹**：Blueprint Content
   Bundle 仅包含结构规则 YAML 与
   `.bundle-preview.yaml`，**绝不夹带任何 App 二进制**，确保体积极小（通常 < 10
   KiB），易于通过 CID / Swarm 跨项目分享、版本化与复用。
3. **独立 / 内嵌双用**：新建
   `@ipab/blueprint-editor`（`bundles/blueprint-editor/`）作为标准 Open
   App（基于 `@ipab/open-sdk/editor` + React 19 + Vite 8 +
   `@ipab/mcp-apps-sdk`），既可由 `ipab open <blueprintCid>` 独立启动，也可由
   `@ipab/tower-app` 通过 `ipab.embed/v1` 全屏内嵌渲染。

### 1.2 独立 Blueprint Content Bundle 物理结构与 Type Schema

#### Bundle 目录布局

```text
<blueprint-content-bundle-root>/
├── .bundle.yaml          # title, description, entry: "blueprint.yaml", type: ".bundle-type.yaml", preview: ".bundle-preview.yaml"
├── .bundle-type.yaml     # bundles/blueprint-editor/schemas/blueprint.json 的精确副本
├── blueprint.yaml        # 入口文档：kind: "tower-blueprint", version: 1
└── .bundle-preview.yaml  # Card Preview（save 时由 createCardPreviewPatch 自动维护）
```

#### Type Schema：`bundles/blueprint-editor/schemas/blueprint.json`

`contentType` 为 `"application/yaml"`，通过 `@ipab/bundle/data` 的
`encodeSchema()` 生成唯一精确 Schema CID：

```json
{
  "contentType": "application/yaml",
  "schema": {
    "type": "object",
    "additionalProperties": false,
    "required": ["kind", "version", "title", "layers"],
    "properties": {
      "kind": { "const": "tower-blueprint" },
      "version": { "const": 1 },
      "title": { "type": "string", "minLength": 1, "maxLength": 200 },
      "description": { "type": "string", "maxLength": 2000 },
      "layers": {
        "type": "array",
        "minItems": 1,
        "maxItems": 20,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "id",
            "name",
            "expectedSchemaCid",
            "typeLabel",
            "prompt",
            "consensusLevel"
          ],
          "properties": {
            "id": {
              "type": "string",
              "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
            },
            "name": { "type": "string", "minLength": 1, "maxLength": 120 },
            "expectedSchemaCid": {
              "type": ["string", "null"],
              "minLength": 1
            },
            "typeLabel": { "type": "string", "minLength": 1, "maxLength": 120 },
            "prompt": { "type": "string", "minLength": 1, "maxLength": 12000 },
            "consensusLevel": {
              "enum": ["supervisor", "director", "stakeholder"]
            },
            "embed": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "appCid": { "type": "string", "minLength": 1 },
                "viewUri": { "type": "string", "minLength": 1 },
                "defaultReadOnly": { "type": "boolean" }
              }
            }
          }
        }
      }
    }
  }
}
```

#### 运行时 Zod 模型与哈希契约

```ts
export const consensusLevelSchema = z.enum([
  "supervisor",
  "director",
  "stakeholder",
]);

export const layerIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    "Layer id must use lowercase letters, digits, hyphens, or underscores.",
  );

export const layerEmbedHintsSchema = z
  .object({
    appCid: z.string().min(1).optional(),
    viewUri: z.string().min(1).optional(),
    defaultReadOnly: z.boolean().optional(),
  })
  .strict();

export const blueprintLayerSchema = z
  .object({
    id: layerIdSchema,
    name: z.string().min(1).max(120),
    expectedSchemaCid: z.string().min(1).nullable(),
    typeLabel: z.string().min(1).max(120),
    prompt: z.string().min(1).max(12000),
    consensusLevel: consensusLevelSchema,
    embed: layerEmbedHintsSchema.optional(),
  })
  .strict();

export const towerBlueprintSchema = z
  .object({
    kind: z.literal("tower-blueprint"),
    version: z.literal(1),
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    layers: z
      .array(blueprintLayerSchema)
      .min(1)
      .max(20)
      .refine(
        (layers) => new Set(layers.map((l) => l.id)).size === layers.length,
        "Blueprint layer ids must be unique.",
      ),
  })
  .strict();
```

- **确定性模型哈希**：`hashBlueprintModel(blueprint)` 使用规范化键序 JSON +
  SHA-256（`sha256:<hex>`），用于 `update_blueprint` 的乐观并发控制（CAS）。
- **YAML 编解码**：采用与 `tower-app` 同源的确定性 YAML 序列化器（`encodeYaml` /
  `parseYaml`，底层解析通过 `@ipab/bundle/data` 的
  `parseData(bytes, "application/yaml")`），多行 `prompt`
  自动输出 YAML 块字面量（`|` / `|-`），单文件大小上限 2 MiB。

#### `.bundle-preview.yaml` Card Preview 生成规则

`createBlueprintCodec().save()` 在每次保存时通过 `@ipab/open-sdk/editor` 的
`createCardPreviewPatch()` 自动维护 `.bundle-preview.yaml`：

- `title`：`blueprint.title`
- `layout`：`"compact"`
- `description`：由以下三部分拼接，超出 1000 字符时截断为 `...`：
  1. 层数与各层水位概览：`共 <N> 层 · L1 <name>(<Sup|Dir|Stk>) → L2 <name>(<Sup|Dir|Stk>) → ...`
  2. 若 `blueprint.description` 非空，在其后以
     `｜<blueprint.description.trim()>` 附带蓝图说明。
- 首次为未带 `manifest.preview` 的 Bundle 写入预览时，在 `OpenSavePatch`
  中同时返回 `previewPath: ".bundle-preview.yaml"`；若已有
  `manifest.preview`，则沿用 `bundle.manifest.preview`。
- 仅在 `blueprint.yaml` 字节有变化或 `.bundle-preview.yaml`
  字节有变化时才将其写入 `files` 补丁，保证无意义保存不制造冗余块变更。

### 1.3 `@ipab/blueprint-editor` Open App 与 MCP 工具契约

`bundles/blueprint-editor/src/server/app.ts` 通过 `defineEditor` 声明：

- **App 身份**：`name: "ipab-blueprint-editor"`, `version: "1.0.0"`
- **View 声明**：`resourceUri: "ui://ipab-blueprint-editor/editor"`,
  `name: "editor"`, `entry: "resources/mcp/index.html"`
- **无需 `session.embed` 权限**：作为叶子编辑 App，`ipab.yaml` 仅声明
  `resources: [mcp]` 与 `supportedSchemas: [schemas/blueprint.json]`。

#### MCP 工具集

| 工具名             | 类别                    | 输入 Schema（strict）                                                                           | 行为与返回 `structuredContent`                                                                                                                     |
| ------------------ | ----------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_blueprint`   | Query（绑定 `viewUri`） | `{}`                                                                                            | 返回 `{ hash, blueprint }`                                                                                                                         |
| `update_blueprint` | Operator（可写会话）    | `{ expectedModelHash: string, title?: string, description?: string, layers: BlueprintLayer[] }` | 校验 `hashBlueprintModel(prev) === expectedModelHash`（不等则抛冲突错误）；校验 `layers` 1..20 且 `id` 唯一；返回 `{ hash, blueprint }`            |
| `save`             | 内置确认保存            | `@ipab/open-sdk/editor` 内置                                                                    | 调用 `codec.save()` 写入 `blueprint.yaml` 与 `.bundle-preview.yaml`，返回 `OpenSaveResult`（含 `status: "saved"`, `bundleCid`, `revision`, `uri`） |

### 1.4 双用协议契约（独立打开 & `ipab.embed/v1` 内嵌）

#### 1. `readOnly` 双通道协同

`@ipab/blueprint-editor` 前端（`bootEditorView`）同时监听两个来源的只读标志：

1. **会话级只读**：`runtime.current.meta.readOnly` 与
   `runtime.current.meta.status !== "open"`（来自独立只读打开或父应用
   `embed_open({ readOnly: true })`）。
2. **宿主控制参数只读**：通过 `runtime.hostContext` 及
   `runtime.subscribeHostContext(ctx => ...)` 读取嵌入式宿主经
   `updateControlParams({ readOnly })` 推送的只读状态（兼容热切换）。

有效只读态计算：

```ts
const effectiveReadOnly =
  sessionState.meta.readOnly ||
  sessionState.meta.status !== "open" ||
  Boolean(hostReadOnly);
```

当 `effectiveReadOnly === true`
时：所有输入控件、增删层/调序按钮与「保存」按钮一律禁用（`disabled`），顶栏显示柔和「只读」标签，不触发任何写 Operator。

#### 2. `save()` 回流父应用契约

用户点击顶栏「保存」按钮时，前端执行两步原子提交：

1. 若本地表单草稿与当前会话模型有差异，先调用
   `runtime.apply("update_blueprint", { expectedModelHash, title, description, layers })`；
2. 立即调用 `runtime.save()`，生成全新不可变 Blueprint Content Bundle CID。

当作为子应用运行于 `tower-app` 的 `ipab.embed/v1` 中时，父应用的
`EmbeddedSessionHostBridge` 通过**双路径**捕获新 CID 并去重：

- **主路径（即时）**：拦截子 App
  `tools/call`（`name === "save" || name === "open_save"`）的 RPC 返回，解析
  `result.structuredContent` 中 `status === "saved"` 时的 `bundleCid`；
- **兜底路径（异步）**：监听 `onStatusChanged(snapshot)`，在 `!snapshot.dirty`
  时读取 `snapshot.retainedBundleCid ?? snapshot.confirmedCid`。

父应用收到新 Blueprint Bundle CID 后，立即送入串行自动保存队列执行
`put_blueprint` → `save()`（详见问题 3）。

#### 3. 全屏现代编辑 UI 规格（中文短文案）

布局占满
`100vw × 100vh`，采用柔和浅色中性背景与干净留白，与父应用悬浮胶囊形成清晰的视觉分工：

- **极简顶栏（高度 48px）**：
  - 左：蓝图标题内联输入框（`placeholder="蓝图标题"`）+ 层数徽标（如
    `3 层`）+ 只读徽标（仅只读时显示）；
  - 右：蓝图说明折叠切换按钮（「说明」）、以及**仅在 `isDirty` 时以主色（靛紫
    `#6366F1`）突出显示的「保存」按钮**（无修改时弱化并禁用；保存中显示「保存中…」）。独立模式（非嵌入）下提供次要「关闭」按钮。
- **左栏：线性层序列表（宽 260–280px，可独立滚动）**：
  - 顶部：「层序」标题 +「+ 新增层」按钮（`layers.length >= 20` 或只读时禁用）；
  - 列表项按 `L1..Ln` 严格线性排列，每项展示：序号徽标
    `L<n>`、层名称、`typeLabel` 小标签、共识水位短标（`Sup` / `Dir` / `Stk`）；
  - 右侧紧凑操作：上移 `↑`（首层禁用）、下移 `↓`（末层禁用）、删除
    `×`（`layers.length <= 1` 时禁用）；
  - 新增层默认自动生成唯一 slug ID（如
    `layer-4`，若名称含 ASCII 则 slugify，冲突自动追加序号），默认
    `expectedSchemaCid: null`、`typeLabel: "Open Bundle"`、`consensusLevel: "director"`，并自动选中新层聚焦名称输入框。
- **右栏：当前层规则编辑区（`flex: 1`，可独立滚动）**：
  - 字段矩阵（双列紧凑网格 + 全宽多行 Prompt）：
    1. **层名称**（必填，1..120 字符）
    2. **层 ID**（已有层只读展示以保护 `deliverables/<layerId>/`
       档案血缘；新建未保存层可自定义修改并实时校验 `^[a-z0-9][a-z0-9_-]{0,63}$`
       与唯一性）
    3. **类型标签**（`typeLabel`，必填，仅作展示，修改不破坏既有共识）
    4. **共识水位**（三档下拉：`Supervisor` / `Director` /
       `Stakeholder`，附简短说明「向下闭合」）
    5. **期望 Schema CID**（选填；留空自动规范化为
       `null`，输入框右侧显示「开放层」/「精确匹配」状态提示；修改将触发该层重估）
    6. **嵌入配置**（可折叠或紧凑分组：`appCid` 外部 App CID 覆盖、`viewUri`
       默认子视图 URI、`defaultReadOnly` 默认只读复选框）
    7. **层 Prompt**（多行等宽/易读文本域，1..12000 字符，提示「修改 Prompt 或期望 Schema 将触发本层共识重估」）
- **即时校验反馈**：若存在必填项为空、ID 重复或超长，表单就地显示珊瑚红短提示并禁用「保存」，不产生非法 YAML。
- **模型上下文上报**：通过 `runtime.scheduleModelContext()`
  向宿主同步当前蓝图标题、选中层 `layerId`、`layerCount` 与 `dirty` 状态。

---

## 问题 2：`tower-project` v3 对称槽位结构与内联 App 归属

### 2.1 彻底去包袱：`tower-project` v3 干净 DAG 目录结构

未发布的 v2 格式直接废弃，**不保留任何 v2 迁移或双格式兼容代码**。v3 将 Blueprint 与各层 Deliverable 抽象为完全对称的 CAS 内联内容槽位，并将所有内联 App 统一归位于顶层
`apps/` 目录：

```text
<tower-project-v3-bundle-root>/
├── .bundle.yaml                              # entry: "tower.yaml", type: ".bundle-type.yaml", preview: ".bundle-preview.yaml"
├── .bundle-type.yaml                         # bundles/tower-app/schemas/tower-project.json (version: 3)
├── .bundle-preview.yaml                      # Card Preview（compact，摘要共识进度与下一步）
├── tower.yaml                                # kind: "tower-project", version: 3（不含 ephemeral focus）
├── blueprint/
│   ├── meta.yaml                             # kind: "tower-blueprint-meta", version: 3
│   └── bundles/
│       ├── v0001-20261215-060000z/           # 独立 Blueprint Content Bundle（完整 DAG）
│       └── v0002-20261215-063000z/           # 历史版本槽位（只追加，永不覆盖）
├── deliverables/
│   └── <layerId>/
│       ├── meta.yaml                         # kind: "tower-layer-meta", version: 3
│       └── bundles/
│           ├── v0001-20261215-060000z/       # 独立交付物 Content Bundle（完整 DAG）
│           └── v0002-20261215-063000z/
└── apps/
    ├── blueprint/                            # 内联 @ipab/blueprint-editor App Bundle DAG
    └── layers/
        └── <layerId>/                        # 内联该层默认领域 App Bundle DAG（如 open-note / uml-editor / weekly-draft-editor）
```

### 2.2 v3 核心文件 Schema 精确定义

#### 1. `tower.yaml`（`bundles/tower-app/schemas/tower-project.json`）

```json
{
  "contentType": "application/yaml",
  "schema": {
    "type": "object",
    "additionalProperties": false,
    "required": ["kind", "version", "title"],
    "properties": {
      "kind": { "const": "tower-project" },
      "version": { "const": 3 },
      "title": { "type": "string", "minLength": 1, "maxLength": 200 },
      "description": { "type": "string", "maxLength": 2000 },
      "lastBlueprintChange": {
        "type": "object",
        "additionalProperties": false,
        "required": ["actor", "summary", "at"],
        "properties": {
          "actor": {
            "enum": ["director", "supervisor_authorized", "embedded_app"]
          },
          "summary": { "type": "string", "minLength": 1, "maxLength": 1000 },
          "at": { "type": "string", "minLength": 1 }
        }
      }
    }
  }
}
```

- **移除 `blueprintPath`**：固定约定为 `blueprint/meta.yaml` +
  `blueprint/bundles/<slot>`，消除冗余路径配置。
- **移除
  `focus`**：工作台当前所看层/菜单状态属于会话内易失态（ephemeral），仅保存在服务端内存
  `sessionFocus` 中（由 `get_focus_context` / `set_focus` 读写），绝不写入
  `tower.yaml`，避免切换视图弄脏文档。

#### 2. `blueprint/meta.yaml`（`blueprintSlotMetaSchema`）

与 `deliverables/<layerId>/meta.yaml` 保持完全对称的槽位元数据字段：

```ts
export const blueprintSlotMetaSchema = z
  .object({
    kind: z.literal("tower-blueprint-meta"),
    version: z.literal(3),
    activeBundlePath: z.string().min(1).optional(), // 例："blueprint/bundles/v0001-20261215-060000z"
    bundleCid: z.string().min(1), // 当前生效独立 Blueprint Bundle CID
    inlined: z.boolean(),
    editorAppCid: z.string().min(1).optional(), // 未内联 apps/blueprint/ 时的外部 Blueprint Editor App CID 覆写
    targetUri: z.string().min(1).optional(),
    swarm: z.string().min(1).optional(),
    updatedAt: z.string().min(1).optional(),
    updatedBy: z.enum(["director", "supervisor", "embedded_app"]).optional(),
  })
  .strict();
export type BlueprintSlotMeta = z.infer<typeof blueprintSlotMetaSchema>;
```

#### 3. `deliverables/<layerId>/meta.yaml`（`layerDeliverableMetaSchema`）

`version` 升级为 `3`，保留全部正交档案字段：

```ts
export const layerDeliverableMetaSchema = z
  .object({
    kind: z.literal("tower-layer-meta"),
    version: z.literal(3),
    layerId: layerIdSchema,
    activeBundlePath: z.string().min(1).optional(), // 例："deliverables/l1-brief/bundles/v0001-20261215-060000z"
    bundleCid: z.string().min(1).optional(),
    inlined: z.boolean(),
    targetUri: z.string().min(1).optional(),
    swarm: z.string().min(1).optional(),
    title: z.string().min(1).max(200).optional(),
    baseRefs: z.record(z.string(), z.string()),
    updatedAt: z.string().min(1).optional(),
    updatedBy: z
      .enum(["director", "supervisor", "worker", "embedded_app"])
      .optional(),
    consensusEvents: z.array(consensusEventSchema),
    feedback: z.array(layerFeedbackItemSchema),
    evaluation: layerEvaluationRecordSchema.optional(),
  })
  .strict();
```

#### 4. 内存主模型 `TowerModel`

```ts
export const towerModelSchema = z
  .object({
    project: towerProjectEntrySchema,
    blueprintMeta: blueprintSlotMetaSchema,
    blueprint: towerBlueprintSchema, // 独立 Blueprint Bundle 的 version: 1 内容
    deliverables: z.record(z.string(), layerDeliverableMetaSchema),
  })
  .strict();
export type TowerModel = z.infer<typeof towerModelSchema>;
```

### 2.3 对称版本槽位命名、CAS 内联与 Blueprint 物化机制

1. **对称槽位命名**：`blueprint/bundles/` 与 `deliverables/<layerId>/bundles/`
   共用 `nextVersionSlot(existingSlots, now)`，严格生成
   `v<NNNN>-<YYYYMMDD>-<HHMMSS>z`（4 位单调递增序号 +
   UTC 时间戳）。历史版本目录永不删除，依赖 IPFS DAG
   CAS 块去重，实现零额外存储成本的完整历史溯源。
2. **两条 Blueprint 写入路径均保持槽位一致**：
   - **路径 A（嵌入式 Blueprint Editor 保存回流 / 外部绑定新 CID →
     `put_blueprint`）**：
     1. 通过 `BundleInspector` 读取并校验目标 `bundleCid` 下的
        `blueprint.yaml`（必须符合 `towerBlueprintSchema`
        v1；若不可达或格式非法则拒绝变更并报错）；
     2. 调用 `inspector.collectBundleFilesForInlining(bundleCid)`（默认配额
        `2048` 文件 / `64 MiB`）；
     3. 成功收集则分配新槽位 `blueprint/bundles/<slot>`，将文件暂存至
        `stagedInlineFiles`，设置
        `activeBundlePath = "blueprint/bundles/<slot>"`,
        `inlined: true`；超配额或无 VFS 时退化为外部引用（清除
        `activeBundlePath`, `inlined: false`）；
     4. 同步更新 `model.blueprintMeta` 与 `model.blueprint`，触发全塔即时 State
        Reducing。
   - **路径 B（塔内直接修改蓝图：授权 `update_blueprint`
     或孤儿产物「挂回」`reattachOrphan`）**：
     1. 修改 `nextBlueprint` 并经 `towerBlueprintSchema` 校验；
     2. 通过共享纯函数
        `materializeBlueprintBundle(nextBlueprint, blueprintTypeDef)`
        在内存中组装完整的独立 Blueprint Content
        Bundle（`.bundle.yaml`、`.bundle-type.yaml`、`blueprint.yaml`、`.bundle-preview.yaml`），并调用
        `@ipab/bundle-builder` 的 `encodeBundleCar(memoryTree(...))`
        计算出**与真实 IPFS DAG 字节级一致的精确根 CID**；
     3. 分配新槽位 `blueprint/bundles/<slot>`，将上述 4 个文件写入
        `stagedInlineFiles`，同步设置
        `blueprintMeta.bundleCid = materialized.cid`、`activeBundlePath = "blueprint/bundles/<slot>"`、`inlined = true`；
     4. 在 `towerCodec.save()`
        落盘后，`resolveDirEntryCid(towerCid, blueprintMeta.activeBundlePath)`
        解析出的目录 CID 与 `blueprintMeta.bundleCid` 100% 一致，做到无缝闭环。
3. **离线自闭环加载（`towerCodec.load`）**：
   - 读取 `tower.yaml` 与 `blueprint/meta.yaml`；
   - 优先从父包内联目录 `${blueprintMeta.activeBundlePath}/blueprint.yaml`
     直接读取（完全离线可用，不依赖外部网络/VFS）；仅当 `inlined === false` 且
     `inspector.hasSource` 时才按 `blueprintMeta.bundleCid` 从 VFS 回源读取；
   - 扫描 `deliverables/<layerId>/meta.yaml` 构建 `deliverables` 映射，返回
     `TowerModel`。

### 2.4 内联 App 物理归属与三级解析优先级

| 维度                   | Tower 内联路径           | 解析优先级 1（最高）                                       | 解析优先级 2                                                  | 解析优先级 3（兜底）                                                                      |
| ---------------------- | ------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Blueprint 编辑器**   | `apps/blueprint/`        | `apps/blueprint/` 目录 CID（`appSource: "inline"`）        | `blueprintMeta.editorAppCid`（`appSource: "blueprint_meta"`） | Swarm 中 `blueprint.json` Schema 默认绑定（`appSource: "swarm_default"`，`appCid: null`） |
| **各层交付物领域 App** | `apps/layers/<layerId>/` | `apps/layers/<layerId>/` 目录 CID（`appSource: "inline"`） | Blueprint `layer.embed.appCid`（`appSource: "blueprint"`）    | Swarm 中该层交付物实际 Schema 默认绑定（`appSource: "swarm_default"`，`appCid: null`）    |

`BundleInspector.resolveInlineApps(towerCid)` 返回结构化结果：

```ts
export interface TowerInlineApps {
  readonly blueprintAppCid?: string;
  readonly layerAppCids: Readonly<Record<string, string>>;
}
```

- 读取 `apps` 目录下的 `blueprint` 子目录 CID 作为 `blueprintAppCid`；
- 读取 `apps/layers` 目录下的所有子目录 `<layerId>` CID 作为
  `layerAppCids[layerId]`；
- 彻底废弃 v2 的 `blueprint/apps/<layerId>/` 路径，使 `blueprint/`
  目录 100% 纯粹承载 Blueprint Content Bundle 槽位，与 `deliverables/`
  完全对称。

### 2.5 正交 State Reducing 与孤儿产物封存/挂回

`reduceTowerState(model, inspections)` 维持纯函数正交归约设计：

1. **输入**：`model.blueprint.layers`（来自当前生效的独立 Blueprint Bundle）与
   `model.deliverables`（来自父包 `deliverables/<layerId>/meta.yaml`）及
   `inspections`。
2. **Blueprint 变更即时重算**：
   - 修改某层 `prompt` 或 `expectedSchemaCid` → `hashLayerPrompt(layer)`
     变化 → 该层立即出现 `prompt_changed` 信号转为 `needs_reevaluation`（或
     `type_mismatch` 转为 `invalid`）；
   - 仅修改 `name`、`typeLabel` 或 `embed` → `hashLayerPrompt`
     不变 → 既有共识不受影响；
   - 调整层序 → 顺序变化导致 `evaluateBaseLinks`
     检测到下层依赖变化或缺失 → 受影响上层立即出现 `base_changed` 信号；
   - 提升 `consensusLevel`（如 `director` →
     `stakeholder`）→ 既有达成等级不足 → 立即转为
     `awaiting_consensus`（`level_insufficient`）。
3. **删层封存与一键挂回**：
   - 从 Blueprint 删除层 `<id>` 后，`deliverables/<id>/`（含所有历史
     `bundles/vNNNN-...z/`、`consensusEvents[]`、`feedback[]`）完整保留在
     `model.deliverables` 中，归约器自动将其归入
     `reduced.orphanedDeliverables`；
   - 用户在「塔导航 → 历史产物」点击「挂回」时，通过 `update_blueprint`
     将该层（沿用原 `layerId` 与 `actualSchemaCid`）追加回
     `blueprint.layers`，**同时物化并写入一个新的
     `blueprint/bundles/vNNNN-...z/`
     槽位**，并自动触发父包保存；归约器立刻重新匹配该 `layerId`
     的原交付物与全部历史 `consensusEvents[]`，零数据丢失。

---

## 问题 3：串行自动联动保存、CAS 并发控制与轻量悬浮 Toast

### 3.1 问题根因与串行队列设计

v2 存在两个关键缺陷：

1. 前端 `runAction` 仅用 `if (busy) return;`
   拦截，若用户在子 App 自动保存回流瞬间点击浮层按钮，后发操作会被静默丢弃；
2. 每次变更仅更新会话内存态，需用户再手动点击父包「保存」，导致“子 App 存完了，父包却仍 dirty”的割裂体验。

v3 在 `bundles/tower-app/src/web/`
引入**单通道串行异步变更队列（`createSerialMutationQueue` /
`enqueueMutation`）**，统一接管所有写操作：

- 内嵌交付物子 App 保存回流：`putDeliverable` → `save()`
- 内嵌 Blueprint Editor 保存回流：`putBlueprint` → `save()`
- 悬浮面板原子动作：`confirmConsensus`、`addFeedback`、`resolveFeedback`、`bindCid`（`putDeliverable`）、`reattachOrphan`（`updateBlueprint`）→ 各自写入后紧接
  `save()`
- 手动重试落盘：`retrySave` → 仅执行 `save()`，不重复执行业务 Operator

### 3.2 串行自动联动保存状态机与时序

```text
[触发源: 子 App save 回流 / 浮层原子按钮 / 重试保存]
                      │
                      ▼
          enqueueMutation(task)
          ├─ inFlightCount += 1（胶囊展示微弱保存态呼吸点）
          └─ 排入 Promise 尾链（严格 FIFO，单通道串行）
                      │
                      ▼（前序任务结束后执行）
         1. 检查 stoppedRef.current（已关闭/只读则安全跳过）
         2. 实时读取 expectedHash = snapshotHashRef.current
         3. 若为业务变更：nextSnap = await task.mutate(expectedHash)
            ├─ 立即 applySnapshot(nextSnap)（同步更新 snapshotHashRef 与归约态）
            └─ 执行 task.onAfterMutate?.(nextSnap)（如关闭子表单/切焦点）
         4. 自动落盘：saveRes = await client.save()
            ├─ status === "saved"
            │   ├─ 更新 confirmedCid、revision、清除 retryableError
            │   └─ 弹出成功 Toast（如 "已自动保存"，2500ms 自动淡出）
            ├─ status === "unchanged"
            │   └─ 清除 retryableError；若 task 有显式提示则弹 2500ms 成功 Toast
            └─ status === "conflict"
                ├─ 保留 dirty = true，设置 retryableError = true
                └─ 弹出常驻错误 Toast（含 remoteCid 说明 +「重试保存」+「关闭」）
         5. 异常分支（mutate 抛错 / save 抛错 / CAS hash 冲突）
            ├─ 绝不静默吞错
            ├─ 若属于 expectedModelHash 冲突：触发 refreshSnapshot() 拉齐最新状态
            ├─ 保留未落盘 dirty 状态（若 save 失败则 retryableError = true）
            └─ 弹出常驻错误 Toast（带「重试保存」与「关闭」）
                      │
                      ▼ (finally)
         inFlightCount -= 1；队列继续消费下一任务（单次失败永不锁死尾链）
```

### 3.3 并发与防重细节契约

1. **执行期取 Hash（Late Hash Binding）**：`expectedModelHash`
   必须在队列轮到当前任务执行时才从 `snapshotHashRef.current`
   读取，而不是入队瞬间捕获。这样即便「L1 子 App 保存回流」与「Director 点击 L2 确认」几乎同时发生，第二项也会自动拿到第一项落盘后的最新
   `snapshotHash`，不会触发伪 CAS 冲突。
2. **双路径回流去重**：`<EmbeddedSessionFrame>` 内维护
   `lastReportedCidRef`（初始为当前 `bundleCid`）。当 `tools/call(save)`
   RPC 响应与 `onStatusChanged` 均上报同一个新 `bundleCid`
   时，第二次上报直接忽略，确保只入队一次 `putDeliverable` / `putBlueprint`。
3. **只重试落盘，不重放业务**：当 `mutate` 已成功（会话内存态已更新且
   `meta.dirty === true`），但随后的 `client.save()`
   因网络/存储瞬断或目标 URI 冲突失败时，用户点击错误 Toast 上的「重试保存」只入队一个
   `saveOnly` 任务调用 `client.save()`，绝不重复追加共识事件或重复新增意见。
4. **远端协同同步**：`client.subscribe` 收到外部 Supervisor MCP 写入通知时，仅当
   `next.hash !== snapshotHashRef.current` 才调用 `applySnapshot(next)`
   并弹出 2500ms 轻量信息 Toast（`已同步最新塔状态`）；对于本端刚刚 `save()`
   引发的同 Hash 通知则静默合并 `meta`，避免 Toast 重复闪烁。

### 3.4 轻量悬浮 Toast 交互规范

移除旧版顶部常驻 `status-banner`，改用底居中浮层 Toast（`FloatingToast`）：

- **定位与防遮挡**：`position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); z-index: 300; pointer-events: none;`；内部 Toast 卡片设
  `pointer-events: auto; max-width: min(460px, calc(100vw - 32px))`。
- **单槽策略**：同一时刻最多展示 1 条 Toast，避免堆叠遮挡画布：
  - 新成功/信息 Toast 替换旧成功/信息 Toast 并重置 `2500ms` 定时器；
  - 新成功保存自动清除先前的常驻错误 Toast；
  - 错误/冲突 Toast 常驻不自动消失（`autoDismissMs: null`），直到用户点击「关闭」或「重试保存」成功。
- **视觉与文案**：
  - **成功态**：磨砂玻璃胶囊底 + 翠绿状态点（`#10B981`）+ 极简中文（如
    `已自动保存` / `已确认共识并保存` / `已挂回并保存`），`2500ms`
    后平滑淡出（`opacity 0` + `translateY(6px)`，动画 180ms）。
  - **错误 / 冲突态**：磨砂玻璃底 + 珊瑚红描边与指示点（`#EF4444`）+ 清晰错误摘要 + 紧凑操作按钮「重试保存」（当
    `retryable` 时显示）与「关闭」。
  - 无障碍属性：成功态使用 `role="status" aria-live="polite"`，错误态使用
    `role="alert" aria-live="assertive"`。

---

## 问题 4：全屏画布、立体可拖动 Floating Capsule 与单一三 Tab Floating Menu（方案 B）

### 4.1 视口与层级架构（彻底零壳层、零双模式）

- **100% 全屏画布**：根节点 `.tower-canvas-root` 固定
  `width: 100vw; height: 100vh; position: relative; overflow: hidden;`。彻底移除旧版顶栏、常驻横幅、固定左侧倒塔脊柱、交付物/规则双 Tab 栏、子 App 顶部包裹栏（`.embed-frame-bar`）及普通/聚焦双模式切换。
- **默认收起**：工作台打开后默认聚焦
  `reduced.nextAction.layerId ?? blueprint.layers[0].id`，`menuOpen = false`，Director 零遮挡直面当前交付物（或 Blueprint）画布。
- **嵌入式子 App 尺寸参数**：所有内嵌 iframe 统一采用全屏填充控制参数：
  ```ts
  {
    displayMode: "fullscreen",
    readOnly,
    sizing: {
      mode: "fixed",
      width: { kind: "fill" },
      height: Math.max(320, viewportHeight),
    },
  }
  ```
  窗口 `resize` 时通过 `bridge.updateControlParams()` 热更新高度，不重载子会话。
- **全局 `z-index` 分层契约**：

| 层级                              | `z-index` | 说明                                                                |
| --------------------------------- | --------- | ------------------------------------------------------------------- |
| 全屏画布与 Keep-Alive iframe 池   | `1`       | 占满 `100vw × 100vh`                                                |
| 浮层关闭透明遮罩（Menu Backdrop） | `100`     | 仅 `menuOpen === true` 时挂载，点击任意画布/iframe 区域可靠关闭菜单 |
| 拖拽防吞事件遮罩（Drag Shield）   | `150`     | 仅 `isDragging === true` 时挂载，彻底阻断底层 iframe 抢占指针事件   |
| 单一三 Tab Floating Menu 面板     | `200`     | 立体悬浮面板，四象限自动避让                                        |
| Floating Capsule（悬浮胶囊）      | `250`     | 唯一常驻浮空控件，始终位于面板与遮罩之上                            |
| Floating Toast（轻量反馈）        | `300`     | 顶部层级，不阻塞画布操作                                            |

### 4.2 立体悬浮视觉规范（设计令牌与状态色编码）

为确保在**任意浅色（如白底文档/UML 画布）或深色（如暗黑主题编辑器）子 App 画布**之上都一眼识别出“飘在空中的控件”，强制定义以下视觉令牌：

#### 空间层次令牌（CSS Custom Properties）

```css
:root {
  /* 磨砂玻璃表面 + 双重对比描边 */
  --float-surface: rgba(255, 255, 255, 0.88);
  --float-surface-strong: rgba(255, 255, 255, 0.94);
  --float-backdrop: blur(18px) saturate(160%);
  --float-border-outer: rgba(15, 23, 42, 0.15);
  --float-highlight-inner:
    inset 0 1px 0 rgba(255, 255, 255, 0.92),
    inset 0 0 0 1px rgba(255, 255, 255, 0.55);

  /* 多层柔和投影：近景接触影 + 中景环境扩散影 + 轮廓对比影 */
  --shadow-capsule-rest:
    var(--float-highlight-inner), 0 2px 6px rgba(15, 23, 42, 0.1),
    0 10px 24px -4px rgba(15, 23, 42, 0.18), 0 0 0 0.5px rgba(15, 23, 42, 0.1);
  --shadow-capsule-hover:
    var(--float-highlight-inner), 0 4px 10px rgba(15, 23, 42, 0.12),
    0 16px 32px -4px rgba(15, 23, 42, 0.24), 0 0 0 0.5px rgba(15, 23, 42, 0.14);
  --shadow-capsule-drag:
    var(--float-highlight-inner), 0 12px 28px rgba(15, 23, 42, 0.22),
    0 24px 48px -8px rgba(15, 23, 42, 0.3), 0 0 0 1px rgba(15, 23, 42, 0.16);
  --shadow-menu:
    var(--float-highlight-inner), 0 4px 14px rgba(15, 23, 42, 0.1),
    0 22px 48px -10px rgba(15, 23, 42, 0.26), 0 0 0 0.5px rgba(15, 23, 42, 0.12);

  /* 交互动效曲线 */
  --float-ease: cubic-bezier(0.22, 1, 0.36, 1);
}
```

- **微浮起反馈**：
  - 悬停（`:hover`）：`transform: translateY(-1px)` +
    `--shadow-capsule-hover`（过渡 `160ms var(--float-ease)`）；
  - 拖动中（`.is-dragging`）：`transform: scale(1.03)` +
    `--shadow-capsule-drag` + `cursor: grabbing`（拖拽期间禁用位置 `transition`
    保证 60fps 零拖影）；
  - 菜单展开入场：`opacity: 0 → 1` +
    `scale(0.97) → scale(1)`（`150ms var(--float-ease)`）。

#### 状态色编码表

| 状态 / 焦点类型      | 中文短标签 | 主色（状态灯/强调） | 浅色徽标底                  | 胶囊外描边融合色            |
| -------------------- | ---------- | ------------------- | --------------------------- | --------------------------- |
| `consensus`          | 已共识     | 翠绿 `#10B981`      | `rgba(16, 185, 129, 0.13)`  | `rgba(16, 185, 129, 0.36)`  |
| `needs_reevaluation` | 待重估     | 琥珀 `#F59E0B`      | `rgba(245, 158, 11, 0.15)`  | `rgba(245, 158, 11, 0.42)`  |
| `awaiting_consensus` | 待确认     | 钴蓝 `#3B82F6`      | `rgba(59, 130, 246, 0.13)`  | `rgba(59, 130, 246, 0.36)`  |
| `missing`            | 缺内容     | 中性灰 `#64748B`    | `rgba(100, 116, 139, 0.13)` | `rgba(100, 116, 139, 0.32)` |
| `invalid`            | 异常       | 珊瑚红 `#EF4444`    | `rgba(239, 68, 68, 0.14)`   | `rgba(239, 68, 68, 0.40)`   |
| `blueprint`          | 塔结构     | 靛紫 `#6366F1`      | `rgba(99, 102, 241, 0.13)`  | `rgba(99, 102, 241, 0.38)`  |

### 4.3 Floating Capsule 形态、自由拖动与防 iframe 吞事件方案

#### 胶囊结构与文案

圆角药丸形态（`border-radius: 999px; height: 40px; padding: 0 14px 0 10px; max-width: 280px`），从左到右仅包含 4 个紧凑元素：

1. 细腻六点抓手图标（提示可拖动，`opacity: 0.45`）；
2. 状态色发光圆点（`9px × 9px`，当自动保存队列 `inFlightCount > 0`
   时温和脉冲，失败未处理时外圈珊瑚红环）；
3. 焦点短标题：
   - 交付物层：`L<n> · <layer.name>`（超长省略）
   - Blueprint：`Blueprint · 塔结构`
4. 进度微徽标：交付物层显示 `<consensusCount>/<totalCount>`（如
   `2/3`），Blueprint 显示 `<totalCount>层`。

#### 默认停泊位与安全边界 Clamp

- **初始默认位置**：视口**右下角安全区**（`x = vw - capsuleWidth - 20`,
  `y = vh - capsuleHeight - 20`），天然避开几乎所有子 App 位于顶部的工具栏（Open
  Note、UML Editor、Weekly Draft、Blueprint Editor 均为顶栏布局）。
- **边界约束函数**：
  ```ts
  const VIEWPORT_MARGIN = 12;
  export function clampCapsulePosition(
    pos: { x: number; y: number },
    capsuleSize: { width: number; height: number },
    viewport: { width: number; height: number },
  ): { x: number; y: number } {
    const maxX = Math.max(
      VIEWPORT_MARGIN,
      viewport.width - capsuleSize.width - VIEWPORT_MARGIN,
    );
    const maxY = Math.max(
      VIEWPORT_MARGIN,
      viewport.height - capsuleSize.height - VIEWPORT_MARGIN,
    );
    return {
      x: Math.min(Math.max(pos.x, VIEWPORT_MARGIN), maxX),
      y: Math.min(Math.max(pos.y, VIEWPORT_MARGIN), maxY),
    };
  }
  ```
- 监听 `window.resize` 与胶囊尺寸变化，实时重新 clamp，确保胶囊永不飘出视口。

#### 点击/拖动区分与 100% 防 iframe 吞事件协议

底层全屏 `<iframe>` 一旦进入指针移动路径，浏览器的普通 `mousemove`
事件会被跨源/独立文档的 iframe 吞噬导致拖拽卡死或脱手。采用**三重联防**：

1. **点击 vs 拖动阈值（`DRAG_THRESHOLD_PX = 5`）**：
   - `pointerdown`（仅主按键 `e.button === 0`）：记录 `startClientX`,
     `startClientY`, `originX`, `originY`, `pointerId`,
     `didDrag = false`，尝试调用
     `e.currentTarget.setPointerCapture(e.pointerId)`（捕获环境差异，兼容 jsdom）。
   - `pointermove`：计算欧氏距离
     `Math.hypot(e.clientX - startClientX, e.clientY - startClientY)`；达到
     `>= 5px` 时置 `didDrag = true`、激活
     `isDragging = true`，若菜单正展开则立即收起。
2. **透明全屏捕获遮罩（Drag Shield）**：
   - 一旦进入 `isDragging === true`，父文档立即挂载
     `<div className="drag-shield" data-testid="capsule-drag-shield" />`（`position: fixed; inset: 0; z-index: 150; background: transparent; cursor: grabbing; touch-action: none`），完整覆盖所有底层
     `<iframe>`，指针事件 100% 留在父文档内。
3. **收尾与防卡死兜底**：
   - 在 `pointerup` 时：释放 `pointerCapture`、卸载 Drag Shield、结束
     `isDragging`；若 `!didDrag` 则切换 `menuOpen`；若 `didDrag`
     则锁定新坐标并阻断后续合成 `click` 误触展开菜单。
   - 同时监听 `pointercancel`、`lostpointercapture` 与
     `window.addEventListener("blur", finishDrag)`，任何系统中断或失焦都立即卸载 Drag
     Shield，绝不出现“遮罩卡死导致页面不可点”的事故。

### 4.4 单一三 Tab Floating Menu（方案 B）定位与功能规格

#### 四象限自动避让定位算法

展开时根据胶囊当前边界框 `rect` 与视口 `(vw, vh)`
动态计算锚点（`PANEL_WIDTH = Math.min(380, vw - 24)`, `GAP = 8`,
`MARGIN = 12`）：

1. **垂直翻转与高度限幅**：
   - `spaceAbove = rect.y - MARGIN - GAP`
   - `spaceBelow = vh - (rect.y + rect.height) - MARGIN - GAP`
   - 若
     `spaceAbove >= spaceBelow`（例如胶囊位于下半屏），面板置于胶囊**上方**（`bottom = vh - rect.y + GAP`），`maxHeight = Math.min(540, Math.max(220, spaceAbove))`；否则置于胶囊**下方**（`top = rect.y + rect.height + GAP`），`maxHeight = Math.min(540, Math.max(220, spaceBelow))`。
2. **水平对齐与 Clamp**：
   - 胶囊中心点在右半屏时优先与胶囊右边缘对齐（`left = rect.x + rect.width - panelWidth`）；在左半屏时优先与胶囊左边缘对齐（`left = rect.x`）；
   - 最终
     `left = clamp(left, MARGIN, vw - panelWidth - MARGIN)`，确保面板四边均不溢出视口。

#### 关闭交互契约（三种途径，全部可靠）

1. **点击画布空白处（含底层 iframe 区域）**：展开时挂载全屏透明
   `menu-backdrop`（`z-index: 100`），点击即收起；
2. **按下 `Esc` 键**：`window` 级 `keydown` 监听 `Escape`（且在输入框内按 `Esc`
   同样可收起或先失焦再收起）；
3. **再次点击悬浮胶囊**：切换关闭。

- 不存在任何次级侧滑抽屉，所有表单与详情均在当前单一面板内就地展开。

#### 三 Tab 功能清单（全中文短文案）

| Tab       | 短标题         | 核心内容与操作（全部中文短文案）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tab 1** | **塔导航**     | ① 置顶「**Blueprint · 塔结构**」入口卡片（靛紫指示点、总层数、点击切至 Blueprint 全屏编辑器并收起菜单）；<br>② 严格线性塔层列表 `L1..Ln`（序号、层名、`typeLabel`、水位短标 `Sup`/`Dir`/`Stk`、状态灯与短状态、懒加载缩略图/摘要、非共识信号芯片；点击切层并收起菜单）；<br>③ 底部折叠区「**历史产物 (N)**」（删层封存的未归属产物列表，展示原层 ID、过往共识次数与「**挂回**」按钮，点击自动挂回塔尾并联动保存）。                                                                                                                                                                                                                                                                                                    |
| **Tab 2** | **共识与意见** | 当焦点为交付物层时：<br>① 顶部状态条（当前状态徽标、目标水位 / 当前已达水位）与主次操作行：「**确认**」/「**重确认**」/「**代理确认**」（主按钮）、「**留意见**」、「**绑定**」；<br>② 可折叠迷你表单：「留意见」（锚点 + 意见文本 +「**提交**」/「**取消**」）与「绑定」（Bundle CID + 可选标题 +「**绑定**」/「**取消**」）；<br>③ 重估信号与 `promptDiff` 对比块、`base` 跨层血缘芯片（`✓` / `↻` / `!`）、Supervisor 重估建议卡片（`建议重确认` / `建议修订`）；<br>④ 未解决意见列表（每条附「**已解决**」按钮）；<br>⑤ 折叠区「**共识历史 (N)**」只追加事件时间线。<br>当焦点为 Blueprint 时：展示当前 Blueprint 标题、生效 Bundle CID、版本号槽位、`lastBlueprintChange` 摘要与提示“切至具体层以审阅共识与意见”。 |
| **Tab 3** | **会话**       | ① 当前画布只读切换开关（「**只读**」/「**可编辑**」，控制当前聚焦交付物或 Blueprint 内嵌会话的 `readOnly`）；<br>② 项目与当前槽位元信息（项目标题、共识进度、当前已保存 Checkpoint CID 与 revision、当前焦点 Bundle / App CID 短码）；<br>③ 会话级操作：「**刷新**」（调用 `refresh_deliverables`）、「**保存**」（脏态/异常兜底手动触发）、「**关闭**」（关闭会话）。                                                                                                                                                                                                                                                                                                                                                 |
