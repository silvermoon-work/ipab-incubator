import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

function writeSampleDir(dir, sample) {
  mkdirSync(join(dir, "blueprint"), { recursive: true });
  writeFileSync(
    join(dir, ".bundle.yaml"),
    [
      `title: ${JSON.stringify(sample.project.title)}`,
      `description: ${JSON.stringify(sample.project.description ?? sample.project.title)}`,
      "entry: tower.json",
      "type: .bundle-type.yaml",
      "",
    ].join("\n"),
    "utf8",
  );
  copyFileSync(
    join(root, "schemas", "tower-project.json"),
    join(dir, ".bundle-type.yaml"),
  );
  writeFileSync(
    join(dir, "tower.json"),
    `${JSON.stringify(sample.project, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(
    join(dir, "blueprint", "blueprint.json"),
    `${JSON.stringify(sample.blueprint, null, 2)}\n`,
    "utf8",
  );
  for (const [layerId, deliverable] of Object.entries(sample.deliverables)) {
    const layerDir = join(dir, "deliverables", layerId);
    mkdirSync(layerDir, { recursive: true });
    writeFileSync(
      join(layerDir, "deliverable.json"),
      `${JSON.stringify(deliverable, null, 2)}\n`,
      "utf8",
    );
  }
}

export async function buildApp() {
  const work = mkdtempSync(join(root, ".ipab-tower-build-"));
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

    const { createSlidesTowerDemo, createSlidesTowerReevalDemo } = await import(
      pathToFileURL(samplesPath).href
    );
    const demoDir = join(work, "slides-tower-demo");
    const reevalDir = join(work, "slides-tower-reeval");
    writeSampleDir(demoDir, createSlidesTowerDemo());
    writeSampleDir(reevalDir, createSlidesTowerReevalDemo());

    const samplesDir = join(root, "dist", "samples");
    mkdirSync(samplesDir, { recursive: true });

    const cli = join(
      dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
      "dist",
      "main.js",
    );
    for (const [command, input, output] of [
      [
        ["bundle", "assemble"],
        join(root, "dist", "prepared-app"),
        join(root, "dist", "app.car"),
      ],
      [["bundle", "build"], demoDir, join(samplesDir, "slides-tower-demo.car")],
      [
        ["bundle", "build"],
        reevalDir,
        join(samplesDir, "slides-tower-reeval.car"),
      ],
    ]) {
      const result = spawnSync(
        process.execPath,
        [
          cli,
          "--state-dir",
          join(work, "state"),
          ...command,
          input,
          "--output",
          output,
          "--no-import",
          "--replace",
        ],
        { stdio: "inherit", shell: false },
      );
      if (result.error) throw result.error;
      if (result.status !== 0)
        throw new Error(`Bundle build failed (${result.status})`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
