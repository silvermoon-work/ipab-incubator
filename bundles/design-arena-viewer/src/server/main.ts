import { runViewer } from "@ipab/viewer-sdk";
import { designArenaViewer, stripIpabHostMarkers } from "./app.js";

/* c8 ignore start */
void runViewer({
  viewer: designArenaViewer,
  argv: stripIpabHostMarkers(process.argv.slice(2)),
}).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Design Arena Viewer failed",
  );
  process.exitCode = 1;
});
/* c8 ignore stop */
