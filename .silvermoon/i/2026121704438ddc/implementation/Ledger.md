# 实现记录（Ledger）：Tower Workbench 悬浮极简重构与 Blueprint 独立 Bundle / Editor 化

> Idea：`2026121704438ddc`（`tower-floating-blueprint`）

## 实现内容（做了哪些东西）

- **核心实现提交**：`c61390c`（`feat(tower-app,blueprint-editor): implement v3 floating UX, independent Blueprint Bundle/Editor, and auto-save`）
- **新增独立工作区包 `bundles/blueprint-editor/`（`@ipab/blueprint-editor`）**：
  - 定义独立 `blueprint` Content Bundle
    Schema（`schemas/blueprint.json`，`kind: "tower-blueprint"`, `version: 1`,
    `application/yaml`；精确 Schema
    CID：`bafyreid6ddjzaxii2u6xwtvd7645dkctqshbonm4lzmlxkqpkdvi6sbk74`）；
  - 实现
    `src/shared/model.ts`、`src/shared/yaml.ts`、`src/shared/samples.ts`（确定性 YAML 编码、SHA-256 模型哈希、Card
    Preview 与示例 CAR 组装）；
  - 实现
    `src/server/format.ts`、`src/server/app.ts`、`src/server/main.ts`（`read_blueprint`、`update_blueprint`
    CAS、`save` + `.bundle-preview.yaml` 自动维护）；
  - 实现全屏双栏双用编辑器
    `src/web/BlueprintEditor.tsx`、`api.ts`、`main.tsx`、`styles.css`（增删层、线性调序、开放层/精确 Schema
    CID、三档水位、嵌入提示、多行 Prompt、双通道 `readOnly` 与 `isDirty`
    保存回流）。
- **重构 `bundles/tower-app/`（`@ipab/tower-app` v3）**：
  - **数据模型与对称槽位**：`schemas/tower-project.json`、`src/shared/model.ts`、`src/shared/blueprint-bundle.ts`、`src/server/format.ts`
    升级为干净无 v2 兼容包袱的 `tower-project` v3（`blueprint/meta.yaml` +
    `blueprint/bundles/vNNNN-...z/` 与 `deliverables/<layerId>/`
    完全对称；`materializeBlueprintBundle` 计算字节一致的精确根 CID）；
  - **内联 App 归属与三级解析**：`src/server/inspector.ts` 统一扫描顶层
    `apps/blueprint/` 与 `apps/layers/<layerId>/`，移除旧 `blueprint/apps/`；
  - **Supervisor MCP Server 协同**：`src/server/app.ts` 新增 `put_blueprint`、将
    `record_supervisor_acceptance` 收口至 `confirm_consensus`、升级
    `update_blueprint` 物化独立 Blueprint 槽位，升级 `get_focus_context` /
    `set_focus` 为无脏态双焦点（`target: "layer" | "blueprint"`）；
  - **全屏无壳画布与立体悬浮 UX**：删除 `RulePane.tsx` 与
    `EmbeddedDeliverableFrame.tsx`，新建
    `layout.ts`、`mutation-queue.ts`、`FloatingCapsule.tsx`、`FloatingMenu.tsx`、`FloatingToast.tsx`、`EmbeddedSessionFrame.tsx`，重构
    `Workbench.tsx`、`api.ts`、`styles.css`、`main.tsx`（零壳层全屏画布、默认收起、磨砂玻璃 + 三层物理阴影可拖动胶囊 +
    `5px` 阈值 + 全屏透明 Drag
    Shield 防 iframe 吞事件、四象限自动避让单一三 Tab 浮层、单通道 FIFO 串行自动联动保存与轻量悬浮 Toast、通用
    `EmbedSlotKey` 上限 3 Keep-Alive 池与 `embedLifecycleGate`
    串行淘汰闸门、交付物与 Blueprint 双降级视图）；
  - **构建依赖与示例 CAR**：`bundles/tower-app/turbo.json`、`scripts/lib/tasks.mjs`、`src/shared/samples.ts`
    纳入 `@ipab/blueprint-editor#build` 并重建全套 v3 示例 CAR。
- **根目录工程集成**：
  - `eslint.config.js`：向浏览器 globals 规则追加
    `bundles/*/src/web/**/*.{ts,tsx}`；
  - `README.md` 与 `bundles/tower-app/README.md`：补充 `@ipab/blueprint-editor`
    与 `@ipab/tower-app` v3 说明；
  - `pnpm-lock.yaml`：同步新增工作区包 `@ipab/blueprint-editor`。

## 测试用例变更记录

- **新增**：
  - `bundles/blueprint-editor/test/model-codec.test.ts`（`TC-01`）
  - `bundles/blueprint-editor/test/server.test.ts`（`TC-02`）
  - `bundles/blueprint-editor/test/ui.test.tsx`（`TC-03`）
  - `bundles/tower-app/test/samples.test.ts`（Blueprint
    Schema 字节一致与全套 v3 自闭环 CAR 块完整性）
- **修改**：
  - `bundles/tower-app/test/reducer.test.ts`（`TC-04`、`TC-05`、`TC-06`）
  - `bundles/tower-app/test/session.test.ts`（`TC-07` 与 Embed Bridge）
  - `bundles/tower-app/test/workbench.test.tsx`（`TC-08`、`TC-09`、`TC-10`、`TC-11`）
- **删除**：无独立测试文件删除（旧 v2 视图断言随 `RulePane.tsx` /
  `EmbeddedDeliverableFrame.tsx` 移除并在 `workbench.test.tsx`
  中全面替换为 v3 测试套件）。
- **提交 commit**：`c61390c`

## 验证记录（验了哪些东西）

1. **`@ipab/blueprint-editor` 覆盖率与专项门禁**（commit `c61390c`）：
   - `pnpm --filter @ipab/blueprint-editor build`、`typecheck`、`eslint --max-warnings=0`：全部通过；
   - `pnpm --filter @ipab/blueprint-editor test-coverage`：3 文件 /
     14 用例全过，Statements `97.57%` / Branches `90.93%` / Functions `100%` /
     Lines `99.19%`（均 ≥ 90%）。
2. **`@ipab/tower-app` 覆盖率与专项门禁**（commit `c61390c`）：
   - `pnpm --filter @ipab/tower-app build`、`typecheck`、`eslint --max-warnings=0`：全部通过；
   - `pnpm --filter @ipab/tower-app test-coverage`：4 文件 /
     28 用例全过，Statements `97.03%` / Branches `90.16%` / Functions `96.50%` /
     Lines `98.13%`（均 ≥ 90%）。
3. **全仓根门禁（`TC-12`）**（commit `c61390c`）：
   - `pnpm check`（`format-check` + 全仓 13 个包 `build` + `typecheck` +
     `lint --max-warnings=0` + `test-ci`）：退出码 `0` 全部通过。
