import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertSafeOutputDir, publishBundleAtomically } from "../archive.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
} from "../bundle.js";
import { EXIT_OK, EXIT_REGRESSION } from "../errors.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  type CompareManifest,
} from "../types.js";
import { computeCompareManifest } from "./diff.js";
import { COMPARE_VIEWER_CSS, renderCompareHtml } from "./html.js";

export interface CompareCommandOptions {
  baselineDir: string;
  candidateDirs: readonly string[];
  outDir: string;
  viewerScriptOverride?: string;
}

export interface CompareCommandResult {
  dir: string;
  cid: string;
  manifest: CompareManifest;
  exitCode: number;
}

const FALLBACK_VIEWER_JS = `(() => {
  const el = document.getElementById("ipab-eval-data");
  const app = document.getElementById("app");
  if (!el || !app) return;
  const data = JSON.parse(el.textContent || "{}");
  const pre = document.createElement("pre");
  pre.textContent = JSON.stringify(data, null, 2);
  app.replaceChildren(pre);
})();
`;

async function resolveViewerScript(override?: string): Promise<string> {
  if (override !== undefined) return override;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "viewer.js"),
    resolve(here, "../viewer.js"),
    resolve(here, "../../dist/viewer.js"),
  ];
  for (const candidate of candidates) {
    try {
      return await readFile(candidate, "utf8");
    } catch {
      continue;
    }
  }
  return FALLBACK_VIEWER_JS;
}

export async function executeCompare(
  options: CompareCommandOptions,
): Promise<CompareCommandResult> {
  const inputDirs = [options.baselineDir, ...options.candidateDirs];
  const absOut = await assertSafeOutputDir(options.outDir, inputDirs);

  const baseline = await loadBundle(options.baselineDir, "score");
  const candidates = [];
  for (const dir of options.candidateDirs) {
    candidates.push(await loadBundle(dir, "score"));
  }

  // Fails fast on Grader CID mismatch before creating any output directory or files.
  const manifest = computeCompareManifest(baseline, candidates);
  const viewerJs = await resolveViewerScript(options.viewerScriptOverride);
  const indexHtml = renderCompareHtml(manifest);

  const files = new Map<string, Uint8Array | string>();
  files.set(
    ".bundle.yaml",
    formatBundleManifestYaml({
      title: `Compare (${manifest.regressionGatePassed ? "PASS" : "REGRESSED"}): ${manifest.scenario.name}`,
      description: `Baseline ${baseline.cid} vs ${String(candidates.length)} candidate(s); Grader ${manifest.grader.cid}`,
      entry: BUNDLE_ENTRIES.compare,
    }),
  );
  files.set(
    ".bundle-type.yaml",
    formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.compare),
  );
  files.set(BUNDLE_ENTRIES.compare, indexHtml);
  files.set("compare.json", `${JSON.stringify(manifest, null, 2)}\n`);
  files.set("viewer.js", viewerJs);
  files.set("viewer.css", COMPARE_VIEWER_CSS);

  // Self-contained packaging of baseline and every candidate Score Bundle.
  for (const [relPath, bytes] of baseline.files.entries()) {
    files.set(`scores/baseline/${relPath}`, bytes);
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const cand = candidates[i];
    if (!cand) continue;
    for (const [relPath, bytes] of cand.files.entries()) {
      files.set(`scores/candidate-${String(i + 1)}/${relPath}`, bytes);
    }
  }

  // Verify no accidental path join issues before publishing.
  const published = await publishBundleAtomically(
    join(absOut),
    files,
    inputDirs,
  );
  return {
    dir: published.dir,
    cid: published.cid,
    manifest,
    exitCode: manifest.regressionGatePassed ? EXIT_OK : EXIT_REGRESSION,
  };
}
