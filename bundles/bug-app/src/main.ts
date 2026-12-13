import { runEditor } from "@ipab/open-sdk/editor";
import { bugEditor } from "./app.js";

void runEditor({ editor: bugEditor }).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Bug App failed.");
  process.exitCode = 1;
});
