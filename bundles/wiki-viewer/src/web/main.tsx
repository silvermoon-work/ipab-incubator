import {
  bootViewerView,
  type ViewerViewRuntime,
} from "@ipab/open-sdk/viewer/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { WikiModel } from "../shared/model.js";
import "./styles.css";
import { WikiApp } from "./WikiApp.js";

export function mountWikiViewer(
  container: HTMLElement,
  runtime: ViewerViewRuntime<WikiModel>,
): () => void {
  const root = createRoot(container);
  root.render(createElement(WikiApp, { runtime }));
  return () => {
    root.unmount();
  };
}

export async function startWikiViewer(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("wiki-root");
  if (!container) {
    throw new Error("Missing #wiki-root mount point.");
  }
  return bootViewerView<WikiModel, HTMLElement>({
    appInfo: { name: "ipab-wiki-viewer", version: "0.1.0" },
    container,
    mount: mountWikiViewer,
  });
}

/* c8 ignore start */
if (typeof document !== "undefined" && document.getElementById("wiki-root")) {
  void startWikiViewer(document).catch((error: unknown) => {
    const container = document.getElementById("wiki-root");
    if (container) {
      container.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
}
/* c8 ignore stop */
