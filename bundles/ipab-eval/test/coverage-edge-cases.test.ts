import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertSafeOutputDir,
  normalizeSafeRelPath,
  publishBundleAtomically,
} from "../src/archive.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { runCli } from "../src/cli.js";
import { computeCompareManifest } from "../src/compare/diff.js";
import { executeCompare } from "../src/compare/pack.js";
import {
  EvalError,
  EXIT_EXECUTION,
  EXIT_PREFLIGHT,
  EXIT_TIMEOUT,
} from "../src/errors.js";
import { startCompareOpener } from "../src/opener/opener.js";
import {
  collectEnvSecrets,
  redactText,
  StreamRedactor,
} from "../src/redact.js";
import { CopilotAdapter } from "../src/run/adapters/copilot.js";
import {
  buildDockerRunArgs,
  ensureDockerImage,
  type DockerCommandExecutor,
} from "../src/run/docker.js";
import { executeRun } from "../src/run/driver.js";
import { executeScore } from "../src/score/host.js";
import { BUNDLE_CONTENT_TYPES, BUNDLE_ENTRIES } from "../src/types.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "..");
const IMAGE_DIR = join(PKG_ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(
  PKG_ROOT,
  "scenarios",
  "pmo-acceptance-bug-filing-v1",
);
const GRADER_DIR = join(PKG_ROOT, "graders", "pmo-acceptance-bug-filing-v1");
const WORK_BASE = join(PKG_ROOT, ".test-work");

let workDir = "";

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "edge-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe("redaction & StreamRedactor edge cases", () => {
  it("redacts Basic auth, URL credentials, URI-encoded env secrets, and streaming chunks", () => {
    const secrets = collectEnvSecrets({
      MY_API_KEY: "sec/ret+val=1234",
      SHORT_TOKEN: "tiny",
      NORMAL_VAR: "not-a-secret-at-all",
    });
    expect(secrets).toContain("sec/ret+val=1234");
    expect(secrets).toContain(encodeURIComponent("sec/ret+val=1234"));

    const basic = redactText("Authorization: Basic dXNlcjpwYXNzMTIzNDU2");
    expect(basic.text).toBe("Authorization: Basic [REDACTED]");
    expect(basic.count).toBe(1);

    const urlCreds = redactText(
      "https://alice:supersecretpass@example.com/repo",
    );
    expect(urlCreds.text).toBe("https://alice:[REDACTED]@example.com/repo");
    expect(urlCreds.count).toBe(1);

    const stream = new StreamRedactor(["my-super-secret-value-99"]);
    const pad = "a".repeat(120);
    const out1 = stream.push("short ");
    expect(out1).toBe("");
    const out2 = stream.push(`${pad}my-super-`);
    const out3 = stream.push(`secret-value-99${pad}clean-tail`);
    const out4 = stream.flush();
    const combined = out1 + out2 + out3 + out4;
    expect(combined).not.toContain("my-super-secret-value-99");
    expect(combined).toContain("[REDACTED]");
    expect(stream.redactionCount).toBeGreaterThanOrEqual(1);
    expect(stream.flush()).toBe("");
  });
});

describe("archive, CID, and bundle validation edge cases", () => {
  it("rejects unsafe relative paths and overlapping or non-empty output dirs", async () => {
    expect(() => normalizeSafeRelPath("")).toThrow(EvalError);
    expect(() => normalizeSafeRelPath("/abs/path")).toThrow(EvalError);
    expect(() => normalizeSafeRelPath("../escape")).toThrow(EvalError);
    expect(() => normalizeSafeRelPath("a/../b")).toThrow(EvalError);
    expect(() => normalizeSafeRelPath("C:\\win\\path")).toThrow(EvalError);
    expect(normalizeSafeRelPath("./a/b")).toBe("a/b");

    const inputDir = join(workDir, "in-dir");
    await mkdir(inputDir, { recursive: true });
    await writeFile(join(inputDir, "f.txt"), "hello", "utf8");

    await expect(
      assertSafeOutputDir(join(inputDir, "nested-out"), [inputDir]),
    ).rejects.toThrow(EvalError);

    const nonEmptyOut = join(workDir, "non-empty-out");
    await mkdir(nonEmptyOut, { recursive: true });
    await writeFile(join(nonEmptyOut, "existing.txt"), "x", "utf8");
    await expect(assertSafeOutputDir(nonEmptyOut, [])).rejects.toThrow(
      EvalError,
    );
  });

  it("rejects malformed bundles (missing metadata, wrong contentType, bad schema, symlinks)", async () => {
    const missingMeta = join(workDir, "bad-missing-meta");
    await mkdir(missingMeta, { recursive: true });
    await writeFile(join(missingMeta, "image.json"), "{}", "utf8");
    await expect(loadBundle(missingMeta, "image")).rejects.toThrow(EvalError);

    const wrongType = join(workDir, "bad-wrong-type");
    await writeBundleFiles(
      wrongType,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Bad",
            description: "Bad",
            entry: "image.json",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml("text/plain")],
        ["image.json", "{}"],
      ]),
    );
    await expect(loadBundle(wrongType, "image")).rejects.toThrow(EvalError);

    const badJson = join(workDir, "bad-json");
    await mkdir(badJson, { recursive: true });
    await writeFile(
      join(badJson, ".bundle.yaml"),
      formatBundleManifestYaml({
        title: "Bad",
        description: "Bad",
        entry: "image.json",
      }),
      "utf8",
    );
    await writeFile(
      join(badJson, ".bundle-type.yaml"),
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "utf8",
    );
    await writeFile(join(badJson, "image.json"), "{not-json", "utf8");
    await expect(loadBundle(badJson, "image")).rejects.toThrow();

    const badSchema = join(workDir, "bad-schema");
    await writeBundleFiles(
      badSchema,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Bad",
            description: "Bad",
            entry: "image.json",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image)],
        ["image.json", JSON.stringify({ schema: "wrong" })],
      ]),
    );
    await expect(loadBundle(badSchema, "image")).rejects.toThrow(EvalError);

    // Publish atomic bundle helper round-trip
    const pubDir = join(workDir, "atomic-pub");
    const pub = await publishBundleAtomically(
      pubDir,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Pub",
            description: "Pub",
            entry: "hello.txt",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml("text/plain")],
        ["hello.txt", "world"],
      ]),
      [],
    );
    expect(pub.cid).toMatch(/^bafy/);

    // Symlink rejection (best effort on Windows if symlink perms exist)
    const symDir = join(workDir, "bad-symlink");
    await mkdir(symDir, { recursive: true });
    await writeFile(join(symDir, "target.txt"), "ok", "utf8");
    try {
      await symlink(join(symDir, "target.txt"), join(symDir, "link.txt"));
      await expect(loadBundle(symDir, "image")).rejects.toThrow(EvalError);
    } catch {
      // Skip symlink assertion if host lacks symlink privilege
    }
  });
});

describe("docker, copilot adapter, mock adapter, and driver error branches", () => {
  it("handles docker buildArgs, build timeout, and build failure", () => {
    const calls: string[][] = [];
    const okBuilder: DockerCommandExecutor = {
      exec(args) {
        calls.push([...args]);
        if (args[0] === "image") {
          return {
            status: 1,
            stdout: "",
            stderr: "not found",
            timedOut: false,
          };
        }
        return { status: 0, stdout: "built", stderr: "", timedOut: false };
      },
    };
    const tag = ensureDockerImage(okBuilder, {
      imageCid: "bafybeibuildtest1234567890",
      dockerfilePath: "/tmp/Dockerfile",
      contextDir: "/tmp",
      buildArgs: { NODE_VERSION: "24" },
      secrets: [],
    });
    expect(tag).toMatch(/^ipab-eval-img:/);
    expect(calls[1]).toContain("--build-arg");
    expect(calls[1]).toContain("NODE_VERSION=24");

    const timeoutBuilder: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "image") {
          return { status: 1, stdout: "", stderr: "", timedOut: false };
        }
        return { status: null, stdout: "", stderr: "", timedOut: true };
      },
    };
    expect(() =>
      ensureDockerImage(timeoutBuilder, {
        imageCid: "bafybeitimeout",
        dockerfilePath: "Dockerfile",
        contextDir: ".",
        secrets: [],
      }),
    ).toThrow(EvalError);

    const failBuilder: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "image") {
          return { status: 1, stdout: "", stderr: "", timedOut: false };
        }
        return {
          status: 1,
          stdout: "",
          stderr: "failed with ghp_1234567890abcdef",
          timedOut: false,
        };
      },
    };
    try {
      ensureDockerImage(failBuilder, {
        imageCid: "bafybeifail",
        dockerfilePath: "Dockerfile",
        contextDir: ".",
        secrets: [],
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EvalError);
      expect((err as EvalError).message).toContain("[REDACTED]");
    }

    const args = buildDockerRunArgs({
      containerName: "c1",
      imageTag: "img:1",
      workspaceDir: "/work",
      network: "default",
      overlayDirs: [],
      envVars: { FOO: "bar" },
    });
    expect(args).not.toContain("--network=none");
    expect(args).toContain("FOO=bar");
  });

  it("handles CopilotAdapter failure/timeout paths and executeRun preflight block", async () => {
    // Preflight blocked
    await expect(
      executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "copilot",
        outDir: join(workDir, "run-preflight-fail"),
        env: {},
        doctorCommandRunner: () => ({
          status: 1,
          stdout: "",
          stderr: "no docker",
        }),
      }),
    ).rejects.toMatchObject({ exitCode: EXIT_PREFLIGHT });

    const image = await loadBundle(IMAGE_DIR, "image");
    const scenario = await loadBundle(SCENARIO_DIR, "scenario");

    // docker run fails
    const failStart: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "image")
          return { status: 0, stdout: "ok", stderr: "", timedOut: false };
        return {
          status: 1,
          stdout: "",
          stderr: "cannot start",
          timedOut: false,
        };
      },
    };
    const adFailStart = new CopilotAdapter({
      executor: failStart,
      env: { GH_TOKEN: "ghp_1234567890abcdef" },
    });
    await expect(
      adFailStart.execute({
        runId: "r-fail-start",
        image,
        overlays: [],
        scenario,
        workDir: join(workDir, "w-fail-start"),
        secrets: ["ghp_1234567890abcdef"],
      }),
    ).rejects.toMatchObject({ exitCode: EXIT_EXECUTION });

    // docker cp scenario fails
    const failCp: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "cp")
          return { status: 1, stdout: "", stderr: "cp err", timedOut: false };
        return { status: 0, stdout: "ok", stderr: "", timedOut: false };
      },
    };
    await expect(
      new CopilotAdapter({ executor: failCp, env: {} }).execute({
        runId: "r-fail-cp",
        image,
        overlays: [],
        scenario,
        workDir: join(workDir, "w-fail-cp"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "DOCKER_COPY_FAILED" });

    // setup timeout & setup failure
    const setupTimeout: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "exec" && args[2] === "node") {
          return { status: null, stdout: "", stderr: "", timedOut: true };
        }
        return { status: 0, stdout: "ok", stderr: "", timedOut: false };
      },
    };
    await expect(
      new CopilotAdapter({ executor: setupTimeout, env: {} }).execute({
        runId: "r-setup-to",
        image,
        overlays: [],
        scenario,
        workDir: join(workDir, "w-setup-to"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ exitCode: EXIT_TIMEOUT });

    const setupFail: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "exec" && args[2] === "node") {
          return {
            status: 1,
            stdout: "",
            stderr: "setup boom",
            timedOut: false,
          };
        }
        return { status: 0, stdout: "ok", stderr: "", timedOut: false };
      },
    };
    await expect(
      new CopilotAdapter({ executor: setupFail, env: {} }).execute({
        runId: "r-setup-fail",
        image,
        overlays: [],
        scenario,
        workDir: join(workDir, "w-setup-fail"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    // Turn timeout triggers RUN_TIMEOUT in executeRun while saving partial bundle
    const turnTimeout: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "exec" && args[2] === "copilot") {
          return { status: null, stdout: "", stderr: "", timedOut: true };
        }
        return { status: 0, stdout: "ok", stderr: "", timedOut: false };
      },
    };
    await expect(
      executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "copilot",
        outDir: join(workDir, "run-turn-timeout"),
        env: { COPILOT_GITHUB_TOKEN: "ghp_1234567890abcdef" },
        doctorCommandRunner: () => ({
          status: 0,
          stdout: "Docker version 29.0.0",
          stderr: "",
        }),
        dockerExecutor: turnTimeout,
      }),
    ).rejects.toMatchObject({ code: "RUN_TIMEOUT", exitCode: EXIT_TIMEOUT });

    // Turn non-zero exit produces status "failed"
    const turnFail: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "exec" && args[2] === "copilot") {
          return {
            status: 1,
            stdout: "",
            stderr: "agent error",
            timedOut: false,
          };
        }
        return { status: 0, stdout: "ok", stderr: "", timedOut: false };
      },
    };
    const failedRun = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: SCENARIO_DIR,
      adapter: "copilot",
      outDir: join(workDir, "run-turn-failed"),
      env: { COPILOT_GITHUB_TOKEN: "ghp_1234567890abcdef" },
      doctorCommandRunner: () => ({
        status: 0,
        stdout: "Docker version 29.0.0",
        stderr: "",
      }),
      dockerExecutor: turnFail,
    });
    expect(failedRun.manifest.status).toBe("failed");
    expect(failedRun.manifest.telemetry.tool_calls_failed).toBe(2);
  });

  it("handles MockAdapter synthetic turns (no mockScript) and script failures", async () => {
    const simpleScenario = join(workDir, "simple-scenario");
    await writeBundleFiles(
      simpleScenario,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Simple",
            description: "No mock script",
            entry: BUNDLE_ENTRIES.scenario,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.scenario),
        ],
        [
          BUNDLE_ENTRIES.scenario,
          JSON.stringify({
            schema: "ipab-eval/scenario@1",
            name: "simple",
            workspaceDir: "/workspace",
            network: "none",
            timeoutSec: 30,
            snapshotPaths: ["missing-dir"],
            turns: [{ id: "t1", prompt: "Hello ghp_1234567890abcdef" }],
          }),
        ],
      ]),
    );
    const simpleRun = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: simpleScenario,
      adapter: "mock",
      outDir: join(workDir, "run-simple"),
    });
    expect(simpleRun.manifest.redactionCount).toBe(1);
    expect(simpleRun.manifest.telemetry.turns_total).toBe(1);

    // Failing setup script
    const failSetupScenario = join(workDir, "fail-setup-scenario");
    await writeBundleFiles(
      failSetupScenario,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "FailSetup",
            description: "Fail setup",
            entry: BUNDLE_ENTRIES.scenario,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.scenario),
        ],
        [
          BUNDLE_ENTRIES.scenario,
          JSON.stringify({
            schema: "ipab-eval/scenario@1",
            name: "fail-setup",
            workspaceDir: "/workspace",
            network: "none",
            timeoutSec: 30,
            setupScript: "setup.mjs",
            snapshotPaths: ["out"],
            turns: [{ id: "t1", prompt: "hi" }],
          }),
        ],
        ["setup.mjs", "console.error('boom'); process.exit(2);"],
      ]),
    );
    await expect(
      executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: failSetupScenario,
        adapter: "mock",
        outDir: join(workDir, "run-fail-setup"),
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    // Failing mock script
    const failMockScenario = join(workDir, "fail-mock-scenario");
    await writeBundleFiles(
      failMockScenario,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "FailMock",
            description: "Fail mock",
            entry: BUNDLE_ENTRIES.scenario,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.scenario),
        ],
        [
          BUNDLE_ENTRIES.scenario,
          JSON.stringify({
            schema: "ipab-eval/scenario@1",
            name: "fail-mock",
            workspaceDir: "/workspace",
            network: "none",
            timeoutSec: 30,
            mockScript: "mock.mjs",
            snapshotPaths: ["out"],
            turns: [{ id: "t1", prompt: "hi" }],
          }),
        ],
        ["mock.mjs", "console.error('mock fail'); process.exit(3);"],
      ]),
    );
    await expect(
      executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: failMockScenario,
        adapter: "mock",
        outDir: join(workDir, "run-fail-mock"),
      }),
    ).rejects.toMatchObject({ code: "MOCK_RUN_FAILED" });
  });
});

describe("grader host error branches, diff transitions, opener HTTP methods, and CLI flags", () => {
  async function makeCustomGrader(
    name: string,
    code?: string,
  ): Promise<string> {
    const dir = join(workDir, `grader-${name}`);
    const files = new Map<string, string>([
      [
        ".bundle.yaml",
        formatBundleManifestYaml({
          title: name,
          description: name,
          entry: BUNDLE_ENTRIES.grader,
        }),
      ],
      [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader)],
      [
        BUNDLE_ENTRIES.grader,
        JSON.stringify({
          schema: "ipab-eval/grader@1",
          name,
          entrypoint: "grade.mjs",
        }),
      ],
    ]);
    if (code !== undefined) {
      files.set("grade.mjs", code);
    }
    await writeBundleFiles(dir, files);
    return dir;
  }

  it("handles grader load/export/runtime/output failures", async () => {
    const runRes = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-for-grader-errs"),
    });

    const gMissing = await makeCustomGrader("missing-entry");
    await expect(
      executeScore({
        runDir: runRes.dir,
        graderDir: gMissing,
        outDir: join(workDir, "sc-missing"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_LOAD_FAILED" });

    const gNoExport = await makeCustomGrader(
      "no-export",
      "export const x = 1;",
    );
    await expect(
      executeScore({
        runDir: runRes.dir,
        graderDir: gNoExport,
        outDir: join(workDir, "sc-noexport"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_INVALID_EXPORT" });

    const gThrows = await makeCustomGrader(
      "throws",
      "export function grade() { throw new Error('kaboom'); }",
    );
    await expect(
      executeScore({
        runDir: runRes.dir,
        graderDir: gThrows,
        outDir: join(workDir, "sc-throws"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_EXECUTION_FAILED" });

    const gBadOut = await makeCustomGrader(
      "bad-out",
      "export function grade() { return { nope: true }; }",
    );
    await expect(
      executeScore({
        runDir: runRes.dir,
        graderDir: gBadOut,
        outDir: join(workDir, "sc-badout"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });
  });

  it("covers FAIL->PASS and FAIL->FAIL diff transitions, opener 405/400/HEAD, and CLI help/errors", async () => {
    const ovFail = join(workDir, "ov-fail-diff");
    await writeBundleFiles(
      ovFail,
      new Map([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "ov-fail",
            description: "ov-fail",
            entry: BUNDLE_ENTRIES.overlay,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.overlay),
        ],
        [
          BUNDLE_ENTRIES.overlay,
          JSON.stringify({
            schema: "ipab-eval/overlay@1",
            name: "ov-fail",
            targetPath: "harness",
          }),
        ],
        ["harness/mock-case.json", JSON.stringify({ mode: "omit-B" })],
      ]),
    );

    const runFail = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [ovFail],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-diff-fail"),
    });
    const runPass = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-diff-pass"),
    });

    const scoreFail1 = await executeScore({
      runDir: runFail.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-diff-fail1"),
    });
    const scoreFail2 = await executeScore({
      runDir: runFail.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-diff-fail2"),
    });
    const scorePass = await executeScore({
      runDir: runPass.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-diff-pass"),
    });

    const bFail1 = await loadBundle(scoreFail1.dir, "score");
    const bFail2 = await loadBundle(scoreFail2.dir, "score");
    const bPass = await loadBundle(scorePass.dir, "score");

    const diff = computeCompareManifest(bFail1, [bPass, bFail2]);
    expect(diff.regressionGatePassed).toBe(true);
    expect(diff.candidates[0]?.verdictTransition).toBe("FAIL->PASS");
    expect(diff.candidates[1]?.verdictTransition).toBe("FAIL->FAIL");

    // Opener HEAD, 405, 400
    const cmp = await executeCompare({
      baselineDir: scoreFail1.dir,
      candidateDirs: [scorePass.dir],
      outDir: join(workDir, "cmp-opener-edge"),
    });
    const opener = await startCompareOpener(cmp.dir);
    try {
      const headRes = await fetch(`${opener.url}/`, { method: "HEAD" });
      expect(headRes.status).toBe(200);

      const postRes = await fetch(`${opener.url}/`, { method: "POST" });
      expect(postRes.status).toBe(405);

      const badPct = await fetch(`${opener.url}/%E0%A4%A`);
      expect(badPct.status).toBe(400);
    } finally {
      await opener.close();
    }

    // CLI help, unknown command, doctor --json
    const logs: string[] = [];
    const errs: string[] = [];
    const io = {
      stdout: (s: string) => logs.push(s),
      stderr: (s: string) => errs.push(s),
    };
    expect(await runCli(["--help"], io)).toBe(0);
    expect(await runCli([], io)).toBe(0);
    expect(await runCli(["unknown-cmd"], io)).not.toBe(0);
    expect(await runCli(["doctor", "--adapter", "mock", "--json"], io)).toBe(0);
    expect(await runCli(["doctor", "--adapter", "mock"], io)).toBe(0);
    expect(await runCli(["doctor", "--adapter"], io)).toBe(2);
    expect(await runCli(["doctor", "--adapter", "bogus"], io)).toBe(2);
    expect(await runCli(["doctor", "--nope"], io)).toBe(2);
    expect(
      await runCli(["doctor", "--adapter", "copilot"], {
        ...io,
        env: {},
        doctorCommandRunner: () => ({ status: 1, stdout: "", stderr: "no" }),
      }),
    ).toBe(EXIT_PREFLIGHT);

    // run CLI branches
    expect(await runCli(["run", "--image", IMAGE_DIR], io)).toBe(2);
    expect(await runCli(["run", "--nope"], io)).toBe(2);
    const cliRunOut = join(workDir, "cli-run-json");
    expect(
      await runCli(
        [
          "run",
          "--image",
          IMAGE_DIR,
          "--overlay",
          ovFail,
          "--scenario",
          SCENARIO_DIR,
          "--adapter",
          "mock",
          "--out",
          cliRunOut,
          "--json",
        ],
        io,
      ),
    ).toBe(0);

    // score CLI branches (FAIL returns non-zero, --json, bad flags)
    expect(await runCli(["score", cliRunOut], io)).toBe(2);
    expect(await runCli(["score", "--nope"], io)).toBe(2);
    expect(await runCli(["score", cliRunOut, "extra"], io)).toBe(2);
    expect(
      await runCli(
        [
          "score",
          cliRunOut,
          "--grader",
          GRADER_DIR,
          "--out",
          join(workDir, "cli-score-fail-json"),
          "--json",
        ],
        io,
      ),
    ).toBe(1);

    // compare CLI branches
    expect(await runCli(["compare", scoreFail1.dir], io)).toBe(2);
    expect(await runCli(["compare", "--nope"], io)).toBe(2);
    expect(
      await runCli(
        [
          "compare",
          scoreFail1.dir,
          scorePass.dir,
          "--out",
          join(workDir, "cmp-cli-json"),
          "--json",
        ],
        io,
      ),
    ).toBe(0);
    expect(
      await runCli(
        [
          "compare",
          scoreFail1.dir,
          scorePass.dir,
          "--out",
          join(workDir, "cmp-cli-text"),
        ],
        io,
      ),
    ).toBe(0);
  });

  it("covers doctor warn/fail combinations, archive unsafe roots, bundle metadata errors, diff empty candidates, and opener MIME types", async () => {
    const { homedir } = await import("node:os");
    const { parse } = await import("node:path");
    const { formatDoctorReportText, runDoctor } =
      await import("../src/doctor.js");
    const { defaultDockerExecutor } = await import("../src/run/docker.js");

    // defaultDockerExecutor smoke (never fails test even if docker absent)
    const ver = defaultDockerExecutor.exec(["--version"], { timeoutMs: 5000 });
    expect(typeof ver.timedOut).toBe("boolean");

    // doctor: bad node version, mock with missing docker CLI, mock with daemon down, copilot non-explicit auth warn
    const oldNode = runDoctor({
      adapter: "mock",
      nodeVersion: "v20.10.0",
      runCommand: () => ({ status: 1, stdout: "", stderr: "missing" }),
    });
    expect(oldNode.ok).toBe(false);
    expect(formatDoctorReportText(oldNode)).toContain("[FAIL]");
    expect(formatDoctorReportText(oldNode)).toContain("[WARN]");

    const mockDaemonDown = runDoctor({
      adapter: "mock",
      runCommand: (_cmd, args) =>
        args[0] === "--version"
          ? { status: 0, stdout: "", stderr: "" }
          : { status: 1, stdout: "", stderr: "down" },
    });
    expect(mockDaemonDown.ok).toBe(true);

    const copilotSoftAuth = runDoctor({
      adapter: "copilot",
      explicitAdapter: false,
      env: {},
      runCommand: (cmd) =>
        cmd === "docker"
          ? { status: 0, stdout: "", stderr: "" }
          : { status: 1, stdout: "", stderr: "no gh" },
    });
    expect(copilotSoftAuth.ok).toBe(true);

    // archive unsafe roots
    await expect(assertSafeOutputDir(parse(workDir).root, [])).rejects.toThrow(
      EvalError,
    );
    await expect(assertSafeOutputDir(homedir(), [])).rejects.toThrow(EvalError);
    await expect(
      assertSafeOutputDir(join(homedir(), ".ssh", "eval-out"), []),
    ).rejects.toThrow(EvalError);

    // bundle metadata edge errors
    const missingType = join(workDir, "b-missing-type");
    await mkdir(missingType, { recursive: true });
    await writeFile(
      join(missingType, ".bundle.yaml"),
      formatBundleManifestYaml({
        title: "t",
        description: "d",
        entry: "image.json",
      }),
      "utf8",
    );
    await expect(loadBundle(missingType, "image")).rejects.toMatchObject({
      code: "BUNDLE_MISSING_TYPE",
    });

    const badMeta = join(workDir, "b-bad-meta");
    await mkdir(badMeta, { recursive: true });
    await writeFile(join(badMeta, ".bundle.yaml"), ":::bad::yaml", "utf8");
    await writeFile(join(badMeta, ".bundle-type.yaml"), ":::bad", "utf8");
    await expect(loadBundle(badMeta, "image")).rejects.toMatchObject({
      code: "BUNDLE_INVALID_METADATA",
    });

    const badEntry = join(workDir, "b-bad-entry");
    await mkdir(badEntry, { recursive: true });
    await writeFile(
      join(badEntry, ".bundle.yaml"),
      formatBundleManifestYaml({
        title: "t",
        description: "d",
        entry: "other.json",
      }),
      "utf8",
    );
    await writeFile(
      join(badEntry, ".bundle-type.yaml"),
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "utf8",
    );
    await expect(loadBundle(badEntry, "image")).rejects.toMatchObject({
      code: "BUNDLE_ENTRY_MISMATCH",
    });

    const missingData = join(workDir, "b-missing-data");
    await mkdir(missingData, { recursive: true });
    await writeFile(
      join(missingData, ".bundle.yaml"),
      formatBundleManifestYaml({
        title: "t",
        description: "d",
        entry: "image.json",
      }),
      "utf8",
    );
    await writeFile(
      join(missingData, ".bundle-type.yaml"),
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "utf8",
    );
    await expect(loadBundle(missingData, "image")).rejects.toMatchObject({
      code: "BUNDLE_MISSING_ENTRY",
    });

    const missingIndexCompare = join(workDir, "b-missing-index-compare");
    await mkdir(missingIndexCompare, { recursive: true });
    await writeFile(
      join(missingIndexCompare, ".bundle.yaml"),
      formatBundleManifestYaml({
        title: "t",
        description: "d",
        entry: "index.html",
      }),
      "utf8",
    );
    await writeFile(
      join(missingIndexCompare, ".bundle-type.yaml"),
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.compare),
      "utf8",
    );
    await writeFile(join(missingIndexCompare, "compare.json"), "{}", "utf8");
    await expect(
      loadBundle(missingIndexCompare, "compare"),
    ).rejects.toMatchObject({ code: "BUNDLE_MISSING_ENTRY" });

    // diff: empty candidates
    const scoreRun = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-empty-diff"),
    });
    const scoreBase = await executeScore({
      runDir: scoreRun.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-empty-diff"),
    });
    const loadedBase = await loadBundle(scoreBase.dir, "score");
    expect(() => computeCompareManifest(loadedBase, [])).toThrow(EvalError);

    // opener MIME types (.css, .js, .json, .md, .bin, 404)
    const cmpDir = join(workDir, "cmp-mime");
    await executeCompare({
      baselineDir: scoreBase.dir,
      candidateDirs: [scoreBase.dir],
      outDir: cmpDir,
    });
    await writeFile(join(cmpDir, "extra.bin"), "raw", "utf8");
    await writeFile(join(cmpDir, "note.txt"), "txt", "utf8");
    const opener = await startCompareOpener(cmpDir);
    try {
      const cssRes = await fetch(`${opener.url}/viewer.css`);
      expect(cssRes.headers.get("content-type")).toContain("text/css");
      const jsRes = await fetch(`${opener.url}/viewer.js`);
      expect(jsRes.headers.get("content-type")).toContain(
        "application/javascript",
      );
      const jsonRes = await fetch(`${opener.url}/compare.json`);
      expect(jsonRes.headers.get("content-type")).toContain("application/json");
      const mdRes = await fetch(`${opener.url}/scores/baseline/report.md`);
      expect(mdRes.headers.get("content-type")).toContain("text/markdown");
      const txtRes = await fetch(`${opener.url}/note.txt`);
      expect(txtRes.headers.get("content-type")).toContain(
        "application/octet-stream",
      );
      const yamlRes = await fetch(`${opener.url}/.bundle.yaml`);
      expect(yamlRes.status).toBe(200);
      const notFound = await fetch(`${opener.url}/does-not-exist.xyz`);
      expect(notFound.status).toBe(404);
    } finally {
      await opener.close();
    }
  });

  it("covers MockAdapter setup/mock error+timeout/no-mockScript/missing-telemetry, cid directory edge cases, and diff asymmetric gates/dims/telemetry", async () => {
    const { computePmoDirectoryCid } = await import("../src/cid.js");
    const { MockAdapter } = await import("../src/run/adapters/mock.js");

    // cid: empty directory throws, nested directory with .DS_Store succeeds
    const emptyDir = join(workDir, "cid-empty");
    await mkdir(emptyDir, { recursive: true });
    await expect(computePmoDirectoryCid(emptyDir)).rejects.toMatchObject({
      code: "CID_ERROR",
    });

    const nestedDir = join(workDir, "cid-nested");
    await mkdir(join(nestedDir, "sub"), { recursive: true });
    await writeFile(join(nestedDir, ".DS_Store"), "ignore", "utf8");
    await writeFile(join(nestedDir, "b.txt"), "b", "utf8");
    await writeFile(join(nestedDir, "a.txt"), "a", "utf8");
    await writeFile(join(nestedDir, "sub", "c.txt"), "c", "utf8");
    const nestedCid = await computePmoDirectoryCid(nestedDir);
    expect(nestedCid).toMatch(/^bafy/);

    // Helper to build a scenario bundle
    async function makeScenario(
      name: string,
      data: Record<string, unknown>,
      extraFiles: Record<string, string>,
    ): Promise<string> {
      const dir = join(workDir, name);
      const files = new Map<string, Uint8Array>([
        [
          ".bundle.yaml",
          new TextEncoder().encode(
            formatBundleManifestYaml({
              title: name,
              description: name,
              entry: "scenario.json",
            }),
          ),
        ],
        [
          ".bundle-type.yaml",
          new TextEncoder().encode(
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.scenario),
          ),
        ],
        ["scenario.json", new TextEncoder().encode(JSON.stringify(data))],
      ]);
      for (const [k, v] of Object.entries(extraFiles)) {
        files.set(k, new TextEncoder().encode(v));
      }
      await writeBundleFiles(dir, files);
      return dir;
    }

    const imgLoaded = await loadBundle(IMAGE_DIR, "image");
    const mockAdapter = new MockAdapter();

    // 1) No mockScript + missing snapshotPath -> built-in turns loop
    const scNoMockDir = await makeScenario(
      "sc-no-mock",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-no-mock",
        version: "1.0.0",
        timeoutSec: 5,
        turns: [{ id: "t1", prompt: "hello secret123" }],
        snapshotPaths: ["does-not-exist"],
      },
      {},
    );
    const scNoMock = await loadBundle(scNoMockDir, "scenario");
    const noMockRes = await mockAdapter.execute({
      runId: "r-nomock",
      image: imgLoaded,
      overlays: [],
      scenario: scNoMock,
      workDir: join(workDir, "wd-nomock"),
      secrets: ["secret123"],
    });
    expect(noMockRes.transcript.length).toBe(2);
    expect(noMockRes.redactionCount).toBe(1);

    // 2) Setup script fails
    const scSetupFailDir = await makeScenario(
      "sc-setup-fail",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-setup-fail",
        version: "1.0.0",
        timeoutSec: 5,
        setupScript: "setup.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
      },
      { "setup.mjs": 'console.error("boom"); process.exit(1);' },
    );
    await expect(
      mockAdapter.execute({
        runId: "r-sf",
        image: imgLoaded,
        overlays: [],
        scenario: await loadBundle(scSetupFailDir, "scenario"),
        workDir: join(workDir, "wd-sf"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    // 3) Setup script timeout
    const scSetupToDir = await makeScenario(
      "sc-setup-to",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-setup-to",
        version: "1.0.0",
        timeoutSec: 1,
        setupScript: "setup.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
      },
      { "setup.mjs": "setTimeout(() => {}, 10000);" },
    );
    await expect(
      mockAdapter.execute({
        runId: "r-sto",
        image: imgLoaded,
        overlays: [],
        scenario: await loadBundle(scSetupToDir, "scenario"),
        workDir: join(workDir, "wd-sto"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_TIMEOUT" });

    // 4) Mock script fails
    const scMockFailDir = await makeScenario(
      "sc-mock-fail",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-mock-fail",
        version: "1.0.0",
        timeoutSec: 5,
        mockScript: "mock.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
      },
      { "mock.mjs": 'console.error("mock boom"); process.exit(2);' },
    );
    await expect(
      mockAdapter.execute({
        runId: "r-mf",
        image: imgLoaded,
        overlays: [],
        scenario: await loadBundle(scMockFailDir, "scenario"),
        workDir: join(workDir, "wd-mf"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "MOCK_RUN_FAILED" });

    // 5) Mock script timeout
    const scMockToDir = await makeScenario(
      "sc-mock-to",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-mock-to",
        version: "1.0.0",
        timeoutSec: 1,
        mockScript: "mock.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
      },
      { "mock.mjs": "setTimeout(() => {}, 10000);" },
    );
    await expect(
      mockAdapter.execute({
        runId: "r-mto",
        image: imgLoaded,
        overlays: [],
        scenario: await loadBundle(scMockToDir, "scenario"),
        workDir: join(workDir, "wd-mto"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "MOCK_RUN_TIMEOUT" });

    // 6) Mock script writes transcript with blank line and NO telemetry file -> fallback catch
    const scNoTelDir = await makeScenario(
      "sc-no-tel",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-no-tel",
        version: "1.0.0",
        timeoutSec: 5,
        mockScript: "mock.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
      },
      {
        "mock.mjs":
          'import { writeFileSync } from "node:fs"; writeFileSync(process.env.IPAB_EVAL_TRANSCRIPT_OUT, JSON.stringify({ seq: 1, ts: "2026-01-01T00:00:00.000Z", turnId: "t1", kind: "assistant_message", text: "ok" }) + "\\n\\n");',
      },
    );
    const noTelRes = await mockAdapter.execute({
      runId: "r-notel",
      image: imgLoaded,
      overlays: [],
      scenario: await loadBundle(scNoTelDir, "scenario"),
      workDir: join(workDir, "wd-notel"),
      secrets: [],
    });
    expect(noTelRes.telemetry.turns_total).toBe(1);

    // 7) Mock script writes empty {} telemetry file -> exercises all ?? defaults
    const scPartialTelDir = await makeScenario(
      "sc-part-tel",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-part-tel",
        version: "1.0.0",
        timeoutSec: 5,
        mockScript: "mock.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
      },
      {
        "mock.mjs":
          'import { writeFileSync } from "node:fs"; writeFileSync(process.env.IPAB_EVAL_TRANSCRIPT_OUT, ""); writeFileSync(process.env.IPAB_EVAL_TELEMETRY_OUT, "{}");',
      },
    );
    const partTelRes = await mockAdapter.execute({
      runId: "r-parttel",
      image: imgLoaded,
      overlays: [],
      scenario: await loadBundle(scPartialTelDir, "scenario"),
      workDir: join(workDir, "wd-parttel"),
      secrets: [],
    });
    expect(partTelRes.telemetry.tool_calls_total).toBe(0);

    // 8) Diff with asymmetric hardGates, dimensions, and telemetry keys
    const fakeScoreBase = {
      dir: "/base",
      cid: "bafybase",
      kind: "score" as const,
      contentType: BUNDLE_CONTENT_TYPES.score,
      title: "b",
      entry: "score.json",
      manifest: { title: "b", description: "b", entry: "score.json" },
      files: new Map<string, Uint8Array>(),
      data: {
        schema: "ipab-eval/score@1" as const,
        scoredAt: "2026-01-01T00:00:00.000Z",
        verdict: "FAIL" as const,
        hardGatesPassed: true,
        dimensionPassCount: 0,
        dimensionTotalCount: 1,
        grader: { name: "g", version: "1.0.0", cid: "bafygrader" },
        run: {
          runId: "r1",
          cid: "bafyrun1",
          adapter: "mock" as const,
        },
        image: { name: "img", cid: "bafyimg" },
        overlays: [],
        scenario: { name: "sc", cid: "bafysc" },
        hardGates: [
          { id: "G_ONLY_BASE", label: "Base Gate", passed: true, reason: "ok" },
        ],
        dimensions: [
          {
            id: "D_ONLY_BASE",
            label: "Base Dim",
            passed: true,
            score: 1,
            maxScore: 1,
            reason: "ok",
          },
        ],
        telemetry: { only_base: 5 },
        notes: [],
      },
    };
    const fakeScoreCand = {
      ...fakeScoreBase,
      dir: "/cand",
      cid: "bafycand",
      data: {
        ...fakeScoreBase.data,
        verdict: "PASS" as const,
        hardGates: [
          {
            id: "G_ONLY_CAND",
            label: "Cand Gate",
            passed: true,
            reason: "ok",
          },
        ],
        dimensions: [
          {
            id: "D_ONLY_CAND",
            label: "Cand Dim",
            passed: true,
            score: 1,
            maxScore: 1,
            reason: "ok",
          },
        ],
        telemetry: { only_cand: 10 },
      },
    };
    const asymCmp = computeCompareManifest(fakeScoreBase, [fakeScoreCand]);
    expect(asymCmp.candidates[0]?.hardGateDiffs.length).toBe(2);
    expect(asymCmp.candidates[0]?.dimensionDiffs.length).toBe(2);
    expect(asymCmp.candidates[0]?.telemetryDeltas.length).toBe(2);
  });

  it("covers executeRun copilot path, timeout partial publish, CopilotAdapter branches, doctor exact versions, and bundle root checks", async () => {
    const { runDoctor } = await import("../src/doctor.js");
    const { readSafeDirectoryFiles } = await import("../src/bundle.js");
    const { CopilotAdapter } = await import("../src/run/adapters/copilot.js");

    // doctor exact branches
    expect(
      runDoctor({
        adapter: "mock",
        nodeVersion: "invalid",
        runCommand: () => ({ status: 0, stdout: "", stderr: "" }),
      }).ok,
    ).toBe(false);
    expect(
      runDoctor({
        adapter: "copilot",
        nodeVersion: "v22.20.0",
        env: {},
        runCommand: () => ({ status: 0, stdout: "", stderr: "" }),
      }).ok,
    ).toBe(true);
    // default command runner smoke
    expect(runDoctor({ adapter: "mock" }).ok).toBe(true);

    // bundle root checks
    await expect(
      readSafeDirectoryFiles(join(workDir, "no-such-bundle")),
    ).rejects.toMatchObject({ code: "BUNDLE_NOT_FOUND" });
    const regFile = join(workDir, "plain-file.txt");
    await writeFile(regFile, "x", "utf8");
    await expect(readSafeDirectoryFiles(regFile)).rejects.toMatchObject({
      code: "BUNDLE_INVALID_ROOT",
    });

    // Image with non-"." context + buildArgs
    const customImgDir = join(workDir, "img-custom-ctx");
    await writeBundleFiles(
      customImgDir,
      new Map<string, Uint8Array>([
        [
          ".bundle.yaml",
          new TextEncoder().encode(
            formatBundleManifestYaml({
              title: "img",
              description: "img",
              entry: "image.json",
            }),
          ),
        ],
        [
          ".bundle-type.yaml",
          new TextEncoder().encode(
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
          ),
        ],
        [
          "image.json",
          new TextEncoder().encode(
            JSON.stringify({
              schema: "ipab-eval/image@1",
              name: "img-ctx",
              version: "1.0.0",
              dockerfile: "ctx/Dockerfile",
              context: "ctx",
              buildArgs: { NODE_ENV: "production" },
            }),
          ),
        ],
        ["ctx/Dockerfile", new TextEncoder().encode("FROM node:22\n")],
      ]),
    );

    const ovDir = join(workDir, "ov-copilot");
    await writeBundleFiles(
      ovDir,
      new Map<string, Uint8Array>([
        [
          ".bundle.yaml",
          new TextEncoder().encode(
            formatBundleManifestYaml({
              title: "ov",
              description: "ov",
              entry: "overlay.json",
            }),
          ),
        ],
        [
          ".bundle-type.yaml",
          new TextEncoder().encode(
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.overlay),
          ),
        ],
        [
          "overlay.json",
          new TextEncoder().encode(
            JSON.stringify({
              schema: "ipab-eval/overlay@1",
              name: "ov-copilot",
              version: "1.0.0",
              kind: "skill",
              targetPath: "/eval/overlays/ov",
            }),
          ),
        ],
      ]),
    );

    const okDoctor = () => ({ status: 0, stdout: "24.0.0", stderr: "" });

    // executeRun preflight blocked
    await expect(
      executeRun({
        imageDir: customImgDir,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "copilot",
        outDir: join(workDir, "run-preflight-fail"),
        env: {},
        doctorCommandRunner: () => ({ status: 1, stdout: "", stderr: "no" }),
      }),
    ).rejects.toMatchObject({ code: "PREFLIGHT_BLOCKED" });

    // executeRun with copilot adapter that times out on turn -> publishes partial bundle & throws RUN_TIMEOUT
    await expect(
      executeRun({
        imageDir: customImgDir,
        overlayDirs: [ovDir],
        scenarioDir: SCENARIO_DIR,
        adapter: "copilot",
        outDir: join(workDir, "run-copilot-timeout"),
        env: { GH_TOKEN: "ghp_secret_tok" },
        doctorCommandRunner: okDoctor,
        dockerExecutor: {
          exec(args) {
            if (args[0] === "exec" && args[2] === "copilot") {
              return { status: null, stdout: "", stderr: "", timedOut: true };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      }),
    ).rejects.toMatchObject({ code: "RUN_TIMEOUT" });

    // CopilotAdapter error branches: docker run fail, cp fail, setup timeout, setup fail, turn fail
    const imgLoaded = await loadBundle(customImgDir, "image");
    const scLoaded = await loadBundle(SCENARIO_DIR, "scenario");

    await expect(
      new CopilotAdapter({
        env: {},
        executor: {
          exec(args) {
            if (args[0] === "run") {
              return {
                status: 1,
                stdout: "",
                stderr: "run err",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      }).execute({
        runId: "r-c1",
        image: imgLoaded,
        overlays: [],
        scenario: scLoaded,
        workDir: join(workDir, "wd-c1"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "DOCKER_RUN_FAILED" });

    await expect(
      new CopilotAdapter({
        env: {},
        executor: {
          exec(args) {
            if (args[0] === "cp") {
              return {
                status: 1,
                stdout: "",
                stderr: "cp err",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      }).execute({
        runId: "r-c2",
        image: imgLoaded,
        overlays: [],
        scenario: scLoaded,
        workDir: join(workDir, "wd-c2"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "DOCKER_COPY_FAILED" });

    await expect(
      new CopilotAdapter({
        env: {},
        executor: {
          exec(args) {
            if (args[0] === "exec" && args[2] === "node") {
              return { status: null, stdout: "", stderr: "", timedOut: true };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      }).execute({
        runId: "r-c3",
        image: imgLoaded,
        overlays: [],
        scenario: scLoaded,
        workDir: join(workDir, "wd-c3"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_TIMEOUT" });

    await expect(
      new CopilotAdapter({
        env: {},
        executor: {
          exec(args) {
            if (args[0] === "exec" && args[2] === "node") {
              return {
                status: 1,
                stdout: "setup err",
                stderr: "",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          },
        },
      }).execute({
        runId: "r-c4",
        image: imgLoaded,
        overlays: [],
        scenario: scLoaded,
        workDir: join(workDir, "wd-c4"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    const turnFailRes = await new CopilotAdapter({
      env: {},
      executor: {
        exec(args) {
          if (args[0] === "exec" && args[2] === "copilot") {
            return {
              status: 1,
              stdout: "",
              stderr: "agent err",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "ok", stderr: "", timedOut: false };
        },
      },
    }).execute({
      runId: "r-c5",
      image: imgLoaded,
      overlays: [],
      scenario: scLoaded,
      workDir: join(workDir, "wd-c5"),
      secrets: [],
    });
    expect(turnFailRes.status).toBe("failed");
    expect(turnFailRes.telemetry.tool_calls_failed).toBeGreaterThan(0);
  });

  it("covers docker helpers, opener HTTP methods/400/HEAD, compare viewerScriptOverride, and CLI JSON score/compare", async () => {
    const { defaultDockerExecutor, buildDockerRunArgs, ensureDockerImage } =
      await import("../src/run/docker.js");
    const { startCompareOpener } = await import("../src/opener/opener.js");
    const { executeCompare } = await import("../src/compare/pack.js");

    // defaultDockerExecutor smoke
    const ver = defaultDockerExecutor.exec(["--version"], { timeoutMs: 5_000 });
    expect(typeof ver.timedOut).toBe("boolean");

    // buildDockerRunArgs with network: "none"
    const runArgs = buildDockerRunArgs({
      containerName: "c1",
      imageTag: "img:1",
      workspaceDir: "/work",
      network: "none",
      overlayDirs: [{ hostDir: "/h", containerPath: "/c" }],
      envVars: { K: "V" },
    });
    expect(runArgs).toContain("--network=none");

    // ensureDockerImage buildArgs + success / timeout / fail
    const builtTag = ensureDockerImage(
      {
        exec(args) {
          if (args[0] === "image") {
            return { status: 1, stdout: "", stderr: "", timedOut: false };
          }
          return { status: 0, stdout: "ok", stderr: "", timedOut: false };
        },
      },
      {
        imageCid: "bafybuild123",
        dockerfilePath: "Dockerfile",
        contextDir: ".",
        buildArgs: { A: "1" },
        secrets: [],
      },
    );
    expect(builtTag).toContain("ipab-eval-img:");

    expect(() =>
      ensureDockerImage(
        {
          exec(args) {
            if (args[0] === "image") {
              return { status: 1, stdout: "", stderr: "", timedOut: false };
            }
            return { status: null, stdout: "", stderr: "", timedOut: true };
          },
        },
        {
          imageCid: "bafybuildtimeout",
          dockerfilePath: "Dockerfile",
          contextDir: ".",
          secrets: [],
        },
      ),
    ).toThrow(/timed out/i);

    expect(() =>
      ensureDockerImage(
        {
          exec(args) {
            if (args[0] === "image") {
              return { status: 1, stdout: "", stderr: "", timedOut: false };
            }
            return { status: 1, stdout: "", stderr: "", timedOut: false };
          },
        },
        {
          imageCid: "bafybuildfail",
          dockerfilePath: "Dockerfile",
          contextDir: ".",
          secrets: [],
        },
      ),
    ).toThrow(/failed/i);

    // Build a compare bundle with viewerScriptOverride + test opener 405, 400, HEAD, query string
    const runOut = join(workDir, "cli-json-run");
    const scoreOut = join(workDir, "cli-json-score");
    const cmpOut = join(workDir, "cli-json-cmp");
    const logs: string[] = [];
    const io = {
      stdout: (s: string) => {
        logs.push(s);
      },
      stderr: (s: string) => {
        logs.push(s);
      },
    };
    const rCode = await runCli(
      [
        "run",
        "--image",
        IMAGE_DIR,
        "--scenario",
        SCENARIO_DIR,
        "--adapter",
        "mock",
        "--out",
        runOut,
        "--json",
      ],
      io,
    );
    expect(rCode).toBe(0);
    const sCode = await runCli(
      ["score", runOut, "--grader", GRADER_DIR, "--out", scoreOut, "--json"],
      io,
    );
    expect(sCode).toBe(0);
    const cCode = await runCli(
      ["compare", scoreOut, scoreOut, "--out", cmpOut, "--json"],
      io,
    );
    expect(cCode).toBe(0);

    const cmpOverrideDir = join(workDir, "cmp-override");
    await executeCompare({
      baselineDir: scoreOut,
      candidateDirs: [scoreOut],
      outDir: cmpOverrideDir,
      viewerScriptOverride: "/* override */",
    });

    const opener = await startCompareOpener(cmpOverrideDir, 0);
    try {
      const postRes = await fetch(`${opener.url}/index.html`, {
        method: "POST",
      });
      expect(postRes.status).toBe(405);

      const headRes = await fetch(`${opener.url}/index.html?v=1`, {
        method: "HEAD",
      });
      expect(headRes.status).toBe(200);

      const badRes = await fetch(`${opener.url}/%E0%A4%A`);
      expect(badRes.status).toBe(400);
    } finally {
      await opener.close();
    }

    // Text-mode CLI outputs + remaining CLI error flags
    expect(
      await runCli(
        [
          "run",
          "--image",
          IMAGE_DIR,
          "--scenario",
          SCENARIO_DIR,
          "--adapter",
          "mock",
          "--out",
          join(workDir, "cli-text-run"),
        ],
        io,
      ),
    ).toBe(0);
    expect(
      await runCli(
        [
          "score",
          join(workDir, "cli-text-run"),
          "--grader",
          GRADER_DIR,
          "--out",
          join(workDir, "cli-text-score"),
        ],
        io,
      ),
    ).toBe(0);
    expect(
      await runCli(
        [
          "compare",
          join(workDir, "cli-text-score"),
          join(workDir, "cli-text-score"),
          "--out",
          join(workDir, "cli-text-cmp"),
        ],
        io,
      ),
    ).toBe(0);
    expect(await runCli(["doctor", "--adapter", "mock"], io)).toBe(0);
    expect(
      await runCli(["score", runOut, "extra-pos", "--grader", GRADER_DIR], io),
    ).toBe(2);
    expect(await runCli(["score", runOut, "--nope"], io)).toBe(2);
    expect(await runCli(["compare", scoreOut, "--nope"], io)).toBe(2);
    expect(await runCli(["compare", scoreOut], io)).toBe(2);

    // executeRun with empty transcript
    const emptyTrDir = join(workDir, "run-empty-tr");
    const emptyTrRes = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: emptyTrDir,
      customAdapter: {
        name: "mock",
        execute: () =>
          Promise.resolve({
            status: "completed",
            transcript: [],
            snapshotFiles: new Map<string, Uint8Array>(),
            redactionCount: 0,
            telemetry: {
              turns_total: 1,
              tool_calls_total: 0,
              tool_calls_failed: 0,
              input_tokens: 0,
              output_tokens: 0,
              cache_read_tokens: 0,
              billing_units: 0,
              wall_clock_minutes: 0.01,
            },
          }),
      },
    });
    expect(emptyTrRes.manifest.status).toBe("completed");

    // executeScore with grader errors (load failed, invalid export, execution failed)
    const makeGrader = async (
      name: string,
      entrypoint: string,
      code?: string,
    ): Promise<string> => {
      const dir = join(workDir, name);
      const files = new Map<string, Uint8Array>([
        [
          ".bundle.yaml",
          new TextEncoder().encode(
            formatBundleManifestYaml({
              title: name,
              description: name,
              entry: "grader.json",
            }),
          ),
        ],
        [
          ".bundle-type.yaml",
          new TextEncoder().encode(
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
          ),
        ],
        [
          "grader.json",
          new TextEncoder().encode(
            JSON.stringify({
              schema: "ipab-eval/grader@1",
              name,
              version: "1.0.0",
              entrypoint,
              rubricRef: "docs/pmo-rsi-rubrics.md",
            }),
          ),
        ],
      ]);
      if (code !== undefined) {
        files.set(entrypoint, new TextEncoder().encode(code));
      }
      await writeBundleFiles(dir, files);
      return dir;
    };

    const badLoadGrader = await makeGrader("g-bad-load", "missing.mjs");
    await expect(
      executeScore({
        runDir: runOut,
        graderDir: badLoadGrader,
        outDir: join(workDir, "s-bad-load"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_LOAD_FAILED" });

    const noExportGrader = await makeGrader(
      "g-no-export",
      "grader.mjs",
      "export const nope = 1;\n",
    );
    await expect(
      executeScore({
        runDir: runOut,
        graderDir: noExportGrader,
        outDir: join(workDir, "s-no-export"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_INVALID_EXPORT" });

    const throwGrader = await makeGrader(
      "g-throws",
      "grader.mjs",
      'export function grade() { throw new Error("boom"); }\n',
    );
    await expect(
      executeScore({
        runDir: runOut,
        graderDir: throwGrader,
        outDir: join(workDir, "s-throws"),
      }),
    ).rejects.toMatchObject({ code: "GRADER_EXECUTION_FAILED" });

    // redactText edge cases
    const { redactText } = await import("../src/redact.js");
    expect(redactText("hello secret_val", ["", "secret_val"]).count).toBe(1);

    // Bundle validation branches: invalid JSON, entry mismatch, type mismatch, compare missing index.html
    const mkBadBundle = async (
      name: string,
      entries: Record<string, string>,
    ): Promise<string> => {
      const dir = join(workDir, name);
      await mkdir(dir, { recursive: true });
      for (const [k, v] of Object.entries(entries)) {
        await writeFile(join(dir, k), v, "utf8");
      }
      return dir;
    };

    const badJsonDir = await mkBadBundle("bad-json", {
      ".bundle.yaml": formatBundleManifestYaml({
        title: "x",
        description: "x",
        entry: "image.json",
      }),
      ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "image.json": "{not-valid-json",
    });
    await expect(loadBundle(badJsonDir, "image")).rejects.toMatchObject({
      code: "BUNDLE_INVALID_JSON",
    });

    const entryMismatchDir = await mkBadBundle("entry-mismatch", {
      ".bundle.yaml": formatBundleManifestYaml({
        title: "x",
        description: "x",
        entry: "wrong.json",
      }),
      ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "image.json": "{}",
    });
    await expect(loadBundle(entryMismatchDir, "image")).rejects.toMatchObject({
      code: "BUNDLE_ENTRY_MISMATCH",
    });

    const typeMismatchDir = await mkBadBundle("type-mismatch", {
      ".bundle.yaml": formatBundleManifestYaml({
        title: "x",
        description: "x",
        entry: "image.json",
      }),
      ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.overlay),
      "image.json": "{}",
    });
    await expect(loadBundle(typeMismatchDir, "image")).rejects.toMatchObject({
      code: "BUNDLE_SCHEMA_ERROR",
    });

    const cmpNoHtmlDir = await mkBadBundle("cmp-no-html", {
      ".bundle.yaml": formatBundleManifestYaml({
        title: "x",
        description: "x",
        entry: "index.html",
      }),
      ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.compare),
      "compare.json": "{}",
    });
    await expect(loadBundle(cmpNoHtmlDir, "compare")).rejects.toMatchObject({
      code: "BUNDLE_MISSING_ENTRY",
    });

    // Opener root "/", ".css", ".json", and extensionless file
    await writeFile(join(cmpOverrideDir, "README"), "plain", "utf8");
    const opener2 = await startCompareOpener(cmpOverrideDir, 0);
    try {
      expect((await fetch(`${opener2.url}/`)).status).toBe(200);
      expect((await fetch(`${opener2.url}/viewer.css`)).status).toBe(200);
      expect((await fetch(`${opener2.url}/compare.json`)).status).toBe(200);
      expect(
        (await fetch(`${opener2.url}/README`)).headers.get("content-type"),
      ).toBe("application/octet-stream");
    } finally {
      await opener2.close();
    }

    // CLI help / empty / unknown / missing flag value / invalid adapter
    expect(await runCli([], io)).toBe(0);
    expect(await runCli(["--help"], io)).toBe(0);
    expect(await runCli(["bogus-cmd"], io)).toBe(2);
    expect(await runCli(["run", "--image"], io)).toBe(2);
    expect(await runCli(["run", "--adapter", "bogus"], io)).toBe(2);

    // CopilotAdapter with GITHUB_TOKEN + snapshot cp returning file & non-zero cp
    const { CopilotAdapter } = await import("../src/run/adapters/copilot.js");
    const { writeFileSync } = await import("node:fs");
    const imgLoaded2 = await loadBundle(IMAGE_DIR, "image");
    const scLoaded2 = await loadBundle(SCENARIO_DIR, "scenario");
    let cpOutCalls = 0;
    const copOk = await new CopilotAdapter({
      env: { GITHUB_TOKEN: "gh_tok_123" },
      executor: {
        exec(args) {
          if (args[0] === "cp" && args[1]?.startsWith("ipab-eval-")) {
            cpOutCalls += 1;
            if (cpOutCalls === 1 && args[2]) {
              writeFileSync(join(args[2], "captured.txt"), "snap", "utf8");
              return { status: 0, stdout: "", stderr: "", timedOut: false };
            }
            return { status: 1, stdout: "", stderr: "", timedOut: false };
          }
          return { status: 0, stdout: "ok out", stderr: "", timedOut: false };
        },
      },
    }).execute({
      runId: "r-cop-ok",
      image: imgLoaded2,
      overlays: [],
      scenario: scLoaded2,
      workDir: join(workDir, "wd-cop-ok"),
      secrets: ["gh_tok_123"],
    });
    expect(copOk.status).toBe("completed");
    expect(copOk.snapshotFiles.has("ledger/captured.txt")).toBe(true);

    // cid.ts: empty directory & .DS_Store skip
    const { computePmoDirectoryCid } = await import("../src/cid.js");
    const emptyDir = join(workDir, "empty-pmo-dir");
    await mkdir(emptyDir, { recursive: true });
    await expect(computePmoDirectoryCid(emptyDir)).rejects.toMatchObject({
      code: "CID_ERROR",
    });
    const dsDir = join(workDir, "ds-pmo-dir");
    await mkdir(dsDir, { recursive: true });
    await writeFile(join(dsDir, ".DS_Store"), "ignore", "utf8");
    await writeFile(join(dsDir, "a.txt"), "hi", "utf8");
    expect(await computePmoDirectoryCid(dsDir)).toMatch(/^bafy/);

    // MockAdapter: setupScript failure, mockScript failure, and no-mockScript synthetic transcript
    const { MockAdapter } = await import("../src/run/adapters/mock.js");
    const mkScenario = async (
      name: string,
      manifest: Record<string, unknown>,
      extraFiles: Record<string, string>,
    ) => {
      const dir = await mkBadBundle(name, {
        ".bundle.yaml": formatBundleManifestYaml({
          title: name,
          description: name,
          entry: "scenario.json",
        }),
        ".bundle-type.yaml": formatBundleTypeYaml(
          BUNDLE_CONTENT_TYPES.scenario,
        ),
        "scenario.json": JSON.stringify(manifest),
        ...extraFiles,
      });
      return loadBundle(dir, "scenario");
    };

    const failSetupSc = await mkScenario(
      "sc-fail-setup",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-fail-setup",
        description: "Fail setup",
        setupScript: "setup.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
        timeoutSec: 30,
      },
      { "setup.mjs": "process.exit(3);" },
    );
    await expect(
      new MockAdapter().execute({
        runId: "r-ms1",
        image: imgLoaded2,
        overlays: [],
        scenario: failSetupSc,
        workDir: join(workDir, "wd-ms1"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    const failMockSc = await mkScenario(
      "sc-fail-mock",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-fail-mock",
        description: "Fail mock",
        mockScript: "mock.mjs",
        turns: [{ id: "t1", prompt: "hi" }],
        snapshotPaths: ["out"],
        timeoutSec: 30,
      },
      { "mock.mjs": "process.exit(4);" },
    );
    await expect(
      new MockAdapter().execute({
        runId: "r-ms2",
        image: imgLoaded2,
        overlays: [],
        scenario: failMockSc,
        workDir: join(workDir, "wd-ms2"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "MOCK_RUN_FAILED" });

    // Additional CLI flag error branches + doctor unknown flag
    expect(await runCli(["doctor", "--unknown-flag"], io)).toBe(2);
    expect(
      await runCli(
        ["score", runOut, "--grader", GRADER_DIR, "--unknown-flag"],
        io,
      ),
    ).toBe(2);
    expect(
      await runCli(["score", runOut, "extra-pos", "--grader", GRADER_DIR], io),
    ).toBe(2);
    expect(await runCli(["compare", scoreOut, "--unknown-flag"], io)).toBe(2);

    // CopilotAdapter with GH_TOKEN + empty-output setup failure
    await expect(
      new CopilotAdapter({
        env: { GH_TOKEN: "gh_alt_tok" },
        executor: {
          exec(args) {
            if (args[0] === "exec") {
              return { status: 1, stdout: "", stderr: "", timedOut: false };
            }
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          },
        },
      }).execute({
        runId: "r-cop-gh",
        image: imgLoaded2,
        overlays: [],
        scenario: scLoaded2,
        workDir: join(workDir, "wd-cop-gh"),
        secrets: ["gh_alt_tok"],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    // diff.ts missing candidates + missing gate/dimension fallback labels & reasons
    const { computeCompareManifest } = await import("../src/compare/diff.js");
    const baseLoaded = await loadBundle(scoreOut, "score");
    expect(() => computeCompareManifest(baseLoaded, [])).toThrow(
      /At least one candidate/,
    );
    const asymCand = {
      ...baseLoaded,
      data: {
        ...baseLoaded.data,
        hardGates: [],
        dimensions: [
          {
            id: "EXTRA_DIM",
            label: "Extra",
            passed: true,
            score: 1,
            maxScore: 1,
            reason: "extra ok",
          },
        ],
      },
    };
    const asymDiff = computeCompareManifest(baseLoaded, [asymCand]);
    expect(asymDiff.candidates[0]?.hardGateDiffs[0]?.candidateReason).toContain(
      "Missing",
    );
    expect(
      asymDiff.candidates[0]?.dimensionDiffs.find((d) => d.id === "EXTRA_DIM")
        ?.baselineReason,
    ).toContain("Missing");

    // CLI without io.env / io.doctorCommandRunner, non-EvalError catch (Error & string), and FAIL verdict exit
    const bareOut: string[] = [];
    const bareErr: string[] = [];
    const bareIo = {
      stdout: (s: string) => bareOut.push(s),
      stderr: (s: string) => bareErr.push(s),
    };
    expect(
      await runCli(
        [
          "run",
          "--image",
          IMAGE_DIR,
          "--scenario",
          SCENARIO_DIR,
          "--adapter",
          "mock",
          "--out",
          join(workDir, "cli-bare-run"),
        ],
        bareIo,
      ),
    ).toBe(0);
    expect(
      await runCli(["doctor", "--adapter", "mock"], {
        stdout: () => {
          throw new Error("stdout-boom");
        },
        stderr: (s: string) => bareErr.push(s),
      }),
    ).toBe(4);
    expect(
      await runCli(["doctor", "--adapter", "mock"], {
        stdout: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw "stdout-string-boom";
        },
        stderr: (s: string) => bareErr.push(s),
      }),
    ).toBe(4);

    // defaultDockerExecutor (hits default env/timeoutMs and explicit env/timeoutMs)
    const dv1 = defaultDockerExecutor.exec(["--version"]);
    expect(dv1.timedOut).toBe(false);
    const dv2 = defaultDockerExecutor.exec(["--version"], {
      env: process.env,
      timeoutMs: 10_000,
    });
    expect(dv2.timedOut).toBe(false);

    // redact.ts default env + URI-encoded secret branch
    const { collectEnvSecrets } = await import("../src/redact.js");
    expect(Array.isArray(collectEnvSecrets())).toBe(true);
    const uriSecrets = collectEnvSecrets({ MY_TOKEN: "abc+def/ghi=123" });
    expect(uriSecrets).toContain(encodeURIComponent("abc+def/ghi=123"));

    // score/host.ts missing transcript.jsonl fallback branch
    const { cp: copyDir, rm: rmFile } = await import("node:fs/promises");
    const noTranscriptRun = join(workDir, "run-no-transcript");
    await copyDir(join(workDir, "cli-bare-run"), noTranscriptRun, {
      recursive: true,
    });
    await rmFile(join(noTranscriptRun, "transcript.jsonl"), { force: true });
    const noTrScore = await executeScore({
      runDir: noTranscriptRun,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-no-transcript"),
    });
    expect(noTrScore.manifest.schema).toBe("ipab-eval/score@1");

    // bundle.ts IGNORED_NAMES (.DS_Store) skip branch
    const dsBundleDir = join(workDir, "ds-store-bundle");
    await copyDir(IMAGE_DIR, dsBundleDir, { recursive: true });
    await writeFile(join(dsBundleDir, ".DS_Store"), "junk", "utf8");
    const loadedDs = await loadBundle(dsBundleDir, "image");
    expect(loadedDs.files.has(".DS_Store")).toBe(false);

    // CopilotAdapter with empty env (no token) + setup failure with stdout only
    await expect(
      new CopilotAdapter({
        env: {},
        executor: {
          exec(args) {
            if (args[0] === "exec") {
              return {
                status: 1,
                stdout: "only stdout",
                stderr: "",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          },
        },
      }).execute({
        runId: "r-cop-notok",
        image: imgLoaded2,
        overlays: [],
        scenario: scLoaded2,
        workDir: join(workDir, "wd-cop-notok"),
        secrets: [],
      }),
    ).rejects.toMatchObject({ code: "SCENARIO_SETUP_FAILED" });

    const noMockSc = await mkScenario(
      "sc-no-mock",
      {
        schema: "ipab-eval/scenario@1",
        name: "sc-no-mock",
        description: "No mock script",
        turns: [{ id: "t1", prompt: "hello" }],
        snapshotPaths: ["missing-path"],
        timeoutSec: 30,
      },
      {},
    );
    const noMockRes = await new MockAdapter().execute({
      runId: "r-ms3",
      image: imgLoaded2,
      overlays: [],
      scenario: noMockSc,
      workDir: join(workDir, "wd-ms3"),
      secrets: [],
    });
    expect(noMockRes.status).toBe("completed");
    expect(noMockRes.transcript.length).toBe(2);
  });
});
