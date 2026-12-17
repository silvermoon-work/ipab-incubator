import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as buildNode } from "esbuild";
import { build as buildWeb } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const bundlesDir = resolve(root, "..");
const require = createRequire(import.meta.url);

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

export function typecheck() {
  for (const project of [
    "tsconfig.server.json",
    "tsconfig.web.json",
    "tsconfig.json",
  ]) {
    run("typescript/bin/tsc", ["--noEmit", "--project", project]);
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

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export async function buildApp() {
  const work = mkdtempSync(join(root, ".ipab-blueprint-build-"));
  try {
    const samplesPath = join(work, "samples.mjs");
    await buildNode({
      entryPoints: [join(root, "src", "shared", "samples.ts")],
      outfile: samplesPath,
      bundle: true,
      packages: "external",
      platform: "node",
      format: "esm",
      target: "node22.20",
    });

    const { prepareApp } = await import("@ipab/cli/devtools");
    await prepareApp(root, { replace: true });

    const samplesDir = join(root, "dist", "samples");
    rmSync(samplesDir, { recursive: true, force: true });
    mkdirSync(samplesDir, { recursive: true });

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

    const { encodeSchema } = await import("@ipab/bundle/data");
    const { buildBlueprintContentCar, createDemoBlueprintModel } = await import(
      pathToFileURL(samplesPath).href
    );

    const blueprintSchema = readJson(join(root, "schemas", "blueprint.json"));
    const markdownSchema = readJson(
      join(bundlesDir, "markdown-viewer", "schemas", "markdown.json"),
    );
    const umlSchema = readJson(
      join(bundlesDir, "uml-viewer", "schemas", "uml-studio.json"),
    );
    const weeklySchema = readJson(
      join(bundlesDir, "weekly-draft-viewer", "schemas", "contribution.json"),
    );

    const [markdownType, umlType, weeklyType] = await Promise.all([
      encodeSchema(markdownSchema),
      encodeSchema(umlSchema),
      encodeSchema(weeklySchema),
    ]);

    const demoBlueprint = createDemoBlueprintModel({
      noteSchemaCid: markdownType.cid.toV1().toString(),
      umlSchemaCid: umlType.cid.toV1().toString(),
      weeklySchemaCid: weeklyType.cid.toV1().toString(),
    });
    const demoCar = await buildBlueprintContentCar(
      demoBlueprint,
      blueprintSchema,
    );
    writeFileSync(
      join(samplesDir, "tower-blueprint-demo.car"),
      demoCar.carBytes,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
