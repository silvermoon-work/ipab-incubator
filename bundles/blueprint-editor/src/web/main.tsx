import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSelectionController,
} from "@ipab/viewer-sdk/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { TowerBlueprint } from "../shared/model.js";
import { createRuntimeBlueprintClient } from "./api.js";
import { BlueprintEditor } from "./BlueprintEditor.js";
import "./styles.css";

export function mountBlueprintEditor(
  container: HTMLElement,
  runtime: ViewerRuntime<TowerBlueprint>,
): () => void {
  const client = createRuntimeBlueprintClient(runtime);
  let selection: ViewerSelectionController | undefined;
  const syncDom = () => {
    selection ??= mountViewerSelection(runtime, {
      strategy: { type: "dom", root: container },
      document: container.ownerDocument,
      zIndex: { overlay: 30, dock: 40 },
      labels: {
        togglePanel: "引用",
        closePanel: "关闭",
        startPicking: "点选",
        stopPicking: "停止",
        selectParent: "上级",
        copyReference: "复制",
        copiedReference: "已复制",
        focusTarget: "定位",
        removeTarget: "移除",
        clearAll: "清空",
        emptyHint: "暂无引用",
        usageHint: "点选蓝图节点或字段，将引用发送给 Agent。",
        pickedCount: (count) => `${String(count)} 条引用`,
      },
    });
    selection.syncDom();
  };
  const root = createRoot(container);
  root.render(
    createElement(BlueprintEditor, {
      client,
      syncDom,
    }),
  );
  return () => {
    selection?.dispose();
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
  return bootViewer<TowerBlueprint, HTMLElement>({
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
