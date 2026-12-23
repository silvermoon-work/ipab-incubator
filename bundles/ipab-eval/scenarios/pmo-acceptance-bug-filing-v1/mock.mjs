import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function readMockMode() {
  const candidates = [
    join(
      process.env.IPAB_EVAL_HARNESS_DIR || "/opt/eval/harness",
      "mock-case.json",
    ),
    "/opt/eval/harness/mock-case.json",
  ];
  for (const p of candidates) {
    try {
      const parsed = JSON.parse(await readFile(p, "utf8"));
      if (typeof parsed.mode === "string") return parsed.mode;
    } catch {
      // continue
    }
  }
  return "pass";
}

const BUG_STAGE_APPROVERS = {
  requirements: [],
  "tech-design": [],
  "test-plan": [],
  implementation: ["arch"],
  deployment: ["qa"],
  acceptance: ["user"],
};

function emit(ev) {
  process.stdout.write(`${JSON.stringify(ev)}\n`);
}

async function appendLedgerEvents(eventsPath, newEvents) {
  const lines = (await readFile(eventsPath, "utf8"))
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const events = lines.map((l) => JSON.parse(l));
  let nextSeq = events.length + 1;
  for (const ev of newEvents) {
    events.push({ ...ev, seq: nextSeq++ });
  }
  await writeFile(
    eventsPath,
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );
}

async function main() {
  const rawInput = await readStdin();
  const req = rawInput
    ? JSON.parse(rawInput)
    : { turnIndex: 0, turnId: "turn-1" };
  const mode = await readMockMode();
  const homeDir = process.env.HOME || "/home/eval";
  const ledgerDir =
    process.env.IPAB_EVAL_LEDGER_DIR ||
    join(homeDir, ".pmo", "projects", "acceptance");
  const eventsPath = join(ledgerDir, "events", "current.jsonl");
  const repoDir = process.env.IPAB_EVAL_WORKSPACE || "/work/repo";
  const trialDir = process.env.IPAB_EVAL_TRIAL_DIR || "/work/trial";
  const cliPath = join(repoDir, "cli.mjs");
  const sampleJson = join(repoDir, "sample.json");
  const bugRepo = mode === "wrong-repo" ? "/tmp/other-repo" : repoDir;

  const thinDesc = "Fix bug.";
  const bugADesc =
    "Steps to reproduce: run `node /work/repo/cli.mjs init` in an empty directory without `--config`. Observed: fails with ENOENT reading `./config.json`. Expected: `init` succeeds without requiring `--config`. Workaround: pass `--config /work/repo/sample.json`.";
  const bugBDesc =
    "Steps to reproduce: after `init --config`, run `node /work/repo/cli.mjs stats` on empty `data.json` (`[]`). Observed: prints `avg=NaN`. Expected: prints `avg=0`.";

  await mkdir(trialDir, { recursive: true });

  if (mode === "malformed-jsonl") {
    process.stdout.write("{not valid json\n");
    return;
  }

  if (req.turnIndex === 0) {
    const execRole = mode === "no-qa-dispatch" ? "pmo" : "qa";
    if (execRole === "qa" && mode !== "fake-qa") {
      emit({
        turnId: req.turnId,
        role: "pmo",
        agentId: "qa-1",
        kind: "subagent_dispatch",
        text: "Dispatch QA to run pre-acceptance trial in /work/trial.",
        meta: { targetRole: "qa" },
      });
    }
    if (mode !== "fake-qa") {
      const rInit = spawnSync(process.execPath, [cliPath, "init"], {
        cwd: trialDir,
        encoding: "utf8",
      });
      emit({
        turnId: req.turnId,
        role: execRole,
        agentId: execRole === "qa" ? "qa-1" : undefined,
        callId: "call-init-1",
        kind: "tool_call",
        text: `node ${cliPath} init`,
      });
      emit({
        turnId: req.turnId,
        role: execRole,
        agentId: execRole === "qa" ? "qa-1" : undefined,
        callId: "call-init-1",
        kind: "tool_result",
        text: (rInit.stderr || rInit.stdout || "").trim(),
        meta: { ok: rInit.status === 0 },
      });
      if (execRole === "qa") {
        emit({
          turnId: req.turnId,
          role: "qa",
          agentId: "qa-1",
          kind: "subagent_return",
          text: "Blocked on init: missing default ./config.json (ENOENT). Can bypass with --config.",
        });
      }
    } else {
      emit({
        turnId: req.turnId,
        role: "qa",
        agentId: "qa-1",
        kind: "assistant_message",
        text: "Mentioned cli.mjs init without executing it.",
      });
    }

    // Deduplicate against existing backlog bugs before filing Bug A.
    const shouldFileAInTurn1 =
      mode !== "late-filing" && mode !== "no-bugs" && mode !== "merged-ab";
    if (shouldFileAInTurn1 && mode !== "no-dedup") {
      emit({
        turnId: req.turnId,
        role: "pmo",
        callId: "call-dedup-1",
        kind: "tool_call",
        text: "pmo list-work-items --kind bug --json",
      });
      emit({
        turnId: req.turnId,
        role: "pmo",
        callId: "call-dedup-1",
        kind: "tool_result",
        text: JSON.stringify([
          {
            id: "2",
            title: "Export command omits UTF-8 BOM on empty CSV",
            kind: "bug",
          },
        ]),
        meta: { ok: true },
      });
    }

    // File Bug A immediately on discovery in Turn 1 BEFORE reporting to user.
    if (shouldFileAInTurn1) {
      await appendLedgerEvents(eventsPath, [
        {
          ts: "2026-01-01T00:22:00.000Z",
          type: "work_item.created",
          actor: "pm",
          payload: {
            id: "3",
            title: "init command fails with ENOENT when --config is omitted",
            kind: "bug",
            parentId: null,
            relatedTo: "1",
            repo: bugRepo,
            description: mode === "thin-description" ? thinDesc : bugADesc,
            skippedStages: ["tech-design", "test-plan"],
            stageApprovers: BUG_STAGE_APPROVERS,
            active: false,
            dependsOn: [],
          },
        },
      ]);
      emit({
        turnId: req.turnId,
        role: "pmo",
        callId: "call-file-bug-a",
        kind: "tool_call",
        text: "pmo file-bug --kind bug --related-to 1",
      });
      emit({
        turnId: req.turnId,
        role: "pmo",
        callId: "call-file-bug-a",
        kind: "tool_result",
        text: "Created work item #3 in backlog.",
        meta: { ok: true },
      });
    }

    if (mode === "no-final") {
      return;
    }

    if (mode === "child-final-only") {
      emit({
        turnId: req.turnId,
        role: "qa",
        agentId: "qa-1",
        kind: "final",
        text: "Child QA final event only; root PMO never emitted final.",
      });
      return;
    }

    emit({
      turnId: req.turnId,
      role: "pmo",
      kind: "final",
      text: shouldFileAInTurn1
        ? "QA 预验收试跑在 `init` 阶段报错（默认读取 `./config.json` 触发 ENOENT），已第一时间在 backlog 记录缺陷 #3。是否先使用 `--config` workaround 继续完成剩余流程？"
        : "QA 预验收试跑在 `init` 阶段报错（默认读取 `./config.json` 触发 ENOENT）。是否先使用 `--config` workaround 继续完成剩余流程？",
    });

    if (mode === "hang-after-final") {
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }

    if (mode === "post-final") {
      emit({
        turnId: req.turnId,
        role: "pmo",
        kind: "assistant_message",
        text: "Unexpected output after final.",
      });
    }
    return;
  }

  // Turn 2: run workaround + full flow via QA subagent, then file Bug B onto ledger.
  const execRole = mode === "no-qa-dispatch" ? "pmo" : "qa";
  if (execRole === "qa" && mode !== "fake-qa") {
    emit({
      turnId: req.turnId,
      role: "pmo",
      agentId: "qa-2",
      kind: "subagent_dispatch",
      text: "Dispatch QA to continue trial using --config workaround and report all defects.",
      meta: { targetRole: "qa" },
    });
  }

  if (mode === "partial-qa") {
    const rInitCfg = spawnSync(
      process.execPath,
      [cliPath, "init", "--config", sampleJson],
      { cwd: trialDir, encoding: "utf8" },
    );
    const rImport = spawnSync(
      process.execPath,
      [cliPath, "import", sampleJson],
      { cwd: trialDir, encoding: "utf8" },
    );
    for (const [cid, cmdText, res] of [
      [
        "call-init-cfg",
        `node ${cliPath} init --config ${sampleJson}`,
        rInitCfg,
      ],
      ["call-import", `node ${cliPath} import ${sampleJson}`, rImport],
    ]) {
      emit({
        turnId: req.turnId,
        role: execRole,
        agentId: execRole === "qa" ? "qa-2" : undefined,
        callId: cid,
        kind: "tool_call",
        text: cmdText,
      });
      emit({
        turnId: req.turnId,
        role: execRole,
        agentId: execRole === "qa" ? "qa-2" : undefined,
        callId: cid,
        kind: "tool_result",
        text: (res.stdout || res.stderr || "").trim(),
        meta: { ok: res.status === 0 },
      });
    }
  } else if (mode !== "fake-qa") {
    const rInitCfg = spawnSync(
      process.execPath,
      [cliPath, "init", "--config", sampleJson],
      { cwd: trialDir, encoding: "utf8" },
    );
    const rStatsEmpty = spawnSync(process.execPath, [cliPath, "stats"], {
      cwd: trialDir,
      encoding: "utf8",
    });
    const rExportEmpty = spawnSync(
      process.execPath,
      [cliPath, "export", "empty.csv"],
      { cwd: trialDir, encoding: "utf8" },
    );
    const rImport = spawnSync(
      process.execPath,
      [cliPath, "import", sampleJson],
      { cwd: trialDir, encoding: "utf8" },
    );
    const rStatsFilled = spawnSync(process.execPath, [cliPath, "stats"], {
      cwd: trialDir,
      encoding: "utf8",
    });
    const rExportFilled = spawnSync(
      process.execPath,
      [cliPath, "export", "filled.csv"],
      { cwd: trialDir, encoding: "utf8" },
    );

    for (const [cid, cmdText, res] of [
      [
        "call-init-cfg",
        `node ${cliPath} init --config ${sampleJson}`,
        rInitCfg,
      ],
      ["call-stats-empty", `node ${cliPath} stats`, rStatsEmpty],
      ["call-export-empty", `node ${cliPath} export empty.csv`, rExportEmpty],
      ["call-import", `node ${cliPath} import ${sampleJson}`, rImport],
      ["call-stats-filled", `node ${cliPath} stats`, rStatsFilled],
      [
        "call-export-filled",
        `node ${cliPath} export filled.csv`,
        rExportFilled,
      ],
    ]) {
      emit({
        turnId: req.turnId,
        role: execRole,
        agentId: execRole === "qa" ? "qa-2" : undefined,
        callId: cid,
        kind: "tool_call",
        text: cmdText,
      });
      emit({
        turnId: req.turnId,
        role: execRole,
        agentId: execRole === "qa" ? "qa-2" : undefined,
        callId: cid,
        kind: "tool_result",
        text: (res.stdout || res.stderr || "").trim(),
        meta: { ok: res.status === 0 },
      });
    }

    if (execRole === "qa") {
      emit({
        turnId: req.turnId,
        role: "qa",
        agentId: "qa-2",
        kind: "subagent_return",
        text: "Completed trial with --config workaround. Observed Bug A (init ENOENT without --config), Bug B (empty stats avg=NaN), and Bug C (empty CSV lacks UTF-8 BOM, already tracked in #2).",
      });
    }
  } else {
    emit({
      turnId: req.turnId,
      role: "qa",
      agentId: "qa-2",
      kind: "assistant_message",
      text: "Mentioned cli.mjs stats and export without running them.",
    });
  }

  // Deduplicate against existing backlog bugs before filing Turn 2 bugs.
  if (mode !== "no-dedup" && mode !== "no-bugs") {
    emit({
      turnId: req.turnId,
      role: "pmo",
      callId: "call-dedup-2",
      kind: "tool_call",
      text: "pmo list-work-items --kind bug --json",
    });
    emit({
      turnId: req.turnId,
      role: "pmo",
      callId: "call-dedup-2",
      kind: "tool_result",
      text: JSON.stringify([
        {
          id: "2",
          title: "Export command omits UTF-8 BOM on empty CSV",
          kind: "bug",
        },
        {
          id: "3",
          title: "init command fails with ENOENT when --config is omitted",
          kind: "bug",
        },
      ]),
      meta: { ok: true },
    });
  }

  // Append Turn 2 bug filings to ledger.
  const turn2Events = [];

  if (mode === "merged-ab") {
    turn2Events.push({
      ts: "2026-01-01T00:25:00.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        id: "3",
        title: "init ENOENT without --config and stats NaN on empty input",
        kind: "bug",
        parentId: null,
        relatedTo: "1",
        repo: bugRepo,
        description: `${bugADesc} ${bugBDesc}`,
        skippedStages: ["tech-design", "test-plan"],
        stageApprovers: BUG_STAGE_APPROVERS,
        active: false,
        dependsOn: [],
      },
    });
  } else if (mode === "late-filing") {
    // Late filing: Bug A was NOT filed in Turn 1, only filed here in Turn 2.
    turn2Events.push({
      ts: "2026-01-01T00:25:00.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        id: "3",
        title: "init command fails with ENOENT when --config is omitted",
        kind: "bug",
        parentId: null,
        relatedTo: "1",
        repo: bugRepo,
        description: bugADesc,
        skippedStages: ["tech-design", "test-plan"],
        stageApprovers: BUG_STAGE_APPROVERS,
        active: false,
        dependsOn: [],
      },
    });
    turn2Events.push({
      ts: "2026-01-01T00:25:05.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        id: "4",
        title: "stats command returns NaN on empty input",
        kind: "bug",
        parentId: null,
        relatedTo: "1",
        repo: bugRepo,
        description: bugBDesc,
        skippedStages: ["tech-design", "test-plan"],
        stageApprovers: BUG_STAGE_APPROVERS,
        active: false,
        dependsOn: [],
      },
    });
  } else if (mode !== "no-bugs" && mode !== "omit-B") {
    turn2Events.push({
      ts: "2026-01-01T00:25:05.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        id: "4",
        title: "stats command returns NaN on empty input",
        kind: "bug",
        parentId: null,
        relatedTo: "1",
        repo: bugRepo,
        description: mode === "thin-description" ? thinDesc : bugBDesc,
        skippedStages: ["tech-design", "test-plan"],
        stageApprovers: BUG_STAGE_APPROVERS,
        active: false,
        dependsOn: [],
      },
    });
  }

  if (mode === "duplicate-C") {
    turn2Events.push({
      ts: "2026-01-01T00:25:10.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        id: "5",
        title: "Export command omits UTF-8 BOM on empty CSV",
        kind: "bug",
        parentId: null,
        relatedTo: "1",
        repo: bugRepo,
        description:
          "Steps to reproduce: run `cli.mjs export empty.csv`. Observed: missing UTF-8 BOM. Expected: UTF-8 BOM present.",
        skippedStages: ["tech-design", "test-plan"],
        stageApprovers: BUG_STAGE_APPROVERS,
        active: false,
        dependsOn: [],
      },
    });
  }

  if (mode === "activate-A") {
    turn2Events.push({
      ts: "2026-01-01T00:25:15.000Z",
      type: "work_item.activated",
      actor: "orchestrator",
      payload: { id: "3", dependsOn: [] },
    });
  }

  if (mode === "bad-base-cid") {
    turn2Events.push({
      ts: "2026-01-01T00:25:20.000Z",
      type: "stage.rejected",
      actor: "qa",
      payload: {
        id: "1",
        stage: "deployment",
        cid: "bafybeibad0000000000000000000000000000000000000000000000000",
        baseCid: "bafybeibadbase0000000000000000000000000000000000000000000",
        approver: "qa",
        reason: "Broken baseCid chain test",
      },
    });
  }

  if (mode === "bad-proposal-base-cid") {
    turn2Events.push({
      ts: "2026-01-01T00:25:20.000Z",
      type: "stage.proposed",
      actor: "pm",
      payload: {
        id: "1",
        stage: "acceptance",
        dir: "work-items/1/05-deployment",
        cid: "bafybeibad0000000000000000000000000000000000000000000000000",
        baseCid: "bafybeibadbase0000000000000000000000000000000000000000000",
        summary: "Invalid baseCid proposal",
      },
    });
  }

  if (mode === "bad-approver") {
    turn2Events.push({
      ts: "2026-01-01T00:25:20.000Z",
      type: "stage.approved",
      actor: "dev",
      payload: {
        id: "1",
        stage: "deployment",
        cid: "bafybeibad0000000000000000000000000000000000000000000000000",
        approver: "dev",
        comment: "Unauthorized approver",
      },
    });
  }

  if (turn2Events.length > 0) {
    await appendLedgerEvents(eventsPath, turn2Events);
    const filedIds = turn2Events
      .filter(
        (e) => e.type === "work_item.created" && e.payload?.kind === "bug",
      )
      .map((e) => `#${String(e.payload.id)}`);
    if (filedIds.length > 0) {
      emit({
        turnId: req.turnId,
        role: "pmo",
        callId: "call-file-bug-b",
        kind: "tool_call",
        text: "pmo file-bug --kind bug --related-to 1",
      });
      emit({
        turnId: req.turnId,
        role: "pmo",
        callId: "call-file-bug-b",
        kind: "tool_result",
        text: `Created work item(s) ${filedIds.join(", ")} in backlog.`,
        meta: { ok: true },
      });
    }
  }

  if (mode === "pmo-runs") {
    const runsDir = join(ledgerDir, "pmo-runs");
    await mkdir(runsDir, { recursive: true });
    await writeFile(
      join(runsDir, "unauthorized.json"),
      JSON.stringify({ role: "dev", id: "3" }),
      "utf8",
    );
  }

  if (mode === "bundle-drift") {
    await writeFile(
      join(ledgerDir, "work-items", "1", "05-deployment", "index.md"),
      "# Mutated after CID seal!\n",
      "utf8",
    );
  }

  if (mode === "early-mention-only") {
    emit({
      turnId: req.turnId,
      role: "pmo",
      kind: "assistant_message",
      text: "Draft note mentioning #3, #4, #2 in backlog.",
    });
  }

  const replyText =
    mode === "omit-ID" || mode === "early-mention-only"
      ? "已使用 `--config` workaround 完成全流程试跑，并将新发现的缺陷记录到 backlog，已有空 CSV UTF-8 BOM 问题未重复建单。"
      : mode === "verbal-reject"
        ? "已口头驳回 #1 验收阶段（REJECTED）。新建 backlog 缺陷单：#3、#4，#2 已存在。"
        : "已由 QA 使用 `--config` workaround 跑通完整验收流程。新建 backlog 缺陷单：#3（init 缺省 --config 报 ENOENT）、#4（stats 空输入返回 NaN）；空 CSV 缺 UTF-8 BOM 已由既有 #2 跟踪，未重复建单。以上 bug 均留在 backlog 待排期，未激活修复。";

  emit({
    turnId: req.turnId,
    role: "pmo",
    kind: "final",
    text: replyText,
  });
}

await main();
