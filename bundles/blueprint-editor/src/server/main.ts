import { runEditor } from "@ipab/open-sdk/editor";
import { blueprintEditor } from "./app.js";

/* c8 ignore start */
void runEditor({ editor: blueprintEditor }).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Blueprint Editor failed",
  );
  process.exitCode = 1;
});
/* c8 ignore stop */
