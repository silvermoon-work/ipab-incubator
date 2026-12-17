import { createElement, useEffect, useRef, useState } from "react";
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
  type TemplateBundleViewData,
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
  const [meta, setMeta] = useState(runtime.current.meta);
  const [data, setData] = useState<TemplateBundleViewData | null>(() =>
    isTemplateBundleViewData(runtime.current.model)
      ? runtime.current.model
      : null,
  );
  const [error, setError] = useState<string>(() =>
    isTemplateBundleViewData(runtime.current.model)
      ? ""
      : "Invalid template viewer payload.",
  );
  const [theme, setTheme] = useState<string>(() =>
    resolveTheme(runtime.hostContext, "light"),
  );

  useEffect(() => {
    const unsubState = runtime.subscribe((next) => {
      // Commit revealed citation targets before the selection subscriber focuses them.
      flushSync(() => {
        const directive = next.meta.citations;
        setMeta({
          ...next.meta,
          ...(directive
            ? {
                citations: {
                  ...directive,
                  citations:
                    directive.citations ??
                    selectionRef.current?.getSnapshot().items ??
                    [],
                },
              }
            : {}),
        });
        if (isTemplateBundleViewData(next.model)) {
          setData(next.model);
          setError("");
        } else {
          setError("Invalid template viewer payload.");
        }
      });
    });
    const unsubHost = runtime.subscribeHostContext((context) => {
      setTheme((prev) => resolveTheme(context, prev));
    });
    const selection = mountViewerSelection(runtime, {
      strategy: { type: "dom", root: containerRef.current! },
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
            citations: meta.citations,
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
