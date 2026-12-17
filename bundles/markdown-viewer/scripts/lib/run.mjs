import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
export function run(entry, args) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    stdio: "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command failed (${result.status})`);
}
export function typecheck() {
  run(require.resolve("typescript/bin/tsc"), [
    "--noEmit",
    "--project",
    "tsconfig.json",
  ]);
}
export function test(args) {
  run(join(dirname(require.resolve("vitest/package.json")), "vitest.mjs"), [
    "run",
    "--root",
    ".",
    "--config",
    "../../vitest.config.ts",
    ...args,
  ]);
}
