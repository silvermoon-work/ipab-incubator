import { runViewer } from "@ipab/viewer-sdk";
import { blueprintViewer } from "./app.js";

/* c8 ignore start */
void runViewer({ viewer: blueprintViewer }).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Blueprint Viewer failed",
  );
  process.exitCode = 1;
});
/* c8 ignore stop */
