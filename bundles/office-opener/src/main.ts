import {
  decodePayloadBytes,
  encodePayloadBytes,
  runKernelApp,
  type KernelApp,
  type KernelAppContext,
  type Payload,
} from "@ipab/app-sdk";
import { createKernelAppContext } from "./context.js";
import { exportDocument, openDocument, parseCanonicalCid } from "./opener.js";

export const LOCAL_COPY_NOTICE =
  "Opening a local copy. Edits are not saved to IPAB or published to the Swarm.";

export interface OfficeOpenerDeps {
  createContext?: typeof createKernelAppContext;
  exportDocument?: typeof exportDocument;
  openDocument?: typeof openDocument;
  platform?: NodeJS.Platform;
}

interface OfficeOpenResult {
  file: string;
  warning: string;
}

type ParsedRequest =
  | { ok: true }
  | { ok: false; code: "BAD_REQUEST" | "UNSUPPORTED_OP"; message: string };

function encodeJsonPayload(value: unknown): Payload {
  return encodePayloadBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function parseRequestPayload(payload: Payload): ParsedRequest {
  const bytes = decodePayloadBytes(payload);
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: 'Request payload must be JSON object {"op":"office.open"}.',
    };
  }
  const text = new TextDecoder().decode(bytes).trim();
  if (text.length === 0) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: 'Request payload must be JSON object {"op":"office.open"}.',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "Request payload must be valid JSON.",
    };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: 'Request payload must be JSON object {"op":"office.open"}.',
    };
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (typeof record["op"] !== "string") {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: 'Request payload must specify string field "op".',
    };
  }
  if (record["op"] !== "office.open") {
    return {
      ok: false,
      code: "UNSUPPORTED_OP",
      message: `Unsupported operation: ${record["op"]}`,
    };
  }
  if (keys.length !== 1) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message:
        'Request payload for "office.open" does not accept additional fields; pass the target CID via argv.',
    };
  }
  return { ok: true };
}

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

function resolveTargetCid(ctx: KernelAppContext): string {
  const businessArgv = stripIpabHostMarkers(ctx.argv);
  if (businessArgv.length !== 1 || !businessArgv[0]) {
    throw new Error("Office Opener requires one exact content Bundle CID.");
  }
  return parseCanonicalCid(businessArgv[0]);
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error("Operation aborted.");
  error.name = "AbortError";
  return error;
}

export function createOfficeOpenerApp(deps: OfficeOpenerDeps = {}): KernelApp {
  const createContext = deps.createContext ?? createKernelAppContext;
  const exportDoc = deps.exportDocument ?? exportDocument;
  const openDoc = deps.openDocument ?? openDocument;
  const platform = deps.platform ?? process.platform;

  let executionPromise: Promise<OfficeOpenResult> | undefined;

  return {
    async request(ctx: KernelAppContext, payload: Payload): Promise<Payload> {
      const parsed = parseRequestPayload(payload);
      if (!parsed.ok) {
        return encodeJsonPayload({
          ok: false,
          error: {
            code: parsed.code,
            message: parsed.message,
          },
        });
      }

      if (!executionPromise) {
        executionPromise = (async (): Promise<OfficeOpenResult> => {
          try {
            const cid = resolveTargetCid(ctx);
            const file = await exportDoc(createContext(ctx.client), cid, {
              signal: ctx.signal,
            });
            if (ctx.signal.aborted) {
              throw createAbortError(ctx.signal.reason);
            }
            console.error(LOCAL_COPY_NOTICE);
            await openDoc(file, platform, { signal: ctx.signal });
            return { file, warning: LOCAL_COPY_NOTICE };
          } catch (error: unknown) {
            if (!ctx.signal.aborted) {
              console.error(
                error instanceof Error ? error.message : String(error),
              );
            }
            throw error;
          }
        })();
      }

      const result = await executionPromise;
      return encodeJsonPayload({
        ok: true,
        file: result.file,
        warning: result.warning,
      });
    },
  };
}

/* c8 ignore start */
if (process.env["IPAB_KERNEL_ENDPOINT"]) {
  void runKernelApp(createOfficeOpenerApp()).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
/* c8 ignore stop */
