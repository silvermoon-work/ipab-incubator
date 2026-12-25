import { Readable } from "node:stream";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  runKernelApp,
  type KernelApp,
} from "@ipab/app-sdk";
import { CID } from "multiformats/cid";
import { z } from "zod";
import type { AppContext } from "./context.js";
import {
  openCompareBundle,
  type OpenCompareOptions,
  type OpenedCompareResult,
} from "./opener.js";

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;
const openRequestSchema = z.strictObject({ op: z.literal("compare.open") });
const openerArgsSchema = z.tuple([
  z
    .string()
    .refine(
      (cid) => CID.parse(cid).toV1().toString() === cid,
      "Expected an exact Content Bundle CID.",
    ),
]);

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

export async function runOpenerMain(
  ctx: AppContext,
  argv: readonly string[],
  writeStdout: (text: string) => void = (t) => {
    process.stdout.write(t);
  },
  options?: OpenCompareOptions,
): Promise<OpenedCompareResult> {
  const businessArgv = stripIpabHostMarkers(argv.slice(2));
  if (businessArgv.length !== 1 || !businessArgv[0]) {
    throw new Error("Usage: ipab-eval-opener <compare-bundle-cid>");
  }
  const cid = businessArgv[0];
  const opened = await openCompareBundle(ctx, cid, options);
  writeStdout(`${opened.entryPath}\n`);
  return opened;
}

export function createCompareOpenerApp(
  options?: OpenCompareOptions,
): KernelApp {
  let opening: Promise<OpenedCompareResult> | undefined;
  return {
    async request({ client, argv, signal }, payload) {
      openRequestSchema.parse(
        JSON.parse(new TextDecoder().decode(decodePayloadBytes(payload))),
      );
      const [cid] = openerArgsSchema.parse(stripIpabHostMarkers(argv));
      const context: AppContext = {
        async inspectBundle(root) {
          const inspected = await client.content.inspect(
            { target: { root, path: "/" } },
            { signal },
          );
          if (inspected.rootCid !== root || inspected.node.kind !== "bundle") {
            throw new Error(`Expected an exact Bundle root CID: ${root}.`);
          }
          return {
            cid: inspected.cid,
            schemaCid: inspected.node.tid,
            entry: inspected.node.manifest.entry,
          };
        },
        async readFile(root, path) {
          const { stream } = await client.downloadFile({
            target: { root, path: `/${path}` },
            signal,
          });
          return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
        },
      };
      opening ??= openCompareBundle(context, cid, options);
      const opened = await opening;
      return encodePayloadBytes(
        new TextEncoder().encode(JSON.stringify({ file: opened.entryPath })),
      );
    },
  };
}

/* v8 ignore start */
if (process.env["IPAB_KERNEL_ENDPOINT"]) {
  void runKernelApp(createCompareOpenerApp()).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
/* v8 ignore stop */
