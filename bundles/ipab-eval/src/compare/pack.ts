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
import { computeBundleCidFromFiles } from "../cid.js";
import {
  EvalError,
  EXIT_EXECUTION,
  EXIT_OK,
  EXIT_REGRESSION,
  EXIT_USAGE,
} from "../errors.js";
import { collectEnvSecrets, redactPath, redactText } from "../redact.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  ReviewPacketSchema,
  ScoreManifestSchema,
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
  env?: Readonly<Record<string, string | undefined>>;
}

export interface CompareCommandResult {
  dir: string;
  cid: string;
  manifest: CompareManifest;
  exitCode: number;
}

declare const __IPAB_EVAL_EMBEDDED_VIEWER_JS__: string | undefined;

export async function resolveViewerScript(
  override?: string,
  extraCandidates?: readonly string[],
): Promise<string> {
  if (override !== undefined) return override;
  if (
    typeof __IPAB_EVAL_EMBEDDED_VIEWER_JS__ === "string" &&
    __IPAB_EVAL_EMBEDDED_VIEWER_JS__.length > 0
  ) {
    return __IPAB_EVAL_EMBEDDED_VIEWER_JS__;
  }
  const candidates: string[] = [];
  if (extraCandidates) {
    candidates.push(...extraCandidates);
  } else {
    const here =
      typeof __dirname === "string"
        ? __dirname
        : dirname(fileURLToPath(import.meta.url));
    candidates.push(
      resolve(here, "web/viewer.js"),
      resolve(here, "../web/viewer.js"),
      resolve(here, "../../dist/web/viewer.js"),
    );
  }
  for (const candidate of candidates) {
    try {
      return await readFile(candidate, "utf8");
    } catch {
      continue;
    }
  }
  throw new EvalError(
    "MISSING_VIEWER_ASSET",
    "Interactive Compare viewer asset (viewer.js) could not be resolved. Run build before packing or opening Compare bundles.",
    EXIT_EXECUTION,
  );
}

const ALLOWED_PACKAGED_SCORE_FILES = new Set([
  ".bundle.yaml",
  ".bundle-type.yaml",
  "score.json",
  "report.md",
  "review-packet.json",
]);

async function validateAndSanitizeScoreBundle(
  label: string,
  bundle: LoadedBundle<ScoreManifest>,
  secrets: readonly string[],
): Promise<{
  bundle: LoadedBundle<ScoreManifest>;
  files: Map<string, string>;
  drilldown: PackagedScoreDrilldown;
}> {
  const sanitized = new Map<string, string>();
  const sanitizedBytes = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  let modified = false;
  for (const [relPath, bytes] of bundle.files.entries()) {
    const safeRel = normalizeSafeRelPath(relPath);
    if (!ALLOWED_PACKAGED_SCORE_FILES.has(safeRel)) {
      throw new EvalError(
        "UNEXPECTED_SCORE_FILE",
        `Score bundle "${label}" contains unexpected file "${safeRel}".`,
        EXIT_USAGE,
      );
    }
    if (redactPath(safeRel, secrets).count > 0) {
      throw new EvalError(
        "SENSITIVE_SCORE_FILENAME",
        `Score bundle "${label}" contains a sensitive filename.`,
        EXIT_USAGE,
      );
    }
    const decoded = new TextDecoder().decode(bytes);
    const red = redactText(decoded, secrets);
    if (red.count > 0) modified = true;
    sanitized.set(safeRel, red.text);
    sanitizedBytes.set(safeRel, encoder.encode(red.text));
  }

  const scoreJson = sanitized.get("score.json");
  if (!scoreJson) {
    throw new EvalError(
      "MISSING_SCORE_ARTIFACT",
      `Score bundle "${label}" is missing score.json.`,
      EXIT_USAGE,
    );
  }
  let sanitizedData: ScoreManifest;
  try {
    sanitizedData = ScoreManifestSchema.parse(JSON.parse(scoreJson));
  } catch (error) {
    throw new EvalError(
      "INVALID_SCORE_MANIFEST",
      `Score bundle "${label}" score.json invalid after sanitization: ${error instanceof Error ? error.message : String(error)}`,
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

  const sanitizedCid = modified
    ? await computeBundleCidFromFiles(sanitizedBytes)
    : bundle.cid;

  return {
    bundle: {
      ...bundle,
      cid: sanitizedCid,
      data: sanitizedData,
      files: sanitizedBytes,
    },
    files: sanitized,
    drilldown: {
      id: label,
      scoreCid: sanitizedCid,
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

  const rawBaseline = await loadBundle(options.baselineDir, "score");
  const rawCandidates: LoadedBundle<ScoreManifest>[] = [];
  for (const dir of options.candidateDirs) {
    rawCandidates.push(await loadBundle(dir, "score"));
  }

  // Validate and redact every Score Bundle BEFORE computing compare.json or index.html
  // so no secret in any Score reason/report/packet can leak into compare outputs.
  const secrets = collectEnvSecrets(options.env ?? process.env);
  const sanitizedBaseline = await validateAndSanitizeScoreBundle(
    "baseline",
    rawBaseline,
    secrets,
  );
  const sanitizedCandidates = await Promise.all(
    rawCandidates.map((cand, i) =>
      validateAndSanitizeScoreBundle(
        `candidate-${String(i + 1)}`,
        cand,
        secrets,
      ),
    ),
  );

  // Fails fast on Grader CID or dimension-declaration mismatch before creating any output directory or files.
  const manifest = computeCompareManifest(
    sanitizedBaseline.bundle,
    sanitizedCandidates.map((c) => c.bundle),
  );
  const viewerJs = await resolveViewerScript(options.viewerScriptOverride);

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
      description: `Baseline ${sanitizedBaseline.bundle.cid} vs ${String(sanitizedCandidates.length)} candidate(s); Grader ${manifest.grader.cid}`,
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
