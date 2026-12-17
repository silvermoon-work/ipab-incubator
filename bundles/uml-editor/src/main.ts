import { runViewer } from "@ipab/viewer-sdk";
import { umlEditor } from "./app.js";

void runViewer({ viewer: umlEditor }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "UML Editor failed");
  process.exitCode = 1;
});
