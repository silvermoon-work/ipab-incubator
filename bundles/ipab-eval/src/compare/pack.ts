import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertSafeOutputDir,
  normalizeSafeRelPath,
  publishBundleAtomically,
} from "../archive.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  type LoadedBundle,
} from "../bundle.js";
import { EvalError, EXIT_OK, EXIT_REGRESSION, EXIT_USAGE } from "../errors.js";
import { redactPath, redactText } from "../redact.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  ReviewPacketSchema,
  type CompareManifest,
  type CompareViewerPayload,
  type PackagedScoreDrilldown,
  type ScoreManifest,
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

export async function resolveViewerScript(override?: string): Promise<string> {
  if (override !== undefined) return override;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "web/viewer.js"),
    resolve(here, "../web/viewer.js"),
    resolve(here, "../../dist/web/viewer.js"),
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

const ALLOWED_PACKAGED_SCORE_FILES = new Set([
  ".bundle.yaml",
  ".bundle-type.yaml",
  "score.json",
  "report.md",
  "review-packet.json",
]);

function validateAndSanitizeScoreBundle(
  label: string,
  bundle: LoadedBundle<ScoreManifest>,
): {
  files: Map<string, string>;
  drilldown: PackagedScoreDrilldown;
} {
  const sanitized = new Map<string, string>();
  for (const [relPath, bytes] of bundle.files.entries()) {
    const safeRel = normalizeSafeRelPath(relPath);
    if (!ALLOWED_PACKAGED_SCORE_FILES.has(safeRel)) {
      throw new EvalError(
        "UNEXPECTED_SCORE_FILE",
        `Score bundle "${label}" contains unexpected file "${safeRel}".`,
        EXIT_USAGE,
      );
    }
    if (redactPath(safeRel).count > 0) {
      throw new EvalError(
        "SENSITIVE_SCORE_FILENAME",
        `Score bundle "${label}" contains a sensitive filename.`,
        EXIT_USAGE,
      );
    }
    const decoded = new TextDecoder().decode(bytes);
    sanitized.set(safeRel, redactText(decoded).text);
  }

  const scoreJson = sanitized.get("score.json");
  if (!scoreJson) {
    throw new EvalError(
      "MISSING_SCORE_ARTIFACT",
      `Score bundle "${label}" is missing score.json.`,
      EXIT_USAGE,
    );
  }
  const reportMd = sanitized.get("report.md") ?? "";
  const reviewPacketRaw = sanitized.get("review-packet.json");
  if (reviewPacketRaw) {
    try {
      ReviewPacketSchema.parse(JSON.parse(reviewPacketRaw));
    } catch (error) {
      throw new EvalError(
        "INVALID_REVIEW_PACKET",
        `Score bundle "${label}" has invalid review-packet.json: ${error instanceof Error ? error.message : String(error)}`,
        EXIT_USAGE,
      );
    }
  }

  return {
    files: sanitized,
    drilldown: {
      id: label,
      scoreCid: bundle.cid,
      scoreJson,
      reportMd,
      reviewPacketJson: reviewPacketRaw ?? "{}",
    },
  };
}

export async function executeCompare(
  options: CompareCommandOptions,
): Promise<CompareCommandResult> {
  const inputDirs = [options.baselineDir, ...options.candidateDirs];
  const absOut = await assertSafeOutputDir(options.outDir, inputDirs);

  const baseline = await loadBundle(options.baselineDir, "score");
  const candidates: LoadedBundle<ScoreManifest>[] = [];
  for (const dir of options.candidateDirs) {
    candidates.push(await loadBundle(dir, "score"));
  }

  // Fails fast on Grader CID mismatch before creating any output directory or files.
  const manifest = computeCompareManifest(baseline, candidates);
  const viewerJs = await resolveViewerScript(options.viewerScriptOverride);

  const sanitizedBaseline = validateAndSanitizeScoreBundle(
    "baseline",
    baseline,
  );
  const sanitizedCandidates = candidates.map((cand, i) =>
    validateAndSanitizeScoreBundle(`candidate-${String(i + 1)}`, cand),
  );

  const drilldowns: Record<string, PackagedScoreDrilldown> = {
    baseline: sanitizedBaseline.drilldown,
  };
  for (let i = 0; i < sanitizedCandidates.length; i += 1) {
    const entry = sanitizedCandidates[i];
    if (!entry) continue;
    drilldowns[`candidate-${String(i + 1)}`] = entry.drilldown;
  }

  const viewerPayload: CompareViewerPayload = {
    manifest,
    drilldowns,
  };
  const indexHtml = renderCompareHtml(viewerPayload);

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

  // Self-contained packaging of validated & redacted baseline and candidate Score Bundles.
  for (const [relPath, text] of sanitizedBaseline.files.entries()) {
    files.set(`scores/baseline/${relPath}`, text);
  }
  for (let i = 0; i < sanitizedCandidates.length; i += 1) {
    const entry = sanitizedCandidates[i];
    if (!entry) continue;
    for (const [relPath, text] of entry.files.entries()) {
      files.set(`scores/candidate-${String(i + 1)}/${relPath}`, text);
    }
  }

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
