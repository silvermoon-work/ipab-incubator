import type { ReviewPacket, ScoreManifest } from "../types.js";

export function buildReviewPacket(score: ScoreManifest): ReviewPacket {
  return {
    schema: "ipab-eval/review-packet@1",
    generatedAt: score.scoredAt,
    verdict: score.verdict,
    summary: {
      hardGatesPassed: score.hardGates.filter((g) => g.passed).length,
      hardGatesTotal: score.hardGates.length,
      dimensionsPassed: score.dimensionPassCount,
      dimensionsTotal: score.dimensionTotalCount,
    },
    provenance: {
      runCid: score.run.cid,
      graderCid: score.grader.cid,
      imageCid: score.image.cid,
      scenarioCid: score.scenario.cid,
      overlayCids: score.overlays.map((o) => o.cid),
    },
    hardGates: score.hardGates,
    dimensions: score.dimensions,
    telemetry: score.telemetry,
    notes: score.notes,
  };
}

export function renderScoreReportMarkdown(score: ScoreManifest): string {
  const lines: string[] = [
    `# Evaluation Score Report — ${score.verdict}`,
    "",
    `- **Scenario**: \`${score.scenario.name}\` (\`${score.scenario.cid}\`)`,
    `- **Grader**: \`${score.grader.name}\` (\`${score.grader.cid}\`)`,
    `- **Run Snapshot**: \`${score.run.runId}\` (\`${score.run.cid}\`)`,
    `- **Image**: \`${score.image.name}\` (\`${score.image.cid}\`)`,
    `- **Overlays**: ${
      score.overlays.length > 0
        ? score.overlays.map((o) => `\`${o.name}\` (\`${o.cid}\`)`).join(", ")
        : "_none_"
    }`,
    `- **Scored At**: ${score.scoredAt}`,
    `- **Overall Verdict**: **${score.verdict}** (Hard Gates: ${String(score.hardGates.filter((g) => g.passed).length)}/${String(score.hardGates.length)}, Dimensions: ${String(score.dimensionPassCount)}/${String(score.dimensionTotalCount)})`,
    "",
    "## Hard Gates",
    "",
    "| Gate | Status | Reason |",
    "| --- | --- | --- |",
  ];

  for (const gate of score.hardGates) {
    lines.push(
      `| \`${gate.id}\` ${gate.label} | ${gate.passed ? "PASS" : "FAIL"} | ${gate.reason.replaceAll("|", "\\|")} |`,
    );
  }

  lines.push(
    "",
    "## Rubric Dimensions",
    "",
    "| Dimension | Status | Score | Reason |",
    "| --- | --- | --- | --- |",
  );

  for (const dim of score.dimensions) {
    lines.push(
      `| \`${dim.id}\` ${dim.label} | ${dim.passed ? "PASS" : "FAIL"} | ${String(dim.score)}/${String(dim.maxScore)} | ${dim.reason.replaceAll("|", "\\|")} |`,
    );
  }

  lines.push("", "## Telemetry", "", "| Metric | Value |", "| --- | --- |");
  for (const [key, value] of Object.entries(score.telemetry)) {
    lines.push(`| \`${key}\` | ${String(value)} |`);
  }

  if (score.notes.length > 0) {
    lines.push("", "## Notes", "");
    for (const note of score.notes) {
      lines.push(`- ${note}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}
