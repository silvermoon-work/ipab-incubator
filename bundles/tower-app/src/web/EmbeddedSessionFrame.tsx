import type {
  EmbedControlParamsInput,
  EmbedDegradedReason,
  EmbeddedSessionFrameState,
  EmbedRpcRequest,
  EmbedSessionHandle,
  EmbedSessionSnapshot,
} from "@ipab/mcp-apps-sdk/view";
import type {
  EmbeddedSessionHostBridge,
  OpenEmbeddedSessionHostBridgeOptions,
} from "@ipab/open-sdk/editor/view";
import { useEffect, useRef, useState } from "react";
import {
  CONSENSUS_LEVEL_LABEL,
  extractSlotFromActivePath,
  shortCid,
  type BlueprintChange,
  type BlueprintSlotMeta,
  type DeliverableInspection,
  type DeliverablePreviewCard,
  type TowerBlueprint,
} from "../shared/model.js";
import type { TowerEmbedTransportClient } from "./api.js";
import type { EmbedLifecycleGate, EmbedSlotKey } from "./layout.js";

export type HostBridgeFactory = (
  options: OpenEmbeddedSessionHostBridgeOptions,
) => EmbeddedSessionHostBridge;

export type AppSourceKind =
  "inline" | "blueprint" | "blueprint_meta" | "swarm_default";

export interface EmbeddedSessionFrameProps {
  readonly slotKey: EmbedSlotKey;
  readonly targetKind: "deliverable" | "blueprint";
  readonly targetLabel: string;
  readonly bundleCid: string;
  readonly resolvedAppCid: string | null;
  readonly appSource: AppSourceKind;
  readonly viewUri?: string;
  readonly readOnly: boolean;
  readonly viewportHeight: number;
  readonly embedAvailable: boolean;
  readonly towerAppCid: string | null;
  readonly transportClient: TowerEmbedTransportClient;
  readonly lifecycleGate: EmbedLifecycleGate;
  readonly createHostBridge: HostBridgeFactory;
  readonly onBundleSaved: (newCid: string) => void;
  readonly expectedSchemaCid?: string | null;
  readonly deliverableInspection?: DeliverableInspection;
  readonly previewCard?: DeliverablePreviewCard | null;
  readonly blueprint?: TowerBlueprint;
  readonly blueprintMeta?: BlueprintSlotMeta;
  readonly lastBlueprintChange?: BlueprintChange;
}

type FallbackInfo =
  | {
      readonly kind: "capability_not_granted";
      readonly title: string;
      readonly detail: string;
      readonly allowlistCmd: string;
    }
  | {
      readonly kind: "degraded";
      readonly code: string;
      readonly title: string;
      readonly detail: string;
      readonly webUrl?: string;
    }
  | {
      readonly kind: "error";
      readonly code: string;
      readonly title: string;
      readonly detail: string;
    };

export const APP_SOURCE_LABEL: Readonly<Record<AppSourceKind, string>> = {
  inline: "内联",
  blueprint: "蓝图指定",
  blueprint_meta: "蓝图指定",
  swarm_default: "Swarm 默认",
};

export function buildFullscreenControlParams(
  readOnly: boolean,
  viewportHeight: number,
): EmbedControlParamsInput {
  return {
    displayMode: "fullscreen",
    readOnly,
    sizing: {
      mode: "fixed",
      width: { kind: "fill" },
      height: Math.max(320, viewportHeight),
    },
  };
}

export function describeEmbedError(
  code: string,
  fallbackMessage: string,
  targetKind: "deliverable" | "blueprint" = "deliverable",
): { readonly title: string; readonly detail: string } {
  switch (code) {
    case "EMBED_NO_APP_BOUND":
      return {
        title: "未找到绑定的 IPAB App",
        detail:
          targetKind === "blueprint"
            ? "当前项目既未在 apps/blueprint/ 内联 Blueprint Editor，也未配置 Swarm 默认绑定，已切换为只读结构摘要视图。"
            : "当前层既未在 apps/layers/<layerId>/ 内联 App，也未配置蓝图或 Swarm 默认 Schema 绑定，无法自动内嵌打开。",
      };
    case "EMBED_FORBIDDEN":
      return {
        title: "嵌入请求被宿主策略禁止（EMBED_FORBIDDEN）",
        detail:
          fallbackMessage ||
          "当前 Tower 会话按最小权限 scoped-app 运行，仅允许按目标 Content Bundle CID 发起嵌入。",
      };
    case "EMBED_CYCLE_DETECTED":
      return {
        title: "检测到嵌套环路（EMBED_CYCLE_DETECTED）",
        detail: "禁止在父子会话祖先链中形成递归自嵌环路，已安全拦截。",
      };
    case "EMBED_SELF_FORBIDDEN":
    case "EMBED_SELF_APP_FORBIDDEN":
      return {
        title: "禁止同 App 递归自嵌（EMBED_SELF_APP_FORBIDDEN）",
        detail: "不允许在嵌入路径上重复打开同一个 App，避免无限嵌套。",
      };
    case "EMBED_QUOTA_EXCEEDED":
      return {
        title: "并发嵌入会话数达到上限（EMBED_QUOTA_EXCEEDED）",
        detail:
          "单个父会话同时活跃的子嵌入数量已达 Daemon 配额上限，请稍后重试或切换槽位释放旧会话。",
      };
    case "EMBED_READ_ONLY":
      return {
        title: "当前处于只读嵌入模式（EMBED_READ_ONLY）",
        detail:
          "如需编辑并保存修改，请在悬浮菜单「会话」Tab 中切换为「可编辑」。",
      };
    case "EMBED_NO_UI":
      return {
        title: "目标 App 无交互界面（EMBED_NO_UI）",
        detail:
          "该目标绑定的 App 为无头（headless）模式，仅支持 MCP 工具访问。",
      };
    case "EMBED_INIT_TIMEOUT":
      return {
        title: "嵌入式子 App 初始化超时（EMBED_INIT_TIMEOUT）",
        detail:
          fallbackMessage ||
          "子 App 在超时预算内未能完成启动或视图握手，可重试切换或使用下方独立命令打开。",
      };
    case "EMBED_REVOKED":
      return {
        title: "嵌入会话权限已回收（EMBED_REVOKED）",
        detail: "宿主已回收该嵌入会话授权，可尝试重新切换目标再次打开。",
      };
    default:
      return {
        title: `嵌入式会话异常（${code}）`,
        detail:
          fallbackMessage || "无法加载嵌入式 App，已切换至结构化降级只读视图。",
      };
  }
}

export function describeDegradedReason(
  reason: EmbedDegradedReason,
): FallbackInfo {
  switch (reason.kind) {
    case "blocked-by-host-csp":
      return {
        kind: "degraded",
        code: "blocked-by-host-csp",
        title: "宿主 CSP 限制了内嵌加载",
        detail: `内容安全策略 ${reason.violatedDirective} 拦截了 ${reason.blockedUri}，请确认 Daemon 放行 frame-src 或使用独立命令打开。`,
      };
    case "mount-timeout":
      return {
        kind: "degraded",
        code: "mount-timeout",
        title: "子 App 视图挂载超时",
        detail: `等待内嵌 iframe 挂载超过 ${String(reason.elapsedMs)}ms，已切换为降级视图。`,
      };
    case "init-timeout":
      return {
        kind: "degraded",
        code: "init-timeout",
        title: "子 App MCP 握手初始化超时",
        detail: `子 App 页面已加载，但超过 ${String(reason.elapsedMs)}ms 未完成协议握手。`,
      };
    case "web-app-only":
      return {
        kind: "degraded",
        code: "web-app-only",
        title: "目标为独立 Web App（不支持 MCP Apps 内嵌）",
        detail: `请直接在新标签页打开 ${reason.webUrl} 或使用下方独立打开命令。`,
        webUrl: reason.webUrl,
      };
    case "no-ui":
      return {
        kind: "degraded",
        code: "no-ui",
        title: "目标 App 无交互界面（Headless）",
        detail: "该 App 未声明前端 UI 视图，请参考下方结构化预览与文件清单。",
      };
    case "child-crashed":
      return {
        kind: "degraded",
        code: "child-crashed",
        title: "内嵌子 App 意外退出",
        detail: `子会话已终止（状态：${reason.status}${reason.reason ? `，原因：${reason.reason.code}` : ""}），不影响悬浮胶囊控塔。`,
      };
  }
}

export function extractSavedBundleCidFromRpc(
  req: EmbedRpcRequest,
  resPayload: unknown,
): string | null {
  if (req.payload.method !== "tools/call") return null;
  const toolName = req.payload.params?.["name"];
  if (toolName !== "save" && toolName !== "open_save") return null;
  if (!resPayload || typeof resPayload !== "object") return null;
  const result = (resPayload as Record<string, unknown>)["result"];
  if (!result || typeof result !== "object") return null;
  const sc = (result as Record<string, unknown>)["structuredContent"];
  if (!sc || typeof sc !== "object") return null;
  const record = sc as Record<string, unknown>;
  if (
    record["status"] === "saved" &&
    typeof record["bundleCid"] === "string" &&
    record["bundleCid"].length > 0
  ) {
    return record["bundleCid"];
  }
  return null;
}

function summarizePrompt(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, " ").trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137)}…` : singleLine;
}

export function EmbeddedSessionFrame({
  slotKey,
  targetKind,
  targetLabel,
  bundleCid,
  resolvedAppCid,
  appSource,
  viewUri,
  readOnly,
  viewportHeight,
  embedAvailable,
  towerAppCid,
  transportClient,
  lifecycleGate,
  createHostBridge,
  onBundleSaved,
  expectedSchemaCid,
  deliverableInspection,
  previewCard,
  blueprint,
  blueprintMeta,
  lastBlueprintChange,
}: EmbeddedSessionFrameProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<EmbeddedSessionHostBridge | null>(null);
  const activeEmbedIdRef = useRef<string | null>(null);
  const generationRef = useRef<number>(0);
  const lastReportedCidRef = useRef<string>(bundleCid);
  const viewportHeightRef = useRef<number>(viewportHeight);
  viewportHeightRef.current = viewportHeight;
  const onSavedRef = useRef(onBundleSaved);
  onSavedRef.current = onBundleSaved;

  const [phase, setPhase] = useState<
    "opening" | "mounting" | "ready" | "fallback"
  >("opening");
  const [fallback, setFallback] = useState<FallbackInfo | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<
    "allowlist" | "openCmd" | null
  >(null);

  const effectivePreview =
    previewCard ?? deliverableInspection?.preview ?? null;
  const openCommand = resolvedAppCid
    ? `ipab open ${bundleCid} --app ${resolvedAppCid}`
    : `ipab open ${bundleCid}`;

  useEffect(() => {
    lastReportedCidRef.current = bundleCid;
  }, [bundleCid]);

  // Hot-update fullscreen height on window.resize without reopening child session
  useEffect(() => {
    if (!bridgeRef.current) return;
    bridgeRef.current.updateControlParams(
      buildFullscreenControlParams(readOnly, viewportHeight),
    );
  }, [readOnly, viewportHeight]);

  // Open / reopen embedded session gated behind shared embedLifecycleGate
  useEffect(() => {
    const myGen = ++generationRef.current;

    const cleanupActive = (): Promise<void> => {
      const prevBridge = bridgeRef.current;
      bridgeRef.current = null;
      const prevId = activeEmbedIdRef.current;
      activeEmbedIdRef.current = null;
      if (!prevBridge && !prevId) {
        return Promise.resolve();
      }
      return lifecycleGate.enqueueCleanup(async () => {
        if (prevBridge) {
          await prevBridge.teardown("embed-replaced").catch(() => {
            // Best-effort teardown; still detach child embed.
          });
        }
        if (prevId) {
          await transportClient
            .embedDetach({ embedId: prevId, dirtyPolicy: "negotiate-close" })
            .catch(() => {
              // Best-effort detach of previous child embed.
            });
        }
      });
    };

    void cleanupActive();

    if (!embedAvailable) {
      const appPlaceholder = towerAppCid ?? "<TOWER_APP_CID>";
      setPhase("fallback");
      setFallback({
        kind: "capability_not_granted",
        title:
          targetKind === "blueprint"
            ? "未授予 session.embed 嵌入能力（Blueprint 只读摘要视图）"
            : "未授予 session.embed 嵌入能力（降级展示 Card Preview）",
        detail:
          "当前 IPAB Daemon 未将此 Tower App 加入嵌入式会话白名单，已切换为结构化只读视图，不影响悬浮胶囊控塔。",
        allowlistCmd: `IPAB_SESSION_EMBED_ALLOWLIST=${appPlaceholder}`,
      });
      return () => {
        void cleanupActive();
      };
    }

    setPhase("opening");
    setFallback(null);

    const reportSavedCid = (candidate: string | null | undefined) => {
      if (!candidate) return;
      if (candidate === bundleCid || candidate === lastReportedCidRef.current) {
        return;
      }
      lastReportedCidRef.current = candidate;
      onSavedRef.current(candidate);
    };

    const mountHandle = (handle: EmbedSessionHandle) => {
      if (generationRef.current !== myGen) {
        void lifecycleGate.enqueueCleanup(async () => {
          await transportClient
            .embedDetach({
              embedId: handle.embedId,
              dirtyPolicy: "negotiate-close",
            })
            .catch(() => undefined);
        });
        return;
      }

      activeEmbedIdRef.current = handle.embedId;

      if (handle.uiKind === "web-app") {
        setPhase("fallback");
        setFallback(
          describeDegradedReason({
            kind: "web-app-only",
            webUrl: handle.webUrl,
          }),
        );
        return;
      }
      if (handle.uiKind === "none") {
        setPhase("fallback");
        setFallback(describeDegradedReason({ kind: "no-ui" }));
        return;
      }

      const iframe = iframeRef.current;
      if (!iframe) {
        setPhase("fallback");
        setFallback({
          kind: "error",
          code: "OPERATION_FAILED",
          title: "嵌入视图容器尚未就绪",
          detail: "未找到可用的 iframe 挂载节点，已切换至降级视图。",
        });
        return;
      }

      setPhase("mounting");
      const bridge = createHostBridge({
        handle,
        iframe,
        container: containerRef.current,
        generation: myGen,
        controlParams: buildFullscreenControlParams(
          readOnly,
          viewportHeightRef.current,
        ),
        transport: {
          async rpc(req) {
            const response = await transportClient.embedRpc(req);
            const savedCid = extractSavedBundleCidFromRpc(
              req,
              response.payload,
            );
            if (savedCid) {
              reportSavedCid(savedCid);
            }
            return response;
          },
          events(req) {
            return transportClient.embedEvents(req);
          },
        },
        onStateChange(nextState: EmbeddedSessionFrameState) {
          if (generationRef.current !== myGen) return;
          if (nextState.phase === "ready") {
            setPhase("ready");
            setFallback(null);
          } else if (nextState.phase === "degraded") {
            setPhase("fallback");
            setFallback(describeDegradedReason(nextState.reason));
          } else if (nextState.phase === "error") {
            const info = describeEmbedError(
              nextState.code,
              nextState.message,
              targetKind,
            );
            setPhase("fallback");
            setFallback({
              kind: "error",
              code: nextState.code,
              title: info.title,
              detail: info.detail,
            });
          }
        },
        onReady() {
          if (generationRef.current !== myGen) return;
          setPhase("ready");
          setFallback(null);
        },
        onStatusChanged(snapshot: EmbedSessionSnapshot) {
          if (generationRef.current !== myGen) return;
          if (!snapshot.dirty) {
            const candidate =
              snapshot.retainedBundleCid ?? snapshot.confirmedCid;
            reportSavedCid(candidate);
          }
        },
        onClosed(event) {
          if (generationRef.current !== myGen) return;
          if (event.status === "crashed" || event.status === "interrupted") {
            setPhase("fallback");
            setFallback(
              describeDegradedReason({
                kind: "child-crashed",
                status: event.status,
                reason: event.reason,
              }),
            );
          }
        },
        onError(error) {
          if (generationRef.current !== myGen) return;
          const info = describeEmbedError(
            error.code,
            error.message,
            targetKind,
          );
          setPhase("fallback");
          setFallback({
            kind: "error",
            code: error.code,
            title: info.title,
            detail: info.detail,
          });
        },
      });
      bridgeRef.current = bridge;
    };

    void lifecycleGate
      .waitForPendingCleanups()
      .then(() => {
        if (generationRef.current !== myGen) return null;
        return transportClient.embedOpen({
          kind: "target",
          target: bundleCid,
          appCid: resolvedAppCid ?? null,
          viewUri: viewUri ?? null,
          readOnly,
        });
      })
      .then((res) => {
        if (!res) return;
        if (generationRef.current !== myGen) {
          if (res.available && res.ok) {
            void lifecycleGate.enqueueCleanup(async () => {
              await transportClient
                .embedDetach({
                  embedId: res.handle.embedId,
                  dirtyPolicy: "negotiate-close",
                })
                .catch(() => undefined);
            });
          }
          return;
        }
        if (!res.available) {
          const appPlaceholder = res.appCid ?? towerAppCid ?? "<TOWER_APP_CID>";
          setPhase("fallback");
          setFallback({
            kind: "capability_not_granted",
            title:
              targetKind === "blueprint"
                ? "未授予 session.embed 嵌入能力（Blueprint 只读摘要视图）"
                : "未授予 session.embed 嵌入能力（降级展示 Card Preview）",
            detail: res.message,
            allowlistCmd: `IPAB_SESSION_EMBED_ALLOWLIST=${appPlaceholder}`,
          });
          return;
        }
        if (!res.ok) {
          const info = describeEmbedError(res.code, res.message, targetKind);
          setPhase("fallback");
          setFallback({
            kind: "error",
            code: res.code,
            title: info.title,
            detail: info.detail,
          });
          return;
        }
        mountHandle(res.handle);
      })
      .catch((error: unknown) => {
        if (generationRef.current !== myGen) return;
        const msg = error instanceof Error ? error.message : String(error);
        const info = describeEmbedError("OPERATION_FAILED", msg, targetKind);
        setPhase("fallback");
        setFallback({
          kind: "error",
          code: "OPERATION_FAILED",
          title: info.title,
          detail: info.detail,
        });
      });

    return () => {
      void cleanupActive();
    };
  }, [
    bundleCid,
    resolvedAppCid,
    viewUri,
    readOnly,
    embedAvailable,
    towerAppCid,
    targetKind,
    transportClient,
    lifecycleGate,
    createHostBridge,
  ]);

  const copyText = (text: string, which: "allowlist" | "openCmd") => {
    setCopiedTarget(which);
    const clipboard =
      typeof navigator !== "undefined"
        ? (navigator.clipboard as Clipboard | undefined)
        : undefined;
    if (clipboard && typeof clipboard.writeText === "function") {
      void clipboard.writeText(text).catch(() => undefined);
    }
  };

  const showIframe = phase === "mounting" || phase === "ready";
  const blueprintSlot = extractSlotFromActivePath(
    blueprintMeta?.activeBundlePath,
  );

  return (
    <section
      className="embed-session-canvas"
      data-testid="embedded-session-frame"
      data-slot-key={slotKey}
      data-target-kind={targetKind}
      data-embed-phase={phase}
    >
      <div
        ref={containerRef}
        className={`embed-iframe-stage ${showIframe ? "is-visible" : "is-hidden"}`}
      >
        <iframe
          key={`${slotKey}:${bundleCid}:${resolvedAppCid ?? ""}:${viewUri ?? ""}:${String(readOnly)}`}
          ref={iframeRef}
          title={`${targetLabel} Embedded App`}
          className="embed-iframe"
          data-testid="embedded-app-iframe"
        />
      </div>

      {phase === "opening" || phase === "mounting" ? (
        <div className="embed-loading-overlay" data-testid="embed-loading">
          <div className="embed-loading-card">
            <span className="loading-spinner" aria-hidden="true" />
            <div className="embed-loading-copy">
              <strong>
                {phase === "opening"
                  ? "正在启动嵌入式 App 会话…"
                  : "正在挂载子 App 视图…"}
              </strong>
              <span className="muted">
                {targetLabel} · {shortCid(bundleCid)}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {phase === "fallback" && fallback ? (
        <div
          className="embed-fallback-canvas"
          data-testid="embed-fallback-panel"
          data-fallback-kind={fallback.kind}
          data-fallback-code={
            fallback.kind === "capability_not_granted"
              ? "capability_not_granted"
              : fallback.code
          }
        >
          <div className="fallback-card">
            <div className="fallback-banner">
              <div className="fallback-banner-head">
                <span className="fallback-banner-dot" aria-hidden="true" />
                <strong>{fallback.title}</strong>
              </div>
              <p>{fallback.detail}</p>
              {fallback.kind === "capability_not_granted" ? (
                <div className="copy-code-row">
                  <pre
                    className="copy-code-block"
                    data-testid="allowlist-instruction"
                  >
                    {fallback.allowlistCmd}
                  </pre>
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="copy-allowlist-btn"
                    onClick={() => {
                      copyText(fallback.allowlistCmd, "allowlist");
                    }}
                  >
                    {copiedTarget === "allowlist" ? "已复制" : "复制配置"}
                  </button>
                </div>
              ) : null}
              {fallback.kind === "degraded" && fallback.webUrl ? (
                <p className="fallback-web-url">
                  Web 地址：<code>{fallback.webUrl}</code>
                </p>
              ) : null}
            </div>

            {targetKind === "blueprint" && blueprint ? (
              <div
                className="blueprint-fallback-section"
                data-testid="blueprint-fallback-overview"
              >
                <div className="fallback-overview-head">
                  <div>
                    <span className="eyebrow-pill eyebrow-blueprint">
                      Blueprint · 塔结构
                    </span>
                    <h2>{blueprint.title}</h2>
                    {blueprint.description ? (
                      <p className="muted">{blueprint.description}</p>
                    ) : null}
                  </div>
                  <div className="overview-badges">
                    <span className="chip">
                      {blueprint.layers.length} 层结构
                    </span>
                    {blueprintMeta?.inlined ? (
                      <span className="chip chip-ok">内联自闭环</span>
                    ) : (
                      <span className="chip">外部引用</span>
                    )}
                  </div>
                </div>

                <dl className="fallback-meta-grid">
                  <dt>Bundle CID</dt>
                  <dd>
                    <code>{bundleCid}</code>
                  </dd>
                  <dt>版本槽位</dt>
                  <dd>
                    <code>{blueprintSlot ?? "外部引用"}</code>
                  </dd>
                  <dt>解析 App</dt>
                  <dd>
                    <code>{resolvedAppCid ?? "Swarm 默认绑定"}</code>
                    <span className="source-pill">
                      {APP_SOURCE_LABEL[appSource]}
                    </span>
                  </dd>
                  {lastBlueprintChange ? (
                    <>
                      <dt>最近变更</dt>
                      <dd>
                        {lastBlueprintChange.summary}（
                        {lastBlueprintChange.actor}）
                      </dd>
                    </>
                  ) : null}
                </dl>

                <div
                  className="blueprint-layer-table-wrap"
                  data-testid="blueprint-fallback-layers"
                >
                  <table className="blueprint-layer-table">
                    <thead>
                      <tr>
                        <th>层序</th>
                        <th>名称 / ID</th>
                        <th>类型与 Schema</th>
                        <th>水位</th>
                        <th>Prompt 摘要</th>
                      </tr>
                    </thead>
                    <tbody>
                      {blueprint.layers.map((layer, idx) => (
                        <tr key={layer.id}>
                          <td className="col-seq">L{idx + 1}</td>
                          <td>
                            <strong>{layer.name}</strong>
                            <div className="muted code-sub">{layer.id}</div>
                          </td>
                          <td>
                            <div>{layer.typeLabel}</div>
                            <div className="muted code-sub">
                              {layer.expectedSchemaCid
                                ? shortCid(layer.expectedSchemaCid)
                                : "开放探索层"}
                            </div>
                          </td>
                          <td>
                            <span className="chip">
                              {CONSENSUS_LEVEL_LABEL[layer.consensusLevel]}
                            </span>
                          </td>
                          <td className="col-prompt">
                            {summarizePrompt(layer.prompt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="deliverable-fallback-section">
                <div className="preview-card-block">
                  {effectivePreview?.thumbnail?.dataUrl ? (
                    <img
                      src={effectivePreview.thumbnail.dataUrl}
                      alt={
                        effectivePreview.thumbnail.alt || effectivePreview.title
                      }
                      className="fallback-thumb"
                      data-testid="fallback-preview-thumbnail"
                    />
                  ) : null}
                  <div className="preview-card-body">
                    <span className="eyebrow-pill">交付物预览</span>
                    <h2>
                      {effectivePreview?.title ??
                        deliverableInspection?.title ??
                        targetLabel}
                    </h2>
                    <p className="muted">
                      {effectivePreview?.description ??
                        deliverableInspection?.description ??
                        "暂无交付物描述"}
                    </p>
                  </div>
                </div>

                <dl className="fallback-meta-grid">
                  <dt>Bundle CID</dt>
                  <dd>
                    <code>{bundleCid}</code>
                  </dd>
                  <dt>实际 Schema CID</dt>
                  <dd>
                    <code>
                      {deliverableInspection?.actualSchemaCid ?? "未检视"}
                    </code>
                  </dd>
                  <dt>期望 Schema CID</dt>
                  <dd>
                    <code>{expectedSchemaCid ?? "开放层"}</code>
                  </dd>
                  <dt>解析 App CID</dt>
                  <dd>
                    <code>{resolvedAppCid ?? "Swarm 默认绑定"}</code>
                    <span className="source-pill">
                      {APP_SOURCE_LABEL[appSource]}
                    </span>
                  </dd>
                </dl>

                {deliverableInspection &&
                deliverableInspection.files.length > 0 ? (
                  <div className="fallback-files">
                    <span className="fallback-section-label">顶层文件清单</span>
                    <ul className="file-chip-list">
                      {deliverableInspection.files.map((file) => (
                        <li key={file} className="file-chip">
                          <code>{file}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}

            <div className="fallback-command-box">
              <span className="fallback-section-label">独立打开命令</span>
              <div className="copy-code-row">
                <pre
                  className="copy-code-block"
                  data-testid="fallback-open-command"
                >
                  {openCommand}
                </pre>
                <button
                  type="button"
                  className="mini-btn"
                  data-testid="copy-open-cmd-btn"
                  onClick={() => {
                    copyText(openCommand, "openCmd");
                  }}
                >
                  {copiedTarget === "openCmd" ? "已复制" : "复制命令"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
