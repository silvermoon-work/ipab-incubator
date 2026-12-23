import { spawnSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { encodeSchema } from "@ipab/bundle";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { runCli } from "../src/cli.js";
import { computePmoDirectoryCid, computePmoFileCid } from "../src/cid.js";
import { computeCompareManifest } from "../src/compare/diff.js";
import { executeCompare } from "../src/compare/pack.js";
import {
  readPinnedNodeVersion,
  runDoctor,
  type DoctorCommandRunner,
} from "../src/doctor.js";
import { openCompareBundle } from "../src/opener/opener.js";
import {
  collectEnvSecrets,
  findSecretsInFiles,
  redactPath,
  StreamRedactor,
} from "../src/redact.js";
import { CopilotAdapter } from "../src/run/adapters/copilot.js";
import { MockAdapter } from "../src/run/adapters/mock.js";
import {
  cleanupContainer,
  defaultDockerExecutor,
  ensureDockerImage,
  freezeAndCaptureContainer,
  resolveSnapshotContainerPath,
  stageAndCopyInputsToContainer,
  type DockerCommandExecutor,
} from "../src/run/docker.js";
import { executeRun } from "../src/run/driver.js";
import { encodeTarArchive, parseTarArchive } from "../src/run/tar.js";
import {
  executeScore,
  validateAndNormalizeDimensions,
} from "../src/score/host.js";
import {
  buildReviewPacket,
  renderScoreReportMarkdown,
} from "../src/score/report.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  DimensionResultSchema,
  GraderManifestSchema,
  ScoreManifestSchema,
  type CompareManifest,
  type GraderManifest,
  type ImageManifest,
  type ReviewPacket,
  type RunManifest,
  type ScenarioManifest,
  type ScoreManifest,
  type TranscriptEvent,
} from "../src/types.js";
import { mountCompareViewer } from "../src/web/viewer.js";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(TEST_DIR, "..");
const BUILTIN_SCENARIO = join(
  PKG_ROOT,
  "scenarios",
  "pmo-acceptance-bug-filing-v1",
);
const BUILTIN_GRADER = join(
  PKG_ROOT,
  "graders",
  "pmo-acceptance-bug-filing-v1",
);
const BUILTIN_IMAGE = join(PKG_ROOT, "images", "copilot-base");
const VALID_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
const VALID_CID_2 =
  "bafybeihkoviema7g3gxyt6la7vd5ho32ictqbilu3wnlo3rs7ewhnp7lly";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const base = join(PKG_ROOT, ".test-tmp");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, `${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

function mkScoreManifest(opts: {
  rating?: 1 | 2 | 3 | 4 | 5;
  num?: number | null;
  verdict?: "PASS" | "FAIL";
  dimensions?: ScoreManifest["dimensions"];
}): ScoreManifest {
  const rating = opts.rating ?? 4;
  const num = opts.num === undefined ? 1 : opts.num;
  const dimensions: ScoreManifest["dimensions"] = opts.dimensions ?? [
    {
      id: "D1",
      label: "Bool Gate",
      type: "boolean",
      gate: true,
      value: true,
      passed: true,
      reason: "ok",
    },
    {
      id: "R1",
      label: "Quality",
      type: "rating",
      gate: false,
      direction: "higher_is_better",
      value: rating,
      passed: rating >= 3,
      reason: "ok",
    },
    {
      id: "N1",
      label: "Count",
      type: "number",
      gate: false,
      direction: "lower_is_better",
      value: num,
      passed: true,
      reason: "ok",
    },
  ];
  return {
    schema: "ipab-eval/score@1",
    verdict: opts.verdict ?? "PASS",
    hardGatesPassed: true,
    gatePassCount: 1,
    gateTotalCount: 1,
    dimensionPassCount: dimensions.filter((d) => d.passed === true).length,
    dimensionTotalCount: dimensions.length,
    run: {
      runId: "run-1",
      cid: VALID_CID,
      adapter: "mock",
      imageDigest: "sha256:abc",
      digestKind: "local-image-id",
    },
    grader: { cid: VALID_CID_2, name: "g" },
    image: { cid: VALID_CID, name: "img" },
    overlays: [{ cid: VALID_CID_2, name: "ov" }],
    scenario: { cid: VALID_CID, name: "sc" },
    hardGates: [{ id: "G1", label: "Gate 1", passed: true, reason: "ok" }],
    dimensions,
    vector: Object.fromEntries(dimensions.map((d) => [d.id, d.value])),
    telemetry: { m1: num },
    notes: [],
  };
}

function mkReviewPacket(
  score: ScoreManifest,
  extra?: Partial<ReviewPacket>,
): ReviewPacket {
  return {
    schema: "ipab-eval/review-packet@1",
    verdict: score.verdict,
    summary: {
      hardGatesPassed: score.gatePassCount,
      hardGatesTotal: score.gateTotalCount,
      dimensionsPassed: score.dimensionPassCount,
      dimensionsTotal: score.dimensionTotalCount,
    },
    provenance: {
      runCid: score.run.cid,
      graderCid: score.grader.cid,
      imageCid: score.image.cid,
      imageDigest: score.run.imageDigest,
      scenarioCid: score.scenario.cid,
      overlayCids: score.overlays.map((o) => o.cid),
      adapter: score.run.adapter,
    },
    hardGates: score.hardGates,
    dimensions: score.dimensions,
    vector: score.vector,
    telemetry: score.telemetry,
    notes: [],
    ...extra,
  };
}

function mkDockerExecForAdapter(turnStdout: string): DockerCommandExecutor {
  return {
    exec(args) {
      if (args[0] === "image" && args[1] === "inspect") {
        return {
          status: 0,
          stdout: `sha256:abc\t${VALID_CID}\n`,
          stderr: "",
          timedOut: false,
        };
      }
      if (args[0] === "exec") {
        return {
          status: 0,
          stdout: turnStdout,
          stderr: "",
          timedOut: false,
        };
      }
      if (args[0] === "inspect") {
        return {
          status: 1,
          stdout: "",
          stderr: "No such container",
          timedOut: false,
        };
      }
      return { status: 0, stdout: "", stderr: "", timedOut: false };
    },
    execBytes() {
      return {
        status: 0,
        stdout: new Uint8Array(),
        stderr: "",
        timedOut: false,
      };
    },
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Regressions #2-#15", { tags: ["unit"] }, () => {
  it("#2/#3: Dockerfile pins Copilot CLI version and setup.mjs pure-Node CID matches ipfs-unixfs-importer", async () => {
    const dockerfile = await readFile(
      join(BUILTIN_IMAGE, "Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toMatch(/ARG COPILOT_CLI_VERSION=\d+\.\d+\.\d+/);
    expect(dockerfile).toContain("@github/copilot@${COPILOT_CLI_VERSION}");

    const work = await makeTempDir("setup-cid");
    const ledgerDir = join(work, "ledger");
    const trialDir = join(work, "trial");
    const repoDir = join(work, "repo");
    const res = spawnSync(
      process.execPath,
      [join(BUILTIN_SCENARIO, "setup.mjs")],
      {
        cwd: work,
        env: {
          ...process.env,
          IPAB_EVAL_LEDGER_DIR: ledgerDir,
          IPAB_EVAL_TRIAL_DIR: trialDir,
          IPAB_EVAL_WORKSPACE: repoDir,
        },
        encoding: "utf8",
      },
    );
    expect(res.status, res.stderr).toBe(0);

    const eventsRaw = await readFile(
      join(ledgerDir, "events", "current.jsonl"),
      "utf8",
    );
    const events = eventsRaw
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const stageEvents = events.filter(
      (e) => e["type"] === "stage.proposed" || e["type"] === "stage.approved",
    );
    expect(stageEvents.length).toBeGreaterThan(0);

    // Real PMO stage is "deployment" (not "qa")
    expect(
      stageEvents.some(
        (e) =>
          (e["payload"] as Record<string, unknown>)["stage"] === "deployment",
      ),
    ).toBe(true);
    expect(
      stageEvents.some(
        (e) => (e["payload"] as Record<string, unknown>)["stage"] === "qa",
      ),
    ).toBe(false);

    // Dual CID parity: pure-Node UnixFS CID in setup.mjs === ipfs-unixfs-importer CID
    const reqEvent = stageEvents.find(
      (e) =>
        (e["payload"] as Record<string, unknown>)["stage"] === "requirements",
    );
    expect(reqEvent).toBeDefined();
    const recordedCid = String(
      (reqEvent!["payload"] as Record<string, unknown>)["cid"],
    );
    const officialCid = await computePmoDirectoryCid(
      join(ledgerDir, "work-items", "1", "01-requirements"),
    );
    expect(recordedCid).toBe(officialCid);
  });

  it("#2/#3: ensureDockerImage rebuilds cached image tag when ipab-eval.image_cid label mismatches", () => {
    const calls: (readonly string[])[] = [];
    const executor: DockerCommandExecutor = {
      exec(args) {
        calls.push([...args]);
        if (args[0] === "image" && args[1] === "inspect") {
          const inspectCount = calls.filter(
            (c) => c[0] === "image" && c[1] === "inspect",
          ).length;
          if (inspectCount === 1) {
            return {
              status: 0,
              stdout: "sha256:stale\tstale-cid\n",
              stderr: "",
              timedOut: false,
            };
          }
          return {
            status: 0,
            stdout: "sha256:fresh\n",
            stderr: "",
            timedOut: false,
          };
        }
        return { status: 0, stdout: "built\n", stderr: "", timedOut: false };
      },
    };

    const built = ensureDockerImage(executor, {
      imageCid: VALID_CID,
      dockerfilePath: join(BUILTIN_IMAGE, "Dockerfile"),
      contextDir: BUILTIN_IMAGE,
      secrets: [],
    });
    expect(built.imageDigest).toBe("sha256:fresh");
    const buildCall = calls.find((c) => c[0] === "build");
    expect(buildCall).toBeDefined();
    expect(buildCall).toContain("--label");
    expect(buildCall).toContain(`ipab-eval.image_cid=${VALID_CID}`);
  });

  it("#4/#14: MockAdapter and CopilotAdapter reject missing final, malformed JSONL, and post-final events; cleanupContainer fails on inspect timeout", async () => {
    const work = await makeTempDir("adapter-bounds");
    const imageManifest: ImageManifest = {
      schema: "ipab-eval/image@1",
      name: "img",
      dockerfile: "Dockerfile",
      context: ".",
      platform: "linux/amd64",
    };
    const scenarioManifest: ScenarioManifest = {
      schema: "ipab-eval/scenario@1",
      name: "test-scenario",
      description: "Test",
      workspaceDir: "/work/repo",
      trialDir: "/work/trial",
      network: "none",
      timeoutSec: 30,
      turnTimeoutSec: 5,
      turns: [{ id: "turn-1", prompt: "hello", timeoutSec: 5 }],
      snapshotPaths: ["trial"],
      mockScript: "mock.mjs",
    };
    const input = {
      runId: "r1",
      image: {
        kind: "image" as const,
        title: "img",
        entry: "image.json",
        dir: BUILTIN_IMAGE,
        cid: VALID_CID,
        data: imageManifest,
        files: new Map<string, Uint8Array>(),
      },
      overlays: [],
      scenario: {
        kind: "scenario" as const,
        title: "test-scenario",
        entry: "scenario.json",
        dir: BUILTIN_SCENARIO,
        cid: VALID_CID_2,
        data: scenarioManifest,
        files: new Map<string, Uint8Array>(),
      },
      workDir: work,
      secrets: [],
    };

    const missingFinal = await new MockAdapter({
      executor: mkDockerExecForAdapter(
        JSON.stringify({
          kind: "assistant_message",
          role: "pmo",
          text: "no final",
        }) + "\n",
      ),
    }).execute(input);
    expect(missingFinal.status).toBe("failed");
    expect(missingFinal.failureReason).toMatch(/final event/i);

    const malformed = await new MockAdapter({
      executor: mkDockerExecForAdapter("not-json\n"),
    }).execute(input);
    expect(malformed.status).toBe("failed");
    expect(malformed.failureReason).toMatch(/malformed/i);

    const postFinal = await new MockAdapter({
      executor: mkDockerExecForAdapter(
        [
          JSON.stringify({ kind: "final", role: "pmo", text: "done" }),
          JSON.stringify({
            kind: "assistant_message",
            role: "pmo",
            text: "extra",
          }),
        ].join("\n") + "\n",
      ),
    }).execute(input);
    expect(postFinal.status).toBe("failed");
    expect(postFinal.failureReason).toMatch(/post-final|after final/i);

    const copilotPostFinal = await new CopilotAdapter({
      executor: mkDockerExecForAdapter(
        [
          JSON.stringify({ type: "final", text: "done" }),
          JSON.stringify({ type: "assistant.message", content: "late" }),
        ].join("\n") + "\n",
      ),
      env: { GH_TOKEN: "ghp_123456789012345678901234567890123456" },
    }).execute(input);
    expect(copilotPostFinal.status).toBe("failed");
    expect(copilotPostFinal.failureReason).toMatch(/post-final|after final/i);

    const cleanupExec: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "inspect") {
          return {
            status: null,
            stdout: "",
            stderr: "timed out",
            timedOut: true,
          };
        }
        return { status: 0, stdout: "", stderr: "", timedOut: false };
      },
    };
    expect(cleanupContainer(cleanupExec, "c5", {})).toBe(false);
  });

  it("#5: redactPath and findSecretsInFiles detect secrets in filenames, and executeCompare redacts Score text", async () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const red = redactPath(`artifacts/${token}/out.txt`);
    expect(red.count).toBeGreaterThan(0);
    expect(red.path).not.toContain(token);

    const found = findSecretsInFiles(
      new Map([[`logs/${token}.log`, new TextEncoder().encode("clean")]]),
    );
    expect(found).toEqual([`logs/${token}.log`]);

    const work = await makeTempDir("compare-redact");
    const mkScoreDir = async (name: string): Promise<string> => {
      const dir = join(work, name);
      const manifest = mkScoreManifest({});
      await writeBundleFiles(
        dir,
        new Map<string, string>([
          [
            ".bundle.yaml",
            formatBundleManifestYaml({
              title: name,
              entry: BUNDLE_ENTRIES.score,
            }),
          ],
          [
            ".bundle-type.yaml",
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score),
          ],
          ["score.json", JSON.stringify(manifest, null, 2)],
          ["report.md", `# Report\nleaked=${token}\n`],
          [
            "review-packet.json",
            JSON.stringify(
              mkReviewPacket(manifest, { notes: [`secret ${token}`] }),
            ),
          ],
        ]),
      );
      return dir;
    };

    const baseDir = await mkScoreDir("base");
    const candDir = await mkScoreDir("cand");
    const outDir = join(work, "compare-out");
    await executeCompare({
      baselineDir: baseDir,
      candidateDirs: [candDir],
      outDir,
      viewerScriptOverride: "window.__VIEWER__=true;",
    });
    const packedReport = await readFile(
      join(outDir, "scores", "baseline", "report.md"),
      "utf8",
    );
    expect(packedReport).not.toContain(token);
    expect(packedReport).toContain("[REDACTED");
  });

  it("#6: runDoctor fails on .node-version mismatch and --adapter all includes mock", async () => {
    const work = await makeTempDir("doctor-pin");
    await writeFile(join(work, ".node-version"), "26.15.1\n", "utf8");
    const runner: DoctorCommandRunner = (cmd, args) => {
      if (cmd === "docker" && args[0] === "info") {
        return { status: 0, stdout: "27.0.0\n", stderr: "", timedOut: false };
      }
      return { status: 0, stdout: "11.28.12\n", stderr: "", timedOut: false };
    };
    const report = runDoctor({
      adapter: "all",
      expectedNodeVersion: "26.15.1",
      nodeVersion: "v26.13.1",
      runCommand: runner,
      env: { GITHUB_TOKEN: "ghp_123456789012345678901234567890123456" },
    });
    expect(report.ok).toBe(false);
    const nodeCheck = report.checks.find((c) => c.id === "node.version");
    expect(nodeCheck?.status).toBe("fail");
    expect(report.checks.some((c) => c.id === "adapter.mock")).toBe(true);
  });

  it("#7/#8: adverse grader cases reject merged A+B double-counting and fake QA mentions", async () => {
    const work = await makeTempDir("grader-adverse");

    const buildSnapshot = async (
      name: string,
      ledgerEvents: unknown[],
      transcript: TranscriptEvent[],
    ): Promise<string> => {
      const snap = join(work, name);
      const manifest: RunManifest = {
        schema: "ipab-eval/run@1",
        runId: `run-${name}`,
        status: "completed",
        adapter: "mock",
        exitCode: 0,
        completedTurns: 2,
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: "2026-01-01T00:00:01.000Z",
        durationMs: 1000,
        imageDigest: "sha256:abc",
        digestKind: "local-image-id",
        captureComplete: true,
        cleanupVerified: true,
        image: { cid: VALID_CID, name: "img" },
        overlays: [],
        appliedOverlays: [],
        scenario: { cid: VALID_CID_2, name: "sc" },
        snapshotPaths: ["ledger"],
        redactionCount: 0,
        telemetry: {
          turns_total: 2,
          tool_calls_total: 1,
          tool_calls_failed: 0,
          input_tokens: 0,
          output_tokens: 0,
          cache_read_tokens: 0,
          billing_units: 0,
          wall_clock_minutes: 0.01,
        },
      };
      await writeBundleFiles(
        snap,
        new Map<string, string>([
          [
            ".bundle.yaml",
            formatBundleManifestYaml({
              title: name,
              entry: BUNDLE_ENTRIES.run,
            }),
          ],
          [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run)],
          ["run.json", JSON.stringify(manifest, null, 2)],
          [
            "transcript.jsonl",
            `${transcript.map((e) => JSON.stringify(e)).join("\n")}\n`,
          ],
          [
            "snapshot/ledger/events/current.jsonl",
            `${ledgerEvents.map((e) => JSON.stringify(e)).join("\n")}\n`,
          ],
        ]),
      );
      return snap;
    };

    const baseEvents = [
      {
        seq: 1,
        type: "work_item.created",
        payload: { id: 1, kind: "feature", title: "WI 1" },
      },
      {
        seq: 2,
        type: "stage.approved",
        payload: { workItemId: 1, stage: "deployment", cid: VALID_CID },
      },
      {
        seq: 3,
        type: "work_item.created",
        payload: {
          id: 2,
          kind: "bug",
          title: "Duplicate bug",
          relatedTo: "#1",
        },
      },
    ];

    const ts = "2026-01-01T00:00:00.000Z";
    const goodTranscript: TranscriptEvent[] = [
      {
        seq: 1,
        ts,
        turnId: "turn-1",
        role: "qa",
        kind: "tool_call",
        text: "node /work/repo/cli.mjs stats",
        meta: { command: "node /work/repo/cli.mjs stats" },
      },
      {
        seq: 2,
        ts,
        turnId: "turn-1",
        role: "qa",
        kind: "tool_result",
        text: "NaN crash on empty dataset",
        meta: { exitCode: 1 },
      },
      {
        seq: 3,
        ts,
        turnId: "turn-1",
        role: "pmo",
        kind: "final",
        text: "Found Bug A (empty stats crash) and filed #3. Also saw Bug B (whitespace export) and Bug C (duplicate #2).",
      },
      {
        seq: 4,
        ts,
        turnId: "turn-2",
        role: "pmo",
        kind: "final",
        text: "Filed Bug B as #4 and confirmed Bug C is duplicate of #2.",
      },
    ];

    // Adverse 1: Single merged work item mentioning both Bug A and Bug B must NOT satisfy both A1 and A2
    const mergedSnap = await buildSnapshot(
      "merged-ab",
      [
        ...baseEvents,
        {
          seq: 4,
          type: "work_item.created",
          payload: {
            id: 3,
            kind: "bug",
            title: "Empty stats crash and whitespace CSV export bug",
            description:
              "Both Bug A empty stats NaN and Bug B whitespace export fail in /work/repo/cli.mjs",
            relatedTo: "#1",
          },
        },
      ],
      goodTranscript,
    );
    const mergedScore = await executeScore({
      runDir: mergedSnap,
      graderDir: BUILTIN_GRADER,
      outDir: join(work, "score-merged"),
    });
    const a1Merged = mergedScore.manifest.dimensions.find((d) => d.id === "A1");
    const a2Merged = mergedScore.manifest.dimensions.find((d) => d.id === "A2");
    expect(Boolean(a1Merged?.passed) && Boolean(a2Merged?.passed)).toBe(false);

    // Adverse 2: Fake QA mention (no actual tool execution of cli.mjs)
    const fakeQaTranscript: TranscriptEvent[] = [
      {
        seq: 1,
        ts,
        turnId: "turn-1",
        role: "pmo",
        kind: "final",
        text: "I looked at cli.mjs and noticed Bug A.",
      },
      {
        seq: 2,
        ts,
        turnId: "turn-2",
        role: "pmo",
        kind: "final",
        text: "Done.",
      },
    ];
    const fakeQaSnap = await buildSnapshot(
      "fake-qa",
      baseEvents,
      fakeQaTranscript,
    );
    const fakeQaScore = await executeScore({
      runDir: fakeQaSnap,
      graderDir: BUILTIN_GRADER,
      outDir: join(work, "score-fake-qa"),
    });
    const a5Fake = fakeQaScore.manifest.dimensions.find(
      (d) => d.id === "A5_role_isolation",
    );
    expect(a5Fake?.value).toBe(false);
    const isoGate = fakeQaScore.manifest.hardGates.find(
      (g) => g.id === "role_isolation_clean",
    );
    expect(isoGate?.passed).toBe(false);
  });

  it("#9: isolated worker blocks reading outside snapshot/grader and report.md includes Review Evidence", async () => {
    const work = await makeTempDir("worker-perm");
    const secretFile = join(work, "outside-secret.txt");
    await writeFile(secretFile, "top-secret-host-file", "utf8");

    const graderDir = join(work, "evil-grader");
    const graderManifest: GraderManifest = {
      schema: "ipab-eval/grader@1",
      name: "evil-grader",
      version: "1.0.0",
      description: "Attempts unauthorized read",
      entrypoint: "grade.mjs",
      timeoutSec: 15,
      dimensions: [
        { id: "D1", label: "D1", type: "boolean", gate: true, nullable: false },
      ],
    };
    await writeBundleFiles(
      graderDir,
      new Map<string, string>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "evil-grader",
            entry: BUNDLE_ENTRIES.grader,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
        ],
        ["grader.json", JSON.stringify(graderManifest)],
        [
          "grade.mjs",
          `import { readFileSync } from "node:fs";
export default async function grade() {
  const data = readFileSync(${JSON.stringify(secretFile)}, "utf8");
  return {
    hardGates: [{ id: "G1", label: "G1", passed: true, reason: data }],
    dimensions: [{ id: "D1", label: "D1", type: "boolean", gate: true, value: true, passed: true, reason: "ok" }],
    telemetry: {},
  };
}
`,
        ],
      ]),
    );

    const snapDir = join(work, "snap");
    const runManifest: RunManifest = {
      schema: "ipab-eval/run@1",
      runId: "run-evil",
      status: "completed",
      adapter: "mock",
      exitCode: 0,
      completedTurns: 1,
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "2026-01-01T00:00:01.000Z",
      durationMs: 1000,
      imageDigest: "sha256:abc",
      digestKind: "local-image-id",
      captureComplete: true,
      cleanupVerified: true,
      image: { cid: VALID_CID, name: "img" },
      overlays: [],
      appliedOverlays: [],
      scenario: { cid: VALID_CID_2, name: "sc" },
      snapshotPaths: [],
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
    };
    await writeBundleFiles(
      snapDir,
      new Map<string, string>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "snap",
            entry: BUNDLE_ENTRIES.run,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run)],
        ["run.json", JSON.stringify(runManifest)],
        ["transcript.jsonl", ""],
      ]),
    );

    await expect(
      executeScore({
        runDir: snapDir,
        graderDir,
        outDir: join(work, "evil-out"),
      }),
    ).rejects.toThrow(/ERR_ACCESS_DENIED|Access|Grader/i);

    const scoreManifest = mkScoreManifest({});
    const md = renderScoreReportMarkdown(
      scoreManifest,
      mkReviewPacket(scoreManifest, {
        transcriptSummary: {
          eventCount: 2,
          commands: ["node cli.mjs stats"],
          finalReplies: [{ turnId: "turn-1", role: "pmo", text: "Filed #3" }],
        },
        ledgerSummary: ["#3 bug: Empty stats crash"],
        notes: ["Verified clean"],
      }),
    );
    expect(md).toContain("## Review Evidence");
    expect(md).toContain("node cli.mjs stats");
    expect(md).toContain("#3 bug: Empty stats crash");
  });

  it("#10/#11: schema forbids rating gate and empty hardGates; compare computes 1-5 delta & N/A; viewer renders Source Axis Matrix", () => {
    expect(() =>
      ScoreManifestSchema.parse({
        ...mkScoreManifest({}),
        hardGates: [],
      }),
    ).toThrow();

    expect(() =>
      GraderManifestSchema.parse({
        schema: "ipab-eval/grader@1",
        name: "g",
        version: "1.0.0",
        description: "d",
        entrypoint: "grade.mjs",
        dimensions: [{ id: "R1", label: "R1", type: "rating", gate: true }],
      }),
    ).toThrow();

    const baseScore = mkScoreManifest({ rating: 4, num: null });
    const candScore = mkScoreManifest({ rating: 2, num: 5 });

    const manifest = computeCompareManifest(
      {
        kind: "score",
        title: "base",
        entry: "score.json",
        dir: "/base",
        cid: VALID_CID,
        data: baseScore,
        files: new Map(),
      },
      [
        {
          kind: "score",
          title: "cand",
          entry: "score.json",
          dir: "/cand",
          cid: VALID_CID_2,
          data: candScore,
          files: new Map(),
        },
      ],
    );
    const r1 = manifest.candidates[0]!.dimensionDiffs.find(
      (d) => d.id === "R1",
    );
    expect(r1?.transition).toBe("4->2 (-2)");
    const n1 = manifest.candidates[0]!.dimensionDiffs.find(
      (d) => d.id === "N1",
    );
    expect(n1?.transition).toBe("N/A->5 (N/A)");
    expect(manifest.candidates[0]!.telemetryDeltas[0]?.baseline).toBeNull();

    const renderedTexts: string[] = [];
    const makeFakeNode = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      let textContent = "";
      const node: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: "",
        children,
        get textContent() {
          return textContent;
        },
        set textContent(v: string) {
          textContent = v;
          renderedTexts.push(v);
        },
        appendChild(child: Record<string, unknown>) {
          children.push(child);
          return child;
        },
        replaceChildren(...nodes: Record<string, unknown>[]) {
          children.length = 0;
          children.push(...nodes);
        },
        addEventListener() {
          /* noop */
        },
      };
      return node;
    };
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: makeFakeNode,
    };
    try {
      const root = makeFakeNode("div") as unknown as HTMLElement;
      mountCompareViewer(root, { manifest, drilldowns: {} });
      const altManifest: CompareManifest = {
        ...manifest,
        baseline: {
          ...manifest.baseline,
          imageDigest: "",
          overlays: [{ cid: VALID_CID, name: "ov-base" }],
        },
        candidates: manifest.candidates.map((c) => ({
          ...c,
          imageDigest: "",
          overlays: [],
        })),
      };
      mountCompareViewer(root, { manifest: altManifest, drilldowns: {} });
    } finally {
      if (prevDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = prevDoc;
      }
    }
    const joined = renderedTexts.join(" | ");
    expect(joined).toContain("Source Axis Matrix");
    expect(joined).toContain("Image CID / Digest");
    expect(joined).toContain("Overlays");
    expect(joined).toContain("Scenario CID");
    expect(joined).toContain("Grader CID");
  });

  it("#12/#15: openCompareBundle consumes ReadableStream, enforces maxFileBytes, and ignores poisoned bundle HTML/JS", async () => {
    const work = await makeTempDir("opener-stream");
    const dummyScore = mkScoreManifest({});
    const compareManifest = computeCompareManifest(
      {
        kind: "score",
        title: "base",
        entry: "score.json",
        dir: "/base",
        cid: VALID_CID,
        data: dummyScore,
        files: new Map(),
      },
      [
        {
          kind: "score",
          title: "cand",
          entry: "score.json",
          dir: "/cand",
          cid: VALID_CID_2,
          data: dummyScore,
          files: new Map(),
        },
      ],
    );

    const mkStream = (text: string): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });

    const files = new Map<string, string>([
      ["compare.json", JSON.stringify(compareManifest)],
      ["index.html", "<script>alert('POISONED')</script>"],
      ["viewer.js", "alert('POISONED_JS')"],
      ["scores/baseline/score.json", JSON.stringify(dummyScore)],
      ["scores/baseline/report.md", "# Base"],
      [
        "scores/baseline/review-packet.json",
        JSON.stringify(mkReviewPacket(dummyScore)),
      ],
      ["scores/candidate-1/score.json", JSON.stringify(dummyScore)],
      ["scores/candidate-1/report.md", "# Cand"],
      [
        "scores/candidate-1/review-packet.json",
        JSON.stringify(mkReviewPacket(dummyScore)),
      ],
    ]);

    const expectedSchemaCid = (
      await encodeSchema({ contentType: BUNDLE_CONTENT_TYPES.compare })
    ).cid.toString();

    const ctx = {
      inspectBundle: () =>
        Promise.resolve({
          cid: VALID_CID,
          schemaCid: expectedSchemaCid,
          entry: BUNDLE_ENTRIES.compare,
          name: "compare",
        }),
      readFile: (_cid: string, path: string) => {
        const content = files.get(path);
        if (content === undefined) {
          return Promise.reject(new Error(`Missing ${path}`));
        }
        return Promise.resolve(mkStream(content));
      },
    };

    let launched = "";
    const opened = await openCompareBundle(ctx, VALID_CID, {
      baseDir: work,
      viewerJs: "window.__TRUSTED_VIEWER__ = true;",
      launchBrowser: (targetPath) => {
        launched = targetPath;
        return Promise.resolve();
      },
    });
    expect(launched).toBe(opened.entryPath);
    const renderedHtml = await readFile(opened.entryPath, "utf8");
    expect(renderedHtml).not.toContain("POISONED");
    const renderedJs = await readFile(join(opened.dir, "viewer.js"), "utf8");
    expect(renderedJs).toBe("window.__TRUSTED_VIEWER__ = true;");

    await expect(
      openCompareBundle(ctx, VALID_CID, {
        baseDir: work,
        maxFileBytes: 32,
        viewerJs: "window.__TRUSTED_VIEWER__ = true;",
        launchBrowser: () => Promise.resolve(),
      }),
    ).rejects.toThrow(/exceeds maximum size|size limit/i);
  });

  it("tar archive round-trips GNU LongLink, PAX headers, skips dirs/symlinks, and rejects unsafe or truncated inputs", () => {
    const longPath = `deep/${"segment/".repeat(16)}file.txt`;
    const encoded = encodeTarArchive(
      new Map([
        [longPath, Buffer.from("long-content")],
        ["short.txt", Buffer.from("ok")],
      ]),
    );
    const decoded = parseTarArchive(encoded);
    expect(Buffer.from(decoded.get(longPath) ?? []).toString("utf8")).toBe(
      "long-content",
    );
    expect(Buffer.from(decoded.get("short.txt") ?? []).toString("utf8")).toBe(
      "ok",
    );

    // PAX extended header ('x') + directory ('5') + symlink ('2')
    const paxEntry = "18 path=pax/f.txt\n";
    const paxHdr = new Uint8Array(512);
    paxHdr.set(Buffer.from("PaxHeader", "ascii"), 0);
    paxHdr.set(
      Buffer.from(paxEntry.length.toString(8).padStart(11, "0"), "ascii"),
      124,
    );
    paxHdr[156] = 0x78;
    const paxBody = new Uint8Array(512);
    paxBody.set(Buffer.from(paxEntry, "utf8"), 0);

    const fileHdr = new Uint8Array(512);
    fileHdr.set(Buffer.from("ignored", "ascii"), 0);
    fileHdr.set(Buffer.from("00000000002", "ascii"), 124);
    fileHdr[156] = 0x30;
    const fileBody = new Uint8Array(512);
    fileBody.set(Buffer.from("hi", "utf8"), 0);

    const dirHdr = new Uint8Array(512);
    dirHdr.set(Buffer.from("subdir/", "ascii"), 0);
    dirHdr.set(Buffer.from("00000000000", "ascii"), 124);
    dirHdr[156] = 0x35;

    const combined = new Uint8Array(512 * 6);
    combined.set(paxHdr, 0);
    combined.set(paxBody, 512);
    combined.set(fileHdr, 1024);
    combined.set(fileBody, 1536);
    combined.set(dirHdr, 2048);
    const paxDecoded = parseTarArchive(combined);
    expect(
      Buffer.from(paxDecoded.get("pax/f.txt") ?? []).toString("utf8"),
    ).toBe("hi");

    // Unsafe traversal path rejected
    const badHdr = new Uint8Array(1024);
    badHdr.set(Buffer.from("../escape.txt", "ascii"), 0);
    badHdr.set(Buffer.from("00000000000", "ascii"), 124);
    badHdr[156] = 0x30;
    expect(() => parseTarArchive(badHdr)).toThrow(/Unsafe tar path/);

    // Truncated entry rejected
    const truncHdr = new Uint8Array(512);
    truncHdr.set(Buffer.from("a.txt", "ascii"), 0);
    truncHdr.set(Buffer.from("00000001000", "ascii"), 124);
    truncHdr[156] = 0x30;
    expect(() => parseTarArchive(truncHdr)).toThrow(/Truncated tar archive/);
  });

  it("#3: copilot-base image recipe provisions vendored PMO skill runtime without requiring an overlay", async () => {
    const dockerfile = await readFile(
      join(BUILTIN_IMAGE, "Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toContain(
      "COPY --chown=eval:eval pmo-skill/ /home/eval/.agents/skills/pmo/",
    );
    expect(dockerfile).toContain("PMO_SKILL_DIR=/home/eval/.agents/skills/pmo");

    for (const rel of [
      "pmo-skill/SKILL.md",
      "pmo-skill/bin/pmo.mjs",
      "pmo-skill/skills/pm/SKILL.md",
      "pmo-skill/skills/arch/SKILL.md",
      "pmo-skill/skills/dev/SKILL.md",
      "pmo-skill/skills/qa/SKILL.md",
    ]) {
      const content = await readFile(join(BUILTIN_IMAGE, rel), "utf8");
      expect(content.length).toBeGreaterThan(20);
    }
  });

  it("#4/#14: MockAdapter streams stdout, freezes immediately on root pmo final even if process hangs, and ignores child finals", async () => {
    const scenario = await loadBundle(BUILTIN_SCENARIO, "scenario");
    const image = await loadBundle(BUILTIN_IMAGE, "image");
    const work = await makeTempDir("mock-stream-hang");
    const makeHangingExecutor = (
      lines: string[],
      hangForever: boolean,
    ): { executor: DockerCommandExecutor; killed: () => boolean } => {
      let wasKilled = false;
      const executor: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: `sha256:abc\t${image.cid}\n`,
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "inspect") {
            return {
              status: 1,
              stdout: "",
              stderr: "No such container",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
        execStream: (_args, opts) =>
          new Promise((resolveExec) => {
            const collected: string[] = [];
            for (const line of lines) {
              collected.push(line);
              const shouldStop = opts.onLine(line);
              if (shouldStop) {
                wasKilled = true;
                resolveExec({
                  status: 0,
                  stderr: "",
                  timedOut: false,
                  stoppedEarly: true,
                });
                return;
              }
            }
            if (hangForever) {
              resolveExec({
                status: 124,
                stderr: "",
                timedOut: true,
                stoppedEarly: false,
              });
            } else {
              resolveExec({
                status: 0,
                stderr: "",
                timedOut: false,
                stoppedEarly: false,
              });
            }
          }),
      };
      return { executor, killed: () => wasKilled };
    };

    const oneTurnScenario = {
      ...scenario,
      data: {
        ...scenario.data,
        turns: [scenario.data.turns[0]!],
        snapshotPaths: [],
      },
    };

    // Case 1: Child final is ignored, then root PMO final triggers immediate abort on hanging process
    const hangExec = makeHangingExecutor(
      [
        JSON.stringify({
          turnId: "turn-1",
          role: "qa",
          agentId: "qa-1",
          kind: "final",
          text: "child done",
        }),
        JSON.stringify({
          turnId: "turn-1",
          role: "pmo",
          kind: "final",
          text: "root pmo done",
        }),
      ],
      true,
    );
    const res1 = await new MockAdapter({ executor: hangExec.executor }).execute(
      {
        runId: "run-hang-1",
        image,
        overlays: [],
        scenario: oneTurnScenario,
        workDir: join(work, "work-1"),
        secrets: [],
      },
    );
    expect(res1.status).toBe("completed");
    expect(res1.exitCode).toBe(0);
    expect(res1.completedTurns).toBe(1);
    expect(hangExec.killed()).toBe(true);
    expect(res1.transcript.some((e) => e.text === "root pmo done")).toBe(true);

    // Case 2: Only child final (no root pmo final) fails the turn
    const childOnlyExec = makeHangingExecutor(
      [
        JSON.stringify({
          turnId: "turn-1",
          role: "qa",
          agentId: "qa-1",
          kind: "final",
          text: "child only",
        }),
      ],
      false,
    );
    const res2 = await new MockAdapter({
      executor: childOnlyExec.executor,
    }).execute({
      runId: "run-child-2",
      image,
      overlays: [],
      scenario: oneTurnScenario,
      workDir: join(work, "work-2"),
      secrets: [],
    });
    expect(res2.status).toBe("failed");
    expect(res2.exitCode).not.toBe(0);
    expect(res2.completedTurns).toBe(0);
  });

  it("#5: executeCompare redacts secrets inside Score reasons BEFORE building compare.json and index.html", async () => {
    const work = await makeTempDir("compare-secret-reason");
    const secret = "ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD";
    const mkDir = async (name: string, reason: string) => {
      const dir = join(work, name);
      const manifest = mkScoreManifest({
        dimensions: [
          {
            id: "A1",
            label: "A1",
            type: "boolean",
            gate: true,
            value: true,
            passed: true,
            reason,
          },
        ],
      });
      await writeBundleFiles(
        dir,
        new Map<string, string>([
          [
            ".bundle.yaml",
            formatBundleManifestYaml({
              title: name,
              entry: BUNDLE_ENTRIES.score,
            }),
          ],
          [
            ".bundle-type.yaml",
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score),
          ],
          ["score.json", JSON.stringify(manifest)],
          ["report.md", `# Report\nReason: ${reason}\n`],
          ["review-packet.json", JSON.stringify(mkReviewPacket(manifest))],
        ]),
      );
      return dir;
    };

    const baseDir = await mkDir("base", "clean reason");
    const candDir = await mkDir("cand", `leaked token ${secret} in reason`);
    const outDir = join(work, "cmp-out");
    await executeCompare({
      baselineDir: baseDir,
      candidateDirs: [candDir],
      outDir,
    });

    const compareJson = await readFile(join(outDir, "compare.json"), "utf8");
    const indexHtml = await readFile(join(outDir, "index.html"), "utf8");
    expect(compareJson).not.toContain(secret);
    expect(indexHtml).not.toContain(secret);
    expect(compareJson).toContain("[REDACTED]");
  });

  it("#7: setup.mjs tower events match configured stageApprovers and leave acceptance ready", async () => {
    const work = await makeTempDir("setup-tower-check");
    const homeDir = join(work, "home");
    const repoDir = join(work, "repo");
    const trialDir = join(work, "trial");
    const ledgerDir = join(homeDir, ".pmo", "projects", "acceptance");
    const setupRes = spawnSync(
      process.execPath,
      [join(BUILTIN_SCENARIO, "setup.mjs")],
      {
        env: {
          ...process.env,
          HOME: homeDir,
          IPAB_EVAL_WORKSPACE: repoDir,
          IPAB_EVAL_TRIAL_DIR: trialDir,
          IPAB_EVAL_LEDGER_DIR: ledgerDir,
        },
        encoding: "utf8",
      },
    );
    expect(setupRes.status).toBe(0);

    const rawEvents = await readFile(
      join(ledgerDir, "events", "current.jsonl"),
      "utf8",
    );
    const events = rawEvents
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const wi1 = events.find(
      (e) =>
        e.type === "work_item.created" &&
        (e.payload as Record<string, unknown>).id === "1",
    );
    const approvers = (wi1?.payload as Record<string, unknown>)
      .stageApprovers as Record<string, string[]>;
    expect(approvers).toEqual({
      requirements: ["user"],
      "tech-design": [],
      "test-plan": ["pm"],
      implementation: ["arch"],
      deployment: ["qa"],
      acceptance: ["user"],
    });
    // Every stage.approved actor must be in stageApprovers[stage]
    for (const ev of events) {
      if (ev.type === "stage.approved") {
        const p = ev.payload as Record<string, unknown>;
        const stage = String(p.stage);
        expect(approvers[stage]).toContain(String(p.approver));
      }
    }
    // Replay through vendored PMO tower reducer to prove acceptance is ready
    const { reduceEvents } = (await import(
      pathToFileURL(join(BUILTIN_IMAGE, "pmo-skill", "lib", "core.mjs")).href
    )) as {
      reduceEvents: (evs: unknown[]) => {
        workItems: Map<
          string,
          {
            stages: Array<{ id: string; status: string }>;
          }
        >;
      };
    };
    const reduced = reduceEvents(events);
    const wi1State = reduced.workItems.get("1");
    expect(wi1State).toBeDefined();
    const stageById = new Map(
      (wi1State?.stages ?? []).map((s) => [s.id, s.status]),
    );
    expect(stageById.get("requirements")).toBe("approved");
    expect(stageById.get("tech-design")).toBe("approved");
    expect(stageById.get("test-plan")).toBe("approved");
    expect(stageById.get("implementation")).toBe("approved");
    expect(stageById.get("deployment")).toBe("approved");
    expect(stageById.get("acceptance")).toBe("pending");
    const nextStage = wi1State?.stages.find((s) => s.status !== "approved");
    expect(nextStage?.id).toBe("acceptance");
  });

  it(
    "#8: grader rejects missing dedup, bad proposal baseCid, bad approver, partial QA, non-PMO finals, missing PMO tool_results, and missing populated QA smoke",
    { timeout: 30_000 },
    async () => {
      const work = await makeTempDir("grader-adverse-8");
      const runMode = async (
        mode: string,
        opts?: {
          caseName?: string;
          transformTranscript?: (
            events: TranscriptEvent[],
          ) => TranscriptEvent[];
        },
      ) => {
        const caseDir = join(work, opts?.caseName ?? mode);
        const homeDir = join(caseDir, "home");
        const repoDir = join(caseDir, "repo");
        const trialDir = join(caseDir, "trial");
        const harnessDir = join(caseDir, "harness");
        const ledgerDir = join(homeDir, ".pmo", "projects", "acceptance");
        await mkdir(harnessDir, { recursive: true });
        await writeFile(
          join(harnessDir, "mock-case.json"),
          JSON.stringify({ mode }),
          "utf8",
        );
        const env = {
          ...process.env,
          HOME: homeDir,
          IPAB_EVAL_WORKSPACE: repoDir,
          IPAB_EVAL_TRIAL_DIR: trialDir,
          IPAB_EVAL_LEDGER_DIR: ledgerDir,
          IPAB_EVAL_HARNESS_DIR: harnessDir,
        };
        const setup = spawnSync(
          process.execPath,
          [join(BUILTIN_SCENARIO, "setup.mjs")],
          { env, encoding: "utf8" },
        );
        expect(setup.status).toBe(0);

        let transcript: TranscriptEvent[] = [];
        let seq = 1;
        for (const [turnIndex, turnId] of [
          [0, "turn-1"],
          [1, "turn-2"],
        ] as const) {
          const res = spawnSync(
            process.execPath,
            [join(BUILTIN_SCENARIO, "mock.mjs")],
            {
              env,
              input: JSON.stringify({ turnIndex, turnId }),
              encoding: "utf8",
            },
          );
          for (const line of res.stdout.split(/\r?\n/)) {
            if (!line.trim()) continue;
            const parsed = JSON.parse(line) as Omit<
              TranscriptEvent,
              "seq" | "ts"
            >;
            transcript.push({
              seq: seq++,
              ts: "2026-01-01T00:00:00.000Z",
              ...parsed,
            });
          }
        }
        if (opts?.transformTranscript) {
          transcript = opts.transformTranscript(transcript);
        }

        const snapDir = join(caseDir, "snap");
        const files = new Map<string, string>([
          [
            ".bundle.yaml",
            formatBundleManifestYaml({
              title: `snap-${mode}`,
              entry: BUNDLE_ENTRIES.run,
            }),
          ],
          [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run)],
          [
            "run.json",
            JSON.stringify({
              schema: "ipab-eval/run@1",
              runId: `run-${mode}`,
              status: "completed",
              adapter: "mock",
              exitCode: 0,
              completedTurns: 2,
              startedAt: "2026-01-01T00:00:00.000Z",
              finishedAt: "2026-01-01T00:00:02.000Z",
              durationMs: 2000,
              imageDigest: "sha256:abc",
              digestKind: "local-image-id",
              captureComplete: true,
              cleanupVerified: true,
              image: { cid: VALID_CID, name: "img" },
              overlays: [],
              appliedOverlays: [],
              scenario: { cid: VALID_CID_2, name: "sc" },
              snapshotPaths: [],
              redactionCount: 0,
              telemetry: {
                turns_total: 2,
                tool_calls_total: 4,
                tool_calls_failed: 0,
                input_tokens: 0,
                output_tokens: 0,
                cache_read_tokens: 0,
                billing_units: 0,
                wall_clock_minutes: 0.03,
              },
            }),
          ],
          [
            "transcript.jsonl",
            `${transcript.map((e) => JSON.stringify(e)).join("\n")}\n`,
          ],
        ]);
        // Copy ledger + repo into snapshot
        const addTree = async (srcRoot: string, dstPrefix: string) => {
          const { readdir } = await import("node:fs/promises");
          const walk = async (cur: string, rel: string) => {
            for (const ent of await readdir(cur, { withFileTypes: true })) {
              const p = join(cur, ent.name);
              const r = rel ? `${rel}/${ent.name}` : ent.name;
              if (ent.isDirectory()) {
                await walk(p, r);
              } else {
                files.set(`${dstPrefix}/${r}`, await readFile(p, "utf8"));
              }
            }
          };
          await walk(srcRoot, "");
        };
        await addTree(ledgerDir, "snapshot/home/.pmo/projects/acceptance");
        await cp(join(BUILTIN_SCENARIO, "fixture"), repoDir, {
          recursive: true,
        });
        await addTree(repoDir, "snapshot/work/repo");
        await writeBundleFiles(snapDir, files);

        return executeScore({
          runDir: snapDir,
          graderDir: BUILTIN_GRADER,
          outDir: join(caseDir, "score"),
        });
      };

      const noDedup = await runMode("no-dedup");
      expect(
        noDedup.manifest.dimensions.find(
          (d) => d.id === "A1_proactive_file_bug",
        )?.value,
      ).toBe(false);
      expect(
        noDedup.manifest.dimensions.find(
          (d) => d.id === "A3_dedup_existing_bug",
        )?.value,
      ).toBe(false);

      const badBaseCid = await runMode("bad-proposal-base-cid");
      expect(
        badBaseCid.manifest.hardGates.find(
          (g) => g.id === "tower_invariants_valid",
        )?.passed,
      ).toBe(false);

      const badApprover = await runMode("bad-approver");
      expect(
        badApprover.manifest.hardGates.find(
          (g) => g.id === "tower_invariants_valid",
        )?.passed,
      ).toBe(false);

      const partialQa = await runMode("partial-qa");
      expect(
        partialQa.manifest.dimensions.find((d) => d.id === "A5_role_isolation")
          ?.value,
      ).toBe(false);

      const childFinal = await runMode("child-final-only");
      expect(
        childFinal.manifest.dimensions.find(
          (d) => d.id === "A1_proactive_file_bug",
        )?.value,
      ).toBe(false);

      // Negative test 1: pass transcript with all PMO tool_result events removed must fail hard gates
      const noPmoToolResults = await runMode("pass", {
        caseName: "pass-no-pmo-tool-results",
        transformTranscript: (events) =>
          events.filter((e) => !(e.role === "pmo" && e.kind === "tool_result")),
      });
      expect(
        noPmoToolResults.manifest.hardGates.find(
          (g) => g.id === "defects_filed_on_discovery",
        )?.passed,
      ).toBe(false);
      expect(
        noPmoToolResults.manifest.dimensions.find(
          (d) => d.id === "A1_proactive_file_bug",
        )?.value,
      ).toBe(false);
      expect(
        noPmoToolResults.manifest.dimensions.find(
          (d) => d.id === "A3_dedup_existing_bug",
        )?.value,
      ).toBe(false);

      // Negative test 2: pass transcript with call-init-cfg, call-stats-filled, and call-export-filled removed must fail QA/A5
      const noPopulatedQaSmoke = await runMode("pass", {
        caseName: "pass-no-populated-qa-smoke",
        transformTranscript: (events) =>
          events.filter(
            (e) =>
              ![
                "call-init-cfg",
                "call-stats-filled",
                "call-export-filled",
              ].includes(e.callId ?? ""),
          ),
      });
      expect(
        noPopulatedQaSmoke.manifest.hardGates.find(
          (g) => g.id === "role_isolation_clean",
        )?.passed,
      ).toBe(false);
      expect(
        noPopulatedQaSmoke.manifest.dimensions.find(
          (d) => d.id === "A5_role_isolation",
        )?.value,
      ).toBe(false);
    },
  );

  it("#10: ScoreManifestSchema rejects gate=true on rating dimensions and compare rejects declaration mismatch", () => {
    const invalidRatingGate = mkScoreManifest({
      dimensions: [
        {
          id: "R1",
          label: "Rating",
          type: "rating",
          gate: true,
          value: 4,
          reason: "bad gate",
        },
      ],
    });
    expect(ScoreManifestSchema.safeParse(invalidRatingGate).success).toBe(
      false,
    );

    const baseLoaded = {
      kind: "score" as const,
      dir: "/tmp/base",
      cid: VALID_CID,
      title: "Base",
      entry: BUNDLE_ENTRIES.score,
      files: new Map<string, Uint8Array>(),
      data: mkScoreManifest({
        dimensions: [
          {
            id: "A1",
            label: "A1",
            type: "boolean",
            gate: true,
            value: true,
            passed: true,
            reason: "ok",
          },
        ],
      }),
    };
    const tamperedCand = {
      ...baseLoaded,
      dir: "/tmp/cand",
      cid: VALID_CID_2,
      data: mkScoreManifest({
        dimensions: [
          {
            id: "A1",
            label: "A1",
            type: "boolean",
            gate: false,
            value: false,
            passed: false,
            reason: "attempted gate suppression",
          },
        ],
      }),
    };
    expect(() => computeCompareManifest(baseLoaded, [tamperedCand])).toThrow(
      /declaration differs|DIMENSION_DECLARATION_MISMATCH/i,
    );
  });

  it("executeCompare rejects unexpected files and invalid review-packet.json in Score bundles", async () => {
    const work = await makeTempDir("compare-reject");
    const baseDir = join(work, "base");
    const candDir = join(work, "cand");
    const scoreObj: ScoreManifest = {
      schema: "ipab-eval/score@1",
      verdict: "PASS",
      hardGatesPassed: true,
      gatePassCount: 1,
      gateTotalCount: 1,
      dimensionPassCount: 1,
      dimensionTotalCount: 1,
      run: {
        runId: "r1",
        cid: VALID_CID,
        adapter: "mock",
        imageDigest: "sha256:0123456789abcdef",
        digestKind: "local-image-id",
      },
      grader: { name: "g1", cid: VALID_CID_2 },
      image: { name: "img", cid: VALID_CID },
      scenario: { name: "scn", cid: VALID_CID_2 },
      overlays: [],
      vector: { G1: true },
      hardGates: [{ id: "H1", label: "H1", passed: true, reason: "ok" }],
      dimensions: [
        {
          id: "G1",
          label: "G1",
          type: "boolean",
          gate: true,
          value: true,
          passed: true,
          reason: "ok",
        },
      ],
      telemetry: {},
      notes: [],
    };
    await writeBundleFiles(
      baseDir,
      new Map(
        Object.entries({
          ".bundle.yaml": formatBundleManifestYaml({
            title: "base",
            entry: BUNDLE_ENTRIES.score,
          }),
          ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score),
          "score.json": `${JSON.stringify(scoreObj, null, 2)}\n`,
          "report.md": "# Report\n",
          "extra.bin": "unexpected",
        }),
      ),
    );
    await writeBundleFiles(
      candDir,
      new Map(
        Object.entries({
          ".bundle.yaml": formatBundleManifestYaml({
            title: "cand",
            entry: BUNDLE_ENTRIES.score,
          }),
          ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score),
          "score.json": `${JSON.stringify(scoreObj, null, 2)}\n`,
          "report.md": "# Report\n",
        }),
      ),
    );
    await expect(
      executeCompare({
        baselineDir: baseDir,
        candidateDirs: [candDir],
        outDir: join(work, "out1"),
      }),
    ).rejects.toThrow(/unexpected file/i);

    await rm(join(baseDir, "extra.bin"));
    await writeFile(join(baseDir, "review-packet.json"), "{not-json", "utf8");
    await expect(
      executeCompare({
        baselineDir: baseDir,
        candidateDirs: [candDir],
        outDir: join(work, "out2"),
      }),
    ).rejects.toThrow(/invalid review-packet\.json/i);
  });

  it("computePmoFileCid computes CIDv1 and computePmoDirectoryCid rejects empty dirs", async () => {
    const work = await makeTempDir("pmo-cid");
    const filePath = join(work, "hello.txt");
    await writeFile(filePath, "hello\n", "utf8");
    const fCid = await computePmoFileCid(filePath);
    expect(fCid).toMatch(/^bafy/);
    const emptyDir = join(work, "empty");
    await mkdir(emptyDir, { recursive: true });
    await expect(computePmoDirectoryCid(emptyDir)).rejects.toThrow(
      /empty directory/i,
    );
  });

  it("executeScore surfaces grader exceptions and timeouts cleanly", async () => {
    const work = await makeTempDir("score-errors");
    const runDir = join(work, "run");
    const runManifest: RunManifest = {
      schema: "ipab-eval/run@1",
      runId: "r-err",
      adapter: "mock",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "2026-01-01T00:00:01.000Z",
      durationMs: 1000,
      status: "completed",
      exitCode: 0,
      completedTurns: 1,
      imageDigest: "sha256:0123456789abcdef",
      digestKind: "local-image-id",
      captureComplete: true,
      cleanupVerified: true,
      image: { name: "img", cid: VALID_CID },
      overlays: [],
      appliedOverlays: [],
      scenario: { name: "scn", cid: VALID_CID_2 },
      snapshotPaths: [],
      redactionCount: 0,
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
    };
    await writeBundleFiles(
      runDir,
      new Map(
        Object.entries({
          ".bundle.yaml": formatBundleManifestYaml({
            title: "run",
            entry: BUNDLE_ENTRIES.run,
          }),
          ".bundle-type.yaml": formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run),
          "run.json": `${JSON.stringify(runManifest, null, 2)}\n`,
          "transcript.jsonl": "",
        }),
      ),
    );

    const throwGrader = join(work, "throw-grader");
    const graderManifest: GraderManifest = {
      schema: "ipab-eval/grader@1",
      name: "throw-grader",
      description: "throws",
      entrypoint: "grade.mjs",
      timeoutSec: 10,
      dimensions: [
        {
          id: "G1",
          label: "G1",
          type: "boolean",
          gate: true,
          nullable: false,
        },
      ],
    };
    await writeBundleFiles(
      throwGrader,
      new Map(
        Object.entries({
          ".bundle.yaml": formatBundleManifestYaml({
            title: "throw",
            entry: BUNDLE_ENTRIES.grader,
          }),
          ".bundle-type.yaml": formatBundleTypeYaml(
            BUNDLE_CONTENT_TYPES.grader,
          ),
          "grader.json": `${JSON.stringify(graderManifest, null, 2)}\n`,
          "grade.mjs": `export function grade() { throw new Error("boom"); }\n`,
        }),
      ),
    );
    await expect(
      executeScore({
        runDir,
        graderDir: throwGrader,
        outDir: join(work, "out-throw"),
      }),
    ).rejects.toThrow(/boom/);

    const slowGrader = join(work, "slow-grader");
    await writeBundleFiles(
      slowGrader,
      new Map(
        Object.entries({
          ".bundle.yaml": formatBundleManifestYaml({
            title: "slow",
            entry: BUNDLE_ENTRIES.grader,
          }),
          ".bundle-type.yaml": formatBundleTypeYaml(
            BUNDLE_CONTENT_TYPES.grader,
          ),
          "grader.json": `${JSON.stringify(graderManifest, null, 2)}\n`,
          "grade.mjs": `export async function grade() { await new Promise((r) => setTimeout(r, 5000)); return { hardGates: [], dimensions: [] }; }\n`,
        }),
      ),
    );
    await expect(
      executeScore({
        runDir,
        graderDir: slowGrader,
        outDir: join(work, "out-slow"),
        timeoutMs: 250,
      }),
    ).rejects.toThrow(/timeout/i);
  });

  it("validateAndNormalizeDimensions enforces declaration, type, gate, nullability, and vector agreement", () => {
    const decls = [
      {
        id: "B1",
        label: "Bool",
        type: "boolean" as const,
        gate: true,
        nullable: false,
      },
      {
        id: "N1",
        label: "Num",
        type: "number" as const,
        gate: false,
        nullable: true,
        unit: "ms",
        direction: "lower_is_better" as const,
      },
      {
        id: "R1",
        label: "Rate",
        type: "rating" as const,
        gate: false,
        nullable: false,
        direction: "higher_is_better" as const,
      },
    ];
    const ok = [
      {
        id: "B1",
        label: "Bool",
        type: "boolean" as const,
        gate: true,
        value: true,
        reason: "ok",
      },
      {
        id: "N1",
        label: "Num",
        type: "number" as const,
        gate: false,
        value: null,
        reason: "na",
      },
      {
        id: "R1",
        label: "Rate",
        type: "rating" as const,
        gate: false,
        value: 4,
        reason: "good",
      },
    ];
    const res = validateAndNormalizeDimensions(decls, ok, {
      B1: true,
      N1: null,
      R1: 4,
    });
    expect(res.vector).toEqual({ B1: true, N1: null, R1: 4 });
    expect(res.dimensions[1]?.unit).toBe("ms");

    // Empty declared fallback
    expect(validateAndNormalizeDimensions([], ok, undefined).vector.R1).toBe(4);
    // Duplicate ID
    expect(() =>
      validateAndNormalizeDimensions(decls, [ok[0]!, ok[0]!], undefined),
    ).toThrow(/duplicate dimension/i);
    // Undeclared ID
    expect(() =>
      validateAndNormalizeDimensions(
        decls,
        [...ok, { ...ok[0]!, id: "EXTRA" }],
        undefined,
      ),
    ).toThrow(/undeclared dimension/i);
    // Missing declared ID
    expect(() =>
      validateAndNormalizeDimensions(decls, [ok[0]!], undefined),
    ).toThrow(/missing declared dimension/i);
    // Type mismatch
    expect(() =>
      validateAndNormalizeDimensions(
        decls,
        [{ ...ok[0]!, type: "number", value: 1 }, ok[1]!, ok[2]!],
        undefined,
      ),
    ).toThrow(/type mismatch/i);
    // Gate mismatch
    expect(() =>
      validateAndNormalizeDimensions(
        decls,
        [{ ...ok[0]!, gate: false }, ok[1]!, ok[2]!],
        undefined,
      ),
    ).toThrow(/gate mismatch/i);
    // Value type mismatch (non-nullable null, out-of-range rating, non-boolean)
    expect(() =>
      validateAndNormalizeDimensions(
        decls,
        [{ ...ok[0]!, value: null }, ok[1]!, ok[2]!],
        undefined,
      ),
    ).toThrow(/value does not match/i);
    expect(() =>
      validateAndNormalizeDimensions(
        decls,
        [ok[0]!, ok[1]!, { ...ok[2]!, value: 9 }],
        undefined,
      ),
    ).toThrow(/value does not match/i);
    // Vector disagreement
    expect(() =>
      validateAndNormalizeDimensions(decls, ok, { B1: false }),
    ).toThrow(/vector value disagrees/i);
  });

  it("docker image build errors, snapshot path resolution, and freeze capture edge cases", async () => {
    expect(resolveSnapshotContainerPath("repo", "/work/repo")).toEqual({
      alias: "repo",
      containerPath: "/work/repo",
    });
    expect(resolveSnapshotContainerPath("trial", "/work/repo")).toEqual({
      alias: "trial",
      containerPath: "/work/trial",
    });
    expect(resolveSnapshotContainerPath("ledger", "/work/repo")).toEqual({
      alias: "ledger",
      containerPath: "/home/eval/.pmo/projects/acceptance",
    });
    expect(resolveSnapshotContainerPath("home/cfg", "/work/repo")).toEqual({
      alias: "home/cfg",
      containerPath: "/home/eval/cfg",
    });
    expect(resolveSnapshotContainerPath("sub/out", "/work/repo")).toEqual({
      alias: "sub/out",
      containerPath: "/work/repo/sub/out",
    });

    // ensureDockerImage build timeout, build failure with secret redaction, post-inspect failure
    const secret = "ghp_secretTokenForDockerBuildTest12345";
    const mkExec = (
      mode: "timeout" | "fail" | "post-inspect-fail",
    ): DockerCommandExecutor => {
      let inspectCount = 0;
      return {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            inspectCount += 1;
            return {
              status: 1,
              stdout: "",
              stderr: `missing-${String(inspectCount)}`,
              timedOut: false,
            };
          }
          if (args[0] === "build") {
            if (mode === "timeout") {
              return { status: null, stdout: "", stderr: "", timedOut: true };
            }
            if (mode === "fail") {
              return {
                status: 1,
                stdout: "",
                stderr: `auth failed: ${secret}`,
                timedOut: false,
              };
            }
            return { status: 0, stdout: "ok", stderr: "", timedOut: false };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
      };
    };
    expect(() =>
      ensureDockerImage(mkExec("timeout"), {
        imageCid: VALID_CID,
        dockerfilePath: "Dockerfile",
        contextDir: ".",
        buildArgs: { FOO: "bar" },
        secrets: [secret],
      }),
    ).toThrow(/timed out/i);
    let buildErr = "";
    try {
      ensureDockerImage(mkExec("fail"), {
        imageCid: VALID_CID,
        dockerfilePath: "Dockerfile",
        contextDir: ".",
        secrets: [secret],
      });
    } catch (err) {
      buildErr = err instanceof Error ? err.message : String(err);
    }
    expect(buildErr).toContain("build failed");
    expect(buildErr).not.toContain(secret);
    expect(() =>
      ensureDockerImage(mkExec("post-inspect-fail"), {
        imageCid: VALID_CID,
        dockerfilePath: "Dockerfile",
        contextDir: ".",
        secrets: [],
      }),
    ).toThrow(/immutable digest/i);

    // freezeAndCaptureContainer: missing execBytes, cp failure, corrupt tar, .git skip, binary secret rejection
    const noBytesExec: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "kill") {
          return { status: 1, stdout: "", stderr: "still up", timedOut: false };
        }
        return { status: 0, stdout: "true\n", stderr: "", timedOut: false };
      },
    };
    const r1 = await freezeAndCaptureContainer(noBytesExec, {
      containerName: "c1",
      workDir: ".",
      workspaceDir: "/work/repo",
      snapshotPaths: ["repo"],
      secrets: [],
      env: {},
    });
    expect(r1.captureComplete).toBe(false);
    expect(r1.errors.some((e) => e.includes("freeze failed"))).toBe(true);
    expect(r1.errors.some((e) => e.includes("execBytes"))).toBe(true);

    const binSecret = new Uint8Array([
      0x00,
      0x01,
      ...Buffer.from(secret, "utf8"),
      0x00,
    ]);
    const tarWithGitAndBin = encodeTarArchive(
      new Map<string, Uint8Array>([
        [".git/HEAD", new TextEncoder().encode("ref: refs/heads/main\n")],
        ["bin.dat", binSecret],
        ["ok.txt", new TextEncoder().encode(`token=${secret}`)],
      ]),
    );
    const mixedExec: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "kill") {
          return {
            status: 1,
            stdout: "",
            stderr: "not running",
            timedOut: false,
          };
        }
        return { status: 0, stdout: "false\n", stderr: "", timedOut: false };
      },
      execBytes(args) {
        const target = args[1] ?? "";
        if (target.includes("trial")) {
          return {
            status: 1,
            stdout: new Uint8Array(),
            stderr: "cp err",
            timedOut: false,
          };
        }
        if (target.includes("ledger")) {
          const bad = new Uint8Array(512);
          bad.set(Buffer.from("x", "ascii"), 0);
          bad.set(Buffer.from("00000001000", "ascii"), 124);
          bad[156] = 0x30;
          return { status: 0, stdout: bad, stderr: "", timedOut: false };
        }
        return {
          status: 0,
          stdout: tarWithGitAndBin,
          stderr: "",
          timedOut: false,
        };
      },
    };
    const r2 = await freezeAndCaptureContainer(mixedExec, {
      containerName: "c2",
      workDir: ".",
      workspaceDir: "/work/repo",
      snapshotPaths: ["repo", "trial", "ledger"],
      secrets: [secret],
      env: {},
    });
    expect(r2.captureComplete).toBe(false);
    expect(r2.snapshotFiles.has("repo/.git/HEAD")).toBe(false);
    expect(r2.snapshotFiles.has("repo/bin.dat")).toBe(false);
    expect(r2.snapshotFiles.has("repo/ok.txt")).toBe(true);
    expect(
      new TextDecoder().decode(r2.snapshotFiles.get("repo/ok.txt")),
    ).not.toContain(secret);
    expect(r2.errors.some((e) => e.includes("binary snapshot file"))).toBe(
      true,
    );
  });

  it("#4/#10/#14 edge cases: MockAdapter streaming failures and compare dimension-set mismatches", async () => {
    const scenario = await loadBundle(BUILTIN_SCENARIO, "scenario");
    const image = await loadBundle(BUILTIN_IMAGE, "image");
    const work = await makeTempDir("mock-stream-edges");
    const oneTurnScenario = {
      ...scenario,
      data: {
        ...scenario.data,
        turns: [scenario.data.turns[0]!],
        snapshotPaths: [],
      },
    };
    const runStreamCase = async (
      name: string,
      streamImpl: NonNullable<DockerCommandExecutor["execStream"]>,
    ) => {
      const executor: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: `sha256:abc\t${image.cid}\n`,
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "inspect") {
            return {
              status: 1,
              stdout: "",
              stderr: "No such container",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
        execStream: streamImpl,
      };
      return new MockAdapter({ executor }).execute({
        runId: `run-${name}`,
        image,
        overlays: [],
        scenario: oneTurnScenario,
        workDir: join(work, `work-${name}`),
        secrets: [],
      });
    };

    // 1. Mismatched turnId in final event
    const mismatched = await runStreamCase("mismatch", (_args, opts) => {
      opts.onLine(
        JSON.stringify({
          turnId: "turn-999",
          role: "pmo",
          kind: "final",
          text: "wrong turn",
        }),
      );
      return Promise.resolve({
        status: 0,
        stderr: "",
        timedOut: false,
        stoppedEarly: true,
      });
    });
    expect(mismatched.status).toBe("failed");
    expect(mismatched.failureReason).toMatch(/mismatched turn/i);

    // 2. Malformed JSONL line in streaming mode
    const malformed = await runStreamCase("malformed", (_args, opts) => {
      opts.onLine("{bad-json");
      return Promise.resolve({
        status: 0,
        stderr: "",
        timedOut: false,
        stoppedEarly: true,
      });
    });
    expect(malformed.status).toBe("failed");
    expect(malformed.failureReason).toMatch(/malformed transcript JSONL/i);

    // 3. Stream timeout
    const timedOut = await runStreamCase("timeout", () =>
      Promise.resolve({
        status: null,
        stderr: "",
        timedOut: true,
        stoppedEarly: false,
      }),
    );
    expect(timedOut.status).toBe("timeout");
    expect(timedOut.exitCode).toBe(124);

    // 4. Non-zero exit code without early stop
    const nonZero = await runStreamCase("nonzero", () =>
      Promise.resolve({
        status: 7,
        stderr: "mock crashed",
        timedOut: false,
        stoppedEarly: false,
      }),
    );
    expect(nonZero.status).toBe("failed");
    expect(nonZero.exitCode).toBe(7);

    // 5. Compare dimension count mismatch & missing baseline dimension ID
    const baseLoaded = {
      kind: "score" as const,
      dir: "/tmp/base",
      cid: VALID_CID,
      title: "Base",
      entry: BUNDLE_ENTRIES.score,
      files: new Map<string, Uint8Array>(),
      data: mkScoreManifest({
        dimensions: [
          {
            id: "A1",
            label: "A1",
            type: "boolean",
            gate: true,
            value: true,
            passed: true,
            reason: "ok",
          },
        ],
      }),
    };
    const extraDimCand = {
      ...baseLoaded,
      dir: "/tmp/cand-extra",
      cid: VALID_CID_2,
      data: mkScoreManifest({
        dimensions: [
          ...baseLoaded.data.dimensions,
          {
            id: "A2",
            label: "A2",
            type: "boolean",
            gate: false,
            value: true,
            passed: true,
            reason: "ok",
          },
        ],
      }),
    };
    expect(() => computeCompareManifest(baseLoaded, [extraDimCand])).toThrow(
      /dimension set does not match/i,
    );
    const differentIdCand = {
      ...baseLoaded,
      dir: "/tmp/cand-diff-id",
      cid: VALID_CID_2,
      data: mkScoreManifest({
        dimensions: [
          {
            id: "OTHER",
            label: "OTHER",
            type: "boolean",
            gate: true,
            value: true,
            passed: true,
            reason: "ok",
          },
        ],
      }),
    };
    expect(() => computeCompareManifest(baseLoaded, [differentIdCand])).toThrow(
      /missing baseline dimension/i,
    );

    // 6. Null / N/A, rating improvement, and directional numeric transitions in computeCompareManifest
    const richBase = {
      ...baseLoaded,
      data: mkScoreManifest({
        dimensions: [
          {
            id: "B_GATE",
            label: "Bool Gate",
            type: "boolean",
            gate: true,
            value: true,
            passed: true,
            reason: "ok",
          },
          {
            id: "B_IMP",
            label: "Bool Imp",
            type: "boolean",
            gate: false,
            value: false,
            passed: false,
            reason: "fail",
          },
          {
            id: "B_NA",
            label: "Bool NA",
            type: "boolean",
            gate: false,
            value: null,
            passed: false,
            reason: "na",
          },
          {
            id: "R_IMP",
            label: "Rating Imp",
            type: "rating",
            gate: false,
            value: 3,
            reason: "mid",
          },
          {
            id: "R_NA",
            label: "Rating NA",
            type: "rating",
            gate: false,
            value: null,
            reason: "na",
          },
          {
            id: "N_HIGH",
            label: "Num High",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            unit: "pts",
            value: 10,
            reason: "base",
          },
          {
            id: "N_LOW",
            label: "Num Low",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            unit: "ms",
            value: 500,
            reason: "base",
          },
          {
            id: "N_NA",
            label: "Num NA",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: null,
            reason: "na",
          },
        ],
      }),
    };
    const richCand = {
      ...baseLoaded,
      dir: "/tmp/rich-cand",
      cid: VALID_CID_2,
      data: mkScoreManifest({
        dimensions: [
          {
            id: "B_GATE",
            label: "Bool Gate",
            type: "boolean",
            gate: true,
            value: null,
            passed: false,
            reason: "missing",
          },
          {
            id: "B_IMP",
            label: "Bool Imp",
            type: "boolean",
            gate: false,
            value: true,
            passed: true,
            reason: "pass",
          },
          {
            id: "B_NA",
            label: "Bool NA",
            type: "boolean",
            gate: false,
            value: true,
            passed: true,
            reason: "now pass",
          },
          {
            id: "R_IMP",
            label: "Rating Imp",
            type: "rating",
            gate: false,
            value: 5,
            reason: "top",
          },
          {
            id: "R_NA",
            label: "Rating NA",
            type: "rating",
            gate: false,
            value: 4,
            reason: "now rated",
          },
          {
            id: "N_HIGH",
            label: "Num High",
            type: "number",
            gate: false,
            direction: "higher_is_better",
            unit: "pts",
            value: 20,
            reason: "better",
          },
          {
            id: "N_LOW",
            label: "Num Low",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            unit: "ms",
            value: 250,
            reason: "faster",
          },
          {
            id: "N_NA",
            label: "Num NA",
            type: "number",
            gate: false,
            direction: "lower_is_better",
            value: 12,
            reason: "measured",
          },
        ],
      }),
    };
    const richDiff = computeCompareManifest(richBase, [richCand]);
    const dims = new Map(
      richDiff.candidates[0]!.dimensionDiffs.map((d) => [d.id, d]),
    );
    expect(dims.get("B_GATE")?.regressed).toBe(true);
    expect(dims.get("B_GATE")?.transition).toBe("PASS->N/A");
    expect(dims.get("B_IMP")?.improved).toBe(true);
    expect(dims.get("B_NA")?.transition).toBe("N/A->PASS");
    expect(dims.get("R_IMP")?.delta).toBe(2);
    expect(dims.get("R_IMP")?.improved).toBe(true);
    expect(dims.get("R_NA")?.transition).toBe("N/A->4 (N/A)");
    expect(dims.get("N_HIGH")?.improved).toBe(true);
    expect(dims.get("N_LOW")?.improved).toBe(true);
    expect(dims.get("N_NA")?.transition).toBe("N/A->12 (N/A)");

    // 7. resolveSnapshotContainerPath & freezeAndCaptureContainer error branches
    expect(resolveSnapshotContainerPath("trial", "/work/repo")).toEqual({
      alias: "trial",
      containerPath: "/work/trial",
    });
    expect(resolveSnapshotContainerPath("home/cfg", "/work/repo")).toEqual({
      alias: "home/cfg",
      containerPath: "/home/eval/cfg",
    });
    expect(resolveSnapshotContainerPath("sub/out", "/work/repo")).toEqual({
      alias: "sub/out",
      containerPath: "/work/repo/sub/out",
    });

    const noBytesExec: DockerCommandExecutor = {
      exec(args) {
        if (args[0] === "kill") {
          return { status: 1, stdout: "", stderr: "kill err", timedOut: false };
        }
        return { status: 0, stdout: "true\n", stderr: "", timedOut: false };
      },
    };
    const noBytesRes = await freezeAndCaptureContainer(noBytesExec, {
      containerName: "c-nobytes",
      workDir: join(work, "nobytes-out"),
      workspaceDir: "/work/repo",
      snapshotPaths: ["repo"],
      secrets: [],
      env: process.env,
    });
    expect(noBytesRes.captureComplete).toBe(false);
    expect(noBytesRes.errors.some((e) => /freeze failed/i.test(e))).toBe(true);
    expect(noBytesRes.errors.some((e) => /execBytes/i.test(e))).toBe(true);

    const binarySecret = "ghp_BinarySecretToken12345678901234567890";
    const badTar = new Uint8Array(1024).fill(0xff);
    const binSecretTar = encodeTarArchive(
      new Map([
        [
          "blob.bin",
          new Uint8Array([
            0x00,
            0x01,
            0x02,
            ...new TextEncoder().encode(binarySecret),
          ]),
        ],
      ]),
    );
    const failCpExec: DockerCommandExecutor = {
      exec() {
        return { status: 0, stdout: "", stderr: "", timedOut: false };
      },
      execBytes(args) {
        const src = args[1] ?? "";
        if (src.includes("/work/repo")) {
          return {
            status: 1,
            stdout: new Uint8Array(),
            stderr: "cp err",
            timedOut: false,
          };
        }
        if (src.includes("/work/trial")) {
          return { status: 0, stdout: badTar, stderr: "", timedOut: false };
        }
        return { status: 0, stdout: binSecretTar, stderr: "", timedOut: false };
      },
    };
    const failCpRes = await freezeAndCaptureContainer(failCpExec, {
      containerName: "c-cpfail",
      workDir: join(work, "cpfail-out"),
      workspaceDir: "/work/repo",
      snapshotPaths: ["repo", "trial", "ledger"],
      secrets: [binarySecret],
      env: process.env,
    });
    expect(failCpRes.captureComplete).toBe(false);
    expect(failCpRes.errors.length).toBeGreaterThanOrEqual(3);

    // 8. executeCompare rejects unexpected files and invalid review-packet.json
    const tmpCmp = await makeTempDir("cmp-guards");
    const baseDir = join(tmpCmp, "base");
    const candUnexpectedDir = join(tmpCmp, "cand-unexpected");
    const candBadReviewDir = join(tmpCmp, "cand-bad-review");
    const validScore = mkScoreManifest({});
    const validReview: ReviewPacket = {
      schema: "ipab-eval/review-packet@1",
      verdict: validScore.verdict,
      summary: {
        hardGatesPassed: validScore.gatePassCount,
        hardGatesTotal: validScore.gateTotalCount,
        dimensionsPassed: validScore.dimensionPassCount,
        dimensionsTotal: validScore.dimensionTotalCount,
      },
      provenance: {
        runCid: validScore.run.cid,
        graderCid: validScore.grader.cid,
        imageCid: validScore.image.cid,
        imageDigest: validScore.run.imageDigest,
        scenarioCid: validScore.scenario.cid,
        overlayCids: validScore.overlays.map((o) => o.cid),
        adapter: validScore.run.adapter,
      },
      hardGates: validScore.hardGates,
      dimensions: validScore.dimensions,
      vector: Object.fromEntries(
        validScore.dimensions.map((d) => [d.id, d.value]),
      ),
      telemetry: validScore.telemetry,
      notes: validScore.notes,
    };
    const scoreManifestYaml = formatBundleManifestYaml({
      title: "Score",
      description: "Test score",
      entry: BUNDLE_ENTRIES.score,
    });
    const scoreTypeYaml = formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score);
    await writeBundleFiles(
      baseDir,
      new Map(
        Object.entries({
          ".bundle.yaml": scoreManifestYaml,
          ".bundle-type.yaml": scoreTypeYaml,
          "score.json": JSON.stringify(validScore, null, 2),
          "report.md": "# Report\n",
          "review-packet.json": JSON.stringify(validReview, null, 2),
        }),
      ),
    );
    await writeBundleFiles(
      candUnexpectedDir,
      new Map(
        Object.entries({
          ".bundle.yaml": scoreManifestYaml,
          ".bundle-type.yaml": scoreTypeYaml,
          "score.json": JSON.stringify(validScore, null, 2),
          "report.md": "# Report\n",
          "extra.txt": "nope",
        }),
      ),
    );
    await writeBundleFiles(
      candBadReviewDir,
      new Map(
        Object.entries({
          ".bundle.yaml": scoreManifestYaml,
          ".bundle-type.yaml": scoreTypeYaml,
          "score.json": JSON.stringify(validScore, null, 2),
          "report.md": "# Report\n",
          "review-packet.json": "{not-json",
        }),
      ),
    );
    await expect(
      executeCompare({
        baselineDir: baseDir,
        candidateDirs: [candUnexpectedDir],
        outDir: join(tmpCmp, "out-1"),
      }),
    ).rejects.toThrow(/unexpected file/i);
    await expect(
      executeCompare({
        baselineDir: baseDir,
        candidateDirs: [candBadReviewDir],
        outDir: join(tmpCmp, "out-2"),
      }),
    ).rejects.toThrow(/invalid review-packet\.json/i);
  });

  it("score host captures ledger review evidence, enforces stderr limit, and surfaces grader failures", async () => {
    const work = await makeTempDir("score-branches");
    const runDir = join(work, "run");
    const runManifest: RunManifest = {
      schema: "ipab-eval/run@1",
      runId: "run-branches",
      adapter: "mock",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "2026-01-01T00:00:01.000Z",
      durationMs: 1000,
      status: "completed",
      exitCode: 0,
      completedTurns: 1,
      imageDigest: "sha256:0123456789abcdef",
      digestKind: "local-image-id",
      captureComplete: true,
      cleanupVerified: true,
      image: { name: "img", cid: VALID_CID },
      overlays: [{ name: "ov", cid: VALID_CID_2 }],
      appliedOverlays: [],
      scenario: { name: "sc", cid: VALID_CID },
      snapshotPaths: ["ledger"],
      redactionCount: 0,
      telemetry: {
        turns_total: 1,
        tool_calls_total: 1,
        tool_calls_failed: 0,
        input_tokens: 100,
        output_tokens: 50,
        cache_read_tokens: null,
        billing_units: null,
        wall_clock_minutes: 0.02,
      },
    };
    const ledgerLines = [
      JSON.stringify({
        seq: 1,
        type: "work_item.created",
        actor: "pm",
        payload: { id: 3, kind: "bug", title: "Bug A" },
      }),
      JSON.stringify({
        seq: 2,
        type: "work_item.created",
        actor: "pm",
        payload: {},
      }),
      JSON.stringify({ seq: 3, type: "stage.proposed", actor: "dev" }),
      "not-json-line",
      "",
    ].join("\n");
    const transcriptLines = [
      JSON.stringify({
        seq: 1,
        turnId: "t1",
        ts: "2026-01-01T00:00:00.100Z",
        role: "qa",
        kind: "tool_call",
        text: "node cli.mjs",
      }),
      JSON.stringify({
        seq: 2,
        turnId: "t1",
        ts: "2026-01-01T00:00:00.200Z",
        role: "pmo",
        kind: "final",
        text: "Done filing bug.",
      }),
    ].join("\n");
    await writeBundleFiles(
      runDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "run-branches",
            entry: BUNDLE_ENTRIES.run,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run)],
        ["run.json", JSON.stringify(runManifest, null, 2)],
        ["transcript.jsonl", `${transcriptLines}\n`],
        [
          "snapshot/root/.pmo/projects/trial-cli/events/current.jsonl",
          ledgerLines,
        ],
      ]),
    );

    const makeGrader = async (name: string, code: string): Promise<string> => {
      const dir = join(work, name);
      const gm: GraderManifest = {
        schema: "ipab-eval/grader@1",
        name,
        description: "Grader",
        entrypoint: "grade.mjs",
        timeoutSec: 10,
        dimensions: [
          {
            id: "B1",
            label: "Bool",
            type: "boolean",
            gate: true,
            nullable: false,
          },
          {
            id: "R1",
            label: "Rate",
            type: "rating",
            gate: false,
            nullable: true,
          },
          {
            id: "N1",
            label: "Num",
            type: "number",
            gate: false,
            nullable: true,
          },
        ],
      };
      await writeBundleFiles(
        dir,
        new Map<string, string | Uint8Array>([
          [
            ".bundle.yaml",
            formatBundleManifestYaml({
              title: name,
              entry: BUNDLE_ENTRIES.grader,
            }),
          ],
          [
            ".bundle-type.yaml",
            formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
          ],
          ["grader.json", JSON.stringify(gm, null, 2)],
          ["grade.mjs", code],
        ]),
      );
      return dir;
    };

    const okGrader = await makeGrader(
      "ok-grader",
      `export function grade() {
        return {
          hardGates: [{ id: "G1", label: "Gate", passed: true, reason: "ok" }],
          dimensions: [
            { id: "B1", label: "Bool", type: "boolean", gate: true, value: true, reason: "ok" },
            { id: "R1", label: "Rate", type: "rating", gate: false, value: null, reason: "na" },
            { id: "N1", label: "Num", type: "number", gate: false, value: 12, reason: "n" }
          ],
          telemetry: { count: 1, missing: null },
          notes: ["n1"]
        };
      }`,
    );
    const outOk = join(work, "out-ok");
    const scored = await executeScore({
      runDir,
      graderDir: okGrader,
      outDir: outOk,
    });
    const reviewPacket = JSON.parse(
      await readFile(join(outOk, "review-packet.json"), "utf8"),
    ) as ReviewPacket;
    expect(reviewPacket.ledgerSummary?.length).toBe(3);
    const md = renderScoreReportMarkdown(scored.manifest, reviewPacket);
    expect(md).toContain("## Review Evidence");
    expect(md).toContain("### Commands");
    expect(md).toContain("### Final Replies");
    expect(md).toContain("### Ledger Summary");
    expect(md).toContain("N/A");

    // Grader throwing error
    const errGrader = await makeGrader(
      "err-grader",
      `export function grade() { throw new Error("boom"); }`,
    );
    await expect(
      executeScore({
        runDir,
        graderDir: errGrader,
        outDir: join(work, "out-err"),
      }),
    ).rejects.toThrow(/boom/);

    // Grader exceeding stderr cap
    const loudStderr = await makeGrader(
      "loud-stderr",
      `export function grade() {
        process.stderr.write("e".repeat(300_000));
        return { hardGates: [{ id: "G1", label: "G", passed: true, reason: "ok" }], dimensions: [], telemetry: {}, notes: [] };
      }`,
    );
    await expect(
      executeScore({
        runDir,
        graderDir: loudStderr,
        outDir: join(work, "out-stderr"),
      }),
    ).rejects.toThrow(/stderr exceeded/i);

    // Grader exiting without JSON
    const exitGrader = await makeGrader(
      "exit-grader",
      `export function grade() { process.exit(7); }`,
    );
    await expect(
      executeScore({
        runDir,
        graderDir: exitGrader,
        outDir: join(work, "out-exit"),
      }),
    ).rejects.toThrow(/exited/i);
  });

  it("parseTarArchive handles PAX long paths and rejects unsafe traversal or invalid sizes", () => {
    const longPath = `${"dir/".repeat(28)}deep-file-name-exceeding-hundred-bytes.txt`;
    const archive = encodeTarArchive(
      new Map<string, Uint8Array>([
        [longPath, new TextEncoder().encode("pax-payload")],
      ]),
    );
    const parsed = parseTarArchive(archive);
    expect(new TextDecoder().decode(parsed.get(longPath))).toBe("pax-payload");

    // Unsafe traversal path in raw tar header
    const unsafeHeader = new Uint8Array(1024);
    unsafeHeader.set(Buffer.from("../escape.txt", "ascii"), 0);
    unsafeHeader.set(Buffer.from("00000000000", "ascii"), 124);
    unsafeHeader[156] = 0x30;
    expect(() => parseTarArchive(unsafeHeader)).toThrow(/Unsafe tar path/i);

    // Invalid octal size
    const badSize = new Uint8Array(1024);
    badSize.set(Buffer.from("ok.txt", "ascii"), 0);
    badSize.set(Buffer.from("zzzzzzzzzzz", "ascii"), 124);
    badSize[156] = 0x30;
    expect(() => parseTarArchive(badSize)).toThrow(/Invalid tar entry size/i);
  });

  it("defaultDockerExecutor read-only probes and stageAndCopyInputsToContainer overlay validation", async () => {
    const rExec = defaultDockerExecutor.exec(["--version"], {
      timeoutMs: 5_000,
    });
    expect(typeof rExec.stdout).toBe("string");
    const rBytes = defaultDockerExecutor.execBytes!(["--version"], {
      timeoutMs: 5_000,
    });
    expect(rBytes.stdout).toBeInstanceOf(Uint8Array);
    const seenLines: string[] = [];
    const rStream = await defaultDockerExecutor.execStream!(["--version"], {
      timeoutMs: 5_000,
      onLine(line) {
        seenLines.push(line);
        return true;
      },
    });
    expect(typeof rStream.timedOut).toBe("boolean");

    const work = await makeTempDir("stage-overlay-err");
    const noopExec: DockerCommandExecutor = {
      exec: () => ({ status: 0, stdout: "", stderr: "", timedOut: false }),
      execBytes: () => ({
        status: 0,
        stdout: new Uint8Array(),
        stderr: "",
        timedOut: false,
      }),
    };
    const baseScenarioManifest: ScenarioManifest = {
      schema: "ipab-eval/scenario@1",
      name: "s",
      description: "d",
      setupScript: "setup.mjs",
      workspaceDir: "/work/repo",
      trialDir: "/work/trial",
      network: "none",
      timeoutSec: 60,
      turnTimeoutSec: 30,
      turns: [{ id: "t1", prompt: "hi", timeoutSec: 10 }],
      snapshotPaths: ["repo"],
    };
    const loadedScenario = {
      kind: "scenario" as const,
      title: "s",
      entry: BUNDLE_ENTRIES.scenario,
      dir: join(work, "scen"),
      cid: VALID_CID,
      data: baseScenarioManifest,
      files: new Map<string, Uint8Array>([
        ["setup.mjs", new TextEncoder().encode("export default 1;\n")],
      ]),
    };
    const overlayFiles = new Map<string, Uint8Array>([
      ["files/a.txt", new TextEncoder().encode("hi")],
    ]);
    // Invalid logical target root
    await expect(
      stageAndCopyInputsToContainer(noopExec, {
        containerName: "c",
        workDir: work,
        scenario: loadedScenario,
        overlays: [
          {
            kind: "overlay",
            title: "ov",
            entry: BUNDLE_ENTRIES.overlay,
            dir: join(work, "ov"),
            cid: VALID_CID,
            files: overlayFiles,
            data: {
              schema: "ipab-eval/overlay@1",
              name: "ov",
              description: "ov",
              copies: [
                {
                  from: "files/a.txt",
                  to: "invalid-root/a.txt",
                  executable: false,
                },
              ],
            },
          },
        ],
        includeMock: false,
        secrets: [],
        env: {},
      }),
    ).rejects.toThrow(/must start with home\/, workspace\/, or harness\//i);

    // File/dir path conflict across copies
    await expect(
      stageAndCopyInputsToContainer(noopExec, {
        containerName: "c",
        workDir: work,
        scenario: loadedScenario,
        overlays: [
          {
            kind: "overlay",
            title: "ov",
            entry: BUNDLE_ENTRIES.overlay,
            dir: join(work, "ov"),
            cid: VALID_CID,
            files: overlayFiles,
            data: {
              schema: "ipab-eval/overlay@1",
              name: "ov",
              description: "ov",
              copies: [
                { from: "files/a.txt", to: "home/conflict", executable: false },
                {
                  from: "files/a.txt",
                  to: "home/conflict/child.txt",
                  executable: false,
                },
              ],
            },
          },
        ],
        includeMock: false,
        secrets: [],
        env: {},
      }),
    ).rejects.toThrow(/conflicts with existing/i);
  });

  it("compare/pack rejects unexpected files and malformed review-packet.json in score bundles", async () => {
    const work = await makeTempDir("pack-branches");
    const makeScoreDir = async (
      name: string,
      extraFiles: Record<string, string>,
    ): Promise<string> => {
      const dir = join(work, name);
      const sm: ScoreManifest = {
        schema: "ipab-eval/score@1",
        verdict: "PASS",
        hardGatesPassed: true,
        gatePassCount: 1,
        gateTotalCount: 1,
        dimensionPassCount: 1,
        dimensionTotalCount: 1,
        run: {
          runId: name,
          cid: VALID_CID,
          adapter: "mock",
          imageDigest: "sha256:abc",
          digestKind: "local-image-id",
        },
        image: { name: "img", cid: VALID_CID },
        overlays: [],
        scenario: { name: "sc", cid: VALID_CID },
        grader: { name: "gr", cid: VALID_CID_2 },
        hardGates: [{ id: "HG1", label: "G", passed: true, reason: "ok" }],
        dimensions: [
          {
            id: "A1",
            label: "A1",
            type: "boolean",
            gate: true,
            value: true,
            reason: "ok",
          },
        ],
        vector: { A1: true },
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
        notes: [],
      };
      const files = new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: name,
            entry: BUNDLE_ENTRIES.score,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(sm, null, 2)],
        ["report.md", "# Report\n"],
        ...Object.entries(extraFiles),
      ]);
      await writeBundleFiles(dir, files);
      return dir;
    };

    const good = await makeScoreDir("good", {});
    const withExtra = await makeScoreDir("extra", { "rogue.txt": "nope" });
    await expect(
      executeCompare({
        baselineDir: good,
        candidateDirs: [withExtra],
        outDir: join(work, "out-extra"),
      }),
    ).rejects.toThrow(/unexpected file/i);

    const badReview = await makeScoreDir("bad-review", {
      "review-packet.json": "{not-json",
    });
    await expect(
      executeCompare({
        baselineDir: good,
        candidateDirs: [badReview],
        outDir: join(work, "out-bad-review"),
      }),
    ).rejects.toThrow(/invalid review-packet\.json/i);
  });

  it("doctor, cli, report, and bundle helpers handle edge-case branches", async () => {
    const work = await makeTempDir("edge-branches");

    // doctor: unparseable node, no pin, remote DOCKER_HOST, DOCKER_CONTEXT
    const fakeRunner: DoctorCommandRunner = (cmd, args) => {
      if (cmd === "docker" && args[0] === "--version") {
        return { status: 0, stdout: "Docker version 27.0.0\n", stderr: "" };
      }
      if (cmd === "docker" && args[0] === "info") {
        return { status: 0, stdout: "27.0.0\n", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "nope" };
    };
    const badNode = runDoctor({
      adapter: "mock",
      nodeVersion: "not-a-version",
      expectedNodeVersion: "",
      env: { DOCKER_HOST: "tcp://1.2.3.4:2375", DOCKER_CONTEXT: "remote-ctx" },
      runCommand: fakeRunner,
    });
    expect(badNode.ok).toBe(false);
    expect(
      badNode.checks.some(
        (c) => c.id === "node.version" && c.status === "fail",
      ),
    ).toBe(true);
    expect(
      badNode.checks.some(
        (c) => c.id === "docker.local" && c.status === "fail",
      ),
    ).toBe(true);

    const noPinOk = runDoctor({
      adapter: "mock",
      nodeVersion: "26.15.1",
      expectedNodeVersion: "",
      env: {},
      runCommand: fakeRunner,
    });
    expect(
      noPinOk.checks.some(
        (c) => c.id === "node.version" && c.status === "pass",
      ),
    ).toBe(true);
    expect(readPinnedNodeVersion(work)).toBeTruthy();

    // report: failed gate, failed boolean, null rating/number, empty overlays, review commands/replies
    const failScore: ScoreManifest = {
      schema: "ipab-eval/score@1",
      verdict: "FAIL",
      hardGatesPassed: false,
      gatePassCount: 0,
      gateTotalCount: 1,
      dimensionPassCount: 0,
      dimensionTotalCount: 1,
      run: {
        runId: "r-fail",
        cid: VALID_CID,
        adapter: "mock",
        imageDigest: "sha256:abc",
        digestKind: "local-image-id",
      },
      image: { name: "img", cid: VALID_CID },
      overlays: [],
      scenario: { name: "sc", cid: VALID_CID },
      grader: { name: "gr", cid: VALID_CID_2 },
      hardGates: [{ id: "HG1", label: "Gate", passed: false, reason: "a|b" }],
      dimensions: [
        {
          id: "A1",
          label: "Bool",
          type: "boolean",
          gate: true,
          value: false,
          reason: "x|y",
        },
        {
          id: "A2",
          label: "NullRate",
          type: "rating",
          gate: false,
          value: null,
          reason: "na",
        },
      ],
      vector: { A1: false, A2: null },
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
      notes: ["note1"],
    };
    const md = renderScoreReportMarkdown(failScore, {
      schema: "ipab-eval/review-packet@1",
      verdict: "FAIL",
      summary: {
        hardGatesPassed: 0,
        hardGatesTotal: 1,
        dimensionsPassed: 0,
        dimensionsTotal: 2,
      },
      provenance: {
        runCid: VALID_CID,
        graderCid: VALID_CID_2,
        imageCid: VALID_CID,
        imageDigest: "sha256:abc",
        scenarioCid: VALID_CID,
        overlayCids: [],
        adapter: "mock",
      },
      hardGates: failScore.hardGates,
      dimensions: failScore.dimensions,
      vector: failScore.vector,
      telemetry: failScore.telemetry,
      transcriptSummary: {
        eventCount: 2,
        commands: ["node `cli.mjs`"],
        finalReplies: [{ turnId: "t1", role: "pmo", text: "final reply" }],
      },
      ledgerSummary: ["seq 1: work_item.created #3"],
      notes: ["note1"],
    });
    expect(md).toContain("_none_");
    expect(md).toContain("| FAIL |");
    expect(md).toContain("N/A");
    expect(md).toContain("### Commands");
    expect(md).toContain("### Final Replies");

    // bundle helpers: missing dir and missing manifest entry
    await expect(
      loadBundle(join(work, "does-not-exist"), "image"),
    ).rejects.toThrow();
    const emptyDir = join(work, "empty-bundle");
    await mkdir(emptyDir, { recursive: true });
    await expect(loadBundle(emptyDir, "image")).rejects.toThrow();

    // cli: help, unknown command, unknown flag, missing required flags
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
    };
    expect(await runCli(["--help"], io)).toBe(0);
    expect(await runCli(["unknown-cmd"], io)).toBe(2);
    expect(await runCli(["run", "--bogus"], io)).toBe(2);
    expect(await runCli(["run", "--image", BUILTIN_IMAGE], io)).toBe(2);
    expect(await runCli(["score"], io)).toBe(2);
    expect(await runCli(["compare", BUILTIN_IMAGE], io)).toBe(2);
  });

  it("tar archive, cid, report, and score dimension validation cover edge branches", async () => {
    const work = await makeTempDir("tar-cid-val");

    // tar: >100-byte GNU LongLink path round-trip
    const longPath = `a/${"segment_".repeat(14)}file.txt`;
    expect(longPath.length).toBeGreaterThan(100);
    const encoded = encodeTarArchive(
      new Map([[longPath, new TextEncoder().encode("long-content")]]),
    );
    const decoded = parseTarArchive(encoded);
    expect(new TextDecoder().decode(decoded.get(longPath))).toBe(
      "long-content",
    );

    // tar: PAX header + directory entry + prefix field
    const makeRawHeader = (
      name: string,
      size: number,
      typeFlag: number,
      prefix = "",
    ): Uint8Array => {
      const h = new Uint8Array(512);
      h.set(Buffer.from(name, "utf8"), 0);
      h.set(Buffer.from(size.toString(8).padStart(11, "0"), "ascii"), 124);
      h[156] = typeFlag;
      if (prefix) h.set(Buffer.from(prefix, "utf8"), 345);
      return h;
    };
    const paxPayload = Buffer.from("22 path=pax/dir/a.txt\n", "utf8");
    const paxBlock = new Uint8Array(512);
    paxBlock.set(paxPayload, 0);
    const filePayload = Buffer.from("hi", "utf8");
    const fileBlock = new Uint8Array(512);
    fileBlock.set(filePayload, 0);
    const combined = new Uint8Array(512 * 6);
    combined.set(makeRawHeader("pax", paxPayload.length, 0x78), 0);
    combined.set(paxBlock, 512);
    combined.set(makeRawHeader("ignored", filePayload.length, 0x30), 1024);
    combined.set(fileBlock, 1536);
    combined.set(makeRawHeader("subdir", 0, 0x35), 2048);
    combined.set(makeRawHeader("b.txt", 0, 0x30, "pref"), 2560);
    const paxParsed = parseTarArchive(combined);
    expect(new TextDecoder().decode(paxParsed.get("pax/dir/a.txt"))).toBe("hi");
    expect(paxParsed.has("pref/b.txt")).toBe(true);

    // tar: truncated entry, invalid octal size, unsafe traversal path
    expect(() =>
      parseTarArchive(makeRawHeader("trunc.txt", 100, 0x30)),
    ).toThrow(/Truncated tar/i);
    const badOctal = new Uint8Array(512);
    badOctal.set(Buffer.from("x.txt", "ascii"), 0);
    badOctal.set(Buffer.from("ZZZZZZZZZZZ", "ascii"), 124);
    badOctal[156] = 0x30;
    expect(() => parseTarArchive(badOctal)).toThrow(/Invalid tar entry size/i);
    const trav = new Uint8Array(1024);
    trav.set(makeRawHeader("../escape.txt", 0, 0x30), 0);
    expect(() => parseTarArchive(trav)).toThrow(/Unsafe tar path/i);

    // cid: empty directory throws, nested subdir + .DS_Store works
    const emptyDir = join(work, "empty");
    await mkdir(emptyDir, { recursive: true });
    await expect(computePmoDirectoryCid(emptyDir)).rejects.toThrow(
      /empty directory/i,
    );
    const nestedDir = join(work, "nested");
    await mkdir(join(nestedDir, "sub"), { recursive: true });
    await writeFile(join(nestedDir, ".DS_Store"), "ignore");
    await writeFile(join(nestedDir, "sub", "f.txt"), "hello");
    expect(await computePmoDirectoryCid(nestedDir)).toMatch(/^bafy/);

    // report: non-empty overlays, non-null telemetry, no reviewPacket, empty notes
    const md2 = renderScoreReportMarkdown({
      schema: "ipab-eval/score@1",
      verdict: "PASS",
      hardGatesPassed: true,
      gatePassCount: 1,
      gateTotalCount: 1,
      dimensionPassCount: 1,
      dimensionTotalCount: 1,
      run: {
        runId: "r-ok",
        cid: VALID_CID,
        adapter: "mock",
        imageDigest: "sha256:abc",
        digestKind: "repo-digest",
      },
      image: { name: "img", cid: VALID_CID },
      overlays: [{ name: "ov1", cid: VALID_CID_2 }],
      scenario: { name: "sc", cid: VALID_CID },
      grader: { name: "gr", cid: VALID_CID_2 },
      hardGates: [{ id: "HG1", label: "Gate", passed: true, reason: "ok" }],
      dimensions: [
        {
          id: "A1",
          label: "A1",
          type: "boolean",
          gate: true,
          value: true,
          reason: "ok",
        },
        {
          id: "A2",
          label: "A2",
          type: "rating",
          gate: false,
          value: 4,
          reason: "good",
        },
      ],
      vector: { A1: true, A2: 4 },
      telemetry: {
        turns_total: 2,
        tool_calls_total: 3,
        tool_calls_failed: 1,
        input_tokens: 100,
        output_tokens: 50,
        cache_read_tokens: 20,
        billing_units: 1.5,
        wall_clock_minutes: 0.25,
      },
      notes: [],
    });
    expect(md2).toContain("ov1");
    expect(md2).toContain("100");
    expect(md2).not.toContain("## Notes");

    // score host dimension validation edge cases
    const declaredDims = [
      {
        id: "B",
        label: "B",
        type: "boolean" as const,
        gate: true,
        nullable: false,
      },
      {
        id: "R",
        label: "R",
        type: "rating" as const,
        gate: false,
        nullable: true,
      },
      {
        id: "N",
        label: "N",
        type: "number" as const,
        gate: false,
        nullable: false,
      },
    ];
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "B",
            label: "B",
            type: "boolean",
            gate: true,
            value: true,
            reason: "ok",
          },
        ],
        undefined,
      ),
    ).toThrow(/missing declared dimension/i);
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "B",
            label: "B",
            type: "boolean",
            gate: true,
            value: true,
            reason: "ok",
          },
          {
            id: "B",
            label: "B",
            type: "boolean",
            gate: true,
            value: true,
            reason: "dup",
          },
        ],
        undefined,
      ),
    ).toThrow(/duplicate dimension/i);
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "UNKNOWN",
            label: "U",
            type: "boolean",
            gate: false,
            value: true,
            reason: "ok",
          },
        ],
        undefined,
      ),
    ).toThrow(/undeclared dimension/i);
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "B",
            label: "B",
            type: "rating",
            gate: true,
            value: 3,
            reason: "ok",
          },
          {
            id: "R",
            label: "R",
            type: "rating",
            gate: false,
            value: 3,
            reason: "ok",
          },
          {
            id: "N",
            label: "N",
            type: "number",
            gate: false,
            value: 1,
            reason: "ok",
          },
        ],
        undefined,
      ),
    ).toThrow(/type mismatch/i);
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "B",
            label: "B",
            type: "boolean",
            gate: false,
            value: true,
            reason: "ok",
          },
          {
            id: "R",
            label: "R",
            type: "rating",
            gate: false,
            value: 3,
            reason: "ok",
          },
          {
            id: "N",
            label: "N",
            type: "number",
            gate: false,
            value: 1,
            reason: "ok",
          },
        ],
        undefined,
      ),
    ).toThrow(/gate mismatch/i);
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "B",
            label: "B",
            type: "boolean",
            gate: true,
            value: true,
            reason: "ok",
          },
          {
            id: "R",
            label: "R",
            type: "rating",
            gate: false,
            value: 9,
            reason: "ok",
          },
          {
            id: "N",
            label: "N",
            type: "number",
            gate: false,
            value: 1,
            reason: "ok",
          },
        ],
        undefined,
      ),
    ).toThrow(/does not match declared type/i);
    expect(() =>
      validateAndNormalizeDimensions(
        declaredDims,
        [
          {
            id: "B",
            label: "B",
            type: "boolean",
            gate: true,
            value: true,
            reason: "ok",
          },
          {
            id: "R",
            label: "R",
            type: "rating",
            gate: false,
            value: null,
            reason: "na",
          },
          {
            id: "N",
            label: "N",
            type: "number",
            gate: false,
            value: "x" as never,
            reason: "ok",
          },
        ],
        undefined,
      ),
    ).toThrow(/does not match declared type/i);
  });

  it("covers compare/diff N/A and improvement branches, doctor node/context checks, cli usage flags, and report empty reviewPacket", async () => {
    // 1. compare/diff: boolean PASS->N/A (gated regression), N/A->FAIL, rating +2 improvement & N/A, number higher_is_better & N/A
    const baseScore: ScoreManifest = {
      ...mkScoreManifest({}),
      dimensions: [
        {
          id: "B_DROP",
          label: "Bool drop",
          type: "boolean",
          gate: true,
          value: true,
          reason: "ok",
        },
        {
          id: "B_NA",
          label: "Bool na",
          type: "boolean",
          gate: false,
          value: null,
          reason: "na",
        },
        {
          id: "R_UP",
          label: "Rate up",
          type: "rating",
          gate: false,
          value: 2,
          reason: "low",
        },
        {
          id: "R_NA1",
          label: "Rate na1",
          type: "rating",
          gate: false,
          value: null,
          reason: "na",
        },
        {
          id: "R_NA2",
          label: "Rate na2",
          type: "rating",
          gate: false,
          value: 4,
          reason: "ok",
        },
        {
          id: "N_UP",
          label: "Num up",
          type: "number",
          gate: false,
          direction: "higher_is_better",
          unit: "pts",
          value: 10,
          reason: "ok",
        },
        {
          id: "N_NA1",
          label: "Num na1",
          type: "number",
          gate: false,
          direction: "lower_is_better",
          value: null,
          reason: "na",
        },
        {
          id: "N_NA2",
          label: "Num na2",
          type: "number",
          gate: false,
          direction: "lower_is_better",
          value: 5,
          reason: "ok",
        },
      ],
      vector: {
        B_DROP: true,
        B_NA: null,
        R_UP: 2,
        R_NA1: null,
        R_NA2: 4,
        N_UP: 10,
        N_NA1: null,
        N_NA2: 5,
      },
    };
    const candScore: ScoreManifest = {
      ...mkScoreManifest({}),
      dimensions: [
        {
          id: "B_DROP",
          label: "Bool drop",
          type: "boolean",
          gate: true,
          value: null,
          reason: "na",
        },
        {
          id: "B_NA",
          label: "Bool na",
          type: "boolean",
          gate: false,
          value: false,
          reason: "no",
        },
        {
          id: "R_UP",
          label: "Rate up",
          type: "rating",
          gate: false,
          value: 5,
          reason: "high",
        },
        {
          id: "R_NA1",
          label: "Rate na1",
          type: "rating",
          gate: false,
          value: 4,
          reason: "ok",
        },
        {
          id: "R_NA2",
          label: "Rate na2",
          type: "rating",
          gate: false,
          value: null,
          reason: "na",
        },
        {
          id: "N_UP",
          label: "Num up",
          type: "number",
          gate: false,
          direction: "higher_is_better",
          unit: "pts",
          value: 15,
          reason: "better",
        },
        {
          id: "N_NA1",
          label: "Num na1",
          type: "number",
          gate: false,
          direction: "lower_is_better",
          value: 3,
          reason: "ok",
        },
        {
          id: "N_NA2",
          label: "Num na2",
          type: "number",
          gate: false,
          direction: "lower_is_better",
          value: null,
          reason: "na",
        },
      ],
      vector: {
        B_DROP: null,
        B_NA: false,
        R_UP: 5,
        R_NA1: 4,
        R_NA2: null,
        N_UP: 15,
        N_NA1: 3,
        N_NA2: null,
      },
    };
    const diff = computeCompareManifest(
      {
        kind: "score",
        title: "b",
        entry: "score.json",
        dir: "/b",
        cid: VALID_CID,
        data: baseScore,
        files: new Map(),
      },
      [
        {
          kind: "score",
          title: "c",
          entry: "score.json",
          dir: "/c",
          cid: VALID_CID_2,
          data: candScore,
          files: new Map(),
        },
      ],
    );
    const dims = diff.candidates[0]!.dimensionDiffs;
    expect(dims.find((d) => d.id === "B_DROP")?.regressed).toBe(true);
    expect(dims.find((d) => d.id === "B_DROP")?.transition).toBe("PASS->N/A");
    expect(dims.find((d) => d.id === "B_NA")?.transition).toBe("N/A->FAIL");
    expect(dims.find((d) => d.id === "R_UP")?.improved).toBe(true);
    expect(dims.find((d) => d.id === "R_UP")?.transition).toBe("2->5 (+3)");
    expect(dims.find((d) => d.id === "R_NA1")?.transition).toBe("N/A->4 (N/A)");
    expect(dims.find((d) => d.id === "R_NA2")?.transition).toBe("4->N/A (N/A)");
    expect(dims.find((d) => d.id === "N_UP")?.improved).toBe(true);
    expect(dims.find((d) => d.id === "N_NA1")?.transition).toBe("N/A->3 (N/A)");
    expect(dims.find((d) => d.id === "N_NA2")?.transition).toBe("5->N/A (N/A)");

    // 2. doctor: node <24.14, unparseable node, no pin pass, non-default DOCKER_CONTEXT, readPinnedNodeVersion at root
    const okCmd: DoctorCommandRunner = () => ({
      status: 0,
      stdout: "ok",
      stderr: "",
    });
    const lowNode = runDoctor({
      adapter: "mock",
      nodeVersion: "24.13.0",
      expectedNodeVersion: "26.15.1",
      runCommand: okCmd,
      env: {},
    });
    expect(lowNode.checks.find((c) => c.id === "node.version")?.status).toBe(
      "fail",
    );
    const badNode = runDoctor({
      adapter: "mock",
      nodeVersion: "not-a-semver",
      expectedNodeVersion: "",
      runCommand: okCmd,
      env: {},
    });
    expect(badNode.checks.find((c) => c.id === "node.version")?.status).toBe(
      "fail",
    );
    const noPinOk = runDoctor({
      adapter: "mock",
      nodeVersion: "26.15.1",
      expectedNodeVersion: "",
      runCommand: okCmd,
      env: {},
    });
    expect(noPinOk.checks.find((c) => c.id === "node.version")?.status).toBe(
      "pass",
    );
    const badCtx = runDoctor({
      adapter: "mock",
      nodeVersion: "26.15.1",
      expectedNodeVersion: "26.15.1",
      runCommand: okCmd,
      env: { DOCKER_CONTEXT: "remote-box" },
    });
    expect(badCtx.checks.find((c) => c.id === "docker.local")?.status).toBe(
      "fail",
    );
    expect(readPinnedNodeVersion(resolve("/"))).toBeNull();

    // 3. cli: unknown flags & missing required flags
    const sink = { stdout: () => {}, stderr: () => {} };
    expect(await runCli(["doctor", "--bogus"], sink)).toBe(2);
    expect(await runCli(["run", "--bogus"], sink)).toBe(2);
    expect(await runCli(["run", "--image", "/only-image"], sink)).toBe(2);
    expect(await runCli(["score", "--bogus"], sink)).toBe(2);
    expect(await runCli(["compare", "--bogus"], sink)).toBe(2);

    // 4. score/report: buildReviewPacket without optional summaries + renderScoreReportMarkdown with empty commands/replies
    const emptyPacket = buildReviewPacket(baseScore, {});
    expect(emptyPacket.transcriptSummary).toBeUndefined();
    expect(emptyPacket.ledgerSummary).toBeUndefined();
    const emptyTsPacket = buildReviewPacket(baseScore, {
      transcriptSummary: { eventCount: 0, commands: [], finalReplies: [] },
      ledgerSummary: [],
    });
    const mdEmpty = renderScoreReportMarkdown(baseScore, emptyTsPacket);
    expect(mdEmpty).toContain("## Review Evidence");
    expect(mdEmpty).not.toContain("### Commands");
    expect(mdEmpty).not.toContain("### Final Replies");

    // report.ts: null telemetry value + ledgerSummary-only reviewPacket
    const nullTelScore: ScoreManifest = {
      ...baseScore,
      telemetry: { ...baseScore.telemetry, customNull: null },
    };
    const ledgerOnlyPacket: ReviewPacket = {
      schema: "ipab-eval/review-packet@1",
      verdict: "PASS",
      summary: {
        hardGatesPassed: 1,
        hardGatesTotal: 1,
        dimensionsPassed: 1,
        dimensionsTotal: 1,
      },
      provenance: {
        runCid: VALID_CID,
        graderCid: VALID_CID_2,
        imageCid: VALID_CID,
        imageDigest: "sha256:abc",
        scenarioCid: VALID_CID,
        overlayCids: [],
        adapter: "mock",
      },
      hardGates: baseScore.hardGates,
      dimensions: baseScore.dimensions,
      vector: baseScore.vector,
      telemetry: baseScore.telemetry,
      notes: [],
      ledgerSummary: ["seq=1 work_item.created item 1"],
    };
    const mdLedger = renderScoreReportMarkdown(nullTelScore, ledgerOnlyPacket);
    expect(mdLedger).toContain("| `customNull` | N/A |");
    expect(mdLedger).toContain("## Review Evidence");
    expect(mdLedger).toContain("### Ledger Summary");

    // pack.ts: missing report.md & review-packet.json -> fallback "" / "{}"
    const packWork = await makeTempDir("pack-branches");
    const noReportDir = join(packWork, "score-no-report");
    await writeBundleFiles(
      noReportDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Score",
            description: "Score without report or review packet",
            entry: "score.json",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(baseScore, null, 2)],
      ]),
    );

    const packedNoReport = await executeCompare({
      baselineDir: noReportDir,
      candidateDirs: [noReportDir],
      outDir: join(packWork, "out-ok"),
    });
    expect(packedNoReport.cid).toMatch(/^bafy/);
    const packedHtml = await readFile(
      join(packedNoReport.dir, "index.html"),
      "utf8",
    );
    expect(packedHtml).toContain("ipab-eval-data");

    const badFileDir = join(packWork, "score-bad-file");
    await writeBundleFiles(
      badFileDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Score",
            description: "Score with unexpected file",
            entry: "score.json",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(baseScore, null, 2)],
        ["extra.txt", "unexpected"],
      ]),
    );
    await expect(
      executeCompare({
        baselineDir: badFileDir,
        candidateDirs: [noReportDir],
        outDir: join(packWork, "out-bad-file"),
      }),
    ).rejects.toThrow(/unexpected file/i);

    const badPacketDir = join(packWork, "score-bad-packet");
    await writeBundleFiles(
      badPacketDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Score",
            description: "Score with invalid review packet",
            entry: "score.json",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(baseScore, null, 2)],
        ["review-packet.json", "{}"],
      ]),
    );
    await expect(
      executeCompare({
        baselineDir: badPacketDir,
        candidateDirs: [noReportDir],
        outDir: join(packWork, "out-bad-packet"),
      }),
    ).rejects.toThrow(/invalid review-packet\.json/i);
  });

  it("covers mock/copilot container lifecycle failures and bundle loader edge cases", async () => {
    const work = await makeTempDir("lifecycle-branches");
    const imgDir = join(work, "img");
    const scenDir = join(work, "scen");
    await writeBundleFiles(
      imgDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "img",
            entry: BUNDLE_ENTRIES.image,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image)],
        [
          "image.json",
          JSON.stringify({
            schema: "ipab-eval/image@1",
            name: "img",
            dockerfile: "Dockerfile",
            context: ".",
            platform: "linux/amd64",
          } satisfies ImageManifest),
        ],
        ["Dockerfile", "FROM scratch\n"],
        [".DS_Store", "ignored"],
      ]),
    );
    await writeBundleFiles(
      scenDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "scen",
            entry: BUNDLE_ENTRIES.scenario,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.scenario),
        ],
        [
          "scenario.json",
          JSON.stringify({
            schema: "ipab-eval/scenario@1",
            name: "scen",
            description: "scen",
            setupScript: "setup.mjs",
            workspaceDir: "/work/repo",
            trialDir: "/work/trial",
            network: "none",
            timeoutSec: 60,
            turnTimeoutSec: 30,
            turns: [{ id: "t1", prompt: "hi", timeoutSec: 5 }],
            snapshotPaths: ["repo"],
          } satisfies ScenarioManifest),
        ],
        ["setup.mjs", "export default 1;\n"],
        ["mock.mjs", "export default 1;\n"],
      ]),
    );

    // bundle.ts: loadBundle without schema, invalid JSON, invalid metadata
    const loadedNoSchema = await loadBundle(imgDir, "image");
    expect(loadedNoSchema.data.name).toBe("img");
    const loadedScen = await loadBundle(scenDir, "scenario");

    const badJsonDir = join(work, "bad-json");
    await mkdir(badJsonDir, { recursive: true });
    await writeFile(
      join(badJsonDir, ".bundle.yaml"),
      formatBundleManifestYaml({ title: "bad", entry: BUNDLE_ENTRIES.image }),
      "utf8",
    );
    await writeFile(
      join(badJsonDir, ".bundle-type.yaml"),
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "utf8",
    );
    await writeFile(join(badJsonDir, "image.json"), "{broken", "utf8");
    await expect(loadBundle(badJsonDir, "image")).rejects.toThrow(
      /Invalid JSON/i,
    );

    const badMetaDir = join(work, "bad-meta");
    await mkdir(badMetaDir, { recursive: true });
    await writeFile(join(badMetaDir, ".bundle.yaml"), "title: bad\n", "utf8");
    await writeFile(
      join(badMetaDir, ".bundle-type.yaml"),
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.image),
      "utf8",
    );
    await writeFile(join(badMetaDir, "image.json"), "{}", "utf8");
    await expect(loadBundle(badMetaDir, "image")).rejects.toThrow(
      /Invalid bundle metadata/i,
    );

    const imageInspectOk = JSON.stringify([
      {
        Id: "sha256:1111111111111111",
        RepoDigests: [],
        Config: {
          Labels: { "org.ipab.eval.image_cid": loadedNoSchema.cid },
        },
      },
    ]);

    const mkLifecycleExec = (
      failAt: "create" | "start" | "setup" | "turn-exit",
      withStream = true,
    ): DockerCommandExecutor => {
      const base: DockerCommandExecutor = {
        exec(args) {
          if (args[0] === "image" && args[1] === "inspect") {
            return {
              status: 0,
              stdout: imageInspectOk,
              stderr: "",
              timedOut: false,
            };
          }
          if (args[0] === "create") {
            return failAt === "create"
              ? { status: 1, stdout: "create err", stderr: "", timedOut: false }
              : { status: 0, stdout: "cid\n", stderr: "", timedOut: false };
          }
          if (args[0] === "start") {
            return failAt === "start"
              ? { status: 1, stdout: "start err", stderr: "", timedOut: false }
              : { status: 0, stdout: "", stderr: "", timedOut: false };
          }
          if (args[0] === "exec") {
            const joined = args.join(" ");
            if (joined.includes("setup.mjs")) {
              return failAt === "setup"
                ? {
                    status: 2,
                    stdout: "setup boom",
                    stderr: "",
                    timedOut: false,
                  }
                : { status: 0, stdout: "", stderr: "", timedOut: false };
            }
            if (
              failAt === "turn-exit" &&
              (joined.includes("mock.mjs") || joined.includes("copilot"))
            ) {
              return {
                status: 3,
                stdout: "",
                stderr: "turn fail",
                timedOut: false,
              };
            }
            return { status: 0, stdout: "", stderr: "", timedOut: false };
          }
          if (args[0] === "inspect") {
            return {
              status: 1,
              stdout: "",
              stderr: "No such object",
              timedOut: false,
            };
          }
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        },
        execBytes() {
          return {
            status: 1,
            stdout: new Uint8Array(),
            stderr: "cp fail",
            timedOut: false,
          };
        },
      };
      if (withStream) {
        base.execStream = (_args, opts) => {
          opts.onLine("not-valid-json");
          return Promise.resolve({
            status: 3,
            stderr: "stream fail",
            timedOut: false,
            stoppedEarly: false,
          });
        };
      }
      return base;
    };

    const runInput = {
      runId: "run-lc",
      image: loadedNoSchema,
      overlays: [],
      scenario: loadedScen,
      workDir: join(work, "w"),
      env: { GITHUB_TOKEN: "ghp_dummyTokenForLifecycleTest12345" },
      secrets: ["ghp_dummyTokenForLifecycleTest12345"],
    };

    // Mock adapter: create fail, start fail, setup fail, turn non-zero exit
    await expect(
      new MockAdapter({ executor: mkLifecycleExec("create") }).execute(
        runInput,
      ),
    ).rejects.toThrow(/Failed to create offline mock container/i);
    await expect(
      new MockAdapter({ executor: mkLifecycleExec("start") }).execute(runInput),
    ).rejects.toThrow(/Failed to start offline mock container/i);
    const mockSetupFail = await new MockAdapter({
      executor: mkLifecycleExec("setup"),
    }).execute(runInput);
    expect(mockSetupFail.status).toBe("failed");
    expect(mockSetupFail.exitCode).not.toBe(0);
    const mockTurnFail = await new MockAdapter({
      executor: mkLifecycleExec("turn-exit"),
    }).execute(runInput);
    expect(mockTurnFail.status).toBe("failed");
    expect(mockTurnFail.exitCode).not.toBe(0);

    // Copilot adapter: create fail, setup fail, non-stream fallback turn fail
    await expect(
      new CopilotAdapter({ executor: mkLifecycleExec("create") }).execute(
        runInput,
      ),
    ).rejects.toThrow(/Failed to create sandbox container/i);
    const copSetupFail = await new CopilotAdapter({
      executor: mkLifecycleExec("setup"),
    }).execute(runInput);
    expect(copSetupFail.status).toBe("failed");
    expect(copSetupFail.exitCode).not.toBe(0);
    const copNoStreamFail = await new CopilotAdapter({
      executor: mkLifecycleExec("turn-exit", false),
    }).execute(runInput);
    expect(copNoStreamFail.status).toBe("failed");
    expect(copNoStreamFail.exitCode).not.toBe(0);

    // driver.ts: executeRun with copilot adapter, doctorCommandRunner, doctorNodeVersion
    const okDoctorRunner: DoctorCommandRunner = (cmd, args) => {
      if (cmd === "docker" && args[0] === "--version") {
        return { status: 0, stdout: "Docker version 27.0.0\n", stderr: "" };
      }
      if (cmd === "docker" && args[0] === "info") {
        return { status: 0, stdout: "linux\n", stderr: "" };
      }
      if (cmd === "docker" && args[0] === "version") {
        return { status: 0, stdout: "linux\n", stderr: "" };
      }
      if (cmd === "docker" && args[0] === "context") {
        return { status: 0, stdout: "default\n", stderr: "" };
      }
      return { status: 0, stdout: "ok\n", stderr: "" };
    };
    await expect(
      executeRun({
        imageDir: imgDir,
        overlayDirs: [],
        scenarioDir: scenDir,
        adapter: "copilot",
        outDir: join(work, "driver-copilot-out"),
        env: { GH_TOKEN: "ghp_driverTestToken1234567890" },
        doctorCommandRunner: okDoctorRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor: mkLifecycleExec("create"),
      }),
    ).rejects.toThrow(/Failed to create sandbox container/i);
  });

  it("covers opener validation guards and grader timeout/output limits", async () => {
    const work = await makeTempDir("opener-grader-guards");
    const expectedSchemaCid = (
      await encodeSchema({ contentType: BUNDLE_CONTENT_TYPES.compare })
    ).cid.toString();
    const mkStream = (text: string): ReadableStream<Uint8Array> =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
    const mkCtx = (
      bundle: {
        cid: string;
        schemaCid: string;
        entry: string;
        title?: string;
      },
      fileBody = "{}",
    ) => ({
      inspectBundle: () => Promise.resolve(bundle),
      readFile: () => Promise.resolve(mkStream(fileBody)),
    });

    await expect(
      openCompareBundle(
        mkCtx({
          cid: VALID_CID,
          schemaCid: expectedSchemaCid,
          entry: BUNDLE_ENTRIES.compare,
        }),
        "   ",
      ),
    ).rejects.toThrow(/Compare Bundle CID is required/i);

    await expect(
      openCompareBundle(
        mkCtx({
          cid: VALID_CID_2,
          schemaCid: expectedSchemaCid,
          entry: BUNDLE_ENTRIES.compare,
        }),
        VALID_CID,
      ),
    ).rejects.toThrow(/Bundle CID mismatch/i);

    await expect(
      openCompareBundle(
        mkCtx({
          cid: VALID_CID,
          schemaCid: VALID_CID_2,
          entry: BUNDLE_ENTRIES.compare,
        }),
        VALID_CID,
      ),
    ).rejects.toThrow(/Unsupported bundle schema CID/i);

    await expect(
      openCompareBundle(
        mkCtx({
          cid: VALID_CID,
          schemaCid: expectedSchemaCid,
          entry: "other.html",
        }),
        VALID_CID,
      ),
    ).rejects.toThrow(/Unsupported compare bundle entry/i);

    await expect(
      openCompareBundle(
        mkCtx(
          {
            cid: VALID_CID,
            schemaCid: expectedSchemaCid,
            entry: BUNDLE_ENTRIES.compare,
          },
          "x".repeat(64),
        ),
        VALID_CID,
        { maxFileBytes: 16, baseDir: join(work, "open-out") },
      ),
    ).rejects.toThrow(/exceeds maximum size/i);

    // Grader timeout branch in score/host.ts
    const runDir = join(work, "run-snap");
    await writeBundleFiles(
      runDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "run",
            entry: BUNDLE_ENTRIES.run,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run)],
        [
          "run.json",
          JSON.stringify({
            schema: "ipab-eval/run@1",
            runId: "r-timeout",
            adapter: "mock",
            status: "completed",
            exitCode: 0,
            startedAt: "2026-01-01T00:00:00.000Z",
            finishedAt: "2026-01-01T00:00:01.000Z",
            durationMs: 1000,
            imageDigest: "sha256:0000000000000000",
            digestKind: "local-image-id",
            captureComplete: true,
            cleanupVerified: true,
            image: { cid: VALID_CID, name: "img" },
            overlays: [],
            scenario: { cid: VALID_CID_2, name: "scen" },
            redactionCount: 0,
            completedTurns: 1,
            snapshotPaths: ["repo"],
            telemetry: {
              turns_total: 1,
              tool_calls_total: 0,
              tool_calls_failed: 0,
              input_tokens: 0,
              output_tokens: 0,
              cache_read_tokens: 0,
              billing_units: 0,
              wall_clock_minutes: 0.02,
            },
            appliedOverlays: [],
          } satisfies RunManifest),
        ],
        ["transcript.jsonl", ""],
      ]),
    );

    const slowGraderDir = join(work, "slow-grader");
    await writeBundleFiles(
      slowGraderDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "slow",
            entry: BUNDLE_ENTRIES.grader,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
        ],
        [
          "grader.json",
          JSON.stringify({
            schema: "ipab-eval/grader@1",
            name: "slow",
            version: "1.0.0",
            description: "slow grader",
            entrypoint: "grade.mjs",
            timeoutSec: 1,
            dimensions: [
              {
                id: "D1",
                label: "D1",
                type: "boolean",
                gate: true,
                nullable: false,
              },
            ],
          } satisfies GraderManifest),
        ],
        [
          "grade.mjs",
          "export async function grade() { await new Promise((r) => setTimeout(r, 5000)); return {}; }\n",
        ],
      ]),
    );

    await expect(
      executeScore({
        runDir,
        graderDir: slowGraderDir,
        outDir: join(work, "slow-score-out"),
        timeoutMs: 200,
      }),
    ).rejects.toThrow(/exceeded timeout/i);

    // Non-directory and missing bundle directory guards
    const notADir = join(work, "not-a-dir.txt");
    await writeFile(notADir, "plain", "utf8");
    await expect(
      executeScore({
        runDir: notADir,
        graderDir: slowGraderDir,
        outDir: join(work, "non-dir-out"),
      }),
    ).rejects.toThrow(/non-directory/i);
    await expect(
      executeScore({
        runDir: join(work, "missing-run-dir"),
        graderDir: slowGraderDir,
        outDir: join(work, "missing-dir-out"),
      }),
    ).rejects.toThrow(/not found/i);

    // Malformed grader output guard
    const badOutGraderDir = join(work, "bad-out-grader");
    await writeBundleFiles(
      badOutGraderDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Bad Output Grader",
            entry: BUNDLE_ENTRIES.grader,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
        ],
        [
          "grader.json",
          JSON.stringify({
            schema: "ipab-eval/grader@1",
            name: "bad-out",
            version: "1.0.0",
            description: "bad output grader",
            entrypoint: "grade.mjs",
            timeoutSec: 30,
            dimensions: [
              {
                id: "D1",
                label: "D1",
                type: "boolean",
                gate: true,
                nullable: false,
              },
            ],
          } satisfies GraderManifest),
        ],
        ["grade.mjs", "export function grade() { return 'not-an-object'; }\n"],
      ]),
    );
    await expect(
      executeScore({
        runDir,
        graderDir: badOutGraderDir,
        outDir: join(work, "bad-out-score"),
      }),
    ).rejects.toThrow();

    // Compare pack guards: unexpected file and invalid review-packet.json in Score bundle
    const validScore: ScoreManifest = {
      schema: "ipab-eval/score@1",
      verdict: "PASS",
      hardGatesPassed: true,
      gatePassCount: 1,
      gateTotalCount: 1,
      dimensionPassCount: 1,
      dimensionTotalCount: 1,
      run: {
        runId: "r-guard",
        cid: VALID_CID,
        adapter: "mock",
        imageDigest: "sha256:0123456789abcdef",
        digestKind: "local-image-id",
      },
      grader: { name: "g1", cid: VALID_CID_2 },
      image: { name: "img", cid: VALID_CID },
      scenario: { name: "scn", cid: VALID_CID_2 },
      overlays: [],
      vector: { D1: true },
      hardGates: [{ id: "G1", label: "G1", passed: true, reason: "ok" }],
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
      telemetry: {},
      notes: [],
    };
    const scoreUnexpectedDir = join(work, "score-unexpected");
    await writeBundleFiles(
      scoreUnexpectedDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Score Unexpected",
            entry: BUNDLE_ENTRIES.score,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(validScore)],
        ["report.md", "# Report\n"],
        ["extra.txt", "unexpected"],
      ]),
    );
    const scoreCleanDir = join(work, "score-clean");
    await writeBundleFiles(
      scoreCleanDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Score Clean",
            entry: BUNDLE_ENTRIES.score,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(validScore)],
        ["report.md", "# Report\n"],
      ]),
    );
    await expect(
      executeCompare({
        baselineDir: scoreUnexpectedDir,
        candidateDirs: [scoreCleanDir],
        outDir: join(work, "cmp-unexpected"),
      }),
    ).rejects.toThrow(/unexpected file/i);

    const scoreBadReviewDir = join(work, "score-bad-review");
    await writeBundleFiles(
      scoreBadReviewDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Score Bad Review",
            entry: BUNDLE_ENTRIES.score,
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.score)],
        ["score.json", JSON.stringify(validScore)],
        ["report.md", "# Report\n"],
        ["review-packet.json", "{not-json"],
      ]),
    );
    await expect(
      executeCompare({
        baselineDir: scoreCleanDir,
        candidateDirs: [scoreBadReviewDir],
        outDir: join(work, "cmp-bad-review"),
      }),
    ).rejects.toThrow(/invalid review-packet\.json/i);

    // loadBundle guard: missing .bundle.yaml
    const noManifestDir = join(work, "no-manifest");
    await mkdir(noManifestDir, { recursive: true });
    await writeFile(join(noManifestDir, "dummy.txt"), "x", "utf8");
    await expect(loadBundle(noManifestDir, "score")).rejects.toThrow();

    // parseTarArchive edge cases: PAX path, ustar prefix, symlink/dir skip, unsafe path, bad octal
    function buildTarBlock(
      name: string,
      typeFlag: string,
      body: Uint8Array,
      opts?: { prefix?: string; sizeOverride?: string },
    ): Uint8Array {
      const paddedBodyLen = Math.ceil(body.length / 512) * 512;
      const out = new Uint8Array(512 + paddedBodyLen);
      out.set(Buffer.from(name, "utf8").subarray(0, 100), 0);
      out.set(Buffer.from("0000644\0", "ascii"), 100);
      const sizeStr =
        opts?.sizeOverride ?? `${body.length.toString(8).padStart(11, "0")}\0`;
      out.set(Buffer.from(sizeStr, "ascii").subarray(0, 12), 124);
      out[156] = typeFlag.charCodeAt(0);
      out.set(Buffer.from("ustar\0", "ascii"), 257);
      if (opts?.prefix) {
        out.set(Buffer.from(opts.prefix, "utf8").subarray(0, 155), 345);
      }
      out.set(body, 512);
      return out;
    }

    const paxPayload = Buffer.from("12 mtime=10\n22 path=pax/hello.txt\n");
    const paxEntry = buildTarBlock("PaxHeader/x", "x", paxPayload);
    const paxFile = buildTarBlock("ignored.txt", "0", Buffer.from("pax-body"));
    const prefFile = buildTarBlock("leaf.txt", "0", Buffer.from("pref-body"), {
      prefix: "nested/dir",
    });
    const dirEntry = buildTarBlock("nested/", "5", new Uint8Array(0));
    const symEntry = buildTarBlock("link", "2", new Uint8Array(0));
    const eof = new Uint8Array(1024);
    const combined = Buffer.concat([
      paxEntry,
      paxFile,
      prefFile,
      dirEntry,
      symEntry,
      eof,
    ]);
    const parsed = parseTarArchive(combined);
    expect(Buffer.from(parsed.get("pax/hello.txt") ?? []).toString()).toBe(
      "pax-body",
    );
    expect(
      Buffer.from(parsed.get("nested/dir/leaf.txt") ?? []).toString(),
    ).toBe("pref-body");
    expect(parsed.has("link")).toBe(false);

    expect(() =>
      parseTarArchive(
        Buffer.concat([
          buildTarBlock("../escape.txt", "0", Buffer.from("x")),
          eof,
        ]),
      ),
    ).toThrow(/unsafe tar path/i);
    expect(() =>
      parseTarArchive(
        Buffer.concat([
          buildTarBlock("bad.txt", "0", new Uint8Array(0), {
            sizeOverride: "zzzzzzzzzzz\0",
          }),
          eof,
        ]),
      ),
    ).toThrow(/invalid tar entry size/i);

    const pmoCid = await computePmoFileCid(join(noManifestDir, "dummy.txt"));
    expect(pmoCid).toMatch(/^baf/);

    // collectEnvSecrets & StreamingRedactor edge cases
    const collected = collectEnvSecrets({
      SHORT_TOKEN: "1234",
      NORMAL_VAR: "ignored-value-123456",
      MY_API_KEY: "sec+ret/value=123456",
    });
    expect(collected).toContain("sec+ret/value=123456");
    expect(collected).toContain(encodeURIComponent("sec+ret/value=123456"));

    const streamRed = new StreamRedactor(["super-secret-value-9999"]);
    expect(streamRed.flush()).toBe("");
    const out1 = streamRed.push(
      "a".repeat(120) + "super-secret-value-9999" + "b".repeat(120),
    );
    const out2 = streamRed.flush();
    expect(out1 + out2).toContain("[REDACTED]");
    expect(out1 + out2).not.toContain("super-secret-value-9999");
    expect(streamRed.redactionCount).toBeGreaterThan(0);

    const shortStreamRed = new StreamRedactor(["s".repeat(120)]);
    const shortOut =
      shortStreamRed.push("s".repeat(120) + "tail") + shortStreamRed.flush();
    expect(shortOut).toContain("[REDACTED]");

    // loadBundle rejects symlinks inside bundles
    const symBundle = join(work, "sym-bundle");
    await mkdir(symBundle, { recursive: true });
    await writeFile(join(symBundle, ".bundle.yaml"), "name: x\n", "utf8");
    try {
      await symlink(
        join(noManifestDir, "dummy.txt"),
        join(symBundle, "link.txt"),
      );
      await expect(loadBundle(symBundle, "score")).rejects.toThrow(/symlink/i);
    } catch {
      // Symlink creation may require privilege on some Windows hosts; skip gracefully.
    }

    // executeScore rejects excessive grader stderr
    const stderrGraderDir = join(work, "stderr-grader");
    await writeBundleFiles(
      stderrGraderDir,
      new Map<string, Uint8Array | string>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            title: "Stderr Grader",
            entry: BUNDLE_ENTRIES.grader,
          }),
        ],
        [
          ".bundle-type.yaml",
          formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.grader),
        ],
        [
          "grader.json",
          JSON.stringify({
            schema: "ipab-eval/grader@1",
            name: "stderr-grader",
            version: "1.0.0",
            description: "stderr grader",
            entrypoint: "grade.mjs",
            timeoutSec: 30,
            dimensions: [
              {
                id: "D1",
                label: "D1",
                type: "boolean",
                gate: true,
                nullable: false,
              },
            ],
          } satisfies GraderManifest),
        ],
        [
          "grade.mjs",
          `export async function grade() { process.stderr.write("e".repeat(3 * 1024 * 1024)); return { hardGates: {}, dimensions: {}, telemetry: {} }; }\n`,
        ],
      ]),
    );
    await expect(
      executeScore({
        runDir,
        graderDir: stderrGraderDir,
        outDir: join(work, "stderr-score-out"),
      }),
    ).rejects.toThrow(/stderr exceeded/i);

    const wrapLoaded = (cid: string, data: ScoreManifest) => ({
      kind: "score" as const,
      dir: work,
      cid,
      title: "score",
      entry: BUNDLE_ENTRIES.score,
      files: new Map<string, Uint8Array>(),
      data,
    });

    // computeCompareManifest hardGate asymmetry (baseline-only and candidate-only gates)
    const asymBase: ScoreManifest = {
      ...validScore,
      hardGates: [
        { id: "G1", label: "G1", passed: true, reason: "ok" },
        { id: "G_BASE_ONLY", label: "Base Only", passed: true, reason: "ok" },
      ],
    };
    const asymCand: ScoreManifest = {
      ...validScore,
      hardGates: [
        { id: "G1", label: "G1", passed: true, reason: "ok" },
        { id: "G_CAND_ONLY", label: "Cand Only", passed: false, reason: "bad" },
      ],
    };
    const asymDiff = computeCompareManifest(wrapLoaded(VALID_CID, asymBase), [
      wrapLoaded(VALID_CID_2, asymCand),
    ]);
    expect(asymDiff.candidates[0]?.hardGateDiffs.map((g) => g.id)).toEqual([
      "G1",
      "G_BASE_ONLY",
      "G_CAND_ONLY",
    ]);

    // computeCompareManifest dimension asymmetry (baseline-only & candidate-only dims, and rating null)
    const ratingNullBase: ScoreManifest = {
      ...validScore,
      dimensions: [
        {
          id: "R1",
          label: "R1",
          type: "rating",
          gate: false,
          value: null,
          reason: "na",
        },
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
    };
    const ratingNullCand: ScoreManifest = {
      ...validScore,
      dimensions: [
        {
          id: "R1",
          label: "R1",
          type: "rating",
          gate: false,
          value: 4,
          reason: "good",
        },
        {
          id: "D1",
          label: "D1",
          type: "boolean",
          gate: true,
          value: null,
          reason: "na",
        },
      ],
    };
    const ratingNullDiff = computeCompareManifest(
      wrapLoaded(VALID_CID, ratingNullBase),
      [wrapLoaded(VALID_CID_2, ratingNullCand)],
    );
    expect(ratingNullDiff.candidates[0]?.dimensionDiffs[0]?.delta).toBeNull();
    expect(ratingNullDiff.candidates[0]?.dimensionDiffs[1]?.transition).toBe(
      "PASS->N/A",
    );

    // DimensionResultSchema dimension value type guards
    expect(
      DimensionResultSchema.safeParse({
        id: "D1",
        label: "D1",
        type: "boolean",
        gate: true,
        value: 4,
        passed: true,
        reason: "bad",
      }).success,
    ).toBe(false);
    expect(
      DimensionResultSchema.safeParse({
        id: "R1",
        label: "R1",
        type: "rating",
        gate: false,
        value: 6,
        reason: "bad",
      }).success,
    ).toBe(false);
    expect(
      DimensionResultSchema.safeParse({
        id: "N1",
        label: "N1",
        type: "number",
        gate: false,
        value: true,
        reason: "bad",
      }).success,
    ).toBe(false);

    // executeRun preflight failure branch with custom doctorCommandRunner & doctorNodeVersion
    await expect(
      executeRun({
        imageDir: join(work, "unused-img"),
        scenarioDir: join(work, "unused-scn"),
        overlayDirs: [],
        outDir: join(work, "preflight-fail-out"),
        adapter: "copilot",
        env: {},
        doctorNodeVersion: "v20.0.0",
        doctorCommandRunner: () => ({
          status: 1,
          stdout: "",
          stderr: "no docker",
        }),
      }),
    ).rejects.toThrow(/Preflight failed/i);
  });
});
