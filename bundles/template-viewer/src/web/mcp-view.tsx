import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  bootViewer,
  mountViewerSelection,
  type BootViewerOptions,
  type McpAppHostContext,
  type ViewerViewMount,
  type ViewerRuntime,
  type ViewerSelectionController,
} from "@ipab/viewer-sdk/view";
import {
  isTemplateBundleViewData,
  isTemplateCitationTargetValid,
  isTemplateViewState,
  type TemplateBundleViewData,
  type TemplateViewState,
} from "../shared/model.js";
import { viewer } from "../shared/viewer.js";

const APP_NAME = "ipab-template-viewer";
const APP_VERSION = "0.0.0";

function resolveTheme(context: McpAppHostContext, fallback: string): string {
  return typeof context.theme === "string" && context.theme.length > 0
    ? context.theme
    : fallback;
}

function renderStartupError(container: HTMLElement, message: string): void {
  const doc = container.ownerDocument;
  const shell = doc.createElement("div");
  shell.className = "mcp-template-shell";
  shell.setAttribute("data-theme", "light");
  const alert = doc.createElement("p");
  alert.className = "tv-render-error";
  alert.setAttribute("role", "alert");
  alert.textContent = message;
  shell.append(alert);
  container.replaceChildren(shell);
}

export interface McpTemplateAppProps {
  readonly runtime: ViewerRuntime<TemplateBundleViewData>;
}

export function McpTemplateApp({ runtime }: McpTemplateAppProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<ViewerSelectionController | null>(null);
  const focusTargetRef = useRef<((locator: string) => void) | null>(null);
  const dataRef = useRef<TemplateBundleViewData | null>(
    isTemplateBundleViewData(runtime.current.model)
      ? runtime.current.model
      : null,
  );
  const inFlightViewStateCountRef = useRef(0);
  const latestRemoteViewStateRef = useRef<{
    readonly state: TemplateViewState;
    readonly seq: number;
  } | null>(
    isTemplateViewState(runtime.current.meta.viewState)
      ? {
          state: runtime.current.meta.viewState,
          seq: runtime.current.meta.viewStateSeq ?? 0,
        }
      : null,
  );
  const [meta, setMeta] = useState(runtime.current.meta);
  const [data, setData] = useState<TemplateBundleViewData | null>(
    () => dataRef.current,
  );
  const [viewState, setViewState] = useState<TemplateViewState | undefined>(
    () => latestRemoteViewStateRef.current?.state,
  );
  const [viewStateSeq, setViewStateSeq] = useState<number>(
    () => latestRemoteViewStateRef.current?.seq ?? 0,
  );
  const [error, setError] = useState<string>(() =>
    isTemplateBundleViewData(runtime.current.model)
      ? ""
      : "Invalid template viewer payload.",
  );
  const [theme, setTheme] = useState<string>(() =>
    resolveTheme(runtime.hostContext, "light"),
  );

  const handleRegisterFocusTarget = useCallback(
    (handler: ((locator: string) => void) | null) => {
      focusTargetRef.current = handler;
    },
    [],
  );

  const handleViewStateChange = useCallback(
    (nextState: TemplateViewState) => {
      inFlightViewStateCountRef.current += 1;
      void runtime
        .setViewState(nextState)
        .then((next) => {
          if (isTemplateViewState(next.meta.viewState)) {
            latestRemoteViewStateRef.current = {
              state: next.meta.viewState,
              seq: next.meta.viewStateSeq ?? 0,
            };
          }
        })
        .catch(() => {
          // Local preview remains responsive even if viewState sync fails.
        })
        .finally(() => {
          inFlightViewStateCountRef.current = Math.max(
            0,
            inFlightViewStateCountRef.current - 1,
          );
          if (
            inFlightViewStateCountRef.current === 0 &&
            latestRemoteViewStateRef.current
          ) {
            const latest = latestRemoteViewStateRef.current;
            setViewState(latest.state);
            setViewStateSeq(latest.seq);
          }
        });
    },
    [runtime],
  );

  useEffect(() => {
    const unsubState = runtime.subscribe((next) => {
      flushSync(() => {
        setMeta(next.meta);
        if (isTemplateBundleViewData(next.model)) {
          dataRef.current = next.model;
          setData(next.model);
          setError("");
        } else {
          setError("Invalid template viewer payload.");
        }
        if (isTemplateViewState(next.meta.viewState)) {
          const seq = next.meta.viewStateSeq ?? 0;
          latestRemoteViewStateRef.current = {
            state: next.meta.viewState,
            seq,
          };
          if (inFlightViewStateCountRef.current === 0) {
            setViewState(next.meta.viewState);
            setViewStateSeq(seq);
          }
        }
      });
    });
    const unsubHost = runtime.subscribeHostContext((context) => {
      setTheme((prev) => resolveTheme(context, prev));
    });
    const selection = mountViewerSelection(runtime, {
      strategy: {
        type: "dom",
        root: containerRef.current!,
        onFocusTarget(locator) {
          flushSync(() => {
            focusTargetRef.current?.(locator);
          });
        },
        isTargetValid(locator) {
          const current = dataRef.current;
          return current
            ? isTemplateCitationTargetValid(current, locator)
            : false;
        },
      },
      zIndex: { overlay: 20, dock: 30 },
    });
    selectionRef.current = selection;
    return () => {
      selection.dispose();
      selectionRef.current = null;
      unsubState();
      unsubHost();
    };
  }, [runtime]);

  return (
    <div ref={containerRef} className="mcp-template-shell" data-theme={theme}>
      <div
        className="tv-session-status"
        role="status"
        aria-label="Session state"
      >
        Read-only · revision: {meta.revision} · dirty: {String(meta.dirty)} ·
        confirmedCid: <code>{meta.confirmedCid}</code>
      </div>
      {error && (
        <p className="tv-render-error" role="alert">
          {error}
        </p>
      )}
      {data
        ? createElement(viewer, {
            key: meta.bundle.cid,
            data,
            viewState,
            viewStateSeq,
            onViewStateChange: handleViewStateChange,
            onRegisterFocusTarget: handleRegisterFocusTarget,
            onDomChange: () => selectionRef.current?.syncDom(),
          })
        : !error && (
            <p className="tv-empty" role="status">
              Loading template preview...
            </p>
          )}
    </div>
  );
}

export const mountTemplateView: ViewerViewMount<
  TemplateBundleViewData,
  HTMLElement
> = (container, runtime) => {
  const root = createRoot(container);
  root.render(createElement(McpTemplateApp, { runtime }));
  return () => {
    root.unmount();
  };
};

export interface MountMcpTemplateViewOptions {
  readonly boot?: typeof bootViewer;
  readonly window?: BootViewerOptions<
    TemplateBundleViewData,
    HTMLElement
  >["window"];
  readonly document?: BootViewerOptions<
    TemplateBundleViewData,
    HTMLElement
  >["document"];
  readonly targetOrigin?: string;
  readonly requestTimeoutMs?: number;
  readonly debounceMs?: number;
  readonly fallbackPollIntervalMs?: number;
}

export async function mountMcpTemplateView(
  container: HTMLElement,
  options: MountMcpTemplateViewOptions = {},
): Promise<{ dispose(): void }> {
  const boot = options.boot ?? bootViewer;
  try {
    return await boot<TemplateBundleViewData, HTMLElement>({
      appInfo: { name: APP_NAME, version: APP_VERSION },
      container,
      mount: mountTemplateView,
      ...(options.window ? { window: options.window } : {}),
      ...(options.document ? { document: options.document } : {}),
      ...(options.targetOrigin !== undefined
        ? { targetOrigin: options.targetOrigin }
        : {}),
      ...(options.requestTimeoutMs !== undefined
        ? { requestTimeoutMs: options.requestTimeoutMs }
        : {}),
      ...(options.debounceMs !== undefined
        ? { debounceMs: options.debounceMs }
        : {}),
      ...(options.fallbackPollIntervalMs !== undefined
        ? { fallbackPollIntervalMs: options.fallbackPollIntervalMs }
        : {}),
    });
  } catch (reason: unknown) {
    renderStartupError(
      container,
      reason instanceof Error
        ? reason.message
        : "Template viewer startup failed.",
    );
    throw reason;
  }
}

if (typeof document !== "undefined") {
  const host = document.getElementById("ipab-mcp-viewer");
  if (host) {
    void mountMcpTemplateView(host).catch(() => {});
  }
}
