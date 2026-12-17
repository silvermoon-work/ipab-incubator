import { runViewer } from "@ipab/viewer-sdk";
import { umlViewer } from "./app.js";

void runViewer({ viewer: umlViewer }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "UML Viewer failed");
  process.exitCode = 1;
});
