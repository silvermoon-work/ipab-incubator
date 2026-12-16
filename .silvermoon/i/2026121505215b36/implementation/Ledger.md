# 实现记录（Ledger）：`@ipab/tower-app` v2 开放式嵌入式 App 渲染改造

## 实现内容（做了哪些东西）

- **代码提交 commit**：`1a71bbdc02f026c7061649280ee70732462d3ba4`（`feat(tower-app): implement v2 all-YAML CAS-inlined Tower Bundle, ipab.embed/v1 bridge, and 3-layer hetero demos`）
- **核心改动清单**：
  1. **Manifest 与精确 Schema v2**：
     - `bundles/tower-app/ipab.yaml` 新增
       `capabilities: [session.embed]`（构建期自动生成规范
       `resources/ipab-capabilities.v1.json`）；
     - `bundles/tower-app/schemas/tower-project.json` 升级为
       `contentType: "application/yaml"`、`kind: "tower-project"`、`version: 2`（Schema
       CID：`bafyreihwjjkcyxekpd63zchhutzsl4e6f5fvde6tje3gnufhjahhtewvk4`）；
     - `bundles/tower-app/package.json`、`turbo.json`、`pnpm-lock.yaml` 对齐最新
       `@ipab/app-sdk@0.1.0-rc.2`、`@ipab/mcp-apps-sdk@0.1.0-rc.4`、`@ipab/open-sdk@0.1.0-rc.7`、`@ipab/bundle@0.1.0-rc.15`、`@ipab/bundle-builder@0.1.0-rc.15`、`@ipab/cli@0.1.0-rc.25`。
  2. **全 YAML 模型、顺序+时间戳槽位与只追加共识归约（`bundles/tower-app/src/shared/`）**：
     - 新建 `yaml.ts`（确定性 UTF-8 YAML 序列化与多行 `|`
       块字面量支持，解析直接复用 `@ipab/bundle/data`
       `parseData(..., "application/yaml")`）；
     - 升级 `model.ts` 与 `reducer.ts`：确立
       `tower.yaml`、`blueprint/blueprint.yaml`、`deliverables/<layerId>/meta.yaml`
       单层档案袋与只追加 `consensusEvents[]` 多级水位爬升归约、精确 Schema
       CID 校验（含 `null` 开放探索层）、`base_changed` / `prompt_changed` /
       `revision_requested` 联动与非重估字段隔离、删层整袋保留及一键挂回。
  3. **服务端 `ipab.embed/v1`
     桥接、外部 Bundle 检视与自闭环 Codec（`bundles/tower-app/src/server/`）**：
     - 新建 `inspector.ts`：经由 Layer 0 `context.get` 读取任意交付物与内联目录
       `DirEntry.cid`、计算权威 `actualSchemaCid`、解析 `manifest.preview`
       与魔数校验的静态缩略图（≤ 512
       KiB），并提供运行期按预算递归收集待内联文件；
     - 新建 `embed-bridge.ts`：封装 `ipab.embed/v1` 四方法（`open` / `rpc` /
       `events` / `detach`）、归属校验、未授权时返回含
       `IPAB_SESSION_EMBED_ALLOWLIST=<appCid>` 指引的
       `capability_not_granted`，以及 `onShutdownRequest` 并行 `negotiate-close`
       清理；
     - 升级 `format.ts`、`app.ts`、`main.ts`：全 YAML 多文件读写、`save()`
       自动将新版交付物内联到下一个
       `deliverables/<layerId>/bundles/v<NNNN>-<YYYYMMDD>-<HHMMSS>z/` 槽位并用
       `createCardPreviewPatch` 刷新根目录 `.bundle-preview.yaml`；注册全部 v2
       MCP Queries/Operators（缩略图经 `read_layer_preview` 与 `read_tower`
       隔离）。
  4. **Director 工作台前端与可嵌套 Editor
     Wrapper（`bundles/tower-app/src/web/`）**：
     - 删除硬编码的 `SlidesPreview.tsx` 与 `DeliverablePreview.tsx`；
     - 新建 `EmbeddedDeliverableFrame.tsx`：基于
       `createEmbeddedSessionHostBridge`（Mode A `frameUrl`）、单调
       `generationRef` 防切层竞态、聚焦模式 `updateControlParams`
       热切换、只读/编辑切换、**裸 CID 嵌入 + `transport.rpc` 拦截
       `save`/`open_save` 与 `onStatusChanged` 读取
       `retainedBundleCid ?? confirmedCid`
       双路径去重回流**，以及覆盖全部降级/错误/未授权状态的统一 Card
       Preview 降级面板；
     - 升级
       `Workbench.tsx`、`RulePane.tsx`、`api.ts`、`main.tsx`、`styles.css`：左栏倒塔脊柱与底部历史抽屉呈现 Card
       Preview 缩略图、右栏新增可展开共识历史时间线与通用 `anchor` 修订意见。
  5. **三层异构单根自闭环示范 CAR 构建（`bundles/tower-app/scripts/lib/tasks.mjs`、`src/shared/samples.ts`）**：
     - 通过 `encodeBundleCar(..., { imports })` 构建
       `dist/app.car`、`l1-brief-note.car`、`l1-brief-note-v2.car`、`l2-architecture-uml.car`（自带真实 PNG
       Card Preview 缩略图）、`l3-delivery-draft.car`、`tower-hetero-demo.car`
       与 `tower-hetero-reeval.car`（内联
       `open-note`、`uml-editor`、`weekly-draft-editor` 三个真实 App Bundle 至
       `blueprint/apps/<layerId>/`）。

## 测试用例变更记录

- **新增 / 覆盖**：
  - `bundles/tower-app/test/reducer.test.ts`：覆盖
    `TC-01`（全 YAML 编解码、顺序+UTC 槽位、超预算
    `inlined: false`、`.bundle-preview.yaml`）、`TC-02`（按层内联 App 三级解析、CAS 去重、删层整袋保留与挂回）、`TC-03`（只追加
    `consensusEvents[]`
    水位爬升、精确 Schema 校验与不可达处理）、`TC-04`（跨层重估联动与非重估字段隔离）。
  - `bundles/tower-app/test/session.test.ts`：覆盖 `TC-05`（`ipab.embed/v1`
    转发、`embedId` 归属隔离、`scoped-app`
    错误透传与未授权降级）、`TC-06`（`onShutdownRequest` 并行卸载）、`TC-10`（v2
    MCP 工具契约、缩略图隔离、乐观锁与控塔纪律）、`TC-11`（`resources/ipab-capabilities.v1.json`
    与单根自闭环 CAR 导入结构校验）。
  - `bundles/tower-app/test/workbench.test.tsx`：覆盖 `TC-07`（Mode A `frameUrl`
    挂载、快速切层 `generationRef`
    防竞态、聚焦热切换、只读/可写重开）、`TC-08`（裸 CID 嵌入铁律、双路径 `save`
    回流去重与联动重估）、`TC-09`（Card
    Preview 三处复用、共识历史时间线与全量降级视图）。
- **修改**：将上述 3 个测试文件从 v1 内联 Slides 模型全面重构为 v2 嵌入式异构模型与协议测试。
- **删除**：移除了 v1 Slides 专属预览与内联文本编辑器用例。
- **提交 commit**：`1a71bbdc02f026c7061649280ee70732462d3ba4`

## 验证记录（验了哪些东西）

- **全仓质量门禁验证**：针对包含 commit
  `1a71bbdc02f026c7061649280ee70732462d3ba4` 的最终代码执行根级
  `pnpm check`（涵盖 `prettier --check`、`turbo run build` 全仓 11 包构建与 CAR
  Schema 校验、`tsc --noEmit` +
  `turbo run typecheck`、`eslint --max-warnings=0`、`turbo run test-ci`），**退出码 0，全部通过**（其中
  `@ipab/tower-app` 14/14 自动化测试用例全部通过）。
- **关键构建产物 CID 校验**：
  - `bundles/tower-app/dist/app.car`：`bafybeih27mdvs56ugoqnvhau362xcfom6qq6qxziy2emxueocsxggbsxxe`（`Entry validation: validated`）
  - `bundles/tower-app/dist/samples/tower-hetero-demo.car`：`bafybeiber4wzzgdccvyd6rbpjn6dwdyuxc5hhvunl5tmtysigaimwjoxsa`（`Entry validation: validated`）
  - `bundles/tower-app/dist/samples/tower-hetero-reeval.car`：`bafybeihhoyrdxbym64kwd5yoc77rveljgelvfypqtnrpqc7dxm7s5ypfq4`（`Entry validation: validated`）
