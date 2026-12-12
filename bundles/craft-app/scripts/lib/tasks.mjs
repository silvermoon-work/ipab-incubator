import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as buildNode } from "esbuild";
import { build as buildWeb } from "vite";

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

export async function prebuild() {
  const output = process.env.IPAB_BUILD_DIR;
  if (!output) throw new Error("Run prepareApp to provide IPAB_BUILD_DIR.");
  await buildNode({
    entryPoints: [join(root, "src", "server", "main.ts")],
    outfile: join(output, "app.cjs"),
    platform: "node",
    format: "cjs",
    target: "node22.20",
    bundle: true,
    alias: {
      react: dirname(require.resolve("react/package.json")),
      "react-dom": dirname(require.resolve("react-dom/package.json")),
    },
  });
  await buildWeb({
    configFile: join(root, "vite.config.mjs"),
    root,
    build: { outDir: join(output, "web"), emptyOutDir: false },
  });
}

export async function buildApp() {
  const { prepareApp } = await import("@ipab/cli/devtools");
  await prepareApp(root, { replace: true });
  const work = mkdtempSync(join(root, ".ipab-craft-build-"));
  const cli = join(
    dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
    "dist",
    "main.js",
  );
  try {
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "--state-dir",
        join(work, "state"),
        "bundle",
        "assemble",
        join(root, "dist", "prepared-app"),
        "--output",
        join(root, "dist", "app.car"),
        "--no-import",
        "--replace",
      ],
      { stdio: "inherit", shell: false },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`App CAR build failed (${result.status})`);

    const sampleRunner = join(work, "samples.mjs");
    await buildNode({
      entryPoints: [join(root, "src", "shared", "samples.ts")],
      outfile: sampleRunner,
      platform: "node",
      format: "esm",
      target: "node22.20",
      bundle: true,
      packages: "external",
    });
    const { buildSampleSuite } = await import(pathToFileURL(sampleRunner).href);
    const suite = await buildSampleSuite();
    const samplesDir = join(root, "dist", "samples");
    mkdirSync(samplesDir, { recursive: true });
    writeFileSync(join(samplesDir, "blueprint.car"), suite.blueprint.carBytes);
    writeFileSync(
      join(samplesDir, "craft-level0.car"),
      suite.crafts.level0.carBytes,
    );
    writeFileSync(
      join(samplesDir, "craft-synced.car"),
      suite.crafts.synced.carBytes,
    );
    writeFileSync(
      join(samplesDir, "craft-stale.car"),
      suite.crafts.stale.carBytes,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
