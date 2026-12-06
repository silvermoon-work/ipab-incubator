import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { runWebApp } from "@ipab/web-app-sdk";
import { CraftApp } from "../shared/CraftApp.js";
import {
  createCraftMethods,
  createViewerResourceReader,
  loadCraftInspection,
  readTextStream,
  serializeCraftState,
  type CraftHostContext,
} from "./craft-server.js";

declare const ipab: CraftHostContext | undefined;

export async function runCraftServerApp(
  context: CraftHostContext,
  argv: readonly string[],
  runner: typeof runWebApp = runWebApp,
): Promise<void> {
  const args = argv.filter((arg) => arg !== "--no-open");
  if (args.length !== 1) {
    throw new Error("Expected exactly one Craft Bundle reference or CID");
  }
  const controller = new AbortController();
  const inspection = await loadCraftInspection(
    context,
    args[0]!,
    controller.signal,
  );
  const template = await readTextStream(
    await context.readFile(context.appCid, "resources/web/index.html", {
      signal: controller.signal,
    }),
    controller.signal,
  );
  if (
    !template.includes("<!--ipab:craft-->") ||
    !template.includes("<!--ipab:state-->")
  ) {
    throw new Error("Craft frontend HTML markers are missing");
  }
  const serialized = serializeCraftState(inspection);
  try {
    await runner({
      context,
      frontendRoot: "resources/web",
      handlers: createCraftMethods(inspection),
      readResource: createViewerResourceReader(context, inspection),
      renderFrontend: () =>
        Promise.resolve(
          template
            .replace("<!--ipab:craft-->", () =>
              renderToString(createElement(CraftApp, { inspection })),
            )
            .replace(
              "<!--ipab:state-->",
              () =>
                `<script id="craft-state" type="application/json">${serialized}</script>`,
            ),
        ),
    });
  } finally {
    controller.abort();
  }
}

/* c8 ignore start */
if (typeof ipab !== "undefined") {
  void runCraftServerApp(ipab, process.argv.slice(2)).catch(
    (cause: unknown) => {
      console.error(cause);
      process.exitCode = 1;
    },
  );
}
/* c8 ignore stop */
