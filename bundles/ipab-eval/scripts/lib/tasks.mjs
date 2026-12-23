import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildEsbuild } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);

const COMPARE_BUNDLE_TYPE = {
  contentType: "text/html",
};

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

export async function prebuild() {
  const output = process.env.IPAB_BUILD_DIR;
  if (!output) throw new Error("Run prepareApp to provide IPAB_BUILD_DIR.");
  mkdirSync(output, { recursive: true });

  writeFileSync(
    join(output, "ipab-discovery.v1.json"),
    `${JSON.stringify(DISCOVERY_METADATA)}\n`,
    "utf8",
  );

  await buildViewer();
  const viewerSource = readVerifiedViewerSource();
  mkdirSync(join(output, "web"), { recursive: true });
  copyFileSync(
    join(root, "dist", "web", "viewer.js"),
    join(output, "web", "viewer.js"),
  );

  await buildEsbuild({
    entryPoints: [join(root, "src", "opener", "main.ts")],
    outfile: join(output, "app.cjs"),
    platform: "node",
    format: "cjs",
    target: "node22.20",
    bundle: true,
    minify: true,
    define: {
      __IPAB_EVAL_EMBEDDED_VIEWER_JS__: JSON.stringify(viewerSource),
    },
  });
}

export async function buildApp() {
  await buildViewer();
  await buildCli();

  const work = mkdtempSync(join(root, ".ipab-eval-build-"));
  try {
    const { prepareApp } = await import("@ipab/cli/devtools");
    await prepareApp(root, {
      replace: true,
      supportedTypes: [COMPARE_BUNDLE_TYPE],
    });

    const packagedViewerPath = join(
      root,
      "dist",
      "prepared-app",
      "resources",
      "web",
      "viewer.js",
    );
    if (!existsSync(packagedViewerPath)) {
      throw new Error(
        `Prepared app is missing required interactive viewer asset: ${packagedViewerPath}`,
      );
    }
    const packagedViewer = readFileSync(packagedViewerPath, "utf8");
    if (
      !packagedViewer.includes("Source Axis Matrix") ||
      !packagedViewer.includes("data-focus-key")
    ) {
      throw new Error(
        "Prepared app viewer.js does not contain the full interactive Compare viewer bundle.",
      );
    }
    const packagedAppCjs = readFileSync(
      join(root, "dist", "prepared-app", "resources", "app.cjs"),
      "utf8",
    );
    if (
      !packagedAppCjs.includes("Source Axis Matrix") ||
      !packagedAppCjs.includes("data-focus-key")
    ) {
      throw new Error(
        "Prepared app.cjs does not embed the full interactive Compare viewer bundle.",
      );
    }

    const cli = join(
      dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
      "dist",
      "main.js",
    );
    const assemble = spawnSync(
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
    if (assemble.error) throw assemble.error;
    if (assemble.status !== 0) {
      throw new Error(`App CAR assemble failed (${String(assemble.status)})`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
