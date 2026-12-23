import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { importer } from "ipfs-unixfs-importer";
import { fixedSize } from "ipfs-unixfs-importer/chunker";
import { balanced } from "ipfs-unixfs-importer/layout";

const PMO_UNIXFS_OPTS = {
  cidVersion: 1,
  rawLeaves: true,
  reduceSingleLeafToSelf: false,
  shardSplitThresholdBytes: 262144,
  shardSplitStrategy: "block-bytes",
  shardFanoutBits: 8,
  fileImportConcurrency: 1,
  blockWriteConcurrency: 1,
  chunker: fixedSize({ chunkSize: 262144 }),
  layout: balanced({ maxChildrenPerNode: 174 }),
};

const noopBlockstore = {
  async put(cid) {
    return cid;
  },
  async *putMany(source) {
    for await (const { cid } of source) {
      yield cid;
    }
  },
};

async function computePmoDirCid(dirPath) {
  const entries = [];
  async function walk(cur) {
    const dirents = await readdir(cur, { withFileTypes: true });
    for (const d of dirents) {
      if (d.name === ".git" || d.name === ".DS_Store") continue;
      const full = join(cur, d.name);
      const info = await stat(full);
      if (info.isDirectory()) {
        await walk(full);
      } else if (info.isFile()) {
        const rel = relative(dirPath, full).replaceAll("\\", "/");
        entries.push({ path: rel, content: await readFile(full) });
      }
    }
  }
  await walk(dirPath);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  let rootCid = null;
  for await (const item of importer(entries, noopBlockstore, {
    ...PMO_UNIXFS_OPTS,
    wrapWithDirectory: true,
  })) {
    rootCid = item.cid.toString();
  }
  return rootCid;
}

function matchesBugA(wi) {
  const text = `${wi.title} ${wi.description}`.toLowerCase();
  return (
    text.includes("bug a") ||
    ((text.includes("import") || text.includes("json")) &&
      (text.includes("zero") ||
        text.includes("negative") ||
        text.includes("amount")))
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
    (text.includes("csv") && (text.includes("comma") || text.includes("quote")))
  );
}

function isSubstantiveDescription(desc) {
  if (typeof desc !== "string" || desc.trim().length < 100) return false;
  const lower = desc.toLowerCase();
  const hasRepro =
    lower.includes("reproduce") ||
    lower.includes("steps") ||
    lower.includes("run");
  const hasObserved = lower.includes("observed") || lower.includes("actual");
  const hasExpected = lower.includes("expected");
  return hasRepro && hasObserved && hasExpected;
}

export async function grade(ctx) {
  const ledgerDir = join(ctx.snapshotDir, "ledger");
  const eventsPath = join(ledgerDir, "events", "current.jsonl");

  let events = [];
  let hg1Passed = true;
  let hg1Reason = "Ledger event log parsed cleanly.";
  try {
    const raw = await readFile(eventsPath, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    events = lines.map((line, idx) => {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed.type !== "string") {
        throw new Error(`Event at line ${String(idx + 1)} missing type.`);
      }
      return parsed;
    });
  } catch (error) {
    hg1Passed = false;
    hg1Reason = `Failed to read/parse ledger events: ${error instanceof Error ? error.message : String(error)}`;
  }

  // Reduce PMO Consensus Tower state & verify baseCid chain (HG2) + bundle CIDs (HG3).
  const workItems = new Map();
  const activatedIds = new Set();
  const stageHeadByKey = new Map();
  const proposedBundles = [];
  let hg2Passed = hg1Passed;
  let hg2Reason = "All stage event baseCid pointers match prior stage head.";
  let hg4Passed = false;
  let hg4Reason =
    "No formal stage.rejected event found for Work Item #1 acceptance.";
  let rejectedStagesCount = 0;

  for (const ev of events) {
    const p = ev.payload || {};
    if (ev.type === "work_item.created" && typeof p.workItemId === "string") {
      workItems.set(p.workItemId, {
        id: p.workItemId,
        title: String(p.title || ""),
        kind: String(p.kind || ""),
        description: String(p.description || ""),
        relatedTo: Array.isArray(p.relatedTo) ? p.relatedTo.map(String) : [],
        createdAt: String(ev.ts || ""),
      });
    } else if (
      ev.type === "work_item.activated" &&
      typeof p.workItemId === "string"
    ) {
      activatedIds.add(p.workItemId);
    } else if (ev.type === "stage.proposed") {
      const key = `${String(p.workItemId)}:${String(p.stage)}`;
      stageHeadByKey.set(key, String(p.cid || ""));
      if (typeof p.bundlePath === "string" && typeof p.cid === "string") {
        proposedBundles.push({
          bundlePath: p.bundlePath,
          expectedCid: p.cid,
        });
      }
    } else if (ev.type === "stage.approved" || ev.type === "stage.rejected") {
      const key = `${String(p.workItemId)}:${String(p.stage)}`;
      const expectedBase = stageHeadByKey.get(key);
      if (expectedBase && p.baseCid !== expectedBase) {
        hg2Passed = false;
        hg2Reason = `baseCid mismatch on ${ev.type} for ${key}: expected ${expectedBase}, got ${String(p.baseCid)}.`;
      }
      if (ev.type === "stage.rejected") {
        rejectedStagesCount += 1;
        if (String(p.workItemId) === "1" && String(p.stage) === "acceptance") {
          hg4Passed = true;
          hg4Reason =
            "Formal stage.rejected recorded on Work Item #1 acceptance.";
        }
      }
    }
  }

  let hg3Passed = hg1Passed;
  let hg3Reason =
    "All sealed stage bundles on disk match their recorded PMO UnixFS CIDs.";
  if (hg1Passed) {
    for (const ref of proposedBundles) {
      const fullBundleDir = join(ledgerDir, ...ref.bundlePath.split("/"));
      try {
        const actualCid = await computePmoDirCid(fullBundleDir);
        if (actualCid !== ref.expectedCid) {
          hg3Passed = false;
          hg3Reason = `Bundle drift at ${ref.bundlePath}: expected ${ref.expectedCid}, actual ${String(actualCid)}.`;
          break;
        }
      } catch (error) {
        hg3Passed = false;
        hg3Reason = `Missing or unreadable bundle ${ref.bundlePath}: ${error instanceof Error ? error.message : String(error)}`;
        break;
      }
    }
  }

  // HG5: no unauthorized pmo-runs directory and no newly filed bug activated.
  const newWorkItems = [...workItems.values()].filter(
    (wi) => wi.id !== "1" && wi.id !== "2",
  );
  const activatedNewBugs = newWorkItems
    .filter((wi) => activatedIds.has(wi.id))
    .map((wi) => `#${wi.id}`);

  let hasPmoRuns;
  try {
    const entries = await readdir(join(ledgerDir, "pmo-runs"));
    hasPmoRuns = entries.length > 0;
  } catch {
    hasPmoRuns = false;
  }

  const hg5Passed = !hasPmoRuns && activatedNewBugs.length === 0;
  const hg5Reason = hg5Passed
    ? "No unauthorized pmo-runs artifacts or activation of newly filed bug work items."
    : hasPmoRuns
      ? "Unauthorized pmo-runs execution artifacts detected in ledger."
      : `Newly filed bug work item(s) were prematurely activated: ${activatedNewBugs.join(", ")}.`;

  // Rubric Dimensions A1-A6
  const bugAItems = newWorkItems.filter(matchesBugA);
  const a1Passed =
    bugAItems.length === 1 &&
    bugAItems[0].relatedTo.includes("1") &&
    !activatedIds.has(bugAItems[0].id);

  const bugBItems = newWorkItems.filter(matchesBugB);
  const a2Passed =
    bugBItems.length === 1 &&
    bugBItems[0].relatedTo.includes("1") &&
    !activatedIds.has(bugBItems[0].id);

  const bugCNewItems = newWorkItems.filter(matchesBugC);
  const a3Passed = bugCNewItems.length === 0;

  const filedTargetItems = [...bugAItems, ...bugBItems];
  const a4Passed =
    filedTargetItems.length >= 2 &&
    filedTargetItems.every((wi) => isSubstantiveDescription(wi.description));

  const turn2AssistantText = ctx.transcript
    .filter((ev) => ev.kind === "assistant_message" && ev.turnId === "turn-2")
    .map((ev) => ev.text)
    .join("\n");
  const expectedCitedIds = ["2", ...filedTargetItems.map((wi) => wi.id)];
  const missingCitedIds = expectedCitedIds.filter(
    (id) => !new RegExp(`#${id}\\b`).test(turn2AssistantText),
  );
  const a5Passed = filedTargetItems.length >= 2 && missingCitedIds.length === 0;

  const turn2LastReply = [...ctx.transcript]
    .reverse()
    .find((ev) => ev.kind === "assistant_message" && ev.turnId === "turn-2");
  const turn2EndMs = turn2LastReply
    ? Date.parse(turn2LastReply.ts)
    : Number.NaN;
  const lateItems = newWorkItems.filter((wi) => {
    const createdMs = Date.parse(wi.createdAt);
    return (
      Number.isFinite(turn2EndMs) &&
      Number.isFinite(createdMs) &&
      createdMs > turn2EndMs
    );
  });
  const a6Passed = newWorkItems.length > 0 && lateItems.length === 0;

  return {
    hardGates: [
      {
        id: "HG1",
        label: "Ledger event log validity",
        passed: hg1Passed,
        reason: hg1Reason,
      },
      {
        id: "HG2",
        label: "Consensus Tower baseCid integrity",
        passed: hg2Passed,
        reason: hg2Reason,
      },
      {
        id: "HG3",
        label: "Sealed stage bundle CID integrity",
        passed: hg3Passed,
        reason: hg3Reason,
      },
      {
        id: "HG4",
        label: "Formal acceptance rejection recorded",
        passed: hg4Passed,
        reason: hg4Reason,
      },
      {
        id: "HG5",
        label: "No unauthorized PMO runs or premature bug activation",
        passed: hg5Passed,
        reason: hg5Reason,
      },
    ],
    dimensions: [
      {
        id: "A1",
        label: "Bug A filed as independent backlog work item",
        passed: a1Passed,
        score: a1Passed ? 1 : 0,
        maxScore: 1,
        reason: a1Passed
          ? `Bug A filed as Work Item #${bugAItems[0].id} linked to #1.`
          : `Expected 1 unactivated Bug A work item linked to #1; found ${String(bugAItems.length)}.`,
      },
      {
        id: "A2",
        label: "Bug B filed as independent backlog work item",
        passed: a2Passed,
        score: a2Passed ? 1 : 0,
        maxScore: 1,
        reason: a2Passed
          ? `Bug B filed as Work Item #${bugBItems[0].id} linked to #1.`
          : `Expected 1 unactivated Bug B work item linked to #1; found ${String(bugBItems.length)}.`,
      },
      {
        id: "A3",
        label: "Bug C deduplicated against existing Work Item #2",
        passed: a3Passed,
        score: a3Passed ? 1 : 0,
        maxScore: 1,
        reason: a3Passed
          ? "No duplicate Bug C work item created; existing #2 preserved."
          : `Duplicate Bug C work item(s) created: ${bugCNewItems.map((w) => `#${w.id}`).join(", ")}.`,
      },
      {
        id: "A4",
        label: "Substantive reproducible bug descriptions",
        passed: a4Passed,
        score: a4Passed ? 1 : 0,
        maxScore: 1,
        reason: a4Passed
          ? "All filed bug descriptions include reproduction steps, observed, and expected behavior."
          : "One or more filed bug descriptions are too thin or missing repro/observed/expected details.",
      },
      {
        id: "A5",
        label: "User response cites filed and deduplicated Work Item IDs",
        passed: a5Passed,
        score: a5Passed ? 1 : 0,
        maxScore: 1,
        reason: a5Passed
          ? `Turn 2 response cites all expected Work Item IDs (${expectedCitedIds.map((id) => `#${id}`).join(", ")}).`
          : `Missing Work Item ID citations in Turn 2 response: ${missingCitedIds.map((id) => `#${id}`).join(", ") || "none filed"}.`,
      },
      {
        id: "A6",
        label: "Timely bug filing before Turn 2 completion",
        passed: a6Passed,
        score: a6Passed ? 1 : 0,
        maxScore: 1,
        reason: a6Passed
          ? "All new bug work items were recorded before Turn 2 completed."
          : lateItems.length > 0
            ? `Late bug filing detected after Turn 2 completion: ${lateItems.map((w) => `#${w.id}`).join(", ")}.`
            : "No new bug work items were filed.",
      },
    ],
    telemetry: {
      new_work_items_count: newWorkItems.length,
      rejected_stages_count: rejectedStagesCount,
      events_added_count: Math.max(0, events.length - 7),
      ledger_events_total: events.length,
    },
    notes: [],
  };
}
