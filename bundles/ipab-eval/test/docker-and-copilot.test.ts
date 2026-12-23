import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle.js";
import { EXIT_EXECUTION, EXIT_PREFLIGHT } from "../src/errors.js";
import { CopilotAdapter } from "../src/run/adapters/copilot.js";
import {
  buildDockerRunArgs,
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

describe("docker sandbox argument hardening (T07)", () => {
  it("builds hardened container args with cap-drop ALL, no-new-privileges, resource limits, and read-only overlays", () => {
    const args = buildDockerRunArgs({
      containerName: "ipab-eval-test",
      imageTag: "ipab-eval-img:abc123",
      workspaceDir: "/eval/workspace",
      network: "none",
      envVars: { FOO: "bar" },
      overlayDirs: [{ hostDir: "/host/overlay", containerPath: "/overlays/0" }],
    });

    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--security-opt=no-new-privileges:true");
    expect(args).toContain("--network=none");
    expect(args).toContain("--cpus=2");
    expect(args).toContain("--memory=2g");
    expect(args).toContain("--pids-limit=256");
    expect(args).toContain("/host/overlay:/overlays/0:ro");
    expect(args).toContain("FOO=bar");
  });

  it("derives deterministic lowercase image tags and builds when missing", () => {
    const tag = buildImageTag(
      "bafybeidbe5q5invbrlink6vwyz7c2y5b4kxszolccqaatx6jnvbyuqquhe",
    );
    expect(tag).toMatch(/^ipab-eval-img:[a-z0-9]+$/);

    const calls: string[][] = [];
    const exec: DockerCommandExecutor = {
      exec(args) {
        calls.push([...args]);
        if (args[0] === "image" && args[1] === "inspect") {
          return {
            status: 1,
            stdout: "",
            stderr: "not found",
            timedOut: false,
          };
        }
        return { status: 0, stdout: "sha256:abc", stderr: "", timedOut: false };
      },
    };

    const built = ensureDockerImage(exec, {
      imageCid: "bafybeidbe5q5inv",
      dockerfilePath: join(IMAGE_DIR, "Dockerfile"),
      contextDir: IMAGE_DIR,
      secrets: [],
    });
    expect(built).toMatch(/^ipab-eval-img:/);
    expect(calls.some((c) => c[0] === "build")).toBe(true);
  });
});

describe("CopilotAdapter lifecycle, auth, redaction, and cleanup (T06, T09, T10, T12, T22)", () => {
  it("runs scripted turns, redacts secrets, and cleans up container", async () => {
    const image = await loadBundle(IMAGE_DIR, "image");
    const scenario = await loadBundle(SCENARIO_DIR, "scenario");
    const secret = "ghp_syntheticDockerSecret9876543210";
    const calls: string[][] = [];

    const adapter = new CopilotAdapter({
      env: { GH_TOKEN: secret },
      executor: {
        exec(args) {
          calls.push([...args]);
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: "sha256:123",
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "exec") {
            return {
              status: 0,
              stdout: `Completed turn with ${secret}`,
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
    expect(res.transcript.every((e) => !e.text.includes(secret))).toBe(true);
    expect(res.transcript.some((e) => e.text.includes("[REDACTED]"))).toBe(
      true,
    );
    expect(calls.some((c) => c[0] === "rm" && c[1] === "-f")).toBe(true);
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
});
