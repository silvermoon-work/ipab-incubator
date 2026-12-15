# 需求规格：Tower App 基于 IPAB Embedded App Session 的开放式层渲染改造

## 问题背景

1. **当前 MVP 将层交付物渲染硬编码在 Tower App 内部**：
   现有 `@ipab/tower-app` MVP（commit `6c7e9a6`）将每层交付物限定为 4
   种内置字符串类型（`markdown` / `slides` / `json` / `text`），并在 Tower App
   自身内部实现了 Slides
   16:9 舞台与 Markdown 预览/编辑器。每当交付物扩展到新的数字制品类型（例如 UML 图、Bug 报告、Weekly 草稿、自定义文档或演示文稿等），都必须修改 Tower
   App 代码。
2. **与「共识之塔」通用元方法论存在张力**：
   「共识之塔（Tower of Consensus）」面向任意 Digital
   Artifacts 的分层生产与交付，Tower
   Workbench 的核心职责是**控塔与共识归约**（倒塔脊柱、蓝图规则、三档向下闭合水位、`base`
   血缘与重估信号、聚焦协同），而不应成为各种领域格式渲染器的单体合集。
3. **最新 IPAB SDK 已提供原生嵌入式 App 会话能力**：
   刚发布的
   `@ipab/open-sdk@0.1.0-rc.6`、`@ipab/mcp-apps-sdk@0.1.0-rc.3`、`@ipab/app-sdk@0.1.0-rc.1`
   与 `@ipab/cli@0.1.0-rc.24` 引入了 **Embedded App Session over
   HTTP(S)**（`ipab.embed/v1` 通道、`session.embed`
   能力、`createEmbeddedSessionHostBridge` 与 `shutdown-negotiation`
   生命周期协商），使一个宿主 Open App 可以直接按目标 Bundle（CID / Swarm
   URI）解析并内嵌渲染该 Bundle 在 IPAB 生态中绑定的 Open
   App，而不再需要旧版单文件 `srcdoc` 方案或自建逐类型渲染器。

## 目标与预期结果

1. **Tower App 回归纯粹的「控塔与归约」宿主**：
   从 Tower
   App 中移除按具体领域类型硬编码的专用渲染/编辑实现（如内建 Slides 舞台与固定类型枚举），各层交付物改为标准
   **IPAB Content Bundle 引用**，在工作台的「交付物面」中通过 SDK 的 Embedded
   App Session 直接嵌入渲染其绑定的 IPAB App。
2. **开放式精确类型契约（Schema CID 驱动）**：
   蓝图每一层的类型约束升级为基于 IPAB 精确 Schema（Type
   CID）的开放声明（并允许按需指定显式 App
   CID），使 IPAB 生态中任意现有或未来的 Bundle App（如 Markdown Reader、UML
   Editor/Viewer、Bug Desk、Weekly Draft Editor 等）无需改动 Tower
   App 即可作为共识之塔中的一层纳入流转。
3. **聚焦预览、实时归约与安全降级体验完整**：
   - 在常规检视和「聚焦预览」模式下，嵌入式子 App 均能稳定挂载、自适应尺寸并响应切层切换，且清晰传递只读/可写控制意图与人机协同上下文；
   - 当下层交付物 Bundle 引用更新（含子 App 保存产生新 CID 回写或 Supervisor 通过 MCP 写入新 Bundle
     CID）或本层 Prompt 变更时，全塔 State Reducer 实时联动标出 `base_changed` /
     `prompt_changed` 等精确重估信号；
   - 当某层 Bundle 尚未绑定 App、目标 App 无 UI（headless）、仅为独立 Web
     App 或受到宿主 CSP 限制时，工作台呈现清晰、可读的降级视图与指引，绝不白屏或阻塞巡塔。
4. **可开箱实操的跨类型示范塔**：
   构建并在 `local` Swarm 验证覆盖多种真实 IPAB
   Bundle 类型的示范共识之塔，并更新 `DEPLOYMENT.md` 验收准备与实操文档。

## 范围与非目标

### 本次范围

- **SDK 与运行环境对齐**：将工作区相关依赖升级对齐至支持 Embedded App
  Session 的最新 IPAB SDK /
  CLI 版本（具体范围在调研与技术规格阶段确认，确保不影响仓库其他 Bundle 正常构建与测试）。
- **Tower 项目模型与 State Reducer 演进**：
  - 将各层交付物从内联 `content` 字符串改造为标准 IPAB Bundle 引用（含 Bundle
    CID、可选目标 URI 与解析后的 Schema CID 元数据）；
  - 保留「Blueprint / Deliverables / Project
    State」三正交解耦结构、删层保留历史未归属产物抽屉、四项前置条件归约（内容存在、精确 Schema 类型合规、前提未失效、向下闭合三档水位）以及
    `base` 跨层血缘联动。
- **嵌入式 App Session 集成（服务端 + 前端工作台）**：
  - 在 Tower App 服务端接入 `ipab.embed/v1`
    通道与父子会话关闭协商（`shutdown-negotiation`），为前端提供嵌入会话的打开、RPC 转发、事件监听与卸载能力；
  - 在前端工作台「交付物面」与「聚焦预览」接入
    `createEmbeddedSessionHostBridge`，支持切层时平滑挂载/销毁/防竞态、只读/编辑态控制、尺寸适配以及全部
    `EmbedDegradedReason` / 错误态的优雅降级；
  - 梳理并落定「嵌入式子 App 内部编辑并保存后，新 Bundle
    CID 如何回流至当前 Tower 层并触发全塔 State Reducing」的交互闭环。
- **Supervisor MCP 工具与示范资产更新**：
  - 调整 MCP 读写工具使 Supervisor 可直接读写各层的 IPAB
    Bundle 引用、读取焦点上下文并提交重估评估，继续坚持“未经 Director 授权不得主动改塔”的控制面纪律；
  - 更新示范项目、自动化测试与部署验收指引。

### 非目标（明确排除）

- **不做多塔并行与 Blueprint 跨项目复用市场**（留待 Iteration 3）。
- **不做面向外部甲方的独立 Stakeholder 门户与权限系统**（留待 Iteration
  2；本次聚焦模式继续作为面向内部协同与未来演进的基础视图）。
- **不改变共识之塔元方法论核心公理**：坚持严格线性塔（无并行层、无分支）、四角色双边封装与向下闭合三档共识水位。
- **不在 Tower
  App 中重新造领域专属 App**：不把 Slides、UML、Bug 等具体领域编辑器重新塞回 Tower
  App。
- **不突破 SDK 嵌入安全边界**：严格遵守 SDK 的防环、最大嵌入深度、防自嵌入及父子清理约束，不尝试绕过宿主 CSP。

## 验收标准

1. **零改代码渲染异构 Bundle**：Tower
   App 不再内置领域专属渲染 UI；在蓝图中为不同层分别声明不同的 IPAB 精确 Schema
   CID，并绑定对应已发布的 IPAB
   Bundle 后，打开 Tower 工作台即可在「交付物面」中看到各自绑定的 IPAB
   App 通过 Embedded App Session 真实渲染。
2. **精确 Schema 校验与跨层重估正确**：
   - 当某层填入的 Bundle 实际 Schema
     CID 与蓝图声明不一致时，Reducer 标为「类型不合规」并禁用共识确认；
   - 当下层交付物 Bundle CID 变更或本层 Prompt 变更时，受波及上层自动亮起
     `base_changed` / `prompt_changed` 重估信号；
   - 删除某层后，原交付物 Bundle 引用保留在「历史 / 未归属产物」抽屉中且可挂回。
3. **切层、聚焦与子会话生命周期稳健**：
   - 在倒塔脊柱连续切换多层、反复进入/退出「聚焦预览」、以及关闭 Tower 会话时，子 App 画面准确同步、无旧层串台、无残留孤儿会话；
   - 对未绑定 App、无 UI（headless）或 CSP 受限等降级场景，工作台显示明确状态与降级信息，不影响其余层的正常控塔与拍板。
4. **子 App 编辑回流与人机协同闭环完整**：
   - 支持 Supervisor 通过 MCP 写入/更新某层交付物 Bundle 引用并提交重估建议，工作台实时无刷新同步；
   - 若子 App 支持编辑并产生新版本 Bundle
     CID，工作台提供清晰路径将其回写到对应 Tower 层并触发归约；
   - Director 完成确认共识并点击 `Save` 后，重新打开保存后的 Tower Project
     Bundle CID，蓝图、各层 Bundle 引用与共识状态完整无损。
5. **工程门禁与真实本地 Swarm 端到端验证通过**：
   - 全仓
     `pnpm check`（格式化、构建、typecheck、ESLint、单元测试）全部通过，且不破坏仓库已有 Bundle；
   - 在本机 `local` Swarm 与最新 Daemon 上完成真实 Embedded App
     Session 端到端部署自测，并将完整验收准备与操作步骤记录在
     `deployment/Ledger.md` 供用户亲手验收。
