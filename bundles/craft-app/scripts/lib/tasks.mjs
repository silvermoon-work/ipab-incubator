import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as buildNode } from "esbuild";
import { build as buildWeb } from "vite";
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
  await buildEsmEntry({
    entryPoint: join(root, "src", "server", "main.ts"),
    outfile: join(outputDir, "app.mjs"),
    cwd: root,
    alias: {
      react: dirname(require.resolve("react/package.json")),
      "react-dom": dirname(require.resolve("react-dom/package.json")),
    },
  });
  await buildWeb({
    configFile: join(root, "vite.config.mjs"),
    root,
    build: { outDir: join(outputDir, "resources", "web"), emptyOutDir: true },
  });
}

export async function buildApp() {
  const stageDir = join(root, "dist", "prepared-app");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  await prebuild(stageDir);
  await packAppBundleCar({
    stageDir,
    outCar: join(root, "dist", "app.car"),
    title: "IPAB Craft App",
    description:
      "Layered Craft & Blueprint progressive concretization protocol and host Web App.",
  });

  const work = mkdtempSync(join(root, ".ipab-craft-build-"));
  try {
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
