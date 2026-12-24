import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openBundle } from "@ipab/bundle";
import { build as buildNode } from "esbuild";
import { CID } from "multiformats/cid";
import { build as buildWeb } from "vite";
import {
  buildEsmEntry,
  packAppBundleCar,
} from "../../../../scripts/lib/build-app-car.mjs";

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

export async function prebuild(outputDir = process.env.IPAB_BUILD_DIR) {
  if (!outputDir) throw new Error("Provide IPAB_BUILD_DIR or outputDir.");
  const mcpDir = join(outputDir, "resources", "mcp");
  mkdirSync(mcpDir, { recursive: true });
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

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function resolveWikiViewerCarPath() {
  const explicit = process.env.IPAB_WIKI_VIEWER_CAR?.trim();
  if (explicit) {
    const resolved = resolve(explicit);
    if (!existsSync(resolved)) {
      throw new Error(
        `IPAB_WIKI_VIEWER_CAR does not exist: ${resolved}. Build @ipab/wiki-viewer in silvermoon-work/ipab-apps or point IPAB_WIKI_VIEWER_CAR to a graduated wiki-viewer app.car.`,
      );
    }
    return resolved;
  }
  const sibling = resolve(
    root,
    "..",
    "..",
    "..",
    "ipab-apps",
    "bundles",
    "wiki-viewer",
    "dist",
    "app.car",
  );
  if (existsSync(sibling)) {
    return sibling;
  }
  throw new Error(
    `Missing graduated @ipab/wiki-viewer CAR. Set IPAB_WIKI_VIEWER_CAR to a built or released wiki-viewer app.car (or build silvermoon-work/ipab-apps at ${sibling}).`,
  );
}

async function assertGraduatedWikiViewerCar(carBytes, carPath, extractCarV1) {
  const { cid, blocks } = extractCarV1(carBytes);
  const bundle = await openBundle(CID.parse(cid), {
    resolveCid(blockCid) {
      const block = blocks.get(blockCid.toV1().toString());
      if (!block) {
        return Promise.reject(
          new Error(`Missing block ${blockCid.toString()} in ${carPath}`),
        );
      }
      return Promise.resolve(block);
    },
  });
  if (
    typeof bundle.manifest.entry !== "string" ||
    !bundle.manifest.entry.endsWith(".mjs")
  ) {
    throw new Error(
      `Invalid wiki-viewer CAR at ${carPath}: expected ESM .mjs entry, got "${String(bundle.manifest.entry)}"`,
    );
  }
  const manifestText = await new Response(
    await bundle.readFile("resources/system-app.json"),
  ).text();
  const systemApp = JSON.parse(manifestText);
  if (systemApp?.format !== 1 || systemApp?.name !== "wiki-viewer") {
    throw new Error(
      `Invalid wiki-viewer CAR at ${carPath}: expected resources/system-app.json with format=1 and name="wiki-viewer"`,
    );
  }
}

export async function buildApp() {
  const stageDir = join(root, "dist", "prepared-app");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  await prebuild(stageDir);
  await packAppBundleCar({
    stageDir,
    outCar: join(root, "dist", "app.car"),
    title: "IPAB Tower Viewer",
    description: "Tower of Consensus Viewer and Supervisor MCP Server.",
  });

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

    const samplesDir = join(root, "dist", "samples");
    rmSync(samplesDir, { recursive: true, force: true });
    mkdirSync(samplesDir, { recursive: true });

    const { buildHeteroSampleSuite, extractCarV1 } = await import(
      pathToFileURL(samplesPath).href
    );
    const wikiViewerCarPath = resolveWikiViewerCarPath();
    const wikiViewerAppCarBytes = readFileSync(wikiViewerCarPath);
    await assertGraduatedWikiViewerCar(
      wikiViewerAppCarBytes,
      wikiViewerCarPath,
      extractCarV1,
    );
    const suite = await buildHeteroSampleSuite({
      towerSchema: readJson(join(root, "schemas", "tower-project.json")),
      wikiSchema: readJson(join(root, "schemas", "wiki.json")),
      umlSchema: readJson(
        join(bundlesDir, "uml-viewer", "schemas", "uml-studio.json"),
      ),
      weeklySchema: readJson(
        join(bundlesDir, "weekly-draft-viewer", "schemas", "contribution.json"),
      ),
      umlSampleCarBytes: readFileSync(
        join(bundlesDir, "uml-viewer", "dist", "samples", "order-checkout.car"),
      ),
      wikiViewerAppCarBytes,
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
