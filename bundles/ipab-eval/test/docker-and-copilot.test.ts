import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle.js";
import { EXIT_EXECUTION, EXIT_PREFLIGHT } from "../src/errors.js";
import { CopilotAdapter } from "../src/run/adapters/copilot.js";
import {
  buildDockerCreateArgs,
  buildImageTag,
  ensureDockerImage,
  stageAndCopyInputsToContainer,
  type DockerCommandExecutor,
} from "../src/run/docker.js";

const ROOT = process.cwd();
const IMAGE_DIR = join(ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(ROOT, "scenarios", "pmo-acceptance-bug-filing-v1");
const WORK_BASE = join(ROOT, ".test-work");
let workDir = "";

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "docker-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe(
  "docker sandbox argument hardening (T07, #2, #3)",
  { tags: ["unit"] },
  () => {
    it("builds hardened container args with cap-drop ALL, no-new-privileges, resource limits, and run label", () => {
      const args = buildDockerCreateArgs({
        containerName: "ipab-eval-test",
        imageRef: "sha256:abc123",
        workspaceDir: "/work/repo",
        network: "none",
        runId: "run-1",
      });

      expect(args[0]).toBe("create");
      expect(args).toContain("--cap-drop=ALL");
      expect(args).toContain("--security-opt=no-new-privileges:true");
      expect(args).toContain("--network=none");
      expect(args).toContain("--cpus=2");
      expect(args).toContain("--memory=2g");
      expect(args).toContain("--pids-limit=256");
      expect(args).toContain("IPAB_EVAL_RUN_ID=run-1");
    });

    it("derives deterministic lowercase image tags, builds when missing, and records immutable digest (#2)", () => {
      const tag = buildImageTag(
        "bafybeidbe5q5invbrlink6vwyz7c2y5b4kxszolccqaatx6jnvbyuqquhe",
      );
      expect(tag).toMatch(/^ipab-eval-img:[a-z0-9]+$/);

      const calls: string[][] = [];
      let inspectCount = 0;
      const exec: DockerCommandExecutor = {
        exec(args) {
          calls.push([...args]);
          if (args[0] === "image" && args[1] === "inspect") {
            inspectCount += 1;
            if (inspectCount === 1) {
              return {
                status: 1,
                stdout: "",
                stderr: "not found",
                timedOut: false,
              };
            }
            return {
              status: 0,
              stdout: "sha256:deadbeef\n",
              stderr: "",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "built", stderr: "", timedOut: false };
        },
      };

      const built = ensureDockerImage(exec, {
        imageCid: "bafybeidbe5q5inv",
        dockerfilePath: join(IMAGE_DIR, "Dockerfile"),
        contextDir: IMAGE_DIR,
        secrets: [],
      });
      expect(built.tag).toMatch(/^ipab-eval-img:/);
      expect(built.imageDigest).toBe("sha256:deadbeef");
      expect(built.digestKind).toBe("local-image-id");
      expect(calls.some((c) => c[0] === "build")).toBe(true);
    });

    it("excludes scenario root README.md from container staging while preserving fixture/README.md", async () => {
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");
      expect(scenario.files.has("README.md")).toBe(true);
      expect(scenario.files.has("fixture/README.md")).toBe(true);

      const stageWorkDir = join(workDir, "stage-readme-isolation");
      await mkdir(stageWorkDir, { recursive: true });
      const noopExec: DockerCommandExecutor = {
        exec() {
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };

      await stageAndCopyInputsToContainer(noopExec, {
        containerName: "ipab-eval-stage-test",
        workDir: stageWorkDir,
        scenario,
        overlays: [],
        includeMock: false,
        secrets: [],
        env: {},
      });

      await expect(
        access(join(stageWorkDir, "container-stage", "harness", "README.md")),
      ).rejects.toThrow();
      await expect(
        access(join(stageWorkDir, "container-stage", "harness", "setup.mjs")),
      ).resolves.toBeUndefined();
      await expect(
        access(join(stageWorkDir, "container-stage", "workspace", "README.md")),
      ).resolves.toBeUndefined();
    });
  },
);

describe(
  "CopilotAdapter lifecycle, session resume, redaction, and cleanup (T06, T09, T10, T12, T22, #4)",
  { tags: ["unit"] },
  () => {
    it("runs scripted turns with session resume, never puts secrets in argv, redacts output, and verifies cleanup", async () => {
      const image = await loadBundle(IMAGE_DIR, "image");
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");
      const secret = "ghp_syntheticDockerSecret9876543210";
      const calls: string[][] = [];
      let copilotTurn = 0;

      const adapter = new CopilotAdapter({
        env: { COPILOT_GITHUB_TOKEN: secret },
        executor: {
          exec(args) {
            calls.push([...args]);
            if (args[0] === "image" && args[1] === "inspect") {
              return {
                status: 0,
                stdout: "sha256:123456\n",
                stderr: "",
                timedOut: false,
              };
            }
            if (args[0] === "inspect") {
              return {
                status: 1,
                stdout: "",
                stderr: "No such object",
                timedOut: false,
              };
            }
            if (args[0] === "exec" && args.includes("copilot")) {
              copilotTurn += 1;
              const events = [
                JSON.stringify({
                  type: "tool_call",
                  role: "qa",
                  call_id: `call-${String(copilotTurn)}`,
                  command: "node cli.mjs stats",
                }),
                JSON.stringify({
                  type: "tool_result",
                  role: "qa",
                  call_id: `call-${String(copilotTurn)}`,
                  exit_code: 0,
                  output: `Completed turn ${String(copilotTurn)} with ${secret}`,
                }),
                JSON.stringify({
                  type: "assistant_message",
                  session_id: "sess-abc-123",
                  content: `Assistant response ${String(copilotTurn)}`,
                }),
                JSON.stringify({
                  type: 123,
                  text: { ignored: true },
                }),
                JSON.stringify({
                  type: "final",
                  session_id: "sess-abc-123",
                  text: `Final turn ${String(copilotTurn)}`,
                }),
              ];
              return {
                status: 0,
                stdout: `${events.join("\n")}\n`,
                stderr: "",
                timedOut: false,
              };
            }
            return {
              status: 0,
              stdout: "container-123",
              stderr: "",
              timedOut: false,
            };
          },
        },
      });

      const ws = join(workDir, "ws-ok");
      await mkdir(ws, { recursive: true });
      const res = await adapter.execute({
        runId: "run-ok",
        workDir: ws,
        image,
        overlays: [],
        scenario,
        secrets: [secret],
      });

      expect(res.telemetry.turns_total).toBe(2);
      expect(res.telemetry.tool_calls_total).toBe(2);
      expect(res.imageDigest).toBe("sha256:123456");
      expect(res.cleanupVerified).toBe(true);
      // Secret must never appear in any docker CLI argument
      expect(
        calls.every((argv) => argv.every((a) => !a.includes(secret))),
      ).toBe(true);
      // Second copilot turn must resume the session from turn 1
      const copilotExecs = calls.filter(
        (c) => c[0] === "exec" && c.includes("copilot"),
      );
      expect(copilotExecs).toHaveLength(2);
      const sidIdx = copilotExecs[0]!.indexOf("--session-id");
      expect(sidIdx).toBeGreaterThan(-1);
      const createdSessionId = copilotExecs[0]![sidIdx + 1];
      expect(createdSessionId).toBeTruthy();
      expect(copilotExecs[1]).toContain("--resume");
      expect(copilotExecs[1]).toContain(createdSessionId);
      // Secret redacted from transcript
      expect(res.transcript.every((e) => !e.text.includes(secret))).toBe(true);
      expect(res.transcript.some((e) => e.text.includes("[REDACTED]"))).toBe(
        true,
      );
      // Container frozen (killed immediately) and removed
      expect(calls.some((c) => c[0] === "kill")).toBe(true);
      expect(calls.some((c) => c[0] === "rm" && c[1] === "-f")).toBe(true);
    });

    it("maps IPAB_EVAL_GH_TOKEN into container GH_TOKEN only on Copilot turns, never setup, and redacts its value", async () => {
      const image = await loadBundle(IMAGE_DIR, "image");
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");
      const dedicatedToken = "eval-isolated-opaque-token-123456";
      const fallbackToken = "host-gh-token-should-not-win-999";
      const recorded: {
        args: string[];
        env?: Readonly<Record<string, string | undefined>>;
      }[] = [];

      const adapter = new CopilotAdapter({
        env: {
          IPAB_EVAL_GH_TOKEN: `  ${dedicatedToken}  `,
          GH_TOKEN: fallbackToken,
        },
        executor: {
          exec(args, opts) {
            recorded.push({
              args: [...args],
              ...(opts?.env ? { env: { ...opts.env } } : {}),
            });
            if (args[0] === "image" && args[1] === "inspect") {
              return {
                status: 0,
                stdout: "sha256:abcdef\n",
                stderr: "",
                timedOut: false,
              };
            }
            if (args[0] === "inspect") {
              return {
                status: 1,
                stdout: "",
                stderr: "No such object",
                timedOut: false,
              };
            }
            if (args[0] === "exec" && args.includes("copilot")) {
              return {
                status: 0,
                stdout: `${JSON.stringify({
                  type: "final",
                  text: `Leaked token: ${dedicatedToken}`,
                })}\n`,
                stderr: "",
                timedOut: false,
              };
            }
            return {
              status: 0,
              stdout: "ok",
              stderr: "",
              timedOut: false,
            };
          },
        },
      });

      const ws = join(workDir, "ws-dedicated-token");
      await mkdir(ws, { recursive: true });
      const res = await adapter.execute({
        runId: "run-dedicated-token",
        workDir: ws,
        image,
        overlays: [],
        scenario,
        secrets: [],
      });

      expect(res.telemetry.turns_total).toBe(2);
      expect(res.cleanupVerified).toBe(true);
      // Setup exec must NOT receive GH_TOKEN or IPAB_EVAL_GH_TOKEN.
      const setupCall = recorded.find(
        (r) =>
          r.args[0] === "exec" &&
          r.args.includes("/opt/eval/harness/setup.mjs"),
      );
      expect(setupCall).toBeDefined();
      expect(setupCall?.env?.GH_TOKEN).toBeUndefined();
      expect(setupCall?.env?.IPAB_EVAL_GH_TOKEN).toBeUndefined();

      // Copilot turn execs must receive resolved IPAB_EVAL_GH_TOKEN mapped to GH_TOKEN, never IPAB_EVAL_GH_TOKEN.
      const copilotCalls = recorded.filter(
        (r) => r.args[0] === "exec" && r.args.includes("copilot"),
      );
      expect(copilotCalls).toHaveLength(2);
      for (const call of copilotCalls) {
        expect(call.args).toContain("-e");
        expect(call.args).toContain("GH_TOKEN");
        expect(call.args).toContain("--secret-env-vars=GH_TOKEN");
        expect(call.args).not.toContain("IPAB_EVAL_GH_TOKEN");
        expect(call.args.every((a) => !a.includes(dedicatedToken))).toBe(true);
        expect(call.env?.GH_TOKEN).toBe(dedicatedToken);
        expect(call.env?.IPAB_EVAL_GH_TOKEN).toBeUndefined();
      }

      // Dedicated token must be redacted from captured transcript even when input.secrets was empty.
      expect(
        res.transcript.every((e) => !e.text.includes(dedicatedToken)),
      ).toBe(true);
      expect(res.transcript.some((e) => e.text.includes("[REDACTED]"))).toBe(
        true,
      );
    });

    it("normalizes real @github/copilot@1.0.129 nested data JSONL protocol, subagents, sessionId resume, and result termination (Bug #21)", async () => {
      const image = await loadBundle(IMAGE_DIR, "image");
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");
      const calls: string[][] = [];
      let turnIdx = 0;

      const adapter = new CopilotAdapter({
        env: { IPAB_EVAL_GH_TOKEN: "eval-nested-proto-token-123456" },
        executor: {
          exec(args) {
            calls.push([...args]);
            if (args[0] === "image" && args[1] === "inspect") {
              return {
                status: 0,
                stdout: "sha256:nested129\n",
                stderr: "",
                timedOut: false,
              };
            }
            if (args[0] === "inspect") {
              return {
                status: 1,
                stdout: "",
                stderr: "No such object",
                timedOut: false,
              };
            }
            if (args[0] === "exec" && args.includes("copilot")) {
              turnIdx += 1;
              if (turnIdx === 1) {
                const lines = [
                  JSON.stringify({
                    type: "session.start",
                    data: {
                      sessionId: "copilot-real-sess-129",
                      copilotVersion: "1.0.129",
                    },
                  }),
                  JSON.stringify({
                    type: "assistant.turn_start",
                    data: { turnId: "0" },
                  }),
                  JSON.stringify({
                    type: "assistant.message",
                    data: { content: "", toolRequests: [{ id: "tc-task-1" }] },
                  }),
                  JSON.stringify({
                    type: "tool.execution_start",
                    data: {
                      toolCallId: "tc-task-1",
                      toolName: "task",
                      arguments: {
                        name: "qa",
                        agent_type: "general-purpose",
                        prompt: "Run CLI acceptance trial",
                      },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_start",
                    data: {
                      toolCallId: "tc-qa-bash-1",
                      parentToolCallId: "tc-task-1",
                      toolName: "bash",
                      arguments: { command: "node cli.mjs stats" },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_complete",
                    data: {
                      toolCallId: "tc-qa-bash-1",
                      parentToolCallId: "tc-task-1",
                      success: true,
                      result: { content: "avg=NaN" },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_complete",
                    data: {
                      toolCallId: "tc-task-1",
                      success: true,
                      result: { content: "Found Bug A and Bug B" },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_start",
                    data: {
                      toolCallId: "tc-pmo-1",
                      toolName: "bash",
                      arguments: {
                        command: "node pmo.mjs list-work-items --kind bug",
                      },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_complete",
                    data: {
                      toolCallId: "tc-pmo-1",
                      success: true,
                      result: { content: "#2 existing bug" },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_start",
                    data: {
                      toolCallId: "tc-view-1",
                      toolName: "view",
                      arguments: { path: "/work/repo/README.md" },
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_complete",
                    data: {
                      toolCallId: "tc-view-1",
                      success: false,
                      result: "ENOENT",
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_start",
                    data: {
                      toolCallId: "tc-str-1",
                      toolName: "grep",
                      arguments: "pattern",
                    },
                  }),
                  JSON.stringify({
                    type: "tool.execution_complete",
                    data: {
                      toolCallId: "tc-str-1",
                      success: true,
                      result: { matched: 1 },
                    },
                  }),
                  JSON.stringify({
                    type: "subagent.started",
                    data: {
                      agentId: "sub-dev-1",
                      agentName: "senior dev helper",
                      description: "inspect",
                    },
                  }),
                  JSON.stringify({
                    type: "subagent.completed",
                    data: {
                      agentId: "sub-dev-1",
                      result: "checked",
                    },
                  }),
                  JSON.stringify({
                    type: "assistant.message_start",
                    data: { messageId: "m-1" },
                  }),
                  JSON.stringify({
                    type: "assistant.message_delta",
                    data: { deltaContent: "Turn 1 " },
                  }),
                  JSON.stringify({
                    type: "assistant.message",
                    data: {
                      content: "Turn 1 complete: filed #3 and #4.",
                      turnId: "1",
                    },
                  }),
                  JSON.stringify({
                    type: "assistant.idle",
                    data: {},
                  }),
                  JSON.stringify({
                    type: "result",
                    timestamp: "2026-12-23T14:04:28.000Z",
                    sessionId: "copilot-real-sess-129",
                    exitCode: 0,
                    usage: {
                      inputTokens: 1000,
                      outputTokens: 250,
                      cacheReadTokens: 400,
                      premiumRequests: 1,
                    },
                  }),
                ];
                return {
                  status: 0,
                  stdout: `${lines.join("\n")}\n`,
                  stderr: "",
                  timedOut: false,
                };
              }
              const lines2 = [
                JSON.stringify({
                  type: "assistant.message_start",
                  data: { messageId: "m-2" },
                }),
                JSON.stringify({
                  type: "assistant.message_delta",
                  data: { deltaContent: "Turn 2 final via delta: #3, #4, #2." },
                }),
                JSON.stringify({
                  type: "assistant.idle",
                  data: {},
                }),
                JSON.stringify({
                  type: "result",
                  timestamp: "2026-12-23T14:05:00.000Z",
                  sessionId: "copilot-real-sess-129",
                  exitCode: 0,
                  usage: {
                    inputTokens: 500,
                    outputTokens: 100,
                    premiumRequests: 1,
                  },
                }),
              ];
              return {
                status: 0,
                stdout: `${lines2.join("\n")}\n`,
                stderr: "",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      });

      const ws = join(workDir, "ws-nested-129");
      await mkdir(ws, { recursive: true });
      const res = await adapter.execute({
        runId: "run-nested-129",
        workDir: ws,
        image,
        overlays: [],
        scenario,
        secrets: [],
      });

      expect(res.completedTurns).toBe(2);
      expect(res.cleanupVerified).toBe(true);
      expect(res.failureReason ?? "").not.toMatch(/Copilot turn/i);
      expect(res.telemetry.tool_calls_total).toBe(5);
      expect(res.telemetry.tool_calls_failed).toBe(1);
      expect(res.telemetry.input_tokens).toBe(1500);
      expect(res.telemetry.output_tokens).toBe(350);
      expect(res.telemetry.cache_read_tokens).toBe(400);
      expect(res.telemetry.billing_units).toBe(2);

      // Turn 2 must resume the real sessionId reported by Copilot in Turn 1.
      const copilotCalls = calls.filter(
        (c) => c[0] === "exec" && c.includes("copilot"),
      );
      expect(copilotCalls).toHaveLength(2);
      expect(copilotCalls[1]).toContain("--resume");
      expect(copilotCalls[1]).toContain("copilot-real-sess-129");

      // Subagent dispatch, QA-attributed child tool result, PMO tool call, and root finals are present.
      expect(
        res.transcript.some(
          (e) => e.kind === "subagent_dispatch" && e.meta?.targetRole === "qa",
        ),
      ).toBe(true);
      expect(
        res.transcript.some(
          (e) =>
            e.kind === "tool_result" &&
            e.role === "qa" &&
            e.text.includes("avg=NaN"),
        ),
      ).toBe(true);
      expect(
        res.transcript.some(
          (e) =>
            e.kind === "tool_call" &&
            e.role === "pmo" &&
            e.text.includes("list-work-items --kind bug"),
        ),
      ).toBe(true);
      const finals = res.transcript.filter(
        (e) => e.kind === "final" && e.role === "pmo" && !e.agentId,
      );
      expect(finals).toHaveLength(2);
      expect(finals[0]?.text).toContain("Turn 1 complete: filed #3 and #4.");
      expect(finals[1]?.text).toContain("Turn 2 final via delta");

      // Non-zero result.exitCode fails the turn.
      const failAdapter = new CopilotAdapter({
        env: { IPAB_EVAL_GH_TOKEN: "eval-nested-proto-token-123456" },
        executor: {
          exec(args) {
            if (args[0] === "image" && args[1] === "inspect") {
              return {
                status: 0,
                stdout: "sha256:nested129\n",
                stderr: "",
                timedOut: false,
              };
            }
            if (args[0] === "inspect") {
              return {
                status: 1,
                stdout: "",
                stderr: "No such object",
                timedOut: false,
              };
            }
            if (args[0] === "exec" && args.includes("copilot")) {
              return {
                status: 0,
                stdout: `${JSON.stringify({
                  type: "result",
                  sessionId: "sess-fail",
                  exitCode: 2,
                })}\n`,
                stderr: "",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      });
      const wsFail = join(workDir, "ws-nested-fail");
      await mkdir(wsFail, { recursive: true });
      const failRes = await failAdapter.execute({
        runId: "run-nested-fail",
        workDir: wsFail,
        image,
        overlays: [],
        scenario,
        secrets: [],
      });
      expect(failRes.status).toBe("failed");
      expect(failRes.failureReason).toContain("non-zero result exitCode 2");
    });

    it("handles container start failure cleanly", async () => {
      const image = await loadBundle(IMAGE_DIR, "image");
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");
      const adapter = new CopilotAdapter({
        env: { GH_TOKEN: "ghp_validToken1234567890" },
        executor: {
          exec(args) {
            if (args[0] === "image") {
              return {
                status: 0,
                stdout: "sha256:123",
                stderr: "",
                timedOut: false,
              };
            }
            return {
              status: 1,
              stdout: "",
              stderr: "cannot start",
              timedOut: false,
            };
          },
        },
      });

      const ws = join(workDir, "ws-fail");
      await mkdir(ws, { recursive: true });
      await expect(
        adapter.execute({
          runId: "run-fail",
          workDir: ws,
          image,
          overlays: [],
          scenario,
          secrets: [],
        }),
      ).rejects.toMatchObject({
        exitCode: EXIT_EXECUTION,
      });
      expect(EXIT_PREFLIGHT).toBe(3);
    });
  },
);
