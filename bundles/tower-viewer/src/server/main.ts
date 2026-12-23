import { createTowerViewer } from "./app.js";
import { runEditableViewer } from "./editable-runtime.js";
import { createEmbedChannelBridge } from "./embed-bridge.js";
import { createBundleInspector, createKernelVfsSource } from "./inspector.js";

/* c8 ignore start */
const embedBridge = createEmbedChannelBridge(() => undefined);

void runEditableViewer((client) => {
  const inspector = createBundleInspector(createKernelVfsSource(client));
  return createTowerViewer({ inspector, embedBridge });
})
  .finally(() => embedBridge.shutdownAll(500))
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Tower Viewer failed",
    );
    process.exitCode = 1;
  });
/* c8 ignore stop */
