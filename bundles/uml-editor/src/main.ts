import { runEditor } from "@ipab/open-sdk/editor";
import { umlEditor } from "./app.js";

void runEditor({ editor: umlEditor }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "UML Editor failed");
  process.exitCode = 1;
});
