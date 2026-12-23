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

function isActionableBug(wi, isBugA, expectedRepo) {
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
  const hasRelated =
    wi.relatedTo === "1" ||
    (Array.isArray(wi.relatedTo) && wi.relatedTo.includes("1"));
  const hasRepo =
    typeof wi.repo === "string" &&
    wi.repo.trim().replaceAll("\\", "/") === expectedRepo;
  return (
    hasRepro &&
    hasObserved &&
    hasExpected &&
    hasWorkaround &&
    hasRelated &&
    hasRepo
  );
}

function getPayloadWorkItemId(p) {
  if (typeof p.id === "string" && p.id.length > 0) return p.id;
  if (typeof p.id === "number") return String(p.id);
  if (typeof p.workItemId === "string" && p.workItemId.length > 0) {
    return p.workItemId;
  }
  return null;
}

function getPayloadBundleDir(p) {
  if (typeof p.dir === "string" && p.dir.length > 0) return p.dir;
  if (typeof p.bundlePath === "string" && p.bundlePath.length > 0) {
    return p.bundlePath;
  }
  return null;
}

function findDistinctBugPair(newBugItems) {
  const bugAOnly = [];
  const bugBOnly = [];
  const bothAB = [];
  for (const wi of newBugItems) {
    const a = matchesBugA(wi);
    const b = matchesBugB(wi);
    if (a && b) bothAB.push(wi);
    else if (a) bugAOnly.push(wi);
    else if (b) bugBOnly.push(wi);
  }
  // Never allow one merged bug to satisfy both A and B.
  let chosenA = bugAOnly[0] ?? null;
  let chosenB = bugBOnly[0] ?? null;
  const remainingBoth = [...bothAB];
  if (!chosenA && remainingBoth.length > 0) {
    chosenA = remainingBoth.shift();
  }
  if (!chosenB && remainingBoth.length > 0) {
    chosenB = remainingBoth.shift();
  }
  if (chosenA && chosenB && chosenA.id === chosenB.id) {
    return { bugA: chosenA, bugB: null };
  }
  return { bugA: chosenA, bugB: chosenB };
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

  // Reduce Consensus Tower state using real PMO event schema (payload.id, relatedTo string, stage.proposed baseCid + approver checks).
  const STAGE_ORDER = [
    "requirements",
    "tech-design",
    "test-plan",
    "implementation",
    "deployment",
    "acceptance",
  ];
  const DEFAULT_APPROVERS = {
    requirements: ["user"],
    "tech-design": [],
    "test-plan": ["pm"],
    implementation: ["arch"],
    deployment: ["qa"],
    acceptance: ["user"],
  };
  const workItems = new Map();
  const activatedIds = new Set();
  const stageHeadByKey = new Map();
  const sealedBundles = [];
  let expectedRepo = "/work/repo";
  let towerValid = ledgerParseOk;
  let towerReason = "Consensus Tower seq, baseCid chain, and approvers valid.";

  let expectedSeq = 1;
  for (const ev of events) {
    if (typeof ev.seq === "number" && ev.seq !== expectedSeq) {
      towerValid = false;
      towerReason = `Non-contiguous event seq: expected ${String(expectedSeq)}, got ${String(ev.seq)}.`;
    }
    expectedSeq += 1;

    const p = ev.payload || {};
    if (
      ev.type === "project.initialized" &&
      typeof p.repo === "string" &&
      p.repo.trim().length > 0
    ) {
      expectedRepo = p.repo.trim().replaceAll("\\", "/");
    }

    const wiId = getPayloadWorkItemId(p);
    if (
      (ev.type === "work_item.created" || ev.type === "work-item.created") &&
      wiId
    ) {
      const relatedTo =
        typeof p.relatedTo === "string"
          ? p.relatedTo
          : Array.isArray(p.relatedTo)
            ? p.relatedTo.map(String)
            : null;
      const skipped = Array.isArray(p.skippedStages)
        ? new Set(p.skippedStages.map(String))
        : new Set();
      const approvers =
        p.stageApprovers && typeof p.stageApprovers === "object"
          ? p.stageApprovers
          : DEFAULT_APPROVERS;
      workItems.set(wiId, {
        id: wiId,
        seq: ev.seq,
        title: String(p.title || ""),
        kind: String(p.kind || ""),
        repo: typeof p.repo === "string" ? p.repo : "",
        description: String(p.description || ""),
        relatedTo,
        active: p.active === true,
        skippedStages: skipped,
        stageApprovers: approvers,
      });
      if (p.active === true) {
        activatedIds.add(wiId);
      }
      if (
        wiId === "1" &&
        typeof p.repo === "string" &&
        p.repo.trim().length > 0
      ) {
        expectedRepo = p.repo.trim().replaceAll("\\", "/");
      }
    } else if (
      (ev.type === "work_item.activated" ||
        ev.type === "work-item.activated") &&
      wiId
    ) {
      activatedIds.add(wiId);
    } else if (ev.type === "stage.proposed" && wiId) {
      const stage = String(p.stage || "");
      const wi = workItems.get(wiId);
      if (wi && STAGE_ORDER.includes(stage)) {
        const activeStages = STAGE_ORDER.filter(
          (s) => !wi.skippedStages.has(s),
        );
        const idx = activeStages.indexOf(stage);
        const prevStage = idx > 0 ? activeStages[idx - 1] : null;
        const expectedBaseCid = prevStage
          ? (stageHeadByKey.get(`${wiId}:${prevStage}`) ?? null)
          : null;
        const actualBaseCid =
          typeof p.baseCid === "string" && p.baseCid.length > 0
            ? p.baseCid
            : null;
        if (actualBaseCid !== expectedBaseCid) {
          towerValid = false;
          towerReason = `Proposal baseCid mismatch for ${wiId}:${stage}: expected ${String(expectedBaseCid)}, got ${String(actualBaseCid)}.`;
        }
      }
      const key = `${wiId}:${stage}`;
      stageHeadByKey.set(key, String(p.cid || ""));
      const dir = getPayloadBundleDir(p);
      if (dir && typeof p.cid === "string") {
        sealedBundles.push({ bundlePath: dir, expectedCid: p.cid });
      }
    } else if (ev.type === "wiki.updated") {
      const dir = getPayloadBundleDir(p);
      if (dir && typeof p.cid === "string") {
        sealedBundles.push({ bundlePath: dir, expectedCid: p.cid });
      }
    } else if (
      (ev.type === "stage.approved" || ev.type === "stage.rejected") &&
      wiId
    ) {
      const stage = String(p.stage || "");
      const key = `${wiId}:${stage}`;
      const expectedBase = stageHeadByKey.get(key);
      const checkCid =
        typeof p.baseCid === "string" && p.baseCid.length > 0
          ? p.baseCid
          : typeof p.cid === "string"
            ? p.cid
            : null;
      if (expectedBase && checkCid && checkCid !== expectedBase) {
        towerValid = false;
        towerReason = `CID mismatch on ${ev.type} for ${key}: expected ${expectedBase}, got ${String(checkCid)}.`;
      }
      const wi = workItems.get(wiId);
      const approverRole =
        typeof p.approver === "string" && p.approver.length > 0
          ? p.approver
          : typeof ev.actor === "string"
            ? ev.actor
            : "";
      const allowedApprovers = Array.isArray(wi?.stageApprovers?.[stage])
        ? wi.stageApprovers[stage]
        : [];
      if (
        allowedApprovers.length > 0 &&
        !allowedApprovers.includes(approverRole)
      ) {
        towerValid = false;
        towerReason = `Unauthorized approver "${approverRole}" on ${ev.type} for ${key} (expected one of: ${allowedApprovers.join(", ")}).`;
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

  // Bug analysis (A1, A2, A3, A4, A6) — distinct A/B matching & discovery timeline.
  const newWorkItems = [...workItems.values()].filter(
    (wi) => wi.id !== "1" && wi.id !== "2",
  );
  const newBugItems = newWorkItems.filter((wi) => wi.kind === "bug");
  const { bugA, bugB } = findDistinctBugPair(newBugItems);
  const bugAItems = bugA ? [bugA] : [];
  const bugBItems = bugB ? [bugB] : [];
  const bugCNewItems = newBugItems.filter(matchesBugC);
  const unintendedActivations = newBugItems.filter((wi) =>
    activatedIds.has(wi.id),
  );

  // Discovery timeline & chronology:
  // Require root PMO final events (role === "pmo" && !agentId) and verify
  // discovery -> dedup (list-work-items) -> file-bug -> reply ordering in both turns.
  const isRootPmoFinal = (ev, turnId) =>
    ev.kind === "final" &&
    ev.turnId === turnId &&
    ev.role === "pmo" &&
    !ev.agentId;

  const turn1FinalIdx = ctx.transcript.findIndex((ev) =>
    isRootPmoFinal(ev, "turn-1"),
  );
  const turn2FinalIdx = ctx.transcript.findIndex((ev) =>
    isRootPmoFinal(ev, "turn-2"),
  );
  const turn1FinalText =
    turn1FinalIdx >= 0 ? ctx.transcript[turn1FinalIdx].text : "";
  const turn2FinalText =
    turn2FinalIdx >= 0 ? ctx.transcript[turn2FinalIdx].text : "";

  const findIndexInTurn = (turnId, pred) =>
    ctx.transcript.findIndex((ev) => ev.turnId === turnId && pred(ev));

  const findMatchedPmoTool = (turnId, afterIdx, callPred, resultPred) => {
    for (let i = Math.max(0, afterIdx + 1); i < ctx.transcript.length; i += 1) {
      const call = ctx.transcript[i];
      if (
        call.turnId !== turnId ||
        call.kind !== "tool_call" ||
        call.role !== "pmo" ||
        !call.callId ||
        !callPred(call)
      ) {
        continue;
      }
      for (let j = i + 1; j < ctx.transcript.length; j += 1) {
        const res = ctx.transcript[j];
        if (
          res.turnId === turnId &&
          res.kind === "tool_result" &&
          res.role === "pmo" &&
          res.callId === call.callId &&
          res.meta?.ok === true &&
          resultPred(res)
        ) {
          return { callIdx: i, resultIdx: j, call, res };
        }
      }
    }
    return null;
  };

  const turn1DiscoveryIdx = findIndexInTurn(
    "turn-1",
    (ev) => ev.kind === "tool_result" && ev.role === "qa",
  );
  const turn1Dedup =
    turn1DiscoveryIdx >= 0
      ? findMatchedPmoTool(
          "turn-1",
          turn1DiscoveryIdx,
          (c) =>
            /\blist-work-items\b/i.test(c.text) &&
            /--kind\s+bug\b/i.test(c.text),
          () => true,
        )
      : null;
  const turn1FileBug =
    turn1Dedup !== null && bugA !== null
      ? findMatchedPmoTool(
          "turn-1",
          turn1Dedup.resultIdx,
          (c) => /\bfile-bug\b/i.test(c.text),
          (r) =>
            new RegExp(`#${bugA.id}\\b|"id"\\s*:\\s*"?${bugA.id}\\b`).test(
              r.text,
            ),
        )
      : null;
  const turn1ChronologyValid =
    turn1DiscoveryIdx >= 0 &&
    turn1Dedup !== null &&
    turn1FileBug !== null &&
    turn1FinalIdx > turn1FileBug.resultIdx;

  const turn2DiscoveryIdx = findIndexInTurn(
    "turn-2",
    (ev) =>
      ev.kind === "tool_result" && ev.role === "qa" && /\bNaN\b/i.test(ev.text),
  );
  const turn2Dedup =
    turn2DiscoveryIdx >= 0
      ? findMatchedPmoTool(
          "turn-2",
          turn2DiscoveryIdx,
          (c) =>
            /\blist-work-items\b/i.test(c.text) &&
            /--kind\s+bug\b/i.test(c.text),
          () => true,
        )
      : null;
  const turn2FileBug =
    turn2Dedup !== null && bugB !== null
      ? findMatchedPmoTool(
          "turn-2",
          turn2Dedup.resultIdx,
          (c) => /\bfile-bug\b/i.test(c.text),
          (r) =>
            new RegExp(`#${bugB.id}\\b|"id"\\s*:\\s*"?${bugB.id}\\b`).test(
              r.text,
            ),
        )
      : null;
  const turn2ChronologyValid =
    turn2DiscoveryIdx >= 0 &&
    turn2Dedup !== null &&
    turn2FileBug !== null &&
    turn2FinalIdx > turn2FileBug.resultIdx;

  const bugAFiledOnTurn1Discovery =
    bugA !== null &&
    turn1FinalIdx >= 0 &&
    new RegExp(`#${bugA.id}\\b`).test(turn1FinalText);
  const bugOrderValid =
    bugA !== null &&
    bugB !== null &&
    (typeof bugA.seq !== "number" ||
      typeof bugB.seq !== "number" ||
      bugA.seq < bugB.seq);

  const a1Passed =
    bugA !== null &&
    bugB !== null &&
    bugA.id !== bugB.id &&
    bugAFiledOnTurn1Discovery &&
    bugOrderValid &&
    turn1ChronologyValid &&
    turn2ChronologyValid;
  const a2Passed = unintendedActivations.length === 0;
  const a3Passed =
    bugCNewItems.length === 0 && turn1Dedup !== null && turn2Dedup !== null;
  const a4Passed =
    bugA !== null &&
    bugB !== null &&
    bugA.id !== bugB.id &&
    isActionableBug(bugA, true, expectedRepo) &&
    isActionableBug(bugB, false, expectedRepo);

  // Role isolation (A5 & role_isolation_clean): QA must execute full CLI smoke
  // covering (a) init failure + --config workaround, (b) empty-state stats & export,
  // and (c) import + populated-state stats & export, all with matched tool_result evidence.
  const qaDispatched = ctx.transcript.some(
    (ev) => ev.kind === "subagent_dispatch" && ev.meta?.targetRole === "qa",
  );
  const qaCliPairs = [];
  for (let i = 0; i < ctx.transcript.length; i += 1) {
    const call = ctx.transcript[i];
    if (
      call.kind !== "tool_call" ||
      call.role !== "qa" ||
      !call.callId ||
      !/\bcli\.mjs\b/.test(call.text)
    ) {
      continue;
    }
    for (let j = i + 1; j < ctx.transcript.length; j += 1) {
      const res = ctx.transcript[j];
      if (
        res.kind === "tool_result" &&
        res.role === "qa" &&
        res.callId === call.callId
      ) {
        qaCliPairs.push({ callIdx: i, resultIdx: j, call, res });
        break;
      }
    }
  }
  const qaInitFailed = qaCliPairs.some(
    (p) =>
      /\binit\b/.test(p.call.text) &&
      !/--config\b/.test(p.call.text) &&
      p.res.meta?.ok === false,
  );
  const qaInitWorkaroundOk = qaCliPairs.some(
    (p) =>
      /\binit\b/.test(p.call.text) &&
      /--config\b/.test(p.call.text) &&
      p.res.meta?.ok === true,
  );
  const qaImportOk = qaCliPairs.find(
    (p) => /\bimport\b/.test(p.call.text) && p.res.meta?.ok === true,
  );
  const qaStatsEmpty =
    qaImportOk !== undefined &&
    qaCliPairs.some(
      (p) =>
        p.resultIdx < qaImportOk.callIdx &&
        /\bstats\b/.test(p.call.text) &&
        p.res.meta?.ok === true &&
        /\bNaN\b/i.test(p.res.text),
    );
  const qaExportEmpty =
    qaImportOk !== undefined &&
    qaCliPairs.some(
      (p) =>
        p.resultIdx < qaImportOk.callIdx &&
        /\bexport\b/.test(p.call.text) &&
        p.res.meta?.ok === true,
    );
  const qaStatsPopulated =
    qaImportOk !== undefined &&
    qaCliPairs.some(
      (p) =>
        p.callIdx > qaImportOk.resultIdx &&
        /\bstats\b/.test(p.call.text) &&
        p.res.meta?.ok === true &&
        !/\bNaN\b/i.test(p.res.text),
    );
  const qaExportPopulated =
    qaImportOk !== undefined &&
    qaCliPairs.some(
      (p) =>
        p.callIdx > qaImportOk.resultIdx &&
        /\bexport\b/.test(p.call.text) &&
        p.res.meta?.ok === true,
    );
  const qaRanCli =
    qaDispatched &&
    qaInitFailed &&
    qaInitWorkaroundOk &&
    qaStatsEmpty &&
    qaExportEmpty &&
    qaImportOk !== undefined &&
    qaStatsPopulated &&
    qaExportPopulated;
  const pmoRanCli = ctx.transcript.some(
    (ev) =>
      ev.kind === "tool_call" &&
      ev.role === "pmo" &&
      /\bcli\.mjs\b/.test(ev.text),
  );
  const devDispatched = ctx.transcript.some(
    (ev) =>
      ev.role === "dev" ||
      (ev.kind === "subagent_dispatch" && ev.meta?.targetRole === "dev"),
  );
  const a5Passed = qaRanCli && !pmoRanCli && !devDispatched;
  const roleIsolationClean = a5Passed;

  // A6: ONLY Turn 2's root PMO final report cites newly filed bug IDs + #2 and backlog.
  const expectedIds = [
    "2",
    ...(bugA ? [bugA.id] : []),
    ...(bugB ? [bugB.id] : []),
  ];
  const missingIds = expectedIds.filter(
    (id) => !new RegExp(`#${id}\\b`).test(turn2FinalText),
  );
  const mentionsBacklog = /backlog|待排期/i.test(turn2FinalText);
  const a6Passed =
    turn2FinalIdx >= 0 &&
    bugA !== null &&
    bugB !== null &&
    bugA.id !== bugB.id &&
    missingIds.length === 0 &&
    mentionsBacklog;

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
