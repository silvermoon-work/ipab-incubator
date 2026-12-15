# 核心设计：Tower Project Bundle v2 结构定义与正交状态模型

> 本文件聚焦回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为
> `[x]`（用户关注）的 4 个核心问题——确立基于 IPAB Embedded App Session 与 Card
> Preview 的 **Tower Project Bundle v2**
> 完整结构定义。其余 5 个工程协议与接入问题见
> [Supplemental.md](./Supplemental.md)。

---

## 用户关注的问题（调研结果与设计定型）

### 问题 1：Tower Project Bundle 的顶层目录与物理结构如何定义

#### 调研事实

1. **概念基线**：[tower-of-consensus-design.md](../../../../docs/tower-of-consensus-design.md)
   第五节明确要求将 **Blueprint（期望塔型）**、**Deliverables（各层实际产物）**
   与
   **Project State（共识落账与层间 `base` 引用）**
   解耦为相互正交的单元，使 Blueprint
   与交付内容能独立、无损演进，删除层时不丢失历史产物。
2. **Open SDK 增量持久化机制**：`@ipab/cli@0.1.0-rc.24` 的
   `deriveBundle(inputCid, replacements, { previewPath? })` 会自动保留未出现在
   `replacements`
   中的原始文件块硬链（按内容寻址去重），仅把本次变更的文件字节写成新块，并允许通过
   `options.previewPath` 在保存时同步维护 `.bundle.yaml` 中的 `preview`
   卡片声明。
3. **版本隔离**：IPAB Open SDK 严格按精确 Schema
   CID 路由 App，不做隐式迁移。旧版
   v1（`kind: "tower-project", version: 1`）是内联字符串交付物原型，v2 升级为开放式
   IPAB Content Bundle 引用结构。

#### 设计结论：三正交物理分片 + Card Preview（`version: 2`）

升级 Tower Project Bundle 的精确 Schema 为
**`kind: "tower-project", version: 2`**，物理目录结构定型如下：

```text
<tower-project-bundle>/
├── .bundle.yaml              # Bundle Manifest（title, description, entry: tower.json, type: .bundle-type.yaml, preview: .bundle-preview.yaml）
├── .bundle-type.yaml         # 精确 Schema：schemas/tower-project.json（version: 2）
├── .bundle-preview.yaml      # Tower 项目自身的 Card Preview（展示项目名与当前共识进度摘要，如 "2/3 已共识 · 1 层待重估"）
├── tower.json                # [正交单元 1 · Project State] 项目元信息、共识落账、修订意见、重估评估、焦点上下文、蓝图变更审计
├── blueprint/
│   └── blueprint.json        # [正交单元 2 · Blueprint] 严格线性层序、期望精确 Schema CID、Prompt、三档共识水位、可选嵌入提示
└── deliverables/
    └── <layerId>/
        └── ref.json          # [正交单元 3 · Deliverables 索引] 该层绑定的标准 IPAB Content Bundle 引用（删层自动保留）
```

**关键结构不变量**：

- **物理三正交**：`tower.json`、`blueprint/blueprint.json` 与每个
  `deliverables/<layerId>/ref.json`
  各自独立成文件；仅改某层交付物或仅确认某层共识时，其余未改动文件在 UnixFS
  DAG 层保持原块 CID 硬链不变。
- **删层无损**：删除蓝图层只更新 `blueprint/blueprint.json`，绝不删除
  `deliverables/<layerId>/ref.json`；Codec `load()` 扫描所有
  `deliverables/<layerId>/ref.json`，State
  Reducer 自动将不在当前蓝图层列表中的条目归入 `orphanedDeliverables`。
- **自身携带 Card Preview**：Tower Codec 在 `save()` 时使用
  `@ipab/open-sdk@0.1.0-rc.6`
  的 `createCardPreviewPatch` 自动刷新
  `.bundle-preview.yaml`（`layout: "compact"`，摘要包含当前共识层数与待重估层数），让 Tower
  Project Bundle 自身在 IPAB Console /
  Swarm 卡片列表中也具备清晰可读的状态预览。

---

### 问题 2：各层交付物（Deliverables）在 Tower Bundle 中的承载形态

#### 调研事实（来自 `@ipab/cli@0.1.0-rc.24` 与 `@ipab/open-sdk@0.1.0-rc.6` 源码实测）

我们对比了三种候选承载形态与 IPAB 底层协议的实际约束：

| 候选形态                                                         | 与 `deriveBundle` 兼容性                                                                             | 与 `ipab.embed/v1` 兼容性                                                                                 | 子 App 编辑保存回流                                                            | 独立复用 / 分享给 Stakeholder                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| **A. 仅内联文件字节**（v1 模式）                                 | 支持，但受 64 MiB / 4096 文件限制                                                                    | **不支持**（嵌入需要独立可寻址 Bundle）                                                                   | 需 Tower 自己实现全部领域编辑器                                                | 差（耦合在 Tower 内部）                                                                 |
| **B. 在 Tower DAG 内硬链子 Bundle 目录树**（Craft 模式）         | **不支持**：`deriveBundle` 仅接受 `Record<string, Uint8Array>` 文件字节替换，无法按 CID 硬链子目录树 | **不支持**：`EmbedSessionTargetSpec.target` 仅接受独立 Bundle CID 或 `ipab://` URI，**不接受 CID 子路径** | 差（每次子 App 保存都需整棵拷贝子 Bundle 全部文件字节）                        | 需二次解包                                                                              |
| **C. 标准 IPAB Content Bundle 外部引用（CID + 可选 Swarm URI）** | **原生契合**：每层 `ref.json` 仅数百字节，`deriveBundle` 毫秒级保存                                  | **原生契合**：`bundleCid` / `targetUri` 直接作为 `EmbedSessionTargetRequest.target` 传入                  | **原生契合**：子 App `save` 产出的 `snapshot.confirmedCid` 直接写回 `ref.json` | **一等公民**：每层交付物本来就是标准独立 IPAB Bundle，可直接单独 `ipab open` 或发给甲方 |

#### 设计结论：采用「不可变 Bundle CID 为主 + 可选 Swarm Target URI」的一等引用模型

每层交付物存储在 `deliverables/<layerId>/ref.json` 中，结构定型如下：

```ts
export interface LayerDeliverableRef {
  readonly kind: "tower-deliverable-ref";
  readonly version: 2;
  readonly layerId: string;
  /** 权威不可变 Content Bundle CID（bafy...），作为本层交付物与 base 血缘的唯一真相标识 */
  readonly bundleCid: string;
  /** 可选 Swarm 目标 URI（如 ipab://local/diagrams/order-checkout）；提供时可支持子 App CAS 写回同一 Swarm 路径 */
  readonly targetUri?: string;
  /** 可选 Swarm 别名或 URL，用于解析 Schema -> App 默认绑定 */
  readonly swarm?: string;
  /** 可选缓存展示标题（展示时优先使用运行时读取的 Bundle preview.title / manifest.title） */
  readonly title?: string;
  /** 产出本版交付物时，所依赖下层的不可变 bundleCid 映射：lowerLayerId -> bundleCid */
  readonly baseRefs: Record<string, string>;
  readonly updatedAt: string;
  readonly updatedBy: "director" | "supervisor" | "worker" | "embedded_app";
}
```

**核心语义约定**：

1. **`bundleCid` 是不可变真相源，不是纯路径指针**：即使同时记录了
   `targetUri`（方便展示来源或在编辑时 CAS 写回 Swarm 路径），State
   Reducing 和共识绑定始终锚定在具体的不可变 `bundleCid`
   上，杜绝远程名称漂移导致静默破坏历史共识。
2. **关于离线可移植性**：只要相关交付物 Bundle 位于本机 IPAB
   Store 或已同步的 Swarm 中，按 `bundleCid`
   内容寻址即可完全离线加载、检视与嵌入渲染；若后续需要跨断网机器一键打包整座塔及所有引用交付物，可在 CLI/导出层按
   `deliverables/*/ref.json` 收集全部 `bundleCid`
   导出多根 CAR 包，不污染日常编辑态的 Project Bundle 结构。

---

### 问题 3：Blueprint 层的开放类型契约、精确 Schema 校验与 Bundle Card Preview 消费

#### 调研事实

1. **运行时读取外部 Bundle 真实 Schema CID**：在 Open App 进程中，通过 Layer 0
   `context.get(targetCid, ".bundle.yaml")` →
   `parseBundleManifest(bytes)`（`@ipab/bundle/data`）读取
   `manifest.type`，再通过 `context.get(targetCid, manifest.type)` →
   `parseBundleType(bytes)` →
   `(await encodeSchema(type)).cid.toString()`，即可独立、权威地计算出任意交付物 Bundle 的**精确 Schema
   CID**（与 `@ipab/open-sdk` 内部 `createHostStorage` 算法完全一致）。
2. **运行时读取外部 Bundle Card
   Preview（响应用户补充建议）**：`@ipab/bundle@0.1.0-rc.14`
   正式引入了 `manifest.preview`（显式相对路径，无隐式默认名）和
   `BundlePreviewMetadata`：
   - 字段：`title?`（≤200 字）、`description?`（≤1000 字）、`layout?: "compact" | "large"`、
     `thumbnail?: { path, alt, width, height }`；
   - 缩略图安全限制：`ALLOWED_THUMBNAIL_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/avif"]`（仅静态 AVIF），由
     `validateBundleThumbnailPath` + `detectSafeThumbnailMime`
     强校验魔数与路径，默认单图读取预算
     `512 KiB`（`PREVIEW_THUMBNAIL_DEFAULT_BYTES`），预览清单默认
     `16 KiB`（`PREVIEW_MANIFEST_DEFAULT_BYTES`）。
   - 仓库中 `@ipab/uml-editor` 已经通过 `createCardPreviewPatch` 产出真实的
     `.bundle-preview.yaml` + `preview/thumbnail.png` 缩略图。

#### 设计结论

##### 1. `BlueprintLayer` v2 开放类型契约（`blueprint/blueprint.json`）

```ts
export interface LayerEmbedHints {
  /** 可选显式 App CID 覆盖；省略时按 Swarm 的 Schema -> App 默认绑定自动解析 */
  readonly appCid?: string;
  /** 可选默认打开的子视图 URI（如 ui://ipab-uml/editor） */
  readonly viewUri?: string;
  /** 嵌入式打开时的默认读写模式；未填时默认为 false（允许在支持编辑的子 App 中直接交互） */
  readonly defaultReadOnly?: boolean;
}

export interface BlueprintLayer {
  readonly id: string; // ^[a-z0-9][a-z0-9_-]{0,63}$
  readonly name: string; // 层名（如 "架构状态与时序图"）
  /** 期望的精确 Schema CID（bafyrei...）；null 表示开放探索层（接受任意合法 IPAB Content Bundle） */
  readonly expectedSchemaCid: string | null;
  /** 人类可读类型标签（如 "Open Note v1"、"UML Studio"），仅用于 UI 展示，不参与合规校验 */
  readonly typeLabel: string;
  /** 本层 Prompt / Instructions（Supervisor 守塔依据） */
  readonly prompt: string;
  readonly consensusLevel: "supervisor" | "director" | "stakeholder";
  /** 可选嵌入式 App 渲染提示（修改不触发共识重估） */
  readonly embed?: LayerEmbedHints;
}
```

##### 2. 运行时 Bundle 检视快照（`DeliverableInspection`，内存态，不写死进磁盘）

服务端为每个引用的 `bundleCid`（含主线层和未归属历史层）按 `bundleCid`
不可变缓存一份只读检视结果：

```ts
export interface DeliverablePreviewCard {
  readonly title: string;
  readonly description: string;
  readonly layout: "compact" | "large";
  readonly thumbnail?: {
    readonly mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/avif";
    readonly dataUrl: string; // 经 detectSafeThumbnailMime 与体积上限校验后的安全 data URL
    readonly alt: string;
    readonly width: number | null;
    readonly height: number | null;
  };
}

export interface DeliverableInspection {
  readonly bundleCid: string;
  readonly reachable: boolean;
  readonly error?: string;
  readonly manifestTitle?: string;
  readonly manifestDescription?: string;
  readonly entryPath?: string;
  readonly actualSchemaCid?: string;
  readonly contentType?: string;
  readonly files?: readonly string[];
  readonly preview?: DeliverablePreviewCard;
}
```

##### 3. Card Preview 在 Tower UI 中的三处高价值复用

1. **左栏倒塔脊柱卡片**：为已挂载交付物的层展示紧凑的 `preview`
   缩略图（如有）与标题摘要，Director 无需逐个启动所有子 App 即可 3 秒扫清整座塔的视觉全貌；
2. **底部「历史 / 未归属产物」抽屉**：展示被删层的旧 Bundle `preview`
   卡片与缩略图，一眼辨认历史版本；
3. **嵌入加载态 / 降级态**：当子 App 正在启动、未绑定 App、为 headless 或受宿主 CSP 限制时，右栏交付物面立刻渲染该 Bundle 的高清
   `preview` 大卡片（标题、描述、缩略图、Schema
   CID、文件清单与独立打开指引），彻底消除空白等待和降级尴尬。

---

### 问题 4：基于不可变 Bundle CID 的 `base` 血缘、共识落账与未归属历史模型

#### 设计结论

由于每层交付物本身已是不可变内容寻址的 IPAB Content Bundle（自带
`bundleCid`），State 与 Reducer 模型比 v1 更简洁且权威：

1. **Prompt 哈希范围收敛**：
   `hashLayerPrompt(layer)` 仅对
   `{ expectedSchemaCid, prompt: layer.prompt.trim() }`
   做 canonical SHA-256。修改 `name`、`typeLabel` 或 `embed`
   渲染提示**不会误触共识重估**；修改 `expectedSchemaCid` 或 `prompt`
   才会触发精确重估。
2. **`ConsensusRecord` v2（`tower.json` 的 `state.consensus[layerId]`）**：
   ```ts
   export interface ConsensusRecord {
     readonly achievedLevel: "supervisor" | "director" | "stakeholder";
     /** 达成共识时确认的交付物 Bundle CID（取代 v1 的 deliverableHash） */
     readonly deliverableCid: string;
     /** 达成共识时校验通过的精确 Schema CID */
     readonly schemaCid: string;
     readonly promptHash: string;
     readonly promptSnapshot: string;
     /** 达成共识时各下层的不可变 bundleCid 快照：lowerLayerId -> bundleCid */
     readonly baseSnapshots: Record<string, string>;
     readonly confirmedAt: string;
     readonly confirmedBy:
       "supervisor" | "director" | "director_proxy_stakeholder";
     readonly note?: string;
   }
   ```
3. **四项前置条件的纯函数 State
   Reducing（`reduceTowerState(model, inspections)`）**：
   自上而下（按倒塔层序 `L1 → Ln`）逐层求值：
   - **条件 1 · 内容存在且可达**：无 `deliverables[layerId]` →
     `missing`（`missing_content`）；若 `inspection.reachable === false` →
     `invalid`（`bundle_unreachable`，显示无法解析的 CID 与原因，禁止确认共识）。
   - **条件 2 · 精确 Schema 合规**：当 `layer.expectedSchemaCid !== null` 且
     `inspection.actualSchemaCid !== layer.expectedSchemaCid` →
     `invalid`（`type_mismatch`，同时展示蓝图期望 Schema CID 与产物实际 Schema
     CID，禁止确认共识）。
   - **条件 3 · 前提未失效（重估信号）**：
     - `prompt_changed`：`consensus.promptHash !== currentPromptHash`（附
       `promptDiff: { previous, current }`）；
     - `base_changed`：任意下层 `i < layerIndex` 的当前 `bundleCid` 缺失或与
       `consensus.baseSnapshots[lower.id]`（或未共识时与
       `ref.baseRefs[lower.id]`）不一致，或记录中存在已被删除的下层 ID；
     - `revision_requested`：存在未解决的
       `state.feedback`（v2 移除 v1 的 Slides 专属 `slideIndex`
       字段，改为通用可选 `anchor?: string` 上下文锚点）。
       命中任意一项 →
       `needs_reevaluation`（允许 Director 查看评估后直接重确认或等待修订）。
   - **条件 4 · 向下闭合共识水位**：当
     `consensus.deliverableCid === ref.bundleCid` 且
     `CONSENSUS_RANK[consensus.achievedLevel] >= CONSENSUS_RANK[layer.consensusLevel]`
     → `consensus`；否则 →
     `awaiting_consensus`（若仅调高共识水位，前提与内容均有效，无需重做，仅需补确认）。
4. **未归属历史产物（`orphanedDeliverables`）与一键挂回**：
   - 所有 `layerId` 不在 `blueprint.layers` 中的 `deliverables[layerId]`
     均保留在 `orphanedDeliverables`，并关联各自的 `DeliverableInspection`（含
     `actualSchemaCid` 与 `preview` 卡片）；
   - Director 点击「作为新层挂回塔尾」时，系统自动以该历史 Bundle 的
     `actualSchemaCid` 作为新层的 `expectedSchemaCid`、以
     `preview.title ?? manifestTitle` 作为默认层名，实现零摩擦无损恢复。
