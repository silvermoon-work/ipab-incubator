import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const output = process.env.IPAB_BUILD_DIR;
if (!output) throw new Error("Use prepareApp to provide IPAB_BUILD_DIR.");
await build({
  entryPoints: ["src/main.ts"],
  outfile: join(output, "app.cjs"),
  platform: "node",
  format: "cjs",
  target: "node22.15",
  bundle: true,
});
const mcpBuild = await build({
  entryPoints: ["src/mcp-view.ts"],
  platform: "browser",
  format: "iife",
  target: "es2022",
  bundle: true,
  write: false,
});
const rawScript = mcpBuild.outputFiles[0]?.text ?? "";
const safeScript = rawScript.replace(/<\/script/gi, "<\\/script");
const viewerHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open Note</title>
<style>
:root{color-scheme:light dark;--bg:#ffffff;--fg:#1f2328;--muted:#59636e;--border:#d0d7de;--accent:#0969da;--accent-bg:#ddf4ff;--warn-bg:#fff8c5;--warn-border:#d4a72c;--surface:#f6f8fa;}
:root[data-theme="dark"]{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--border:#30363d;--accent:#58a6ff;--accent-bg:#13233a;--warn-bg:#2d2306;--warn-border:#9e6a03;--surface:#161b22;}
*{box-sizing:border-box;}
body{margin:0;padding:12px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg);}
.header{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;background:var(--bg);}
.header h1{margin:0;font-size:16px;}
.meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);flex-wrap:wrap;}
.badge{padding:2px 6px;border:1px solid var(--border);border-radius:999px;background:var(--surface);}
[hidden]{display:none !important;}
.cid-meta{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;word-break:break-all;}
.panel{border:1px solid var(--border);border-radius:6px;padding:10px;background:var(--surface);}
.panel h2{margin:0 0 8px;font-size:13px;color:var(--muted);}
.note-block{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;scroll-margin-top:100px;}
.note-block[data-ipab-kind="title"]{font-size:22px;color:var(--fg);}
.note-block[data-ipab-kind="heading"]{font-weight:600;}
.note-block[data-ipab-kind="code"]{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;}
.status{margin-top:10px;font-size:12px;color:var(--muted);}
</style>
</head>
<body>
<div id="open-note-root"></div>
<script>${safeScript}</script>
</body>
</html>
`;
await mkdir(join(output, "mcp"), { recursive: true });
await writeFile(join(output, "mcp", "viewer.html"), viewerHtml, "utf8");
