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
import { prepareApp } from "@ipab/cli/devtools";
import { createOrderCheckoutSampleDocument } from "@ipab/uml-core";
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
    plugins: [elkNoIndirectRequirePlugin],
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
  const work = await mkdtemp(join(root, ".ipab-uml-editor-build-"));
  try {
    await prepareApp(root, { replace: true });

    const sampleDir = join(work, "order-checkout");
    await mkdir(sampleDir, { recursive: true });
    await copyFile(
      join(root, "schemas", "uml-studio.json"),
      join(sampleDir, ".bundle-type.yaml"),
    );
    await writeFile(
      join(sampleDir, ".bundle.yaml"),
      [
        "title: Order Checkout System",
        "description: Multi-diagram UML Studio sample modeling order lifecycle states and checkout payment interactions over one shared Logic Backbone.",
        "entry: diagram.json",
        "type: .bundle-type.yaml",
        "",
      ].join("\n"),
    );
    const sampleDoc = createOrderCheckoutSampleDocument();
    await writeFile(
      join(sampleDir, "diagram.json"),
      `${JSON.stringify(sampleDoc, null, 2)}\n`,
    );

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
