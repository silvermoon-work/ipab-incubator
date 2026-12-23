import { CID } from "multiformats/cid";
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

export const CidString = z.string().refine((value) => {
  try {
    CID.parse(value);
    return true;
  } catch {
    return false;
  }
}, "Invalid CID");

export const ImageManifestSchema = z.object({
  schema: z.literal("ipab-eval/image@1"),
  name: NonEmptyString,
  dockerfile: NonEmptyString.default("Dockerfile"),
  context: NonEmptyString.default("."),
  platform: NonEmptyString.default("linux/amd64"),
  buildArgs: z.record(z.string(), z.string()).optional(),
  baseTag: NonEmptyString.optional(),
});
export type ImageManifest = z.infer<typeof ImageManifestSchema>;

export const OverlayCopySchema = z.object({
  from: NonEmptyString,
  to: NonEmptyString,
  executable: z.boolean().default(false),
});
export type OverlayCopy = z.infer<typeof OverlayCopySchema>;

export const OverlayManifestSchema = z.object({
  schema: z.literal("ipab-eval/overlay@1"),
  name: NonEmptyString,
  description: z.string().optional(),
  copies: z.array(OverlayCopySchema).optional(),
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
  workspaceDir: NonEmptyString.default("/work/repo"),
  trialDir: NonEmptyString.default("/work/trial"),
  setupScript: NonEmptyString.optional(),
  mockScript: NonEmptyString.optional(),
  snapshotPaths: z.array(NonEmptyString).min(1),
  turns: z.array(ScenarioTurnSchema).min(1),
  freezeAfterTurn: z.number().int().positive().optional(),
  timeoutSec: z.number().int().positive().default(900),
  turnTimeoutSec: z.number().int().positive().default(300),
  network: z.enum(["bridge", "default", "none"]).default("bridge"),
});
export type ScenarioManifest = z.infer<typeof ScenarioManifestSchema>;

export const RatingValueSchema = z.number().int().min(1).max(5);
export type RatingValue = z.infer<typeof RatingValueSchema>;

export const DimensionDirectionSchema = z.enum([
  "higher_is_better",
  "lower_is_better",
  "info",
]);
export type DimensionDirection = z.infer<typeof DimensionDirectionSchema>;

export const GraderDimensionSpecSchema = z
  .object({
    id: NonEmptyString,
    label: NonEmptyString,
    type: z.enum(["boolean", "number", "rating"]),
    gate: z.boolean().default(false),
    direction: DimensionDirectionSchema.optional(),
    unit: z.string().optional(),
    nullable: z.boolean().default(false),
  })
  .refine((dim) => !dim.gate || (dim.type === "boolean" && !dim.nullable), {
    message: "Regression gates must be non-nullable boolean dimensions.",
  });
export type GraderDimensionSpec = z.infer<typeof GraderDimensionSpecSchema>;
export type DimensionDeclaration = GraderDimensionSpec;

export const GraderManifestSchema = z
  .object({
    schema: z.literal("ipab-eval/grader@1"),
    name: NonEmptyString,
    version: NonEmptyString.optional(),
    description: z.string().optional(),
    entrypoint: NonEmptyString.default("grade.mjs"),
    scenarioNames: z.array(NonEmptyString).optional(),
    timeoutSec: z.number().int().positive().default(60),
    dimensions: z.array(GraderDimensionSpecSchema).min(1),
  })
  .refine(
    (g) => {
      const ids = new Set(g.dimensions.map((d) => d.id));
      return ids.size === g.dimensions.length;
    },
    { message: "Grader dimension IDs must be unique." },
  );
export type GraderManifest = z.infer<typeof GraderManifestSchema>;

export const ProvenanceRefSchema = z.object({
  name: NonEmptyString,
  cid: CidString,
});
export type ProvenanceRef = z.infer<typeof ProvenanceRefSchema>;

export const AppliedOverlayRecordSchema = z.object({
  name: NonEmptyString,
  cid: CidString,
  appliedPaths: z.array(NonEmptyString),
});
export type AppliedOverlayRecord = z.infer<typeof AppliedOverlayRecordSchema>;

export const RunTelemetrySchema = z.object({
  turns_total: z.number().int().nonnegative(),
  tool_calls_total: z.number().int().nonnegative(),
  tool_calls_failed: z.number().int().nonnegative(),
  input_tokens: z.number().int().nonnegative().nullable(),
  output_tokens: z.number().int().nonnegative().nullable(),
  cache_read_tokens: z.number().int().nonnegative().nullable(),
  billing_units: z.number().nonnegative().nullable(),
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
  exitCode: z.number().int(),
  completedTurns: z.number().int().nonnegative(),
  imageDigest: NonEmptyString,
  digestKind: z.enum(["local-image-id", "repo-digest"]),
  captureComplete: z.boolean(),
  cleanupVerified: z.boolean(),
  failureReason: z.string().optional(),
  image: ProvenanceRefSchema,
  overlays: z.array(ProvenanceRefSchema),
  appliedOverlays: z.array(AppliedOverlayRecordSchema).default([]),
  scenario: ProvenanceRefSchema,
  snapshotPaths: z.array(NonEmptyString),
  redactionCount: z.number().int().nonnegative(),
  telemetry: RunTelemetrySchema,
});
export type RunManifest = z.infer<typeof RunManifestSchema>;

export const TranscriptRoleSchema = z.enum([
  "pmo",
  "qa",
  "dev",
  "arch",
  "pm",
  "user",
  "system",
  "unknown",
]);
export type TranscriptRole = z.infer<typeof TranscriptRoleSchema>;

export const TranscriptEventSchema = z.object({
  seq: z.number().int().positive(),
  ts: NonEmptyString,
  turnId: NonEmptyString,
  role: TranscriptRoleSchema.default("unknown"),
  agentId: z.string().optional(),
  parentId: z.string().optional(),
  callId: z.string().optional(),
  kind: z.enum([
    "user_prompt",
    "assistant_message",
    "tool_call",
    "tool_result",
    "subagent_dispatch",
    "subagent_return",
    "usage",
    "final",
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
  evidence: z.array(z.string()).optional(),
});
export type HardGateResult = z.infer<typeof HardGateResultSchema>;

export const DimensionValueSchema = z.union([
  z.boolean(),
  z.number().finite(),
  RatingValueSchema,
  z.null(),
]);
export type DimensionValue = z.infer<typeof DimensionValueSchema>;

export const DimensionResultSchema = z
  .object({
    id: NonEmptyString,
    label: NonEmptyString,
    type: z.enum(["boolean", "number", "rating"]),
    gate: z.boolean(),
    direction: DimensionDirectionSchema.optional(),
    value: DimensionValueSchema,
    passed: z.boolean().optional(),
    unit: z.string().optional(),
    reason: z.string(),
    evidence: z.array(z.string()).optional(),
  })
  .superRefine((dim, ctx) => {
    if (dim.gate && dim.type !== "boolean") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["gate"],
        message: `Dimension "${dim.id}" of type "${dim.type}" cannot have gate: true; only boolean dimensions may be regression gates.`,
      });
    }
    if (dim.value === null) return;
    if (dim.type === "boolean" && typeof dim.value !== "boolean") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["value"],
        message: `Boolean dimension "${dim.id}" must have a boolean or null value.`,
      });
    } else if (
      dim.type === "rating" &&
      (typeof dim.value !== "number" ||
        !Number.isInteger(dim.value) ||
        dim.value < 1 ||
        dim.value > 5)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["value"],
        message: `Rating dimension "${dim.id}" must have an integer 1..5 or null value.`,
      });
    } else if (dim.type === "number" && typeof dim.value !== "number") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["value"],
        message: `Numeric dimension "${dim.id}" must have a finite number or null value.`,
      });
    }
  });
export type DimensionResult = z.infer<typeof DimensionResultSchema>;

export const ScoreManifestSchema = z.object({
  schema: z.literal("ipab-eval/score@1"),
  verdict: z.enum(["PASS", "FAIL"]),
  hardGatesPassed: z.boolean(),
  gatePassCount: z.number().int().nonnegative(),
  gateTotalCount: z.number().int().positive(),
  dimensionPassCount: z.number().int().nonnegative(),
  dimensionTotalCount: z.number().int().positive(),
  run: z.object({
    runId: NonEmptyString,
    cid: CidString,
    adapter: z.enum(["copilot", "mock"]),
    imageDigest: NonEmptyString,
    digestKind: z.enum(["local-image-id", "repo-digest"]),
  }),
  grader: ProvenanceRefSchema,
  image: ProvenanceRefSchema,
  scenario: ProvenanceRefSchema,
  overlays: z.array(ProvenanceRefSchema),
  vector: z.record(z.string(), DimensionValueSchema),
  hardGates: z.array(HardGateResultSchema).min(1),
  dimensions: z.array(DimensionResultSchema).min(1),
  telemetry: z.record(z.string(), z.number().finite().nullable()),
  notes: z.array(z.string()).default([]),
});
export type ScoreManifest = z.infer<typeof ScoreManifestSchema>;

export const ReviewPacketSchema = z.object({
  schema: z.literal("ipab-eval/review-packet@1"),
  verdict: z.enum(["PASS", "FAIL"]),
  summary: z.object({
    hardGatesPassed: z.number().int().nonnegative(),
    hardGatesTotal: z.number().int().nonnegative(),
    dimensionsPassed: z.number().int().nonnegative(),
    dimensionsTotal: z.number().int().nonnegative(),
  }),
  provenance: z.object({
    runCid: CidString,
    graderCid: CidString,
    imageCid: CidString,
    imageDigest: NonEmptyString,
    scenarioCid: CidString,
    overlayCids: z.array(CidString),
    adapter: z.enum(["copilot", "mock"]),
  }),
  hardGates: z.array(HardGateResultSchema),
  dimensions: z.array(DimensionResultSchema).min(1),
  vector: z.record(z.string(), DimensionValueSchema),
  telemetry: z.record(z.string(), z.number().finite().nullable()),
  transcriptSummary: z
    .object({
      eventCount: z.number().int().nonnegative(),
      commands: z.array(z.string()),
      finalReplies: z.array(
        z.object({
          turnId: NonEmptyString,
          role: TranscriptRoleSchema,
          text: z.string(),
        }),
      ),
    })
    .optional(),
  ledgerSummary: z.array(z.string()).optional(),
  notes: z.array(z.string()),
});
export type ReviewPacket = z.infer<typeof ReviewPacketSchema>;

export const StatusTransitionSchema = z.enum([
  "PASS->PASS",
  "PASS->FAIL",
  "FAIL->PASS",
  "FAIL->FAIL",
  "NUMERIC",
  "RATING",
]);
export type StatusTransition = z.infer<typeof StatusTransitionSchema>;

export const MetricDeltaSchema = z.object({
  key: NonEmptyString,
  baseline: z.number().finite().nullable(),
  candidate: z.number().finite().nullable(),
  delta: z.number().finite().nullable(),
});
export type MetricDelta = z.infer<typeof MetricDeltaSchema>;

export const HardGateDiffSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  baseline: z.boolean(),
  candidate: z.boolean(),
  transition: z.enum(["PASS->PASS", "PASS->FAIL", "FAIL->PASS", "FAIL->FAIL"]),
  candidateReason: z.string(),
});
export type HardGateDiff = z.infer<typeof HardGateDiffSchema>;

export const AxisDiffSchema = z.object({
  imageChanged: z.boolean(),
  imageDigestChanged: z.boolean(),
  overlaysChanged: z.boolean(),
  scenarioChanged: z.boolean(),
  adapterChanged: z.boolean(),
  changedAxes: z.array(z.enum(["image", "overlays", "scenario", "adapter"])),
});
export type AxisDiff = z.infer<typeof AxisDiffSchema>;

export const DimensionDiffSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  type: z.enum(["boolean", "number", "rating"]),
  gate: z.boolean(),
  direction: DimensionDirectionSchema.optional(),
  unit: z.string().optional(),
  baseline: DimensionValueSchema,
  candidate: DimensionValueSchema,
  delta: z.number().finite().nullable(),
  transition: z.string().min(1),
  regressed: z.boolean(),
  improved: z.boolean(),
  baselineReason: z.string(),
  candidateReason: z.string(),
});
export type DimensionDiff = z.infer<typeof DimensionDiffSchema>;

export const CandidateComparisonSchema = z.object({
  id: NonEmptyString,
  label: NonEmptyString,
  scoreCid: CidString,
  runCid: CidString,
  adapter: z.enum(["copilot", "mock"]),
  image: ProvenanceRefSchema,
  imageDigest: NonEmptyString,
  scenario: ProvenanceRefSchema,
  overlays: z.array(ProvenanceRefSchema),
  axisDiff: AxisDiffSchema,
  warnings: z.array(z.string()),
  verdict: z.enum(["PASS", "FAIL"]),
  verdictTransition: z.enum([
    "PASS->PASS",
    "PASS->FAIL",
    "FAIL->PASS",
    "FAIL->FAIL",
  ]),
  regressed: z.boolean(),
  improved: z.boolean(),
  status: z.enum(["regressed", "improved", "unchanged"]),
  regressions: z.array(NonEmptyString),
  dimensionPassCount: z.number().int().nonnegative(),
  dimensionTotalCount: z.number().int().positive(),
  hardGateDiffs: z.array(HardGateDiffSchema),
  dimensionDiffs: z.array(DimensionDiffSchema),
  telemetryDeltas: z.array(MetricDeltaSchema),
  packagedPath: NonEmptyString,
  reportPath: NonEmptyString,
  reviewPacketPath: NonEmptyString,
});
export type CandidateComparison = z.infer<typeof CandidateComparisonSchema>;

export const CompareManifestSchema = z.object({
  schema: z.literal("ipab-eval/compare@1"),
  grader: ProvenanceRefSchema,
  scenario: ProvenanceRefSchema,
  regressionGatePassed: z.boolean(),
  warnings: z.array(z.string()).default([]),
  baseline: z.object({
    id: NonEmptyString,
    label: NonEmptyString,
    scoreCid: CidString,
    runCid: CidString,
    adapter: z.enum(["copilot", "mock"]),
    image: ProvenanceRefSchema,
    imageDigest: NonEmptyString,
    scenario: ProvenanceRefSchema,
    verdict: z.enum(["PASS", "FAIL"]),
    dimensionPassCount: z.number().int().nonnegative(),
    dimensionTotalCount: z.number().int().positive(),
    overlays: z.array(ProvenanceRefSchema),
    packagedPath: NonEmptyString,
    reportPath: NonEmptyString,
    reviewPacketPath: NonEmptyString,
  }),
  candidates: z.array(CandidateComparisonSchema).min(1),
});
export type CompareManifest = z.infer<typeof CompareManifestSchema>;

export interface PackagedScoreDrilldown {
  id: string;
  scoreCid: string;
  scoreJson: string;
  reportMd: string;
  reviewPacketJson: string;
}

export interface CompareViewerPayload {
  manifest: CompareManifest;
  drilldowns: Record<string, PackagedScoreDrilldown>;
}

export interface DoctorCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  blocking: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  adapter: "copilot" | "mock" | "all";
  checkedAt: string;
  checks: DoctorCheck[];
}
