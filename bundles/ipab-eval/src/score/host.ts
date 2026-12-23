import { spawn } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
  DimensionValueSchema,
  HardGateResultSchema,
  TranscriptEventSchema,
  type DimensionDeclaration,
  type DimensionResult,
  type DimensionValue,
  type GraderManifest,
  type RunManifest,
  type ScoreManifest,
  type TranscriptEvent,
} from "../types.js";
import { buildReviewPacket, renderScoreReportMarkdown } from "./report.js";

const GraderOutputSchema = z.object({
  vector: z.record(z.string(), DimensionValueSchema).optional(),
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
  computeDirCid: (dirPath: string) => Promise<string>;
}

export interface ScoreCommandOptions {
  runDir: string;
  graderDir: string;
  outDir: string;
  timeoutMs?: number;
}

export interface ScoreCommandResult {
  dir: string;
  cid: string;
  manifest: ScoreManifest;
}

const DEFAULT_GRADER_TIMEOUT_MS = 30_000;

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

async function resolveWorkerPath(): Promise<{
  workerPath: string;
  packageRoot: string;
}> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    {
      workerPath: resolve(here, "worker.mjs"),
      packageRoot: resolve(here, "../.."),
    },
    {
      workerPath: resolve(here, "score-worker.mjs"),
      packageRoot: resolve(here, ".."),
    },
    {
      workerPath: resolve(here, "../dist/score-worker.mjs"),
      packageRoot: resolve(here, ".."),
    },
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate.workerPath);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new EvalError(
    "GRADER_WORKER_MISSING",
    "Unable to locate isolated score worker script.",
    EXIT_EXECUTION,
  );
}

async function runIsolatedGrader(
  payload: {
    runDir: string;
    runCid: string;
    run: RunManifest;
    transcript: TranscriptEvent[];
    snapshotDir: string;
    graderDir: string;
    graderCid: string;
    grader: GraderManifest;
    entryFull: string;
  },
  timeoutMs: number,
): Promise<unknown> {
  const { workerPath, packageRoot } = await resolveWorkerPath();
  // Allow read-only access only to the run snapshot, grader bundle, and package/workspace node_modules.
  const workspaceRoot = resolve(packageRoot, "../..");
  const allowRead = [
    payload.runDir,
    payload.graderDir,
    packageRoot,
    join(workspaceRoot, "node_modules"),
  ];

  const args = [
    "--permission",
    ...allowRead.map((dir) => `--allow-fs-read=${dir}`),
    workerPath,
  ];

  return new Promise<unknown>((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, args, {
      cwd: payload.graderDir,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      // Strip host environment secrets and proxy/network vars from offline grader process.
      env: {
        NODE_ENV: "production",
      },
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      rejectPromise(
        new EvalError(
          "GRADER_EXECUTION_FAILED",
          `Isolated grader worker failed to start: ${error.message}`,
          EXIT_EXECUTION,
        ),
      );
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        rejectPromise(
          new EvalError(
            "GRADER_TIMEOUT",
            `Isolated grader worker exceeded timeout (${String(timeoutMs)}ms).`,
            EXIT_EXECUTION,
          ),
        );
        return;
      }
      const stdout = Buffer.concat(stdoutChunks).toString("utf8").trim();
      const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
      const lastLine = stdout.split(/\r?\n/).filter(Boolean).at(-1) ?? "";
      if (lastLine) {
        try {
          const parsed = JSON.parse(lastLine) as {
            ok?: boolean;
            result?: unknown;
            error?: string;
          };
          if (parsed.ok === true) {
            resolvePromise(parsed.result);
            return;
          }
          if (parsed.ok === false) {
            rejectPromise(
              new EvalError(
                "GRADER_EXECUTION_FAILED",
                `Grader execution failed: ${parsed.error ?? "unknown error"}`,
                EXIT_EXECUTION,
              ),
            );
            return;
          }
        } catch {
          // fall through to generic error
        }
      }
      rejectPromise(
        new EvalError(
          "GRADER_EXECUTION_FAILED",
          `Isolated grader exited (${String(signal ?? code)}): ${stderr || stdout || "no output"}`,
          EXIT_EXECUTION,
        ),
      );
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function matchesDeclaredType(
  decl: DimensionDeclaration,
  value: DimensionValue,
): boolean {
  if (decl.type === "boolean") return typeof value === "boolean";
  if (decl.type === "number") return typeof value === "number";
  return value === "pass" || value === "partial" || value === "fail";
}

export function validateAndNormalizeDimensions(
  declared: readonly DimensionDeclaration[],
  returned: readonly DimensionResult[],
  returnedVector: Readonly<Record<string, DimensionValue>> | undefined,
): {
  dimensions: DimensionResult[];
  vector: Record<string, DimensionValue>;
} {
  const byId = new Map<string, DimensionResult>();
  for (const dim of returned) {
    if (byId.has(dim.id)) {
      throw new EvalError(
        "GRADER_INVALID_OUTPUT",
        `Grader returned duplicate dimension id: ${dim.id}`,
        EXIT_EXECUTION,
      );
    }
    byId.set(dim.id, dim);
  }

  if (declared.length > 0) {
    const declaredIds = new Set(declared.map((d) => d.id));
    for (const id of byId.keys()) {
      if (!declaredIds.has(id)) {
        throw new EvalError(
          "GRADER_INVALID_OUTPUT",
          `Grader returned undeclared dimension "${id}" not listed in grader.json.`,
          EXIT_EXECUTION,
        );
      }
    }
    const normalized: DimensionResult[] = [];
    const vector: Record<string, DimensionValue> = {};
    for (const decl of declared) {
      const actual = byId.get(decl.id);
      if (!actual) {
        throw new EvalError(
          "GRADER_INVALID_OUTPUT",
          `Grader output missing declared dimension "${decl.id}".`,
          EXIT_EXECUTION,
        );
      }
      if (actual.type !== decl.type) {
        throw new EvalError(
          "GRADER_INVALID_OUTPUT",
          `Dimension "${decl.id}" type mismatch: expected "${decl.type}", got "${actual.type}".`,
          EXIT_EXECUTION,
        );
      }
      if (actual.gate !== decl.gate) {
        throw new EvalError(
          "GRADER_INVALID_OUTPUT",
          `Dimension "${decl.id}" gate mismatch: expected ${String(decl.gate)}, got ${String(actual.gate)}.`,
          EXIT_EXECUTION,
        );
      }
      if (!matchesDeclaredType(decl, actual.value)) {
        throw new EvalError(
          "GRADER_INVALID_OUTPUT",
          `Dimension "${decl.id}" value does not match declared type "${decl.type}".`,
          EXIT_EXECUTION,
        );
      }
      if (
        returnedVector &&
        Object.prototype.hasOwnProperty.call(returnedVector, decl.id) &&
        returnedVector[decl.id] !== actual.value
      ) {
        throw new EvalError(
          "GRADER_INVALID_OUTPUT",
          `Dimension "${decl.id}" vector value disagrees with dimension entry.`,
          EXIT_EXECUTION,
        );
      }
      normalized.push({
        ...actual,
        direction: actual.direction ?? decl.direction,
        unit: actual.unit ?? decl.unit,
      });
      vector[decl.id] = actual.value;
    }
    return { dimensions: normalized, vector };
  }

  const vector: Record<string, DimensionValue> = {};
  for (const dim of returned) {
    vector[dim.id] = dim.value;
  }
  return { dimensions: [...returned], vector };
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

  const transcript = await readTranscript(runBundle.dir);
  const snapshotDir = join(runBundle.dir, "snapshot");

  const rawResult = await runIsolatedGrader(
    {
      runDir: runBundle.dir,
      runCid: runBundle.cid,
      run: runBundle.data,
      transcript,
      snapshotDir,
      graderDir: graderBundle.dir,
      graderCid: graderBundle.cid,
      grader: graderBundle.data,
      entryFull,
    },
    options.timeoutMs ?? DEFAULT_GRADER_TIMEOUT_MS,
  );

  const parsed = GraderOutputSchema.safeParse(rawResult);
  if (!parsed.success) {
    throw new EvalError(
      "GRADER_INVALID_OUTPUT",
      `Grader returned invalid output: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      EXIT_EXECUTION,
    );
  }

  const { dimensions, vector } = validateAndNormalizeDimensions(
    graderBundle.data.dimensions,
    parsed.data.dimensions,
    parsed.data.vector,
  );

  const hardGatesOk = parsed.data.hardGates.every((g) => g.passed);
  const gatedDimensions = dimensions.filter((d) => d.gate);
  const gatedDimensionsOk = gatedDimensions.every((d) =>
    d.type === "boolean"
      ? d.value === true
      : d.type === "rating"
        ? d.value === "pass"
        : d.passed !== false,
  );
  const verdict = hardGatesOk && gatedDimensionsOk ? "PASS" : "FAIL";
  const dimensionPassCount = gatedDimensions.filter((d) =>
    d.type === "boolean"
      ? d.value === true
      : d.type === "rating"
        ? d.value === "pass"
        : d.passed === true,
  ).length;

  const mergedTelemetry: Record<string, number | null> = {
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
  const telemetry: Record<string, number | null> = {};
  for (const key of Object.keys(mergedTelemetry).sort()) {
    const value = mergedTelemetry[key];
    if (value !== undefined) telemetry[key] = value;
  }

  const gatePassCount = parsed.data.hardGates.filter((g) => g.passed).length;
  const manifest: ScoreManifest = {
    schema: "ipab-eval/score@1",
    verdict,
    hardGatesPassed: hardGatesOk,
    gatePassCount,
    gateTotalCount: Math.max(1, parsed.data.hardGates.length),
    hardGates: parsed.data.hardGates,
    dimensions,
    vector,
    dimensionPassCount,
    dimensionTotalCount: Math.max(1, gatedDimensions.length),
    telemetry,
    run: {
      runId: runBundle.data.runId,
      cid: runBundle.cid,
      adapter: runBundle.data.adapter,
      imageDigest: runBundle.data.imageDigest,
      digestKind: runBundle.data.digestKind,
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
