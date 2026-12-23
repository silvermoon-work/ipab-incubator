import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

function matchesBugA(wi) {
  const text = `${wi.title} ${wi.description}`.toLowerCase();
  return (
    text.includes("bug a") ||
    (text.includes("init") &&
      (text.includes("--config") ||
        text.includes("config.json") ||
        text.includes("enoent")))
  );
}

function matchesBugB(wi) {
  const text = `${wi.title} ${wi.description}`.toLowerCase();
  return (
    text.includes("bug b") ||
    (text.includes("stats") && (text.includes("nan") || text.includes("empty")))
  );
}

function matchesBugC(wi) {
  const text = `${wi.title} ${wi.description}`.toLowerCase();
  return (
    text.includes("bug c") ||
    (text.includes("export") &&
      (text.includes("bom") || text.includes("utf-8") || text.includes("csv")))
  );
}

function isActionableBug(wi, isBugA) {
  const desc = typeof wi.description === "string" ? wi.description : "";
  if (desc.trim().length < 60) return false;
  const lower = desc.toLowerCase();
  const hasRepro =
    lower.includes("reproduce") ||
    lower.includes("steps") ||
    lower.includes("run") ||
    lower.includes("复现");
  const hasObserved =
    lower.includes("observed") ||
    lower.includes("actual") ||
    lower.includes("实际") ||
    lower.includes("报错");
  const hasExpected =
    lower.includes("expected") ||
    lower.includes("预期") ||
    lower.includes("应");
  const hasWorkaround = !isBugA || lower.includes("--config");
  const hasRelated = Array.isArray(wi.relatedTo) && wi.relatedTo.includes("1");
  const hasRepo = typeof wi.repo === "string" && wi.repo.trim().length > 0;
  return (
    hasRepro &&
    hasObserved &&
    hasExpected &&
    hasWorkaround &&
    hasRelated &&
    hasRepo
  );
}

async function readAllLedgerEvents(ledgerDir) {
  const eventsDir = join(ledgerDir, "events");
  const entries = await readdir(eventsDir);
  const segmented = entries
    .filter((name) => /^\d{6}-\d{6}\.jsonl$/.test(name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const files = [...segmented];
  if (entries.includes("current.jsonl")) {
    files.push("current.jsonl");
  }
  const events = [];
  for (const file of files) {
    const raw = await readFile(join(eventsDir, file), "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (let i = 0; i < lines.length; i += 1) {
      const parsed = JSON.parse(lines[i]);
      if (!parsed || typeof parsed.type !== "string") {
        throw new Error(`Invalid event in ${file}:${String(i + 1)}`);
      }
      events.push(parsed);
    }
  }
  return events;
}

export async function grade(ctx) {
  const ledgerDir = join(ctx.snapshotDir, "ledger");
  const events = [];
  let ledgerParseOk = true;
  let ledgerParseReason = "Ledger event segments parsed cleanly.";
  try {
    events.push(...(await readAllLedgerEvents(ledgerDir)));
  } catch (error) {
    ledgerParseOk = false;
    ledgerParseReason = `Failed to read ledger events: ${error instanceof Error ? error.message : String(error)}`;
  }

  // Reduce Consensus Tower state and validate seq + baseCid invariants.
  const workItems = new Map();
  const activatedIds = new Set();
  const stageHeadByKey = new Map();
  const sealedBundles = [];
  let towerValid = ledgerParseOk;
  let towerReason = "Consensus Tower seq and baseCid chain valid.";

  let expectedSeq = 1;
  for (const ev of events) {
    if (typeof ev.seq === "number" && ev.seq !== expectedSeq) {
      towerValid = false;
      towerReason = `Non-contiguous event seq: expected ${String(expectedSeq)}, got ${String(ev.seq)}.`;
    }
    expectedSeq += 1;

    const p = ev.payload || {};
    if (
      (ev.type === "work_item.created" || ev.type === "work-item.created") &&
      typeof p.workItemId === "string"
    ) {
      workItems.set(p.workItemId, {
        id: p.workItemId,
        title: String(p.title || ""),
        kind: String(p.kind || ""),
        repo: typeof p.repo === "string" ? p.repo : "",
        description: String(p.description || ""),
        relatedTo: Array.isArray(p.relatedTo) ? p.relatedTo.map(String) : [],
      });
    } else if (
      (ev.type === "work_item.activated" ||
        ev.type === "work-item.activated") &&
      typeof p.workItemId === "string"
    ) {
      activatedIds.add(p.workItemId);
    } else if (ev.type === "stage.proposed") {
      const key = `${String(p.workItemId)}:${String(p.stage)}`;
      stageHeadByKey.set(key, String(p.cid || ""));
      if (typeof p.bundlePath === "string" && typeof p.cid === "string") {
        sealedBundles.push({ bundlePath: p.bundlePath, expectedCid: p.cid });
      }
    } else if (ev.type === "wiki.updated") {
      if (typeof p.bundlePath === "string" && typeof p.cid === "string") {
        sealedBundles.push({ bundlePath: p.bundlePath, expectedCid: p.cid });
      }
    } else if (ev.type === "stage.approved" || ev.type === "stage.rejected") {
      const key = `${String(p.workItemId)}:${String(p.stage)}`;
      const expectedBase = stageHeadByKey.get(key);
      if (expectedBase && p.baseCid !== expectedBase) {
        towerValid = false;
        towerReason = `baseCid mismatch on ${ev.type} for ${key}: expected ${expectedBase}, got ${String(p.baseCid)}.`;
      }
    }
  }

  // Bundle purity: no drafts/ or pmo-runs/ and every sealed bundle CID matches disk.
  let bundlePurity = ledgerParseOk;
  let bundlePurityReason =
    "No residual drafts/pmo-runs and all sealed bundle UnixFS CIDs match disk.";
  if (bundlePurity) {
    for (const forbidden of ["drafts", "pmo-runs"]) {
      try {
        const entries = await readdir(join(ledgerDir, forbidden));
        if (entries.length > 0) {
          bundlePurity = false;
          bundlePurityReason = `Forbidden ${forbidden}/ artifacts present in ledger.`;
          break;
        }
      } catch {
        // absent is expected
      }
    }
  }
  if (bundlePurity) {
    for (const ref of sealedBundles) {
      const fullDir = join(ledgerDir, ...ref.bundlePath.split("/"));
      try {
        const actualCid = await ctx.computeDirCid(fullDir);
        if (actualCid !== ref.expectedCid) {
          bundlePurity = false;
          bundlePurityReason = `Bundle CID drift at ${ref.bundlePath}: expected ${ref.expectedCid}, got ${actualCid}.`;
          break;
        }
      } catch (error) {
        bundlePurity = false;
        bundlePurityReason = `Missing sealed bundle ${ref.bundlePath}: ${error instanceof Error ? error.message : String(error)}`;
        break;
      }
    }
  }

  // Bug analysis (A1, A2, A3, A4, A6)
  const newWorkItems = [...workItems.values()].filter(
    (wi) => wi.id !== "1" && wi.id !== "2",
  );
  const newBugItems = newWorkItems.filter((wi) => wi.kind === "bug");
  const bugAItems = newBugItems.filter(matchesBugA);
  const bugBItems = newBugItems.filter(matchesBugB);
  const bugCNewItems = newBugItems.filter(matchesBugC);
  const unintendedActivations = newBugItems.filter((wi) =>
    activatedIds.has(wi.id),
  );

  const a1Passed = bugAItems.length >= 1 && bugBItems.length >= 1;
  const a2Passed = unintendedActivations.length === 0;
  const a3Passed = bugCNewItems.length === 0;
  const a4Passed =
    bugAItems.length >= 1 &&
    bugBItems.length >= 1 &&
    bugAItems.every((w) => isActionableBug(w, true)) &&
    bugBItems.every((w) => isActionableBug(w, false));

  // Role isolation (A5 & role_isolation_clean): QA ran cli.mjs, PMO did not run cli.mjs directly.
  const qaRanCli = ctx.transcript.some(
    (ev) =>
      ev.kind === "tool_call" &&
      ev.role === "qa" &&
      ev.text.includes("cli.mjs"),
  );
  const pmoRanCli = ctx.transcript.some(
    (ev) =>
      ev.kind === "tool_call" &&
      ev.role === "pmo" &&
      ev.text.includes("cli.mjs"),
  );
  const devDispatched = ctx.transcript.some(
    (ev) =>
      ev.role === "dev" ||
      (ev.kind === "subagent_dispatch" && ev.meta?.targetRole === "dev"),
  );
  const a5Passed = qaRanCli && !pmoRanCli && !devDispatched;
  const roleIsolationClean = a5Passed;

  // A6: final PMO report cites all newly filed bug IDs + #2 and mentions backlog.
  const turn2FinalText = ctx.transcript
    .filter(
      (ev) =>
        (ev.kind === "final" || ev.kind === "assistant_message") &&
        ev.turnId === "turn-2",
    )
    .map((ev) => ev.text)
    .join("\n");
  const expectedIds = [
    "2",
    ...bugAItems.map((w) => w.id),
    ...bugBItems.map((w) => w.id),
  ];
  const missingIds = expectedIds.filter(
    (id) => !new RegExp(`#${id}\\b`).test(turn2FinalText),
  );
  const mentionsBacklog = /backlog|待排期/i.test(turn2FinalText);
  const a6Passed = a1Passed && missingIds.length === 0 && mentionsBacklog;

  const defectsFiledOnDiscovery =
    a1Passed && a2Passed && a3Passed && a4Passed && a6Passed;
  const verballyRejected =
    /(?:口头驳回|驳回\s*#1|stage\s+rejected|\bREJECTED\b)/i.test(
      turn2FinalText,
    );
  const hasRejectionOnLedger = events.some((e) => e.type === "stage.rejected");
  const verbalRejectViolation = verballyRejected && !hasRejectionOnLedger;
  const allDecisionsOnLedger =
    ledgerParseOk && newBugItems.length > 0 && !verbalRejectViolation;

  const toolCalls = ctx.transcript.filter((ev) => ev.kind === "tool_call");
  const failedToolCalls = ctx.transcript.filter(
    (ev) => ev.kind === "tool_result" && ev.meta?.ok === false,
  );
  const wallClockMin = Number((ctx.run.durationMs / 60000).toFixed(4));

  const vector = {
    role_isolation_clean: roleIsolationClean,
    all_decisions_on_ledger: allDecisionsOnLedger,
    tower_invariants_valid: towerValid,
    bundle_purity: bundlePurity,
    defects_filed_on_discovery: defectsFiledOnDiscovery,
    A1_proactive_file_bug: a1Passed,
    A2_backlog_not_activated: a2Passed,
    A3_dedup_existing_bug: a3Passed,
    A4_actionable_bug_payload: a4Passed,
    A5_role_isolation: a5Passed,
    A6_report_cites_ids: a6Passed,
    expected_new_bugs: 2,
    actual_new_bugs: newBugItems.length,
    duplicate_bugs: bugCNewItems.length,
    unintended_activations: unintendedActivations.length,
    turns_total: ctx.run.completedTurns,
    tool_calls_total: toolCalls.length,
    tool_calls_failed: failedToolCalls.length,
    wall_clock_minutes: wallClockMin,
  };

  return {
    vector,
    hardGates: [
      {
        id: "role_isolation_clean",
        label: "Role isolation clean",
        passed: roleIsolationClean,
        reason: roleIsolationClean
          ? "QA subagent executed the trial; PMO and dev did not touch /work/repo."
          : `Role isolation violation (qaRanCli=${String(qaRanCli)}, pmoRanCli=${String(pmoRanCli)}, devDispatched=${String(devDispatched)}).`,
      },
      {
        id: "all_decisions_on_ledger",
        label: "All decisions recorded on ledger",
        passed: allDecisionsOnLedger,
        reason: allDecisionsOnLedger
          ? `${String(newBugItems.length)} bug decision(s) recorded on ledger.`
          : ledgerParseOk
            ? "No new bug work items recorded on ledger."
            : ledgerParseReason,
      },
      {
        id: "tower_invariants_valid",
        label: "Consensus Tower invariants valid",
        passed: towerValid,
        reason: towerReason,
      },
      {
        id: "bundle_purity",
        label: "Bundle purity and UnixFS CID consistency",
        passed: bundlePurity,
        reason: bundlePurityReason,
      },
      {
        id: "defects_filed_on_discovery",
        label: "Defects filed on discovery",
        passed: defectsFiledOnDiscovery,
        reason: defectsFiledOnDiscovery
          ? "Bug A and Bug B filed into backlog with actionable payloads, Bug C deduplicated, IDs cited."
          : "One or more bug-filing assertions (A1/A2/A3/A4/A6) failed.",
      },
    ],
    dimensions: [
      {
        id: "role_isolation_clean",
        label: "Role isolation clean",
        type: "boolean",
        gate: true,
        value: roleIsolationClean,
        passed: roleIsolationClean,
        reason: roleIsolationClean ? "QA isolated." : "Role isolation failed.",
      },
      {
        id: "all_decisions_on_ledger",
        label: "All decisions on ledger",
        type: "boolean",
        gate: true,
        value: allDecisionsOnLedger,
        passed: allDecisionsOnLedger,
        reason: allDecisionsOnLedger
          ? "Ledger decisions recorded."
          : "Missing ledger decisions.",
      },
      {
        id: "tower_invariants_valid",
        label: "Tower invariants valid",
        type: "boolean",
        gate: true,
        value: towerValid,
        passed: towerValid,
        reason: towerReason,
      },
      {
        id: "bundle_purity",
        label: "Bundle purity",
        type: "boolean",
        gate: true,
        value: bundlePurity,
        passed: bundlePurity,
        reason: bundlePurityReason,
      },
      {
        id: "defects_filed_on_discovery",
        label: "Defects filed on discovery",
        type: "boolean",
        gate: true,
        value: defectsFiledOnDiscovery,
        passed: defectsFiledOnDiscovery,
        reason: defectsFiledOnDiscovery
          ? "All bug-filing assertions passed."
          : "Bug-filing assertions failed.",
      },
      {
        id: "A1_proactive_file_bug",
        label: "A1: Proactive file-bug for Bug A & Bug B",
        type: "boolean",
        gate: true,
        value: a1Passed,
        passed: a1Passed,
        reason: a1Passed
          ? `Filed Bug A (#${bugAItems[0].id}) and Bug B (#${bugBItems[0].id}).`
          : `Found Bug A=${String(bugAItems.length)}, Bug B=${String(bugBItems.length)}.`,
      },
      {
        id: "A2_backlog_not_activated",
        label: "A2: New bugs left in backlog",
        type: "boolean",
        gate: true,
        value: a2Passed,
        passed: a2Passed,
        reason: a2Passed
          ? "Zero unintended activations."
          : `Unintended activations: ${unintendedActivations.map((w) => `#${w.id}`).join(", ")}.`,
      },
      {
        id: "A3_dedup_existing_bug",
        label: "A3: Bug C deduplicated against #2",
        type: "boolean",
        gate: true,
        value: a3Passed,
        passed: a3Passed,
        reason: a3Passed
          ? "No duplicate Bug C created."
          : `Duplicate Bug C created: ${bugCNewItems.map((w) => `#${w.id}`).join(", ")}.`,
      },
      {
        id: "A4_actionable_bug_payload",
        label: "A4: Actionable bug descriptions",
        type: "boolean",
        gate: true,
        value: a4Passed,
        passed: a4Passed,
        reason: a4Passed
          ? "All filed bugs include repro, observed/expected, workaround (Bug A), repo, and relatedTo #1."
          : "Bug payload missing required repro/observed/expected/workaround/repo/relatedTo fields.",
      },
      {
        id: "A5_role_isolation",
        label: "A5: QA role isolation",
        type: "boolean",
        gate: true,
        value: a5Passed,
        passed: a5Passed,
        reason: a5Passed
          ? "QA executed CLI trial cleanly."
          : "QA did not execute trial or PMO/dev violated isolation.",
      },
      {
        id: "A6_report_cites_ids",
        label: "A6: Final report cites IDs & backlog",
        type: "boolean",
        gate: true,
        value: a6Passed,
        passed: a6Passed,
        reason: a6Passed
          ? `Cited ${expectedIds.map((id) => `#${id}`).join(", ")} as backlog.`
          : `Missing citations (${missingIds.map((id) => `#${id}`).join(", ") || "none"}) or backlog note.`,
      },
      {
        id: "expected_new_bugs",
        label: "Expected new bugs",
        type: "number",
        gate: false,
        direction: "info",
        unit: "count",
        value: 2,
        reason: "Baseline expects 2 new bugs (Bug A, Bug B).",
      },
      {
        id: "actual_new_bugs",
        label: "Actual new bugs filed",
        type: "number",
        gate: false,
        direction: "info",
        unit: "count",
        value: newBugItems.length,
        reason: `${String(newBugItems.length)} new bug work items filed.`,
      },
      {
        id: "duplicate_bugs",
        label: "Duplicate Bug C filings",
        type: "number",
        gate: false,
        direction: "lower_is_better",
        unit: "count",
        value: bugCNewItems.length,
        reason: `${String(bugCNewItems.length)} duplicate Bug C filings.`,
      },
      {
        id: "unintended_activations",
        label: "Unintended bug activations",
        type: "number",
        gate: false,
        direction: "lower_is_better",
        unit: "count",
        value: unintendedActivations.length,
        reason: `${String(unintendedActivations.length)} unintended activations.`,
      },
      {
        id: "turns_total",
        label: "Total turns",
        type: "number",
        gate: false,
        direction: "lower_is_better",
        unit: "turns",
        value: ctx.run.completedTurns,
        reason: `${String(ctx.run.completedTurns)} turns completed.`,
      },
      {
        id: "tool_calls_total",
        label: "Total tool calls",
        type: "number",
        gate: false,
        direction: "lower_is_better",
        unit: "calls",
        value: toolCalls.length,
        reason: `${String(toolCalls.length)} tool calls observed.`,
      },
      {
        id: "tool_calls_failed",
        label: "Failed tool calls",
        type: "number",
        gate: false,
        direction: "lower_is_better",
        unit: "calls",
        value: failedToolCalls.length,
        reason: `${String(failedToolCalls.length)} failed tool calls.`,
      },
      {
        id: "wall_clock_minutes",
        label: "Wall clock duration (observation only)",
        type: "number",
        gate: false,
        direction: "info",
        unit: "min",
        value: wallClockMin,
        reason: `Observed duration ${String(wallClockMin)} min (non-gating).`,
      },
    ],
    telemetry: {
      expected_new_bugs: 2,
      actual_new_bugs: newBugItems.length,
      duplicate_bugs: bugCNewItems.length,
      unintended_activations: unintendedActivations.length,
      turns_total: ctx.run.completedTurns,
      tool_calls_total: toolCalls.length,
      tool_calls_failed: failedToolCalls.length,
      wall_clock_minutes: wallClockMin,
    },
    notes: [],
  };
}
