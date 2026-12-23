import { startCompareOpener } from "./opener.js";

/* c8 ignore start */
const target = process.argv[2] ?? process.env.IPAB_TARGET_BUNDLE;
if (!target) {
  console.error("Usage: ipab-eval-opener <compare-bundle-dir>");
  process.exitCode = 2;
} else {
  const port = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 0;
  void startCompareOpener(target, Number.isFinite(port) ? port : 0)
    .then((srv) => {
      console.log(`IPAB Eval Compare Opener serving ${srv.cid} at ${srv.url}`);
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
/* c8 ignore stop */
