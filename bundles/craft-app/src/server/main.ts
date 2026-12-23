import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  encodePayloadBytes,
  runKernelApp,
  type KernelApp,
  type KernelAppContext,
} from "@ipab/app-sdk";
import type { KernelClient } from "@ipab/kernel-client";
import {
  createWebKernelApp,
  parseAppCidFromArgv,
  runWebApp,
  type CreateWebKernelAppOptions,
} from "@ipab/web-app-sdk";
import { CraftApp } from "../shared/CraftApp.js";
import {
  createCraftMethods,
  createKernelCraftHostContext,
  createViewerResourceReader,
  loadCraftInspection,
  readTextStream,
  serializeCraftState,
  type CraftHostContext,
} from "./craft-server.js";

const UTF8_ENCODER = new TextEncoder();

async function prepareCraftWebOptions(
  context: CraftHostContext,
  argv: readonly string[],
  signal: AbortSignal,
): Promise<CreateWebKernelAppOptions> {
  const args = argv.filter((arg) => arg !== "--no-open");
  if (args.length !== 1) {
    throw new Error("Expected exactly one Craft Bundle reference or CID");
  }
  const inspection = await loadCraftInspection(context, args[0]!, signal);
  const template = await readTextStream(
    await context.readFile(context.appCid, "resources/web/index.html", {
      signal,
    }),
    signal,
  );
  if (
    !template.includes("<!--ipab:craft-->") ||
    !template.includes("<!--ipab:state-->")
  ) {
    throw new Error("Craft frontend HTML markers are missing");
  }
  const serialized = serializeCraftState(inspection);
  return {
    appCid: context.appCid,
    readAsset: (assetPath, options) =>
      context.readFile(context.appCid, assetPath, options),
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
  };
}

export async function runCraftServerApp(
  context: CraftHostContext,
  argv: readonly string[],
  runner: typeof runWebApp = runWebApp,
): Promise<void> {
  const controller = new AbortController();
  try {
    const options = await prepareCraftWebOptions(
      context,
      argv,
      controller.signal,
    );
    await runner(options);
  } finally {
    controller.abort();
  }
}

export function createCraftKernelApp(options?: {
  createContext?: (client: KernelClient, appCid: string) => CraftHostContext;
  createWebApp?: typeof createWebKernelApp;
}): KernelApp {
  const createContext = options?.createContext ?? createKernelCraftHostContext;
  const createWebApp = options?.createWebApp ?? createWebKernelApp;
  const controller = new AbortController();
  let webApp: KernelApp | undefined;
  let initPromise: Promise<KernelApp> | undefined;

  async function ensureWebApp(ctx: KernelAppContext): Promise<KernelApp> {
    if (webApp) {
      return webApp;
    }
    if (!initPromise) {
      initPromise = (async () => {
        const parsed = parseAppCidFromArgv(ctx.argv);
        if (!parsed.appCid) {
          throw new Error("Missing --app-cid argument");
        }
        const context = createContext(ctx.client, parsed.appCid);
        const webOptions = await prepareCraftWebOptions(
          context,
          parsed.restArgv,
          controller.signal,
        );
        const created = createWebApp(webOptions);
        webApp = created;
        return created;
      })();
    }
    try {
      return await initPromise;
    } catch (error) {
      initPromise = undefined;
      throw error;
    }
  }

  return {
    async request(ctx, payload) {
      let inner: KernelApp;
      try {
        inner = await ensureWebApp(ctx);
      } catch (error) {
        return encodePayloadBytes(
          UTF8_ENCODER.encode(
            JSON.stringify({
              ok: false,
              error: {
                code: "START_FAILED",
                message:
                  error instanceof Error
                    ? error.message
                    : "Failed to initialize Craft app",
              },
            }),
          ),
        );
      }
      return inner.request(ctx, payload);
    },
    async stop(ctx) {
      controller.abort();
      await webApp?.stop?.(ctx);
    },
  };
}

/* c8 ignore start */
if (
  process.env["IPAB_KERNEL_ENDPOINT"] &&
  process.env["IPAB_SESSION_ID"] &&
  process.env["IPAB_SESSION_TOKEN"]
) {
  void runKernelApp(createCraftKernelApp()).catch((cause: unknown) => {
    console.error(cause);
    process.exitCode = 1;
  });
}
/* c8 ignore stop */
