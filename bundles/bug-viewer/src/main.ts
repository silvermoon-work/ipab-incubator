import { runEditableViewer } from "./editable-runtime.js";
import { bugViewer } from "./app.js";

void runEditableViewer({ viewer: bugViewer }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Bug Viewer failed.");
  process.exitCode = 1;
});
