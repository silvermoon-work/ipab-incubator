# 补充技术设计：会话池配额淘汰、Supervisor MCP 契约与 Monorepo 工程集成

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）
>
> 本文档对应 `research-scope/Spec.md` 中 3 项 `[ ]` 工程补充问题，与
> [Spec.md](./Spec.md) 配套。

---

## 补充问题 1：通用 `EmbedSlotKey` Keep-Alive 会话池与未授权白名单优雅降级策略

### 1.1 通用槽位键 `EmbedSlotKey` 与配额上限

将 `@ipab/blueprint-editor`
纳入与各交付物层共享的嵌入式 Keep-Alive 会话池后，3 层异构塔（L1 + L2 +
L3）加上 Blueprint 共有 4 个潜在嵌入目标，而 IPAB Daemon 对单个父会话强制实施
**`maxEmbedsPerParent = 3`** 配额限制。

为彻底避免键名冲突与配额超限（`EMBED_QUOTA_EXCEEDED`）：

1. **防碰撞槽位键定义**：
   ```ts
   export type EmbedSlotKey = "blueprint" | `layer:${string}`;
   export const BLUEPRINT_SLOT_KEY: EmbedSlotKey = "blueprint";
   export function layerSlotKey(layerId: string): EmbedSlotKey {
     return `layer:${layerId}`;
   }
   ```
   即使某层 `layerId` 恰好命名为 `"blueprint"`，其槽位键为
   `"layer:blueprint"`，与 Blueprint 槽位 `"blueprint"` 绝不冲突。
2. **统一配额上限**：`MAX_KEEP_ALIVE_EMBEDS = 3`，严格对齐 Daemon
   `maxEmbedsPerParent = 3`。
3. **稳定 DOM 插入序 + LRU 淘汰**：
   - 维护稳定插入序数组 `keptAliveSlots: EmbedSlotKey[]`（切层时只切换 `hidden`
     属性，绝不重排 DOM 中的 `<iframe>` 节点，防止浏览器重载 iframe）；
   - 维护单调递增访问序号表 `slotLastUsedRef: Map<EmbedSlotKey, number>`；
   - 访问新槽位且 `keptAliveSlots.length >= 3`
     时，从非当前活跃槽位中选出访问序号最小者（LRU）予以移除；
   - 当某层被从 Blueprint 删除或解绑交付物 CID 时，其 `layer:<id>` 槽位立即从
     `keptAliveSlots` 中剔除。

### 1.2 串行淘汰与启动闸门（杜绝 3→4 瞬态撞配额）

仅靠 React 卸载被淘汰槽位存在隐蔽竞态：旧组件 `useEffect` 清理中的
`bridge.teardown()` + `transportClient.embedDetach()`
是异步操作，若新挂载的第 4 个槽位立即发起
`transportClient.embedOpen()`，Daemon 在旧会话尚未完成 `detach`
前仍会计数为 3，从而返回 `EMBED_QUOTA_EXCEEDED`。

**解决方案：工作台级共享串行生命周期闸门（`embedLifecycleGate`）**

```ts
export interface EmbedLifecycleGate {
  /** 注册一次异步清理（teardown + detach），挂接到共享串行链 */
  enqueueCleanup(task: () => Promise<void>): Promise<void>;
  /** 在发起任何新的 embedOpen 前等待当前已排队的清理全部完成 */
  waitForPendingCleanups(): Promise<void>;
}
```

执行纪律：

1. 工作台创建唯一 `embedLifecycleGate` 实例，透传给池中所有
   `<EmbeddedSessionFrame>`；
2. 任意槽位因 LRU 淘汰、层删除、`bundleCid` 变更或 `readOnly`
   重建触发清理时，将其 `bridge.teardown("embed-replaced")` →
   `transportClient.embedDetach({ embedId, dirtyPolicy: "negotiate-close" })`
   注册进 `embedLifecycleGate.enqueueCleanup(...)`；
3. 任意新槽位在调用 `transportClient.embedOpen(...)` 前，必须先
   `await embedLifecycleGate.waitForPendingCleanups()`；
4. 保证 Daemon 侧活跃嵌入数严格先从 `3 → 2`，再由新会话从 `2 → 3`，100% 杜绝瞬态
   `EMBED_QUOTA_EXCEEDED`。

#### 关闭协商与父会话退出

- 槽位淘汰/切换：`dirtyPolicy: "negotiate-close"`，尊重子 App 未保存草稿协商语义；
- 父会话关停：`bundles/tower-app/src/server/main.ts` 保留
  `onShutdownRequest: createTowerShutdownHandler(embedBridge)`，在 `graceMs`
  预算内对全部 `activeEmbedIds` 并行下发
  `detach({ dirtyPolicy: "negotiate-close", graceMs })` 并关闭 `ipab.embed/v1`
  通道。

### 1.3 未授权白名单与不可用 App 优雅降级（同时覆盖交付物与 Blueprint）

将原 `EmbeddedDeliverableFrame` 重构为通用的 `<EmbeddedSessionFrame>`，通过
`targetKind: "deliverable" | "blueprint"`
区分降级卡片内容，全屏居中优雅呈现（不白屏、不阻塞悬浮胶囊控塔）：

#### 场景 A：`targetKind === "deliverable"`（交付物层降级）

触发条件：`!embedAvailable`、`capability_not_granted`、`EMBED_NO_APP_BOUND`、`EMBED_NO_UI`、`web-app-only`、CSP/超时或子进程崩溃。展示：

1. 醒目中文原因提示条（未授白名单时直接给出可复制配置：`IPAB_SESSION_EMBED_ALLOWLIST=<TOWER_APP_CID>`）；
2. `DeliverablePreviewCard` 卡片（缩略图、标题、描述）；
3. 元信息键值表：`Bundle CID`、实际 Schema CID、蓝图期望 Schema
   CID（或「开放层」）、解析到的 App CID 及来源（`内联` / `蓝图指定` /
   `Swarm 默认`）；
4. Bundle 顶层文件清单；
5. 可一键复制的独立打开命令：`ipab open <bundleCid> [--app <resolvedAppCid>]`。

#### 场景 B：`targetKind === "blueprint"`（Blueprint 入口降级）

当未加入 `session.embed` 白名单或 `@ipab/blueprint-editor`
无法加载时，全屏展示**Blueprint 结构化只读摘要视图**（直接读取
`snapshot.blueprint` 与 `snapshot.blueprintMeta`，零额外网络依赖）：

1. 原因提示条（含 `IPAB_SESSION_EMBED_ALLOWLIST=<TOWER_APP_CID>` 授权指引）；
2. Blueprint 概览卡：标题、说明、当前生效
   `blueprintMeta.bundleCid`、版本槽位（如 `v0001-...z`）、`inlined`
   状态、最近变更摘要（`lastBlueprintChange`）；
3. 结构化只读层表（`L1..Ln`）：逐层列出序号、名称、`id`、`typeLabel`、`expectedSchemaCid`（或「开放探索层」）、`consensusLevel`
   及折叠/摘要版 `prompt`；
4. 可一键复制的独立打开命令：`ipab open <blueprintBundleCid> [--app <resolvedBlueprintAppCid>]`。

---

## 补充问题 2：Supervisor MCP Server 工具集演进与双焦点模型

### 2.1 双焦点模型 `FocusState` v3（仅会话内存态）

`focus` 不再持久化于 `tower.yaml`，仅由服务端内存 `sessionFocus`
维护，准确区分「交付物层」与「Blueprint」两类焦点：

```ts
export const focusStateSchema = z
  .object({
    target: z.enum(["layer", "blueprint"]),
    layerId: layerIdSchema.nullable(),
    menuOpen: z.boolean().optional(),
    menuTab: z.enum(["nav", "consensus", "session"]).optional(),
  })
  .strict()
  .refine(
    (value) => (value.target === "layer" ? value.layerId !== null : true),
    "layerId is required when focus target is 'layer'.",
  );
export type FocusState = z.infer<typeof focusStateSchema>;
```

- 切至某层：`{ target: "layer", layerId: "l2-architecture", menuOpen: false, menuTab: "nav" }`
- 切至 Blueprint：`{ target: "blueprint", layerId: null, menuOpen: false, menuTab: "nav" }`
- 若未显式调用过 `set_focus`，`get_focus_context` 推导默认焦点为
  `{ target: "layer", layerId: reduced.nextAction.layerId ?? model.blueprint.layers[0].id }`。

### 2.2 `get_focus_context` 与 `set_focus` 返回契约

#### `get_focus_context`（Query，输入 `{}`）

返回 `structuredContent`：

```ts
{
  hash: string,
  focus: FocusState,
  activeLayer: ReducedLayerState | null,         // target === "layer" 时非空，含 layerId, layer.expectedSchemaCid, currentDeliverableCid, status, signals
  activeInspection: DeliverableInspection | null, // target === "layer" 时非空，含 actualSchemaCid, bundleCid, resolvedAppCid
  blueprintContext: {
    bundleCid: string,
    activeBundlePath: string | null,
    inlined: boolean,
    title: string,
    layerCount: number,
    resolvedAppCid: string | null,
    appSource: "inline" | "blueprint_meta" | "swarm_default",
    lastBlueprintChange: BlueprintChange | null,
  },
  nextAction: ReducedTowerState["nextAction"],
}
```

#### `set_focus`（Query，输入 `{ focus: FocusState }`）

校验：若 `focus.target === "layer"`，验证 `focus.layerId` 存在于当前
`model.blueprint.layers`（否则报错）；更新内存
`sessionFocus`（绝不 dirty 持久化模型），返回 `{ hash, focus }`。

#### MCP Host Model Context 上报（`buildFocusModelContext`）

前端在焦点或快照变化时通过
`runtime.scheduleModelContext(..., { debounceMs: 120 })`
上报，同时支持两类焦点：

- `target === "layer"`：文本摘要含
  `L<n> <name>｜<statusLabel>`、项目名、层 ID、期望/实际 Schema
  CID、当前 Deliverable Bundle CID、下一步建议与授权纪律提示；
- `target === "blueprint"`：文本摘要含
  `Blueprint · 塔结构（<N> 层）`、项目名、当前 Blueprint Bundle
  CID、最近蓝图变更与授权纪律提示。

### 2.3 Supervisor MCP Server 完整工具集与控制面纪律

在保留完整能力的同时精简冗余工具（将原 `record_supervisor_acceptance` 统一收口到
`confirm_consensus`）：

| 工具名                                                       | 类别                           | 输入要点                                                                                       | 核心行为与控制面纪律                                                                                                                                                                                                                                 |
| ------------------------------------------------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_tower`                                                 | Query（绑定 `TOWER_VIEW_URI`） | `{}`                                                                                           | 返回完整塔快照：`hash`, `project`, `blueprintMeta`, `blueprint`, `blueprintInspection`, `deliverables`, `inspections`（已剥离缩略图 dataUrl）, `reduced`, `embedAvailable`, `appCid`                                                                 |
| `read_layer`                                                 | Query                          | `{ layerId }`                                                                                  | 返回单层（或孤儿产物）的规则、meta、inspection、归约态、共识历史、重估建议与未解决意见                                                                                                                                                               |
| `read_layer_preview`                                         | Query                          | `{ bundleCid }`                                                                                | 按需读取单份交付物的完整 `DeliverablePreviewCard`（含安全缩略图 `dataUrl`）                                                                                                                                                                          |
| `get_focus_context`                                          | Query                          | `{}`                                                                                           | 返回当前双焦点上下文（层焦点或 Blueprint 焦点）与下一步建议                                                                                                                                                                                          |
| `set_focus`                                                  | Query                          | `{ focus }`                                                                                    | 切换易失工作台焦点，不弄脏文档                                                                                                                                                                                                                       |
| `embed_open` / `embed_rpc` / `embed_events` / `embed_detach` | Query（传输代理）              | 对齐 `@ipab/mcp-apps-sdk/view`                                                                 | 透明代理 `ipab.embed/v1` 通道，同时服务于各交付物层与 Blueprint Editor                                                                                                                                                                               |
| `put_deliverable`                                            | Operator                       | `{ expectedModelHash, layerId, bundleCid, targetUri?, swarm?, title?, updatedBy?, baseRefs? }` | 绑定/更新交付物 Bundle CID，快照下层 `baseRefs`，CAS 内联至 `deliverables/<layerId>/bundles/<slot>`，即时刷新检视与归约                                                                                                                              |
| `put_blueprint`                                              | Operator（**新增**）           | `{ expectedModelHash, bundleCid, updatedBy?, changeSummary? }`                                 | 绑定独立 Blueprint Content Bundle CID，读取并严格校验其 `blueprint.yaml`（v1），CAS 内联至 `blueprint/bundles/<slot>`，同步 `blueprintMeta` 与 `blueprint`，即时重算全塔归约。**控制面纪律**：Supervisor 未经 Director 明确授权不得自主调用          |
| `update_blueprint`                                           | Operator                       | `{ expectedModelHash, title?, description?, layers, actor?, changeSummary }`                   | 结构化修改 Blueprint（增删/调序/改规则/挂回孤儿），通过 `materializeBlueprintBundle` 物化真实独立 Blueprint Bundle 并写入新 `blueprint/bundles/<slot>`。**控制面纪律**：Supervisor 仅在 Director 明确指令后以 `actor: "supervisor_authorized"` 调用  |
| `confirm_consensus`                                          | Operator                       | `{ expectedModelHash, layerId, level?, note?, resolveOpenFeedback? }`                          | 只追加写入 `ConsensusEvent`（严禁覆盖历史）。`level === "supervisor"` 允许 Supervisor 校验通过后自主记录；`level === "director" \| "stakeholder"`（或省略且该层目标为 Director/Stakeholder）**严禁 Supervisor 自主调用**，必须获得 Director 明确拍板 |
| `submit_reevaluation`                                        | Operator                       | `{ expectedModelHash, layerId, recommendation: "reconfirm" \| "revise", summary }`             | 在存在 `prompt_changed` / `base_changed` 信号时提交 Supervisor 重估建议供 Director 拍板                                                                                                                                                              |
| `add_feedback`                                               | Operator                       | `{ expectedModelHash, layerId, message, anchor? }`                                             | 追加 Director 修订意见，触发 `revision_requested` 信号                                                                                                                                                                                               |
| `resolve_feedback`                                           | Operator                       | `{ expectedModelHash, layerId?, feedbackId }`                                                  | 标记修订意见已解决                                                                                                                                                                                                                                   |
| `refresh_deliverables`                                       | Operator                       | `{ layerId?, includeBlueprint? }`                                                              | 强制失效 `BundleInspector` 缓存并重新检视指定层、Blueprint 或全部 Bundle                                                                                                                                                                             |
| `save`                                                       | 内置确认保存                   | `@ipab/open-sdk/editor` 内置                                                                   | 执行 `towerCodec.save()` 原子落盘父包（含新内联的 Blueprint/Deliverable 槽位与 `.bundle-preview.yaml`）                                                                                                                                              |

---

## 补充问题 3：Monorepo 工程集成、脚本门禁与示例 CAR 依赖链规范

### 3.1 新建工作区包 `bundles/blueprint-editor/` 目录规范

根 `pnpm-workspace.yaml` 已包含 `bundles/*`，新增 `bundles/blueprint-editor/`
自动纳入工作区，无需修改 `pnpm-workspace.yaml`。目录结构严格对齐
`bundles/wiki-viewer/` 与 `AGENTS.md` 维护规范：

```text
bundles/blueprint-editor/
├── .gitignore
├── README.md
├── index.html                        # <div id="blueprint-root"></div>
├── ipab.yaml                         # entry: app.cjs, resources: [mcp], supportedSchemas: [schemas/blueprint.json]
├── package.json                      # name: "@ipab/blueprint-editor", engines.node: ">=22.20.0", 无冒号脚本
├── schemas/
│   └── blueprint.json                # 独立 Blueprint Type Schema (version: 1, application/yaml)
├── scripts/
│   ├── build.mjs                     # -> lib/tasks.mjs buildApp()
│   ├── ipab-prebuild.mjs             # -> lib/tasks.mjs prebuild()
│   ├── test.mjs                      # -> lib/tasks.mjs test([])
│   ├── test-ci.mjs                   # -> lib/tasks.mjs test(["--reporter=verbose"])
│   ├── test-coverage.mjs             # -> lib/tasks.mjs test(["--coverage"])
│   ├── typecheck.mjs                 # -> tsc --noEmit (tsconfig.server.json + tsconfig.web.json + tsconfig.json)
│   └── lib/
│       └── tasks.mjs
├── src/
│   ├── shared/
│   │   ├── model.ts                  # towerBlueprintSchema, hashBlueprintModel, createEmptyLayer 等
│   │   ├── yaml.ts                   # 确定性 YAML 编解码
│   │   └── samples.ts                # buildBlueprintBundleFiles, buildBlueprintContentCar
│   ├── server/
│   │   ├── format.ts                 # createBlueprintCodec (load/save + createCardPreviewPatch)
│   │   ├── app.ts                    # createBlueprintEditor (read_blueprint, update_blueprint)
│   │   └── main.ts                   # runEditor 入口
│   └── web/
│       ├── api.ts                    # createRuntimeBlueprintClient, buildBlueprintModelContext
│       ├── BlueprintEditor.tsx       # 双栏现代全屏编辑器（支持 readOnly、dirty 保存、增删调序）
│       ├── main.tsx                  # bootEditorView 挂载入口
│       └── styles.css                # 干净现代全屏编辑器样式
├── test/
│   ├── model-codec.test.ts           # Schema 校验、YAML 往返、Card Preview、样本 CAR
│   ├── server.test.ts                # read_blueprint / update_blueprint CAS / save MCP 集成测试
│   └── ui.test.tsx                   # jsdom 组件交互测试（增删调序、readOnly 双通道、dirty 保存）
├── tsconfig.json
├── tsconfig.server.json
├── tsconfig.web.json
├── turbo.json
└── vite.config.mjs
```

- **依赖声明**：`package.json` 全部引用 `pnpm-workspace.yaml` 的 `catalog:`
  精确版本（`dependencies`: `@ipab/bundle`, `@ipab/bundle-builder`,
  `@ipab/mcp-apps-sdk`, `@ipab/open-sdk`, `multiformats`, `react`, `react-dom`,
  `zod`；`devDependencies`: `@ipab/cli`, `@modelcontextprotocol/sdk`,
  `@types/jsdom`, `@types/node`, `@types/react`, `@types/react-dom`,
  `@vitest/coverage-v8`, `esbuild`, `jsdom`, `typescript`, `vite`, `vitest`）。
- **脚本一对一契约**：每个无冒号脚本精确对应
  `node scripts/<same-name>.mjs`（无参数），遵循 `AGENTS.md`。
- **构建产物**：
  - `bundles/blueprint-editor/dist/app.car`（`@ipab/blueprint-editor` Open App
    Bundle）
  - `bundles/blueprint-editor/dist/samples/tower-blueprint-demo.car`（独立三层异构 Blueprint
    Content Bundle 示例 CAR）

### 3.2 ESLint、Turbo 与 Vitest 共享配置对齐

#### 1. 根 `eslint.config.js`

当前浏览器全局变量块仅覆盖 `bundles/*/src/view/**/*.{ts,tsx}`，未覆盖
`bundles/tower-app/src/web/`、`bundles/wiki-viewer/src/web/` 与新建的
`bundles/blueprint-editor/src/web/`。需在浏览器 globals 块追加
`"bundles/*/src/web/**/*.{ts,tsx}"`：

```js
  {
    files: [
      "packages/*/src/ui/**/*.{ts,tsx}",
      "bundles/*/src/view/**/*.{ts,tsx}",
      "bundles/*/src/web/**/*.{ts,tsx}",
      "packages/*/test/**/*.tsx",
      "bundles/*/test/**/*.tsx",
    ],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
```

#### 2. Turbo 构建依赖链

- `bundles/blueprint-editor/turbo.json`：
  ```json
  {
    "extends": ["//"],
    "tasks": {
      "test": { "dependsOn": ["build"] },
      "test-coverage": { "dependsOn": ["build"] }
    }
  }
  ```
- `bundles/tower-app/turbo.json`（显式将 `@ipab/blueprint-editor#build`
  纳入前置构建依赖）：
  ```json
  {
    "extends": ["//"],
    "tasks": {
      "build": {
        "dependsOn": [
          "^build",
          "@ipab/blueprint-editor#build",
          "@ipab/open-note#build",
          "@ipab/uml-editor#build",
          "@ipab/weekly-draft-editor#build"
        ]
      },
      "test": { "dependsOn": ["build"] },
      "test-coverage": { "dependsOn": ["build"] }
    }
  }
  ```

#### 3. 示例 CAR 资产依赖链（`bundles/tower-app/scripts/lib/tasks.mjs`）

`tower-app` 构建样本套件时按如下有向无环图组装：

```text
@ipab/blueprint-editor#build ──► schemas/blueprint.json + dist/app.car ──┐
@ipab/open-note#build        ──► schemas/note.json + dist/app.car      ──┤
@ipab/uml-editor#build       ──► schemas/uml-studio.json + dist/...    ──┼──► tower-app/src/shared/samples.ts
@ipab/weekly-draft-editor    ──► schemas/contribution.json + dist/...  ──┘         │
                                                                                   ▼
   dist/samples/
   ├── blueprint-demo.car         （独立 3 层 Blueprint Content Bundle v1）
   ├── blueprint-reeval.car       （L3 Prompt 修订版 Blueprint Content Bundle v2）
   ├── l1-brief-note.car          （L1 Open Note v1）
   ├── l1-brief-note-v2.car       （L1 Open Note v2）
   ├── l2-architecture-uml.car    （L2 UML Studio）
   ├── l3-delivery-draft.car      （L3 Weekly Draft）
   ├── tower-hetero-demo.car      （v3 对称塔：内联 blueprint v1 + 3 层交付物 + apps/blueprint + apps/layers/*）
   └── tower-hetero-reeval.car    （v3 重估演练塔：内联 blueprint v1/v2 双槽位 + L1 v1/v2 双槽位 + Supervisor 重估建议）
```

#### 4. Vitest 与覆盖率门禁

- 两个包均通过 `vitest run --root . --config ../../vitest.config.ts`
  复用根配置，遵守全仓统一的 **90% 四项全局覆盖率阈值（branches / functions /
  lines / statements）**，不放宽门禁、不跳过源码文件。
- 仅入口引导 `src/server/main.ts` 与 `src/web/main.tsx`
  中不可在单元测试触发的顶层进程启动分支沿用现有 `/* c8 ignore start/stop */`
  惯例，其余核心逻辑（含序列化队列、拖拽阈值与遮罩、四象限定位算法、Keep-Alive 淘汰闸门、对称 Codec 与 Blueprint 物化）全部通过单元与组件测试覆盖。

#### 5. 文档同步清单

实现完成后同步更新以下直接相关文档：

- 根 `README.md`：在 Incubating Bundles 列表新增
  `[Blueprint Editor](bundles/blueprint-editor/README.md) (@ipab/blueprint-editor)`；
- `bundles/blueprint-editor/README.md`：说明 Blueprint
  Schema、独立打开与内嵌协议、构建产物与测试命令；
- `bundles/tower-app/README.md` 与
  `bundles/tower-app/DEPLOYMENT.md`：更新为 v3 对称 DAG 结构（`blueprint/meta.yaml`、`blueprint/bundles/`、`apps/blueprint/`、`apps/layers/<layerId>/`）、全屏悬浮胶囊 UX 与本地
  `local` Swarm 端到端验收步骤。
