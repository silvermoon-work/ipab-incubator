import { build as buildEsbuild } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildEsmEntry } from "../../../scripts/lib/build-app-car.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);

export async function prebuild(output = process.env.IPAB_BUILD_DIR) {
  if (!output) throw new Error("Provide IPAB_BUILD_DIR or output directory.");
  const reactAlias = {
    react: dirname(require.resolve("react/package.json")),
    "react-dom": dirname(require.resolve("react-dom/package.json")),
  };

  await buildEsmEntry({
    entryPoint: join(root, "src", "server", "main.ts"),
    outfile: join(output, "app.mjs"),
    cwd: root,
    alias: reactAlias,
  });

  const mcpBundle = await buildEsbuild({
    absWorkingDir: root,
    entryPoints: ["src/web/mcp-view.tsx"],
    platform: "browser",
    format: "iife",
    target: "es2022",
    bundle: true,
    minify: true,
    write: false,
    alias: reactAlias,
  });
  const scriptCode = mcpBundle.outputFiles[0].text.replace(
    /<\/script/gi,
    "<\\/script",
  );
  const styleCss = readFileSync(
    join(root, "src", "web", "style.css"),
    "utf8",
  ).replace(/<\/style/gi, "<\\/style");
  const mcpHtml = [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="UTF-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    "    <title>IPAB Template Viewer</title>",
    `    <style>${styleCss}</style>`,
    "  </head>",
    "  <body>",
    '    <div id="ipab-mcp-viewer"></div>',
    `    <script>${scriptCode}</script>`,
    "  </body>",
    "</html>",
    "",
  ].join("\n");
  const mcpDir = join(output, "resources", "mcp");
  mkdirSync(mcpDir, { recursive: true });
  writeFileSync(join(mcpDir, "viewer.html"), mcpHtml, "utf8");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await prebuild();
}
