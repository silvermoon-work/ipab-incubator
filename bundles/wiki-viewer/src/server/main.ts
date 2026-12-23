import { runEditableViewer } from "./editable-runtime.js";
import { wikiViewer } from "./app.js";

/* c8 ignore start */
void runEditableViewer({
  viewer: wikiViewer,
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Wiki Viewer failed");
  process.exitCode = 1;
});
/* c8 ignore stop */
