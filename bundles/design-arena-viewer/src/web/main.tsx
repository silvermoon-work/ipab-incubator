import { bootViewer, type ViewerRuntime } from "@ipab/viewer-sdk/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ArenaModel } from "../shared/model.js";
import { ArenaApp } from "./ArenaApp.js";
import "./styles.css";

export function mountArenaViewer(
  container: HTMLElement,
  runtime: ViewerRuntime<ArenaModel>,
): () => void {
  const root = createRoot(container);
  root.render(createElement(ArenaApp, { runtime }));
  return () => {
    root.unmount();
  };
}

export async function startArenaViewer(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("arena-root");
  if (!container) {
    throw new Error("Missing #arena-root mount point.");
  }
  return bootViewer<ArenaModel, HTMLElement>({
    appInfo: { name: "ipab-design-arena-viewer", version: "0.1.0" },
    container,
    mount: mountArenaViewer,
  });
}

/* c8 ignore start */
if (typeof document !== "undefined" && document.getElementById("arena-root")) {
  void startArenaViewer(document).catch((error: unknown) => {
    const container = document.getElementById("arena-root");
    if (container) {
      container.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
}
/* c8 ignore stop */
