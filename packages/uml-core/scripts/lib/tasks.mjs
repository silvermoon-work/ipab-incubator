import { spawnSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);

export function run(entry, args) {
  const result = spawnSync(
    process.execPath,
    [isAbsolute(entry) ? entry : require.resolve(entry), ...args],
    { cwd: root, stdio: "inherit", shell: false },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed: ${entry} (${result.status})`);
  }
}

export function tsc(args) {
  run(
    join(dirname(require.resolve("typescript/package.json")), "bin", "tsc"),
    args,
  );
}

export async function buildPackage() {
  await rm(join(root, "dist"), { recursive: true, force: true });
  tsc(["--project", "tsconfig.build.json"]);
  await mkdir(join(root, "dist", "ui"), { recursive: true });
  await cp(
    join(root, "src", "ui", "styles.css"),
    join(root, "dist", "ui", "styles.css"),
  );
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
