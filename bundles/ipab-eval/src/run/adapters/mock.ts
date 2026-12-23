import { join } from "node:path";
import { normalizeSafeRelPath } from "../../archive.js";
import { EvalError, EXIT_EXECUTION } from "../../errors.js";
import { redactText } from "../../redact.js";
import {
  TranscriptEventSchema,
  type RunTelemetry,
  type TranscriptEvent,
} from "../../types.js";
import {
  buildCleanDockerEnv,
  buildDockerCreateArgs,
  cleanupContainer,
  defaultDockerExecutor,
  ensureDockerImage,
  freezeAndCaptureContainer,
  stageAndCopyInputsToContainer,
  type DockerCommandExecutor,
} from "../docker.js";
import type { AdapterRunInput, AdapterRunResult, RunAdapter } from "./types.js";

export interface MockAdapterOptions {
  executor?: DockerCommandExecutor;
  env?: Readonly<Record<string, string | undefined>>;
}

export class MockAdapter implements RunAdapter {
  readonly name = "mock" as const;
  private readonly executor: DockerCommandExecutor;
  private readonly env: Readonly<Record<string, string | undefined>>;

  constructor(options: MockAdapterOptions = {}) {
    this.executor = options.executor ?? defaultDockerExecutor;
    this.env = options.env ?? process.env;
  }

  async execute(input: AdapterRunInput): Promise<AdapterRunResult> {
    const startMs = Date.now();
    const totalDeadlineMs = startMs + input.scenario.data.timeoutSec * 1000;
    const cleanEnv = buildCleanDockerEnv(this.env);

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

    const ensured = ensureDockerImage(this.executor, {
      imageCid: input.image.cid,
      dockerfilePath,
      contextDir,
      ...(input.image.data.buildArgs
        ? { buildArgs: input.image.data.buildArgs }
        : {}),
      secrets: input.secrets,
      env: cleanEnv,
      timeoutMs: Math.max(10_000, totalDeadlineMs - Date.now()),
    });

    const containerName = `ipab-eval-${input.runId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}`;
    const createArgs = buildDockerCreateArgs({
      containerName,
      imageRef: ensured.imageDigest,
      workspaceDir: input.scenario.data.workspaceDir,
      network: "none",
      runId: input.runId,
    });

    const created = this.executor.exec(createArgs, {
      timeoutMs: 30_000,
      env: cleanEnv,
    });
    if (created.status !== 0) {
      throw new EvalError(
        "DOCKER_CREATE_FAILED",
        `Failed to create offline mock container: ${redactText(created.stderr || created.stdout, input.secrets).text}`,
        EXIT_EXECUTION,
      );
    }

    let status: "completed" | "failed" | "timeout" = "completed";
    let exitCode = 0;
    let completedTurns = 0;
    let failureReason: string | undefined;
    let redactionCount = 0;
    const transcript: TranscriptEvent[] = [];
    let toolCallsTotal = 0;
    let toolCallsFailed = 0;
    let seq = 1;
    let appliedOverlays: AdapterRunResult["appliedOverlays"];
    let captureComplete: boolean;
    let snapshotFiles: Map<string, Uint8Array>;

    try {
      const started = this.executor.exec(["start", containerName], {
        timeoutMs: 30_000,
        env: cleanEnv,
      });
      if (started.status !== 0) {
        throw new EvalError(
          "DOCKER_START_FAILED",
          `Failed to start offline mock container: ${redactText(started.stderr || started.stdout, input.secrets).text}`,
          EXIT_EXECUTION,
        );
      }

      appliedOverlays = await stageAndCopyInputsToContainer(this.executor, {
        containerName,
        workDir: input.workDir,
        scenario: input.scenario,
        overlays: input.overlays,
        includeMock: true,
        secrets: input.secrets,
        env: cleanEnv,
      });

      if (input.scenario.data.setupScript) {
        const remainingMs = Math.max(1_000, totalDeadlineMs - Date.now());
        const setupExec = this.executor.exec(
          ["exec", containerName, "node", "/opt/eval/harness/setup.mjs"],
          { timeoutMs: remainingMs, env: cleanEnv },
        );
        if (setupExec.timedOut) {
          status = "timeout";
          exitCode = 124;
          failureReason = "Scenario setup timed out inside container.";
        } else if (setupExec.status !== 0) {
          status = "failed";
          exitCode = setupExec.status ?? 1;
          failureReason = `Scenario setup failed inside container: ${redactText(setupExec.stderr || setupExec.stdout, input.secrets).text}`;
        }
      }

      if (status === "completed") {
        const freezeAfter =
          input.scenario.data.freezeAfterTurn ??
          input.scenario.data.turns.length;
        const activeTurns = input.scenario.data.turns.slice(0, freezeAfter);

        for (let idx = 0; idx < activeTurns.length; idx += 1) {
          const turn = activeTurns[idx];
          if (!turn) continue;
          const remainingTotalMs = totalDeadlineMs - Date.now();
          if (remainingTotalMs <= 0) {
            status = "timeout";
            exitCode = 124;
            failureReason = `Total run deadline exceeded before turn ${turn.id}.`;
            break;
          }
          const turnBudgetMs = Math.min(
            remainingTotalMs,
            (turn.timeoutSec ?? input.scenario.data.turnTimeoutSec) * 1000,
          );

          const promptRed = redactText(turn.prompt, input.secrets);
          redactionCount += promptRed.count;
          transcript.push({
            seq: seq++,
            ts: new Date().toISOString(),
            turnId: turn.id,
            role: "user",
            kind: "user_prompt",
            text: promptRed.text,
          });

          if (input.scenario.data.mockScript) {
            const payload = JSON.stringify({
              turnIndex: idx,
              turnId: turn.id,
              prompt: turn.prompt,
              runId: input.runId,
            });
            const turnRes = this.executor.exec(
              [
                "exec",
                "-i",
                containerName,
                "node",
                "/opt/eval/harness/mock.mjs",
              ],
              { timeoutMs: turnBudgetMs, env: cleanEnv, input: payload },
            );

            if (turnRes.timedOut) {
              status = "timeout";
              exitCode = 124;
              failureReason = `Mock turn ${turn.id} timed out.`;
              transcript.push({
                seq: seq++,
                ts: new Date().toISOString(),
                turnId: turn.id,
                role: "system",
                kind: "system",
                text: failureReason,
              });
              break;
            }

            let sawFinal = false;
            let malformedError: string | null = null;
            let postFinalError: string | null = null;

            for (const rawLine of turnRes.stdout.split(/\r?\n/)) {
              const trimmed = rawLine.trim();
              if (!trimmed) continue;
              if (sawFinal) {
                postFinalError = `Mock turn ${turn.id} emitted output after final event boundary.`;
                break;
              }
              try {
                const rawObj = JSON.parse(trimmed) as Record<string, unknown>;
                const parsed = TranscriptEventSchema.parse({
                  ...rawObj,
                  seq: seq++,
                  ts:
                    typeof rawObj.ts === "string"
                      ? rawObj.ts
                      : new Date().toISOString(),
                  turnId:
                    typeof rawObj.turnId === "string" ? rawObj.turnId : turn.id,
                });
                const red = redactText(parsed.text, input.secrets);
                redactionCount += red.count;
                transcript.push({ ...parsed, text: red.text });
                if (parsed.kind === "tool_call") toolCallsTotal += 1;
                if (
                  parsed.kind === "tool_result" &&
                  parsed.meta?.ok === false
                ) {
                  toolCallsFailed += 1;
                }
                if (parsed.kind === "final") {
                  sawFinal = true;
                }
              } catch (err) {
                const red = redactText(trimmed, input.secrets);
                redactionCount += red.count;
                transcript.push({
                  seq: seq++,
                  ts: new Date().toISOString(),
                  turnId: turn.id,
                  role: "system",
                  kind: "system",
                  text: `[malformed-event] ${red.text}`,
                });
                malformedError = `Mock turn ${turn.id} emitted malformed transcript JSONL: ${err instanceof Error ? err.message : String(err)}`;
                break;
              }
            }

            if (
              turnRes.status !== 0 ||
              malformedError !== null ||
              postFinalError !== null ||
              !sawFinal
            ) {
              status = "failed";
              exitCode = turnRes.status !== 0 ? (turnRes.status ?? 1) : 4;
              failureReason =
                turnRes.status !== 0
                  ? `Mock turn ${turn.id} exited with code ${String(exitCode)}: ${redactText(turnRes.stderr, input.secrets).text}`
                  : (malformedError ??
                    postFinalError ??
                    `Mock turn ${turn.id} produced no structured final event.`);
              break;
            }
          } else {
            transcript.push({
              seq: seq++,
              ts: new Date().toISOString(),
              turnId: turn.id,
              role: "pmo",
              kind: "final",
              text: `[mock] Completed turn ${turn.id}.`,
            });
          }
          completedTurns += 1;
        }
      }

      const frozen = await freezeAndCaptureContainer(this.executor, {
        containerName,
        workDir: input.workDir,
        workspaceDir: input.scenario.data.workspaceDir,
        snapshotPaths: input.scenario.data.snapshotPaths,
        secrets: input.secrets,
        env: cleanEnv,
      });
      redactionCount += frozen.redactionCount;
      captureComplete = frozen.captureComplete;
      snapshotFiles = frozen.snapshotFiles;
      if (!captureComplete && status === "completed") {
        status = "failed";
        exitCode = 4;
        failureReason = frozen.errors.join("; ");
      }
    } finally {
      const cleaned = cleanupContainer(this.executor, containerName, cleanEnv);
      if (!cleaned) {
        status = "failed";
        exitCode = exitCode === 0 ? 4 : exitCode;
        failureReason = failureReason
          ? `${failureReason}; Container ${containerName} cleanup failed (run: docker rm -f -v ${containerName})`
          : `Container ${containerName} cleanup failed (run: docker rm -f -v ${containerName})`;
      }
    }

    const telemetry: RunTelemetry = {
      turns_total: completedTurns,
      tool_calls_total: toolCallsTotal,
      tool_calls_failed: toolCallsFailed,
      input_tokens: null,
      output_tokens: null,
      cache_read_tokens: null,
      billing_units: null,
      wall_clock_minutes: Number(((Date.now() - startMs) / 60_000).toFixed(4)),
    };

    return {
      status,
      exitCode,
      completedTurns,
      imageDigest: ensured.imageDigest,
      digestKind: ensured.digestKind,
      captureComplete,
      cleanupVerified: !failureReason?.includes("cleanup failed"),
      ...(failureReason ? { failureReason } : {}),
      appliedOverlays,
      transcript,
      snapshotFiles,
      telemetry,
      redactionCount,
    };
  }
}
