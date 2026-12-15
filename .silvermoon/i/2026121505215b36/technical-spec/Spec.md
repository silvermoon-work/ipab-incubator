# 核心设计：CAS 自闭环内联的 Tower Project Bundle v2 结构定义

> 本文件聚焦回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为
> `[x]`（用户关注）的 4 个核心问题，并采纳用户关于
> **CAS 零拷贝内联自闭环完整性**
> 的关键架构拍板——将各层 **Deliverable Content Bundle** 以及用于查验/编辑它们的
> **App Bundle** 全部作为标准子 Bundle 硬链内联进 Tower Project Bundle 的单一
> Merkle DAG 中。其余 5 个工程协议与接入问题见
> [Supplemental.md](./Supplemental.md)。

---

## 用户关注的问题（调研结果与设计定型）

### 问题 1：Tower Project Bundle 的顶层目录与物理结构如何定义

#### 调研事实与第一性原理

1. **CAS（内容寻址存储）的第一性原理**：在 IPFS / UnixFS Merkle DAG 体系下，将子
   Bundle（Deliverable Content Bundle 及查验该层所用的 App Bundle）硬链内联进
   Tower Project Bundle：
   - **存储与同步代价近似为零**：相同内容的 block 在本机 IPAB Store 与 Swarm
     同步中全局去重共享；
   - **单根自闭环完整性**：Tower Project Bundle 的**单个 Root CID
     / 单个 CAR 文件**
     即完整封存了「蓝图规则 + 全部层交付物 + 查验各层所需的 App + 共识与血缘状态」，
     跨离线设备传递零外部依赖、零悬空指针、永久可复现（也延续了
     [craft-blueprint-design-essay.md](../../../../docs/craft-blueprint-design-essay.md)
     的核心原则）。
2. **源码核验（`@ipab/bundle@0.1.0-rc.14`、`@ipab/bundle-builder@0.1.0-rc.14`、`@ipab/cli@0.1.0-rc.24`）**：
   - `encodeBundleCar(tree, { imports })` 原生支持按 CID 零拷贝硬链任意子 Bundle
     子树（`bundles/craft-app` 已在生产构建中使用）；
   - `@ipab/bundle` 的 `openBundle` 允许子目录内完整存放标准 IPAB
     Bundle（含子目录的
     `.bundle.yaml`、`.bundle-type.yaml`、`.bundle-preview.yaml`），默认预算
     `2048` 文件 / `64 MiB` / `64` 层深；
   - 运行时通过 Layer 0 `context.get(towerCid, parentDir)` 列出的子目录条目
     `DirEntry.cid` **严格等于该内联子 Bundle 的独立标准 Root
     CID**，可直接原封不动传给
     `ipab.embed/v1`（`target` / `appCid`）与 `context.get(subBundleCid, ...)`！

#### 设计结论：三正交物理分片 + 双内联子 Bundle 槽位（`version: 2`）

升级 Tower Project Bundle 的精确 Schema 为
**`kind: "tower-project", version: 2`**（与
v1 内联字符串原型按精确 Schema CID 彻底隔离），顶层物理目录结构定型如下：

```text
<tower-project-bundle>/
├── .bundle.yaml                        # Manifest（entry: tower.json, type: .bundle-type.yaml, preview: .bundle-preview.yaml）
├── .bundle-type.yaml                   # 精确 Schema：schemas/tower-project.json（version: 2）
├── .bundle-preview.yaml                # Tower 项目自身的 Card Preview（展示项目名与当前共识进度摘要）
├── tower.json                          # [正交单元 1 · Project State] 共识落账、修订意见、重估评估、焦点上下文、蓝图变更审计
├── blueprint/
│   ├── blueprint.json                  # [正交单元 2 · Blueprint] 严格线性层序、期望精确 Schema CID、Prompt、三档共识水位、嵌入提示
│   └── apps/
│       └── <appSlot>/                  # [CAS 硬链内联 · App Bundle] 查验/编辑各层交付物所需的完整标准 IPAB App Bundle 子树
│           ├── .bundle.yaml
│           ├── .bundle-type.yaml
│           ├── app.json
│           └── resources/...
└── deliverables/
    └── <layerId>/
        ├── meta.json                   # [正交单元 3 · Deliverables 元信息] 指向当前活跃内联槽位、baseRefs、可选 Swarm targetUri、更新者
        └── bundles/
            └── <slot>/                 # [CAS 硬链内联 · Deliverable Bundle] 该层完整的标准 IPAB Content Bundle 子树
                ├── .bundle.yaml
                ├── .bundle-type.yaml
                ├── .bundle-preview.yaml
                └── ...
```

**关键结构不变量**：

- **App 归属 `blueprint/apps/`，实现方法论自带工具**：用于查验/编辑某一类型层的
  App Bundle 属于**塔型/方法论（Blueprint）**的组成部分（类似 Craft
  Blueprint 携带
  `viewer/`）。将 App 按 `<appSlot>`（默认取对应 Schema 语义短名或 Schema
  CID 前缀）硬链在
  `blueprint/apps/<appSlot>/` 下，使多个同类型层共享同一份槽位目录，且未来把整份
  Blueprint 复用到新项目时连验看工具一并自包含带走。
- **Deliverable 归属
  `deliverables/<layerId>/bundles/<slot>/`，彻底无损且防残留**：
  - 删除蓝图层仅更新 `blueprint/blueprint.json`，`deliverables/<layerId>/`
    整棵子树（含
    `meta.json` 和所有内联 `bundles/<slot>/`）完好留在 Tower
    DAG 中，历史产物永不丢失、永不悬空；
  - 采用内容槽位 `<slot>`（例如
    `rev-<shortHash>`）而非覆写单一固定目录，既天然规避当前
    `deriveBundle` 尚无“删除旧文件”语义导致的跨版本文件残留问题，又以零额外 CAS
    存储代价顺带保留了同层迭代历史快照。
- **自身携带 Card Preview**：`save()` 时调用 `@ipab/open-sdk@0.1.0-rc.6` 的
  `createCardPreviewPatch` 刷新根目录
  `.bundle-preview.yaml`（`layout: "compact"`），在
  IPAB Console / Swarm 卡片列表中直接显示共识进度摘要。

---

### 问题 2：各层交付物（Deliverables）与查验 App 在 Tower Bundle 中的承载与写回机制

#### 调研事实：静态构建 vs 运行期写回的精准能力边界

| 生命周期阶段                                  | 底层机制                                                       | CAS 自闭环内联实现方式                                                                                                                                                                                                                   |
| --------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **构建期 / 打包期**（示范塔、模板、CLI 打包） | `@ipab/bundle-builder` `encodeBundleCar(tree, { imports })`    | **100% 零拷贝 O(1) 硬链内联**：直接将各层 Deliverable Content Bundle CID 挂到 `deliverables/<layerId>/bundles/<slot>`，将各层所需 App Bundle CID 挂到 `blueprint/apps/<appSlot>`，单 CAR 完全自闭环。                                    |
| **读取 / 嵌入渲染期**                         | `context.get(towerCid, dir)` → `DirEntry.cid`                  | 直接读取内联目录的 `DirEntry.cid`，拿到**独立标准 Content Bundle CID（`D`）与独立标准 App Bundle CID（`A`）**，直接传给 `ipab.embed/v1` `open({ kind: "target", target: D, appCid: A })` 与 `context.get(D, ...)`，**无需子路径扩展**！  |
| **运行期保存（`OpenSession.save`）**          | `@ipab/cli@0.1.0-rc.24` `deriveBundle(inputCid, replacements)` | `deriveBundle` 自动通过 `output.link` 硬链保留所有未改动文件块（包括所有已有 `blueprint/apps/*` 与历史 `deliverables/*` 块！），且**允许写入子目录中的 `.bundle.yaml` 与全部文件**（仅禁止覆盖根 `.bundle.yaml` 和根 `manifest.type`）。 |

#### 设计结论：CAS 内联为主 + 槽位写回（兼顾 `rc.24` 即刻落地与上游 `{ cid }` 演进）

1. **`deliverables/<layerId>/meta.json` 契约**：
   ```ts
   export interface LayerDeliverableMeta {
     readonly kind: "tower-deliverable-meta";
     readonly version: 2;
     readonly layerId: string;
     /** 指向当前活跃的内联子 Bundle 槽位相对路径，如 "deliverables/l2-arch/bundles/s1" */
     readonly activeBundlePath?: string;
     /**
      * 当前生效的不可变 Content Bundle CID：
      * - 当 activeBundlePath 存在且内联完成时，权威 CID 由运行时读取 activeBundlePath 目录的 DirEntry.cid 确认；
      * - 仅在运行期尚未落盘或超大 Bundle 触发单次 deriveBundle 预算上限时，暂存外部 bundleCid 作显式降级标记。
      */
     readonly bundleCid: string;
     /** 标记当前生效版本是否已内联自闭环在 Tower DAG 中 */
     readonly inlined: boolean;
     /** 可选 Swarm 目标 URI（如 ipab://local/diagrams/order-checkout），仅作外部来源追踪或联动 CAS 写回 */
     readonly targetUri?: string;
     /** 可选 Swarm 别名或 URL */
     readonly swarm?: string;
     /** 可选展示标题（优先取运行时解析的 Bundle preview.title / manifest.title） */
     readonly title?: string;
     /** 产出本版交付物时，所依赖下层的不可变 bundleCid 映射：lowerLayerId -> bundleCid */
     readonly baseRefs: Record<string, string>;
     readonly updatedAt: string;
     readonly updatedBy: "director" | "supervisor" | "worker" | "embedded_app";
   }
   ```
2. **运行期写入新 Deliverable Bundle 时的自动内联写回（`rc.24` 即刻可用）**：
   - 当 Supervisor 通过 `put_deliverable({ layerId, bundleCid })`
     或嵌入式可写子 App
     保存产生新 `snapshot.confirmedCid` 时：
     - 服务端在 `save()` 阶段通过 `context.get(newCid)`
       递归枚举该子 Bundle 的全部文件（含
       `.bundle.yaml`、`.bundle-type.yaml`、`entry`、`.bundle-preview.yaml`、缩略图等）；
     - 若文件数与总字节数在当前 `deriveBundle`
       预算内（常规文档、UML、Bug、周报等交付物均仅数十 KiB
       ~ 数 MiB，轻松满足），自动将其完整写入新槽位目录
       `deliverables/<layerId>/bundles/<newSlot>/<relPath>`，并更新
       `meta.json` 的 `activeBundlePath` 与 `inlined: true`——**在
       `cli@0.1.0-rc.24` 下保存出的新版 Tower
       Bundle 当下即保持 100% 自闭环内联！**
     - 仅当某层交付物异常庞大超出单次 `deriveBundle` 预算时，才明确将
       `inlined: false`
       写入 `meta.json`
       并在 UI 亮出「外部引用（待硬链压实）」徽章，绝不静默伪造自闭环。
   - **上游演进路径**：待上游 `silvermoon-work/ipab` 为 `deriveBundle` 开放
     `{ cid: string }` 子树硬链条目（与 `IpabAppContext.put(path, { cid })`
     对齐）后，Tower
     的 `save()` 只需将展开文件字节替换为
     `{ [slotPath]: { cid: newCid } }`，即升级为真正的
     O(1) 零字节拷贝运行期硬链，且磁盘上的 Tower Bundle 结构与 Schema
     **零变更**！
3. **查验 App Bundle 的内联与解析优先级**：
   - 每个 `BlueprintLayer.embed` 可声明 `inlineAppSlot?: string`（对应
     `blueprint/apps/<appSlot>/`）；
   - 打开嵌入式子 App 时，App CID 解析顺序为：
     1. **优先**：内联槽位 `blueprint/apps/<inlineAppSlot>` 目录的真实
        `DirEntry.cid`（100% 离线自闭环，无需目标 Swarm 预注册任何绑定！）；
     2. **次选**：蓝图层显式声明的外部 `embed.appCid`；
     3. **兜底**：省略 `appCid`，交由当前 Swarm 的 `Schema -> App`
        默认绑定自动解析。
   - 运行期如未改动内联 App，`deriveBundle` 自动按原块 CID 硬链保留整个
     `blueprint/apps/`
     子树（零复制开销）；构建示范塔与模板塔时，通过 `encodeBundleCar` `imports`
     将
     `open-note`、`uml-editor`、`weekly-draft-editor` 的 App
     Bundle 一并零拷贝硬链进
     `blueprint/apps/`！

---

### 问题 3：Blueprint 层的开放类型契约、精确 Schema 校验与 Bundle Card Preview 消费

#### 调研事实

1. **精确 Schema CID 校验**：无论交付物来自内联槽位目录 `DirEntry.cid`
   还是外部 CID，
   Tower 服务端统一通过 `context.get(deliverableCid, ".bundle.yaml")` +
   `context.get(deliverableCid, manifest.type)` + `@ipab/bundle/data` 的
   `parseBundleManifest` / `parseBundleType` / `encodeSchema` 计算真实
   **`actualSchemaCid`**（与 `@ipab/open-sdk` 内部算法一致）。
2. **Card Preview 消费（结合用户补充建议）**：`@ipab/bundle@0.1.0-rc.14` 提供了
   `manifest.preview`（显式相对路径）与
   `BundlePreviewMetadata`（`title?`、`description?`、
   `layout?: "compact" | "large"`、`thumbnail?: { path, alt, width, height }`），支持
   PNG / JPEG / WebP / 静态 AVIF（经 `validateBundleThumbnailPath` +
   `detectSafeThumbnailMime` 校验魔数，默认上限 `512 KiB`）。

#### 设计结论

##### 1. `BlueprintLayer` v2 开放类型契约（`blueprint/blueprint.json`）

```ts
export interface LayerEmbedHints {
  /** 指向 blueprint/apps/<inlineAppSlot>/ 的内联 App 槽位名（优先使用，保证离线自闭环） */
  readonly inlineAppSlot?: string;
  /** 可选外部 App CID 覆盖（当未内联 App 时使用） */
  readonly appCid?: string;
  /** 可选默认子视图 URI（如 ui://ipab-uml/editor） */
  readonly viewUri?: string;
  /** 默认嵌入读写模式（默认 false，允许支持编辑的子 App 直接交互） */
  readonly defaultReadOnly?: boolean;
}

export interface BlueprintLayer {
  readonly id: string; // ^[a-z0-9][a-z0-9_-]{0,63}$
  readonly name: string; // 层名（如 "系统架构与交互设计"）
  /** 期望的精确 Schema CID（bafyrei...）；null 表示开放探索层（接受任意合法 IPAB Content Bundle） */
  readonly expectedSchemaCid: string | null;
  /** 人类可读类型标签（如 "Open Note v1"、"UML Studio"），仅用于展示，不参与合规校验 */
  readonly typeLabel: string;
  /** 本层 Prompt / Instructions（Supervisor 守塔依据） */
  readonly prompt: string;
  readonly consensusLevel: "supervisor" | "director" | "stakeholder";
  /** 可选嵌入式 App 渲染与内联槽位提示（修改不触发共识重估） */
  readonly embed?: LayerEmbedHints;
}
```

##### 2. 运行时检视快照（`DeliverableInspection`）与 Card Preview 三处复用

服务端为每个内联或引用的 `deliverableCid`（以及每个内联
`blueprint/apps/<appSlot>`）在内存中缓存只读检视结果（含
`reachable`、`inlined`、`inlineAppCid`、`actualSchemaCid`、`files`、`preview`），并在 Tower
UI 的三处核心位置发挥 `BundlePreviewMetadata` 的价值：

1. **左栏倒塔脊柱卡片**：展示每层交付物自带的 `preview` 缩略图（如有）与摘要 +
   「自闭环内联」/「外部引用」状态标记，Director 无需启动所有子 App 即可 3 秒全景观塔；
2. **底部「历史 / 未归属产物」抽屉**：直接呈现被删层的内联历史 Bundle 缩略图与标题，一键挂回；
3. **右栏交付物面（加载态 / 降级态）**：在嵌入式子 App 启动前或遇到无绑定 App /
   headless /
   宿主 CSP 限制时，展示该 Bundle 的高清 Card
   Preview 大卡片（含缩略图、精确 Schema CID、内联 App
   CID、文件清单与独立打开指引）。

---

### 问题 4：基于不可变 Bundle CID 的 `base` 血缘、共识落账与未归属历史模型

#### 设计结论

1. **权威 CID 解析**：加载 Tower Bundle 时，若某层 `meta.json` 声明了
   `activeBundlePath`，服务端通过 `context.get` 读取该内联目录的真实
   `DirEntry.cid`
   作为该层权威 `deliverableCid`（校验与 `meta.bundleCid`
   一致性，若目录不可达则标异常）。
2. **Prompt 哈希范围收敛**：`hashLayerPrompt(layer)` 仅对
   `{ expectedSchemaCid, prompt: layer.prompt.trim() }` 做 canonical
   SHA-256。修改
   `name`、`typeLabel` 或 `embed`（如换一个查验 Viewer
   App）**绝不误触共识重估**。
3. **`ConsensusRecord` v2（`tower.json` 的 `state.consensus[layerId]`）**：
   ```ts
   export interface ConsensusRecord {
     readonly achievedLevel: "supervisor" | "director" | "stakeholder";
     /** 达成共识时确认的不可变 Deliverable Bundle CID */
     readonly deliverableCid: string;
     /** 达成共识时校验通过的精确 Schema CID */
     readonly schemaCid: string;
     readonly promptHash: string;
     readonly promptSnapshot: string;
     /** 达成共识时各下层的不可变 deliverableCid 快照：lowerLayerId -> deliverableCid */
     readonly baseSnapshots: Record<string, string>;
     readonly confirmedAt: string;
     readonly confirmedBy:
       "supervisor" | "director" | "director_proxy_stakeholder";
     readonly note?: string;
   }
   ```
4. **四项前置条件纯函数归约（`reduceTowerState(model, inspections)`）**：
   - **条件 1 · 内容存在且可达**：无交付物 →
     `missing`；`inspection.reachable === false` →
     `invalid`（`bundle_unreachable`）；
   - **条件 2
     · 精确 Schema 合规**：`expectedSchemaCid !== null && actualSchemaCid !== expectedSchemaCid`
     → `invalid`（`type_mismatch`，禁止确认共识）；
   - **条件 3 · 前提未失效（重估信号）**：`prompt_changed`（附 Prompt
     Diff）、`base_changed`（任意下层
     `deliverableCid`
     变化或下层被删）、`revision_requested`（开放修订意见，使用通用可选
     `anchor?: string`）→ `needs_reevaluation`；
   - **条件 4 · 向下闭合共识水位**：`deliverableCid` 匹配且达成水位 ≥ 目标水位 →
     `consensus`，否则 → `awaiting_consensus`。
5. **未归属历史产物（`orphanedDeliverables`）**：删层后原
   `deliverables/<layerId>/`（含完整内联子 Bundle）完整留存在 Tower
   DAG 内，展示其
   Card Preview，一键挂回时自动按其 `actualSchemaCid` 填充新层规则并复用匹配的
   `blueprint/apps/` 内联 App 槽位。
