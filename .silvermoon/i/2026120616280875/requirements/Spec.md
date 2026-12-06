# 需求规格：Craft & Blueprint 通用分层造物与渐进具象化 Bundle

## 问题背景

在实际的人机协作创作中，无论是软件项目（需求 → 调研 → 技术方案 → 测试范围 → 测试用例）、项目主站（核心思路 → 结构与素材规格 → 真实素材 → 网站），还是演讲 PPT，本质上都是同一个通用过程：**从抽象开始逐层具象化，同时随时可以反向修改下层抽象并逐层向上复核演进**。

现有的专用制品类型（例如将多阶段思路强塞入单一官网类型）会带来几个问题：

- 通用迭代方法论与具体制品类型耦合，难以复用到 PPT、文档、软件工程等其他场景；
- 只有前几层（例如只有核心思路）时被迫伪造外层假素材，或者查看器一上来就展示不真实的“完整成品”；
- 手工维护阶段状态字段或外层确认表，容易在修改内层后与实际内容脱节。

我们需要一套通用、极简、完全基于 IPAB 内容寻址与 DAG 硬链机制的 **Craft +
Blueprint** 协议与可视化应用。

## 目标与预期结果

实现通用分层造物体系（`craft` + `blueprint`），作为
`silvermoon-work/ipab-incubator` 中的可运行 IPAB App
Bundle 生态组件，达成以下可观察结果：

1. **统一的“盖楼”概念模型与命名家族**
   - **`craft`**（顶层造物容器，`craft.yaml`）：一个具体造物从底到顶的完整演进包。
   - **`blueprint`**（方法论蓝图，`blueprint.yaml`）：独立可复用的建造方案，定义楼层顺序与各层施工规范。
   - **`level`**（楼层）：自底向上逐层具象化的每一层（从 Level
     0 开始）。各层产物（`content`）彼此并列独立；真正存在包含关系的是“盖到第 $k$ 层的整栋楼状态”包含了前 $k-1$ 层的状态。
   - **`content`** / **`base`**（每个层壳里的两个 DAG 硬链槽位）：`content/`
     指向本层独立产物 Bundle；`base/` 指向所依托的下一层完整层壳。
   - **无版本号字段**：所有 Bundle 均不声明 `version`
     字段，Bundle 的 CID 本身就是不可变版本。
   - **格式约定**：YAML 承载结构信息，Markdown 承载长篇思路与指令，尽量不用 JSON（具体工具必需配置除外）。

2. **共识即入层 & Merkle 谱系推导（无手工阶段状态）**
   - **共识即入层**：内容被写入 IPAB 正式层结构本身即代表达成该层人机共识，不引入额外的确认字段或手工阶段标记。未形成共识的楼层不放入未确认内容，省略目录或直接硬链下一层完整层壳（沿用下层表达）。
   - **极薄层壳（零侵入）**：每个 `level` 在 `craft/levels/<id>/`
     下是极薄层壳，单层产物 Bundle（`content/`）保持完全独立、零侵入。
   - **整壳硬链**：`base/` 硬链指向下一层的**完整层壳**（而非仅
     `content/`），从而：
     - 上游抽象变更会沿链条显式传递，避免“中间层未改但更上层实际受影响”的静默遗漏；
     - 任意一层的层壳都天然携带可离线追溯的完整上游 Merkle 谱系。
   - **自底向上推导规则**（按 `blueprint/blueprint.yaml` 的 `levels` 数组顺序
     `[L_0, L_1, ...]`）：
     - **Level 0**：目录不存在 → `unstarted`（优先迭代 `L_0`）；目录存在但缺
       `content/` 或不可读 → 显式结构错误；否则已落定。
     - **Level $i$（$i \ge 1$）**：
       - 目录不存在，或 `CID(levels/<L_i>) == CID(levels/<L_{i-1}>)` →
         `unreached / inheriting`（未形成本层共识，沿用下层表达；优先迭代
         `L_i`）；
       - 目录存在且不等于下层壳，但缺 `content/` 或缺 `base/`
         或不可读 → 显式结构错误（绝不可静默当成匹配）；
       - `CID(levels/<L_i>/base) != CID(levels/<L_{i-1}>)` →
         `stale`（下层已变，需复核翻修；优先迭代 `L_i`）；
       - `CID(levels/<L_i>/base) == CID(levels/<L_{i-1}>)` →
         `synced`（与下层同步），继续检查上一层。
     - 全部通过 → 当前蓝图定义的所有楼层均已同步到位。
   - **只有前几层完全合法**：只盖到第 0 层或前几层时，整个 `craft`
     完全合法、可校验、可查看。

3. **完全自包含的 `blueprint` Bundle 规范**
   - 目录结构（无数字前缀，顺序由 `blueprint.yaml` 的 `levels`
     数组唯一决定，目录名直接用稳定 `id`）：
     ```text
     <blueprint>/
     ├── blueprint.yaml             # title / summary / levels (id, title, goal)
     ├── overview.md                # 可选：蓝图整体方法论说明
     └── levels/
         └── <id>/
             ├── instructions.md    # 必填：讨论指引、共识标准与 Agent Instructions
             ├── sample/            # 必填：DAG 硬链 → 无需参数化的示范 Bundle（自带单文件 Bundle Type）
             ├── viewer/            # 必填：DAG 硬链 → 内嵌渲染器（输入 React 依赖，输出 Component）
             └── skills/            # 可选：DAG 硬链 → 本层关联的 Skill Bundles
     ```
   - **`sample/` 必填且不单放 Type 文件**：`sample/`
     本身是无需参数化的真实合法示范 Bundle，自带单文件 Bundle
     Type（精确 CID），同时充当类型契约、Agent
     few-shot 示范和人类预览样本，消除双重真相源。
   - **`viewer/` 必填且显式硬链**：不依赖宿主隐式 Default
     Viewer，保证 100% 确定性与离线复现。Viewer 约定为“接收宿主注入的 React 依赖、输出 React
     Component 的函数”。
   - **极简元数据**：不在 YAML 中定义 `layout` 或 `emptyHint`
     等 UI 细节，视觉呈现全部交给 `viewer/`。

4. **纯净且可控的 `craft` Bundle 规范**
   - 目录结构：
     ```text
     <craft>/
     ├── craft.yaml                 # title / summary + 可选项目级 overrides 声明
     ├── blueprint/                 # 必填：DAG 硬链 → 所用 blueprint Bundle
     ├── overrides/                 # 可选：项目级覆盖，独立于 levels/，修改不污染任何层壳 CID
     │   └── <id>/
     │       ├── instructions.md    # 可选：项目级指令覆盖
     │       └── skills/            # 可选：DAG 硬链 → 为本项目该层额外挂载的 Skill Bundles
     └── levels/
         ├── <id-0>/
         │   └── content/
         ├── <id-1>/
         │   ├── content/
         │   └── base/              # DAG 硬链 → levels/<id-0> 完整层壳
         └── ...
     ```
   - **严格覆盖边界**：`craft` 仅允许项目级覆盖 `instructions` 与增减
     `skills`；不允许在 `craft` 中修改 `levels` 数量/顺序、`sample/` 或
     `viewer/`。如需变更楼层结构，应派生新的 `blueprint` 并更新 `craft` 的
     `blueprint/` 硬链。

5. **Craft 整体可视化 Web App（宿主 Viewer）**
   - 读取并校验 `craft` 及其硬链的 `blueprint/` 和各层
     `levels/<id>/`，实时推导各层状态与优先迭代位置。
   - 提供自底向上的楼层导航与状态总览；选中某层时，向
     `blueprint/levels/<id>/viewer/` 注入宿主 React 依赖并内嵌渲染该层
     `content/` 的 React Component。
   - 选中尚未共识的楼层时，忠实提示“本层尚未形成共识，当前沿用下层表达”并按被沿用层的
     `viewer/` 展示，同时允许查看本层 `goal`、`instructions.md` 与 `sample/`
     预览，绝不伪装成已完成的成品。
   - 提供端到端可用的示例 `blueprint`（含必填的
     `instructions.md`、`sample/`、`viewer/`）与不同进展状态的示例
     `craft`（如仅完成 Level
     0、多层同步、底层改动导致上层待翻修），验证完整闭环。

## 范围与非目标

### 包含范围

- `blueprint` 与 `craft` 的 Bundle Type /
  Schema 定义、解析、结构校验与自底向上状态推导逻辑；
- `craft` 项目级 `overrides`（`instructions` 覆盖与 `skills`
  增减）的解析与合并规则（不污染 `levels/` 层壳 CID）；
- Viewer 模块加载契约（宿主注入 React 依赖 → 返回 React
  Component）及 Craft 宿主 Web
  App（内嵌渲染各层 Viewer、展示楼层状态与优先迭代位置、支持查看指引与 Sample 预览）；
- 至少一套端到端示范 `blueprint` 与多状态示范
  `craft`（用于自动化测试与本地人工验收）；
- 完整单元测试、集成测试、类型检查、lint、format-check 与构建验证（通过根目录
  `pnpm check`）。

### 明确非目标

- **不修改 `D:\Code\ipab`
  核心仓库**任何代码、配置或文档，不跨仓库引用核心源码路径（仅消费已发布的
  `@ipab/*` 包）；
- **不触碰**其他隔离工作树或未跟踪内容（如
  `product-profile-v1-iteration-setup`、`silvermoon-sharing-deck/`）；
- 不构建复杂的多人权限系统、远程协作平台或通用工作流编排引擎；
- 不将通用 `craft` / `blueprint` 机制塞进 Product Profile 专用类型；
- 不自动发布 npm 包或部署到生产环境。

## 验收标准

1. **协议与校验完备**：
   - `blueprint` 与 `craft` 均无 `version` 字段、无目录数字编号依赖、无
     `layout`/`emptyHint` 字段；
   - 缺失 `instructions.md`、`sample/`、`viewer/` 的 `blueprint` 显式报错；
   - `craft` 中缺失 `content/`、非 0 层缺失 `base/` 或存在不可读内容时显式报错；
   - `craft` 中仅完成 Level
     0、未共识层省略目录、未共识层直接硬链下层壳、全部同步、下层更新导致上层
     `base/` 落后、以及切换新
     `blueprint`（增删/重排楼层）等全部场景的状态推导结果 100% 准确；
   - 修改 `overrides/` 中的项目级 `instructions` 或 `skills` 不会改变任何
     `levels/<id>/` 层壳的 CID。
2. **自包含与内嵌渲染可用**：
   - Craft 宿主 Web App 可通过 IPAB 正常构建、导入并在本地浏览器打开；
   - 宿主向各层 `blueprint/levels/<id>/viewer/` 注入 React 依赖并成功内嵌渲染
     `content/`（以及未共识层的沿用提示与 `sample/` 预览）；
   - 整个 `craft` 与 `blueprint` 不依赖外部隐式 Default
     Viewer 或外部未硬链资源。
3. **工程质量门槛**：
   - 仓库根目录
     `pnpm check`（typecheck、lint、format-check、build、test 等全量门禁）全部通过；
   - 交付清晰的可本地运行的演示/验收说明，供用户在 `deployment`
     阶段完成最终验收。
