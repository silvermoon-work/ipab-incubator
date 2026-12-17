import { runViewer } from "@ipab/viewer-sdk";
import { blueprintEditor } from "./app.js";

/* c8 ignore start */
void runViewer({ viewer: blueprintEditor }).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Blueprint Editor failed",
  );
  process.exitCode = 1;
});
/* c8 ignore stop */
