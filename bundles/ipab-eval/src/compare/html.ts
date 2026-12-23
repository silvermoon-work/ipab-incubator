import type { CompareViewerPayload } from "../types.js";

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeJsonForScriptTag(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export const COMPARE_VIEWER_CSS = `:root {
  --bg: #0e1116;
  --panel: #161b22;
  --border: #2a3240;
  --text: #e6edf3;
  --muted: #8b949e;
  --pass: #2ea043;
  --fail: #f85149;
  --warn: #d29922;
  --accent: #58a6ff;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}
header {
  padding: 20px 28px;
  border-bottom: 1px solid var(--border);
  background: var(--panel);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
h1 { margin: 0; font-size: 1.25rem; }
.meta { font-size: 0.85rem; color: var(--muted); }
.badge {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  font-weight: 600;
  font-size: 0.8rem;
}
.badge-pass { background: rgba(46, 160, 67, 0.2); color: #56d364; border: 1px solid var(--pass); }
.badge-fail { background: rgba(248, 81, 73, 0.2); color: #ff7b72; border: 1px solid var(--fail); }
.badge-warn { background: rgba(210, 153, 34, 0.2); color: #e3b341; border: 1px solid var(--warn); }
.badge-neutral { background: rgba(139, 148, 158, 0.2); color: var(--text); border: 1px solid var(--border); }
main { max-width: 1200px; margin: 0 auto; padding: 24px 28px; }
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}
button {
  background: var(--panel);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 0.85rem;
}
button.active {
  border-color: var(--accent);
  background: rgba(88, 166, 255, 0.16);
}
section.card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 16px 20px;
  margin-bottom: 20px;
}
section.card.warning-card {
  border-color: var(--warn);
  background: rgba(210, 153, 34, 0.08);
}
section.card h2 { margin-top: 0; font-size: 1.05rem; }
section.card h3 { margin-top: 16px; margin-bottom: 8px; font-size: 0.92rem; color: var(--muted); }
table { width: 100%; border-collapse: collapse; font-size: 0.88rem; margin-bottom: 12px; }
th, td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}
th { color: var(--muted); font-weight: 600; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.82rem;
}
pre.drilldown-pre {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 12px;
  overflow-x: auto;
  max-height: 360px;
  font-size: 0.8rem;
  white-space: pre-wrap;
  word-break: break-word;
}
.tr-regressed { color: #ff7b72; font-weight: 600; }
.tr-improved { color: #56d364; font-weight: 600; }
.tr-same { color: var(--muted); }
`;

export function renderCompareHtml(payload: CompareViewerPayload): string {
  const { manifest } = payload;
  const title = `IPAB Eval Compare — ${manifest.scenario.name}`;
  const gateText = manifest.regressionGatePassed
    ? "REGRESSION GATE: PASS"
    : "REGRESSION GATE: FAIL";
  const gateClass = manifest.regressionGatePassed
    ? "badge badge-pass"
    : "badge badge-fail";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="./viewer.css" />
</head>
<body>
  <header>
    <div>
      <h1>${escapeHtml(title)}</h1>
      <div class="meta">Grader: <code>${escapeHtml(manifest.grader.name)}</code> (<code>${escapeHtml(manifest.grader.cid)}</code>)</div>
    </div>
    <span class="${gateClass}" id="gate-badge">${gateText}</span>
  </header>
  <main id="app">
    <noscript>Enable JavaScript to interact with comparison filters and Score drilldowns. Raw data is available in compare.json.</noscript>
  </main>
  <script id="ipab-eval-data" type="application/json">${escapeJsonForScriptTag(payload)}</script>
  <script src="./viewer.js" defer></script>
</body>
</html>
`;
}
