import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { connectWebApp } from "@ipab/web-app-sdk/browser";
import { CraftApp, type ViewerLoader } from "../shared/CraftApp.js";
import type { CraftInspection, CraftViewerFactory } from "../shared/types.js";
import "./style.css";

export type ModuleImporter = (url: string) => Promise<{
  default?: unknown;
  createViewer?: unknown;
}>;

export function createBrowserViewerLoader(
  baseHref: string,
  importer: ModuleImporter = (url) =>
    import(/* @vite-ignore */ url) as Promise<{
      default?: unknown;
      createViewer?: unknown;
    }>,
): ViewerLoader {
  const viewerCache = new Map<string, Promise<CraftViewerFactory>>();
  return (viewerCid, entry) => {
    const cacheKey = `${viewerCid}/${entry}`;
    const cached = viewerCache.get(cacheKey);
    if (cached) return cached;

    const url = new URL(
      `./resources/viewer/${encodeURIComponent(viewerCid)}/${entry}`,
      baseHref,
    ).href;

    const promise = importer(url).then((mod) => {
      const factory = mod.default ?? mod.createViewer;
      if (typeof factory !== "function") {
        throw new Error(
          `Viewer 模块 ${cacheKey} 未导出 default 或 createViewer 工厂函数`,
        );
      }
      return factory as CraftViewerFactory;
    });

    viewerCache.set(cacheKey, promise);
    return promise;
  };
}

export async function mountCraftBrowser(options?: {
  readonly connect?: () => Promise<{ close(): void }>;
  readonly importer?: ModuleImporter;
}): Promise<{ unmount(): void }> {
  const root = document.getElementById("craft-root");
  const stateEl = document.getElementById("craft-state");
  if (!root || !stateEl) {
    throw new Error("Craft bootstrap elements are missing");
  }
  const inspection = JSON.parse(stateEl.textContent) as CraftInspection;
  const connect = options?.connect ?? connectWebApp;
  const connection = await connect();
  const loadViewer = createBrowserViewerLoader(
    window.location.href,
    options?.importer,
  );
  const app = hydrateRoot(
    root,
    createElement(CraftApp, { inspection, loadViewer }),
    {
      onRecoverableError(error) {
        console.error(error);
      },
    },
  );
  const cleanup = () => {
    app.unmount();
    connection.close();
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  return { unmount: cleanup };
}

/* c8 ignore start */
if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  !("VITEST" in globalThis) &&
  document.getElementById("craft-root") !== null
) {
  void mountCraftBrowser().catch((cause: unknown) => {
    console.error(cause);
    const alert = document.createElement("p");
    alert.setAttribute("role", "alert");
    alert.textContent =
      cause instanceof Error ? cause.message : "Craft Viewer 启动失败";
    document.body.append(alert);
  });
}
/* c8 ignore stop */
