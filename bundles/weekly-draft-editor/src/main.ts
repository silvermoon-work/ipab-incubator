import { runMcpApp } from "@ipab/open-sdk/mcp-apps";
import { draftApp } from "./app.js";
import { draftMcpApp } from "./interfaces.js";

void runMcpApp({ app: draftApp, mcpApp: draftMcpApp })
  .then((app) => app.closed)
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Weekly Draft Editor failed",
    );
    process.exitCode = 1;
  });
