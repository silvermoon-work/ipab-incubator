import "@xyflow/react/dist/style.css";
import "@ipab/uml-core/ui.css";
import {
  bootViewerView,
  type ViewerViewRuntime,
} from "@ipab/open-sdk/viewer/view";
import type { UmlDocument } from "@ipab/uml-core";
import { UmlStudioApp } from "@ipab/uml-core/ui";
import { createRoot } from "react-dom/client";

export function mountUmlViewer(
  container: HTMLElement,
  runtime: ViewerViewRuntime<UmlDocument>,
): () => void {
  const root = createRoot(container);
  root.render(<UmlStudioApp mode="viewer" runtime={runtime} />);
  return () => {
    root.unmount();
  };
}

export async function startUmlViewer(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("app");
  if (!container) {
    throw new Error("Missing viewer root element: #app");
  }
  return bootViewerView<UmlDocument, HTMLElement>({
    appInfo: { name: "ipab-uml-viewer", version: "1.0.0" },
    container,
    mount: mountUmlViewer,
  });
}

if (typeof document !== "undefined" && document.getElementById("app")) {
  void startUmlViewer(document).catch((error: unknown) => {
    const container = document.getElementById("app");
    if (container) {
      container.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
}
