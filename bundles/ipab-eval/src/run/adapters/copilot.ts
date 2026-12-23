import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { normalizeSafeRelPath } from "../../archive.js";
import { readSafeDirectoryFiles } from "../../bundle.js";
import { EvalError, EXIT_EXECUTION, EXIT_TIMEOUT } from "../../errors.js";
import { redactText } from "../../redact.js";
import type { TranscriptEvent } from "../../types.js";
import {
  buildDockerRunArgs,
  defaultDockerExecutor,
  ensureDockerImage,
  type DockerCommandExecutor,
} from "../docker.js";
import type { AdapterRunInput, AdapterRunResult, RunAdapter } from "./types.js";

export interface CopilotAdapterOptions {
  executor?: DockerCommandExecutor;
  env?: Readonly<Record<string, string | undefined>>;
}

export class CopilotAdapter implements RunAdapter {
  readonly name = "copilot" as const;
  private readonly executor: DockerCommandExecutor;
  private readonly env: Readonly<Record<string, string | undefined>>;

  constructor(options: CopilotAdapterOptions = {}) {
    this.executor = options.executor ?? defaultDockerExecutor;
    this.env = options.env ?? process.env;
  }

  async execute(input: AdapterRunInput): Promise<AdapterRunResult> {
    const startMs = Date.now();
    const dockerfilePath = join(
      input.image.dir,
      ...normalizeSafeRelPath(input.image.data.dockerfile).split("/"),
    );
    const contextDir =
      input.image.data.context === "."
        ? input.image.dir
        : join(
            input.image.dir,
            ...normalizeSafeRelPath(input.image.data.context).split("/"),
          );

    const imageTag = ensureDockerImage(this.executor, {
      imageCid: input.image.cid,
      dockerfilePath,
      contextDir,
      ...(input.image.data.buildArgs
        ? { buildArgs: input.image.data.buildArgs }
        : {}),
      secrets: input.secrets,
    });

    const containerName = `ipab-eval-${input.runId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}`;
    const overlayMounts = input.overlays.map((ov, idx) => ({
      hostDir: ov.dir,
      containerPath: `/eval/overlays/${String(idx).padStart(2, "0")}-${ov.data.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
    }));

    const containerEnv: Record<string, string> = {
      IPAB_EVAL_RUN_ID: input.runId,
      IPAB_EVAL_WORKSPACE: input.scenario.data.workspaceDir,
    };
    const token =
      this.env.COPILOT_GITHUB_TOKEN ??
      this.env.GH_TOKEN ??
      this.env.GITHUB_TOKEN;
    if (token) {
      containerEnv.COPILOT_GITHUB_TOKEN = token;
      containerEnv.GH_TOKEN = token;
    }

    const runArgs = buildDockerRunArgs({
      containerName,
      imageTag,
      workspaceDir: input.scenario.data.workspaceDir,
      network: input.scenario.data.network,
      overlayDirs: overlayMounts,
      envVars: containerEnv,
    });

    const started = this.executor.exec(runArgs, { timeoutMs: 30_000 });
    if (started.status !== 0) {
      const safeErr = redactText(
        started.stderr || started.stdout || "docker run failed",
        input.secrets,
      ).text;
      throw new EvalError(
        "DOCKER_RUN_FAILED",
        `Failed to start sandbox container: ${safeErr}`,
        EXIT_EXECUTION,
      );
    }

    const transcript: TranscriptEvent[] = [];
    let seq = 1;
    let redactionCount = 0;
    let toolCallsTotal = 0;
    let toolCallsFailed = 0;
    let status: "completed" | "failed" | "timeout" = "completed";

    try {
      // Copy scenario into container workspace.
      const cpScenario = this.executor.exec(
        [
          "cp",
          `${input.scenario.dir}/.`,
          `${containerName}:${input.scenario.data.workspaceDir}/`,
        ],
        { timeoutMs: 60_000 },
      );
      if (cpScenario.status !== 0) {
        throw new EvalError(
          "DOCKER_COPY_FAILED",
          `Failed to copy scenario into container: ${redactText(cpScenario.stderr, input.secrets).text}`,
          EXIT_EXECUTION,
        );
      }

      if (input.scenario.data.setupScript) {
        const setupExec = this.executor.exec(
          [
            "exec",
            containerName,
            "node",
            `${input.scenario.data.workspaceDir}/${normalizeSafeRelPath(input.scenario.data.setupScript)}`,
          ],
          { timeoutMs: input.scenario.data.timeoutSec * 1000 },
        );
        if (setupExec.timedOut) {
          throw new EvalError(
            "SCENARIO_SETUP_TIMEOUT",
            "Scenario setup timed out inside container.",
            EXIT_TIMEOUT,
          );
        }
        if (setupExec.status !== 0) {
          throw new EvalError(
            "SCENARIO_SETUP_FAILED",
            `Container setup failed: ${redactText(setupExec.stderr || setupExec.stdout, input.secrets).text}`,
            EXIT_EXECUTION,
          );
        }
      }

      for (const turn of input.scenario.data.turns) {
        const promptRed = redactText(turn.prompt, input.secrets);
        redactionCount += promptRed.count;
        transcript.push({
          seq: seq++,
          ts: new Date().toISOString(),
          turnId: turn.id,
          kind: "user_prompt",
          text: promptRed.text,
        });

        const turnTimeoutMs =
          (turn.timeoutSec ?? input.scenario.data.timeoutSec) * 1000;
        const turnRes = this.executor.exec(
          [
            "exec",
            containerName,
            "copilot",
            "-p",
            turn.prompt,
            "--allow-all-tools",
          ],
          { timeoutMs: turnTimeoutMs },
        );
        toolCallsTotal += 1;

        if (turnRes.timedOut) {
          status = "timeout";
          toolCallsFailed += 1;
          transcript.push({
            seq: seq++,
            ts: new Date().toISOString(),
            turnId: turn.id,
            kind: "system",
            text: `Turn ${turn.id} timed out.`,
          });
          break;
        }

        const outRed = redactText(
          turnRes.stdout || turnRes.stderr,
          input.secrets,
        );
        redactionCount += outRed.count;
        if (turnRes.status !== 0) {
          status = "failed";
          toolCallsFailed += 1;
        }
        transcript.push({
          seq: seq++,
          ts: new Date().toISOString(),
          turnId: turn.id,
          kind: "assistant_message",
          text: outRed.text,
        });
      }

      // Immediate post-turn freeze: stop container processes before copying snapshotPaths.
      this.executor.exec(["pause", containerName], { timeoutMs: 10_000 });

      const freezeDir = join(input.workDir, "freeze");
      await mkdir(freezeDir, { recursive: true });
      const snapshotFiles = new Map<string, Uint8Array>();

      for (const rawSnapPath of input.scenario.data.snapshotPaths) {
        const safeRel = normalizeSafeRelPath(rawSnapPath);
        const destDir = join(freezeDir, ...safeRel.split("/"));
        await mkdir(destDir, { recursive: true });
        const cpOut = this.executor.exec(
          [
            "cp",
            `${containerName}:${input.scenario.data.workspaceDir}/${safeRel}/.`,
            destDir,
          ],
          { timeoutMs: 60_000 },
        );
        if (cpOut.status === 0) {
          const files = await readSafeDirectoryFiles(destDir);
          for (const [childRel, bytes] of files.entries()) {
            snapshotFiles.set(`${safeRel}/${childRel}`, bytes);
          }
        }
      }

      return {
        status,
        transcript,
        snapshotFiles,
        telemetry: {
          turns_total: input.scenario.data.turns.length,
          tool_calls_total: toolCallsTotal,
          tool_calls_failed: toolCallsFailed,
          input_tokens: 0,
          output_tokens: 0,
          cache_read_tokens: 0,
          billing_units: 0,
          wall_clock_minutes: Number(
            ((Date.now() - startMs) / 60_000).toFixed(4),
          ),
        },
        redactionCount,
      };
    } finally {
      this.executor.exec(["rm", "-f", containerName], { timeoutMs: 15_000 });
    }
  }
}
