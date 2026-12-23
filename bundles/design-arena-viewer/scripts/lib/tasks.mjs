import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildWeb } from "vite";
import {
  buildEsmEntry,
  packAppBundleCar,
} from "../../../../scripts/lib/build-app-car.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);

const DISCOVERY_METADATA = {
  version: 1,
  mode: "viewer",
  capabilities: ["read"],
  tags: ["arena", "benchmark", "design", "evaluation"],
  summary:
    "Read-only Design Arena viewer for multi-model technical proposal blind evaluations with round switching, leaderboards, judge matrices, score heatmaps, critiques, and a Markdown proposal reader.",
};

export function run(entry, args) {
  const result = spawnSync(
    process.execPath,
    [isAbsolute(entry) ? entry : require.resolve(entry), ...args],
    { cwd: root, stdio: "inherit", shell: false },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed: ${entry} (${String(result.status)})`);
  }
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
  const resourcesDir = join(outputDir, "resources");
  const mcpDir = join(resourcesDir, "mcp");
  mkdirSync(mcpDir, { recursive: true });

  writeFileSync(
    join(resourcesDir, "ipab-discovery.v1.json"),
    `${JSON.stringify(DISCOVERY_METADATA)}\n`,
    "utf8",
  );

  await buildEsmEntry({
    entryPoint: join(root, "src", "server", "main.ts"),
    outfile: join(outputDir, "app.mjs"),
    cwd: root,
    minify: true,
  });

  await buildWeb({
    configFile: join(root, "vite.config.mjs"),
    root,
    base: "./",
    logLevel: "warn",
    build: { outDir: mcpDir, emptyOutDir: true },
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
    title: "IPAB Design Arena Viewer",
    description:
      "Read-only Design Arena viewer for multi-model technical proposal blind evaluations with round switching, leaderboards, judge matrices, score heatmaps, critiques, and a built-in Markdown proposal reader.",
  });
}
