import { runViewer } from "@ipab/viewer-sdk";
import { templateViewer } from "./app.js";

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

void runViewer({
  viewer: templateViewer,
  argv: stripIpabHostMarkers(process.argv.slice(2)),
}).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
