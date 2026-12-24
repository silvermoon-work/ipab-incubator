import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import {
  collectEnvSecrets,
  redactText,
  SENSITIVE_ENV_VAR_NAMES,
} from "./redact.js";
import type { DoctorCheck, DoctorReport } from "./types.js";

export interface DoctorCommandResult {
  status: number | null;
  stdout: string;
  stderr: string | null;
  error?: Error;
}

export type DoctorCommandRunner = (
  command: string,
  args: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
) => DoctorCommandResult;

export interface ResolvedCopilotAuthToken {
  envVar: "IPAB_EVAL_GH_TOKEN" | "GH_TOKEN";
  value: string;
}

export function resolveCopilotAuthToken(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ResolvedCopilotAuthToken | null {
  const dedicated = env.IPAB_EVAL_GH_TOKEN?.trim();
  if (dedicated) {
    return { envVar: "IPAB_EVAL_GH_TOKEN", value: dedicated };
  }
  const fallback = env.GH_TOKEN?.trim();
  if (fallback) {
    return { envVar: "GH_TOKEN", value: fallback };
  }
  return null;
}

export interface DoctorOptions {
  adapter?: "copilot" | "mock" | "all";
  nodeVersion?: string;
  expectedNodeVersion?: string;
  env?: Readonly<Record<string, string | undefined>>;
  runCommand?: DoctorCommandRunner;
}

function buildCleanDockerEnv(
  baseEnv: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  const allow = [
    "PATH",
    "Path",
    "SYSTEMROOT",
    "SystemRoot",
    "COMSPEC",
    "ComSpec",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOME",
  ];
  for (const key of allow) {
    const val = baseEnv[key];
    if (val !== undefined) clean[key] = val;
  }
  return clean;
}

const DEFAULT_COMMAND_RUNNER: DoctorCommandRunner = (command, args, env) => {
  const res = spawnSync(command, args, {
    encoding: "utf8",
    shell: false,
    timeout: 10_000,
    ...(env ? { env } : {}),
  });
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    ...(res.error ? { error: res.error } : {}),
  };
};

export function readPinnedNodeVersion(cwd = process.cwd()): string | null {
  // Both src/doctor.ts and the bundled dist/cli.mjs are one level below
  // the package root. Standalone installs do not have the workspace layout.
  const packageRoot = fileURLToPath(new URL("../", import.meta.url));
  const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
  const caller = relative(repoRoot, cwd);
  if (
    relative(repoRoot, packageRoot) !== join("bundles", "ipab-eval") ||
    !existsSync(join(repoRoot, "pnpm-workspace.yaml")) ||
    isAbsolute(caller) ||
    caller === ".." ||
    caller.startsWith(`..${sep}`)
  ) {
    return null;
  }

  const pin = join(repoRoot, ".node-version");
  return existsSync(pin)
    ? normalizeNodeVersion(readFileSync(pin, "utf8")) || null
    : null;
}

function normalizeNodeVersion(raw: string): string {
  return raw.trim().replace(/^v/, "");
}

function parseNodeVersion(raw: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (!match) return null;
  return [
    Number.parseInt(match[1] ?? "0", 10),
    Number.parseInt(match[2] ?? "0", 10),
    Number.parseInt(match[3] ?? "0", 10),
  ];
}

function dockerProbeFailure(
  probe: DoctorCommandResult,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const { error } = probe;
  const timedOut =
    (error && "code" in error && error.code === "ETIMEDOUT") ||
    error?.name === "TimeoutError" ||
    error?.message.includes("ETIMEDOUT");
  const authTokens = SENSITIVE_ENV_VAR_NAMES.map(
    (key) => env[key]?.trim() ?? "",
  ).filter(Boolean);
  const stderr = stripVTControlCharacters(probe.stderr ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, (char) => (/\s/.test(char) ? char : ""))
    .replace(
      /(\b(?:Proxy-)?Authorization[ \t]*:\s*(?:Basic|Bearer)\s+)[A-Za-z0-9._~+/-]+=*/gi,
      "$1[REDACTED]",
    );
  const { text } = redactText(stderr, [
    ...collectEnvSecrets(env),
    ...authTokens,
  ]);
  const diagnostic = text.replace(/\s+/g, " ").trim();
  const safeDiagnostic =
    diagnostic.replaceAll("[REDACTED]", "").trim() &&
    !authTokens.some((token) => token.length < 6 && diagnostic.includes(token))
      ? diagnostic
      : "";
  const detail = timedOut
    ? "Read-only Docker probe timed out. Retry after Docker responds."
    : !error &&
        /\b(?:permission denied|access (?:is )?denied)\b/i.test(safeDiagnostic)
      ? "Read-only Docker probe failed: access denied. Check Docker group or Desktop access."
      : "Read-only Docker probe failed.";
  const excerpt =
    safeDiagnostic.length > 300
      ? `${safeDiagnostic.slice(0, 300)}...`
      : safeDiagnostic;
  return excerpt ? `${detail} Docker stderr: ${excerpt}` : detail;
}

export function runDoctor(options: DoctorOptions = {}): DoctorReport {
  const mode = options.adapter ?? "all";
  const nodeVersion = normalizeNodeVersion(
    options.nodeVersion ?? process.versions.node,
  );
  const pinnedNode =
    options.expectedNodeVersion !== undefined
      ? normalizeNodeVersion(options.expectedNodeVersion)
      : readPinnedNodeVersion();
  const env = options.env ?? process.env;
  const runCommand = options.runCommand ?? DEFAULT_COMMAND_RUNNER;
  const cleanDockerEnv = buildCleanDockerEnv(env);
  const checks: DoctorCheck[] = [];

  const parsed = parseNodeVersion(nodeVersion);
  const meetsMinimum =
    parsed !== null &&
    (parsed[0] > 24 || (parsed[0] === 24 && parsed[1] >= 14));
  if (!meetsMinimum) {
    checks.push({
      id: "node.version",
      label: "Node.js runtime",
      status: "fail",
      blocking: true,
      detail: `Node.js v${nodeVersion} does not satisfy >=24.14.0${pinnedNode ? ` (pinned .node-version: ${pinnedNode})` : ""}.`,
    });
  } else if (pinnedNode && nodeVersion !== pinnedNode) {
    checks.push({
      id: "node.version",
      label: "Node.js runtime",
      status: "fail",
      blocking: true,
      detail: `Node.js v${nodeVersion} does not match pinned .node-version (${pinnedNode}). Switch to Node v${pinnedNode}.`,
    });
  } else {
    checks.push({
      id: "node.version",
      label: "Node.js runtime",
      status: "pass",
      blocking: true,
      detail: pinnedNode
        ? `Node.js v${nodeVersion} matches pinned .node-version (${pinnedNode}).`
        : `Node.js v${nodeVersion} satisfies >=24.14.0.`,
    });
  }

  // Reject implicit remote DOCKER_HOST / DOCKER_CONTEXT overrides.
  const remoteHost = env.DOCKER_HOST?.trim();
  const remoteContext = env.DOCKER_CONTEXT?.trim();
  const isRemoteHost =
    Boolean(remoteHost) && !/^(unix:\/\/|npipe:\/\/)/i.test(remoteHost ?? "");
  if (isRemoteHost || (remoteContext && remoteContext !== "default")) {
    checks.push({
      id: "docker.local",
      label: "Docker local endpoint",
      status: "fail",
      blocking: true,
      detail:
        "Implicit remote DOCKER_HOST or non-default DOCKER_CONTEXT is unsupported; use local Docker daemon.",
    });
  }

  // Both mock and copilot require local Linux Docker + read-only permission probe.
  const dockerCli = runCommand("docker", ["--version"], cleanDockerEnv);
  const dockerCliOk = !dockerCli.error && dockerCli.status === 0;
  checks.push({
    id: "docker.cli",
    label: "Docker CLI",
    status: dockerCliOk ? "pass" : "fail",
    blocking: true,
    detail: dockerCliOk
      ? dockerCli.stdout.trim() || "Docker CLI available."
      : "Docker CLI not found on PATH. Install Docker to run sandboxed evaluations.",
  });

  let linuxDaemonOk = false;
  if (dockerCliOk) {
    const dockerVer = runCommand(
      "docker",
      ["version", "--format", "{{.Server.Os}}|{{.Server.Version}}"],
      cleanDockerEnv,
    );
    const timedOut =
      dockerVer.error?.message.includes("ETIMEDOUT") ||
      dockerVer.error?.name === "TimeoutError";
    if (!dockerVer.error && dockerVer.status === 0) {
      const [serverOs = "", serverVer = ""] = dockerVer.stdout
        .trim()
        .split("|");
      const isLinux = serverOs.toLowerCase() === "linux";
      linuxDaemonOk = isLinux;
      checks.push({
        id: "docker.daemon",
        label: "Docker Linux daemon",
        status: isLinux ? "pass" : "fail",
        blocking: true,
        detail: isLinux
          ? `Local Linux Docker daemon reachable (server ${serverVer || "unknown"}).`
          : `Docker server OS is "${serverOs || "unknown"}", expected "linux". Switch to Linux containers.`,
      });
    } else {
      checks.push({
        id: "docker.daemon",
        label: "Docker Linux daemon",
        status: "fail",
        blocking: true,
        detail: timedOut
          ? "Docker daemon check timed out. Retry after Docker finishes starting."
          : "Docker daemon is not reachable. Start Docker Desktop or dockerd.",
      });
    }
  } else {
    checks.push({
      id: "docker.daemon",
      label: "Docker Linux daemon",
      status: "fail",
      blocking: true,
      detail: "Skipped daemon check because Docker CLI is unavailable.",
    });
  }

  if (linuxDaemonOk) {
    const psProbe = runCommand(
      "docker",
      ["ps", "--quiet", "-n", "1"],
      cleanDockerEnv,
    );
    const psOk = !psProbe.error && psProbe.status === 0;
    checks.push({
      id: "docker.permission",
      label: "Docker read-only permission",
      status: psOk ? "pass" : "fail",
      blocking: true,
      detail: psOk
        ? "Read-only Docker probe succeeded (note: does not guarantee container create permission)."
        : dockerProbeFailure(psProbe, env),
    });
  } else {
    checks.push({
      id: "docker.permission",
      label: "Docker read-only permission",
      status: "fail",
      blocking: true,
      detail:
        "Skipped permission probe because Linux Docker daemon is unavailable.",
    });
  }

  if (mode === "mock" || mode === "all") {
    checks.push({
      id: "adapter.mock",
      label: "Mock adapter",
      status: "pass",
      blocking: false,
      detail:
        "Offline Docker-sandboxed mock adapter available; no Copilot auth token required.",
    });
  }
  if (mode === "copilot" || mode === "all") {
    const resolvedToken = resolveCopilotAuthToken(env);
    const authBlocking = mode === "copilot";
    const detail = resolvedToken
      ? resolvedToken.envVar === "IPAB_EVAL_GH_TOKEN"
        ? "IPAB_EVAL_GH_TOKEN environment variable is set (value redacted; isolated from host Copilot CLI)."
        : "GH_TOKEN environment variable is set (value redacted; consider IPAB_EVAL_GH_TOKEN to isolate from host Copilot CLI)."
      : authBlocking
        ? "Copilot auth token is required for --adapter copilot. Set IPAB_EVAL_GH_TOKEN (recommended, isolated from host Copilot CLI) or GH_TOKEN, or use --adapter mock."
        : "Neither IPAB_EVAL_GH_TOKEN nor GH_TOKEN is set; copilot runs are unavailable (set IPAB_EVAL_GH_TOKEN to isolate from host Copilot CLI, or use --adapter mock for offline runs).";
    checks.push({
      id: "copilot.auth",
      label: "Copilot auth token",
      status: resolvedToken ? "pass" : authBlocking ? "fail" : "warn",
      blocking: authBlocking,
      detail,
    });
  }

  const ok = checks.every((c) => !(c.blocking && c.status === "fail"));
  return {
    ok,
    adapter: mode,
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
