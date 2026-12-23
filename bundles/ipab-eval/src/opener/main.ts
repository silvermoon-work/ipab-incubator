import type { AppContext } from "./context.js";
import {
  openCompareBundle,
  type OpenCompareOptions,
  type OpenedCompareResult,
} from "./opener.js";

declare const ipab: AppContext;

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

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

/* v8 ignore start */
if (typeof ipab !== "undefined") {
  runOpenerMain(ipab, process.argv).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
/* v8 ignore stop */
