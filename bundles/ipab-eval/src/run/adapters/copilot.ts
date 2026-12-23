import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { normalizeSafeRelPath } from "../../archive.js";
import { resolveCopilotAuthToken } from "../../doctor.js";
import { EvalError, EXIT_EXECUTION } from "../../errors.js";
import { redactText } from "../../redact.js";
import type { TranscriptEvent, TranscriptRole } from "../../types.js";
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

export interface CopilotAdapterOptions {
  executor?: DockerCommandExecutor;
  env?: Readonly<Record<string, string | undefined>>;
}

function resolveRoleFromDispatch(
  agentId: string | undefined,
  roleMap: ReadonlyMap<string, TranscriptRole>,
): TranscriptRole {
  if (!agentId) return "pmo";
  return roleMap.get(agentId) ?? "unknown";
}

function normalizeDeclaredRole(raw: unknown): TranscriptRole {
  if (
    raw === "pmo" ||
    raw === "qa" ||
    raw === "dev" ||
    raw === "arch" ||
    raw === "pm"
  ) {
    return raw;
  }
  return "unknown";
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function inferRoleFromHints(...hints: readonly unknown[]): TranscriptRole {
  for (const hint of hints) {
    const direct = normalizeDeclaredRole(hint);
    if (direct !== "unknown") return direct;
  }
  for (const hint of hints) {
    if (typeof hint !== "string") continue;
    const match = /\b(qa|dev|arch|pm|pmo)\b/i.exec(hint);
    if (match?.[1]) {
      return normalizeDeclaredRole(match[1].toLowerCase());
    }
  }
  return "unknown";
}

function extractToolCallText(
  parsed: Record<string, unknown>,
  data: Record<string, unknown> | undefined,
  toolName: string | undefined,
): string {
  const flat = asText(parsed.command ?? parsed.text ?? "");
  if (flat) return flat;
  const args = data?.arguments;
  if (typeof args === "string") return args;
  const argsObj = asRecord(args);
  if (argsObj) {
    const cmd = asText(argsObj.command);
    if (cmd) return cmd;
    const prompt = asText(argsObj.prompt);
    if (prompt) return prompt;
    return JSON.stringify(argsObj);
  }
  return asText(data?.toolTitle ?? toolName ?? "");
}

function extractToolResultText(
  parsed: Record<string, unknown>,
  data: Record<string, unknown> | undefined,
): string {
  const flat = asText(parsed.output ?? parsed.text ?? "");
  if (flat) return flat;
  const result = data?.result;
  if (typeof result === "string") return result;
  const resObj = asRecord(result);
  if (resObj) {
    const text = asText(
      resObj.content ??
        resObj.output ??
        resObj.text ??
        resObj.detailedContent ??
        "",
    );
    if (text) return text;
    return JSON.stringify(resObj);
  }
  return "";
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
    const totalDeadlineMs = startMs + input.scenario.data.timeoutSec * 1000;
    const cleanEnv = buildCleanDockerEnv(this.env);
    const resolvedToken = resolveCopilotAuthToken(this.env);
    const ghToken = resolvedToken?.value;
    const secrets = ghToken
      ? [...new Set([...input.secrets, ghToken])]
      : input.secrets;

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
      secrets,
      env: cleanEnv,
      timeoutMs: Math.max(10_000, totalDeadlineMs - Date.now()),
    });

    const containerName = `ipab-eval-${input.runId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}`;
    const network = input.scenario.data.network === "none" ? "none" : "bridge";
    const createArgs = buildDockerCreateArgs({
      containerName,
      imageRef: ensured.imageDigest,
      workspaceDir: input.scenario.data.workspaceDir,
      network,
      runId: input.runId,
    });

    const created = this.executor.exec(createArgs, {
      timeoutMs: 30_000,
      env: cleanEnv,
    });
    if (created.status !== 0) {
      throw new EvalError(
        "DOCKER_CREATE_FAILED",
        `Failed to create sandbox container: ${redactText(created.stderr || created.stdout, secrets).text}`,
        EXIT_EXECUTION,
      );
    }

    let activeSessionId: string = randomUUID();
    const transcript: TranscriptEvent[] = [];
    const roleMap = new Map<string, TranscriptRole>();
    let seq = 1;
    let redactionCount = 0;
    let toolCallsTotal = 0;
    let toolCallsFailed = 0;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cacheReadTokens: number | null = null;
    let billingUnits: number | null = null;
    let status: "completed" | "failed" | "timeout" = "completed";
    let exitCode = 0;
    let completedTurns = 0;
    let failureReason: string | undefined;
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
          `Failed to start sandbox container: ${redactText(started.stderr || started.stdout, secrets).text}`,
          EXIT_EXECUTION,
        );
      }

      appliedOverlays = await stageAndCopyInputsToContainer(this.executor, {
        containerName,
        workDir: input.workDir,
        scenario: input.scenario,
        overlays: input.overlays,
        includeMock: false,
        secrets,
        env: cleanEnv,
      });

      // Setup executes WITHOUT any GH_TOKEN.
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
          failureReason = `Container setup failed: ${redactText(setupExec.stderr || setupExec.stdout, secrets).text}`;
        }
      }

      if (status === "completed") {
        const freezeAfter =
          input.scenario.data.freezeAfterTurn ??
          input.scenario.data.turns.length;
        const activeTurns = input.scenario.data.turns.slice(0, freezeAfter);

        // Pass GH_TOKEN only to real copilot turns via `-e GH_TOKEN` (by name, never value in argv).
        const turnEnv = ghToken
          ? buildCleanDockerEnv(this.env, { GH_TOKEN: ghToken })
          : cleanEnv;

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

          const promptRed = redactText(turn.prompt, secrets);
          redactionCount += promptRed.count;
          transcript.push({
            seq: seq++,
            ts: new Date().toISOString(),
            turnId: turn.id,
            role: "user",
            kind: "user_prompt",
            text: promptRed.text,
          });

          const execArgs: string[] = ["exec"];
          if (ghToken) {
            execArgs.push("-e", "GH_TOKEN");
          }
          execArgs.push(
            "-e",
            "PMO_SKILL_DIR=/home/eval/.agents/skills/pmo",
            "-w",
            input.scenario.data.trialDir,
            containerName,
            "copilot",
            "--add-dir",
            "/home/eval/.agents/skills/pmo",
            "-p",
            turn.prompt,
            "--output-format",
            "json",
            idx === 0 ? "--session-id" : "--resume",
            activeSessionId,
            "--secret-env-vars=GH_TOKEN",
            "--allow-all-tools",
          );

          let sawFinal = false;
          let postFinalError: string | null = null;
          let malformedError: string | null = null;
          let lastRootAssistantText = "";
          let rootDeltaBuffer = "";

          const applyUsageRecord = (
            usageObj: Record<string, unknown> | undefined,
          ): void => {
            if (!usageObj) return;
            const inTok = usageObj.input_tokens ?? usageObj.inputTokens;
            const outTok = usageObj.output_tokens ?? usageObj.outputTokens;
            const cacheTok =
              usageObj.cache_read_tokens ?? usageObj.cacheReadTokens;
            const billing =
              usageObj.billing_units ??
              usageObj.premiumRequests ??
              usageObj.totalPremiumRequests;
            if (typeof inTok === "number") {
              inputTokens = (inputTokens ?? 0) + inTok;
            }
            if (typeof outTok === "number") {
              outputTokens = (outputTokens ?? 0) + outTok;
            }
            if (typeof cacheTok === "number") {
              cacheReadTokens = (cacheReadTokens ?? 0) + cacheTok;
            }
            if (typeof billing === "number") {
              billingUnits = (billingUnits ?? 0) + billing;
            }
          };

          const processLine = (rawLine: string): boolean => {
            const trimmed = rawLine.trim();
            if (!trimmed) return false;
            if (sawFinal) {
              postFinalError = `Copilot turn ${turn.id} emitted output after final event boundary.`;
              return true;
            }
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(trimmed) as Record<string, unknown>;
            } catch (err) {
              malformedError = `Copilot turn ${turn.id} emitted malformed JSONL: ${err instanceof Error ? err.message : String(err)}`;
              return true;
            }
            const evType = asText(parsed.type ?? parsed.kind ?? "");
            const data = asRecord(parsed.data);
            const parentToolCallId = asNonEmptyString(data?.parentToolCallId);
            const explicitAgentId =
              asNonEmptyString(parsed.agentId) ??
              asNonEmptyString(data?.agentId);
            const agentId =
              explicitAgentId ??
              (parentToolCallId && roleMap.has(parentToolCallId)
                ? parentToolCallId
                : undefined);
            const parentId =
              asNonEmptyString(parsed.parentId) ?? parentToolCallId;
            const callId =
              asNonEmptyString(parsed.callId) ??
              asNonEmptyString(parsed.call_id) ??
              asNonEmptyString(data?.toolCallId);

            if (evType === "session.start") {
              const startedSession = asNonEmptyString(data?.sessionId);
              if (startedSession) {
                activeSessionId = startedSession;
              }
            } else if (
              evType === "assistant.message_start" ||
              evType === "assistant.turn_start"
            ) {
              if (!agentId) {
                rootDeltaBuffer = "";
              }
            } else if (evType === "assistant.message_delta") {
              if (!agentId && typeof data?.deltaContent === "string") {
                rootDeltaBuffer += data.deltaContent;
              }
            } else if (
              evType === "subagent.start" ||
              evType === "subagent.started" ||
              evType === "subagent_dispatch"
            ) {
              const subAgentId = explicitAgentId ?? callId;
              const dispatchedRole = inferRoleFromHints(
                parsed.role,
                data?.role,
                data?.agentName,
                data?.agentType,
                data?.name,
              );
              if (subAgentId) roleMap.set(subAgentId, dispatchedRole);
              const textRed = redactText(
                asText(
                  parsed.text ??
                    parsed.prompt ??
                    data?.prompt ??
                    data?.description ??
                    "",
                ),
                secrets,
              );
              redactionCount += textRed.count;
              transcript.push({
                seq: seq++,
                ts: new Date().toISOString(),
                turnId: turn.id,
                role: "pmo",
                ...(subAgentId ? { agentId: subAgentId } : {}),
                ...(parentId ? { parentId } : {}),
                ...(callId ? { callId } : {}),
                kind: "subagent_dispatch",
                text: textRed.text,
                meta: { targetRole: dispatchedRole },
              });
            } else if (
              evType === "subagent.end" ||
              evType === "subagent.completed" ||
              evType === "subagent.failed" ||
              evType === "subagent_return"
            ) {
              const subAgentId = explicitAgentId ?? callId;
              const textRed = redactText(
                asText(
                  parsed.text ??
                    parsed.result ??
                    data?.result ??
                    data?.error ??
                    "",
                ),
                secrets,
              );
              redactionCount += textRed.count;
              transcript.push({
                seq: seq++,
                ts: new Date().toISOString(),
                turnId: turn.id,
                role: resolveRoleFromDispatch(subAgentId, roleMap),
                ...(subAgentId ? { agentId: subAgentId } : {}),
                ...(parentId ? { parentId } : {}),
                ...(callId ? { callId } : {}),
                kind: "subagent_return",
                text: textRed.text,
              });
            } else if (
              evType === "tool.start" ||
              evType === "tool_call" ||
              evType === "tool.execution_start"
            ) {
              toolCallsTotal += 1;
              const toolName =
                asNonEmptyString(parsed.tool) ??
                asNonEmptyString(data?.toolName);
              const textRed = redactText(
                extractToolCallText(parsed, data, toolName),
                secrets,
              );
              redactionCount += textRed.count;
              transcript.push({
                seq: seq++,
                ts: new Date().toISOString(),
                turnId: turn.id,
                role: resolveRoleFromDispatch(agentId, roleMap),
                ...(agentId ? { agentId } : {}),
                ...(parentId ? { parentId } : {}),
                ...(callId ? { callId } : {}),
                kind: "tool_call",
                text: textRed.text,
                ...(toolName ? { meta: { tool: toolName } } : {}),
              });
              if (toolName === "task" && callId && !agentId) {
                const argsObj = asRecord(data?.arguments);
                const targetRole = inferRoleFromHints(
                  argsObj?.name,
                  argsObj?.agent_type,
                  argsObj?.description,
                );
                if (targetRole !== "unknown") {
                  roleMap.set(callId, targetRole);
                  transcript.push({
                    seq: seq++,
                    ts: new Date().toISOString(),
                    turnId: turn.id,
                    role: "pmo",
                    agentId: callId,
                    callId,
                    kind: "subagent_dispatch",
                    text: textRed.text,
                    meta: { targetRole, tool: toolName },
                  });
                }
              }
            } else if (
              evType === "tool.end" ||
              evType === "tool_result" ||
              evType === "tool.execution_complete"
            ) {
              const ok =
                parsed.ok !== false &&
                parsed.exitCode !== 1 &&
                data?.success !== false;
              if (!ok) toolCallsFailed += 1;
              const textRed = redactText(
                extractToolResultText(parsed, data),
                secrets,
              );
              redactionCount += textRed.count;
              transcript.push({
                seq: seq++,
                ts: new Date().toISOString(),
                turnId: turn.id,
                role: resolveRoleFromDispatch(agentId, roleMap),
                ...(agentId ? { agentId } : {}),
                ...(parentId ? { parentId } : {}),
                ...(callId ? { callId } : {}),
                kind: "tool_result",
                text: textRed.text,
                meta: { ok },
              });
              if (callId && !parentToolCallId && roleMap.has(callId)) {
                transcript.push({
                  seq: seq++,
                  ts: new Date().toISOString(),
                  turnId: turn.id,
                  role: roleMap.get(callId) ?? "unknown",
                  agentId: callId,
                  callId,
                  kind: "subagent_return",
                  text: textRed.text,
                });
              }
            } else if (evType === "usage") {
              applyUsageRecord(parsed);
            } else if (
              evType === "final" ||
              evType === "assistant.message" ||
              evType === "assistant_message"
            ) {
              const role = resolveRoleFromDispatch(agentId, roleMap);
              const declaredTurnId =
                typeof parsed.turnId === "string" ? parsed.turnId : undefined;
              if (
                evType === "final" &&
                declaredTurnId !== undefined &&
                declaredTurnId !== turn.id
              ) {
                malformedError = `Copilot turn ${turn.id} emitted final event for mismatched turn ${declaredTurnId}.`;
                return true;
              }
              const rawContent = asText(
                parsed.text ?? parsed.content ?? data?.content ?? "",
              );
              const textRed = redactText(rawContent, secrets);
              redactionCount += textRed.count;
              if (
                evType !== "final" &&
                !agentId &&
                role === "pmo" &&
                textRed.text.length > 0
              ) {
                lastRootAssistantText = textRed.text;
                rootDeltaBuffer = "";
              }
              if (evType === "final" || textRed.text.length > 0 || !data) {
                transcript.push({
                  seq: seq++,
                  ts: new Date().toISOString(),
                  turnId: turn.id,
                  role,
                  ...(agentId ? { agentId } : {}),
                  ...(parentId ? { parentId } : {}),
                  kind: evType === "final" ? "final" : "assistant_message",
                  text: textRed.text,
                });
              }
              // Only a root PMO final for the current turn closes the turn boundary;
              // child/subagent finals are recorded without prematurely ending the turn.
              if (evType === "final" && !agentId && role === "pmo") {
                sawFinal = true;
                return true;
              }
            } else if (evType === "result") {
              const resultSession = asNonEmptyString(parsed.sessionId);
              if (resultSession) {
                activeSessionId = resultSession;
              }
              applyUsageRecord(asRecord(parsed.usage));
              if (
                typeof parsed.exitCode === "number" &&
                parsed.exitCode !== 0
              ) {
                malformedError = `Copilot turn ${turn.id} reported non-zero result exitCode ${String(parsed.exitCode)}.`;
                return true;
              }
              if (!agentId) {
                let finalText = lastRootAssistantText;
                if (!finalText && rootDeltaBuffer.length > 0) {
                  const deltaRed = redactText(rootDeltaBuffer, secrets);
                  redactionCount += deltaRed.count;
                  finalText = deltaRed.text;
                }
                transcript.push({
                  seq: seq++,
                  ts: new Date().toISOString(),
                  turnId: turn.id,
                  role: "pmo",
                  kind: "final",
                  text: finalText,
                });
                sawFinal = true;
                return true;
              }
            }
            return false;
          };

          let turnTimedOut = false;
          let turnExitStatus: number | null = 0;
          let turnStderr = "";

          if (this.executor.execStream) {
            const streamRes = await this.executor.execStream(execArgs, {
              timeoutMs: turnBudgetMs,
              env: turnEnv,
              onLine: processLine,
            });
            turnTimedOut = streamRes.timedOut;
            turnExitStatus = streamRes.stoppedEarly ? 0 : streamRes.status;
            turnStderr = streamRes.stderr;
          } else {
            const turnRes = this.executor.exec(execArgs, {
              timeoutMs: turnBudgetMs,
              env: turnEnv,
            });
            turnTimedOut = turnRes.timedOut;
            turnExitStatus = turnRes.status;
            turnStderr = turnRes.stderr;
            if (!turnTimedOut) {
              for (const rawLine of turnRes.stdout.split(/\r?\n/)) {
                processLine(rawLine);
                if (
                  (malformedError as string | null) !== null ||
                  (postFinalError as string | null) !== null
                ) {
                  break;
                }
              }
            }
          }

          if (turnTimedOut) {
            status = "timeout";
            exitCode = 124;
            failureReason = `Turn ${turn.id} timed out.`;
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

          const finalMalformed = malformedError as string | null;
          const finalPost = postFinalError as string | null;
          const finalSaw = sawFinal as boolean;
          if (
            turnExitStatus !== 0 ||
            finalMalformed !== null ||
            finalPost !== null ||
            !finalSaw
          ) {
            status = "failed";
            exitCode = turnExitStatus !== 0 ? (turnExitStatus ?? 1) : 4;
            failureReason =
              turnExitStatus !== 0
                ? `Copilot turn ${turn.id} exited with code ${String(exitCode)}: ${redactText(turnStderr, secrets).text}`
                : (finalMalformed ??
                  finalPost ??
                  `Copilot turn ${turn.id} produced no structured final termination event.`);
            break;
          }
          completedTurns += 1;
        }
      }

      const frozen = await freezeAndCaptureContainer(this.executor, {
        containerName,
        workDir: input.workDir,
        workspaceDir: input.scenario.data.workspaceDir,
        snapshotPaths: input.scenario.data.snapshotPaths,
        secrets,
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
      telemetry: {
        turns_total: completedTurns,
        tool_calls_total: toolCallsTotal,
        tool_calls_failed: toolCallsFailed,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cache_read_tokens: cacheReadTokens,
        billing_units: billingUnits,
        wall_clock_minutes: Number(
          ((Date.now() - startMs) / 60_000).toFixed(4),
        ),
      },
      redactionCount,
    };
  }
}
