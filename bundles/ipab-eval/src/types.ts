import { z } from "zod";

export const BUNDLE_KINDS = [
  "image",
  "overlay",
  "scenario",
  "grader",
  "run",
  "score",
  "compare",
] as const;

export type BundleKind = (typeof BUNDLE_KINDS)[number];

export const BUNDLE_ENTRIES: Record<BundleKind, string> = {
  image: "image.json",
  overlay: "overlay.json",
  scenario: "scenario.json",
  grader: "grader.json",
  run: "run.json",
  score: "score.json",
  compare: "index.html",
};

export const BUNDLE_CONTENT_TYPES: Record<BundleKind, string> = {
  image: "application/json",
  overlay: "application/json",
  scenario: "application/json",
  grader: "application/json",
  run: "application/json",
  score: "application/json",
  compare: "text/html",
};

export const NonEmptyString = z.string().min(1);

export const ImageManifestSchema = z.object({
  schema: z.literal("ipab-eval/image@1"),
  name: NonEmptyString,
  dockerfile: NonEmptyString.default("Dockerfile"),
  context: NonEmptyString.default("."),
  buildArgs: z.record(z.string(), z.string()).optional(),
  baseTag: NonEmptyString.optional(),
});
export type ImageManifest = z.infer<typeof ImageManifestSchema>;

export const OverlayManifestSchema = z.object({
  schema: z.literal("ipab-eval/overlay@1"),
  name: NonEmptyString,
  description: z.string().optional(),
  mounts: z
    .array(
      z.object({
        source: NonEmptyString,
        target: NonEmptyString,
      }),
    )
    .optional(),
});
export type OverlayManifest = z.infer<typeof OverlayManifestSchema>;

export const ScenarioTurnSchema = z.object({
  id: NonEmptyString,
  prompt: NonEmptyString,
  timeoutSec: z.number().int().positive().optional(),
});
export type ScenarioTurn = z.infer<typeof ScenarioTurnSchema>;

export const ScenarioManifestSchema = z.object({
  schema: z.literal("ipab-eval/scenario@1"),
  name: NonEmptyString,
  description: z.string().optional(),
  workspaceDir: NonEmptyString.default("/workspace"),
  setupScript: NonEmptyString.optional(),
  mockScript: NonEmptyString.optional(),
  snapshotPaths: z.array(NonEmptyString).min(1),
  turns: z.array(ScenarioTurnSchema).min(1),
  timeoutSec: z.number().int().positive().default(600),
  network: z.enum(["default", "none"]).default("default"),
});
export type ScenarioManifest = z.infer<typeof ScenarioManifestSchema>;

export const GraderManifestSchema = z.object({
  schema: z.literal("ipab-eval/grader@1"),
  name: NonEmptyString,
  version: NonEmptyString.optional(),
  description: z.string().optional(),
  entrypoint: NonEmptyString.default("grade.mjs"),
  scenarioNames: z.array(NonEmptyString).optional(),
  timeoutSec: z.number().int().positive().default(60),
});
export type GraderManifest = z.infer<typeof GraderManifestSchema>;

export const ProvenanceRefSchema = z.object({
  name: NonEmptyString,
  cid: NonEmptyString,
});
export type ProvenanceRef = z.infer<typeof ProvenanceRefSchema>;

export const RunTelemetrySchema = z.object({
  turns_total: z.number().int().nonnegative(),
  tool_calls_total: z.number().int().nonnegative(),
  tool_calls_failed: z.number().int().nonnegative(),
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  cache_read_tokens: z.number().int().nonnegative(),
  billing_units: z.number().nonnegative(),
  wall_clock_minutes: z.number().nonnegative(),
});
export type RunTelemetry = z.infer<typeof RunTelemetrySchema>;

export const RunManifestSchema = z.object({
  schema: z.literal("ipab-eval/run@1"),
  runId: NonEmptyString,
  adapter: z.enum(["copilot", "mock"]),
  startedAt: NonEmptyString,
  finishedAt: NonEmptyString,
  durationMs: z.number().int().nonnegative(),
  status: z.enum(["completed", "failed", "timeout"]),
  image: ProvenanceRefSchema,
  overlays: z.array(ProvenanceRefSchema),
  scenario: ProvenanceRefSchema,
  snapshotPaths: z.array(NonEmptyString),
  redactionCount: z.number().int().nonnegative(),
  telemetry: RunTelemetrySchema,
});
export type RunManifest = z.infer<typeof RunManifestSchema>;

export const TranscriptEventSchema = z.object({
  seq: z.number().int().positive(),
  ts: NonEmptyString,
  turnId: NonEmptyString,
  kind: z.enum([
    "user_prompt",
    "assistant_message",
    "tool_call",
    "tool_result",
    "system",
  ]),
  text: z.string(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type TranscriptEvent = z.infer<typeof TranscriptEventSchema>;

export const HardGateResultSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  passed: z.boolean(),
  reason: z.string(),
});
export type HardGateResult = z.infer<typeof HardGateResultSchema>;

export const DimensionResultSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  passed: z.boolean(),
  score: z.number().nonnegative(),
  maxScore: z.number().positive(),
  reason: z.string(),
});
export type DimensionResult = z.infer<typeof DimensionResultSchema>;

export const ScoreManifestSchema = z.object({
  schema: z.literal("ipab-eval/score@1"),
  scoredAt: NonEmptyString,
  verdict: z.enum(["PASS", "FAIL"]),
  hardGatesPassed: z.boolean(),
  dimensionPassCount: z.number().int().nonnegative(),
  dimensionTotalCount: z.number().int().nonnegative(),
  run: z.object({
    runId: NonEmptyString,
    cid: NonEmptyString,
    adapter: z.enum(["copilot", "mock"]),
  }),
  grader: ProvenanceRefSchema,
  image: ProvenanceRefSchema,
  scenario: ProvenanceRefSchema,
  overlays: z.array(ProvenanceRefSchema),
  hardGates: z.array(HardGateResultSchema),
  dimensions: z.array(DimensionResultSchema),
  telemetry: z.record(z.string(), z.number()),
  notes: z.array(z.string()).default([]),
});
export type ScoreManifest = z.infer<typeof ScoreManifestSchema>;

export const ReviewPacketSchema = z.object({
  schema: z.literal("ipab-eval/review-packet@1"),
  generatedAt: NonEmptyString,
  verdict: z.enum(["PASS", "FAIL"]),
  summary: z.object({
    hardGatesPassed: z.number().int().nonnegative(),
    hardGatesTotal: z.number().int().nonnegative(),
    dimensionsPassed: z.number().int().nonnegative(),
    dimensionsTotal: z.number().int().nonnegative(),
  }),
  provenance: z.object({
    runCid: NonEmptyString,
    graderCid: NonEmptyString,
    imageCid: NonEmptyString,
    scenarioCid: NonEmptyString,
    overlayCids: z.array(NonEmptyString),
  }),
  hardGates: z.array(HardGateResultSchema),
  dimensions: z.array(DimensionResultSchema),
  telemetry: z.record(z.string(), z.number()),
  notes: z.array(z.string()),
});
export type ReviewPacket = z.infer<typeof ReviewPacketSchema>;

export const StatusTransitionSchema = z.enum([
  "PASS->PASS",
  "PASS->FAIL",
  "FAIL->PASS",
  "FAIL->FAIL",
]);
export type StatusTransition = z.infer<typeof StatusTransitionSchema>;

export const MetricDeltaSchema = z.object({
  key: NonEmptyString,
  baseline: z.number(),
  candidate: z.number(),
  delta: z.number(),
});
export type MetricDelta = z.infer<typeof MetricDeltaSchema>;

export const HardGateDiffSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  baseline: z.boolean(),
  candidate: z.boolean(),
  transition: StatusTransitionSchema,
  candidateReason: z.string(),
});
export type HardGateDiff = z.infer<typeof HardGateDiffSchema>;

export const DimensionDiffSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  baseline: z.boolean(),
  candidate: z.boolean(),
  transition: StatusTransitionSchema,
  baselineReason: z.string(),
  candidateReason: z.string(),
});
export type DimensionDiff = z.infer<typeof DimensionDiffSchema>;

export const CandidateComparisonSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  scoreCid: NonEmptyString,
  runCid: NonEmptyString,
  verdict: z.enum(["PASS", "FAIL"]),
  verdictTransition: StatusTransitionSchema,
  regressed: z.boolean(),
  improved: z.boolean(),
  status: z.enum(["regressed", "improved", "unchanged"]),
  dimensionPassCount: z.number().int().nonnegative(),
  dimensionTotalCount: z.number().int().nonnegative(),
  overlays: z.array(ProvenanceRefSchema),
  hardGateDiffs: z.array(HardGateDiffSchema),
  dimensionDiffs: z.array(DimensionDiffSchema),
  telemetryDeltas: z.array(MetricDeltaSchema),
  packagedPath: NonEmptyString,
});
export type CandidateComparison = z.infer<typeof CandidateComparisonSchema>;

export const CompareManifestSchema = z.object({
  schema: z.literal("ipab-eval/compare@1"),
  comparedAt: NonEmptyString,
  grader: ProvenanceRefSchema,
  scenario: ProvenanceRefSchema,
  regressionGatePassed: z.boolean(),
  baseline: z.object({
    id: NonEmptyString,
    label: NonEmptyString,
    scoreCid: NonEmptyString,
    runCid: NonEmptyString,
    verdict: z.enum(["PASS", "FAIL"]),
    dimensionPassCount: z.number().int().nonnegative(),
    dimensionTotalCount: z.number().int().nonnegative(),
    overlays: z.array(ProvenanceRefSchema),
    packagedPath: NonEmptyString,
  }),
  candidates: z.array(CandidateComparisonSchema).min(1),
});
export type CompareManifest = z.infer<typeof CompareManifestSchema>;

export interface DoctorCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  blocking: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  adapter: "copilot" | "mock";
  checkedAt: string;
  checks: DoctorCheck[];
}
