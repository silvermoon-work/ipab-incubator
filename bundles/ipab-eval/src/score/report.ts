import type { ReviewPacket, ScoreManifest } from "../types.js";

export interface ReviewEvidenceInput {
  transcriptSummary?: ReviewPacket["transcriptSummary"];
  ledgerSummary?: string[];
}

export function buildReviewPacket(
  score: ScoreManifest,
  evidence: ReviewEvidenceInput = {},
): ReviewPacket {
  return {
    schema: "ipab-eval/review-packet@1",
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
      imageDigest: score.run.imageDigest,
      scenarioCid: score.scenario.cid,
      overlayCids: score.overlays.map((o) => o.cid),
      adapter: score.run.adapter,
    },
    hardGates: score.hardGates,
    dimensions: score.dimensions,
    vector: score.vector,
    telemetry: score.telemetry,
    ...(evidence.transcriptSummary
      ? { transcriptSummary: evidence.transcriptSummary }
      : {}),
    ...(evidence.ledgerSummary
      ? { ledgerSummary: evidence.ledgerSummary }
      : {}),
    notes: score.notes,
  };
}

export function renderScoreReportMarkdown(
  score: ScoreManifest,
  reviewPacket?: ReviewPacket,
): string {
  const lines: string[] = [
    `# Evaluation Score Report — ${score.verdict}`,
    "",
    `- **Scenario**: \`${score.scenario.name}\` (\`${score.scenario.cid}\`)`,
    `- **Grader**: \`${score.grader.name}\` (\`${score.grader.cid}\`)`,
    `- **Run Snapshot**: \`${score.run.runId}\` (\`${score.run.cid}\`, adapter=\`${score.run.adapter}\`)`,
    `- **Image**: \`${score.image.name}\` (\`${score.image.cid}\`, digest=\`${score.run.imageDigest}\`)`,
    `- **Overlays**: ${
      score.overlays.length > 0
        ? score.overlays.map((o) => `\`${o.name}\` (\`${o.cid}\`)`).join(", ")
        : "_none_"
    }`,
    `- **Overall Verdict**: **${score.verdict}** (Hard Gates: ${String(score.hardGates.filter((g) => g.passed).length)}/${String(score.hardGates.length)}, Gated Dimensions: ${String(score.dimensionPassCount)}/${String(score.dimensionTotalCount)})`,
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
    "| Dimension | Type | Gate | Value | Reason |",
    "| --- | --- | --- | --- | --- |",
  );

  for (const dim of score.dimensions) {
    const renderedValue =
      dim.value === null
        ? "N/A"
        : typeof dim.value === "boolean"
          ? dim.value
            ? "PASS"
            : "FAIL"
          : String(dim.value);
    lines.push(
      `| \`${dim.id}\` ${dim.label} | ${dim.type} | ${dim.gate ? "yes" : "no"} | ${renderedValue} | ${dim.reason.replaceAll("|", "\\|")} |`,
    );
  }

  lines.push("", "## Telemetry", "", "| Metric | Value |", "| --- | --- |");
  for (const [key, value] of Object.entries(score.telemetry)) {
    lines.push(`| \`${key}\` | ${value === null ? "N/A" : String(value)} |`);
  }

  if (
    reviewPacket &&
    (reviewPacket.transcriptSummary ||
      (reviewPacket.ledgerSummary && reviewPacket.ledgerSummary.length > 0))
  ) {
    lines.push("", "## Review Evidence", "");
    if (reviewPacket.transcriptSummary) {
      const ts = reviewPacket.transcriptSummary;
      lines.push(
        `- **Transcript Events**: ${String(ts.eventCount)}`,
        `- **Commands Observed**: ${String(ts.commands.length)}`,
      );
      if (ts.commands.length > 0) {
        lines.push("", "### Commands", "");
        for (const cmd of ts.commands.slice(0, 20)) {
          lines.push(`- \`${cmd.replaceAll("`", "'")}\``);
        }
      }
      if (ts.finalReplies.length > 0) {
        lines.push("", "### Final Replies", "");
        for (const reply of ts.finalReplies) {
          const preview = reply.text.replace(/\s+/g, " ").trim().slice(0, 240);
          lines.push(`- **${reply.turnId}** (${reply.role}): ${preview}`);
        }
      }
    }
    if (reviewPacket.ledgerSummary && reviewPacket.ledgerSummary.length > 0) {
      lines.push("", "### Ledger Summary", "");
      for (const item of reviewPacket.ledgerSummary.slice(0, 20)) {
        lines.push(`- ${item}`);
      }
    }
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
