# 核心设计：CAS 自闭环内联与单层档案袋的 Tower Project Bundle v2 结构定义

> 本文件聚焦回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为
> `[x]`（用户关注）的 4 个核心问题，完整采纳用户关于
> **CAS 零拷贝双内联（Deliverable Bundle + 查验 App Bundle）**、
> **单层档案袋（`deliverables/<layerId>/meta.yaml`
> 承载只追加 `consensusEvents[]` 共识事件历史）** 以及
> **全 YAML 统一格式** 的架构拍板。其余 5
> 个工程协议与接入问题见 [Supplemental.md](./Supplemental.md)。

---

## 用户关注的问题（调研结果与设计定型）

### 问题 1：Tower Project Bundle 的顶层目录与物理结构如何定义

#### 调研事实与第一性原理

1. **CAS（内容寻址存储）的第一性原理**：在 IPFS / UnixFS Merkle
   DAG 体系下，将各层
   **Deliverable Content Bundle** 以及查验/编辑该层所用的 **App Bundle**
   全部硬链内联进 Tower Project Bundle：
   - **存储与同步代价近似为零**：相同内容的 block 在本机 IPAB Store 与 Swarm
     同步中全局去重共享；
   - **单根自闭环完整性**：Tower Project Bundle 的**单个 Root CID
     / 单个 CAR 文件**
     即完整封存了「蓝图规则 + 全部层交付物 + 查验各层所需的 App + 每层共识事件史」，
     跨离线设备传递零外部依赖、零悬空指针、永久可复现。
2. **源码核验（`@ipab/bundle@0.1.0-rc.15`、`@ipab/bundle-builder@0.1.0-rc.15`、`@ipab/cli@0.1.0-rc.25`）**：
   - `encodeBundleCar(tree, { imports })` 原生支持按 CID 零拷贝硬链任意子 Bundle
     子树；
   - `@ipab/bundle` 允许子目录内完整存放标准 IPAB Bundle（含子目录的
     `.bundle.yaml`、`.bundle-type.yaml`、`.bundle-preview.yaml`），默认预算
     `2048` 文件 / `64 MiB` / `64` 层深；
   - 运行时通过 Layer 0 `context.get(towerCid, parentDir)` 列出的子目录条目
     `DirEntry.cid` **严格等于该内联子 Bundle 的独立标准 Root
     CID**，可直接原封不动传给
     `ipab.embed/v1`（`target` / `appCid`）与 `context.get(subBundleCid, ...)`。

#### 设计结论：全 YAML 统一格式 + 三正交物理分片 + 单层自包含档案袋（`version: 2`）

升级 Tower Project Bundle 的精确 Schema 为
**`kind: "tower-project", version: 2`（`contentType: "application/yaml"`）**（与
v1 内联字符串原型按精确 Schema CID 彻底隔离），与 IPAB 标准的
`.bundle.yaml`、`.bundle-type.yaml`、`.bundle-preview.yaml` 保持 **100%
全 YAML 一致**（特别是 `blueprint.yaml` 中的多行 Prompt 采用 YAML
块字面量 `|`，人类审阅体验大幅优于 JSON 转义串）。顶层物理目录结构定型如下：

```text
<tower-project-bundle>/
├── .bundle.yaml                        # Manifest（entry: tower.yaml, type: .bundle-type.yaml, preview: .bundle-preview.yaml）
├── .bundle-type.yaml                   # 精确 Schema：schemas/tower-project.json（contentType: application/yaml, version: 2）
├── .bundle-preview.yaml                # Tower 项目自身的 Card Preview（展示项目名与当前共识进度摘要）
├── tower.yaml                          # [全局项目入口] 项目元信息（title/description）、blueprintPath、全局 focus 上下文、最近蓝图变更审计
├── blueprint/
│   ├── blueprint.yaml                  # [Blueprint] 严格线性层序、期望精确 Schema CID、多行 Prompt、三档共识水位、嵌入提示
│   └── apps/
│       └── <layerId>/                  # [CAS 硬链内联 · App Bundle] 按层标识 1:1 约定命名，CAS 自动去重，完整标准 IPAB App Bundle 子树
│           ├── .bundle.yaml
│           ├── .bundle-type.yaml
│           ├── app.json
│           └── resources/...
└── deliverables/
    └── <layerId>/                      # [单层自包含档案袋] 删层时整袋完好封存！
        ├── meta.yaml                   # 该层档案卡：activeBundlePath、baseRefs、只追加 consensusEvents[]、feedback[]、evaluation
        └── bundles/
            └── v<NNNN>-<YYYYMMDD>-<HHMMSS>z/  # [CAS 硬链内联 · Deliverable Bundle] 顺序+UTC时间戳命名（如 v0001-20261215-063000z）
                ├── .bundle.yaml
                ├── .bundle-type.yaml
                ├── .bundle-preview.yaml
                └── ...
```

**关键结构不变量**：

- **全 YAML 格式统一**：Tower 自身所有数据文件（`tower.yaml`、`blueprint/blueprint.yaml`、`deliverables/<layerId>/meta.yaml`）统一采用 UTF-8
  YAML（由 `@ipab/bundle/data` 的 `parseData(bytes, "application/yaml")`
  解析校验），与 Bundle 协议文件保持一致；仅构建期的 JSON
  Schema 源码（`schemas/tower-project.json`）与 `@ipab/cli` 生成的
  `resources/ipab-capabilities.v1.json` 遵循上游工具既有格式。
- **`tower.yaml`
  极简全局化**：只保留项目全局元信息（`title`、`description`）、`blueprintPath`、当前人机协同的全局
  `focus` 上下文与 `lastBlueprintChange` 审计记录，不再堆积各层细节状态。
- **App 归属 `blueprint/apps/<layerId>/`，约定优于配置 +
  CAS 自动去重**：每个层对应的查验 App 直接按 `<layerId>` 挂在
  `blueprint/apps/<layerId>/` 下，与 `deliverables/<layerId>/`
  1:1 对称；即使多层使用同一个 App，底层 UnixFS
  DAG 也会按内容寻址自动归并共享同一份 Root
  CID 与 block，零存储冗余，同时每层可独立升级或切换 Viewer/Editor 互不误伤；未来跨项目复用 Blueprint 时连验看工具一并自包含带走。
- **单层档案袋局部化 + 删层整袋封存**：
  - 对单层写入新交付物、追加共识事件、留修订意见或提交重估建议，**只触碰该层
    `deliverables/<layerId>/` 目录**，其余层与 `blueprint/apps/`、`tower.yaml`
    在 UnixFS DAG 中零改动、全硬链复用；
  - 删除蓝图层仅更新 `blueprint/blueprint.yaml`，`deliverables/<layerId>/`
    整袋（含内联子 Bundle 与全部历史 `consensusEvents[]`）完好保留在 Tower
    DAG 中，永不丢失、永不悬空，一键挂回时连历史共识脉络一并恢复。
- **自身携带 Card Preview**：`save()` 时通过 `@ipab/open-sdk@0.1.0-rc.7` 的
  `createCardPreviewPatch` 刷新根目录
  `.bundle-preview.yaml`（`layout: "compact"`），在 IPAB Console /
  Swarm 卡片中展示共识进度摘要。

---

### 问题 2：各层交付物（Deliverables）与查验 App 在 Tower Bundle 中的承载与写回机制

#### 静态构建 vs 运行期写回的精准能力边界

| 生命周期阶段                                  | 底层机制                                                       | CAS 自闭环内联实现方式                                                                                                                                                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **构建期 / 打包期**（示范塔、模板、CLI 打包） | `@ipab/bundle-builder` `encodeBundleCar(tree, { imports })`    | **100% 零拷贝 O(1) 硬链内联**：直接将各层 Deliverable Content Bundle CID 挂到 `deliverables/<layerId>/bundles/<versionSlot>`，将各层所需 App Bundle CID 挂到 `blueprint/apps/<layerId>`（同 App 多层挂接自动按 CID 归并），单 CAR 完全自闭环。 |
| **读取 / 嵌入渲染期**                         | `context.get(towerCid, dir)` → `DirEntry.cid`                  | 读取内联目录的 `DirEntry.cid`，拿到**独立标准 Content Bundle CID（`D`）与独立标准 App Bundle CID（`A`）**，直接传给 `ipab.embed/v1` `open({ kind: "target", target: D, appCid: A })` 与 `context.get(D, ...)`，无需子路径。                    |
| **运行期保存（`OpenSession.save`）**          | `@ipab/cli@0.1.0-rc.25` `deriveBundle(inputCid, replacements)` | `deriveBundle` 自动硬链保留所有未改动块（含所有 `blueprint/apps/*` 与历史槽位），且允许写入子目录中的 `.bundle.yaml` 与全部文件（仅禁止覆盖根 `.bundle.yaml` 与根 `manifest.type`）。                                                          |

#### 槽位命名与路径关联规范

1. **Deliverable 版本槽位（顺序 + UTC 时间戳）**：
   - 命名格式：`v<4位零填充递增序号>-<YYYYMMDD>-<HHMMSS>z`（正则
     `^v\d{4}-\d{8}-\d{6}z$`，例如 `v0001-20261215-063000z`、
     `v0002-20261215-071542z`）；
   - 生成规则：扫描 `deliverables/<layerId>/bundles/`
     下既有合法槽位目录，取最大序号
     `+ 1`（首个版本为 `v0001`），拼接当前 UTC 时间戳；
   - 优势：天然字典序即演进时间序、无冒号跨平台安全路径、同秒连续保存由递增序号保证零碰撞；
   - 关联方式：`deliverables/<layerId>/meta.yaml` 通过 Bundle 根相对路径
     `activeBundlePath`（如
     `"deliverables/l2-arch/bundles/v0002-20261215-071542z"`）指向当前活跃版本，且
     `consensusEvents[]` 同时记录可读的 `bundleSlot` 与权威的不可变
     `deliverableCid`。
2. **App 槽位（按 `<layerId>` 约定 1:1 对应 + CAS 自动归并）**：
   - 命名格式：直接使用对应蓝图层的 `<layerId>`（即
     `blueprint/apps/<layerId>/`，如 `blueprint/apps/idea-brief/`、
     `blueprint/apps/architecture-uml/`）；
   - 关联方式：**约定优于配置，无需在 `blueprint.yaml`
     中重复维护映射字段**——运行时检查
     `blueprint/apps/<layerId>/` 是否存在，存在即取该目录的真实 `DirEntry.cid`
     作为该层内联 App CID；
   - CAS 去重与解耦收益：即使多个层使用相同 App Bundle，Merkle DAG
     中各层目录条目指向的都是同一个 App Root
     CID（零冗余存储与同步），同时单层独立切换
     Viewer/Editor 或升级版本完全互不干扰。

#### 设计结论：内容槽位内联写回 + App 解析三级优先级

1. **运行期写入新 Deliverable Bundle 自动内联（`rc.25` 即刻自闭环）**：
   - 当 Supervisor 通过 `put_deliverable({ layerId, bundleCid })`
     或嵌入式可写子 App 保存产出新 `snapshot.confirmedCid` 时，Tower Codec 在
     `save()` 阶段生成下一个顺序+时间戳槽位名（如
     `v0002-20261215-071542z`），通过
     `context.get(newCid)` 读取新子 Bundle 全部文件，写入
     `deliverables/<layerId>/bundles/<newSlot>/<relPath>`，并更新
     `deliverables/<layerId>/meta.yaml` 的 `activeBundlePath`、`bundleCid` 与
     `inlined: true`；
   - 采用新槽位目录既彻底规避当前 `deriveBundle`
     无删除语义导致的旧文件残留，又在 CAS 中零冗余保留了同层不可变历史版本；
   - 仅当某层产物异常庞大超出单次 `deriveBundle` 预算（64 MiB /
     2048 文件）时，显式写入 `inlined: false`
     并在 UI 标出「外部引用（待硬链压实）」提示。
   - **上游演进**：待上游 `silvermoon-work/ipab` 为 `deriveBundle` 增加
     `{ cid: string }` 子树硬链条目后，`save()`
     只需替换为 O(1) 硬链写回，磁盘结构与 Schema 零变更。
2. **查验 App 解析优先级**：
   1. **优先**：按约定读取 `blueprint/apps/<layerId>/` 目录的真实
      `DirEntry.cid`（离线自闭环，无需目标 Swarm 预绑定）；
   2. **次选**：蓝图层显式外部 `embed.appCid`；
   3. **兜底**：省略 `appCid`，回退至当前 Swarm 的 `Schema -> App` 默认绑定。

---

### 问题 3：Blueprint 层的开放类型契约、精确 Schema 校验与 Bundle Card Preview 消费

#### `BlueprintLayer` v2 开放类型契约（`blueprint/blueprint.yaml`）

```ts
export interface LayerEmbedHints {
  /** 可选外部 App CID 覆盖（当 blueprint/apps/<layerId>/ 未内联 App 时使用） */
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

#### 运行时精确 Schema 校验与 Card Preview 三处复用

- 服务端统一通过 `context.get(deliverableCid, ".bundle.yaml")` +
  `context.get(deliverableCid, manifest.type)` + `@ipab/bundle/data` 计算权威
  **`actualSchemaCid`**，同时读取
  `manifest.preview`（`BundlePreviewMetadata`）及经
  `validateBundleThumbnailPath` + `detectSafeThumbnailMime`
  校验的静态缩略图（PNG / JPEG / WebP / 静态 AVIF，默认 ≤ 512 KiB）。
- **Card Preview 在 Tower UI 中的三处复用**：
  1. **左栏倒塔脊柱卡片**：展示每层交付物自带的缩略图、摘要与「自闭环内联」标记，无需全量拉起子 App 即可 3 秒全景观塔；
  2. **底部「历史 / 未归属产物」抽屉**：直接呈现被删层的内联历史 Bundle 预览卡与过往共识次数；
  3. **右栏交付物面（加载态 / 降级态）**：在子 App 启动中或遇到无绑定 App /
     headless / CSP 限制时，呈现高清 Card Preview 大卡片、精确 Schema
     CID、内联 App CID、文件清单与独立打开指引。

---

### 问题 4：单层档案卡 `meta.yaml`、只追加共识事件流 `consensusEvents[]` 与 State Reducing

#### 1. `deliverables/<layerId>/meta.yaml` 完整契约（单层档案卡）

```ts
export interface ConsensusEvent {
  /** 严格 UTC ISO-8601 时间戳：什么时间达成的共识 */
  readonly at: string;
  /** 针对本层的哪一版交付物（不可变 Deliverable Content Bundle CID） */
  readonly deliverableCid: string;
  /** 可选人类可读版本槽位名（如 "v0001-20261215-063000z"），便于与目录树一一对照 */
  readonly bundleSlot?: string;
  /** 该版交付物校验通过的精确 Schema CID */
  readonly schemaCid: string;
  /** 达成了哪一档向下闭合共识水位 */
  readonly achievedLevel: "supervisor" | "director" | "stakeholder";
  /** 由谁确认（Stakeholder 共识由 Director 代理落账） */
  readonly confirmedBy:
    "supervisor" | "director" | "director_proxy_stakeholder";
  /** 达成该共识时本层生效的 Prompt 哈希与原文快照（用于 Prompt Diff） */
  readonly promptHash: string;
  readonly promptSnapshot: string;
  /** 达成该共识时各下层的不可变 deliverableCid 快照：lowerLayerId -> deliverableCid */
  readonly baseSnapshots: Record<string, string>;
  /** 可选附注（如验收要点、甲方口头确认纪要） */
  readonly note?: string;
}

export interface LayerFeedbackItem {
  readonly id: string;
  readonly message: string;
  /** 可选通用锚点（如视图名、章节或元素标识，替代 v1 写死的 slideIndex） */
  readonly anchor?: string;
  readonly createdAt: string;
  readonly resolved: boolean;
  readonly resolvedAt?: string;
}

export interface LayerEvaluationRecord {
  readonly recommendation: "reconfirm" | "revise";
  readonly summary: string;
  readonly evaluatedAt: string;
  readonly deliverableCid: string;
  readonly promptHash: string;
}

export interface LayerDeliverableMeta {
  readonly kind: "tower-layer-meta";
  readonly version: 2;
  readonly layerId: string;
  /** 当前活跃的内联子 Bundle 槽位相对路径，如 "deliverables/l2-arch/bundles/v0001-20261215-063000z" */
  readonly activeBundlePath?: string;
  /** 当前生效的不可变 Content Bundle CID（以运行时读取 activeBundlePath 目录 DirEntry.cid 为准） */
  readonly bundleCid?: string;
  /** 当前生效版本是否已完整内联在 Tower DAG 中 */
  readonly inlined: boolean;
  /** 可选 Swarm 目标 URI（外部来源追踪或联动 CAS 写回） */
  readonly targetUri?: string;
  /** 可选 Swarm 别名或 URL */
  readonly swarm?: string;
  /** 可选展示标题（优先取运行时 Bundle preview.title / manifest.title） */
  readonly title?: string;
  /** 产出当前版本交付物时依据的下层不可变 deliverableCid 映射 */
  readonly baseRefs: Record<string, string>;
  readonly updatedAt?: string;
  readonly updatedBy?: "director" | "supervisor" | "worker" | "embedded_app";
  /** 只追加（append-only）的本层共识事件历史，永不覆盖既有记录 */
  readonly consensusEvents: readonly ConsensusEvent[];
  /** 本层的 Director 修订意见列表 */
  readonly feedback: readonly LayerFeedbackItem[];
  /** Supervisor 针对当前版本与当前 Prompt 的最新重估评估 */
  readonly evaluation?: LayerEvaluationRecord;
}
```

#### 2. `tower.yaml` 极简全局契约

```ts
export interface TowerProjectEntry {
  readonly kind: "tower-project";
  readonly version: 2;
  readonly title: string;
  readonly description?: string;
  readonly blueprintPath: "blueprint/blueprint.yaml";
  readonly focus?: {
    readonly layerId?: string;
    readonly pane: "deliverable" | "rule";
    readonly focusMode: boolean;
  };
  readonly lastBlueprintChange?: {
    readonly actor: "director" | "supervisor_authorized";
    readonly summary: string;
    readonly at: string;
  };
}
```

#### 3. 基于只追加 `consensusEvents[]` 的纯函数 State Reducing

自上而下（按倒塔层序 `L1 → Ln`）逐层求值：

1. **权威 CID 解析**：若 `meta.activeBundlePath` 存在，读取内联目录的真实
   `DirEntry.cid` 作为 `currentDeliverableCid`（否则取 `meta.bundleCid`）。
2. **定位参考共识事件**：
   - `latestConsensus` =
     `meta.consensusEvents.at(-1)`（该层最近一次共识事件，用于追踪 Prompt /
     `base` 前提漂移与展示历史）；
   - `currentVersionEvents` =
     `meta.consensusEvents.filter(e => e.deliverableCid === currentDeliverableCid && e.promptHash === currentPromptHash && basesAligned(e.baseSnapshots))`；
   - `effectiveLevel` = `currentVersionEvents` 中 `CONSENSUS_RANK`
     最高的一档水位（天然支持针对同一版本从 `supervisor` → `director` →
     `stakeholder` 逐条追加、逐级爬升！）。
3. **四项前置条件逐项归约**：
   - **条件 1 · 内容存在且可达**：无 `currentDeliverableCid` →
     `missing`；`inspection.reachable === false` →
     `invalid`（`bundle_unreachable`）；
   - **条件 2
     · 精确 Schema 合规**：`expectedSchemaCid !== null && actualSchemaCid !== expectedSchemaCid`
     → `invalid`（`type_mismatch`，禁止确认共识）；
   - **条件 3 · 前提未失效（重估信号）**：
     - `prompt_changed`：`latestConsensus` 存在且
       `latestConsensus.promptHash !== currentPromptHash`（附 `promptDiff`）；
     - `base_changed`：任意下层当前 `deliverableCid` 与
       `latestConsensus?.baseSnapshots ?? meta.baseRefs`
       不一致，或曾依赖的下层已移除；
     - `revision_requested`：存在 `meta.feedback` 中未解决的意见；
       命中任意一项且当前版本在最新前提下尚未产生新的匹配共识事件 →
       `needs_reevaluation`（Director 审阅后直接追加一条新 `ConsensusEvent`
       即可重确认，旧历史完整保留！）；
   - **条件 4
     · 向下闭合共识水位**：`CONSENSUS_RANK[effectiveLevel] >= CONSENSUS_RANK[layer.consensusLevel]`
     → `consensus`，否则 → `awaiting_consensus`。
4. **Prompt 哈希范围收敛**：`hashLayerPrompt(layer)` 仅对
   `{ expectedSchemaCid, prompt: layer.prompt.trim() }`
   哈希，修改层名、类型展示标签或切换内联 App 槽位绝不误触重估。
5. **UI 共识历史可审计**：在右栏交付物面的顶部归约条中，支持一键展开本层的
   **「共识历史（N 条）」** 时间线，清晰呈现历次「时间 · 针对版本 CID
   · 达成水位 · 确认者 · 附注」。
