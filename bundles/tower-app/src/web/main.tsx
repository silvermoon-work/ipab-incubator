import {
  bootEditorView,
  type EditorViewRuntime,
} from "@ipab/open-sdk/editor/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { TowerModel } from "../shared/model.js";
import "./styles.css";
import { createRuntimeTowerClient } from "./api.js";
import { Workbench } from "./Workbench.js";

export function mountTowerWorkbench(
  container: HTMLElement,
  runtime: EditorViewRuntime<TowerModel>,
): () => void {
  const client = createRuntimeTowerClient(runtime);
  const root = createRoot(container);
  root.render(createElement(Workbench, { client }));
  return () => {
    root.unmount();
  };
}

export async function startTowerWorkbench(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("tower-root");
  if (!container) {
    throw new Error("Missing #tower-root mount point.");
  }
  return bootEditorView<TowerModel, HTMLElement>({
    appInfo: { name: "ipab-tower-of-consensus", version: "2.0.0" },
    container,
    mount: mountTowerWorkbench,
  });
}

/* c8 ignore start */
if (typeof document !== "undefined" && document.getElementById("tower-root")) {
  void startTowerWorkbench(document).catch((error: unknown) => {
    const container = document.getElementById("tower-root");
    if (container) {
      container.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
}
/* c8 ignore stop */
