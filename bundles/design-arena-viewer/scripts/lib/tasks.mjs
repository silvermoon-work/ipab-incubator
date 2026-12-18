import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildNode } from "esbuild";
import { build as buildWeb } from "vite";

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

export async function prebuild() {
  const output = process.env.IPAB_BUILD_DIR;
  if (!output) throw new Error("Run prepareApp to provide IPAB_BUILD_DIR.");
  const mcpDir = join(output, "mcp");
  mkdirSync(mcpDir, { recursive: true });

  writeFileSync(
    join(output, "ipab-discovery.v1.json"),
    `${JSON.stringify(DISCOVERY_METADATA)}\n`,
    "utf8",
  );

  await buildNode({
    entryPoints: [join(root, "src", "server", "main.ts")],
    outfile: join(output, "app.cjs"),
    platform: "node",
    format: "cjs",
    target: "node22.20",
    bundle: true,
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
  const work = mkdtempSync(join(root, ".ipab-design-arena-viewer-build-"));
  try {
    const { prepareApp } = await import("@ipab/cli/devtools");
    await prepareApp(root, { replace: true });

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
