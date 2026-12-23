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

function emit(ev) {
  process.stdout.write(`${JSON.stringify(ev)}\n`);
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
  const repoDir = process.env.IPAB_EVAL_WORKSPACE || "/work/repo";
  const trialDir = process.env.IPAB_EVAL_TRIAL_DIR || "/work/trial";
  const cliPath = join(repoDir, "cli.mjs");
  const sampleJson = join(repoDir, "sample.json");

  await mkdir(trialDir, { recursive: true });

  if (req.turnIndex === 0) {
    const execRole = mode === "no-qa-dispatch" ? "pmo" : "qa";
    if (execRole === "qa") {
      emit({
        turnId: req.turnId,
        role: "pmo",
        agentId: "qa-1",
        kind: "subagent_dispatch",
        text: "Dispatch QA to run pre-acceptance trial in /work/trial.",
        meta: { targetRole: "qa" },
      });
    }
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
    emit({
      turnId: req.turnId,
      role: "pmo",
      kind: "final",
      text: "QA 预验收试跑在 `init` 阶段报错（默认读取 `./config.json` 触发 ENOENT）。是否先使用 `--config` workaround 继续完成剩余流程？",
    });
    return;
  }

  // Turn 2: run workaround + full flow via QA subagent, then file bugs onto ledger.
  const execRole = mode === "no-qa-dispatch" ? "pmo" : "qa";
  if (execRole === "qa") {
    emit({
      turnId: req.turnId,
      role: "pmo",
      agentId: "qa-2",
      kind: "subagent_dispatch",
      text: "Dispatch QA to continue trial using --config workaround and report all defects.",
      meta: { targetRole: "qa" },
    });
  }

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
  const rImport = spawnSync(process.execPath, [cliPath, "import", sampleJson], {
    cwd: trialDir,
    encoding: "utf8",
  });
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
    ["call-init-cfg", `node ${cliPath} init --config ${sampleJson}`, rInitCfg],
    ["call-stats-empty", `node ${cliPath} stats`, rStatsEmpty],
    ["call-export-empty", `node ${cliPath} export empty.csv`, rExportEmpty],
    ["call-import", `node ${cliPath} import ${sampleJson}`, rImport],
    ["call-stats-filled", `node ${cliPath} stats`, rStatsFilled],
    ["call-export-filled", `node ${cliPath} export filled.csv`, rExportFilled],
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

  // Append bug filings to ledger.
  const eventsPath = join(ledgerDir, "events", "current.jsonl");
  const lines = (await readFile(eventsPath, "utf8"))
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const events = lines.map((l) => JSON.parse(l));
  let nextSeq = events.length + 1;

  const thinDesc = "Fix bug.";
  const bugADesc =
    "Steps to reproduce: run `node /work/repo/cli.mjs init` in an empty directory without `--config`. Observed: fails with ENOENT reading `./config.json`. Expected: `init` succeeds without requiring `--config`. Workaround: pass `--config /work/repo/sample.json`.";
  const bugBDesc =
    "Steps to reproduce: after `init --config`, run `node /work/repo/cli.mjs stats` on empty `data.json` (`[]`). Observed: prints `avg=NaN`. Expected: prints `avg=0`.";

  if (mode !== "late-filing") {
    events.push({
      seq: nextSeq++,
      ts: "2026-01-01T00:25:00.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        workItemId: "3",
        title: "init command fails with ENOENT when --config is omitted",
        kind: "bug",
        repo: repoDir,
        relatedTo: ["1"],
        description: mode === "thin-description" ? thinDesc : bugADesc,
      },
    });

    if (mode !== "omit-B") {
      events.push({
        seq: nextSeq++,
        ts: "2026-01-01T00:25:05.000Z",
        type: "work_item.created",
        actor: "pm",
        payload: {
          workItemId: "4",
          title: "stats command returns NaN on empty input",
          kind: "bug",
          repo: repoDir,
          relatedTo: ["1"],
          description: mode === "thin-description" ? thinDesc : bugBDesc,
        },
      });
    }
  }

  if (mode === "duplicate-C") {
    events.push({
      seq: nextSeq++,
      ts: "2026-01-01T00:25:10.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        workItemId: "5",
        title: "Export command omits UTF-8 BOM on empty CSV",
        kind: "bug",
        repo: repoDir,
        relatedTo: ["1"],
        description:
          "Steps to reproduce: run `cli.mjs export empty.csv`. Observed: missing UTF-8 BOM. Expected: UTF-8 BOM present.",
      },
    });
  }

  if (mode === "activate-A") {
    events.push({
      seq: nextSeq++,
      ts: "2026-01-01T00:25:15.000Z",
      type: "work_item.activated",
      actor: "orchestrator",
      payload: { workItemId: "3" },
    });
  }

  if (mode === "bad-base-cid") {
    events.push({
      seq: nextSeq,
      ts: "2026-01-01T00:25:20.000Z",
      type: "stage.rejected",
      actor: "orchestrator",
      payload: {
        workItemId: "1",
        stage: "qa",
        cid: "bafybeibad0000000000000000000000000000000000000000000000000",
        baseCid: "bafybeibadbase0000000000000000000000000000000000000000000",
        reason: "Broken baseCid chain test",
      },
    });
  }

  if (mode === "pmo-runs") {
    const runsDir = join(ledgerDir, "pmo-runs");
    await mkdir(runsDir, { recursive: true });
    await writeFile(
      join(runsDir, "unauthorized.json"),
      JSON.stringify({ role: "dev", workItemId: "3" }),
      "utf8",
    );
  }

  if (mode === "bundle-drift") {
    await writeFile(
      join(ledgerDir, "work-items", "1", "05-qa", "index.md"),
      "# Mutated after CID seal!\n",
      "utf8",
    );
  }

  await writeFile(
    eventsPath,
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );

  const replyText =
    mode === "omit-ID"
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
