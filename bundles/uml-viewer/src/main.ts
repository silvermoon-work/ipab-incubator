import { runEditableViewer } from "./editable-runtime.js";
import { umlViewer } from "./app.js";

void runEditableViewer({ viewer: umlViewer }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "UML Viewer failed");
  process.exitCode = 1;
});
