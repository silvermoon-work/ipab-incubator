import { runViewer } from "@ipab/viewer-sdk";
import { draftViewer } from "./app.js";

void runViewer({ viewer: draftViewer }).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Weekly Draft Viewer failed",
  );
  process.exitCode = 1;
});
