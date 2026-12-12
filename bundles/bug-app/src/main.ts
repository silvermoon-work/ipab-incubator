import { runMcpApp } from "@ipab/open-sdk/mcp-apps";
import { bugApp } from "./app.js";
import { bugMcpApp } from "./web.js";

void runMcpApp({ app: bugApp, mcpApp: bugMcpApp })
  .then((app) => app.closed)
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Bug App failed.");
    process.exitCode = 1;
  });
