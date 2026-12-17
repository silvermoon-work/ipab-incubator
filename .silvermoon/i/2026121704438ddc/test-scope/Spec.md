# 测试范围：Tower Workbench 悬浮极简重构与 Blueprint 独立 Bundle / Editor 化

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）
>
> 本测试范围依据 [requirements/Spec.md](../requirements/Spec.md)、
> [technical-spec/Spec.md](../technical-spec/Spec.md) 与
> [technical-spec/Supplemental.md](../technical-spec/Supplemental.md)
> 编制，采用「实现测试（自动化）」与「部署测试（端到端／手工）」双顶层结构与 BDD
> 树形分组；具体前置条件、操作步骤与预期结果留待 Stage 5
> [test-spec/Spec.md](../test-spec/Spec.md) 展开。

## 实现测试（自动化）

- **`@ipab/blueprint-editor` 独立 Blueprint Bundle 与双用编辑器**
  - **独立 Blueprint Schema、YAML 编解码与 Card Preview**
    - `TC-01` 独立 Blueprint Schema 校验、确定性 YAML 往返与 Card
      Preview 生成：验证
      `tower-blueprint` v1 Schema（层数 `1..20`、层 ID 唯一性与开放层
      `expectedSchemaCid: null`）、多行 `prompt` 确定性 YAML 往返，以及
      `.bundle-preview.yaml` 自动生成与无变更零补丁语义。
  - **Blueprint Editor MCP 工具契约与双用前端交互**
    - `TC-02` Blueprint Editor MCP 工具契约（`read_blueprint` /
      `update_blueprint` CAS / `save`）：验证乐观并发锁 `expectedModelHash`
      冲突拒绝、合法蓝图更新写回及
      `save()` 生成新不可变 Blueprint Bundle CID。
    - `TC-03` Blueprint
      Editor 独立与内嵌双用 UI 交互：验证增删层、线性调序、字段实时校验、`isDirty`
      驱动保存提交，以及同时响应会话 `meta.readOnly` 与宿主控制参数
      `hostReadOnly` 的双通道只读禁用行为。
- **`tower-project` v3 对称槽位模型与正交 State Reducing**
  - **对称版本槽位、Blueprint 物化与内联 App 三级解析**
    - `TC-04` `tower-project` v3 对称槽位结构、`materializeBlueprintBundle`
      与离线自闭环加载：验证 `tower.yaml` v3（不含易失 `focus`
      且无 v2 兼容）、`blueprint/`
      与 `deliverables/<layerId>/`
      对称递增槽位持久化、`materializeBlueprintBundle`
      字节级精确 CID 物化及离线优先加载。
    - `TC-05` `apps/` 内联 App 归属与三级解析优先级：验证 `apps/blueprint/` 与
      `apps/layers/<layerId>/` 优先解析，以及逐级回退至
      `blueprintMeta.editorAppCid` / `layer.embed.appCid`
      与 Swarm 默认 Schema 绑定的解析规则。
  - **正交归约联动与删层封存挂回**
    - `TC-06` Blueprint 变更实时 State Reducing 与孤儿产物封存挂回：验证修改
      `prompt` / `expectedSchemaCid`、调整层序（`base_changed`）、提升
      `consensusLevel`（`level_insufficient`）与非破坏性字段隔离归约，以及删层保留
      `deliverables/<layerId>/`
      整袋档案并在挂回时物化新 Blueprint 槽位与恢复共识历史。
- **Supervisor MCP Server 工具集与双焦点模型**
  - **控制面工具契约与双焦点上下文同步**
    - `TC-07` Supervisor MCP 工具集、授权控制面纪律与双焦点模型：验证
      `put_blueprint`
      强校验内联、`update_blueprint`、`put_deliverable`、`confirm_consensus`
      只追加与水位授权边界、`submit_reevaluation`、意见与刷新工具，以及
      `target: "layer" | "blueprint"` 双焦点（`get_focus_context` /
      `set_focus`）无脏态切换与模型上下文上报。
- **Tower Workbench 悬浮极简交互、串行自动保存与 Keep-Alive 会话池**
  - **全屏画布、立体 Floating Capsule 与单一三 Tab Floating Menu**
    - `TC-08` 全屏无壳画布与立体可拖动 Floating
      Capsule 交互：验证默认收起全屏渲染、焦点与共识状态色实时映射、`5px`
      点击/拖动阈值区分、拖拽期 `Drag Shield`
      防 iframe 吞事件与异常失焦兜底释放，以及视口安全边界 Clamp。
    - `TC-09` 单一三 Tab Floating
      Menu 四象限避让定位与全中文闭环：验证展开时四象限自动避让与尺寸限幅、点击
      Backdrop / 按 `Esc`
      / 再点胶囊可靠收起，以及「塔导航」「共识与意见」「会话」三 Tab 的全部控塔与会话操作。
  - **串行自动联动保存队列与通用 `EmbedSlotKey` Keep-Alive 池**
    - `TC-10` 串行自动联动保存队列、回流去重与轻量悬浮 Toast：验证交付物与
      Blueprint 子 App `save` 双路径回流去重、浮层原子操作自动联动
      `save()`、执行期动态取
      `expectedModelHash`
      防并发伪冲突、成功 Toast 定时淡出，以及冲突/失败常驻错误 Toast 与仅重放
      `save()` 的「重试保存」。
    - `TC-11` 通用 `EmbedSlotKey`
      Keep-Alive 池配额淘汰、串行闸门与未授权降级视图：验证
      `blueprint` / `layer:<id>`
      防碰撞槽位键、上限 3 稳定 DOM 序 LRU 淘汰、`embedLifecycleGate`
      串行 `detach` 后再 `open` 防
      `EMBED_QUOTA_EXCEEDED`、父会话关闭协商，以及交付物与
      Blueprint 场景下未授白名单/不可用 App 的全屏结构化只读降级视图。

## 部署测试（端到端／手工）

- **全仓工程门禁与 CAR 构建资产校验**
  - **静态门禁、测试覆盖率与示例 CAR 套件**
    - `TC-12` 全仓 `pnpm check` 门禁与 v3 自闭环 CAR 资产构建校验：验证新建
      `@ipab/blueprint-editor` 与重构后的 `@ipab/tower-app`
      通过全仓类型检查、Lint、格式、90% 覆盖率测试及
      `dist/app.car` 与 v3 示范塔/重估塔示例 CAR 完整构建。
- **本地 `local` Swarm 独立与端到端真实验收**
  - **Blueprint 独立 Bundle 发布与编辑验收**
    - `TC-13` 本地 `local` Swarm 发布绑定与 `@ipab/blueprint-editor`
      独立打开验收：验证将
      `@ipab/blueprint-editor` 与示例 Blueprint CAR 导入 `local`
      Swarm、完成精确 Schema 绑定并独立打开编辑保存生成新 Blueprint Bundle CID。
  - **Tower MCP Apps 全屏悬浮交互与自动联动保存端到端验收**
    - `TC-14` 本地 `local` Swarm 授权/未授权态下的 Tower MCP
      Apps 端到端验收：验证在真实
      Daemon 与 MCP Apps 宿主中完成全屏画布、立体 Floating
      Capsule 跨 iframe 流畅拖拽、单一三 Tab 菜单控塔、内嵌交付物与
      Blueprint 编辑保存自动联动父包落盘重开无损，以及未授白名单时的非阻塞只读降级对照。
