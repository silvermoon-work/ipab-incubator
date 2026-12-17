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

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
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
      throw new Error(`App CAR assemble failed (${assemble.status})`);
    }

    const { buildHeteroSampleSuite } = await import(
      pathToFileURL(samplesPath).href
    );
    const suite = await buildHeteroSampleSuite({
      towerSchema: readJson(join(root, "schemas", "tower-project.json")),
      blueprintSchema: readJson(
        join(bundlesDir, "blueprint-viewer", "schemas", "blueprint.json"),
      ),
      markdownSchema: readJson(
        join(bundlesDir, "markdown-reader", "schemas", "markdown.json"),
      ),
      umlSchema: readJson(
        join(bundlesDir, "uml-viewer", "schemas", "uml-studio.json"),
      ),
      weeklySchema: readJson(
        join(bundlesDir, "weekly-draft-viewer", "schemas", "contribution.json"),
      ),
      umlSampleCarBytes: readFileSync(
        join(bundlesDir, "uml-viewer", "dist", "samples", "order-checkout.car"),
      ),
      blueprintViewerAppCarBytes: readFileSync(
        join(bundlesDir, "blueprint-viewer", "dist", "app.car"),
      ),
      markdownReaderAppCarBytes: readFileSync(
        join(bundlesDir, "markdown-reader", "dist", "app.car"),
      ),
      umlViewerAppCarBytes: readFileSync(
        join(bundlesDir, "uml-viewer", "dist", "app.car"),
      ),
      weeklyDraftViewerAppCarBytes: readFileSync(
        join(bundlesDir, "weekly-draft-viewer", "dist", "app.car"),
      ),
    });

    writeFileSync(
      join(samplesDir, "blueprint-demo.car"),
      suite.blueprintDemo.carBytes,
    );
    writeFileSync(
      join(samplesDir, "blueprint-reeval.car"),
      suite.blueprintReeval.carBytes,
    );
    writeFileSync(
      join(samplesDir, "l1-brief-note.car"),
      suite.l1BriefNote.carBytes,
    );
    writeFileSync(
      join(samplesDir, "l1-brief-note-v2.car"),
      suite.l1BriefNoteV2.carBytes,
    );
    writeFileSync(
      join(samplesDir, "l2-architecture-uml.car"),
      suite.l2ArchitectureUml.carBytes,
    );
    writeFileSync(
      join(samplesDir, "l3-delivery-draft.car"),
      suite.l3DeliveryDraft.carBytes,
    );
    writeFileSync(
      join(samplesDir, "tower-hetero-demo.car"),
      suite.towerHeteroDemo.carBytes,
    );
    writeFileSync(
      join(samplesDir, "tower-hetero-reeval.car"),
      suite.towerHeteroReeval.carBytes,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
