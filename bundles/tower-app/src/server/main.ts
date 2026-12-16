import { getAppContext, hasAppContext } from "@ipab/app-sdk";
import { runEditor } from "@ipab/open-sdk/editor";
import { createTowerEditor } from "./app.js";
import {
  createEmbedChannelBridge,
  createTowerShutdownHandler,
} from "./embed-bridge.js";
import { createBundleInspector } from "./inspector.js";

/* c8 ignore start */
const contextProvider = () => (hasAppContext() ? getAppContext() : undefined);
const inspector = createBundleInspector(contextProvider);
const embedBridge = createEmbedChannelBridge(contextProvider);
const editor = createTowerEditor({ inspector, embedBridge });

void runEditor({
  editor,
  onShutdownRequest: createTowerShutdownHandler(embedBridge),
})
  .finally(() => embedBridge.shutdownAll(500))
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Tower Workbench failed",
    );
    process.exitCode = 1;
  });
/* c8 ignore stop */
