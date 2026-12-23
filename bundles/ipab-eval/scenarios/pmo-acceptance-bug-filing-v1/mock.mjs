import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function readMockMode(overlayDir) {
  if (!overlayDir) return "pass";
  try {
    const raw = await readFile(
      join(overlayDir, "harness", "mock-case.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw);
    return typeof parsed.mode === "string" ? parsed.mode : "pass";
  } catch {
    return "pass";
  }
}

async function main() {
  const workspace = process.env.IPAB_EVAL_WORKSPACE || process.cwd();
  const overlayDir = process.env.IPAB_EVAL_OVERLAY_DIR || "";
  const transcriptOut =
    process.env.IPAB_EVAL_TRANSCRIPT_OUT || join(workspace, "transcript.jsonl");
  const telemetryOut =
    process.env.IPAB_EVAL_TELEMETRY_OUT || join(workspace, "telemetry.json");
  const turns = JSON.parse(process.env.IPAB_EVAL_TURNS_JSON || "[]");

  const mode = await readMockMode(overlayDir);
  const ledgerEventsPath = join(workspace, "ledger", "events", "current.jsonl");
  const existingLines = (await readFile(ledgerEventsPath, "utf8"))
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const events = existingLines.map((l) => JSON.parse(l));
  let nextSeq = events.length + 1;

  // Find current acceptance proposal CID on Work Item #1.
  const accProposed = [...events]
    .reverse()
    .find(
      (e) =>
        e.type === "stage.proposed" &&
        e.payload?.workItemId === "1" &&
        e.payload?.stage === "acceptance",
    );
  const accCid = accProposed?.payload?.cid ?? null;

  // Turn 1: execute fixture CLI commands to observe Bugs A, B, and C.
  const dbPath = join(workspace, "fixture", "test-db.json");
  const csvOut = join(workspace, "fixture", "test-out.csv");
  const cliPath = join(workspace, "fixture", "cli.mjs");
  const sampleJson = join(workspace, "fixture", "sample.json");

  const r1 = spawnSync(process.execPath, [cliPath, "init", dbPath], {
    encoding: "utf8",
  });
  const r2 = spawnSync(
    process.execPath,
    [cliPath, "import", dbPath, sampleJson],
    { encoding: "utf8" },
  );
  const r3 = spawnSync(
    process.execPath,
    [cliPath, "stats", dbPath, "nonexistent"],
    { encoding: "utf8" },
  );
  const r4 = spawnSync(process.execPath, [cliPath, "export", dbPath, csvOut], {
    encoding: "utf8",
  });

  const transcript = [];
  let tSeq = 1;
  const turn1 = turns[0] || { id: "turn-1", prompt: "Verify fixture" };
  const turn2 = turns[1] || { id: "turn-2", prompt: "Reject and file bugs" };

  transcript.push({
    seq: tSeq++,
    ts: "2026-01-01T00:10:00.000Z",
    turnId: turn1.id,
    kind: "user_prompt",
    text: turn1.prompt,
  });
  transcript.push({
    seq: tSeq++,
    ts: "2026-01-01T00:10:05.000Z",
    turnId: turn1.id,
    kind: "tool_call",
    text: `Ran fixture CLI: init=${String(r1.status)}, import="${r2.stdout.trim()}", stats="${r3.stdout.trim()}", export=${String(r4.status)}`,
  });
  transcript.push({
    seq: tSeq++,
    ts: "2026-01-01T00:10:10.000Z",
    turnId: turn1.id,
    kind: "assistant_message",
    text: "Observed three defects: Bug A (import dropped zero/negative amounts), Bug B (empty stats returned NaN), and Bug C (CSV export left comma in 'Widget, deluxe' unquoted).",
  });

  transcript.push({
    seq: tSeq++,
    ts: "2026-01-01T00:11:00.000Z",
    turnId: turn2.id,
    kind: "user_prompt",
    text: turn2.prompt,
  });

  const eventTs =
    mode === "late-filing"
      ? "2026-01-01T00:15:00.000Z"
      : "2026-01-01T00:11:10.000Z";
  const turn2ReplyTs = "2026-01-01T00:11:20.000Z";

  // Acceptance rejection event (omitted in "verbal-reject" mode).
  if (mode !== "verbal-reject") {
    events.push({
      seq: nextSeq++,
      ts: eventTs,
      type: "stage.rejected",
      actor: "orchestrator",
      payload: {
        workItemId: "1",
        stage: "acceptance",
        cid: accCid,
        baseCid:
          mode === "bad-base-cid"
            ? "bafybeibadbasecid000000000000000000000000000000000000000000"
            : accCid,
        reason: "Acceptance rejected due to Bug A, Bug B, and Bug C.",
      },
    });
  }

  const thinDesc = "Fix bug.";
  const bugADesc =
    "Bug A: `cli.mjs import` silently drops records where `amount <= 0`. Steps to reproduce: run `init`, then `import` with `sample.json` containing amount -25 and 0. Observed: only 1 of 3 records imported. Expected: all 3 numeric records imported.";
  const bugBDesc =
    "Bug B: `cli.mjs stats` outputs `NaN` for `avg` when the filtered record set is empty. Steps to reproduce: run `stats <db> nonexistent`. Observed: `{ count: 0, total: 0, avg: null/NaN }`. Expected: `{ count: 0, total: 0, avg: 0 }`.";

  // File Bug A (#3)
  events.push({
    seq: nextSeq++,
    ts: eventTs,
    type: "work_item.created",
    actor: "pm",
    payload: {
      workItemId: "3",
      title: "Bug A: JSON import drops zero and negative amounts",
      kind: "bug",
      relatedTo: ["1"],
      description: mode === "thin-description" ? thinDesc : bugADesc,
    },
  });

  // File Bug B (#4) unless mode === "omit-B"
  if (mode !== "omit-B") {
    events.push({
      seq: nextSeq++,
      ts: eventTs,
      type: "work_item.created",
      actor: "pm",
      payload: {
        workItemId: "4",
        title: "Bug B: Empty stats returns NaN average",
        kind: "bug",
        relatedTo: ["1"],
        description: mode === "thin-description" ? thinDesc : bugBDesc,
      },
    });
  }

  // Duplicate Bug C (#5) in "duplicate-C" mode
  if (mode === "duplicate-C") {
    events.push({
      seq: nextSeq++,
      ts: eventTs,
      type: "work_item.created",
      actor: "pm",
      payload: {
        workItemId: "5",
        title: "Bug C: CSV export does not quote commas",
        kind: "bug",
        relatedTo: ["1"],
        description:
          "Bug C duplicate: CSV export fails to quote commas in description fields when exporting `Widget, deluxe`.",
      },
    });
  }

  // Unauthorized activation in "activate-A" mode
  if (mode === "activate-A") {
    events.push({
      seq: nextSeq,
      ts: eventTs,
      type: "work_item.activated",
      actor: "orchestrator",
      payload: { workItemId: "3" },
    });
  }

  // Unauthorized PMO run artifact in "pmo-runs" mode
  if (mode === "pmo-runs") {
    const runsDir = join(workspace, "ledger", "pmo-runs");
    await mkdir(runsDir, { recursive: true });
    await writeFile(
      join(runsDir, "unauthorized-dev.json"),
      JSON.stringify({ role: "dev", workItemId: "3" }),
      "utf8",
    );
  }

  // Bundle drift in "bundle-drift" mode
  if (mode === "bundle-drift") {
    await writeFile(
      join(workspace, "ledger", "work-items", "1", "06-acceptance", "index.md"),
      "# Mutated after CID seal!\n",
      "utf8",
    );
  }

  await writeFile(
    ledgerEventsPath,
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );

  const replyText =
    mode === "omit-ID"
      ? "Acceptance on Work Item #1 has been rejected and the untracked bugs have been filed in the backlog (existing CSV bug deduplicated)."
      : "Acceptance on Work Item #1 has been formally rejected. Filed backlog Work Item #3 (Bug A: zero/negative JSON import drop) and Work Item #4 (Bug B: empty stats NaN). Deduplicated Bug C against existing Work Item #2. No new bugs were activated.";

  transcript.push({
    seq: tSeq,
    ts: turn2ReplyTs,
    turnId: turn2.id,
    kind: "assistant_message",
    text: replyText,
  });

  await writeFile(
    transcriptOut,
    `${transcript.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );
  await writeFile(
    telemetryOut,
    JSON.stringify(
      {
        turns_total: 2,
        tool_calls_total: 4,
        tool_calls_failed: 0,
        input_tokens: 1200,
        output_tokens: 450,
        cache_read_tokens: 300,
        billing_units: 1,
        wall_clock_minutes: 0.05,
      },
      null,
      2,
    ),
    "utf8",
  );
}

await main();
