#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { executeCompare } from "./compare/pack.js";
import {
  formatDoctorReportText,
  runDoctor,
  type DoctorCommandRunner,
} from "./doctor.js";
import {
  EvalError,
  EXIT_EXECUTION,
  EXIT_OK,
  EXIT_PREFLIGHT,
  EXIT_REGRESSION,
  EXIT_TIMEOUT,
  EXIT_USAGE,
} from "./errors.js";
import { collectEnvSecrets, redactText } from "./redact.js";
import type { DockerCommandExecutor } from "./run/docker.js";
import { executeRun } from "./run/driver.js";
import { executeScore } from "./score/host.js";

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  doctorCommandRunner?: DoctorCommandRunner;
  doctorNodeVersion?: string;
  dockerExecutor?: DockerCommandExecutor;
  env?: Readonly<Record<string, string | undefined>>;
}

const DEFAULT_IO: CliIo = {
  stdout: (line) => {
    process.stdout.write(`${line}\n`);
  },
  stderr: (line) => {
    process.stderr.write(`${line}\n`);
  },
};

const HELP_TEXT = `Usage:
  ipab-eval doctor [--adapter copilot|mock|all] [--json]
  ipab-eval run --image <dir> [--overlay <dir>...] --scenario <dir> [--adapter copilot|mock] [--out <dir>] [--json]
  ipab-eval score <run-snapshot-dir> --grader <grader-dir> [--out <dir>] [--json]
  ipab-eval compare <baseline-score-dir> <candidate-1> [<candidate-2>...] [--out <dir>] [--json]`;

function requireValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const val = argv[index + 1];
  if (!val || val.startsWith("--")) {
    throw new EvalError(
      "MISSING_FLAG_VALUE",
      `Flag ${flag} requires a value.`,
      EXIT_USAGE,
    );
  }
  return val;
}

function parseAdapter(raw: string): "copilot" | "mock" {
  if (raw === "copilot" || raw === "mock") return raw;
  throw new EvalError(
    "INVALID_ADAPTER",
    `Unsupported adapter "${raw}". Expected "copilot" or "mock".`,
    EXIT_USAGE,
  );
}

function parseDoctorAdapter(raw: string): "copilot" | "mock" | "all" {
  if (raw === "copilot" || raw === "mock" || raw === "all") return raw;
  throw new EvalError(
    "INVALID_ADAPTER",
    `Unsupported adapter "${raw}". Expected "copilot", "mock", or "all".`,
    EXIT_USAGE,
  );
}

function defaultOutDir(prefix: "runs" | "scores" | "compares"): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return resolve(prefix, `${stamp}-${randomBytes(3).toString("hex")}`);
}

export async function runCli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    io.stdout(HELP_TEXT);
    return EXIT_OK;
  }

  const jsonRequested = rest.includes("--json");

  try {
    if (command === "doctor") {
      let adapter: "copilot" | "mock" | "all" | undefined;
      let json = false;
      for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i];
        if (arg === "--adapter") {
          adapter = parseDoctorAdapter(requireValue(rest, i, "--adapter"));
          i += 1;
        } else if (arg === "--json") {
          json = true;
        } else {
          throw new EvalError(
            "UNKNOWN_FLAG",
            `Unknown argument: ${String(arg)}`,
            EXIT_USAGE,
          );
        }
      }
      const report = runDoctor({
        ...(adapter ? { adapter } : {}),
        ...(io.env ? { env: io.env } : {}),
        ...(io.doctorCommandRunner
          ? { runCommand: io.doctorCommandRunner }
          : {}),
        ...(io.doctorNodeVersion ? { nodeVersion: io.doctorNodeVersion } : {}),
      });
      const exitCode = report.ok ? EXIT_OK : EXIT_PREFLIGHT;
      io.stdout(
        json
          ? JSON.stringify({ command: "doctor", exitCode, ...report }, null, 2)
          : formatDoctorReportText(report),
      );
      return exitCode;
    }

    if (command === "run") {
      let imageDir: string | undefined;
      let scenarioDir: string | undefined;
      const overlayDirs: string[] = [];
      let adapter: "copilot" | "mock" = "copilot";
      let outDir: string | undefined;
      let json = false;

      for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i];
        if (arg === "--image") {
          imageDir = requireValue(rest, i, "--image");
          i += 1;
        } else if (arg === "--scenario") {
          scenarioDir = requireValue(rest, i, "--scenario");
          i += 1;
        } else if (arg === "--overlay") {
          overlayDirs.push(requireValue(rest, i, "--overlay"));
          i += 1;
        } else if (arg === "--adapter") {
          adapter = parseAdapter(requireValue(rest, i, "--adapter"));
          i += 1;
        } else if (arg === "--out") {
          outDir = requireValue(rest, i, "--out");
          i += 1;
        } else if (arg === "--json") {
          json = true;
        } else {
          throw new EvalError(
            "UNKNOWN_FLAG",
            `Unknown argument: ${String(arg)}`,
            EXIT_USAGE,
          );
        }
      }

      if (!imageDir || !scenarioDir) {
        throw new EvalError(
          "MISSING_REQUIRED_FLAGS",
          "run requires --image <dir> and --scenario <dir>.",
          EXIT_USAGE,
        );
      }

      const result = await executeRun({
        imageDir,
        overlayDirs,
        scenarioDir,
        adapter,
        outDir: outDir ?? defaultOutDir("runs"),
        ...(io.env ? { env: io.env } : {}),
        ...(io.doctorCommandRunner
          ? { doctorCommandRunner: io.doctorCommandRunner }
          : {}),
        ...(io.doctorNodeVersion
          ? { doctorNodeVersion: io.doctorNodeVersion }
          : {}),
        ...(io.dockerExecutor ? { dockerExecutor: io.dockerExecutor } : {}),
      });

      const exitCode =
        result.manifest.status === "timeout"
          ? EXIT_TIMEOUT
          : result.manifest.status !== "completed" ||
              result.manifest.exitCode !== 0 ||
              !result.manifest.captureComplete ||
              !result.manifest.cleanupVerified
            ? EXIT_EXECUTION
            : EXIT_OK;

      if (json) {
        io.stdout(
          JSON.stringify(
            { ok: exitCode === EXIT_OK, command: "run", exitCode, ...result },
            null,
            2,
          ),
        );
      } else {
        io.stdout(
          `Run Snapshot Bundle published: ${result.dir} (CID: ${result.cid}, status: ${result.manifest.status})`,
        );
      }
      return exitCode;
    }

    if (command === "score") {
      let runDir: string | undefined;
      let graderDir: string | undefined;
      let outDir: string | undefined;
      let json = false;

      for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i];
        if (!arg) continue;
        if (arg === "--grader") {
          graderDir = requireValue(rest, i, "--grader");
          i += 1;
        } else if (arg === "--out") {
          outDir = requireValue(rest, i, "--out");
          i += 1;
        } else if (arg === "--json") {
          json = true;
        } else if (arg.startsWith("--")) {
          throw new EvalError(
            "UNKNOWN_FLAG",
            `Unknown argument: ${arg}`,
            EXIT_USAGE,
          );
        } else if (!runDir) {
          runDir = arg;
        } else {
          throw new EvalError(
            "UNEXPECTED_ARG",
            `Unexpected positional argument: ${arg}`,
            EXIT_USAGE,
          );
        }
      }

      if (!runDir || !graderDir) {
        throw new EvalError(
          "MISSING_REQUIRED_FLAGS",
          "score requires <run-snapshot-dir> and --grader <grader-dir>.",
          EXIT_USAGE,
        );
      }

      const result = await executeScore({
        runDir,
        graderDir,
        outDir: outDir ?? defaultOutDir("scores"),
      });

      const exitCode =
        result.manifest.verdict === "PASS" ? EXIT_OK : EXIT_REGRESSION;
      if (json) {
        io.stdout(
          JSON.stringify(
            { ok: exitCode === EXIT_OK, command: "score", exitCode, ...result },
            null,
            2,
          ),
        );
      } else {
        io.stdout(
          `Score Bundle published: ${result.dir} (CID: ${result.cid}, verdict: ${result.manifest.verdict})`,
        );
      }
      return exitCode;
    }

    if (command === "compare") {
      const positionals: string[] = [];
      let outDir: string | undefined;
      let json = false;

      for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i];
        if (!arg) continue;
        if (arg === "--out") {
          outDir = requireValue(rest, i, "--out");
          i += 1;
        } else if (arg === "--json") {
          json = true;
        } else if (arg.startsWith("--")) {
          throw new EvalError(
            "UNKNOWN_FLAG",
            `Unknown argument: ${arg}`,
            EXIT_USAGE,
          );
        } else {
          positionals.push(arg);
        }
      }

      const [baselineDir, ...candidateDirs] = positionals;
      if (!baselineDir || candidateDirs.length === 0) {
        throw new EvalError(
          "MISSING_REQUIRED_ARGS",
          "compare requires <baseline-score-dir> and at least one <candidate-score-dir>.",
          EXIT_USAGE,
        );
      }

      const result = await executeCompare({
        baselineDir,
        candidateDirs,
        outDir: outDir ?? defaultOutDir("compares"),
        ...(io.env ? { env: io.env } : {}),
      });

      if (json) {
        io.stdout(
          JSON.stringify(
            {
              ok: result.exitCode === EXIT_OK,
              command: "compare",
              ...result,
            },
            null,
            2,
          ),
        );
      } else {
        io.stdout(
          `Compare Bundle published: ${result.dir} (CID: ${result.cid}, regressionGatePassed: ${String(result.manifest.regressionGatePassed)})`,
        );
      }
      return result.exitCode;
    }

    throw new EvalError(
      "UNKNOWN_COMMAND",
      `Unknown command "${command}". Run "ipab-eval --help" for usage.`,
      EXIT_USAGE,
    );
  } catch (error) {
    const envSecrets = collectEnvSecrets(io.env ?? process.env);
    if (error instanceof EvalError) {
      const safeMessage = redactText(error.message, envSecrets).text;
      if (jsonRequested) {
        io.stdout(
          JSON.stringify(
            {
              ok: false,
              command,
              exitCode: error.exitCode,
              error: {
                code: error.code,
                message: safeMessage,
                ...(error.details !== undefined
                  ? { details: error.details }
                  : {}),
              },
            },
            null,
            2,
          ),
        );
      }
      io.stderr(`[${error.code}] ${safeMessage}`);
      return error.exitCode;
    }
    const safeMessage = redactText(
      error instanceof Error ? error.message : String(error),
      envSecrets,
    ).text;
    if (jsonRequested) {
      io.stdout(
        JSON.stringify(
          {
            ok: false,
            command,
            exitCode: EXIT_EXECUTION,
            error: {
              code: "INTERNAL_ERROR",
              message: safeMessage,
            },
          },
          null,
          2,
        ),
      );
    }
    io.stderr(safeMessage);
    return EXIT_EXECUTION;
  }
}

/* c8 ignore start */
const isDirectMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("cli.mjs") ||
    process.argv[1].endsWith("cli.js") ||
    process.argv[1].endsWith("cli.ts") ||
    process.argv[1].endsWith("ipab-eval"));

if (isDirectMain) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
/* c8 ignore stop */
