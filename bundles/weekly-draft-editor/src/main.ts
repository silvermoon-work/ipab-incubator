import { runEditor } from "@ipab/open-sdk/editor";
import { draftEditor } from "./app.js";

void runEditor({ editor: draftEditor }).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Weekly Draft Editor failed",
  );
  process.exitCode = 1;
});
