import { spawnSync } from "node:child_process";
import type { DoctorCheck, DoctorReport } from "./types.js";

export interface DoctorCommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type DoctorCommandRunner = (
  command: string,
  args: readonly string[],
) => DoctorCommandResult;

export interface DoctorOptions {
  adapter: "copilot" | "mock";
  explicitAdapter?: boolean;
  nodeVersion?: string;
  env?: Readonly<Record<string, string | undefined>>;
  runCommand?: DoctorCommandRunner;
}

const DEFAULT_COMMAND_RUNNER: DoctorCommandRunner = (command, args) => {
  const res = spawnSync(command, args, {
    encoding: "utf8",
    shell: false,
    timeout: 10_000,
  });
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    ...(res.error ? { error: res.error } : {}),
  };
};

function parseNodeVersion(raw: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (!match) return null;
  return [
    Number.parseInt(match[1] ?? "0", 10),
    Number.parseInt(match[2] ?? "0", 10),
    Number.parseInt(match[3] ?? "0", 10),
  ];
}

function isNodeSupported(version: [number, number, number]): boolean {
  const [major, minor] = version;
  return major > 22 || (major === 22 && minor >= 20);
}

export function runDoctor(options: DoctorOptions): DoctorReport {
  const adapter = options.adapter;
  const nodeVersion = options.nodeVersion ?? process.version;
  const env = options.env ?? process.env;
  const runCommand = options.runCommand ?? DEFAULT_COMMAND_RUNNER;
  const checks: DoctorCheck[] = [];

  const parsedNode = parseNodeVersion(nodeVersion);
  if (parsedNode && isNodeSupported(parsedNode)) {
    checks.push({
      id: "node.version",
      label: "Node.js runtime",
      status: "pass",
      blocking: true,
      detail: `Node.js ${nodeVersion} satisfies >=22.20.0.`,
    });
  } else {
    checks.push({
      id: "node.version",
      label: "Node.js runtime",
      status: "fail",
      blocking: true,
      detail: `Node.js ${nodeVersion} does not satisfy >=22.20.0.`,
    });
  }

  const dockerCli = runCommand("docker", ["--version"]);
  const dockerCliOk = !dockerCli.error && dockerCli.status === 0;
  checks.push({
    id: "docker.cli",
    label: "Docker CLI",
    status: dockerCliOk ? "pass" : adapter === "copilot" ? "fail" : "warn",
    blocking: adapter === "copilot",
    detail: dockerCliOk
      ? dockerCli.stdout.trim() || "Docker CLI available."
      : "Docker CLI not found on PATH.",
  });

  if (dockerCliOk) {
    const dockerInfo = runCommand("docker", [
      "info",
      "--format",
      "{{.ServerVersion}}",
    ]);
    const daemonOk = !dockerInfo.error && dockerInfo.status === 0;
    checks.push({
      id: "docker.daemon",
      label: "Docker daemon",
      status: daemonOk ? "pass" : adapter === "copilot" ? "fail" : "warn",
      blocking: adapter === "copilot",
      detail: daemonOk
        ? `Docker daemon reachable (server ${dockerInfo.stdout.trim() || "unknown"}).`
        : "Docker daemon is not reachable. Start Docker Desktop / dockerd before running with --adapter copilot.",
    });
  } else {
    checks.push({
      id: "docker.daemon",
      label: "Docker daemon",
      status: adapter === "copilot" ? "fail" : "warn",
      blocking: adapter === "copilot",
      detail: "Skipped daemon check because Docker CLI is unavailable.",
    });
  }

  if (adapter === "copilot") {
    const authBlocking = options.explicitAdapter ?? true;
    const authEnvKeys = [
      "COPILOT_GITHUB_TOKEN",
      "GH_TOKEN",
      "GITHUB_TOKEN",
    ].filter((key) => Boolean(env[key] && env[key].trim().length > 0));
    if (authEnvKeys.length > 0) {
      checks.push({
        id: "copilot.auth",
        label: "Copilot authentication",
        status: "pass",
        blocking: authBlocking,
        detail: `Auth environment variable present (${authEnvKeys.join(", ")}); value redacted.`,
      });
    } else {
      const ghAuth = runCommand("gh", ["auth", "status"]);
      const ghOk = !ghAuth.error && ghAuth.status === 0;
      checks.push({
        id: "copilot.auth",
        label: "Copilot authentication",
        status: ghOk ? "pass" : authBlocking ? "fail" : "warn",
        blocking: authBlocking,
        detail: ghOk
          ? "Authenticated via GitHub CLI session (credentials redacted)."
          : "No COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN set and `gh auth status` failed.",
      });
    }
  } else {
    checks.push({
      id: "adapter.mock",
      label: "Mock adapter",
      status: "pass",
      blocking: false,
      detail:
        "Deterministic offline mock adapter selected; no external auth required.",
    });
  }

  const ok = checks.every((c) => !(c.blocking && c.status === "fail"));
  return {
    ok,
    adapter,
    checkedAt: new Date().toISOString(),
    checks,
  };
}

export function formatDoctorReportText(report: DoctorReport): string {
  const lines = [
    `ipab-eval doctor (adapter: ${report.adapter}) — ${report.ok ? "READY" : "BLOCKED"}`,
  ];
  for (const check of report.checks) {
    const tag =
      check.status === "pass"
        ? "PASS"
        : check.status === "warn"
          ? "WARN"
          : "FAIL";
    lines.push(`  [${tag}] ${check.label} (${check.id}): ${check.detail}`);
  }
  return lines.join("\n");
}
