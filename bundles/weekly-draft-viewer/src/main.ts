import { runEditableViewer } from "./editable-runtime.js";
import { draftViewer } from "./app.js";

void runEditableViewer({ viewer: draftViewer }).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Weekly Draft Viewer failed",
  );
  process.exitCode = 1;
});
