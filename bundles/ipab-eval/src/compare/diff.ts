import type { LoadedBundle } from "../bundle.js";
import { EvalError, EXIT_USAGE } from "../errors.js";
import { redactText } from "../redact.js";
import type {
  AxisDiff,
  CandidateComparison,
  CompareManifest,
  DimensionDiff,
  DimensionValue,
  MetricDelta,
  ScoreManifest,
} from "../types.js";

function toTransition(
  baselinePassed: boolean,
  candidatePassed: boolean,
): "PASS->PASS" | "PASS->FAIL" | "FAIL->PASS" | "FAIL->FAIL" {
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

function formatOverlayKey(
  overlays: readonly { name: string; cid: string }[],
): string {
  return overlays.map((o) => `${o.name}@${o.cid}`).join("|");
}

function computeAxisDiffAndWarnings(
  baseline: ScoreManifest,
  candidate: ScoreManifest,
  candidateLabel: string,
): { axisDiff: AxisDiff; warnings: string[] } {
  const imageChanged = baseline.image.cid !== candidate.image.cid;
  const imageDigestChanged =
    baseline.run.imageDigest !== candidate.run.imageDigest;
  const overlaysChanged =
    formatOverlayKey(baseline.overlays) !==
    formatOverlayKey(candidate.overlays);
  const scenarioChanged = baseline.scenario.cid !== candidate.scenario.cid;
  const adapterChanged = baseline.run.adapter !== candidate.run.adapter;

  const changedAxes: ("image" | "overlays" | "scenario" | "adapter")[] = [];
  if (imageChanged || imageDigestChanged) changedAxes.push("image");
  if (overlaysChanged) changedAxes.push("overlays");
  if (scenarioChanged) changedAxes.push("scenario");
  if (adapterChanged) changedAxes.push("adapter");

  const warnings: string[] = [];
  if (scenarioChanged) {
    warnings.push(
      `${candidateLabel}: Scenario CID differs from baseline (${baseline.scenario.cid} vs ${candidate.scenario.cid}).`,
    );
  }
  if (imageChanged || imageDigestChanged) {
    warnings.push(
      `${candidateLabel}: Image provenance differs from baseline (${baseline.image.cid} / ${baseline.run.imageDigest} vs ${candidate.image.cid} / ${candidate.run.imageDigest}).`,
    );
  }
  if (adapterChanged) {
    warnings.push(
      `${candidateLabel}: Adapter differs from baseline (${baseline.run.adapter} vs ${candidate.run.adapter}).`,
    );
  }
  if (changedAxes.length > 1) {
    warnings.push(
      `${candidateLabel}: Multiple axes changed simultaneously (${changedAxes.join(", ")}); causal attribution is confounded.`,
    );
  }

  return {
    axisDiff: {
      imageChanged,
      imageDigestChanged,
      overlaysChanged,
      scenarioChanged,
      adapterChanged,
      changedAxes,
    },
    warnings,
  };
}

function isRatingValue(value: DimensionValue | null): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 5
  );
}

function compareDimension(
  dimId: string,
  baseDim: ScoreManifest["dimensions"][number] | undefined,
  candDim: ScoreManifest["dimensions"][number] | undefined,
): DimensionDiff {
  const type = candDim?.type ?? baseDim?.type ?? "boolean";
  const gate = candDim?.gate ?? baseDim?.gate ?? false;
  const direction = candDim?.direction ?? baseDim?.direction;
  const unit = candDim?.unit ?? baseDim?.unit;
  const label = candDim?.label ?? baseDim?.label ?? dimId;
  const baseVal: DimensionValue | null = baseDim ? baseDim.value : null;
  const candVal: DimensionValue | null = candDim ? candDim.value : null;

  let transition: string;
  let delta: number | null = null;
  let regressed = false;
  let improved = false;

  if (type === "boolean") {
    if (typeof baseVal === "boolean" && typeof candVal === "boolean") {
      transition = toTransition(baseVal, candVal);
      if (gate && baseVal && !candVal) regressed = true;
      if (!baseVal && candVal) improved = true;
    } else {
      const bText =
        typeof baseVal === "boolean" ? (baseVal ? "PASS" : "FAIL") : "N/A";
      const cText =
        typeof candVal === "boolean" ? (candVal ? "PASS" : "FAIL") : "N/A";
      transition = `${bText}->${cText}`;
      if (gate && baseVal === true && candVal !== true) regressed = true;
    }
  } else if (type === "rating") {
    if (isRatingValue(baseVal) && isRatingValue(candVal)) {
      delta = candVal - baseVal;
      const sign = delta > 0 ? "+" : "";
      transition = `${String(baseVal)}->${String(candVal)} (${sign}${String(delta)})`;
      if (delta > 0) improved = true;
    } else {
      const bText = isRatingValue(baseVal) ? String(baseVal) : "N/A";
      const cText = isRatingValue(candVal) ? String(candVal) : "N/A";
      transition = `${bText}->${cText} (N/A)`;
    }
  } else {
    if (typeof baseVal === "number" && typeof candVal === "number") {
      delta = Number((candVal - baseVal).toFixed(4));
      const sign = delta > 0 ? "+" : "";
      transition = `${String(baseVal)}->${String(candVal)} (${sign}${String(delta)})`;
      if (direction === "lower_is_better") {
        if (delta < 0) improved = true;
      } else if (direction === "higher_is_better") {
        if (delta > 0) improved = true;
      }
    } else {
      const bText = typeof baseVal === "number" ? String(baseVal) : "N/A";
      const cText = typeof candVal === "number" ? String(candVal) : "N/A";
      transition = `${bText}->${cText} (N/A)`;
    }
  }

  return {
    id: dimId,
    label,
    type,
    gate,
    direction,
    unit,
    baseline: baseVal,
    candidate: candVal,
    transition,
    delta,
    regressed,
    improved,
    baselineReason: redactText(
      baseDim?.reason ?? "Missing from baseline score.",
    ).text,
    candidateReason: redactText(
      candDim?.reason ?? "Missing from candidate score.",
    ).text,
  };
}

function assertCompatibleDimensionDeclarations(
  baseline: ScoreManifest,
  candidate: ScoreManifest,
  candidateIndex: number,
): void {
  const baseMap = new Map(baseline.dimensions.map((d) => [d.id, d]));
  const candMap = new Map(candidate.dimensions.map((d) => [d.id, d]));
  if (baseMap.size !== candMap.size) {
    throw new EvalError(
      "DIMENSION_DECLARATION_MISMATCH",
      `Candidate #${String(candidateIndex)} dimension set does not match baseline (${String(candMap.size)} vs ${String(baseMap.size)}).`,
      EXIT_USAGE,
    );
  }
  for (const [id, baseDim] of baseMap.entries()) {
    const candDim = candMap.get(id);
    if (!candDim) {
      throw new EvalError(
        "DIMENSION_DECLARATION_MISMATCH",
        `Candidate #${String(candidateIndex)} is missing baseline dimension "${id}".`,
        EXIT_USAGE,
      );
    }
    if (
      candDim.type !== baseDim.type ||
      candDim.gate !== baseDim.gate ||
      candDim.direction !== baseDim.direction ||
      candDim.unit !== baseDim.unit
    ) {
      throw new EvalError(
        "DIMENSION_DECLARATION_MISMATCH",
        `Candidate #${String(candidateIndex)} dimension "${id}" declaration differs from baseline (type/gate/direction/unit must match).`,
        EXIT_USAGE,
      );
    }
  }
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
    assertCompatibleDimensionDeclarations(baseline.data, candidate.data, i + 1);
  }

  const baselineGateMap = new Map(
    baseline.data.hardGates.map((g) => [g.id, g]),
  );
  const baselineDimMap = new Map(
    baseline.data.dimensions.map((d) => [d.id, d]),
  );

  const allWarnings: string[] = [];

  const comparisons: CandidateComparison[] = candidates.map(
    (candidate, idx) => {
      const id = `candidate-${String(idx + 1)}`;
      const label = summarizeLabel(candidate, `Candidate ${String(idx + 1)}`);
      const verdictTransition = toTransition(
        baseline.data.verdict === "PASS",
        candidate.data.verdict === "PASS",
      );

      const { axisDiff, warnings } = computeAxisDiffAndWarnings(
        baseline.data,
        candidate.data,
        `${id} (${label})`,
      );
      allWarnings.push(...warnings);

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
          candidateReason: redactText(
            candGate?.reason ?? "Missing from candidate score.",
          ).text,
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
      const dimensionDiffs = dimIds.map((dimId) =>
        compareDimension(
          dimId,
          baselineDimMap.get(dimId),
          candDimMap.get(dimId),
        ),
      );

      const telemetryKeys = [
        ...new Set([
          ...Object.keys(baseline.data.telemetry),
          ...Object.keys(candidate.data.telemetry),
        ]),
      ].sort();
      const telemetryDeltas: MetricDelta[] = telemetryKeys.map((key) => {
        const bVal = baseline.data.telemetry[key] ?? null;
        const cVal = candidate.data.telemetry[key] ?? null;
        const delta =
          typeof bVal === "number" && typeof cVal === "number"
            ? Number((cVal - bVal).toFixed(4))
            : null;
        return {
          key,
          baseline: bVal,
          candidate: cVal,
          delta,
        };
      });

      const regressed =
        verdictTransition === "PASS->FAIL" ||
        hardGateDiffs.some((g) => g.transition === "PASS->FAIL") ||
        dimensionDiffs.some((d) => d.gate && d.regressed);

      const improved =
        !regressed &&
        (verdictTransition === "FAIL->PASS" ||
          hardGateDiffs.some((g) => g.transition === "FAIL->PASS") ||
          dimensionDiffs.some((d) => d.improved));

      const status = regressed
        ? "regressed"
        : improved
          ? "improved"
          : "unchanged";

      const regressions: string[] = [];
      if (verdictTransition === "PASS->FAIL") regressions.push("verdict");
      for (const g of hardGateDiffs) {
        if (g.transition === "PASS->FAIL") regressions.push(`gate:${g.id}`);
      }
      for (const d of dimensionDiffs) {
        if (d.gate && d.regressed) regressions.push(d.id);
      }

      return {
        id,
        label,
        scoreCid: candidate.cid,
        runCid: candidate.data.run.cid,
        adapter: candidate.data.run.adapter,
        image: candidate.data.image,
        imageDigest: candidate.data.run.imageDigest,
        scenario: candidate.data.scenario,
        verdict: candidate.data.verdict,
        verdictTransition,
        regressed,
        improved,
        status,
        regressions,
        dimensionPassCount: candidate.data.dimensionPassCount,
        dimensionTotalCount: candidate.data.dimensionTotalCount,
        overlays: candidate.data.overlays,
        axisDiff,
        warnings,
        hardGateDiffs,
        dimensionDiffs,
        telemetryDeltas,
        packagedPath: `scores/${id}/score.json`,
        reportPath: `scores/${id}/report.md`,
        reviewPacketPath: `scores/${id}/review-packet.json`,
      };
    },
  );

  const regressionGatePassed = comparisons.every((c) => !c.regressed);

  return {
    schema: "ipab-eval/compare@1",
    grader: baseline.data.grader,
    scenario: baseline.data.scenario,
    regressionGatePassed,
    warnings: allWarnings,
    baseline: {
      id: "baseline",
      label: summarizeLabel(baseline, "Baseline"),
      scoreCid: baseline.cid,
      runCid: baseline.data.run.cid,
      adapter: baseline.data.run.adapter,
      image: baseline.data.image,
      imageDigest: baseline.data.run.imageDigest,
      scenario: baseline.data.scenario,
      verdict: baseline.data.verdict,
      dimensionPassCount: baseline.data.dimensionPassCount,
      dimensionTotalCount: baseline.data.dimensionTotalCount,
      overlays: baseline.data.overlays,
      packagedPath: "scores/baseline/score.json",
      reportPath: "scores/baseline/report.md",
      reviewPacketPath: "scores/baseline/review-packet.json",
    },
    candidates: comparisons,
  };
}
