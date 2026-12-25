import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildEsbuild } from "esbuild";
import { packAppBundleCar } from "../../../../scripts/lib/build-app-car.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);

const DISCOVERY_METADATA = {
  version: 1,
  mode: "viewer",
  capabilities: ["read"],
  tags: ["eval", "rsi", "compare", "benchmark"],
  summary:
    "Open self-contained IPAB Eval Compare Bundles offline in the local browser.",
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

export async function buildViewer() {
  const webOutDir = join(root, "dist", "web");
  mkdirSync(webOutDir, { recursive: true });
  await buildEsbuild({
    entryPoints: [join(root, "src", "web", "viewer.ts")],
    outfile: join(webOutDir, "viewer.js"),
    platform: "browser",
    format: "iife",
    target: "es2022",
    bundle: true,
    minify: true,
  });
}

function readVerifiedViewerSource() {
  const viewerPath = join(root, "dist", "web", "viewer.js");
  const source = readFileSync(viewerPath, "utf8");
  if (
    !source.includes("Source Axis Matrix") ||
    !source.includes("data-focus-key")
  ) {
    throw new Error(
      `Built viewer.js (${viewerPath}) does not contain the full interactive Compare viewer bundle.`,
    );
  }
  return source;
}

export async function buildCli() {
  const distDir = join(root, "dist");
  mkdirSync(distDir, { recursive: true });
  const viewerSource = readVerifiedViewerSource();
  await buildEsbuild({
    entryPoints: [join(root, "src", "cli.ts")],
    outfile: join(distDir, "cli.mjs"),
    platform: "node",
    format: "esm",
    target: "node22.20",
    bundle: true,
    packages: "external",
    define: {
      __IPAB_EVAL_EMBEDDED_VIEWER_JS__: JSON.stringify(viewerSource),
    },
  });
  await buildEsbuild({
    entryPoints: [join(root, "src", "score", "worker.mjs")],
    outfile: join(distDir, "score-worker.mjs"),
    platform: "node",
    format: "esm",
    target: "node22.20",
    bundle: true,
    packages: "external",
  });
}

export async function prebuild(output = process.env.IPAB_BUILD_DIR) {
  if (!output) throw new Error("Provide IPAB_BUILD_DIR or output directory.");
  const resources = join(output, "resources");
  mkdirSync(join(resources, "web"), { recursive: true });

  writeFileSync(
    join(resources, "ipab-discovery.v1.json"),
    `${JSON.stringify(DISCOVERY_METADATA)}\n`,
    "utf8",
  );

  await buildViewer();
  const viewerSource = readVerifiedViewerSource();
  copyFileSync(
    join(root, "dist", "web", "viewer.js"),
    join(resources, "web", "viewer.js"),
  );

  await buildEsbuild({
    entryPoints: [join(root, "src", "opener", "main.ts")],
    outfile: join(output, "app.mjs"),
    platform: "node",
    format: "esm",
    target: "node22.20",
    bundle: true,
    minify: true,
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
    define: {
      __IPAB_EVAL_EMBEDDED_VIEWER_JS__: JSON.stringify(viewerSource),
    },
  });
}

export async function buildApp() {
  const stageDir = join(root, "dist", "prepared-app");
  rmSync(stageDir, { recursive: true, force: true });
  await prebuild(stageDir);
  await buildCli();

  const packagedOpener = readFileSync(join(stageDir, "app.mjs"), "utf8");
  if (
    !packagedOpener.includes("Source Axis Matrix") ||
    !packagedOpener.includes("data-focus-key")
  ) {
    throw new Error(
      "Prepared app.mjs does not embed the full interactive Compare viewer bundle.",
    );
  }
  await packAppBundleCar({
    stageDir,
    outCar: join(root, "dist", "app.car"),
    title: "IPAB Eval Compare Opener",
    description: DISCOVERY_METADATA.summary,
  });
}
