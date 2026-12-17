import {
  bootEditorView,
  type EditorViewRuntime,
} from "@ipab/open-sdk/editor/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { TowerBlueprint } from "../shared/model.js";
import { createRuntimeBlueprintClient } from "./api.js";
import { BlueprintEditor } from "./BlueprintEditor.js";
import "./styles.css";

export function mountBlueprintEditor(
  container: HTMLElement,
  runtime: EditorViewRuntime<TowerBlueprint>,
): () => void {
  const client = createRuntimeBlueprintClient(runtime);
  const root = createRoot(container);
  root.render(createElement(BlueprintEditor, { client }));
  return () => {
    root.unmount();
  };
}

export async function startBlueprintEditor(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("blueprint-root");
  if (!container) {
    throw new Error("Missing #blueprint-root mount point.");
  }
  return bootEditorView<TowerBlueprint, HTMLElement>({
    appInfo: { name: "ipab-blueprint-editor", version: "1.0.0" },
    container,
    mount: mountBlueprintEditor,
  });
}

/* c8 ignore start */
if (
  typeof document !== "undefined" &&
  document.getElementById("blueprint-root")
) {
  void startBlueprintEditor(document).catch((error: unknown) => {
    const container = document.getElementById("blueprint-root");
    if (container) {
      container.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
}
/* c8 ignore stop */
