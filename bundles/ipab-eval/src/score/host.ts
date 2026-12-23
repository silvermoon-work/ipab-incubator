import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  assertSafeOutputDir,
  normalizeSafeRelPath,
  publishBundleAtomically,
} from "../archive.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
} from "../bundle.js";
import { EvalError, EXIT_EXECUTION } from "../errors.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  DimensionResultSchema,
  HardGateResultSchema,
  TranscriptEventSchema,
  type GraderManifest,
  type RunManifest,
  type ScoreManifest,
  type TranscriptEvent,
} from "../types.js";
import { buildReviewPacket, renderScoreReportMarkdown } from "./report.js";

const GraderOutputSchema = z.object({
  hardGates: z.array(HardGateResultSchema),
  dimensions: z.array(DimensionResultSchema),
  telemetry: z.record(z.string(), z.number()).default({}),
  notes: z.array(z.string()).default([]),
});

export interface GraderInvocationContext {
  runDir: string;
  runCid: string;
  run: RunManifest;
  transcript: TranscriptEvent[];
  snapshotDir: string;
  graderDir: string;
  graderCid: string;
  grader: GraderManifest;
}

export type GraderModule = {
  grade: (context: GraderInvocationContext) => unknown;
};

export interface ScoreCommandOptions {
  runDir: string;
  graderDir: string;
  outDir: string;
}

export interface ScoreCommandResult {
  dir: string;
  cid: string;
  manifest: ScoreManifest;
}

async function readTranscript(runDir: string): Promise<TranscriptEvent[]> {
  let raw: string;
  try {
    raw = await readFile(join(runDir, "transcript.jsonl"), "utf8");
  } catch {
    return [];
  }
  const events: TranscriptEvent[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    events.push(TranscriptEventSchema.parse(JSON.parse(trimmed)));
  }
  return events;
}

export async function executeScore(
  options: ScoreCommandOptions,
): Promise<ScoreCommandResult> {
  const inputDirs = [options.runDir, options.graderDir];
  const absOut = await assertSafeOutputDir(options.outDir, inputDirs);

  const runBundle = await loadBundle(options.runDir, "run");
  const graderBundle = await loadBundle(options.graderDir, "grader");

  const entryRel = normalizeSafeRelPath(graderBundle.data.entrypoint);
  const entryFull = join(graderBundle.dir, ...entryRel.split("/"));
  const entryUrl = pathToFileURL(entryFull).href;

  let graderMod: Partial<GraderModule>;
  try {
    graderMod = (await import(entryUrl)) as Partial<GraderModule>;
  } catch (error) {
    throw new EvalError(
      "GRADER_LOAD_FAILED",
      `Failed to import grader entrypoint ${entryRel}: ${error instanceof Error ? error.message : String(error)}`,
      EXIT_EXECUTION,
    );
  }

  if (typeof graderMod.grade !== "function") {
    throw new EvalError(
      "GRADER_INVALID_EXPORT",
      `Grader entrypoint ${entryRel} must export an async/sync function named "grade".`,
      EXIT_EXECUTION,
    );
  }

  const transcript = await readTranscript(runBundle.dir);
  const snapshotDir = join(runBundle.dir, "snapshot");

  let rawResult: unknown;
  try {
    rawResult = await graderMod.grade({
      runDir: runBundle.dir,
      runCid: runBundle.cid,
      run: runBundle.data,
      transcript,
      snapshotDir,
      graderDir: graderBundle.dir,
      graderCid: graderBundle.cid,
      grader: graderBundle.data,
    });
  } catch (error) {
    throw new EvalError(
      "GRADER_EXECUTION_FAILED",
      `Grader execution failed: ${error instanceof Error ? error.message : String(error)}`,
      EXIT_EXECUTION,
    );
  }

  const parsed = GraderOutputSchema.safeParse(rawResult);
  if (!parsed.success) {
    throw new EvalError(
      "GRADER_INVALID_OUTPUT",
      `Grader returned invalid output: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      EXIT_EXECUTION,
    );
  }

  const hardGatesOk = parsed.data.hardGates.every((g) => g.passed);
  const dimensionsOk = parsed.data.dimensions.every((d) => d.passed);
  const verdict = hardGatesOk && dimensionsOk ? "PASS" : "FAIL";
  const dimensionPassCount = parsed.data.dimensions.filter(
    (d) => d.passed,
  ).length;

  const telemetry: Record<string, number> = {
    turns_total: runBundle.data.telemetry.turns_total,
    tool_calls_total: runBundle.data.telemetry.tool_calls_total,
    tool_calls_failed: runBundle.data.telemetry.tool_calls_failed,
    input_tokens: runBundle.data.telemetry.input_tokens,
    output_tokens: runBundle.data.telemetry.output_tokens,
    cache_read_tokens: runBundle.data.telemetry.cache_read_tokens,
    billing_units: runBundle.data.telemetry.billing_units,
    wall_clock_minutes: runBundle.data.telemetry.wall_clock_minutes,
    ...parsed.data.telemetry,
  };

  const manifest: ScoreManifest = {
    schema: "ipab-eval/score@1",
    scoredAt: new Date().toISOString(),
    verdict,
    hardGatesPassed: parsed.data.hardGates.every((gate) => gate.passed),
    hardGates: parsed.data.hardGates,
    dimensions: parsed.data.dimensions,
    dimensionPassCount,
    dimensionTotalCount: parsed.data.dimensions.length,
    telemetry,
    run: {
      runId: runBundle.data.runId,
      cid: runBundle.cid,
      adapter: runBundle.data.adapter,
    },
    grader: { name: graderBundle.data.name, cid: graderBundle.cid },
    image: runBundle.data.image,
    overlays: runBundle.data.overlays,
    scenario: runBundle.data.scenario,
    notes: parsed.data.notes,
  };

  const reviewPacket = buildReviewPacket(manifest);
  const reportMd = renderScoreReportMarkdown(manifest);

  const files = new Map<string, Uint8Array | string>();
  files.set(
    ".bundle.yaml",
    formatBundleManifestYaml({
      title: `Score (${verdict}): ${manifest.scenario.name} / ${manifest.run.runId}`,
      description: `Grader ${manifest.grader.name} (${manifest.grader.cid})`,
      entry: BUNDLE_ENTRIES.score,
    }),
  );
  files.set(
    ".bundle-type.yaml",
    formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score),
  );
  files.set(BUNDLE_ENTRIES.score, `${JSON.stringify(manifest, null, 2)}\n`);
  files.set("report.md", reportMd);
  files.set("review-packet.json", `${JSON.stringify(reviewPacket, null, 2)}\n`);

  const published = await publishBundleAtomically(absOut, files, inputDirs);
  return { dir: published.dir, cid: published.cid, manifest };
}
