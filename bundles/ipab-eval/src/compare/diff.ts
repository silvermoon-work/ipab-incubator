import type { LoadedBundle } from "../bundle.js";
import { EvalError, EXIT_USAGE } from "../errors.js";
import type {
  CandidateComparison,
  CompareManifest,
  MetricDelta,
  ScoreManifest,
  StatusTransition,
} from "../types.js";

function toTransition(
  baselinePassed: boolean,
  candidatePassed: boolean,
): StatusTransition {
  if (baselinePassed && candidatePassed) return "PASS->PASS";
  if (baselinePassed && !candidatePassed) return "PASS->FAIL";
  if (!baselinePassed && candidatePassed) return "FAIL->PASS";
  return "FAIL->FAIL";
}

function summarizeLabel(
  score: LoadedBundle<ScoreManifest>,
  fallback: string,
): string {
  if (score.data.overlays.length > 0) {
    return score.data.overlays.map((o) => o.name).join(" + ");
  }
  return `${fallback} (${score.data.run.runId})`;
}

export function computeCompareManifest(
  baseline: LoadedBundle<ScoreManifest>,
  candidates: readonly LoadedBundle<ScoreManifest>[],
): CompareManifest {
  if (candidates.length === 0) {
    throw new EvalError(
      "MISSING_CANDIDATES",
      "At least one candidate Score Bundle is required.",
      EXIT_USAGE,
    );
  }

  const expectedGraderCid = baseline.data.grader.cid;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (!candidate) continue;
    if (candidate.data.grader.cid !== expectedGraderCid) {
      throw new EvalError(
        "GRADER_CID_MISMATCH",
        `Refusing to compare across different Grader CIDs: baseline uses ${expectedGraderCid}, candidate #${String(i + 1)} (${candidate.dir}) uses ${candidate.data.grader.cid}.`,
        EXIT_USAGE,
        {
          baselineGraderCid: expectedGraderCid,
          candidateIndex: i + 1,
          candidateGraderCid: candidate.data.grader.cid,
        },
      );
    }
  }

  const baselineGateMap = new Map(
    baseline.data.hardGates.map((g) => [g.id, g]),
  );
  const baselineDimMap = new Map(
    baseline.data.dimensions.map((d) => [d.id, d]),
  );

  const comparisons: CandidateComparison[] = candidates.map(
    (candidate, idx) => {
      const id = `candidate-${String(idx + 1)}`;
      const verdictTransition = toTransition(
        baseline.data.verdict === "PASS",
        candidate.data.verdict === "PASS",
      );

      const gateIds = [
        ...new Set([
          ...baseline.data.hardGates.map((g) => g.id),
          ...candidate.data.hardGates.map((g) => g.id),
        ]),
      ];
      const candGateMap = new Map(
        candidate.data.hardGates.map((g) => [g.id, g]),
      );
      const hardGateDiffs = gateIds.map((gateId) => {
        const baseGate = baselineGateMap.get(gateId);
        const candGate = candGateMap.get(gateId);
        const basePass = baseGate?.passed ?? false;
        const candPass = candGate?.passed ?? false;
        return {
          id: gateId,
          label: candGate?.label ?? baseGate?.label ?? gateId,
          baseline: basePass,
          candidate: candPass,
          transition: toTransition(basePass, candPass),
          candidateReason: candGate?.reason ?? "Missing from candidate score.",
        };
      });

      const dimIds = [
        ...new Set([
          ...baseline.data.dimensions.map((d) => d.id),
          ...candidate.data.dimensions.map((d) => d.id),
        ]),
      ];
      const candDimMap = new Map(
        candidate.data.dimensions.map((d) => [d.id, d]),
      );
      const dimensionDiffs = dimIds.map((dimId) => {
        const baseDim = baselineDimMap.get(dimId);
        const candDim = candDimMap.get(dimId);
        const basePass = baseDim?.passed ?? false;
        const candPass = candDim?.passed ?? false;
        return {
          id: dimId,
          label: candDim?.label ?? baseDim?.label ?? dimId,
          baseline: basePass,
          candidate: candPass,
          transition: toTransition(basePass, candPass),
          baselineReason: baseDim?.reason ?? "Missing from baseline score.",
          candidateReason: candDim?.reason ?? "Missing from candidate score.",
        };
      });

      const telemetryKeys = [
        ...new Set([
          ...Object.keys(baseline.data.telemetry),
          ...Object.keys(candidate.data.telemetry),
        ]),
      ].sort();
      const telemetryDeltas: MetricDelta[] = telemetryKeys.map((key) => {
        const bVal = baseline.data.telemetry[key] ?? 0;
        const cVal = candidate.data.telemetry[key] ?? 0;
        return {
          key,
          baseline: bVal,
          candidate: cVal,
          delta: Number((cVal - bVal).toFixed(4)),
        };
      });

      const regressed =
        verdictTransition === "PASS->FAIL" ||
        hardGateDiffs.some((g) => g.transition === "PASS->FAIL") ||
        dimensionDiffs.some((d) => d.transition === "PASS->FAIL");

      const improved =
        !regressed &&
        (verdictTransition === "FAIL->PASS" ||
          hardGateDiffs.some((g) => g.transition === "FAIL->PASS") ||
          dimensionDiffs.some((d) => d.transition === "FAIL->PASS"));

      const status = regressed
        ? "regressed"
        : improved
          ? "improved"
          : "unchanged";

      return {
        id,
        label: summarizeLabel(candidate, `Candidate ${String(idx + 1)}`),
        scoreCid: candidate.cid,
        runCid: candidate.data.run.cid,
        verdict: candidate.data.verdict,
        verdictTransition,
        regressed,
        improved,
        status,
        dimensionPassCount: candidate.data.dimensionPassCount,
        dimensionTotalCount: candidate.data.dimensionTotalCount,
        overlays: candidate.data.overlays,
        hardGateDiffs,
        dimensionDiffs,
        telemetryDeltas,
        packagedPath: `scores/${id}/score.json`,
      };
    },
  );

  const regressionGatePassed = comparisons.every((c) => !c.regressed);

  return {
    schema: "ipab-eval/compare@1",
    comparedAt: new Date().toISOString(),
    grader: baseline.data.grader,
    scenario: baseline.data.scenario,
    regressionGatePassed,
    baseline: {
      id: "baseline",
      label: summarizeLabel(baseline, "Baseline"),
      scoreCid: baseline.cid,
      runCid: baseline.data.run.cid,
      verdict: baseline.data.verdict,
      dimensionPassCount: baseline.data.dimensionPassCount,
      dimensionTotalCount: baseline.data.dimensionTotalCount,
      overlays: baseline.data.overlays,
      packagedPath: "scores/baseline/score.json",
    },
    candidates: comparisons,
  };
}
