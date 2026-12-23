import {
  decodePayloadBytes,
  encodePayloadBytes,
  runKernelApp,
  type KernelApp,
  type KernelAppContext,
  type Payload,
} from "@ipab/app-sdk";
import { createKernelAppContext } from "./context.js";
import { exportDocument, openDocument } from "./opener.js";

export const LOCAL_COPY_NOTICE =
  "Opening a local copy. Edits are not saved to IPAB or published to the Swarm.";

export interface OfficeOpenerDeps {
  createContext?: typeof createKernelAppContext;
  exportDocument?: typeof exportDocument;
  openDocument?: typeof openDocument;
}

interface OfficeOpenRequest {
  op?: unknown;
  cid?: unknown;
}

function encodeJsonPayload(value: unknown): Payload {
  return encodePayloadBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function parseRequestPayload(payload: Payload): OfficeOpenRequest {
  const bytes = decodePayloadBytes(payload);
  if (bytes.byteLength === 0) {
    return {};
  }
  const text = new TextDecoder().decode(bytes).trim();
  if (text.length === 0) {
    return {};
  }
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed;
  }
  return {};
}

function resolveTargetCid(
  ctx: KernelAppContext,
  req: OfficeOpenRequest,
): string {
  if (typeof req.cid === "string") {
    if (req.cid.length === 0) {
      throw new Error("Office Opener requires one exact content Bundle CID.");
    }
    return req.cid;
  }
  if (ctx.argv.length !== 1 || !ctx.argv[0]) {
    throw new Error("Office Opener requires one exact content Bundle CID.");
  }
  return ctx.argv[0];
}

export function createOfficeOpenerApp(deps: OfficeOpenerDeps = {}): KernelApp {
  const createContext = deps.createContext ?? createKernelAppContext;
  const exportDoc = deps.exportDocument ?? exportDocument;
  const openDoc = deps.openDocument ?? openDocument;

  return {
    async request(ctx: KernelAppContext, payload: Payload): Promise<Payload> {
      try {
        const req = parseRequestPayload(payload);
        if (req.op !== undefined && req.op !== "office.open") {
          const opName =
            typeof req.op === "string" ? req.op : JSON.stringify(req.op);
          return encodeJsonPayload({
            ok: false,
            error: {
              code: "UNSUPPORTED_OP",
              message: `Unsupported operation: ${opName}`,
            },
          });
        }
        const cid = resolveTargetCid(ctx, req);
        const file = await exportDoc(createContext(ctx.client), cid);
        console.error(LOCAL_COPY_NOTICE);
        await openDoc(file);
        return encodeJsonPayload({
          ok: true,
          file,
          notice: LOCAL_COPY_NOTICE,
        });
      } catch (error: unknown) {
        return encodeJsonPayload({
          ok: false,
          error: {
            code: "OPEN_FAILED",
            message: error instanceof Error ? error.message : String(error),
          },
        });
      }
    },
  };
}

/* c8 ignore start */
if (
  process.env["IPAB_KERNEL_ENDPOINT"] &&
  process.env["IPAB_SESSION_ID"] &&
  process.env["IPAB_SESSION_TOKEN"]
) {
  void runKernelApp(createOfficeOpenerApp()).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
/* c8 ignore stop */
