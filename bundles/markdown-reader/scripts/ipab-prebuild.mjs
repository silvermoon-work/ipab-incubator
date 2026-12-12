import { build as buildNode } from "esbuild";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const output = process.env.IPAB_BUILD_DIR;
if (!output) throw new Error("Run prepareApp to provide IPAB_BUILD_DIR.");
const require = createRequire(import.meta.url);
await buildNode({
  entryPoints: ["src/server/main.ts"],
  outfile: join(output, "app.cjs"),
  platform: "node",
  format: "cjs",
  target: "node22.15",
  bundle: true,
  alias: {
    react: dirname(require.resolve("react/package.json")),
    "react-dom": dirname(require.resolve("react-dom/package.json")),
  },
});
const web = await buildNode({
  entryPoints: ["src/web/main.ts"],
  outfile: join(output, "web", "view.js"),
  platform: "browser",
  format: "esm",
  target: "es2022",
  bundle: true,
  minify: true,
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});
const script = web.outputFiles.find((file) => file.path.endsWith(".js")).text;
const css = web.outputFiles.find((file) => file.path.endsWith(".css")).text;
const html = readFileSync("index.html", "utf8")
  .replace(
    "</head>",
    `<style>${css.replace(/<\/style/giu, "<\\/style")}</style></head>`,
  )
  .replace(
    '<script type="module" src="./src/web/main.ts"></script>',
    () =>
      `<script type="module">${script.replace(/<\/script/giu, "<\\/script")}</script>`,
  );
mkdirSync(join(output, "web"), { recursive: true });
writeFileSync(join(output, "web", "index.html"), html);
