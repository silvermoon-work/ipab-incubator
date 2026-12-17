import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { validateSnapshotBytes } from "@ipab/bundle/data";
import { prepareApp } from "@ipab/cli/devtools";
import { createOrderCheckoutSampleDocument } from "@ipab/uml-core";
import {
  renderDocumentPreviewSnapshots,
  renderDocumentPreviewThumbnail,
} from "@ipab/uml-core/render";
import { build as buildEsbuild } from "esbuild";
import { build as buildVite } from "vite";

const elkNoIndirectRequirePlugin = {
  name: "elk-no-indirect-require",
  setup(build) {
    build.onLoad({ filter: /elk\.bundled\.js$/ }, async (args) => {
      const source = await readFile(args.path, "utf8");
      return {
        contents: source.replaceAll(
          '"function"==typeof require&&require',
          "false",
        ),
        loader: "js",
      };
    });
  },
};

const embedResvgAssetsPlugin = {
  name: "embed-resvg-assets",
  setup(build) {
    build.onLoad({ filter: /png-assets\.[jt]s$/ }, async (args) => {
      const coreRequire = createRequire(args.path);
      const compress = async (specifier) =>
        brotliCompressSync(await readFile(coreRequire.resolve(specifier)), {
          params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 },
        }).toString("base64");
      const [wasmB64, regularB64, boldB64, monoB64] = await Promise.all([
        compress("@resvg/resvg-wasm/index_bg.wasm"),
        compress("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"),
        compress("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"),
        compress("dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf"),
      ]);
      return {
        contents: [
          'import { brotliDecompressSync } from "node:zlib";',
          `const wasmB64 = ${JSON.stringify(wasmB64)};`,
          `const fontB64s = ${JSON.stringify([regularB64, boldB64, monoB64])};`,
          'export async function loadResvgWasmBytes() { return brotliDecompressSync(Buffer.from(wasmB64, "base64")); }',
          'export async function loadResvgFontBuffers() { return fontB64s.map((b64) => brotliDecompressSync(Buffer.from(b64, "base64"))); }',
        ].join("\n"),
        loader: "js",
      };
    });
  },
};

const root = fileURLToPath(new URL("../../", import.meta.url));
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
  if (!output) throw new Error("Use prepareApp to provide IPAB_BUILD_DIR.");
  const mcpDir = join(output, "mcp");
  await mkdir(mcpDir, { recursive: true });

  await buildEsbuild({
    entryPoints: [join(root, "src", "main.ts")],
    outfile: join(output, "app.cjs"),
    platform: "node",
    format: "cjs",
    target: "node22.20",
    bundle: true,
    minify: true,
    plugins: [elkNoIndirectRequirePlugin, embedResvgAssetsPlugin],
  });

  await buildVite({
    configFile: join(root, "vite.config.mjs"),
    base: "./",
    logLevel: "warn",
    build: {
      outDir: mcpDir,
      emptyOutDir: true,
    },
  });
}

export async function buildApp() {
  const cli = join(
    dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
    "dist",
    "main.js",
  );
  const work = await mkdtemp(join(root, ".ipab-uml-viewer-build-"));
  try {
    await prepareApp(root, { replace: true });

    const sampleDir = join(work, "order-checkout");
    await mkdir(sampleDir, { recursive: true });
    await copyFile(
      join(root, "schemas", "uml-studio.json"),
      join(sampleDir, ".bundle-type.yaml"),
    );
    const samplePreviewPath = ".bundle-preview.yaml";
    await writeFile(
      join(sampleDir, ".bundle.yaml"),
      [
        "title: Order Checkout System",
        "description: Multi-diagram UML Studio sample modeling order lifecycle states and checkout payment interactions over one shared Logic Backbone.",
        "entry: diagram.json",
        "type: .bundle-type.yaml",
        `preview: ${samplePreviewPath}`,
        "",
      ].join("\n"),
    );
    const sampleDoc = createOrderCheckoutSampleDocument();
    await writeFile(
      join(sampleDir, "diagram.json"),
      `${JSON.stringify(sampleDoc, null, 2)}\n`,
    );
    const [sampleThumb, sampleSnapshots] = await Promise.all([
      renderDocumentPreviewThumbnail(sampleDoc),
      renderDocumentPreviewSnapshots(sampleDoc),
    ]);
    if (!sampleThumb || sampleSnapshots.length === 0) {
      throw new Error(
        "Failed to render preview thumbnail/snapshots for order-checkout sample.",
      );
    }
    const previewLines = [
      `title: ${JSON.stringify(sampleDoc.title)}`,
      `description: ${JSON.stringify(sampleDoc.description ?? "")}`,
      "layout: large",
      "thumbnail:",
      '  path: "preview/thumbnail.png"',
      `  alt: ${JSON.stringify(sampleThumb.alt)}`,
      `  width: ${String(sampleThumb.width)}`,
      `  height: ${String(sampleThumb.height)}`,
      "snapshots:",
    ];
    const samplePreviewFiles = {
      "preview/thumbnail.png": sampleThumb.png,
    };
    for (const snap of sampleSnapshots) {
      const snapPath = `preview/snapshots/${snap.id}.${snap.extension}`;
      validateSnapshotBytes(snap.bytes, snapPath);
      previewLines.push(
        `  - id: ${JSON.stringify(snap.id)}`,
        `    path: ${JSON.stringify(snapPath)}`,
        `    title: ${JSON.stringify(snap.title)}`,
        `    alt: ${JSON.stringify(snap.alt)}`,
        `    width: ${String(snap.width)}`,
        `    height: ${String(snap.height)}`,
      );
      samplePreviewFiles[snapPath] = snap.bytes;
    }
    samplePreviewFiles[samplePreviewPath] = new TextEncoder().encode(
      `${previewLines.join("\n")}\n`,
    );
    for (const [relPath, content] of Object.entries(samplePreviewFiles)) {
      const target = join(sampleDir, relPath);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }

    const samplesOutDir = join(root, "dist", "samples");
    await mkdir(samplesOutDir, { recursive: true });

    for (const [command, input, output] of [
      [
        ["bundle", "assemble"],
        join(root, "dist", "prepared-app"),
        join(root, "dist", "app.car"),
      ],
      [
        ["bundle", "build"],
        sampleDir,
        join(samplesOutDir, "order-checkout.car"),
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
      if (result.status !== 0) {
        throw new Error(
          `Bundle build failed for ${output} (${String(result.status)})`,
        );
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
