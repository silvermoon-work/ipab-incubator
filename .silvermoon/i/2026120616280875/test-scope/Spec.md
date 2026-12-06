# 测试范围：Craft & Blueprint 协议与宿主 Web App

本文档按「实现测试（自动化）」与「部署测试（端到端／手工）」两个顶层分类，以 BDD
树形结构列出计划覆盖的全部测试场景与用例，对应需求验收标准与技术规格。

## 实现测试（自动化）

- **协议 Schema 与结构校验**
  - **`blueprint.yaml` 与 `craft.yaml` 字段边界**
    - `TC-001`：合法的 `blueprint.yaml` 与 `craft.yaml`（无
      `version`、`layout`、`emptyHint`、无目录数字前缀）通过解析与校验。
    - `TC-002`：包含禁止字段（`version`、`layout`、`emptyHint`）或非法/重复
      `level id` 的 YAML 显式报错拒绝。
    - `TC-003`：缺失 `instructions.md`、`sample/` 或
      `viewer/`，或子 Bundle 损坏的 `blueprint` 显式报错拒绝。
  - **`craft` 层壳完整性校验**
    - `TC-004`：Level 0 目录存在但缺 `content/` 或 `content/`
      不可读时标记显式结构错误。
    - `TC-005`：非 0 层目录存在且不等于下层壳，但缺 `content/`、缺 `base/`
      或目标不可读时标记显式结构错误，绝不静默匹配。
- **UnixFS DAG 硬链与自底向上状态推导**
  - **基础演进状态**
    - `TC-006`：`levels/` 缺省或为空时，Level 0 推导为 `unstarted`，其余层为
      `unreached`，优先迭代指向 Level 0。
    - `TC-007`：仅落定 Level 0 且上层目录省略时，Level 0 为 `synced`，上层为
      `inheriting` 并指向 Level 0，优先迭代指向 Level 1。
    - `TC-008`：未共识上层直接硬链下层完整层壳（`CID(levels/<L_i>) === CID(levels/<L_{i-1}>)`）时，推导为
      `inheriting` 且 `inheritedViaHardlink: true`。
    - `TC-009`：全部楼层逐级满足
      `CID(levels/<L_i>/base) === CID(levels/<L_{i-1}>)` 时，全部推导为
      `synced`，`nextFocusLevelId` 为 `null`。
  - **反向修改传导与蓝图升级**
    - `TC-010`：修改下层 `content/` 导致下层层壳 CID 变化后，紧邻上层自动推导为
      `stale` 且优先迭代指向该层，并记录 `baseCid` 与 `expectedBaseCid`。
    - `TC-011`：切换新
      `blueprint`（末尾新增楼层、中间插入楼层、删除或重排楼层）时，按新 `levels`
      顺序准确推导 `inheriting` / `stale` 并列出孤立目录。
- **项目级 `overrides` 合并与 CID 隔离**
  - **`overrides/` 隔离不变量**
    - `TC-012`：修改 `craft.yaml` 的 `overrides` 与 `overrides/<id>/` 下的
      `instructions.md` 或 `skills/` 后，所有 `levels/<id>`
      层壳 CID 逐字节保持不变。
  - **指令覆盖与技能增减**
    - `TC-013`：声明 `overrides.<id>.instructions: true` 与
      `skills.add`/`skills.remove` 时正确合并指令与技能列表；引用不存在的
      `level id` 或缺失覆盖文件时显式报错。
- **Viewer 契约、宿主 React 注入与 UI 渲染**
  - **服务端资源分发与安全白名单**
    - `TC-014`：服务端仅分发当前 `craft` 已登记白名单内的 `viewerCid`
      资源（附正确 `text/javascript`
      MIME 与不可变缓存头），拒绝越权或未知 CID 请求。
  - **宿主 React 依赖注入与内嵌渲染**
    - `TC-015`：宿主向 `viewer/` 工厂函数注入 React 依赖后，成功内嵌渲染该层
      `content/` 的 React Component，且不依赖隐式 Default Viewer。
    - `TC-016`：选中 `inheriting` 未共识楼层时，忠实展示沿用提示并以被沿用层的
      `viewer/` 渲染下层 `content/`，同时支持切换查看本层 `goal`、合并后
      `instructions.md`、`skills` 与本层 `sample/` 预览。
    - `TC-017`：当 `viewer/`
      缺失、模块未导出有效工厂函数或渲染期抛出异常时，宿主显式展示错误面板且不崩溃导航壳。
- **示例造物构建与全量工程门禁**
  - **自包含 CAR 构建**
    - `TC-018`：端到端构建 `dist/app.car`
      及 4 个示范 CAR（`blueprint.car`、`craft-level0.car`、`craft-synced.car`、`craft-stale.car`），并离线回读校验状态推导与全量
      `pnpm check` 门禁。

## 部署测试（端到端／手工）

- **本地 IPAB 真实构建与运行验收**
  - **本地 CAR 导入与检查**
    - `TC-019`：使用本地 `@ipab/cli` 检查 `dist/app.car` 与 `dist/samples/*.car`
      的 Bundle 元数据、Schema CID 与文件清单。
    - `TC-020`：通过本地 IPAB 启动 Craft 宿主 Web App 打开不同状态示范
      `craft`（仅 Level
      0、全同步含覆盖、下层改动待翻修），验证浏览器内真实渲染、楼层切换、未共识沿用提示与
      `sample/` 预览。
