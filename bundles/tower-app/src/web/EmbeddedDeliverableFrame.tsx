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
  shortCid,
  type DeliverableInspection,
  type DeliverablePreviewCard,
} from "../shared/model.js";
import type { TowerEmbedTransportClient } from "./api.js";

export type HostBridgeFactory = (
  options: OpenEmbeddedSessionHostBridgeOptions,
) => EmbeddedSessionHostBridge;

export interface EmbeddedDeliverableFrameProps {
  readonly layerId: string;
  readonly layerName: string;
  readonly bundleCid: string;
  readonly expectedSchemaCid: string | null;
  readonly inspection?: DeliverableInspection;
  readonly previewCard?: DeliverablePreviewCard | null;
  readonly viewUri?: string;
  readonly readOnly: boolean;
  readonly focusMode: boolean;
  readonly embedAvailable: boolean;
  readonly towerAppCid: string | null;
  readonly transportClient: TowerEmbedTransportClient;
  readonly onDeliverableSaved: (newCid: string) => void;
  readonly onToggleReadOnly: (nextReadOnly: boolean) => void;
  readonly createHostBridge: HostBridgeFactory;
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

function buildControlParams(
  focusMode: boolean,
  readOnly: boolean,
): EmbedControlParamsInput {
  if (focusMode) {
    const viewportHeight =
      typeof window !== "undefined" && window.innerHeight > 0
        ? window.innerHeight
        : 800;
    return {
      displayMode: "fullscreen",
      readOnly,
      sizing: {
        mode: "fixed",
        width: { kind: "fill" },
        height: Math.max(480, viewportHeight - 64),
      },
    };
  }
  return {
    displayMode: "inline",
    readOnly,
    sizing: {
      mode: "auto-height",
      width: { kind: "fill" },
      minHeight: 460,
      maxHeight: 1600,
      initialHeight: 560,
    },
  };
}

export function describeEmbedError(
  code: string,
  fallbackMessage: string,
): { readonly title: string; readonly detail: string } {
  switch (code) {
    case "EMBED_NO_APP_BOUND":
      return {
        title: "未找到绑定的 IPAB App",
        detail:
          "当前层既未在 blueprint/apps/<layerId>/ 内联 App，也没有 Swarm 默认 Schema 绑定，无法自动内嵌打开。",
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
          "单个父会话同时活跃的子嵌入数量已达 Daemon 配额上限，请稍后重试或切换层释放旧会话。",
      };
    case "EMBED_READ_ONLY":
      return {
        title: "当前处于只读嵌入模式（EMBED_READ_ONLY）",
        detail: "如需在子 App 中保存修改，请点击上方切换至「允许编辑」模式。",
      };
    case "EMBED_NO_UI":
      return {
        title: "目标 App 无交互界面（EMBED_NO_UI）",
        detail:
          "该交付物绑定的 App 为无头（headless）模式，仅支持 MCP 工具访问。",
      };
    case "EMBED_INIT_TIMEOUT":
      return {
        title: "嵌入式子 App 初始化超时（EMBED_INIT_TIMEOUT）",
        detail:
          fallbackMessage ||
          "子 App 在超时预算内未能完成启动或视图握手，可重试切换该层或使用下方独立命令打开。",
      };
    case "EMBED_REVOKED":
      return {
        title: "嵌入会话权限已回收（EMBED_REVOKED）",
        detail: "宿主已回收该嵌入会话授权，可尝试重新切换本层再次打开。",
      };
    default:
      return {
        title: `嵌入式会话异常（${code}）`,
        detail:
          fallbackMessage ||
          "无法加载嵌入式 App，已切换至 Card Preview 降级视图。",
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
        detail: `内容安全策略 ${reason.violatedDirective} 拦截了 ${reason.blockedUri}，请确认 Daemon 通过 viewGrant 放行 frame-src 或使用独立命令打开。`,
      };
    case "mount-timeout":
      return {
        kind: "degraded",
        code: "mount-timeout",
        title: "子 App 视图挂载超时",
        detail: `等待内嵌 iframe 挂载超过 ${String(reason.elapsedMs)}ms，已切换为降级预览卡片。`,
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
        detail:
          "该 App 未声明前端 UI 视图，请参考下方 Card Preview 与文件清单。",
      };
    case "child-crashed":
      return {
        kind: "degraded",
        code: "child-crashed",
        title: "内嵌子 App 意外退出",
        detail: `子会话已终止（状态：${reason.status}${reason.reason ? `，原因：${reason.reason.code}` : ""}），不影响其余层控塔。`,
      };
  }
}

function extractSavedBundleCidFromRpc(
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

export function EmbeddedDeliverableFrame({
  layerId,
  layerName,
  bundleCid,
  expectedSchemaCid,
  inspection,
  previewCard,
  viewUri,
  readOnly,
  focusMode,
  embedAvailable,
  towerAppCid,
  transportClient,
  onDeliverableSaved,
  onToggleReadOnly,
  createHostBridge,
}: EmbeddedDeliverableFrameProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<EmbeddedSessionHostBridge | null>(null);
  const activeEmbedIdRef = useRef<string | null>(null);
  const pendingCleanupRef = useRef<Promise<void>>(Promise.resolve());
  const generationRef = useRef<number>(0);
  const lastReportedCidRef = useRef<string>(bundleCid);
  const onSavedRef = useRef(onDeliverableSaved);
  onSavedRef.current = onDeliverableSaved;

  const [phase, setPhase] = useState<
    "opening" | "mounting" | "ready" | "fallback"
  >("opening");
  const [fallback, setFallback] = useState<FallbackInfo | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const resolvedAppCid = inspection?.resolvedAppCid;
  const effectivePreview = previewCard ?? inspection?.preview ?? null;
  const openCommand = resolvedAppCid
    ? `ipab open ${bundleCid} --app ${resolvedAppCid}`
    : `ipab open ${bundleCid}`;

  useEffect(() => {
    lastReportedCidRef.current = bundleCid;
  }, [bundleCid]);

  // Hot-switch focusMode via updateControlParams without reopening child session
  useEffect(() => {
    if (!bridgeRef.current) return;
    bridgeRef.current.updateControlParams(
      buildControlParams(focusMode, readOnly),
    );
  }, [focusMode, readOnly]);

  // Open / re-open embedded session when target bundle, app, viewUri, or readOnly changes
  useEffect(() => {
    const myGen = ++generationRef.current;

    const cleanupPrevious = (): Promise<void> => {
      const prevBridge = bridgeRef.current;
      bridgeRef.current = null;
      const prevId = activeEmbedIdRef.current;
      activeEmbedIdRef.current = null;
      const detachPrev = async () => {
        if (!prevId) return;
        await transportClient
          .embedDetach({ embedId: prevId, dirtyPolicy: "negotiate-close" })
          .catch(() => {
            // Best-effort cleanup of previous child embed.
          });
      };
      const runCleanup = prevBridge
        ? prevBridge
            .teardown("embed-replaced")
            .catch(() => {
              // Best-effort teardown; still detach child embed.
            })
            .then(detachPrev)
        : detachPrev();
      pendingCleanupRef.current = pendingCleanupRef.current
        .then(() => runCleanup)
        .catch(() => undefined);
      return pendingCleanupRef.current;
    };

    const cleanupDone = cleanupPrevious();

    if (!embedAvailable) {
      const appPlaceholder = towerAppCid ?? "<TOWER_APP_CID>";
      setPhase("fallback");
      setFallback({
        kind: "capability_not_granted",
        title: "未授予 session.embed 嵌入能力（降级展示 Card Preview）",
        detail:
          "当前 IPAB Daemon 未将此 Tower App 加入嵌入式会话白名单，因此以安全降级卡片展示交付物，不影响控塔与拍板。",
        allowlistCmd: `IPAB_SESSION_EMBED_ALLOWLIST=${appPlaceholder}`,
      });
      return () => {
        void cleanupPrevious();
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
        void transportClient
          .embedDetach({
            embedId: handle.embedId,
            dirtyPolicy: "negotiate-close",
          })
          .catch(() => undefined);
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
          detail:
            "未找到可用的 iframe 挂载节点，已切换至 Card Preview 降级视图。",
        });
        return;
      }

      setPhase("mounting");
      const bridge = createHostBridge({
        handle,
        iframe,
        container: containerRef.current,
        generation: myGen,
        controlParams: buildControlParams(focusMode, readOnly),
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
          async events(req, eventOptions) {
            const response = await transportClient.embedEvents({
              ...req,
              timeoutMs: 1,
            });
            if (response.events.length === 0) {
              const signal = eventOptions?.signal;
              if (!signal?.aborted) {
                await new Promise<void>((resolve) => {
                  const timer = setTimeout(() => {
                    signal?.removeEventListener("abort", onAbort);
                    resolve();
                  }, 400);
                  const onAbort = () => {
                    clearTimeout(timer);
                    resolve();
                  };
                  signal?.addEventListener("abort", onAbort, { once: true });
                });
              }
            }
            return response;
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
            const info = describeEmbedError(nextState.code, nextState.message);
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
          const info = describeEmbedError(error.code, error.message);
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

    // Wait for any previous teardown+detach to finish before opening a replacement embed
    // so toggling readOnly or updating bundleCid never temporarily doubles Daemon quota usage.
    void cleanupDone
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
            void transportClient
              .embedDetach({
                embedId: res.handle.embedId,
                dirtyPolicy: "negotiate-close",
              })
              .catch(() => undefined);
          }
          return;
        }
        if (!res.available) {
          const appPlaceholder = res.appCid ?? towerAppCid ?? "<TOWER_APP_CID>";
          setPhase("fallback");
          setFallback({
            kind: "capability_not_granted",
            title: "未授予 session.embed 嵌入能力（降级展示 Card Preview）",
            detail: res.message,
            allowlistCmd: `IPAB_SESSION_EMBED_ALLOWLIST=${appPlaceholder}`,
          });
          return;
        }
        if (!res.ok) {
          const info = describeEmbedError(res.code, res.message);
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
        const info = describeEmbedError("OPERATION_FAILED", msg);
        setPhase("fallback");
        setFallback({
          kind: "error",
          code: "OPERATION_FAILED",
          title: info.title,
          detail: info.detail,
        });
      });

    return () => {
      void cleanupPrevious();
    };
    // Note: focusMode is handled via bridge.updateControlParams effect above (no reopen).
  }, [
    bundleCid,
    resolvedAppCid,
    viewUri,
    readOnly,
    embedAvailable,
    towerAppCid,
    transportClient,
    createHostBridge,
  ]);

  const showIframe = phase === "mounting" || phase === "ready";

  return (
    <section
      className={`embed-frame-shell ${focusMode ? "is-focused" : ""}`}
      data-testid="embedded-deliverable-frame"
      data-layer-id={layerId}
      data-embed-phase={phase}
    >
      <div className="embed-frame-bar">
        <div className="embed-frame-meta">
          <span className="embed-frame-title">{layerName}</span>
          <code className="cid-badge" title={bundleCid}>
            Bundle {shortCid(bundleCid)}
          </code>
          {resolvedAppCid ? (
            <code className="cid-badge" title={resolvedAppCid}>
              App {shortCid(resolvedAppCid)}
              {inspection.appSource === "inline" ? " · 内联" : ""}
            </code>
          ) : (
            <span className="tag">Swarm 默认绑定</span>
          )}
        </div>
        <div className="inline-actions">
          <button
            type="button"
            className={`btn btn-small ${readOnly ? "" : "btn-primary"}`}
            data-testid="toggle-embed-readonly"
            title={
              readOnly
                ? "当前为只读预览，点击切换为允许编辑"
                : "当前允许编辑，点击切回只读预览"
            }
            onClick={() => {
              onToggleReadOnly(!readOnly);
            }}
          >
            {readOnly ? "只读预览" : "允许编辑"}
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`embed-iframe-container ${showIframe ? "is-visible" : "is-hidden"}`}
      >
        <iframe
          key={`${layerId}:${bundleCid}:${resolvedAppCid ?? ""}:${viewUri ?? ""}:${String(readOnly)}`}
          ref={iframeRef}
          title={`${layerName} Embedded App`}
          className="embed-iframe"
          data-testid="embedded-app-iframe"
        />
      </div>

      {phase === "opening" || phase === "mounting" ? (
        <div className="embed-loading-card" data-testid="embed-loading">
          <div className="embed-loading-status">
            <strong>
              {phase === "opening"
                ? "正在启动嵌入式 App 会话…"
                : "正在挂载子 App 视图并握手…"}
            </strong>
          </div>
          {effectivePreview ? (
            <div className="card-preview-box">
              {effectivePreview.thumbnail?.dataUrl ? (
                <img
                  src={effectivePreview.thumbnail.dataUrl}
                  alt={effectivePreview.thumbnail.alt || effectivePreview.title}
                  className="card-preview-thumb"
                />
              ) : null}
              <div className="card-preview-copy">
                <h4>{effectivePreview.title}</h4>
                <p className="muted">{effectivePreview.description}</p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {phase === "fallback" && fallback ? (
        <div
          className="embed-fallback-panel"
          data-testid="embed-fallback-panel"
          data-fallback-kind={fallback.kind}
          data-fallback-code={
            fallback.kind === "capability_not_granted"
              ? "capability_not_granted"
              : fallback.code
          }
        >
          <div className="callout callout-warn">
            <strong>{fallback.title}</strong>
            <p>{fallback.detail}</p>
            {fallback.kind === "capability_not_granted" ? (
              <pre
                className="allowlist-snippet"
                data-testid="allowlist-instruction"
              >
                {fallback.allowlistCmd}
              </pre>
            ) : null}
          </div>

          <div className="card-preview-box card-preview-large">
            {effectivePreview?.thumbnail?.dataUrl ? (
              <img
                src={effectivePreview.thumbnail.dataUrl}
                alt={effectivePreview.thumbnail.alt || effectivePreview.title}
                className="card-preview-thumb-lg"
                data-testid="fallback-preview-thumbnail"
              />
            ) : null}
            <div className="card-preview-copy">
              <h4>
                {effectivePreview?.title ?? inspection?.title ?? layerName}
              </h4>
              <p className="muted">
                {effectivePreview?.description ??
                  inspection?.description ??
                  "暂无描述"}
              </p>
              <dl className="preview-meta-grid">
                <dt>Bundle CID</dt>
                <dd>
                  <code>{bundleCid}</code>
                </dd>
                <dt>实际 Schema CID</dt>
                <dd>
                  <code>{inspection?.actualSchemaCid ?? "未检视"}</code>
                </dd>
                <dt>蓝图期望 Schema</dt>
                <dd>
                  <code>{expectedSchemaCid ?? "开放探索层（不限）"}</code>
                </dd>
                {resolvedAppCid ? (
                  <>
                    <dt>
                      {inspection.appSource === "inline"
                        ? "内联 App CID"
                        : "App CID"}
                    </dt>
                    <dd>
                      <code>{resolvedAppCid}</code>
                    </dd>
                  </>
                ) : null}
              </dl>
            </div>
          </div>

          {inspection && inspection.files.length > 0 ? (
            <div className="fallback-files">
              <span className="diff-label">
                Bundle 文件清单（{inspection.files.length} 项）
              </span>
              <ul>
                {inspection.files.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="fallback-open-cmd">
            <span className="diff-label">独立打开命令</span>
            <div className="cmd-row">
              <code data-testid="fallback-open-command">{openCommand}</code>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  if (
                    typeof navigator !== "undefined" &&
                    typeof navigator.clipboard.writeText === "function"
                  ) {
                    void navigator.clipboard
                      .writeText(openCommand)
                      .catch(() => undefined);
                  }
                  setCopiedCmd(true);
                }}
              >
                {copiedCmd ? "已复制" : "复制命令"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
