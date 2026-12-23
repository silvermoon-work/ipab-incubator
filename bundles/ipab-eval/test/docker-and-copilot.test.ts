import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle.js";
import { EXIT_EXECUTION, EXIT_PREFLIGHT } from "../src/errors.js";
import { CopilotAdapter } from "../src/run/adapters/copilot.js";
import {
  buildDockerCreateArgs,
  buildImageTag,
  ensureDockerImage,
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
