#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const harness = (process.argv[2] || "").trim().toLowerCase();
if (!["copilot", "codex", "claude"].includes(harness)) {
  console.error(
    `Unknown builtin adapter "${harness}". Supported: copilot, codex, claude.`,
  );
  process.exit(2);
}

let raw = "";
for await (const chunk of process.stdin) {
  raw += chunk;
}
if (!raw.trim()) {
  console.error("adapter-exec expected a JSON dispatch packet on stdin.");
  process.exit(2);
}

const pkt = JSON.parse(raw);
const directiveBlock =
  Array.isArray(pkt.pendingDirectives) && pkt.pendingDirectives.length > 0
    ? [
        "### Human Steering Directives (MUST follow and pass --ack-directives)",
        ...pkt.pendingDirectives.map(
          (d) => `- [seq=${d.seq} ${d.id}] ${d.text}`,
        ),
        `Pass \`--ack-directives ${pkt.pendingDirectives[pkt.pendingDirectives.length - 1].seq}\` when proposing/approving/rejecting.`,
      ].join("\n")
    : "";

const towerBlock =
  Array.isArray(pkt.towerSummary) && pkt.towerSummary.length > 0
    ? [
        "### Work Item Consensus Tower Roadmap (check active vs skipped stages)",
        ...pkt.towerSummary.map(
          (s) =>
            `- ${s.stage}: ${s.skipped ? "SKIPPED" : s.status} (proposer=${s.proposer}, approvers=[${(s.approvers || []).join(",") || "none"}])`,
        ),
      ].join("\n")
    : "";

const prompt = [
  `You are the "${pkt.role}" subagent for PMO Work Item #${pkt.workItemId} (${pkt.workItemTitle || ""}).`,
  `1. First read your role skill file: ${pkt.skillPath}`,
  `2. Use ONLY your role CLI: ${pkt.cliPath} with --ledger "${pkt.ledgerDir}"`,
  `3. Target repo: ${pkt.repoDir}`,
  `4. Role context note: ${pkt.contextPath} (manage via read-context / prepare-draft -> commit-context).`,
  `5. Required action: ${pkt.action} stage "${pkt.stage}"${pkt.cid ? ` (cid=${pkt.cid})` : ""}.`,
  towerBlock,
  pkt.rejectionReason
    ? `Previous rejection reason to address: ${pkt.rejectionReason}`
    : "",
  directiveBlock,
  "Record the resulting transition on the ledger via your role CLI before finishing, and commit/clean up your temporary draftDir.",
]
  .filter(Boolean)
  .join("\n\n");

let bin;
let args;
let useStdin = false;
if (harness === "copilot") {
  bin = "copilot";
  args = ["--allow-all-tools", "--allow-all-paths", "--no-ask-user"];
  if (pkt.model) args.push("--model", pkt.model);
  useStdin = true;
} else if (harness === "codex") {
  bin = "codex";
  args = ["exec"];
  if (pkt.model) args.push("--model", pkt.model);
  args.push(prompt);
} else {
  bin = "claude";
  args = ["-p", prompt];
  if (pkt.model) args.push("--model", pkt.model);
}

const res = spawnSync(bin, args, {
  cwd: pkt.repoDir || process.cwd(),
  input: useStdin ? prompt : undefined,
  stdio: useStdin ? ["pipe", "inherit", "inherit"] : "inherit",
  shell: harness !== "copilot" && process.platform === "win32",
});

if (res.error) {
  console.error(
    `Failed to launch builtin "${harness}" CLI ("${bin}"): ${res.error.message}. Verify "${bin}" is installed and on PATH, or override adapters.${harness} in ~/.pmo/config.json.`,
  );
  process.exit(127);
}
process.exit(res.status ?? 1);
