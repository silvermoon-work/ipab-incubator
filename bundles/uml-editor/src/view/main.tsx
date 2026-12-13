import "@xyflow/react/dist/style.css";
import "@ipab/uml-core/ui.css";
import {
  bootEditorView,
  type EditorViewRuntime,
} from "@ipab/open-sdk/editor/view";
import type { UmlDocument } from "@ipab/uml-core";
import { UmlStudioApp } from "@ipab/uml-core/ui";
import { createRoot } from "react-dom/client";

export function mountUmlEditor(
  container: HTMLElement,
  runtime: EditorViewRuntime<UmlDocument>,
): () => void {
  const root = createRoot(container);
  root.render(<UmlStudioApp mode="editor" runtime={runtime} />);
  return () => {
    root.unmount();
  };
}

export async function startUmlEditor(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("app");
  if (!container) {
    throw new Error("Missing editor root element: #app");
  }
  return bootEditorView<UmlDocument, HTMLElement>({
    appInfo: { name: "ipab-uml-editor", version: "1.0.0" },
    container,
    mount: mountUmlEditor,
  });
}

if (typeof document !== "undefined" && document.getElementById("app")) {
  void startUmlEditor(document).catch((error: unknown) => {
    const container = document.getElementById("app");
    if (container) {
      container.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
}
