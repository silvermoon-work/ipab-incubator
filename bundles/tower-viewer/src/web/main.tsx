import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
} from "@ipab/viewer-sdk/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { TowerModel } from "../shared/model.js";
import "./styles.css";
import { createRuntimeTowerClient } from "./api.js";
import { Workbench, type WorkbenchTargetBridge } from "./Workbench.js";

export function mountTowerWorkbench(
  container: HTMLElement,
  runtime: ViewerRuntime<TowerModel>,
): () => void {
  const client = createRuntimeTowerClient(runtime);
  const targetBridge: WorkbenchTargetBridge = {};
  const root = createRoot(container);
  const selection = mountViewerSelection(runtime, {
    strategy: {
      type: "dom",
      root: container,
      onFocusTarget: (locator, options) =>
        targetBridge.onFocusTarget?.(locator, options),
      isTargetValid: (locator) => targetBridge.isTargetValid?.(locator) ?? true,
    },
    document: container.ownerDocument,
    position: "top-right",
    zIndex: { overlay: 350, dock: 400 },
    labels: {
      togglePanel: "引用",
      closePanel: "关闭",
      startPicking: "点选",
      stopPicking: "完成",
      selectParent: "上级",
      copyReference: "复制",
      copiedReference: "已复制",
      focusTarget: "定位",
      removeTarget: "移除",
      clearAll: "清空",
      emptyHint: "点选页面节点，在对话中使用 [1]、[2] 引用。",
      usageHint: "在对话中使用 [1]、[2] · 点击引用可复制",
      pickedCount: (count) => (count > 0 ? `${String(count)} 项引用` : "引用"),
    },
  });
  root.render(createElement(Workbench, { client, selection, targetBridge }));
  return () => {
    selection.dispose();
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
  return bootViewer<TowerModel, HTMLElement>({
    appInfo: { name: "ipab-tower-viewer", version: "3.0.0" },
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
