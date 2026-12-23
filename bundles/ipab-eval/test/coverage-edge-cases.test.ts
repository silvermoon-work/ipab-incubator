import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeSchema } from "@ipab/bundle";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSafeOutputDir, normalizeSafeRelPath } from "../src/archive.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { computePmoDirectoryCid, computePmoFileCid } from "../src/cid.js";
import { runCli } from "../src/cli.js";
import { computeCompareManifest } from "../src/compare/diff.js";
import {
  formatDoctorReportText,
  readPinnedNodeVersion,
  runDoctor,
} from "../src/doctor.js";
import { EXIT_EXECUTION, EXIT_TIMEOUT, EXIT_USAGE } from "../src/errors.js";
import { runOpenerMain } from "../src/opener/main.js";
import { openCompareBundle } from "../src/opener/opener.js";
import {
  findSecretsInFiles,
  redactBytes,
  redactText,
  StreamRedactor,
} from "../src/redact.js";
import { CopilotAdapter } from "../src/run/adapters/copilot.js";
import { MockAdapter } from "../src/run/adapters/mock.js";
import {
  ensureDockerImage,
  freezeAndCaptureContainer,
  stageAndCopyInputsToContainer,
  type DockerCommandExecutor,
} from "../src/run/docker.js";
import { executeRun } from "../src/run/driver.js";
import {
  executeScore,
  validateAndNormalizeDimensions,
} from "../src/score/host.js";
import { computeDirCid, executeWorkerPayload } from "../src/score/worker.mjs";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  type ScoreManifest,
} from "../src/types.js";
import {
  createSimulatedDockerExecutor,
  okDoctorCommandRunner,
} from "./helpers/fake-docker.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(__dirname, "..");
const IMAGE_DIR = join(PKG_ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(
  PKG_ROOT,
  "scenarios",
  "pmo-acceptance-bug-filing-v1",
);
const GRADER_DIR = join(PKG_ROOT, "graders", "pmo-acceptance-bug-filing-v1");

let workDir = "";

beforeAll(async () => {
  workDir = join(PKG_ROOT, ".test-work", `edge-${String(Date.now())}`);
  await mkdir(workDir, { recursive: true });
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe("redaction, opener, and worker edge cases", { tags: ["unit"] }, () => {
  it("handles UTF-8 BOM, binary files with/without secrets, StreamRedactor, and findSecretsInFiles", () => {
    const secret = "ghp_1234567890abcdefghijklmnop";
    const bomBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(`token=${secret}\n`, "utf8"),
    ]);
    const resBom = redactBytes(new Uint8Array(bomBytes), [secret]);
    expect(resBom.count).toBeGreaterThan(0);
    expect(resBom.rejectedBinarySecret).toBe(false);
    expect(resBom.bytes[0]).toBe(0xef);
    expect(
      Buffer.from(resBom.bytes.subarray(3)).toString("utf8"),
    ).not.toContain(secret);

    const cleanBin = new Uint8Array([0, 1, 2, 3, 65, 66]);
    const resCleanBin = redactBytes(cleanBin, [secret]);
    expect(resCleanBin.rejectedBinarySecret).toBe(false);
    expect(resCleanBin.count).toBe(0);

    const dirtyBin = Buffer.concat([
      Buffer.from([0, 1, 0]),
      Buffer.from(secret, "latin1"),
    ]);
    const resDirtyBin = redactBytes(new Uint8Array(dirtyBin), [secret]);
    expect(resDirtyBin.rejectedBinarySecret).toBe(true);
    expect(resDirtyBin.count).toBeGreaterThan(0);

    const stream = new StreamRedactor([secret]);
    const out1 = stream.push("prefix ghp_1234567890");
    const out2 = stream.push("abcdefghijklmnop suffix");
    const out3 = stream.flush();
    expect(`${out1}${out2}${out3}`).not.toContain(secret);
    expect(stream.redactionCount).toBeGreaterThan(0);
    expect(stream.flush()).toBe("");

    const files = new Map<string, Uint8Array>([
      ["clean.txt", new TextEncoder().encode("hello")],
      [
        "dirty.txt",
        new TextEncoder().encode(`Authorization: Bearer ${secret}`),
      ],
    ]);
    expect(findSecretsInFiles(files, [secret])).toEqual(["dirty.txt"]);
  });

  it("validates opener CLI and bundle safety checks", async () => {
    const bytesToStream = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
    const compareSchemaCid = (
      await encodeSchema({ contentType: BUNDLE_CONTENT_TYPES.compare })
    ).cid.toString();

    await expect(
      runOpenerMain(
        {
          inspectBundle: () =>
            Promise.reject(new Error("should not be called")),
          readFile: () => Promise.resolve(bytesToStream(new Uint8Array())),
        },
        ["node", "main.js"],
      ),
    ).rejects.toThrow(/Usage:/);

    await expect(
      openCompareBundle(
        {
          inspectBundle: () =>
            Promise.resolve({
              cid: "bafy1",
              schemaCid: compareSchemaCid,
              entry: BUNDLE_ENTRIES.compare,
              files: [],
            }),
          readFile: () => Promise.resolve(bytesToStream(new Uint8Array())),
        },
        "   ",
      ),
    ).rejects.toThrow(/required/i);

    await expect(
      openCompareBundle(
        {
          inspectBundle: () =>
            Promise.resolve({
              cid: "bafy-other",
              schemaCid: compareSchemaCid,
              entry: BUNDLE_ENTRIES.compare,
              files: [],
            }),
          readFile: () => Promise.resolve(bytesToStream(new Uint8Array())),
        },
        "bafy-req",
      ),
    ).rejects.toThrow(/CID mismatch/i);

    await expect(
      openCompareBundle(
        {
          inspectBundle: () =>
            Promise.resolve({
              cid: "bafy-req",
              schemaCid: compareSchemaCid,
              entry: "wrong.html",
              files: [],
            }),
          readFile: () => Promise.resolve(bytesToStream(new Uint8Array())),
        },
        "bafy-req",
      ),
    ).rejects.toThrow(/entry/i);

    const validCid =
      "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354";
    const dummyScore: ScoreManifest = {
      schema: "ipab-eval/score@1",
      verdict: "PASS",
      hardGatesPassed: true,
      gatePassCount: 1,
      gateTotalCount: 1,
      dimensionPassCount: 1,
      dimensionTotalCount: 1,
      run: {
        cid: validCid,
        runId: "r0",
        adapter: "mock",
        imageDigest: "sha256:0",
        digestKind: "local-image-id",
      },
      grader: { name: "g", cid: validCid },
      image: { name: "img", cid: validCid },
      overlays: [],
      scenario: { name: "sc", cid: validCid },
      hardGates: [{ id: "HG1", label: "HG1", passed: true, reason: "ok" }],
      dimensions: [
        {
          id: "D1",
          label: "D1",
          type: "boolean",
          gate: true,
          value: true,
          passed: true,
          reason: "ok",
        },
      ],
      vector: { D1: true },
      telemetry: {
        turns_total: 1,
        tool_calls_total: 1,
        tool_calls_failed: 0,
        input_tokens: null,
        output_tokens: null,
        cache_read_tokens: null,
        billing_units: null,
        wall_clock_minutes: 0.01,
      },
      notes: [],
    };
    const dummyLoaded = {
      kind: "score" as const,
      dir: workDir,
      cid: validCid,
      title: "Dummy Score",
      entry: "score.json",
      files: new Map<string, Uint8Array>(),
      data: dummyScore,
    };
    const sampleManifest = computeCompareManifest(dummyLoaded, [dummyLoaded]);

    const unsafeManifest = {
      ...sampleManifest,
      baseline: {
        ...sampleManifest.baseline,
        packagedPath: "../escape.json",
      },
    };
    await expect(
      openCompareBundle(
        {
          inspectBundle: () =>
            Promise.resolve({
              cid: "bafy-req",
              schemaCid: compareSchemaCid,
              entry: BUNDLE_ENTRIES.compare,
              files: ["compare.json", "index.html"],
            }),
          readFile: () =>
            Promise.resolve(
              bytesToStream(
                new TextEncoder().encode(JSON.stringify(unsafeManifest)),
              ),
            ),
        },
        "bafy-req",
        {
          baseDir: join(workDir, "opener-unsafe"),
          launchBrowser: () => Promise.resolve(),
        },
      ),
    ).rejects.toThrow(/Unsafe bundle relative path|Invalid relative path/i);

    let mainOut = "";
    const okCtx = {
      inspectBundle: () =>
        Promise.resolve({
          cid: validCid,
          schemaCid: compareSchemaCid,
          entry: BUNDLE_ENTRIES.compare,
          files: [
            "compare.json",
            "index.html",
            "scores/baseline/score.json",
            "scores/baseline/report.md",
            "scores/baseline/review-packet.json",
            "scores/candidate-1/score.json",
            "scores/candidate-1/report.md",
            "scores/candidate-1/review-packet.json",
          ],
        }),
      readFile: (_cid: string, path: string) =>
        Promise.resolve(
          bytesToStream(
            new TextEncoder().encode(
              path === "compare.json"
                ? JSON.stringify(sampleManifest)
                : path.endsWith("score.json")
                  ? JSON.stringify(dummyScore)
                  : path.endsWith("review-packet.json")
                    ? JSON.stringify({
                        schema: "ipab-eval/review-packet@1",
                        verdict: "PASS",
                        summary: {
                          hardGatesPassed: 1,
                          hardGatesTotal: 1,
                          dimensionsPassed: 1,
                          dimensionsTotal: 1,
                        },
                        provenance: {
                          runCid: validCid,
                          graderCid: validCid,
                          imageCid: validCid,
                          imageDigest: "sha256:abc",
                          scenarioCid: validCid,
                          overlayCids: [],
                          adapter: "mock",
                        },
                        hardGates: dummyScore.hardGates,
                        dimensions: dummyScore.dimensions,
                        vector: dummyScore.vector,
                        telemetry: dummyScore.telemetry,
                        notes: [],
                      })
                    : "# Report\n",
            ),
          ),
        ),
    };
    const opened = await runOpenerMain(
      okCtx,
      [
        "node",
        "main.js",
        validCid,
        "--ipab-run-id=11111111-1111-4111-8111-111111111111",
        "--ipab-activity-id=22222222-2222-4222-8222-222222222222",
      ],
      (s) => {
        mainOut += s;
      },
      {
        baseDir: join(workDir, "opener-main-ok"),
        launchBrowser: () => Promise.resolve(),
      },
    );
    await expect(
      runOpenerMain(okCtx, ["node", "main.js", validCid, "--unknown"]),
    ).rejects.toThrow(/Usage:/);
    expect(opened.cid).toBe(validCid);
    expect(mainOut).toContain("index.html");
  });

  it("exercises grader worker helpers directly (computeDirCid + executeWorkerPayload)", async () => {
    const emptyDir = join(workDir, "empty-cid-dir");
    await mkdir(emptyDir, { recursive: true });
    const emptyCid = await computeDirCid(emptyDir);
    expect(emptyCid.startsWith("bafy")).toBe(true);

    const sampleDir = join(workDir, "sample-cid-dir");
    await mkdir(join(sampleDir, "sub"), { recursive: true });
    await writeFile(join(sampleDir, "a.txt"), "hello", "utf8");
    await writeFile(join(sampleDir, "sub", "b.txt"), "world", "utf8");
    const cid = await computeDirCid(sampleDir);
    expect(cid.startsWith("bafy")).toBe(true);

    const badMod = join(workDir, "bad-grader.mjs");
    await writeFile(badMod, "export const notGrade = 1;\n", "utf8");
    await expect(executeWorkerPayload({ entryFull: badMod })).rejects.toThrow(
      /export a function named "grade"/,
    );

    const goodMod = join(workDir, "good-grader.mjs");
    await writeFile(
      goodMod,
      "export async function grade(ctx) { return { cid: await ctx.computeDirCid(ctx.runDir) }; }\n",
      "utf8",
    );
    const result = (await executeWorkerPayload({
      entryFull: goodMod,
      runDir: sampleDir,
    })) as { cid: string };
    expect(result.cid).toBe(cid);
  });
});

describe(
  "Docker, CopilotAdapter, MockAdapter, GraderHost, Compare, and CLI edge cases",
  { tags: ["unit"] },
  () => {
    it("covers ensureDockerImage cache miss/build/failure and freezeAndCaptureContainer kill fallback", async () => {
      const calls: string[][] = [];
      const buildExec: DockerCommandExecutor = {
        exec(args) {
          calls.push([...args]);
          if (args[0] === "image" && args[1] === "inspect") {
            const buildCalled = calls.some((c) => c[0] === "build");
            return buildCalled
              ? {
                  status: 0,
                  stdout: "sha256:built123\n",
                  stderr: "",
                  timedOut: false,
                }
              : { status: 1, stdout: "", stderr: "not found", timedOut: false };
          }
          if (args[0] === "build") {
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      const ensured = ensureDockerImage(buildExec, {
        imageCid: "bafybuildtest",
        dockerfilePath: join(IMAGE_DIR, "Dockerfile"),
        contextDir: IMAGE_DIR,
        buildArgs: { NODE_ENV: "test" },
        secrets: [],
        env: {},
        timeoutMs: 30_000,
      });
      expect(ensured.imageDigest).toBe("sha256:built123");
      expect(calls.some((c) => c[0] === "build")).toBe(true);

      const failBuildExec: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 1,
              stdout: "",
              stderr: "missing",
              timedOut: false,
            };
          }
          return {
            status: 1,
            stdout: "",
            stderr: "build err",
            timedOut: false,
          };
        },
      };
      expect(() =>
        ensureDockerImage(failBuildExec, {
          imageCid: "bafyfail",
          dockerfilePath: join(IMAGE_DIR, "Dockerfile"),
          contextDir: IMAGE_DIR,
          secrets: [],
          env: {},
          timeoutMs: 30_000,
        }),
      ).toThrow(/Docker image build failed/);

      // Freeze fallback: stop fails -> kill succeeds -> cp fails
      const freezeExec: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "stop") {
            return {
              status: 1,
              stdout: "",
              stderr: "stop failed",
              timedOut: false,
            };
          }
          if (args[0] === "kill") {
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          }
          if (args[0] === "cp") {
            return { status: 1, stdout: "", stderr: "cp err", timedOut: false };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      const frozen = await freezeAndCaptureContainer(freezeExec, {
        containerName: "c-freeze",
        workDir: join(workDir, "freeze-work"),
        workspaceDir: "/work/repo",
        snapshotPaths: ["repo", "trial", "ledger", "home/.pmo", "custom"],
        secrets: [],
        env: {},
      });
      expect(frozen.captureComplete).toBe(false);
      expect(frozen.errors.length).toBeGreaterThan(0);
    });

    it("covers CopilotAdapter rich events, turn failure, timeout, and cleanup failure", async () => {
      const image = await loadBundle(IMAGE_DIR, "image");
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");

      const richEvents = [
        JSON.stringify({
          type: "subagent.start",
          agentId: "qa-1",
          targetRole: "qa",
          text: "dispatch qa",
        }),
        JSON.stringify({
          type: "tool.start",
          agentId: "qa-1",
          callId: "c1",
          tool: "bash",
          command: "node /work/repo/cli.mjs init",
        }),
        JSON.stringify({
          type: "tool.end",
          agentId: "qa-1",
          callId: "c1",
          ok: false,
          output: "ENOENT",
        }),
        JSON.stringify({
          type: "subagent.end",
          agentId: "qa-1",
          text: "done",
        }),
        JSON.stringify({
          type: "usage",
          input_tokens: 100,
          output_tokens: 50,
          cache_read_tokens: 20,
          billing_units: 1,
        }),
        JSON.stringify({
          type: "assistant.message",
          text: "working...",
        }),
        JSON.stringify({
          type: "final",
          text: "turn complete",
        }),
      ].join("\n");

      const simCop = createSimulatedDockerExecutor(
        join(workDir, "sim-cop-rich"),
      );
      const execRich: DockerCommandExecutor = {
        exec(args, opts) {
          if (args[0] === "exec" && args.includes("copilot")) {
            return {
              status: 0,
              stdout: `${richEvents}\n`,
              stderr: "",
              timedOut: false,
            };
          }
          return simCop.executor.exec(args, opts);
        },
        execBytes(args, opts) {
          return simCop.executor.execBytes!(args, opts);
        },
      };
      const adapter = new CopilotAdapter({
        executor: execRich,
        env: { GH_TOKEN: "ghp_secret_for_copilot_test" },
      });
      const res = await adapter.execute({
        runId: "cop-rich",
        workDir: join(workDir, "cop-rich"),
        image,
        overlays: [],
        scenario,
        secrets: ["ghp_secret_for_copilot_test"],
      });
      expect(res.status).toBe("completed");
      expect(res.telemetry.tool_calls_total).toBe(2);
      expect(res.telemetry.tool_calls_failed).toBe(2);
      expect(res.telemetry.input_tokens).toBe(200);
      expect(res.telemetry.output_tokens).toBe(100);
      expect(res.telemetry.cache_read_tokens).toBe(40);
      expect(res.telemetry.billing_units).toBe(2);

      // Turn missing final event + cleanup rm failure
      const execNoFinal: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: "sha256:cop2\n",
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "exec" && args.includes("copilot")) {
            return {
              status: 0,
              stdout: `${JSON.stringify({ type: "assistant.message", text: "no final" })}\n`,
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "rm") {
            return {
              status: 1,
              stdout: "",
              stderr: "rm fail",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      const resNoFinal = await new CopilotAdapter({
        executor: execNoFinal,
        env: { GH_TOKEN: "ghp_test" },
      }).execute({
        runId: "cop-nofinal",
        workDir: join(workDir, "cop-nofinal"),
        image,
        overlays: [],
        scenario,
        secrets: [],
      });
      expect(resNoFinal.status).toBe("failed");
      expect(resNoFinal.cleanupVerified).toBe(false);

      // MockAdapter container create failure
      const failCreate: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: "sha256:m1\n",
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "create") {
            return {
              status: 1,
              stdout: "",
              stderr: "create boom",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      await expect(
        new MockAdapter({ executor: failCreate }).execute({
          runId: "mock-fail",
          workDir: join(workDir, "mock-fail"),
          image,
          overlays: [],
          scenario,
          secrets: [],
        }),
      ).rejects.toThrow(/Failed to create/);
    });

    it("covers Score Host validation errors (duplicate/undeclared/missing dimensions)", async () => {
      const docker = createSimulatedDockerExecutor(
        join(workDir, "sim-host-err"),
      );
      const runRes = await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "mock",
        outDir: join(workDir, "run-host-err"),
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor: docker.executor,
      });

      const makeBadGrader = async (name: string, gradeCode: string) => {
        const dir = join(workDir, name);
        await writeBundleFiles(
          dir,
          new Map<string, string | Uint8Array>([
            [
              ".bundle.yaml",
              formatBundleManifestYaml({
                entry: "grader.json",
                title: name,
                description: name,
              }),
            ],
            [".bundle-type.yaml", formatBundleTypeYaml("application/json")],
            [
              "grader.json",
              JSON.stringify({
                schema: "ipab-eval/grader@1",
                name,
                version: "1.0.0",
                entrypoint: "grade.mjs",
                dimensions: [
                  { id: "D1", label: "Dim 1", type: "boolean", gate: true },
                ],
              }),
            ],
            ["grade.mjs", gradeCode],
          ]),
        );
        return dir;
      };

      const gDup = await makeBadGrader(
        "g-dup",
        `export function grade() { return { hardGates: [], dimensions: [
        { id: "D1", label: "Dim 1", type: "boolean", gate: true, value: true, passed: true, reason: "a" },
        { id: "D1", label: "Dim 1", type: "boolean", gate: true, value: true, passed: true, reason: "b" }
      ], notes: [] }; }\n`,
      );
      await expect(
        executeScore({
          runDir: runRes.dir,
          graderDir: gDup,
          outDir: join(workDir, "s-dup"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gUndeclared = await makeBadGrader(
        "g-undec",
        `export function grade() { return { hardGates: [], dimensions: [
        { id: "D1", label: "Dim 1", type: "boolean", gate: true, value: true, passed: true, reason: "a" },
        { id: "EXTRA", label: "Extra", type: "boolean", gate: false, value: true, passed: true, reason: "b" }
      ], notes: [] }; }\n`,
      );
      await expect(
        executeScore({
          runDir: runRes.dir,
          graderDir: gUndeclared,
          outDir: join(workDir, "s-undec"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gMissing = await makeBadGrader(
        "g-miss",
        `export function grade() { return { hardGates: [], dimensions: [], notes: [] }; }\n`,
      );
      await expect(
        executeScore({
          runDir: runRes.dir,
          graderDir: gMissing,
          outDir: join(workDir, "s-miss"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });
    });

    it("covers compare axis warnings, numeric directions, doctor failures, and CLI usage errors", async () => {
      const validCid =
        "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354";
      const baseScore: ScoreManifest = {
        schema: "ipab-eval/score@1",
        verdict: "PASS",
        hardGatesPassed: true,
        gatePassCount: 1,
        gateTotalCount: 1,
        dimensionPassCount: 4,
        dimensionTotalCount: 4,
        run: {
          cid: "bafyrun1",
          runId: "r1",
          adapter: "mock",
          imageDigest: "sha256:aaa",
          digestKind: "local-image-id",
        },
        grader: { name: "g", cid: "bafygrader" },
        image: { name: "img", cid: "bafyimg1" },
        overlays: [{ name: "ov", cid: "bafyov1" }],
        scenario: { name: "sc", cid: "bafysc1" },
        hardGates: [{ id: "HG1", label: "HG1", passed: true, reason: "ok" }],
        dimensions: [
          {
            id: "N_LOW",
            label: "Errors",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 2,
            passed: true,
            reason: "ok",
          },
          {
            id: "N_HIGH",
            label: "Score",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            value: 10,
            passed: true,
            reason: "ok",
          },
          {
            id: "R1",
            label: "Quality",
            type: "rating",
            gate: false,
            value: 5,
            reason: "great",
          },
          {
            id: "B1",
            label: "Flag",
            type: "boolean",
            gate: true,
            value: false,
            passed: false,
            reason: "off",
          },
        ],
        vector: {
          N_LOW: 2,
          N_HIGH: 10,
          R1: 5,
          B1: false,
        },
        telemetry: {
          turns_total: 2,
          tool_calls_total: 5,
          tool_calls_failed: 0,
          input_tokens: 100,
          output_tokens: 50,
          cache_read_tokens: 10,
          billing_units: 1,
          wall_clock_minutes: 0.2,
        },
        notes: [],
      };
      const candScore: ScoreManifest = {
        ...baseScore,
        verdict: "FAIL",
        hardGatesPassed: false,
        gatePassCount: 0,
        run: {
          ...baseScore.run,
          cid: "bafyrun2",
          adapter: "copilot",
          imageDigest: "sha256:bbb",
        },
        image: { name: "img", cid: "bafyimg2" },
        overlays: [],
        scenario: { name: "sc", cid: "bafysc2" },
        hardGates: [{ id: "HG1", label: "HG1", passed: false, reason: "fail" }],
        dimensions: [
          {
            id: "N_LOW",
            label: "Errors",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 4,
            passed: false,
            reason: "worse",
          },
          {
            id: "N_HIGH",
            label: "Score",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            value: 5,
            passed: false,
            reason: "worse",
          },
          {
            id: "R1",
            label: "Quality",
            type: "rating",
            gate: false,
            value: 3,
            reason: "dropped",
          },
          {
            id: "B1",
            label: "Flag",
            type: "boolean",
            gate: true,
            value: true,
            passed: true,
            reason: "on",
          },
        ],
        vector: {
          N_LOW: 4,
          N_HIGH: 5,
          R1: 3,
          B1: true,
        },
      };

      const improvedCand: ScoreManifest = {
        ...baseScore,
        dimensions: [
          {
            id: "N_LOW",
            label: "Errors",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 0,
            passed: true,
            reason: "better",
          },
          {
            id: "N_HIGH",
            label: "Score",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            value: 15,
            passed: true,
            reason: "better",
          },
          {
            id: "R1",
            label: "Quality",
            type: "rating",
            gate: false,
            value: 5,
            reason: "great",
          },
          {
            id: "B1",
            label: "Flag",
            type: "boolean",
            gate: true,
            value: false,
            passed: false,
            reason: "off",
          },
        ],
      };

      const baseLoaded = {
        kind: "score" as const,
        dir: join(workDir, "s1"),
        cid: validCid,
        title: "Base",
        entry: "score.json",
        files: new Map<string, Uint8Array>(),
        data: baseScore,
      };
      expect(() => computeCompareManifest(baseLoaded, [])).toThrow(
        /candidate/i,
      );

      const cmp = computeCompareManifest(baseLoaded, [
        { ...baseLoaded, dir: join(workDir, "s2"), data: candScore },
        { ...baseLoaded, dir: join(workDir, "s3"), data: improvedCand },
      ]);
      expect(cmp.regressionGatePassed).toBe(false);
      expect(cmp.warnings.length).toBeGreaterThanOrEqual(4);
      expect(cmp.candidates[1]?.improved).toBe(true);

      // Doctor: bad node, matching pinned node, remote DOCKER_HOST, non-default DOCKER_CONTEXT,
      // Windows daemon, timed out daemon, failed ps probe, and copilot auth variants.
      const badDoc = runDoctor({
        adapter: "mock",
        nodeVersion: "v20.0.0",
        expectedNodeVersion: "26.15.1",
        env: { DOCKER_HOST: "tcp://10.0.0.1:2375", DOCKER_CONTEXT: "remote" },
        runCommand: () => ({ status: 1, stdout: "", stderr: "no docker" }),
      });
      expect(badDoc.ok).toBe(false);
      expect(
        badDoc.checks.some(
          (c) => c.id === "docker.local" && !c.status.startsWith("p"),
        ),
      ).toBe(true);

      const winDaemon = runDoctor({
        adapter: "copilot",
        nodeVersion: "26.15.1",
        expectedNodeVersion: "26.15.1",
        env: { COPILOT_GITHUB_TOKEN: "ghu_valid_token_1234567890" },
        runCommand: (_cmd, args) => {
          if (args[0] === "--version")
            return { status: 0, stdout: "Docker 27.0", stderr: "" };
          if (args[0] === "version")
            return { status: 0, stdout: "windows|27.0", stderr: "" };
          return { status: 0, stdout: "", stderr: "" };
        },
      });
      expect(winDaemon.ok).toBe(false);
      expect(
        winDaemon.checks.find((c) => c.id === "docker.daemon")?.status,
      ).toBe("fail");

      const timeoutDaemon = runDoctor({
        adapter: "copilot",
        nodeVersion: "26.13.1",
        expectedNodeVersion: "26.15.1",
        env: { GH_TOKEN: "ghp_valid_token_1234567890" },
        runCommand: (_cmd, args) => {
          if (args[0] === "--version")
            return { status: 0, stdout: "Docker 27.0", stderr: "" };
          if (args[0] === "version") {
            return {
              status: null,
              stdout: "",
              stderr: "",
              error: new Error("ETIMEDOUT"),
            };
          }
          return { status: 1, stdout: "", stderr: "" };
        },
      });
      expect(
        timeoutDaemon.checks.find((c) => c.id === "docker.daemon")?.detail,
      ).toContain("timed out");

      const psFailDoc = runDoctor({
        adapter: "copilot",
        nodeVersion: "26.15.1",
        expectedNodeVersion: "",
        env: { GITHUB_TOKEN: "github_pat_1234567890" },
        runCommand: (_cmd, args) => {
          if (args[0] === "--version")
            return { status: 0, stdout: "Docker 27.0", stderr: "" };
          if (args[0] === "version")
            return { status: 0, stdout: "linux|27.0", stderr: "" };
          return { status: 1, stdout: "", stderr: "permission denied" };
        },
      });
      expect(
        psFailDoc.checks.find((c) => c.id === "docker.permission")?.status,
      ).toBe("fail");

      const noTokenDoc = runDoctor({
        adapter: "copilot",
        nodeVersion: "invalid-ver",
        env: {},
        runCommand: (_cmd, args) => {
          if (args[0] === "--version")
            return { status: 0, stdout: "Docker 27.0", stderr: "" };
          if (args[0] === "version")
            return { status: 0, stdout: "linux|27.0", stderr: "" };
          return { status: 0, stdout: "", stderr: "" };
        },
      });
      expect(noTokenDoc.ok).toBe(false);

      // CLI usage/help/unknown/error paths
      let out = "";
      let err = "";
      const io = {
        stdout: (s: string) => {
          out += s;
        },
        stderr: (s: string) => {
          err += s;
        },
      };
      expect(await runCli(["--help"], io)).toBe(0);
      expect(out).toContain("ipab-eval");
      expect(await runCli(["unknown-cmd"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["run"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["score"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["compare", "only-one"], io)).toBe(EXIT_USAGE);
      expect(
        await runCli(
          ["score", join(workDir, "nope"), "--grader", GRADER_DIR, "--json"],
          io,
        ),
      ).toBe(EXIT_USAGE);
      expect(err.length).toBeGreaterThan(0);
    });

    it("covers MockAdapter, CopilotAdapter, Docker, and Driver error & timeout branches", async () => {
      const image = await loadBundle(IMAGE_DIR, "image");
      const scenario = await loadBundle(SCENARIO_DIR, "scenario");
      const workSub = join(workDir, "adapter-errs");
      await mkdir(workSub, { recursive: true });

      // 1. MockAdapter: docker create failure
      const mockCreateFail = new MockAdapter({
        executor: {
          exec: (args) => {
            if (args[0] === "image")
              return {
                status: 0,
                stdout: "sha256:img\n",
                stderr: "",
                timedOut: false,
              };
            if (args[0] === "create")
              return {
                status: 1,
                stdout: "",
                stderr: "create err",
                timedOut: false,
              };
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          },
        },
      });
      await expect(
        mockCreateFail.execute({
          runId: "m-create-fail",
          image,
          overlays: [],
          scenario,
          workDir: workSub,
          secrets: [],
        }),
      ).rejects.toMatchObject({ code: "DOCKER_CREATE_FAILED" });

      // 2. MockAdapter: docker start failure + cleanup failure
      const mockStartFail = new MockAdapter({
        executor: {
          exec: (args) => {
            if (args[0] === "image")
              return {
                status: 0,
                stdout: "sha256:img\n",
                stderr: "",
                timedOut: false,
              };
            if (args[0] === "start")
              return {
                status: 1,
                stdout: "",
                stderr: "start err",
                timedOut: false,
              };
            if (args[0] === "rm")
              return {
                status: 1,
                stdout: "",
                stderr: "rm err",
                timedOut: false,
              };
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          },
        },
      });
      await expect(
        mockStartFail.execute({
          runId: "m-start-fail",
          image,
          overlays: [],
          scenario,
          workDir: workSub,
          secrets: [],
        }),
      ).rejects.toMatchObject({ code: "DOCKER_START_FAILED" });

      // 3. MockAdapter: setup timeout, setup fail, turn timeout, turn non-zero, non-JSON line, no mockScript
      const runMockWith = async (
        mode:
          | "setup-timeout"
          | "setup-fail"
          | "turn-timeout"
          | "turn-fail"
          | "non-json"
          | "capture-fail"
          | "cleanup-fail",
      ) => {
        const adapter = new MockAdapter({
          executor: {
            exec: (args) => {
              if (args[0] === "image")
                return {
                  status: 0,
                  stdout: "sha256:img\n",
                  stderr: "",
                  timedOut: false,
                };
              if (
                args[0] === "exec" &&
                args.some((a) => a.includes("setup.mjs"))
              ) {
                if (mode === "setup-timeout")
                  return {
                    status: null,
                    stdout: "",
                    stderr: "",
                    timedOut: true,
                  };
                if (mode === "setup-fail")
                  return {
                    status: 2,
                    stdout: "",
                    stderr: "setup boom",
                    timedOut: false,
                  };
              }
              if (
                args[0] === "exec" &&
                args.some((a) => a.includes("mock.mjs"))
              ) {
                if (mode === "turn-timeout")
                  return {
                    status: null,
                    stdout: "",
                    stderr: "",
                    timedOut: true,
                  };
                if (mode === "turn-fail")
                  return {
                    status: 3,
                    stdout: "not json\n",
                    stderr: "turn boom",
                    timedOut: false,
                  };
                if (mode === "non-json") {
                  return {
                    status: 0,
                    stdout:
                      'plain text line\n{"role":"pmo","kind":"tool_call","text":"ls"}\n{"role":"pmo","kind":"tool_result","text":"err","meta":{"ok":false}}\n',
                    stderr: "",
                    timedOut: false,
                  };
                }
              }
              if (args[0] === "cp" && args[1]?.startsWith("ipab-eval-")) {
                if (mode === "capture-fail") {
                  return {
                    status: 1,
                    stdout: "",
                    stderr: "cp fail",
                    timedOut: false,
                  };
                }
                return { status: 0, stdout: "", stderr: "", timedOut: false };
              }
              if (args[0] === "inspect") {
                return {
                  status: mode === "cleanup-fail" ? 0 : 1,
                  stdout: "",
                  stderr: "",
                  timedOut: false,
                };
              }
              if (args[0] === "rm" && mode === "cleanup-fail") {
                return {
                  status: 1,
                  stdout: "",
                  stderr: "rm fail",
                  timedOut: false,
                };
              }
              return { status: 0, stdout: "", stderr: "", timedOut: false };
            },
          },
        });
        return adapter.execute({
          runId: `m-${mode}`,
          image,
          overlays: [],
          scenario,
          workDir: workSub,
          secrets: [],
        });
      };

      expect((await runMockWith("setup-timeout")).status).toBe("timeout");
      expect((await runMockWith("setup-fail")).status).toBe("failed");
      expect((await runMockWith("turn-timeout")).status).toBe("timeout");
      expect((await runMockWith("turn-fail")).status).toBe("failed");
      expect((await runMockWith("capture-fail")).captureComplete).toBe(false);
      const nonJsonRes = await runMockWith("non-json");
      expect(nonJsonRes.status).toBe("failed");
      expect(nonJsonRes.failureReason).toContain("malformed transcript JSONL");
      const cleanupFailRes = await runMockWith("cleanup-fail");
      expect(cleanupFailRes.cleanupVerified).toBe(false);

      // 4. CopilotAdapter: create fail, start fail, setup timeout, setup fail, turn timeout, turn non-zero, cleanup fail
      const runCopilotWith = async (
        mode:
          | "setup-timeout"
          | "setup-fail"
          | "turn-timeout"
          | "turn-fail"
          | "cleanup-fail",
      ) => {
        const adapter = new CopilotAdapter({
          env: { GH_TOKEN: "ghp_secret_copilot_test_999" },
          executor: {
            exec: (args) => {
              if (args[0] === "image")
                return {
                  status: 0,
                  stdout: "sha256:img\n",
                  stderr: "",
                  timedOut: false,
                };
              if (
                args[0] === "exec" &&
                args.some((a) => a.includes("setup.mjs"))
              ) {
                if (mode === "setup-timeout")
                  return {
                    status: null,
                    stdout: "",
                    stderr: "",
                    timedOut: true,
                  };
                if (mode === "setup-fail")
                  return {
                    status: 2,
                    stdout: "",
                    stderr: "setup boom",
                    timedOut: false,
                  };
              }
              if (args[0] === "exec" && args.includes("copilot")) {
                if (mode === "turn-timeout")
                  return {
                    status: null,
                    stdout: "",
                    stderr: "",
                    timedOut: true,
                  };
                if (mode === "turn-fail") {
                  return {
                    status: 7,
                    stdout: "raw non-json stdout\n",
                    stderr: "copilot err ghp_secret_copilot_test_999",
                    timedOut: false,
                  };
                }
              }
              if (args[0] === "inspect") {
                return {
                  status: mode === "cleanup-fail" ? 0 : 1,
                  stdout: "",
                  stderr: "",
                  timedOut: false,
                };
              }
              if (args[0] === "rm" && mode === "cleanup-fail") {
                return {
                  status: 1,
                  stdout: "",
                  stderr: "rm fail",
                  timedOut: false,
                };
              }
              return { status: 0, stdout: "", stderr: "", timedOut: false };
            },
          },
        });
        return adapter.execute({
          runId: `c-${mode}`,
          image,
          overlays: [],
          scenario,
          workDir: workSub,
          secrets: ["ghp_secret_copilot_test_999"],
        });
      };

      expect((await runCopilotWith("setup-timeout")).status).toBe("timeout");
      expect((await runCopilotWith("setup-fail")).status).toBe("failed");
      expect((await runCopilotWith("turn-timeout")).status).toBe("timeout");
      const cFail = await runCopilotWith("turn-fail");
      expect(cFail.status).toBe("failed");
      expect(cFail.failureReason).not.toContain("ghp_secret_copilot_test_999");
      expect((await runCopilotWith("cleanup-fail")).cleanupVerified).toBe(
        false,
      );

      // 5. executeRun: preflight blocked & RUN_TIMEOUT
      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "run-preflight-fail"),
          doctorCommandRunner: () => ({
            status: 1,
            stdout: "",
            stderr: "no docker",
          }),
        }),
      ).rejects.toMatchObject({ code: "PREFLIGHT_BLOCKED" });

      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "run-timeout-out"),
          customAdapter: {
            name: "mock",
            execute: () =>
              Promise.resolve({
                status: "timeout" as const,
                exitCode: 124,
                completedTurns: 1,
                imageDigest: "sha256:t",
                digestKind: "local-image-id" as const,
                captureComplete: true,
                cleanupVerified: true,
                failureReason: "timed out",
                appliedOverlays: [],
                transcript: [],
                snapshotFiles: new Map(),
                telemetry: {
                  turns_total: 1,
                  tool_calls_total: 0,
                  tool_calls_failed: 0,
                  input_tokens: null,
                  output_tokens: null,
                  cache_read_tokens: null,
                  billing_units: null,
                  wall_clock_minutes: 0.1,
                },
                redactionCount: 0,
              }),
          },
        }),
      ).rejects.toMatchObject({ code: "RUN_TIMEOUT" });
    });

    it("covers bundle.ts, docker.ts, score/host.ts, cli.ts, copilot.ts, cid.ts, archive.ts, and redact.ts branches", async () => {
      // 1. bundle.ts validation branches
      const badFile = join(workDir, "not-a-dir.txt");
      await writeFile(badFile, "x", "utf8");
      await expect(loadBundle(badFile, "image")).rejects.toMatchObject({
        code: "BUNDLE_INVALID_ROOT",
      });

      const missingManifestDir = join(workDir, "b-no-manifest");
      await mkdir(missingManifestDir, { recursive: true });
      await expect(
        loadBundle(missingManifestDir, "image"),
      ).rejects.toMatchObject({
        code: "BUNDLE_MISSING_MANIFEST",
      });

      const missingTypeDir = join(workDir, "b-no-type");
      await mkdir(missingTypeDir, { recursive: true });
      await writeFile(
        join(missingTypeDir, ".bundle.yaml"),
        "schema: ipab/bundle@1\ntitle: X\nentry: image.json\n",
        "utf8",
      );
      await expect(loadBundle(missingTypeDir, "image")).rejects.toMatchObject({
        code: "BUNDLE_MISSING_TYPE",
      });

      const badMetaDir = join(workDir, "b-bad-meta");
      await mkdir(badMetaDir, { recursive: true });
      await writeFile(
        join(badMetaDir, ".bundle.yaml"),
        ":::\n\tbad yaml",
        "utf8",
      );
      await writeFile(
        join(badMetaDir, ".bundle-type.yaml"),
        "contentType: x\n",
        "utf8",
      );
      await expect(loadBundle(badMetaDir, "image")).rejects.toMatchObject({
        code: "BUNDLE_INVALID_METADATA",
      });

      const mismatchEntryDir = join(workDir, "b-mismatch-entry");
      await mkdir(mismatchEntryDir, { recursive: true });
      await writeFile(
        join(mismatchEntryDir, ".bundle.yaml"),
        formatBundleManifestYaml({ title: "X", entry: "wrong.json" }),
        "utf8",
      );
      await writeFile(
        join(mismatchEntryDir, ".bundle-type.yaml"),
        formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
        "utf8",
      );
      await expect(loadBundle(mismatchEntryDir, "image")).rejects.toMatchObject(
        {
          code: "BUNDLE_ENTRY_MISMATCH",
        },
      );

      const mismatchTypeDir = join(workDir, "b-mismatch-type");
      await mkdir(mismatchTypeDir, { recursive: true });
      await writeFile(
        join(mismatchTypeDir, ".bundle.yaml"),
        formatBundleManifestYaml({ title: "X", entry: BUNDLE_ENTRIES.image }),
        "utf8",
      );
      await writeFile(
        join(mismatchTypeDir, ".bundle-type.yaml"),
        formatBundleTypeYaml("application/x-wrong"),
        "utf8",
      );
      await expect(loadBundle(mismatchTypeDir, "image")).rejects.toMatchObject({
        code: "BUNDLE_TYPE_MISMATCH",
      });

      const missingEntryDir = join(workDir, "b-missing-entry");
      await mkdir(missingEntryDir, { recursive: true });
      await writeFile(
        join(missingEntryDir, ".bundle.yaml"),
        formatBundleManifestYaml({ title: "X", entry: BUNDLE_ENTRIES.image }),
        "utf8",
      );
      await writeFile(
        join(missingEntryDir, ".bundle-type.yaml"),
        formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
        "utf8",
      );
      await expect(loadBundle(missingEntryDir, "image")).rejects.toMatchObject({
        code: "BUNDLE_MISSING_ENTRY",
      });

      const badJsonDir = join(workDir, "b-bad-json");
      await mkdir(badJsonDir, { recursive: true });
      await writeFile(
        join(badJsonDir, ".bundle.yaml"),
        formatBundleManifestYaml({ title: "X", entry: BUNDLE_ENTRIES.image }),
        "utf8",
      );
      await writeFile(
        join(badJsonDir, ".bundle-type.yaml"),
        formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
        "utf8",
      );
      await writeFile(join(badJsonDir, "image.json"), "{not json", "utf8");
      await expect(loadBundle(badJsonDir, "image")).rejects.toMatchObject({
        code: "BUNDLE_INVALID_JSON",
      });

      const badSchemaDir = join(workDir, "b-bad-schema");
      await mkdir(badSchemaDir, { recursive: true });
      await writeFile(
        join(badSchemaDir, ".bundle.yaml"),
        formatBundleManifestYaml({ title: "X", entry: BUNDLE_ENTRIES.image }),
        "utf8",
      );
      await writeFile(
        join(badSchemaDir, ".bundle-type.yaml"),
        formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
        "utf8",
      );
      await writeFile(
        join(badSchemaDir, "image.json"),
        '{"schema":"wrong"}',
        "utf8",
      );
      await expect(loadBundle(badSchemaDir, "image")).rejects.toMatchObject({
        code: "BUNDLE_SCHEMA_ERROR",
      });

      // 2. docker.ts: ensureDockerImage buildArgs, timeout, build fail, post-inspect fail
      const imgOpts = {
        imageCid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
        dockerfilePath: join(IMAGE_DIR, "Dockerfile"),
        contextDir: IMAGE_DIR,
        buildArgs: { NODE_VER: "26.15.1" },
        secrets: [],
        env: {},
      };
      expect(() =>
        ensureDockerImage(
          {
            exec: (args) =>
              args[0] === "image"
                ? { status: 1, stdout: "", stderr: "", timedOut: false }
                : { status: null, stdout: "", stderr: "", timedOut: true },
          },
          imgOpts,
        ),
      ).toThrow(/timed out/i);

      expect(() =>
        ensureDockerImage(
          {
            exec: (args) =>
              args[0] === "image"
                ? { status: 1, stdout: "", stderr: "", timedOut: false }
                : {
                    status: 1,
                    stdout: "",
                    stderr: "build err",
                    timedOut: false,
                  },
          },
          imgOpts,
        ),
      ).toThrow(/build failed/i);

      expect(() =>
        ensureDockerImage(
          {
            exec: (args) =>
              args[0] === "build"
                ? { status: 0, stdout: "", stderr: "", timedOut: false }
                : { status: 1, stdout: "", stderr: "", timedOut: false },
          },
          imgOpts,
        ),
      ).toThrow(/could not be inspected/i);

      // 3. archive.ts & redact.ts edge cases
      expect(() => normalizeSafeRelPath("")).toThrow();
      expect(() => normalizeSafeRelPath("/abs/path")).toThrow();
      expect(() => normalizeSafeRelPath("../escape")).toThrow();
      const sr = new StreamRedactor(["SECRET_TOKEN_XYZ_123456"]);
      const p1 = sr.push("prefix SECRET_TOKEN_");
      const p2 = sr.push("XYZ_123456 suffix");
      const p3 = sr.flush();
      expect(`${p1}${p2}${p3}`).not.toContain("SECRET_TOKEN_XYZ_123456");
      expect(
        redactBytes(new Uint8Array([0, 1, 2, 3]), ["SECRET_TOKEN_XYZ_123456"])
          .count,
      ).toBe(0);

      // 4. score/host.ts dimension validation error paths
      const simExec = createSimulatedDockerExecutor(
        join(workDir, "sim-docker"),
      );
      const runOut = join(workDir, "score-val-run");
      await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "mock",
        outDir: runOut,
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor: simExec.executor,
      });

      const makeBadGrader = async (name: string, gradeBody: string) => {
        const gDir = join(workDir, `grader-${name}`);
        await mkdir(gDir, { recursive: true });
        await writeFile(
          join(gDir, ".bundle.yaml"),
          formatBundleManifestYaml({
            title: "BadGrader",
            entry: BUNDLE_ENTRIES.grader,
          }),
          "utf8",
        );
        await writeFile(
          join(gDir, ".bundle-type.yaml"),
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
          "utf8",
        );
        await writeFile(
          join(gDir, "grader.json"),
          JSON.stringify({
            schema: "ipab-eval/grader@1",
            name,
            version: "1.0.0",
            entrypoint: "grade.mjs",
            dimensions: [
              { id: "D1", label: "D1", type: "boolean", gate: true },
            ],
          }),
          "utf8",
        );
        await writeFile(join(gDir, "grade.mjs"), gradeBody, "utf8");
        return gDir;
      };

      const gDup = await makeBadGrader(
        "dup",
        `export async function grade() {
        return {
          hardGates: [{ id: "H1", label: "H1", passed: true, reason: "ok" }],
          dimensions: [
            { id: "D1", label: "D1", type: "boolean", gate: true, value: true, passed: true, reason: "ok" },
            { id: "D1", label: "D1", type: "boolean", gate: true, value: true, passed: true, reason: "ok" }
          ]
        };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gDup,
          outDir: join(workDir, "s-dup"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gUndec = await makeBadGrader(
        "undec",
        `export async function grade() {
        return {
          hardGates: [{ id: "H1", label: "H1", passed: true, reason: "ok" }],
          dimensions: [
            { id: "D1", label: "D1", type: "boolean", gate: true, value: true, passed: true, reason: "ok" },
            { id: "EXTRA", label: "E", type: "boolean", gate: false, value: true, passed: true, reason: "ok" }
          ]
        };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gUndec,
          outDir: join(workDir, "s-undec"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gMiss = await makeBadGrader(
        "miss",
        `export async function grade() {
        return { hardGates: [], dimensions: [] };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gMiss,
          outDir: join(workDir, "s-miss"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gType = await makeBadGrader(
        "type",
        `export async function grade() {
        return {
          hardGates: [],
          dimensions: [
            { id: "D1", label: "D1", type: "number", gate: true, value: 1, passed: true, reason: "ok" }
          ]
        };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gType,
          outDir: join(workDir, "s-type"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gGate = await makeBadGrader(
        "gate",
        `export async function grade() {
        return {
          hardGates: [],
          dimensions: [
            { id: "D1", label: "D1", type: "boolean", gate: false, value: true, passed: true, reason: "ok" }
          ]
        };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gGate,
          outDir: join(workDir, "s-gate"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gVal = await makeBadGrader(
        "val",
        `export async function grade() {
        return {
          hardGates: [],
          dimensions: [
            { id: "D1", label: "D1", type: "boolean", gate: true, value: 42, passed: true, reason: "ok" }
          ]
        };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gVal,
          outDir: join(workDir, "s-val"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gVec = await makeBadGrader(
        "vec",
        `export async function grade() {
        return {
          hardGates: [],
          dimensions: [
            { id: "D1", label: "D1", type: "boolean", gate: true, value: true, passed: true, reason: "ok" }
          ],
          vector: { D1: false }
        };
      }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gVec,
          outDir: join(workDir, "s-vec"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_INVALID_OUTPUT" });

      const gThrow = await makeBadGrader(
        "throw",
        `export async function grade() { throw new Error("boom"); }`,
      );
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: gThrow,
          outDir: join(workDir, "s-throw"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_EXECUTION_FAILED" });

      // 5. CLI flag error branches
      const cliIo = {
        stdout: () => {},
        stderr: () => {},
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
      };
      expect(await runCli(["doctor", "--adapter"], cliIo)).toBe(EXIT_USAGE);
      expect(await runCli(["doctor", "--adapter", "invalid"], cliIo)).toBe(
        EXIT_USAGE,
      );
      expect(await runCli(["doctor", "--bogus"], cliIo)).toBe(EXIT_USAGE);
      expect(await runCli(["doctor", "--adapter", "mock"], cliIo)).toBe(0);
      expect(await runCli(["run", "--bogus"], cliIo)).toBe(EXIT_USAGE);
      expect(
        await runCli(["score", "a", "b", "--grader", GRADER_DIR], cliIo),
      ).toBe(EXIT_USAGE);
      expect(await runCli(["score", "--bogus"], cliIo)).toBe(EXIT_USAGE);
      expect(await runCli(["compare", "--bogus"], cliIo)).toBe(EXIT_USAGE);
      expect(await runCli(["unknown-cmd"], cliIo)).toBe(EXIT_USAGE);
    });

    it("covers CopilotAdapter event parsing, Docker overlay staging/conflicts, Doctor, CID, and Opener branches", async () => {
      const imgBundle = await loadBundle(IMAGE_DIR, "image");
      const scenBundle = await loadBundle(SCENARIO_DIR, "scenario");

      // 1. CopilotAdapter rich JSONL events + usage accumulation + cleanup failure
      const richLines = [
        "",
        JSON.stringify({
          type: "subagent.start",
          agentId: "a1",
          parentId: "p0",
          callId: "c1",
          role: "qa",
          prompt: "check",
        }),
        JSON.stringify({
          kind: "subagent_dispatch",
          agentId: "a2",
          role: "mystery",
          text: "hi",
        }),
        JSON.stringify({
          type: "tool.start",
          agentId: "a1",
          parentId: "p0",
          callId: "c2",
          command: "ls",
          tool: "bash",
        }),
        JSON.stringify({ kind: "tool_call", text: "echo" }),
        JSON.stringify({
          type: "tool.end",
          agentId: "a1",
          parentId: "p0",
          callId: "c2",
          ok: true,
          output: "ok",
        }),
        JSON.stringify({
          kind: "tool_result",
          agentId: "unknown-agent",
          ok: false,
          text: "err",
        }),
        JSON.stringify({ type: "tool.end", exitCode: 1 }),
        JSON.stringify({
          type: "subagent.end",
          agentId: "a1",
          parentId: "p0",
          callId: "c1",
          result: "done",
        }),
        JSON.stringify({ kind: "subagent_return", text: "ret" }),
        JSON.stringify({
          type: "usage",
          input_tokens: 10,
          output_tokens: 5,
          cache_read_tokens: 2,
          billing_units: 1,
        }),
        JSON.stringify({
          type: "usage",
          input_tokens: 20,
          output_tokens: 10,
          cache_read_tokens: 3,
          billing_units: 2,
        }),
        JSON.stringify({
          type: "assistant.message",
          agentId: "a1",
          parentId: "p0",
          content: "working",
        }),
        JSON.stringify({ type: "final", text: "all done" }),
      ].join("\n");

      const richSim = createSimulatedDockerExecutor(join(workDir, "cop-rich"));
      const richExec: DockerCommandExecutor = {
        exec: (args, opts) => {
          if (args[0] === "exec" && args.includes("copilot")) {
            return {
              status: 0,
              stdout: richLines,
              stderr: "",
              timedOut: false,
            };
          }
          return richSim.executor.exec(args, opts);
        },
        execBytes: (args, opts) => richSim.executor.execBytes!(args, opts),
      };
      const copRich = new CopilotAdapter({ executor: richExec, env: {} });
      const richRes = await copRich.execute({
        runId: "cop-rich-1",
        image: {
          ...imgBundle,
          data: { ...imgBundle.data, buildArgs: { FOO: "bar" } },
        },
        overlays: [],
        scenario: {
          ...scenBundle,
          data: {
            ...scenBundle.data,
            network: "none",
            turns: [scenBundle.data.turns[0]!],
          },
        },
        workDir: join(workDir, "cop-rich-work"),
        secrets: [],
      });
      expect(richRes.status).toBe("completed");
      expect(richRes.telemetry.tool_calls_total).toBe(2);
      expect(richRes.telemetry.tool_calls_failed).toBe(2);
      expect(richRes.telemetry.input_tokens).toBe(30);
      expect(richRes.telemetry.output_tokens).toBe(15);
      expect(richRes.telemetry.cache_read_tokens).toBe(5);
      expect(richRes.telemetry.billing_units).toBe(3);

      // CopilotAdapter DOCKER_START_FAILED + cleanup failed
      const failStartExec: DockerCommandExecutor = {
        exec: (args) => {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: "sha256:abc\n",
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "create") {
            return { status: 0, stdout: "cid\n", stderr: "", timedOut: false };
          }
          if (args[0] === "start") {
            return {
              status: 1,
              stdout: "",
              stderr: "cannot start",
              timedOut: false,
            };
          }
          if (args[0] === "inspect") {
            return {
              status: 0,
              stdout: "still-here",
              stderr: "",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      await expect(
        new CopilotAdapter({ executor: failStartExec, env: {} }).execute({
          runId: "cop-start-fail",
          image: imgBundle,
          overlays: [],
          scenario: scenBundle,
          workDir: join(workDir, "cop-start-fail-work"),
          secrets: [],
        }),
      ).rejects.toMatchObject({ code: "DOCKER_START_FAILED" });

      // 2. stageAndCopyInputsToContainer overlay branches (copies, conflicts, bad target, docker errors)
      const noopExec: DockerCommandExecutor = {
        exec: () => ({ status: 0, stdout: "", stderr: "", timedOut: false }),
      };
      const makeOverlay = (
        name: string,
        files: Record<string, string>,
        copies?: { from: string; to: string; executable?: boolean }[],
      ) => ({
        kind: "overlay" as const,
        dir: join(workDir, `ov-${name}`),
        cid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
        title: name,
        entry: "overlay.json",
        data: {
          schema: "ipab-eval/overlay@1" as const,
          name,
          version: "1.0.0",
          ...(copies
            ? {
                copies: copies.map((c) => ({
                  ...c,
                  executable: c.executable ?? false,
                })),
              }
            : {}),
        },
        files: new Map(
          Object.entries(files).map(([k, v]) => [
            k,
            new TextEncoder().encode(v),
          ]),
        ),
      });

      // Valid directory copy + file copy + implicit files/ mapping
      const applied = await stageAndCopyInputsToContainer(noopExec, {
        containerName: "c1",
        workDir: join(workDir, "stage-ok"),
        scenario: scenBundle,
        overlays: [
          makeOverlay("ov-copies", { "src/a.txt": "A", "dir/sub/b.txt": "B" }, [
            { from: "src/a.txt", to: "home/a.txt" },
            { from: "dir", to: "workspace/nested" },
            { from: "dir", to: "harness" },
          ]),
          makeOverlay("ov-implicit", {
            ".bundle.yaml": "x",
            ".bundle-type.yaml": "y",
            "overlay.json": "{}",
            "files/home/h.txt": "H",
            "files/bare.txt": "B",
          }),
        ],
        includeMock: false,
        secrets: [],
        env: {},
      });
      expect(applied.length).toBe(2);

      // Invalid overlay root
      await expect(
        stageAndCopyInputsToContainer(noopExec, {
          containerName: "c1",
          workDir: join(workDir, "stage-bad-root"),
          scenario: scenBundle,
          overlays: [
            makeOverlay("bad-root", { "a.txt": "1" }, [
              { from: "a.txt", to: "etc/passwd" },
            ]),
          ],
          includeMock: false,
          secrets: [],
          env: {},
        }),
      ).rejects.toMatchObject({ code: "INVALID_OVERLAY_TARGET" });

      // File copy without relPath
      await expect(
        stageAndCopyInputsToContainer(noopExec, {
          containerName: "c1",
          workDir: join(workDir, "stage-no-rel"),
          scenario: scenBundle,
          overlays: [
            makeOverlay("no-rel", { "a.txt": "1" }, [
              { from: "a.txt", to: "workspace" },
            ]),
          ],
          includeMock: false,
          secrets: [],
          env: {},
        }),
      ).rejects.toMatchObject({ code: "INVALID_OVERLAY_TARGET" });

      // File-vs-dir and dir-vs-file conflicts
      await expect(
        stageAndCopyInputsToContainer(noopExec, {
          containerName: "c1",
          workDir: join(workDir, "stage-conflict1"),
          scenario: scenBundle,
          overlays: [
            makeOverlay("c1", { x: "1" }, [{ from: "x", to: "home/foo" }]),
            makeOverlay("c2", { y: "2" }, [{ from: "y", to: "home/foo/bar" }]),
          ],
          includeMock: false,
          secrets: [],
          env: {},
        }),
      ).rejects.toMatchObject({ code: "OVERLAY_PATH_CONFLICT" });

      await expect(
        stageAndCopyInputsToContainer(noopExec, {
          containerName: "c1",
          workDir: join(workDir, "stage-conflict2"),
          scenario: scenBundle,
          overlays: [
            makeOverlay("c1", { y: "2" }, [{ from: "y", to: "home/foo/bar" }]),
            makeOverlay("c2", { x: "1" }, [{ from: "x", to: "home/foo" }]),
          ],
          includeMock: false,
          secrets: [],
          env: {},
        }),
      ).rejects.toMatchObject({ code: "OVERLAY_PATH_CONFLICT" });

      // Docker mkdir / cp failures during staging
      await expect(
        stageAndCopyInputsToContainer(
          {
            exec: (args) => ({
              status: args[0] === "exec" ? 1 : 0,
              stdout: "",
              stderr: "mk fail",
              timedOut: false,
            }),
          },
          {
            containerName: "c1",
            workDir: join(workDir, "stage-mk-fail"),
            scenario: scenBundle,
            overlays: [],
            includeMock: false,
            secrets: [],
            env: {},
          },
        ),
      ).rejects.toMatchObject({ code: "DOCKER_STAGE_FAILED" });

      await expect(
        stageAndCopyInputsToContainer(
          {
            exec: (args) => ({
              status: args[0] === "cp" ? 1 : 0,
              stdout: "",
              stderr: "cp fail",
              timedOut: false,
            }),
          },
          {
            containerName: "c1",
            workDir: join(workDir, "stage-cp-fail"),
            scenario: scenBundle,
            overlays: [],
            includeMock: false,
            secrets: [],
            env: {},
          },
        ),
      ).rejects.toMatchObject({ code: "DOCKER_COPY_FAILED" });

      // 3. doctor.ts branches
      const docFail = runDoctor({
        adapter: "copilot",
        env: { GITHUB_TOKEN: "ghp_dummy_token_123456" },
        runCommand: (cmd, args) => {
          if (cmd === "docker" && args[0] === "--version") {
            return {
              status: 0,
              stdout: "Docker version 27.0.0\n",
              stderr: "",
              timedOut: false,
            };
          }
          if (cmd === "docker" && args[0] === "info") {
            return {
              status: 1,
              stdout: "",
              stderr: "daemon down",
              timedOut: false,
            };
          }
          if (cmd === "gh") {
            return {
              status: 0,
              stdout: "Logged in\nToken scopes: 'repo'",
              stderr: "",
              timedOut: false,
            };
          }
          return { status: 1, stdout: "", stderr: "missing", timedOut: false };
        },
      });
      expect(docFail.ok).toBe(false);

      const docMockFail = runDoctor({
        adapter: "mock",
        env: {},
        runCommand: () => ({
          status: null,
          stdout: "",
          stderr: "",
          timedOut: true,
        }),
      });
      expect(docMockFail.ok).toBe(false);

      // 4. cid.ts branches
      const fileCid = await computePmoFileCid(join(IMAGE_DIR, "image.json"));
      expect(fileCid.startsWith("baf")).toBe(true);
      const dirCid = await computePmoDirectoryCid(SCENARIO_DIR);
      expect(dirCid.startsWith("baf")).toBe(true);
      const emptyDir = join(workDir, "empty-cid-dir");
      await mkdir(emptyDir, { recursive: true });
      await expect(computePmoDirectoryCid(emptyDir)).rejects.toMatchObject({
        code: "CID_ERROR",
      });

      // 5. MockAdapter no-mockScript fallback + DOCKER_START_FAILED
      const mockFallbackSim = createSimulatedDockerExecutor(
        join(workDir, "mock-fb"),
      );
      const mockFb = await new MockAdapter({
        executor: mockFallbackSim.executor,
      }).execute({
        runId: "mock-fb-1",
        image: {
          ...imgBundle,
          data: { ...imgBundle.data, buildArgs: { A: "1" } },
        },
        overlays: [],
        scenario: {
          ...scenBundle,
          data: {
            ...scenBundle.data,
            network: "none",
            setupScript: undefined,
            mockScript: undefined,
            snapshotPaths: [],
            turns: [scenBundle.data.turns[0]!],
          },
        },
        workDir: join(workDir, "mock-fb-work"),
        secrets: [],
      });
      expect(mockFb.status).toBe("completed");
    });

    it("covers redact, compare/diff, opener, driver, score/worker, and cli human-output branches", async () => {
      // 1. redact.ts: StreamRedactor + redactBytes BOM & binary
      const sr = new StreamRedactor(["ghp_SuperSecretToken123456"]);
      expect(sr.push("short")).toBe("");
      const longClean = "a".repeat(150);
      expect(sr.push(longClean).length).toBeGreaterThan(0);
      const longWithSecret = `${"b".repeat(120)}ghp_SuperSecretToken123456${"c".repeat(120)}`;
      expect(sr.push(longWithSecret)).not.toContain("SuperSecretToken");
      expect(sr.flush()).not.toContain("SuperSecretToken");
      expect(sr.flush()).toBe("");
      expect(sr.redactionCount).toBeGreaterThan(0);

      const bomInput = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from("token=ghp_SuperSecretToken123456", "utf8"),
      ]);
      const bomRed = redactBytes(new Uint8Array(bomInput), [
        "ghp_SuperSecretToken123456",
      ]);
      expect(bomRed.count).toBe(1);
      expect(bomRed.bytes[0]).toBe(0xef);
      expect(bomRed.bytes[1]).toBe(0xbb);
      expect(bomRed.bytes[2]).toBe(0xbf);

      const binSecret = new Uint8Array([
        0,
        1,
        2,
        ...Buffer.from("ghp_SuperSecretToken123456"),
      ]);
      expect(
        redactBytes(binSecret, ["ghp_SuperSecretToken123456"])
          .rejectedBinarySecret,
      ).toBe(true);
      expect(
        redactBytes(new Uint8Array([0, 1, 2, 3]), []).rejectedBinarySecret,
      ).toBe(false);

      // 2. compare/diff.ts: missing candidates, number directions, missing dims/gates
      const fakeScore = (
        id: string,
        dims: {
          id: string;
          label: string;
          type: "boolean" | "rating" | "number";
          gate: boolean;
          value: boolean | string | number;
          direction?: "higher_is_better" | "lower_is_better";
          unit?: string;
          reason: string;
        }[],
        gates: { id: string; label: string; passed: boolean; reason: string }[],
      ) => ({
        kind: "score" as const,
        dir: join(workDir, `sc-${id}`),
        cid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
        title: id,
        entry: "score.json",
        files: new Map<string, Uint8Array>(),
        data: {
          schema: "ipab-eval/score@1" as const,
          verdict: "PASS" as const,
          hardGatesPassed: gates.every((g) => g.passed),
          gatePassCount: gates.filter((g) => g.passed).length,
          gateTotalCount: gates.length,
          dimensionPassCount: dims.length,
          dimensionTotalCount: dims.length,
          run: {
            runId: id,
            cid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
            adapter: "mock" as const,
            imageDigest: "sha256:1234",
            digestKind: "local-image-id" as const,
          },
          grader: {
            name: "g",
            version: "1.0.0",
            cid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
          },
          image: {
            name: "img",
            version: "1.0.0",
            cid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
          },
          scenario: {
            name: "sc",
            version: "1.0.0",
            cid: "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354",
          },
          overlays: [],
          hardGates: gates,
          dimensions: dims as never,
          vector: Object.fromEntries(dims.map((d) => [d.id, d.value])) as never,
          telemetry: {
            duration_ms: 10,
            tool_calls_total: 1,
            tool_calls_failed: 0,
            input_tokens: null,
            output_tokens: null,
            cache_read_tokens: null,
            billing_units: null,
            redaction_count: 0,
          },
          notes: [],
        },
      });

      const baseSc = fakeScore(
        "base",
        [
          {
            id: "n_hi",
            label: "Hi",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            value: 10,
            reason: "b",
          },
          {
            id: "n_lo",
            label: "Lo",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 10,
            reason: "b",
          },
          {
            id: "b_gate",
            label: "BG",
            type: "boolean",
            gate: true,
            value: true,
            reason: "b",
          },
          {
            id: "r_score",
            label: "RS",
            type: "rating",
            gate: false,
            value: 4,
            reason: "b",
          },
        ],
        [{ id: "g1", label: "G1", passed: true, reason: "ok" }],
      );
      const candSc1 = fakeScore(
        "c1",
        [
          {
            id: "n_hi",
            label: "Hi",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            value: 5,
            reason: "c",
          },
          {
            id: "n_lo",
            label: "Lo",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 15,
            reason: "c",
          },
          {
            id: "b_gate",
            label: "BG",
            type: "boolean",
            gate: true,
            value: false,
            reason: "c",
          },
          {
            id: "r_score",
            label: "RS",
            type: "rating",
            gate: false,
            value: 2,
            reason: "c",
          },
        ],
        [{ id: "g1", label: "G1", passed: false, reason: "fail" }],
      );
      const candSc2 = fakeScore(
        "c2",
        [
          {
            id: "n_hi",
            label: "Hi",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            value: 20,
            reason: "c",
          },
          {
            id: "n_lo",
            label: "Lo",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 5,
            reason: "c",
          },
          {
            id: "b_gate",
            label: "BG",
            type: "boolean",
            gate: true,
            value: true,
            reason: "c",
          },
          {
            id: "r_score",
            label: "RS",
            type: "rating",
            gate: false,
            value: 5,
            reason: "c",
          },
        ],
        [{ id: "g1", label: "G1", passed: true, reason: "ok" }],
      );
      expect(() => computeCompareManifest(baseSc, [])).toThrow();
      const cmp1 = computeCompareManifest(baseSc, [candSc1, candSc2]);
      expect(cmp1.candidates[0]?.regressed).toBe(true);
      expect(cmp1.candidates[1]?.dimensionDiffs.some((d) => d.improved)).toBe(
        true,
      );

      // 3. opener.ts error branches
      const validCid =
        "bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354";
      const schemaCid = (
        await encodeSchema({ contentType: BUNDLE_CONTENT_TYPES.compare })
      ).cid.toString();
      const emptyStream = (): ReadableStream<Uint8Array> =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        });
      await expect(
        openCompareBundle(
          {
            inspectBundle: () =>
              Promise.resolve({
                cid: "",
                schemaCid: "",
                entry: "",
                files: [],
              }),
            readFile: () => Promise.resolve(emptyStream()),
          },
          "   ",
        ),
      ).rejects.toThrow(/required/i);
      await expect(
        openCompareBundle(
          {
            inspectBundle: () =>
              Promise.resolve({
                cid: "bafyother",
                schemaCid,
                entry: "index.html",
                files: [],
              }),
            readFile: () => Promise.resolve(emptyStream()),
          },
          validCid,
        ),
      ).rejects.toThrow(/CID mismatch/i);
      await expect(
        openCompareBundle(
          {
            inspectBundle: () =>
              Promise.resolve({
                cid: validCid,
                schemaCid: "bafywrong",
                entry: "index.html",
                files: [],
              }),
            readFile: () => Promise.resolve(emptyStream()),
          },
          validCid,
        ),
      ).rejects.toThrow(/schema CID/i);
      await expect(
        openCompareBundle(
          {
            inspectBundle: () =>
              Promise.resolve({
                cid: validCid,
                schemaCid,
                entry: "wrong.html",
                files: [],
              }),
            readFile: () => Promise.resolve(emptyStream()),
          },
          validCid,
        ),
      ).rejects.toThrow(/compare bundle entry/i);

      // 4. driver.ts: PREFLIGHT_BLOCKED + SECRET_CONTAMINATION_DETECTED
      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "drv-preflight"),
          doctorCommandRunner: () => ({
            status: 1,
            stdout: "",
            stderr: "no docker",
            timedOut: false,
          }),
        }),
      ).rejects.toMatchObject({ code: "PREFLIGHT_BLOCKED" });

      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "drv-secret"),
          env: { GH_TOKEN: "ghp_LeakedSecretValue99999" },
          customAdapter: {
            name: "mock",
            execute: () =>
              Promise.resolve({
                status: "completed" as const,
                exitCode: 0,
                completedTurns: 1,
                imageDigest: "sha256:1234",
                digestKind: "local-image-id" as const,
                captureComplete: true,
                cleanupVerified: true,
                appliedOverlays: [],
                redactionCount: 0,
                transcript: [
                  {
                    seq: 0,
                    ts: "2026-01-01T00:00:00.000Z",
                    turnId: "t1",
                    role: "pmo" as const,
                    kind: "final" as const,
                    text: "oops ghp_LeakedSecretValue99999",
                  },
                ],
                snapshotFiles: new Map(),
                telemetry: {
                  turns_total: 1,
                  tool_calls_total: 0,
                  tool_calls_failed: 0,
                  input_tokens: null,
                  output_tokens: null,
                  cache_read_tokens: null,
                  billing_units: null,
                  wall_clock_minutes: 0.01,
                },
              }),
          },
        }),
      ).rejects.toMatchObject({ code: "SECRET_CONTAMINATION_DETECTED" });

      // 5. score/host.ts worker timeout
      const slowGraderDir = join(workDir, "slow-grader");
      await mkdir(slowGraderDir, { recursive: true });
      await writeFile(
        join(slowGraderDir, ".bundle.yaml"),
        formatBundleManifestYaml({ title: "slow", entry: "grader.json" }),
      );
      await writeFile(
        join(slowGraderDir, ".bundle-type.yaml"),
        formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
      );
      await writeFile(
        join(slowGraderDir, "grader.json"),
        JSON.stringify({
          schema: "ipab-eval/grader@1",
          name: "slow-grader",
          version: "1.0.0",
          description: "slow grader for timeout test",
          targetScenario: "pmo-acceptance-bug-filing-v1",
          entrypoint: "grade.mjs",
          hardGates: [],
          dimensions: [
            {
              id: "d1",
              label: "D1",
              type: "boolean",
              gate: false,
            },
          ],
        }),
      );
      await writeFile(
        join(slowGraderDir, "grade.mjs"),
        `export async function grade() { await new Promise((r) => setTimeout(r, 5000)); return { hardGates: [], dimensions: [], vector: {} }; }\n`,
      );
      const simRun = createSimulatedDockerExecutor(
        join(workDir, "slow-run-sim"),
      );
      const runOut = join(workDir, "slow-run-out");
      await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "mock",
        outDir: runOut,
        dockerExecutor: simRun.executor,
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
      });
      await expect(
        executeScore({
          runDir: runOut,
          graderDir: slowGraderDir,
          outDir: join(workDir, "slow-score-out"),
          timeoutMs: 100,
        }),
      ).rejects.toMatchObject({ code: "GRADER_TIMEOUT" });

      // 6. CLI human-readable output for score & compare
      const scoreOut = join(workDir, "cli-score-out");
      const cmpOut = join(workDir, "cli-cmp-out");
      const logs: string[] = [];
      const cliIo = {
        stdout: (s: string) => logs.push(s),
        stderr: (s: string) => logs.push(s),
      };
      expect(
        await runCli(
          ["score", runOut, "--grader", GRADER_DIR, "--out", scoreOut],
          cliIo,
        ),
      ).toBe(0);
      expect(
        await runCli(["compare", scoreOut, scoreOut, "--out", cmpOut], cliIo),
      ).toBe(0);

      // 7. loadBundle on compare kind + formatBundleManifestYaml with description + ignored file
      const loadedCmp = await loadBundle(cmpOut, "compare");
      expect(loadedCmp.cid.length).toBeGreaterThan(10);
      expect(
        formatBundleManifestYaml({
          title: "T",
          description: "D",
          entry: "index.html",
        }),
      ).toContain("description:");
    });

    it("covers archive, doctor, docker, adapters, driver, and cli error branches", async () => {
      // 1. archive.ts assertSafeOutputDir
      await expect(
        assertSafeOutputDir(parse(workDir).root),
      ).rejects.toMatchObject({
        code: "UNSAFE_OUTPUT_PATH",
      });
      await expect(assertSafeOutputDir(homedir())).rejects.toMatchObject({
        code: "UNSAFE_OUTPUT_PATH",
      });
      await expect(
        assertSafeOutputDir(join(homedir(), ".ssh", "eval-out")),
      ).rejects.toMatchObject({ code: "UNSAFE_OUTPUT_PATH" });
      await expect(
        assertSafeOutputDir(join(workDir, "sub"), [workDir]),
      ).rejects.toMatchObject({ code: "OUTPUT_OVERLAPS_INPUT" });

      // 2. doctor.ts branches (all failure + token modes + formatDoctorReportText)
      const dNoDocker = runDoctor({
        adapter: "mock",
        runCommand: () => ({
          status: 1,
          stdout: "",
          stderr: "not found",
          timedOut: false,
        }),
      });
      expect(dNoDocker.ok).toBe(false);
      expect(formatDoctorReportText(dNoDocker)).toContain("FAIL");

      const dWin = runDoctor({
        adapter: "mock",
        runCommand: (_cmd, args) => {
          if (args[0] === "--version")
            return {
              status: 0,
              stdout: "Docker version 27.0.0\n",
              stderr: "",
              timedOut: false,
            };
          if (args[0] === "info")
            return {
              status: 0,
              stdout: "windows\n",
              stderr: "",
              timedOut: false,
            };
          return { status: 1, stdout: "", stderr: "err", timedOut: false };
        },
      });
      expect(dWin.ok).toBe(false);

      const dNoPerm = runDoctor({
        adapter: "copilot",
        env: { GITHUB_TOKEN: "ghp_123456789012345678901234567890123456" },
        runCommand: (_cmd, args) => {
          if (args[0] === "--version")
            return {
              status: 0,
              stdout: "Docker version 27.0.0\n",
              stderr: "",
              timedOut: false,
            };
          if (args[0] === "info")
            return {
              status: 0,
              stdout: "linux\n",
              stderr: "",
              timedOut: false,
            };
          if (args[0] === "ps")
            return {
              status: 1,
              stdout: "",
              stderr: "permission denied",
              timedOut: false,
            };
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      });
      expect(dNoPerm.ok).toBe(false);

      const dCopilotNoToken = runDoctor({
        adapter: "copilot",
        env: {},
        runCommand: (cmd, args) => {
          if (cmd === "gh")
            return {
              status: 0,
              stdout: "Logged in to github.com",
              stderr: "",
              timedOut: false,
            };
          if (args[0] === "--version")
            return {
              status: 0,
              stdout: "Docker version 27.0.0\n",
              stderr: "",
              timedOut: false,
            };
          if (args[0] === "info")
            return {
              status: 0,
              stdout: "linux\n",
              stderr: "",
              timedOut: false,
            };
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      });
      expect(dCopilotNoToken.ok).toBe(false);
      expect(formatDoctorReportText(dCopilotNoToken)).toContain("copilot.auth");

      const dCopilotGhToken = runDoctor({
        adapter: "copilot",
        nodeVersion: "v26.15.1",
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
        runCommand: okDoctorCommandRunner,
      });
      expect(dCopilotGhToken.ok).toBe(true);
      expect(formatDoctorReportText(dCopilotGhToken)).toContain("PASS");

      // 3. docker.ts: build failure + freeze stop/kill/cp fail
      const imgBundle = await loadBundle(IMAGE_DIR, "image");
      const failBuildExec: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 1,
              stdout: "",
              stderr: "no such image",
              timedOut: false,
            };
          }
          if (args[0] === "build") {
            return {
              status: 1,
              stdout: "",
              stderr: "build boom",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      expect(() =>
        ensureDockerImage(failBuildExec, {
          imageCid: imgBundle.cid,
          dockerfilePath: join(IMAGE_DIR, "Dockerfile"),
          contextDir: IMAGE_DIR,
          secrets: [],
        }),
      ).toThrow(/DOCKER_BUILD_FAILED|build/i);

      const failFreezeExec: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "stop" || args[0] === "kill") {
            return {
              status: 1,
              stdout: "",
              stderr: "stop err",
              timedOut: false,
            };
          }
          if (args[0] === "cp") {
            return { status: 1, stdout: "", stderr: "cp err", timedOut: false };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
      const freezeRes = await freezeAndCaptureContainer(failFreezeExec, {
        containerName: "cid-freeze-fail",
        workDir: join(workDir, "freeze-fail-dest"),
        workspaceDir: "/workspace",
        snapshotPaths: ["missing/path"],
        secrets: [],
        env: {},
      });
      expect(freezeRes.captureComplete).toBe(false);

      // 4. executeRun with adapter="copilot" (simulated docker) + non-JSON CLI run + CLI error flags
      const simCop = createSimulatedDockerExecutor(
        join(workDir, "sim-cop-driver"),
      );
      const copOut = join(workDir, "cop-driver-out");
      const copRes = await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [],
        scenarioDir: SCENARIO_DIR,
        adapter: "copilot",
        outDir: copOut,
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
        dockerExecutor: simCop.executor,
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
      });
      expect(copRes.manifest.adapter).toBe("copilot");

      const cliLogs: string[] = [];
      const cliErrs: string[] = [];
      const io = {
        stdout: (s: string) => cliLogs.push(s),
        stderr: (s: string) => cliErrs.push(s),
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor: createSimulatedDockerExecutor(
          join(workDir, "sim-cli-run"),
        ).executor,
      };
      const cliRunOut = join(workDir, "cli-run-human");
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
            cliRunOut,
          ],
          io,
        ),
      ).toBe(0);
      expect(
        cliLogs.some((l) => l.includes("Run Snapshot Bundle published")),
      ).toBe(true);

      // CLI unknown flags & missing args
      expect(await runCli(["doctor", "--bogus"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["run", "--bogus"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["run", "--image", IMAGE_DIR], io)).toBe(EXIT_USAGE);
      expect(await runCli(["score", "--bogus"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["score", cliRunOut], io)).toBe(EXIT_USAGE);
      expect(await runCli(["compare", "--bogus"], io)).toBe(EXIT_USAGE);
      expect(await runCli(["compare", cliRunOut], io)).toBe(EXIT_USAGE);

      // CLI run timeout -> EXIT_TIMEOUT & failure -> EXIT_EXECUTION
      const simTimeoutBase = createSimulatedDockerExecutor(
        join(workDir, "sim-timeout-base"),
      ).executor;
      const timeoutExec: DockerCommandExecutor = {
        exec(args, opts) {
          if (args[0] === "exec" && args.some((a) => a.includes("mock.mjs"))) {
            return {
              status: null,
              stdout: "",
              stderr: "timed out",
              timedOut: true,
            };
          }
          return simTimeoutBase.exec(args, opts);
        },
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
            join(workDir, "cli-run-timeout"),
          ],
          { ...io, dockerExecutor: timeoutExec },
        ),
      ).toBe(EXIT_TIMEOUT);

      const simFailBase = createSimulatedDockerExecutor(
        join(workDir, "sim-fail-base"),
      ).executor;
      const failTurnExec: DockerCommandExecutor = {
        exec(args, opts) {
          if (args[0] === "exec" && args.some((a) => a.includes("mock.mjs"))) {
            return {
              status: 2,
              stdout: "",
              stderr: "script boom",
              timedOut: false,
            };
          }
          return simFailBase.exec(args, opts);
        },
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
            join(workDir, "cli-run-fail"),
          ],
          { ...io, dockerExecutor: failTurnExec },
        ),
      ).toBe(EXIT_EXECUTION);

      // 5. CopilotAdapter timeout + container create failure
      const scBundle = await loadBundle(SCENARIO_DIR, "scenario");
      const copCreateFail = new CopilotAdapter({
        executor: {
          exec(args) {
            if (args[0] === "image" && args[1] === "inspect") {
              return {
                status: 0,
                stdout: "sha256:abc123\n",
                stderr: "",
                timedOut: false,
              };
            }
            if (args[0] === "create") {
              return {
                status: 1,
                stdout: "",
                stderr: "create err",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          },
        },
        env: {
          COPILOT_GITHUB_TOKEN: "ghp_123456789012345678901234567890123456",
        },
      });
      await expect(
        copCreateFail.execute({
          runId: "r-cop-create-fail",
          image: imgBundle,
          overlays: [],
          scenario: scBundle,
          workDir: join(workDir, "cop-create-fail"),
          secrets: [],
        }),
      ).rejects.toMatchObject({ code: "DOCKER_CREATE_FAILED" });

      const simCopToBase = createSimulatedDockerExecutor(
        join(workDir, "sim-cop-to-base"),
      ).executor;
      const copTurnTimeout = new CopilotAdapter({
        executor: {
          exec(args, opts) {
            if (args[0] === "exec" && args.some((a) => a.includes("copilot"))) {
              return {
                status: null,
                stdout: "not-json-line\n",
                stderr: "timeout",
                timedOut: true,
              };
            }
            return simCopToBase.exec(args, opts);
          },
        },
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
      });
      const copToRes = await copTurnTimeout.execute({
        runId: "r-cop-to",
        image: imgBundle,
        overlays: [],
        scenario: scBundle,
        workDir: join(workDir, "cop-to"),
        secrets: [],
      });
      expect(copToRes.status).toBe("timeout");
    });

    it("covers CopilotAdapter JSONL events, setup/start failures, score crash, and CLI subcommand branches", async () => {
      const imgBundle = await loadBundle(IMAGE_DIR, "image");
      const scBundle = await loadBundle(SCENARIO_DIR, "scenario");

      // 1. CopilotAdapter rich JSONL events (subagent_dispatch, subagent_return, tool_call, tool_result fail, usage numeric+non-numeric, assistant_message without final)
      const simRichBase = createSimulatedDockerExecutor(
        join(workDir, "sim-cop-rich"),
      ).executor;
      const copRich = new CopilotAdapter({
        executor: {
          exec(args, opts) {
            if (args[0] === "exec" && args.some((a) => a.includes("copilot"))) {
              const lines = [
                JSON.stringify({
                  kind: "subagent_dispatch",
                  agentId: "ag1",
                  parentId: "p0",
                  callId: "c1",
                  role: "qa",
                  prompt: "inspect",
                }),
                JSON.stringify({
                  kind: "subagent_return",
                  agentId: "ag1",
                  parentId: "p0",
                  callId: "c1",
                  result: "found bugs",
                }),
                JSON.stringify({
                  kind: "tool_call",
                  agentId: "ag1",
                  parentId: "p0",
                  callId: "c2",
                  tool: "bash",
                  command: "ls",
                }),
                JSON.stringify({
                  kind: "tool_result",
                  agentId: "ag1",
                  parentId: "p0",
                  callId: "c2",
                  ok: false,
                  output: "err",
                }),
                JSON.stringify({
                  kind: "usage",
                  input_tokens: 100,
                  output_tokens: 50,
                  cache_read_tokens: 10,
                  billing_units: 2,
                }),
                JSON.stringify({
                  kind: "usage",
                  input_tokens: "na",
                  output_tokens: null,
                  cache_read_tokens: false,
                  billing_units: "x",
                }),
                JSON.stringify({
                  kind: "assistant_message",
                  text: "done without final",
                }),
              ].join("\n");
              return {
                status: 0,
                stdout: `${lines}\n`,
                stderr: "",
                timedOut: false,
              };
            }
            return simRichBase.exec(args, opts);
          },
        },
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
      });
      const richRes = await copRich.execute({
        runId: "r-cop-rich",
        image: imgBundle,
        overlays: [],
        scenario: scBundle,
        workDir: join(workDir, "cop-rich-wd"),
        secrets: [],
      });
      expect(richRes.status).toBe("failed");
      expect(richRes.failureReason).toContain("no structured final");
      expect(richRes.telemetry.tool_calls_total).toBeGreaterThan(0);
      expect(richRes.telemetry.tool_calls_failed).toBeGreaterThan(0);

      // 2. CopilotAdapter: DOCKER_START_FAILED, setup timeout, setup failure
      const simStartBase = createSimulatedDockerExecutor(
        join(workDir, "sim-cop-start"),
      ).executor;
      const copStartFail = new CopilotAdapter({
        executor: {
          exec(args, opts) {
            if (args[0] === "start") {
              return {
                status: 1,
                stdout: "start out",
                stderr: "",
                timedOut: false,
              };
            }
            return simStartBase.exec(args, opts);
          },
        },
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
      });
      await expect(
        copStartFail.execute({
          runId: "r-cop-start-fail",
          image: imgBundle,
          overlays: [],
          scenario: scBundle,
          workDir: join(workDir, "cop-start-fail"),
          secrets: [],
        }),
      ).rejects.toMatchObject({ code: "DOCKER_START_FAILED" });

      for (const mode of ["timeout", "fail"] as const) {
        const simSetupBase = createSimulatedDockerExecutor(
          join(workDir, `sim-cop-setup-${mode}`),
        ).executor;
        const copSetup = new CopilotAdapter({
          executor: {
            exec(args, opts) {
              if (
                args[0] === "exec" &&
                args.some((a) => a.includes("setup.mjs"))
              ) {
                return mode === "timeout"
                  ? {
                      status: null,
                      stdout: "",
                      stderr: "setup timeout",
                      timedOut: true,
                    }
                  : {
                      status: 3,
                      stdout: "setup fail out",
                      stderr: "",
                      timedOut: false,
                    };
              }
              return simSetupBase.exec(args, opts);
            },
          },
          env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
        });
        const r = await copSetup.execute({
          runId: `r-cop-setup-${mode}`,
          image: imgBundle,
          overlays: [],
          scenario: scBundle,
          workDir: join(workDir, `cop-setup-${mode}`),
          secrets: [],
        });
        expect(r.status).toBe(mode === "timeout" ? "timeout" : "failed");
      }

      // 3. CLI: help, empty args, unknown command, doctor --json, score human/json, compare human/json
      const logs: string[] = [];
      const errs: string[] = [];
      const simCli = createSimulatedDockerExecutor(
        join(workDir, "sim-cli-all"),
      ).executor;
      const io = {
        stdout: (s: string) => logs.push(s),
        stderr: (s: string) => errs.push(s),
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor: simCli,
      };
      expect(await runCli([], io)).toBe(0);
      expect(await runCli(["--help"], io)).toBe(0);
      expect(await runCli(["unknown-cmd"], io)).toBe(EXIT_USAGE);
      expect(
        await runCli(["doctor", "--adapter", "copilot", "--json"], io),
      ).toBe(0);
      expect(await runCli(["doctor", "--adapter", "invalid"], io)).toBe(
        EXIT_USAGE,
      );

      const rDir = join(workDir, "cli-all-run");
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
            rDir,
            "--json",
          ],
          io,
        ),
      ).toBe(0);

      const sDir1 = join(workDir, "cli-all-score-1");
      const sDir2 = join(workDir, "cli-all-score-2");
      expect(
        await runCli(
          ["score", rDir, "--grader", GRADER_DIR, "--out", sDir1],
          io,
        ),
      ).toBe(0);
      expect(
        await runCli(
          ["score", rDir, "--grader", GRADER_DIR, "--out", sDir2, "--json"],
          io,
        ),
      ).toBe(0);

      const cmpDir1 = join(workDir, "cli-all-cmp-1");
      const cmpDir2 = join(workDir, "cli-all-cmp-2");
      expect(
        await runCli(["compare", sDir1, sDir2, "--out", cmpDir1], io),
      ).toBe(0);
      expect(
        await runCli(["compare", sDir1, sDir2, "--out", cmpDir2, "--json"], io),
      ).toBe(0);
      expect(
        await runCli(["score", rDir, "--grader", GRADER_DIR, "extra-pos"], io),
      ).toBe(EXIT_USAGE);

      // 4. Grader worker hard exit with non-JSON stdout
      const gCrash = join(workDir, "grader-hard-crash");
      await cp(GRADER_DIR, gCrash, { recursive: true });
      await writeFile(
        join(gCrash, "grade.mjs"),
        `export default function() { process.stdout.write("plain non-json\\n"); process.exit(7); }\n`,
      );
      await expect(
        executeScore({
          runDir: rDir,
          graderDir: gCrash,
          outDir: join(workDir, "s-hard-crash"),
        }),
      ).rejects.toMatchObject({ code: "GRADER_EXECUTION_FAILED" });

      // 5. Additional targeted branch coverage: doctor, copilot/mock defaults & fallbacks, cid, bundle, diff, cli
      expect(new CopilotAdapter()).toBeDefined();
      expect(new MockAdapter()).toBeDefined();

      // doctor.ts: remote DOCKER_HOST + DOCKER_CONTEXT + default mode="all" + warn when GH_TOKEN missing
      const docRemote = runDoctor({
        env: {
          DOCKER_HOST: "tcp://1.2.3.4:2375",
          DOCKER_CONTEXT: "remote-ctx",
        },
        runCommand: okDoctorCommandRunner,
      });
      expect(docRemote.checks.some((c) => c.status === "warn")).toBe(true);

      // doctor.ts: Node 24.14.0 boundary + empty docker stdout fallbacks + readPinnedNodeVersion at fs root
      expect(readPinnedNodeVersion(parse(workDir).root)).toBeNull();
      const doc24 = runDoctor({
        nodeVersion: "24.14.0",
        expectedNodeVersion: "24.14.0",
        env: {},
        runCommand: (cmd) =>
          cmd === "docker"
            ? { status: 0, stdout: "", stderr: "" }
            : { status: 0, stdout: "ok", stderr: "" },
      });
      expect(
        doc24.checks.some((c) => c.id.includes("node") && c.status === "pass"),
      ).toBe(true);

      const docOldNoPin = runDoctor({
        nodeVersion: "22.0.0",
        env: {},
        runCommand: okDoctorCommandRunner,
      });
      expect(
        docOldNoPin.checks.some(
          (c) => c.id.includes("node") && c.status === "fail",
        ),
      ).toBe(true);

      // copilot.ts: missing optional fields in JSONL events + unknown event + scenario without setupScript/freezeAfterTurn
      const scMinimalDir = join(workDir, "sc-minimal");
      await cp(SCENARIO_DIR, scMinimalDir, { recursive: true });
      const scMinJson = JSON.parse(
        await (
          await import("node:fs/promises")
        ).readFile(join(scMinimalDir, "scenario.json"), "utf8"),
      ) as Record<string, unknown>;
      delete scMinJson.setupScript;
      delete scMinJson.freezeAfterTurn;
      await writeFile(
        join(scMinimalDir, "scenario.json"),
        JSON.stringify(scMinJson),
      );
      const scMinBundle = await loadBundle(scMinimalDir, "scenario");

      const simMinCop = createSimulatedDockerExecutor(
        join(workDir, "sim-min-cop"),
      ).executor;
      const copMin = new CopilotAdapter({
        executor: {
          exec(args, opts) {
            if (args[0] === "exec" && args.some((a) => a.includes("copilot"))) {
              const lines = [
                JSON.stringify({ type: "session", session_id: "sess-min" }),
                JSON.stringify({}),
                JSON.stringify({ type: "subagent.start", role: "qa" }),
                JSON.stringify({ type: "subagent.end" }),
                JSON.stringify({ type: "tool.start", text: "t-only" }),
                JSON.stringify({ type: "tool.start" }),
                JSON.stringify({ type: "tool.end", exitCode: 1 }),
                JSON.stringify({ type: "assistant.message" }),
                JSON.stringify({ type: "unknown.event" }),
                JSON.stringify({ type: "final", content: "ok" }),
              ].join("\n");
              return {
                status: 0,
                stdout: `${lines}\n`,
                stderr: "",
                timedOut: false,
              };
            }
            return simMinCop.exec(args, opts);
          },
        },
        env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
      });
      const copMinRes = await copMin.execute({
        runId: "r-cop-min",
        image: imgBundle,
        overlays: [],
        scenario: scMinBundle,
        workDir: join(workDir, "cop-min-wd"),
        secrets: [],
      });
      expect(["completed", "failed"]).toContain(copMinRes.status);
      expect(copMinRes.transcript.length).toBeGreaterThan(0);

      // mock.ts: explicit ts in mock output + cleanup failure appended to existing failureReason
      const simMinMock = createSimulatedDockerExecutor(
        join(workDir, "sim-min-mock"),
      ).executor;
      const mockMin = new MockAdapter({
        executor: {
          exec(args, opts) {
            if (args[0] === "exec" && args.includes("node")) {
              return {
                status: 2,
                stdout: `${JSON.stringify({ ts: "2026-01-01T00:00:00.000Z", role: "pmo", kind: "final", text: "err" })}\n`,
                stderr: "mock err",
                timedOut: false,
              };
            }
            if (args[0] === "rm") {
              return {
                status: 1,
                stdout: "",
                stderr: "rm failed",
                timedOut: false,
              };
            }
            return simMinMock.exec(args, opts);
          },
        },
      });
      const mockMinRes = await mockMin.execute({
        runId: "r-mock-min",
        image: imgBundle,
        overlays: [],
        scenario: scMinBundle,
        workDir: join(workDir, "mock-min-wd"),
        secrets: [],
      });
      expect(mockMinRes.status).toBe("failed");
      expect(mockMinRes.failureReason).toContain("cleanup failed");

      // cid.ts & bundle.ts: .DS_Store ignored + compare bundle missing index.html
      const cidTestDir = join(workDir, "cid-sort-dir");
      await mkdir(join(cidTestDir, "b-sub"), { recursive: true });
      await writeFile(join(cidTestDir, ".DS_Store"), "ignore");
      await writeFile(join(cidTestDir, "z.txt"), "z");
      await writeFile(join(cidTestDir, "a.txt"), "a");
      await writeFile(join(cidTestDir, "b-sub", "m.txt"), "m");
      expect(await computePmoDirectoryCid(cidTestDir)).toMatch(/^baf/);

      const badCmpDir = join(workDir, "bad-cmp-no-html");
      await cp(cmpDir1, badCmpDir, { recursive: true });
      await rm(join(badCmpDir, "index.html"));
      await expect(loadBundle(badCmpDir, "compare")).rejects.toMatchObject({
        code: "BUNDLE_MISSING_ENTRY",
      });

      // cli.ts: --overlay flag + timeout exit + unexpected non-EvalError
      const ovDir = join(workDir, "cli-ov");
      await mkdir(join(ovDir, "skills"), { recursive: true });
      await writeFile(
        join(ovDir, ".bundle.yaml"),
        formatBundleManifestYaml({
          entry: "overlay.json",
          title: "ov",
          description: "ov",
        }),
      );
      await writeFile(
        join(ovDir, ".bundle-type.yaml"),
        formatBundleTypeYaml("application/json"),
      );
      await writeFile(
        join(ovDir, "overlay.json"),
        JSON.stringify({
          schema: "ipab-eval/overlay@1",
          name: "ov",
          version: "1.0.0",
          targetRoot: "skills",
        }),
      );
      await writeFile(join(ovDir, "skills", "x.md"), "# x\n");
      expect(
        await runCli(
          [
            "run",
            "--image",
            IMAGE_DIR,
            "--overlay",
            ovDir,
            "--scenario",
            SCENARIO_DIR,
            "--adapter",
            "mock",
            "--out",
            join(workDir, "cli-ov-run"),
          ],
          io,
        ),
      ).toBe(0);

      // cli.ts: non-EvalError caught cleanly
      const throwingIo = {
        ...io,
        doctorCommandRunner: () => {
          throw new Error("boom-unexpected");
        },
      };
      expect(await runCli(["doctor"], throwingIo)).toBe(4);

      // diff.ts: rating & numeric (lower_is_better / higher_is_better) dimension transitions
      const mkScoreBundle = (
        cid: string,
        dims: Record<
          string,
          {
            type: "boolean" | "rating" | "numeric";
            value: unknown;
            regressionGate?: boolean;
            direction?: "lower_is_better" | "higher_is_better";
          }
        >,
      ) => ({
        kind: "score" as const,
        dir: workDir,
        cid,
        manifest: { entry: "score.json", title: cid, description: cid },
        bundleType: { mediaType: "application/json" },
        data: {
          schema: "ipab-eval/score@1" as const,
          grader: { cid: "bafy-g-diff", name: "g", version: "1.0.0" },
          image: { cid: "bafy-img", name: "img", version: "1.0.0" },
          overlays: [],
          scenario: { cid: "bafy-sc", name: "sc", version: "1.0.0" },
          run: {
            runId: cid,
            runSnapshotCid: "bafy-r-diff",
            adapter: "mock",
          },
          verdict: "PASS" as const,
          hardGates: [],
          dimensions: Object.entries(dims).map(([id, d]) => ({
            id,
            label: id,
            type: d.type,
            value: d.value,
            reason: "r",
            gate: d.regressionGate ?? true,
            ...(d.direction ? { direction: d.direction } : {}),
          })),
          telemetry: { durationMs: 10 },
        },
        files: new Map<string, Uint8Array>(),
      });

      const baseDiff = mkScoreBundle("bafy-b", {
        b1: { type: "boolean", value: true, regressionGate: true },
        r2: { type: "rating", value: 3, regressionGate: false },
        n1: {
          type: "numeric",
          value: 10,
          regressionGate: false,
          direction: "lower_is_better",
        },
        n2: {
          type: "numeric",
          value: 10,
          regressionGate: false,
          direction: "higher_is_better",
        },
        n3: {
          type: "numeric",
          value: null,
          regressionGate: false,
          direction: "lower_is_better",
        },
      });
      const candDiff1 = mkScoreBundle("bafy-c1", {
        b1: { type: "boolean", value: false, regressionGate: true },
        r2: { type: "rating", value: 5, regressionGate: false },
        n1: {
          type: "numeric",
          value: 20,
          regressionGate: false,
          direction: "lower_is_better",
        },
        n2: {
          type: "numeric",
          value: 5,
          regressionGate: false,
          direction: "higher_is_better",
        },
        n3: {
          type: "numeric",
          value: null,
          regressionGate: false,
          direction: "lower_is_better",
        },
      });
      const candDiff2 = mkScoreBundle("bafy-c2", {
        b1: { type: "boolean", value: true, regressionGate: true },
        r2: { type: "rating", value: 4, regressionGate: false },
        n1: {
          type: "numeric",
          value: 5,
          regressionGate: false,
          direction: "lower_is_better",
        },
        n2: {
          type: "numeric",
          value: 20,
          regressionGate: false,
          direction: "higher_is_better",
        },
        n3: {
          type: "numeric",
          value: 1,
          regressionGate: false,
          direction: "lower_is_better",
        },
      });
      const cmpRes = computeCompareManifest(
        baseDiff as unknown as Parameters<typeof computeCompareManifest>[0],
        [
          candDiff1 as unknown as Parameters<
            typeof computeCompareManifest
          >[1][number],
          candDiff2 as unknown as Parameters<
            typeof computeCompareManifest
          >[1][number],
        ],
      );
      expect(cmpRes.candidates.length).toBe(2);
      expect(cmpRes.candidates[0]?.regressed).toBe(true);
      expect(cmpRes.candidates[1]?.improved).toBe(true);

      // validateAndNormalizeDimensions validation branches
      const decls = [
        {
          id: "d1",
          label: "D1",
          type: "boolean" as const,
          gate: true,
          nullable: false,
        },
        {
          id: "d2",
          label: "D2",
          type: "rating" as const,
          gate: false,
          nullable: false,
        },
        {
          id: "d3",
          label: "D3",
          type: "number" as const,
          gate: false,
          nullable: false,
          direction: "lower_is_better" as const,
          unit: "ms",
        },
      ];
      const validDims = [
        {
          id: "d1",
          label: "D1",
          type: "boolean" as const,
          gate: true,
          value: true,
          reason: "ok",
        },
        {
          id: "d2",
          label: "D2",
          type: "rating" as const,
          gate: false,
          value: 3,
          reason: "ok",
        },
        {
          id: "d3",
          label: "D3",
          type: "number" as const,
          gate: false,
          value: 42,
          reason: "ok",
        },
      ];
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [validDims[0]!, validDims[0]!],
          undefined,
        ),
      ).toThrow(/duplicate dimension/i);
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [
            ...validDims,
            {
              id: "extra",
              label: "E",
              type: "boolean",
              gate: false,
              value: true,
              reason: "x",
            },
          ],
          undefined,
        ),
      ).toThrow(/undeclared dimension/i);
      expect(() =>
        validateAndNormalizeDimensions(decls, [validDims[0]!], undefined),
      ).toThrow(/missing declared dimension/i);
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [
            { ...validDims[0]!, type: "rating", value: 5 },
            validDims[1]!,
            validDims[2]!,
          ],
          undefined,
        ),
      ).toThrow(/type mismatch/i);
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [{ ...validDims[0]!, gate: false }, validDims[1]!, validDims[2]!],
          undefined,
        ),
      ).toThrow(/gate mismatch/i);
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [{ ...validDims[0]!, value: 5 }, validDims[1]!, validDims[2]!],
          undefined,
        ),
      ).toThrow(/does not match declared type/i);
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [validDims[0]!, { ...validDims[1]!, value: true }, validDims[2]!],
          undefined,
        ),
      ).toThrow(/does not match declared type/i);
      expect(() =>
        validateAndNormalizeDimensions(
          decls,
          [validDims[0]!, validDims[1]!, { ...validDims[2]!, value: true }],
          undefined,
        ),
      ).toThrow(/does not match declared type/i);
      expect(() =>
        validateAndNormalizeDimensions(decls, validDims, { d1: false }),
      ).toThrow(/vector value disagrees/i);
      const noDeclRes = validateAndNormalizeDimensions(
        [],
        validDims,
        undefined,
      );
      expect(noDeclRes.vector).toEqual({ d1: true, d2: 3, d3: 42 });

      // redact.ts URL credentials, Bearer, Basic patterns
      const rUrl = redactText(
        "https://alice:supersecret123@example.com/repo",
        [],
      );
      expect(rUrl.text).toContain("[REDACTED]@example.com");
      expect(rUrl.count).toBeGreaterThan(0);
      const rBearer = redactText(
        "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
        [],
      );
      expect(rBearer.text).toContain("Bearer [REDACTED]");
      const rBasic = redactText(
        "Authorization: Basic dXNlcjpwYXNzMTIzNDU2Nzg=",
        [],
      );
      expect(rBasic.text).toContain("Basic [REDACTED]");

      // driver.ts: copilot adapter preflight failure + copilot adapter instantiation branch
      const driverBase = join(workDir, "driver-branches");
      await mkdir(driverBase, { recursive: true });
      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "copilot",
          outDir: join(driverBase, "out-fail-preflight"),
          env: {},
          doctorCommandRunner: () => ({
            status: 1,
            stdout: "",
            stderr: "no docker",
          }),
        }),
      ).rejects.toThrow(/Preflight failed/);

      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "copilot",
          outDir: join(driverBase, "out-copilot-build-fail"),
          env: {
            COPILOT_GITHUB_TOKEN: "ghu_123456789012345678901234567890123456",
          },
          doctorCommandRunner: (cmd) =>
            cmd === "docker"
              ? { status: 0, stdout: "28.0.0\n", stderr: "" }
              : { status: 0, stdout: "ok", stderr: "" },
          dockerExecutor: {
            exec: () => ({
              status: 1,
              stdout: "",
              stderr: "build failed",
              timedOut: false,
            }),
          },
        }),
      ).rejects.toThrow();

      // driver.ts: omitted env & dockerExecutor branches
      await expect(
        executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(driverBase, "out-no-env"),
          doctorCommandRunner: () => ({
            status: 1,
            stdout: "",
            stderr: "no docker",
          }),
        }),
      ).rejects.toThrow(/Preflight failed/);

      // opener.ts: empty CID, CID mismatch, schema mismatch, entry mismatch
      const stubCtx = (inspectResult: {
        cid: string;
        schemaCid: string;
        entry: string;
      }) =>
        ({
          inspectBundle: () => Promise.resolve(inspectResult),
          readFile: () => Promise.resolve(new Uint8Array()),
        }) as unknown as Parameters<typeof openCompareBundle>[0];
      await expect(
        openCompareBundle(
          stubCtx({ cid: "a", schemaCid: "s", entry: "index.html" }),
          "   ",
        ),
      ).rejects.toThrow(/CID is required/i);
      await expect(
        openCompareBundle(
          stubCtx({ cid: "other", schemaCid: "s", entry: "index.html" }),
          "bafy-req",
        ),
      ).rejects.toThrow(/CID mismatch/i);
      await expect(
        openCompareBundle(
          stubCtx({
            cid: "bafy-req",
            schemaCid: "wrong-schema",
            entry: "index.html",
          }),
          "bafy-req",
        ),
      ).rejects.toThrow(/Unsupported bundle schema/i);
      const validSchemaCid = (
        await encodeSchema({ contentType: BUNDLE_CONTENT_TYPES.compare })
      ).cid.toString();
      await expect(
        openCompareBundle(
          stubCtx({
            cid: "bafy-req",
            schemaCid: validSchemaCid,
            entry: "wrong.html",
          }),
          "bafy-req",
        ),
      ).rejects.toThrow(/Unsupported compare bundle entry/i);
    });

    it("covers computePmoDirectoryCid, computePmoFileCid, empty-dir rejection, and multi-chunk files", async () => {
      const emptyDir = join(workDir, "pmo-empty-dir");
      await mkdir(emptyDir, { recursive: true });
      await expect(computePmoDirectoryCid(emptyDir)).rejects.toThrow(
        /empty directory/i,
      );

      const popDir = join(workDir, "pmo-pop-dir");
      await mkdir(join(popDir, "sub"), { recursive: true });
      await writeFile(join(popDir, "b.txt"), "hello b\n", "utf8");
      await writeFile(join(popDir, "a.txt"), "a".repeat(300_000), "utf8");
      await writeFile(join(popDir, ".DS_Store"), "ignored", "utf8");
      await writeFile(join(popDir, "sub", "c.txt"), "hello c\n", "utf8");

      const dirCid = await computePmoDirectoryCid(popDir);
      expect(dirCid.startsWith("bafy")).toBe(true);
      const fileCid = await computePmoFileCid(join(popDir, "a.txt"));
      expect(fileCid.startsWith("bafy")).toBe(true);
    });

    it("covers executeScore worker error, invalid JSON exit, and timeout branches", async () => {
      const runDir = join(workDir, "score-worker-run");
      await mkdir(join(runDir, "snapshot"), { recursive: true });
      await writeFile(
        join(runDir, ".bundle.yaml"),
        formatBundleManifestYaml({ entry: BUNDLE_ENTRIES.run, title: "run" }),
        "utf8",
      );
      await writeFile(
        join(runDir, ".bundle-type.yaml"),
        formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run),
        "utf8",
      );
      await writeFile(join(runDir, "transcript.jsonl"), "", "utf8");
      await writeFile(
        join(runDir, "run.json"),
        JSON.stringify(
          {
            schema: "ipab-eval/run@1",
            runId: "run-worker-edge",
            adapter: "mock",
            startedAt: "2026-01-01T00:00:00.000Z",
            finishedAt: "2026-01-01T00:00:01.000Z",
            durationMs: 1000,
            status: "completed",
            exitCode: 0,
            completedTurns: 0,
            imageDigest:
              "sha256:0000000000000000000000000000000000000000000000000000000000000000",
            digestKind: "local-image-id",
            captureComplete: true,
            cleanupVerified: true,
            image: {
              cid: "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
              name: "img",
            },
            overlays: [],
            scenario: {
              cid: "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
              name: "scen",
            },
            snapshotPaths: [],
            redactionCount: 0,
            telemetry: {
              turns_total: 0,
              tool_calls_total: 0,
              tool_calls_failed: 0,
              input_tokens: 0,
              output_tokens: 0,
              cache_read_tokens: 0,
              billing_units: 0,
              wall_clock_minutes: 0,
            },
          },
          null,
          2,
        ),
        "utf8",
      );

      const makeGrader = async (
        name: string,
        code: string,
      ): Promise<string> => {
        const gDir = join(workDir, name);
        await mkdir(gDir, { recursive: true });
        await writeFile(
          join(gDir, ".bundle.yaml"),
          formatBundleManifestYaml({
            entry: BUNDLE_ENTRIES.grader,
            title: name,
          }),
          "utf8",
        );
        await writeFile(
          join(gDir, ".bundle-type.yaml"),
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
          "utf8",
        );
        await writeFile(
          join(gDir, "grader.json"),
          JSON.stringify(
            {
              schema: "ipab-eval/grader@1",
              name,
              version: "1.0.0",
              entrypoint: "grade.mjs",
              dimensions: [
                { id: "d1", label: "D1", type: "boolean", gate: true },
              ],
            },
            null,
            2,
          ),
          "utf8",
        );
        await writeFile(join(gDir, "grade.mjs"), code, "utf8");
        return gDir;
      };

      const throwGrader = await makeGrader(
        "grader-throws",
        "export async function grade() { throw new Error('boom from grader'); }\n",
      );
      await expect(
        executeScore({
          runDir,
          graderDir: throwGrader,
          outDir: join(workDir, "score-out-throw"),
        }),
      ).rejects.toThrow(/boom from grader/);

      const crashGrader = await makeGrader(
        "grader-crash",
        "export async function grade() { process.stdout.write('not-json\\n'); process.exit(3); }\n",
      );
      await expect(
        executeScore({
          runDir,
          graderDir: crashGrader,
          outDir: join(workDir, "score-out-crash"),
        }),
      ).rejects.toThrow(/Isolated grader exited/);

      const slowGrader = await makeGrader(
        "grader-slow",
        "export async function grade() { await new Promise((r) => setTimeout(r, 5000)); return { passed: true, dimensions: [], summary: '', metrics: {}, reviewPacket: {} }; }\n",
      );
      await expect(
        executeScore({
          runDir,
          graderDir: slowGrader,
          outDir: join(workDir, "score-out-slow"),
          timeoutMs: 150,
        }),
      ).rejects.toThrow(/exceeded timeout/);
    });
  },
);
