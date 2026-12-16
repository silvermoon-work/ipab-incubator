# 部署记录（Ledger）：`@ipab/tower-app` v2 开放式嵌入式 App 渲染改造（本地 `local` Swarm）

> 本文件记录 Silvermoon Idea `2026121505215b36`（`tower-embedded-apps`）的本地
> `local`
> Swarm 发布台账、双轨真实 Daemon 自测结果、已暴露的 Windows 运行时阻塞项及用户验收指引。

## 部署内容（部署了哪些东西）

- **代码快照与前置提交**：
  - `1a71bbdc02f026c7061649280ee70732462d3ba4`：`feat(tower-app): implement v2 all-YAML CAS-inlined Tower Bundle, ipab.embed/v1 bridge, and 3-layer hetero demos`
  - `f359920`：`docs(tower-embedded-apps): record implementation Ledger for @ipab/tower-app v2`
  - `9f52cf8`：`chore(tower-embedded-apps): submit and accept implementation stage (delegated)`
- **目标环境**：
  - 本机 `local`
    Swarm（`https://example.invalid/v1/0000000000000000/0000000000000000`），仅发布至
    `--swarm local`（未触碰远端 Swarm
    `scott-fleet`，未重启/修改用户默认 Daemon）；
  - IPAB CLI：`@ipab/cli@0.1.0-rc.25`（全局与工作区版本一致）。
- **精确 Bundle Type Schema v2
  CID（`tower-project.json`，`application/yaml`）**：
  - `bafyreihwjjkcyxekpd63zchhutzsl4e6f5fvde6tje3gnufhjahhtewvk4`
- **已发布至 `local` Swarm 的 v2 App Bundle 与三层异构单根自闭环示范 CAR**：

| Swarm 路径                          | 类型                       | Artifact CID                                                  | Content CID                                                   | 大小 / 校验摘要                                                                                                                                                                                |
| ----------------------------------- | -------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ipab://local/apps/tower-app`       | App Bundle（Tower v2）     | `bafybeicoj2ado3d5zs2poqu5xgz3ih6wxx3a2lknzj2jfyc4v2or3ctig4` | `bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm` | `3,518,563 bytes`（108 blocks），`Entry validation: validated`；`resources/ipab-capabilities.v1.json` 声明 `{"version":1,"capabilities":["session.embed"]}`                                    |
| `ipab://local/towers/hetero-demo`   | Content Bundle（三层异构） | `bafybeickev4jt562qy2scfmjefdjktgstcct3he63w3ysb6i2svmm7xbxq` | `bafybeiber4wzzgdccvyd6rbpjn6dwdyuxc5hhvunl5tmtysigaimwjoxsa` | `12,518,369 bytes`（140 files / 46 dirs），`Entry validation: validated`；单根 CAS 内联 `l1-brief`、`l2-architecture`、`l3-delivery` 交付物及 3 个真实领域 App Bundle                          |
| `ipab://local/towers/hetero-reeval` | Content Bundle（跨层重估） | `bafybeiho7o5z2bubrun6h76ph6vv2sxto36fypifweekj4rpbirjx5sxj4` | `bafybeihhoyrdxbym64kwd5yoc77rveljgelvfypqtnrpqc7dxm7s5ypfq4` | `12,521,408 bytes`（223 blocks），`Entry validation: validated`；`l1-brief` 升级至 v2（`bafybeiacefnhoh7g6pxmkwnk335navxk7zzz4khk4b4s24ybhwrlmr3od4`），`l2-architecture`/`l3-delivery` 待重估 |

- **单根 CAR 内联资产清单（已验证均包含于 `hetero-demo` / `hetero-reeval`
  单根 CAR 块中）**：
  - `blueprint/apps/l1-brief`（`@ipab/open-note`）：`bafybeigpwnq2yo24qrnuwd5ciyemsv2p336q367kaukc7v27n54wqykxqq`
  - `blueprint/apps/l2-architecture`（`@ipab/uml-editor`）：`bafybeibwsykel3tzfi7hz2xhlvko53geh7rd3xtt7sthzx7snwkiqoqd34`
  - `blueprint/apps/l3-delivery`（`@ipab/weekly-draft-editor`）：`bafybeigzlklkv6iiepq5kawkpdxgon4d344q2vwhv6ya7ge2q2rm5sro2i`
  - `l1-brief` 交付物（Schema
    `bafyreibjsgv6lx4gnz75ie5bufxy2akoiuewnwlmvwzopuhkpfr2iwupmi`）：v1
    `bafybeicscqseixped3wa7au7nmuv5kspqjbm76q5b4kj4pje6er6qiyfei` / v2
    `bafybeiacefnhoh7g6pxmkwnk335navxk7zzz4khk4b4s24ybhwrlmr3od4`
  - `l2-architecture` 交付物（Schema
    `bafyreichn6orkodoxroxi5hirk66af4y3hpbbrt3jrpe4nuky7kijmbfbm`）：`bafybeia72xeyorb3xttzq7goar5npszfo62xmzjwhhd7ebvjgejgn2qdli`（自带
    `.bundle-preview.yaml` + 真实 PNG 缩略图）
  - `l3-delivery` 交付物（Schema
    `bafyreidddv664rvysgbdcuwsn5qotoiutjrug4nzpozodaj5mal2rin7dm`）：`bafybeihslddupi6fwcz3xzqb7h4ns7a62whuklortv6qllgeypceockyka`
- **Schema → App 默认绑定（`local` Swarm）**：
  - `bafyreihwjjkcyxekpd63zchhutzsl4e6f5fvde6tje3gnufhjahhtewvk4` →
    `bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm`（已通过
    `ipab --swarm local binding resolve` 校验）。
- **活跃 `local` Swarm 会话状态**：
  - 当前默认 Daemon（`PID 38284`, Port `50071`,
    `C:\Users\leescott.REDMOND\AppData\Local\ipab`）上
    **暂无预拉起的活跃 Tower 会话**（实测
    `ipab --swarm local open ipab://local/towers/hetero-reeval --no-open`
    触发下述 Windows 15s 启动超时阻塞 `e25067cb-7dfa-4a7a-9b21-5d70574b1df1`）。

## Agent 自测记录（验了哪些东西）

### 1. `local` Swarm 发布与绑定校验（通过）

- 执行 `ipab --swarm local fs publish` 发布
  `apps/tower-app`、`towers/hetero-demo`、`towers/hetero-reeval`，并通过
  `fs stat` 与 `fs cat .../entry.json` 核验 Artifact CID 与 Content CID。
- 执行
  `ipab --swarm local binding set bafyreihwjjkcyxekpd63zchhutzsl4e6f5fvde6tje3gnufhjahhtewvk4 bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm --replace`
  并经 `binding resolve` 确认生效。

### 2. Track A 真实 Daemon 自测（`TC-11` / `TC-13` 降级与持久化，部分通过 + 暴露阻塞项）

- **在用户默认 Daemon 上实测打开 `ipab://local/towers/hetero-reeval`**：
  - 首次尝试时默认 Daemon（旧进程 `PID 28424`）指向已删除 worktree 报错
    `MODULE_NOT_FOUND`；随后默认 Daemon 更新为新进程 `PID 38284`（Port
    `50071`，Started At `2026-12-16T09:29:47.303Z`）后复测
    `ipab --swarm local open ipab://local/towers/hetero-reeval --no-open`，稳定复现与隔离 Daemon 相同的 Windows
    15s 启动超时阻塞（阻塞项 2A）：`Error: Starting open app for session e25067cb-7dfa-4a7a-9b21-5d70574b1df1 timed out after 15000ms.`（全程未主动重启/改动用户默认 Daemon）。
- **在干净隔离的 `--state-dir` `@ipab/cli@0.1.0-rc.25` Daemon（未设置
  `IPAB_SESSION_EMBED_ALLOWLIST`）中实测**：
  - **单根导入验证**：仅导入 `app.car`（108 blocks）与
    `tower-hetero-reeval.car`（223 blocks）后，三层交付物与 `blueprint/apps/*`
    均已存在于隔离 blockstore 中，`fs ls ipfs://<reevalCid>/blueprint/apps`
    准确列出 3 个内联 App CID。
  - **直接打开 12.5 MB 46-目录单根 CAR 暴露超时阻塞（阻塞项 2A）**：直接执行
    `open <reevalCid>` 或 `open <demoCid>` 时，虽然 `app.cjs` 直接执行仅耗时
    `1.387s`，但在 Windows 隔离 Daemon 下触发
    `Error: Starting open app for session ... timed out after 15000ms.`（即使剔除
    `blueprint/apps/*/source/` 降至 42 文件 / 24 目录仍超时）。
  - **使用相同隔离 blockstore 中的 8 文件 / 5 目录最小投影打开
    `@ipab/tower-app`（全部功能验证通过）**：
    - `read_tower`：返回
      `embedAvailable: false`、`appCid: bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm`、`consensusCount: 1`、`reevaluationCount: 2`；三层
      `l1-brief`、`l2-architecture`、`l3-delivery` 均 `reachable: true`
      且精确 Schema CID 匹配，且缩略图二进制已与 `read_tower`
      隔离（`hasInlineThumbBytesInReadTower: false`）。
    - `read_layer_preview`（L2
      `bafybeia72xeyorb3xttzq7goar5npszfo62xmzjwhhd7ebvjgejgn2qdli`）：从单根 CAR 块成功读取真实 PNG
      `data:image/png;base64,...`（长度 `40,102`
      字符，`source: "preview-file"`，`title: "Order Checkout System"`）。
    - `embed_open`（L2，未授权默认模式，`TC-13`）：平滑返回
      `{ available: false, reason: "capability_not_granted", appCid: "bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm", message: "...IPAB_SESSION_EMBED_ALLOWLIST=bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm..." }`。
    - `session view --no-open`：返回可达 URL，HTTP `GET` 实测
      `200 OK`（`text/html; charset=utf-8`）。
    - `put_deliverable` + `save`：成功生成新不可变检查点
      `bafybeigjxcbldsb4cxzqeazjnfl6pm6cdufqhly7px7umedz23s2ooaj4m`（`status: "saved"`,
      `revision: 1`, `uri: null`）。

### 3. Track B 授权嵌入式 App 会话自测（`TC-12`，授权生效但 Windows 8s 握手超时阻塞）

- 在隔离 `--state-dir` Daemon 启动时注入
  `IPAB_SESSION_EMBED_ALLOWLIST=bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm`，仅导入
  `app.car` 与 `tower-hetero-demo.car`：
  - **权限授予已验证生效**：`read_tower` 返回 `embedAvailable: true`（证明
    `resources/ipab-capabilities.v1.json` + allowlist 校验在真实
    `@ipab/cli@0.1.0-rc.25` Daemon 中工作正常）。
  - **真实 `embed_open` 暴露 Windows 8s 握手超时阻塞（阻塞项 2B）**：对
    `l1-brief`（`open-note`）、`l2-architecture`（`uml-editor`）、`l3-delivery`（`weekly-draft-editor`）依次调用
    `embed_open`（含暖机重试），均在 **`~8.5s`** 时返回
    `{ available: true, ok: false, code: "EMBED_REVOKED", message: "Embedding scope was revoked." }`。
  - **根因定位（已查证 `@ipab/cli@0.1.0-rc.25` 源码）**：
    1. `@ipab/cli@0.1.0-rc.25` 的 `state-storage-windows.js` 在 Windows 上通过
       `execFileSync("powershell.exe", ...)` 同步执行 ACL 预检，导致即使最轻量的
       `open-note` 单次启动也耗时 `9.4s–11.0s`（i9-10900X，CPU 负载 16%）；
    2. `daemon-embed-session.js` 中
       `DEFAULT_EMBED_LIMITS_CONFIG.initHandshakeTimeoutMs` 硬编码为 `8_000`
       ms（8s），超时即 abort 握手并抛出
       `EMBED_REVOKED: "Embedding scope was revoked."`；
    3. `daemon-session-registry.js` 中 `DEFAULT_STARTUP_TIMEOUT_MS` 硬编码为
       `15_000` ms（15s），在 Windows 上对 46 目录单根自闭环 CAR 执行
       `@ipab/open-sdk` 串行 `listBundleFiles()` 遍历时触发 15s 启动超时。
    4. 因上述阻塞，`embed_rpc`（`update_note` +
       `save`）未能在本机 Windows 环境下通过未修改的 `@ipab/cli@0.1.0-rc.25`
       完成闭环验证（此前单元测试 `TC-05..TC-08` 已验证协议与前端回流逻辑）。
- **清理确认**：全部隔离 Daemon 均已停止，临时 `.ipab-tower-*`
  目录已彻底删除，用户默认 Daemon 未受影响。

## 用户验收指引

1. **按需配置 `IPAB_SESSION_EMBED_ALLOWLIST`
   重启 Daemon（开启实时嵌入式渲染能力）**：
   ```powershell
   # Windows PowerShell（使用已发布的 Tower v2 APP_CID）
   $env:IPAB_SESSION_EMBED_ALLOWLIST = "bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm"
   ipab daemon restart
   ```
   ```sh
   # macOS / Linux（不受 Windows powershell.exe 状态预检延迟影响，推荐用于完整 TC-11/TC-12 实测）
   IPAB_SESSION_EMBED_ALLOWLIST=bafybeigf4tzoi54dnw7gbieuu7yldx7darumvibzayy5rtu3b6xpxyqctm ipab daemon restart
   ```
2. **优先通过 MCP Apps 打开工作台会话**（而非仅弹窗外部浏览器）：
   - 在支持 `ipab` MCP 工具的宿主中，调用 `session_open` 打开：
     - `ipab://local/towers/hetero-reeval`（推荐先验跨层重估）
     - `ipab://local/towers/hetero-demo`（三层异构常规示范）
   - 再调用 `session_view`（`viewUri: "ui://ipab-tower/workbench"`）在 MCP
     Apps 内嵌面板中直接操作验收；或通过 CLI 执行：
     ```sh
     ipab --swarm local open ipab://local/towers/hetero-reeval
     ipab --swarm local open ipab://local/towers/hetero-demo
     ```
3. **关于 Windows 平台已知阻塞的后续决策**：
   - 如在当前 Windows 机器上遇到 `15000ms` 启动超时或 `embed_open` 8s
     `EMBED_REVOKED`，原因已定位为 `@ipab/cli@0.1.0-rc.25` 在 Windows 上的同步
     `powershell.exe` ACL 预检与硬编码超时（15s / 8s），且 `app.car`
     构建物顺带打包了 `source/coverage/` 与 `source/.turbo/`（80 文件 / 3.5
     MB）。
   - 建议在决定是否接受 `deployment` 前，确认：(a) 在 macOS/Linux 上复验
     `TC-11`/`TC-12`；或 (b) 推进上游 `@ipab/cli`
     修复 Windows 状态存储同步开销与超时，同时瘦身 Tower 示范 CAR 的目录深度后再复验。
4. **验收确认**：完成亲手验证并确认处置方案后，告知我明确决定（接受或返工），再按
   `consensus` 策略记录 `deployment` 的 `accept`（`authority: "user"`）。
