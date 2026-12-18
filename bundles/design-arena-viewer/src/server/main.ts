import { runViewer } from "@ipab/viewer-sdk";
import { designArenaViewer } from "./app.js";

/* c8 ignore start */
void runViewer({
  viewer: designArenaViewer,
}).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Design Arena Viewer failed",
  );
  process.exitCode = 1;
});
/* c8 ignore stop */
