#!/usr/bin/env node
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_ADAPTER_NAMES,
  assertLedgerInitialized,
  computeNextAction,
  getEventsDir,
  getLatestSeq,
  getUserConfigPath,
  loadLedgerState,
  parseArgs,
  readEventsAfter,
  resolveAdapter,
  resolveLedgerDir,
} from "../lib/core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(__dirname, "..");

function printHelp() {
  console.log(`PMO Deterministic Runner (Concurrent Dual-Loop Execution Engine)

Usage:
  node bin/runner.mjs --ledger <path> --adapter <name-or-cmd> [options]

Adapter Resolution Order:
  1. ~/.pmo/config.json "adapters.<name>" (user override or custom alias)
  2. Builtin official adapters: ${BUILTIN_ADAPTER_NAMES.join(", ")}
  3. Raw shell command (executed directly)

Options:
  --ledger <path>          Project ledger directory (or --project <slug>)
  --repo <path>            Default target git repository path passed to adapter (PMO_REPO); overridden by each work item's own repo when set
  --adapter <val>          Adapter alias (${BUILTIN_ADAPTER_NAMES.join("|")}|custom) or shell command
                           (also falls back to PMO_ADAPTER env var)
  --concurrency <n>        Max concurrent work items running in parallel (default: 3)
  --watch                  Keep running while waiting on user gates, auto-resuming when events/ changes
  --max-steps <n>          Maximum dispatch steps before stopping (default: 50)
  --max-rejections <n>     Escalate after N rejections on a stage (default: 3)
  --dry-run                Print resolved adapter & next computed action without executing
  --json                   Print output and diagnostics as JSON
  -h, --help               Show this help message
`);
}

function buildTroubleshooting({
  adapterInfo,
  exitCode,
  spawnError,
  advanced,
  action,
}) {
  const hints = [];
  if (spawnError || exitCode === 127 || exitCode === 9009) {
    hints.push(
      `Adapter command failed to start (exit=${exitCode}${spawnError ? `, error=${spawnError}` : ""}). Verify the executable is installed and on PATH.`,
    );
  }
  if (adapterInfo.source === "user-config") {
    hints.push(
      `Adapter "${adapterInfo.requested}" came from user config (${adapterInfo.configPath} -> adapters.${adapterInfo.requested}). Check or fix that entry.`,
    );
  } else if (adapterInfo.source === "builtin") {
    hints.push(
      `Using builtin "${adapterInfo.requested}" adapter. You can override its command in ${adapterInfo.configPath} under "adapters.${adapterInfo.requested}".`,
    );
  } else {
    hints.push(
      `Adapter was executed as a raw shell command ("${adapterInfo.command}"). Check quoting, executable path, or register a named alias in ${adapterInfo.configPath}.`,
    );
  }
  if (exitCode === 0 && !advanced && action) {
    hints.push(
      `Adapter exited 0 without appending any ledger event for work item ${action.workItemId}. Ensure the "${action.role}" subagent called ${action.cliPath} to propose/approve/reject stage "${action.stage}".`,
    );
  }
  hints.push(
    `Run runner.mjs with --dry-run --json to inspect the resolved adapter and next dispatch packet.`,
  );
  return hints;
}

function countWorkItemEvents(events, workItemId) {
  let n = 0;
  for (const ev of events) {
    const id = ev.payload?.id ?? ev.payload?.workItemId ?? null;
    if (String(id) === String(workItemId)) n += 1;
  }
  return n;
}

function spawnAdapterAsync(adapterCmd, packet, childEnv) {
  return new Promise((resolveRun) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      resolveRun(res);
    };

    let child;
    try {
      child = spawn(adapterCmd, {
        shell: true,
        env: childEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      finish({ status: null, signal: null, error: err, stdout, stderr });
      return;
    }

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (err) => {
      finish({ status: null, signal: null, error: err, stdout, stderr });
    });
    child.on("close", (code, signal) => {
      finish({ status: code, signal, error: null, stdout, stderr });
    });

    try {
      child.stdin.end(JSON.stringify(packet));
    } catch {
      // ignore EPIPE if child exits immediately
    }
  });
}

function waitForLedgerChange(ledgerDir, prevSeq) {
  const eventsDir = getEventsDir(ledgerDir);
  return new Promise((resolveWait) => {
    let done = false;
    let watcher = null;
    let poller = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // ignore
        }
      }
      if (poller) clearInterval(poller);
      resolveWait();
    };
    const check = () => {
      try {
        if (getLatestSeq(ledgerDir) > prevSeq) finish();
      } catch {
        // retry on next tick
      }
    };
    try {
      watcher = watch(eventsDir, () => check());
    } catch {
      // rely on poller
    }
    poller = setInterval(check, 250);
  });
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  if (flags.help) {
    printHelp();
    return;
  }

  const ledgerDir = resolveLedgerDir(flags.ledger, flags.project);
  assertLedgerInitialized(ledgerDir);

  const defaultRepoDir = flags.repo
    ? resolve(String(flags.repo))
    : process.cwd();
  const rawAdapter =
    typeof flags.adapter === "string" && flags.adapter.trim()
      ? flags.adapter.trim()
      : (process.env.PMO_ADAPTER || "").trim();
  const dryRun = flags["dry-run"] === true;
  const watchMode = flags.watch === true;
  const concurrency = Math.max(
    1,
    flags.concurrency ? Number.parseInt(String(flags.concurrency), 10) || 3 : 3,
  );
  const maxSteps = flags["max-steps"]
    ? Number.parseInt(String(flags["max-steps"]), 10)
    : 50;
  const maxRejections = flags["max-rejections"]
    ? Number.parseInt(String(flags["max-rejections"]), 10)
    : 3;

  const adapterInfo =
    rawAdapter || !dryRun
      ? resolveAdapter(rawAdapter, { skillRoot })
      : {
          requested: null,
          command: null,
          source: "unset",
          configPath: getUserConfigPath(),
        };

  if (dryRun) {
    const state = loadLedgerState(ledgerDir);
    const action = computeNextAction(state, { ledgerDir, maxRejections });
    const summary = {
      status: action.kind,
      adapter: adapterInfo,
      concurrency,
      stepsExecuted: 0,
      maxConcurrentObserved: 0,
      action,
      history: [],
    };
    if (flags.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `RUNNER_DRY_RUN: kind=${action.kind} parallelizable=${action.parallelizable.length} adapter=${adapterInfo.requested || "(none)"} [${adapterInfo.source}]`,
      );
    }
    return;
  }

  const history = [];
  const active = new Map(); // workItemId -> Promise
  let stepCounter = 0;
  let maxConcurrentObserved = 0;
  let failureReport = null;

  while (true) {
    const stateNow = loadLedgerState(ledgerDir);
    const action = computeNextAction(stateNow, { ledgerDir, maxRejections });

    // Launch ready work items up to concurrency limit (unless paused/escalated/failed)
    if (
      !failureReport &&
      action.kind === "dispatch" &&
      stepCounter < maxSteps
    ) {
      const candidates = (action.parallelizable || [action]).filter(
        (cand) => !active.has(cand.workItemId),
      );
      for (const cand of candidates) {
        if (active.size >= concurrency || stepCounter >= maxSteps) break;
        stepCounter += 1;
        const step = stepCounter;
        const seqBefore = stateNow.latestSeq;
        const totalBefore = stateNow.eventCount;

        const itemRepoDir = cand.repo
          ? resolve(String(cand.repo))
          : defaultRepoDir;
        const packet = { step, ledgerDir, repoDir: itemRepoDir, ...cand };
        const childEnv = {
          ...process.env,
          PMO_LEDGER: ledgerDir,
          PMO_REPO: itemRepoDir,
          PMO_WORK_ITEM: String(cand.workItemId),
          PMO_STAGE: String(cand.stage),
          PMO_ROLE: String(cand.role),
          PMO_ACTION: String(cand.action),
          PMO_MODEL: String(cand.model || ""),
          PMO_SKILL_PATH: String(cand.skillPath || ""),
          PMO_CLI_PATH: String(cand.cliPath || ""),
          PMO_CONTEXT_PATH: String(cand.contextPath || ""),
        };

        const p = spawnAdapterAsync(adapterInfo.command, packet, childEnv).then(
          (run) => {
            active.delete(cand.workItemId);
            const newEvents = readEventsAfter(ledgerDir, seqBefore);
            const wiEventsDelta = countWorkItemEvents(
              newEvents,
              cand.workItemId,
            );
            const advanced = wiEventsDelta > 0;
            const spawnError = run.error ? run.error.message : null;
            const stepRecord = {
              step,
              workItemId: cand.workItemId,
              repoDir: itemRepoDir,
              stage: cand.stage,
              role: cand.role,
              action: cand.action,
              model: cand.model,
              exitCode: run.status,
              signal: run.signal || null,
              spawnError,
              eventsBefore: totalBefore,
              eventsAfter: totalBefore + newEvents.length,
              advanced,
            };
            history.push(stepRecord);

            if (
              (run.error || run.status !== 0 || !advanced) &&
              !failureReport
            ) {
              const reason = run.error
                ? `Adapter spawn error: ${run.error.message}`
                : run.status !== 0
                  ? `Adapter exited with code ${run.status}`
                  : "Adapter finished without recording any ledger transition event";
              failureReport = {
                status: "escalate",
                reason,
                adapter: adapterInfo,
                concurrency,
                maxConcurrentObserved,
                stepsExecuted: history.length,
                lastStep: stepRecord,
                stdoutTail: (run.stdout || "").trim().slice(-1000),
                stderrTail: (run.stderr || "").trim().slice(-1000),
                troubleshooting: buildTroubleshooting({
                  adapterInfo,
                  exitCode: run.status,
                  spawnError,
                  advanced,
                  action: cand,
                }),
                history,
              };
            }
          },
        );
        active.set(cand.workItemId, p);
        if (active.size > maxConcurrentObserved) {
          maxConcurrentObserved = active.size;
        }
      }
    }

    if (active.size > 0) {
      await Promise.race(active.values());
      continue;
    }

    // All in-flight children settled
    if (failureReport) {
      failureReport.maxConcurrentObserved = maxConcurrentObserved;
      failureReport.stepsExecuted = history.length;
      if (flags.json) {
        console.log(JSON.stringify(failureReport, null, 2));
      } else {
        console.error(
          [
            `RUNNER_ESCALATE: ${failureReport.reason}`,
            `  adapter:     ${adapterInfo.requested} (source=${adapterInfo.source})`,
            `  command:     ${adapterInfo.command}`,
            `  configPath:  ${adapterInfo.configPath}`,
            `  step:        wi=${failureReport.lastStep.workItemId} stage=${failureReport.lastStep.stage} role=${failureReport.lastStep.role} action=${failureReport.lastStep.action} exit=${failureReport.lastStep.exitCode}`,
            failureReport.stderrTail
              ? `  stderr:\n${failureReport.stderrTail}`
              : null,
            "  troubleshooting:",
            ...failureReport.troubleshooting.map((h) => `    - ${h}`),
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
      process.exitCode = 1;
      return;
    }

    const latestState = loadLedgerState(ledgerDir);
    const latestAction = computeNextAction(latestState, {
      ledgerDir,
      maxRejections,
    });

    if (
      watchMode &&
      latestAction.kind === "need-user" &&
      stepCounter < maxSteps
    ) {
      await waitForLedgerChange(ledgerDir, latestState.latestSeq);
      continue;
    }

    const status =
      latestAction.kind === "dispatch" && stepCounter >= maxSteps
        ? "max-steps-reached"
        : latestAction.kind;
    const summary = {
      status,
      adapter: adapterInfo,
      concurrency,
      maxConcurrentObserved,
      stepsExecuted: history.length,
      action: latestAction,
      history,
    };
    if (flags.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `RUNNER_STOPPED: status=${summary.status} steps=${summary.stepsExecuted} maxConcurrent=${maxConcurrentObserved} seq=${latestAction.latestSeq}`,
      );
    }
    return;
  }
}

main().catch((err) => {
  const { flags } = parseArgs(process.argv.slice(2));
  const payload = {
    status: "startup-error",
    error: err.message,
    configPath: getUserConfigPath(),
    troubleshooting: [
      `Verify --ledger points to an initialized PMO project and --adapter is a valid alias (${BUILTIN_ADAPTER_NAMES.join(", ")}), user config entry, or shell command.`,
      `Inspect ${getUserConfigPath()} if custom adapters or models are configured.`,
    ],
  };
  if (flags.json) {
    console.error(JSON.stringify(payload, null, 2));
  } else {
    console.error(`RUNNER_STARTUP_ERROR: ${payload.error}`);
    for (const h of payload.troubleshooting) console.error(`  - ${h}`);
  }
  process.exit(1);
});
