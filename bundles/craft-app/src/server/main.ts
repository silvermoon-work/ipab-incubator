import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  runKernelApp,
  type KernelApp,
  type KernelAppContext,
  type Payload,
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

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const UTF8_ENCODER = new TextEncoder();

class CraftClosingError extends Error {
  constructor() {
    super("Web app is closing or closed");
    this.name = "CraftClosingError";
  }
}

function encodeControlError(code: string, message: string): Payload {
  return encodePayloadBytes(
    UTF8_ENCODER.encode(
      JSON.stringify({
        ok: false,
        error: { code, message },
      }),
    ),
  );
}

function validateControlRequest(payload: Payload): Payload | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(UTF8_DECODER.decode(decodePayloadBytes(payload)));
  } catch (error) {
    return encodeControlError(
      "BAD_REQUEST",
      error instanceof Error ? error.message : "Invalid JSON payload",
    );
  }
  if (
    typeof decoded !== "object" ||
    decoded === null ||
    Array.isArray(decoded)
  ) {
    return encodeControlError(
      "BAD_REQUEST",
      "Control request must be a JSON object",
    );
  }
  const op = (decoded as Record<string, unknown>)["op"];
  if (op !== "web.start") {
    return encodeControlError(
      "UNSUPPORTED_OP",
      `Unsupported control operation: ${String(op).slice(0, 64)}`,
    );
  }
  return null;
}

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

async function prepareCraftWebOptions(
  context: CraftHostContext,
  argv: readonly string[],
  signal: AbortSignal,
): Promise<CreateWebKernelAppOptions> {
  const args = stripIpabHostMarkers(argv).filter((arg) => arg !== "--no-open");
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
  const isAborted = (): boolean => controller.signal.aborted;
  let webApp: KernelApp | undefined;
  let initPromise: Promise<KernelApp> | undefined;

  async function ensureWebApp(ctx: KernelAppContext): Promise<KernelApp> {
    if (webApp) {
      return webApp;
    }
    if (!initPromise) {
      const launching = (async () => {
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
        if (isAborted()) {
          throw new CraftClosingError();
        }
        const created = createWebApp(webOptions);
        if (isAborted()) {
          await Promise.resolve(created.stop?.(ctx)).catch(() => undefined);
          throw new CraftClosingError();
        }
        webApp = created;
        return created;
      })();
      initPromise = launching;
    }
    const inFlight = initPromise;
    try {
      return await inFlight;
    } catch (error) {
      if (initPromise === inFlight) {
        initPromise = undefined;
      }
      throw error;
    }
  }

  return {
    async request(ctx, payload) {
      const validationError = validateControlRequest(payload);
      if (validationError) {
        return validationError;
      }
      if (isAborted()) {
        return encodeControlError("CLOSING", "Web app is closing or closed");
      }
      let inner: KernelApp;
      try {
        inner = await ensureWebApp(ctx);
      } catch (error) {
        if (error instanceof CraftClosingError || isAborted()) {
          return encodeControlError("CLOSING", "Web app is closing or closed");
        }
        return encodeControlError(
          "START_FAILED",
          error instanceof Error
            ? error.message
            : "Failed to initialize Craft app",
        );
      }
      if (isAborted()) {
        return encodeControlError("CLOSING", "Web app is closing or closed");
      }
      return inner.request(ctx, payload);
    },
    async stop(ctx) {
      controller.abort();
      const inFlight = initPromise;
      if (inFlight) {
        await inFlight.catch(() => undefined);
      }
      const current = webApp;
      webApp = undefined;
      await current?.stop?.(ctx);
    },
  };
}

/* c8 ignore start */
if (process.env["IPAB_KERNEL_ENDPOINT"]) {
  void runKernelApp(createCraftKernelApp()).catch((cause: unknown) => {
    console.error(cause);
    process.exitCode = 1;
  });
}
/* c8 ignore stop */
