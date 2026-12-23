import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  buildEsmEntry,
  packAppBundleCar,
  writeMcpHtmlAsset,
} from "../../../../scripts/lib/build-app-car.mjs";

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

export async function prebuild(outputDir = process.env.IPAB_BUILD_DIR) {
  if (!outputDir) throw new Error("Provide IPAB_BUILD_DIR or outputDir.");
  const mcpDir = join(outputDir, "resources", "mcp");
  await mkdir(mcpDir, { recursive: true });
  await buildEsmEntry({
    entryPoint: join(root, "src", "main.ts"),
    outfile: join(outputDir, "app.mjs"),
    cwd: root,
  });
  const browserBundle = await build({
    entryPoints: [join(root, "src", "browser.ts")],
    outdir: mcpDir,
    entryNames: "bug",
    platform: "browser",
    format: "iife",
    target: "es2022",
    bundle: true,
    minify: true,
    write: false,
  });
  const jsFile = browserBundle.outputFiles.find((file) =>
    file.path.endsWith(".js"),
  );
  const cssFile = browserBundle.outputFiles.find((file) =>
    file.path.endsWith(".css"),
  );
  if (!jsFile || !cssFile) {
    throw new Error("Expected esbuild to emit both bug.js and bug.css.");
  }
  const styleCss = cssFile.text.replace(/<\/style/gi, "<\\/style");
  const scriptCode = jsFile.text.replace(/<\/script/gi, "<\\/script");
  const templateHtml = await readFile(join(root, "index.html"), "utf8");
  const cssLinkTag = '<link rel="stylesheet" href="bug.css" />';
  const jsScriptTag = '<script src="bug.js" defer></script>';
  if (
    !templateHtml.includes(cssLinkTag) ||
    !templateHtml.includes(jsScriptTag)
  ) {
    throw new Error(
      "index.html is missing expected bug.css link or bug.js script placeholder.",
    );
  }
  const selfContainedHtml = templateHtml
    .replace(cssLinkTag, () => `<style>${styleCss}</style>`)
    .replace(jsScriptTag, () => `<script>${scriptCode}</script>`);
  await writeMcpHtmlAsset({
    html: selfContainedHtml,
    htmlPath: join(mcpDir, "index.html"),
    assetDir: mcpDir,
    title: "Bug Viewer",
  });
}

export async function buildApp() {
  const cli = join(
    dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
    "dist",
    "main.js",
  );
  const stageDir = join(root, "dist", "prepared-app");
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });
  await prebuild(stageDir);
  await packAppBundleCar({
    stageDir,
    outCar: join(root, "dist", "app.car"),
    title: "Bug Viewer",
    description:
      "Portable Bug Bundle Viewer with local image and video evidence and Agent-only editing operators.",
  });

  const work = await mkdtemp(join(root, ".ipab-bug-build-"));
  try {
    const type = await readFile(join(root, "schemas", "bug.json"));
    const example = join(work, "example");
    await mkdir(example);
    await writeFile(
      join(example, ".bundle.yaml"),
      "title: Bug report example\ndescription: An illustrative report, not a confirmed product defect.\nentry: bug.json\ntype: bug-type.json\n",
    );
    await writeFile(join(example, "bug-type.json"), type);
    await cp(join(root, "content", "bug.json"), join(example, "bug.json"));
    const template = join(work, "template");
    await cp(join(root, "template"), template, { recursive: true });
    await writeFile(join(template, "project", "bug-type.json"), type);
    const contract = join(work, "contract");
    await mkdir(contract);
    await writeFile(
      join(contract, ".bundle.yaml"),
      "title: IPAB Bug v1 type contract\nentry: bug-type.json\ntype: .bundle-type.yaml\n",
    );
    await writeFile(
      join(contract, ".bundle-type.yaml"),
      "contentType: application/json\n",
    );
    await writeFile(join(contract, "bug-type.json"), type);
    await cp(join(root, "README.md"), join(contract, "README.md"));
    for (const [command, input, name] of [
      [["bundle", "build"], example, "bug-example"],
      [["bundle", "build"], template, "bug-template"],
      [["bundle", "build"], contract, "bug-contract"],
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
          join(root, "dist", `${name}.car`),
          "--no-import",
          "--replace",
        ],
        { stdio: "inherit", shell: false },
      );
      if (result.error) throw result.error;
      if (result.status !== 0)
        throw new Error(`${name} build failed (${result.status})`);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
