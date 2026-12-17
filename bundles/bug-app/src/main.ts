import { runViewer } from "@ipab/viewer-sdk";
import { bugViewer } from "./app.js";

void runViewer({ viewer: bugViewer }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Bug App failed.");
  process.exitCode = 1;
});
