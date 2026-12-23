import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, copyFileSync, cpSync, mkdirSync } from "node:fs";
import { dirname, join, isAbsolute } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  buildEsmEntry,
  packAppBundleCar,
} from "../../../../scripts/lib/build-app-car.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
export function run(entry, args) {
  const result = spawnSync(
    process.execPath,
    [isAbsolute(entry) ? entry : require.resolve(entry), ...args],
    { cwd: root, stdio: "inherit", shell: false },
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`Command failed: ${entry} (${result.status})`);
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
export async function prebuild(outputDir = process.env.IPAB_BUILD_DIR) {
  if (!outputDir) throw new Error("Provide IPAB_BUILD_DIR or outputDir.");
  const mcpDir = join(outputDir, "resources", "mcp");
  mkdirSync(mcpDir, { recursive: true });
  await buildEsmEntry({
    entryPoint: join(root, "src", "main.ts"),
    outfile: join(outputDir, "app.mjs"),
    cwd: root,
  });
  await build({
    entryPoints: [join(root, "src", "browser.ts")],
    outfile: join(mcpDir, "draft.js"),
    platform: "browser",
    format: "iife",
    bundle: true,
    target: "es2022",
  });
  copyFileSync(join(root, "index.html"), join(mcpDir, "index.html"));
}
export async function buildApp() {
  const stageDir = join(root, "dist", "prepared-app");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  await prebuild(stageDir);
  await packAppBundleCar({
    stageDir,
    outCar: join(root, "dist", "app.car"),
    title: "Weekly Draft Viewer",
    description:
      "Weekly report contribution and draft viewer with collaborative review feedback.",
  });

  const work = mkdtempSync(join(root, ".ipab-weekly-build-"));
  try {
    const content = join(work, "content");
    cpSync(join(root, "content"), content, { recursive: true });
    copyFileSync(
      join(root, "schemas", "contribution.json"),
      join(content, ".bundle-type.yaml"),
    );
    const cli = join(
      dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
      "dist",
      "main.js",
    );
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "--state-dir",
        join(work, "state"),
        "bundle",
        "build",
        content,
        "--output",
        join(root, "dist", "draft.car"),
        "--no-import",
        "--replace",
      ],
      { stdio: "inherit", shell: false },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`Bundle build failed (${result.status})`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
