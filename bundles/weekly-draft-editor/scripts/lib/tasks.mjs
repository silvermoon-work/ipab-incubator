import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, copyFileSync, cpSync, mkdirSync } from "node:fs";
import { dirname, join, isAbsolute } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { prepareApp } from "@ipab/cli/devtools";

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
  if (!output) throw new Error("Use prepareApp to provide IPAB_BUILD_DIR.");
  mkdirSync(join(output, "mcp"), { recursive: true });
  for (const [entry, outfile, platform, format, target] of [
    ["main.ts", "app.cjs", "node", "cjs", "node22.20"],
    ["browser.ts", join("mcp", "draft.js"), "browser", "iife", "es2022"],
  ])
    await build({
      entryPoints: [join(root, "src", entry)],
      outfile: join(output, outfile),
      platform,
      format,
      bundle: true,
      target,
    });
  copyFileSync(join(root, "index.html"), join(output, "mcp", "index.html"));
}
export async function buildApp() {
  const work = mkdtempSync(join(root, ".ipab-weekly-build-"));
  try {
    const definition = join(work, "definition.mjs");
    await build({
      entryPoints: [join(root, "src", "app.ts")],
      outfile: definition,
      bundle: true,
      packages: "external",
      platform: "node",
      format: "esm",
      target: "node22.20",
    });
    const { draftEditor, supportedTypes } = await import(
      pathToFileURL(definition).href
    );
    await prepareApp(root, {
      replace: true,
      supportedTypes: (await supportedTypes(draftEditor)).map(
        (item) => item.type,
      ),
    });
    const content = join(work, "content");
    cpSync(join(root, "content"), content, { recursive: true });
    copyFileSync(
      join(root, "schemas", "contribution.json"),
      join(content, ".bundle-type.yaml"),
    );
    const cli = join(
      dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
      "dist",
      "main.js",
    );
    for (const [command, input, output] of [
      [["bundle", "assemble"], join(root, "dist", "prepared-app"), "app.car"],
      [["bundle", "build"], content, "draft.car"],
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
          join(root, "dist", output),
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
