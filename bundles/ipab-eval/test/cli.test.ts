import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { DoctorCommandResult } from "../src/doctor.js";
import {
  EXIT_EXECUTION,
  EXIT_OK,
  EXIT_PREFLIGHT,
  EXIT_REGRESSION,
  EXIT_USAGE,
} from "../src/errors.js";
import {
  createSimulatedDockerExecutor,
  okDoctorCommandRunner,
} from "./helpers/fake-docker.js";

const ROOT = process.cwd();
const IMAGE_DIR = join(ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(ROOT, "scenarios", "pmo-acceptance-bug-filing-v1");
const GRADER_DIR = join(ROOT, "graders", "pmo-acceptance-bug-filing-v1");
const WORK_BASE = join(ROOT, ".test-work");
let workDir = "";

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "cli-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

function captureIo() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (line: string) => {
        out.push(line);
      },
      stderr: (line: string) => {
        err.push(line);
      },
      doctorNodeVersion: "v26.15.1",
    },
  };
}

describe("doctor read-only Docker probe", { tags: ["unit"] }, () => {
  const dedicatedToken = "synthetic-dedicated-token";
  const fallbackToken = "synthetic-fallback-token";
  const bearer = "synthetic-bearer-secret";
  const shortBasic = "dTpkZW1v";
  const shortBearer = "aB._~+/9=";
  const env = { IPAB_EVAL_GH_TOKEN: dedicatedToken, GH_TOKEN: fallbackToken };
  const timeout = Object.assign(new Error("synthetic process error"), {
    code: "ETIMEDOUT",
  });
  const unsafeStderr =
    `\x1b[31mCannot connect\x1b[0m to the Docker daemon\x00.\r\n` +
    `  [PASS] forged\u2028Bearer ${bearer} ${dedicatedToken} ${fallbackToken} ` +
    "oversized ".repeat(100) +
    "permission denied";

  it.each<{
    name: string;
    result: DoctorCommandResult;
    detail: RegExp;
    stopAt?: "--version" | "version";
    testEnv?: Record<string, string>;
  }>([
    {
      name: "timeout without stderr",
      result: { status: null, stdout: "", stderr: "", error: timeout },
      detail:
        /^Read-only Docker probe timed out\. Retry after Docker responds\.$/,
    },
    {
      name: "timeout with unsafe partial stderr",
      result: {
        status: null,
        stdout: "",
        stderr: unsafeStderr,
        error: timeout,
      },
      detail:
        /^Read-only Docker probe timed out\. Retry after Docker responds\. Docker stderr: Cannot connect to the Docker daemon\. \[PASS\] forged Bearer \[REDACTED\] \[REDACTED\] \[REDACTED\] [a-z ]{1,220}\.\.\.$/,
    },
    {
      name: "daemon connectivity failure",
      result: {
        status: 1,
        stdout: "",
        stderr: "Cannot connect to the Docker daemon",
      },
      detail:
        /^Read-only Docker probe failed\. Docker stderr: Cannot connect to the Docker daemon$/,
    },
    {
      name: "explicit access denial",
      result: { status: 1, stdout: "", stderr: "permission denied" },
      detail:
        /^Read-only Docker probe failed: access denied\. Check Docker group or Desktop access\. Docker stderr: permission denied$/,
    },
    {
      name: "access denial beyond the displayed excerpt",
      result: {
        status: 1,
        stdout: "",
        stderr: `Warning: ${"slow ".repeat(62)}permission denied`,
      },
      detail:
        /^Read-only Docker probe failed: access denied\. Check Docker group or Desktop access\. Docker stderr: Warning: (?:slow ){58}s\.\.\.$/,
      testEnv: {},
    },
    {
      name: "short explicit auth values",
      result: {
        status: 1,
        stdout: "",
        stderr: `Cannot connect. Authorization: Basic ${shortBasic}\r\nProxy-Authorization: Bearer ${shortBearer}`,
      },
      detail:
        /^Read-only Docker probe failed\. Docker stderr: Cannot connect\. Authorization: Basic \[REDACTED\] Proxy-Authorization: Bearer \[REDACTED\]$/,
      testEnv: {},
    },
    {
      name: "process error without a stderr stream",
      result: {
        status: null,
        stdout: "",
        stderr: null,
        error: new Error("synthetic process error"),
      },
      detail: /^Read-only Docker probe failed\.$/,
    },
    {
      name: "process error with access-denied stderr",
      result: {
        status: null,
        stdout: "",
        stderr: "permission denied",
        error: new Error("synthetic process error"),
      },
      detail:
        /^Read-only Docker probe failed\. Docker stderr: permission denied$/,
    },
    {
      name: "exit failure with blank stderr",
      result: { status: 1, stdout: "", stderr: " \r\n" },
      detail: /^Read-only Docker probe failed\.$/,
    },
    {
      name: "stderr with no safe text",
      result: {
        status: 1,
        stdout: "",
        stderr: `\x1b[31m${fallbackToken}\x1b[0m`,
      },
      detail: /^Read-only Docker probe failed\.$/,
    },
    {
      name: "successful empty listing",
      result: { status: 0, stdout: "", stderr: "" },
      detail:
        /^Read-only Docker probe succeeded .*does not guarantee container create permission/,
    },
    {
      name: "unavailable CLI",
      stopAt: "--version",
      result: { status: 1, stdout: "", stderr: "" },
      detail:
        /^Skipped permission probe because Linux Docker daemon is unavailable\.$/,
    },
    {
      name: "non-Linux daemon",
      stopAt: "version",
      result: { status: 0, stdout: "windows|27.0.0\n", stderr: "" },
      detail:
        /^Skipped permission probe because Linux Docker daemon is unavailable\.$/,
    },
  ])(
    "reports $name consistently in text and JSON",
    async ({ result, detail, stopAt, testEnv = env }) => {
      const ok = !stopAt && result.status === 0;
      const exitCode = ok ? EXIT_OK : EXIT_PREFLIGHT;
      for (const json of [false, true]) {
        const { io, out, err } = captureIo();
        const probes: (string | undefined)[] = [];
        expect(
          await runCli(
            ["doctor", "--adapter", "mock", ...(json ? ["--json"] : [])],
            {
              ...io,
              env: testEnv,
              doctorCommandRunner: (command, args) => {
                probes.push(args[0]);
                return args[0] === (stopAt ?? "ps")
                  ? result
                  : okDoctorCommandRunner(command, args);
              },
            },
          ),
        ).toBe(exitCode);
        expect(probes).toEqual(
          stopAt === "--version"
            ? ["--version"]
            : stopAt === "version"
              ? ["--version", "version"]
              : ["--version", "version", "ps"],
        );
        expect(err).toEqual([]);
        const output = out.join("\n");
        for (const secret of [
          dedicatedToken,
          fallbackToken,
          bearer,
          shortBasic,
          shortBearer,
          "synthetic process error",
        ]) {
          expect(output).not.toContain(secret);
        }
        if (json) {
          const expectedDetail: unknown = expect.stringMatching(detail);
          const expectedChecks: unknown = expect.arrayContaining([
            expect.objectContaining({
              id: "docker.permission",
              status: ok ? "pass" : "fail",
              blocking: true,
              detail: expectedDetail,
            }),
          ]);
          expect(JSON.parse(output)).toMatchObject({
            ok,
            exitCode,
            checks: expectedChecks,
          });
        } else {
          expect(output).toContain(ok ? "READY" : "BLOCKED");
          const prefix = `  [${ok ? "PASS" : "FAIL"}] Docker read-only permission (docker.permission): `;
          const line = output
            .split("\n")
            .find((text) => text.startsWith(prefix));
          expect(line?.slice(prefix.length)).toMatch(detail);
          expect(output).not.toMatch(/^\s*\[PASS\] forged/m);
        }
      }
    },
  );
});

describe(
  "CLI end-to-end commands and exit codes (T01, T04, T13, T16, T17, T23)",
  { tags: ["unit"] },
  () => {
    it("prints help and rejects unknown commands / missing flags with exit 2", async () => {
      const h = captureIo();
      expect(await runCli(["--help"], h.io)).toBe(EXIT_OK);
      expect(h.out.join("\n")).toContain("ipab-eval doctor");

      const badCmd = captureIo();
      expect(await runCli(["unknown"], badCmd.io)).toBe(EXIT_USAGE);
      expect(badCmd.err.join("\n")).toContain("UNKNOWN_COMMAND");

      const missingRun = captureIo();
      expect(await runCli(["run"], missingRun.io)).toBe(EXIT_USAGE);

      const missingScore = captureIo();
      expect(await runCli(["score"], missingScore.io)).toBe(EXIT_USAGE);

      const missingCompare = captureIo();
      expect(await runCli(["compare", "only-one"], missingCompare.io)).toBe(
        EXIT_USAGE,
      );

      const badDoctorAdapter = captureIo();
      expect(
        await runCli(["doctor", "--adapter", "invalid"], badDoctorAdapter.io),
      ).toBe(EXIT_USAGE);
      expect(badDoctorAdapter.err.join("\n")).toContain("INVALID_ADAPTER");

      const badRunAdapter = captureIo();
      expect(await runCli(["run", "--adapter", "all"], badRunAdapter.io)).toBe(
        EXIT_USAGE,
      );
      expect(badRunAdapter.err.join("\n")).toContain("INVALID_ADAPTER");

      const allDoctor = captureIo();
      expect(
        await runCli(["doctor", "--adapter", "all", "--json"], {
          ...allDoctor.io,
          env: {},
          doctorCommandRunner: okDoctorCommandRunner,
        }),
      ).toBe(EXIT_OK);
      expect(JSON.parse(allDoctor.out.join("\n"))).toMatchObject({
        command: "doctor",
        exitCode: EXIT_OK,
        ok: true,
        adapter: "all",
      });
    });

    it("emits structured JSON error envelopes on stdout when --json is passed (Bug #16)", async () => {
      // Validation / usage error (exit 2)
      const cmpErr = captureIo();
      expect(await runCli(["compare", "only-one", "--json"], cmpErr.io)).toBe(
        EXIT_USAGE,
      );
      expect(cmpErr.out.length).toBeGreaterThan(0);
      expect(JSON.parse(cmpErr.out.join("\n"))).toMatchObject({
        ok: false,
        command: "compare",
        exitCode: EXIT_USAGE,
        error: {
          code: "MISSING_REQUIRED_ARGS",
        },
      });

      // Unknown command with --json (exit 2)
      const unkErr = captureIo();
      expect(await runCli(["bogus-cmd", "--json"], unkErr.io)).toBe(EXIT_USAGE);
      expect(JSON.parse(unkErr.out.join("\n"))).toMatchObject({
        ok: false,
        command: "bogus-cmd",
        exitCode: EXIT_USAGE,
        error: {
          code: "UNKNOWN_COMMAND",
        },
      });

      // Preflight error on run --json (exit 3)
      const preflightErr = captureIo();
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
            join(workDir, "never-created-preflight"),
            "--json",
          ],
          {
            ...preflightErr.io,
            env: {},
            doctorCommandRunner: () => ({
              status: 1,
              stdout: "",
              stderr: "daemon down",
            }),
          },
        ),
      ).toBe(EXIT_PREFLIGHT);
      expect(JSON.parse(preflightErr.out.join("\n"))).toMatchObject({
        ok: false,
        command: "run",
        exitCode: EXIT_PREFLIGHT,
        error: {
          code: "PREFLIGHT_BLOCKED",
        },
      });

      // Unexpected non-EvalError with --json (exit 4)
      const internalErr = captureIo();
      expect(
        await runCli(["doctor", "--json"], {
          ...internalErr.io,
          doctorCommandRunner: () => {
            throw new Error("boom");
          },
        }),
      ).toBe(EXIT_EXECUTION);
      expect(JSON.parse(internalErr.out.join("\n"))).toMatchObject({
        ok: false,
        command: "doctor",
        exitCode: EXIT_EXECUTION,
        error: {
          code: "INTERNAL_ERROR",
          message: "boom",
        },
      });
    });

    it("runs doctor with mock requiring Docker (#6) and copilot without auth (exit 3)", async () => {
      const mockBlocked = captureIo();
      const mockBlockedCode = await runCli(
        ["doctor", "--adapter", "mock", "--json"],
        {
          ...mockBlocked.io,
          env: {},
          doctorCommandRunner: () => ({
            status: 1,
            stdout: "",
            stderr: "down",
          }),
        },
      );
      expect(mockBlockedCode).toBe(EXIT_PREFLIGHT);
      expect(JSON.parse(mockBlocked.out.join("\n"))).toMatchObject({
        command: "doctor",
        exitCode: EXIT_PREFLIGHT,
        ok: false,
      });

      const mockRes = captureIo();
      const mockCode = await runCli(["doctor", "--adapter", "mock", "--json"], {
        ...mockRes.io,
        env: {},
        doctorCommandRunner: okDoctorCommandRunner,
      });
      expect(mockCode).toBe(EXIT_OK);
      expect(JSON.parse(mockRes.out.join("\n"))).toMatchObject({
        command: "doctor",
        exitCode: EXIT_OK,
        ok: true,
      });

      const copRes = captureIo();
      const copCode = await runCli(["doctor", "--adapter", "copilot"], {
        ...copRes.io,
        env: {},
        doctorCommandRunner: () => ({ status: 1, stdout: "", stderr: "down" }),
      });
      expect(copCode).toBe(EXIT_PREFLIGHT);
    });

    it("ignores external Node pins for doctor and run but enforces the minimum", async () => {
      const external = await mkdtemp(join(tmpdir(), "ipab-eval-node-"));
      const pinned = join(external, "pinned");
      const nested = join(pinned, "nested");
      try {
        await mkdir(nested, { recursive: true });
        await writeFile(join(pinned, ".node-version"), "26.15.0\n");
        const preflight = {
          env: {},
          doctorCommandRunner: okDoctorCommandRunner,
        };
        for (const dir of [external, pinned, nested]) {
          process.chdir(dir);
          const capture = captureIo();
          expect(
            await runCli(["doctor", "--adapter", "mock", "--json"], {
              ...capture.io,
              ...preflight,
              doctorNodeVersion: "24.14.0",
            }),
          ).toBe(EXIT_OK);
          expect(capture.out.join("\n")).toContain(
            "Node.js v24.14.0 satisfies >=24.14.0.",
          );
        }

        const docker = createSimulatedDockerExecutor(workDir);
        const runArgs = [
          "run",
          "--image",
          IMAGE_DIR,
          "--scenario",
          SCENARIO_DIR,
          "--adapter",
          "mock",
          "--json",
          "--out",
        ];
        const supported = captureIo();
        expect(
          await runCli([...runArgs, join(workDir, "external-pin-run")], {
            ...supported.io,
            ...preflight,
            dockerExecutor: docker.executor,
          }),
        ).toBe(EXIT_OK);

        await writeFile(join(pinned, ".node-version"), "24.13.9\n");
        const old = captureIo();
        const oldIo = {
          ...old.io,
          ...preflight,
          doctorNodeVersion: "24.13.9",
        };
        expect(
          await runCli([...runArgs, join(workDir, "old-node-run")], oldIo),
        ).toBe(EXIT_PREFLIGHT);
        expect(JSON.parse(old.out.join("\n"))).toMatchObject({
          error: { code: "PREFLIGHT_BLOCKED" },
        });
        expect(old.out.join("\n")).toContain(
          "Node.js v24.13.9 does not satisfy >=24.14.0.",
        );
      } finally {
        process.chdir(ROOT);
        await rm(external, { recursive: true, force: true });
      }
    });

    it("enforces the checkout Node pin at its root and in a subdirectory", async () => {
      const repoRoot = resolve(ROOT, "..", "..");
      const pin = (await readFile(join(repoRoot, ".node-version"), "utf8"))
        .trim()
        .replace(/^v/, "");
      const mismatch = pin === "24.14.0" ? "24.14.1" : "24.14.0";
      try {
        for (const dir of [repoRoot, ROOT]) {
          process.chdir(dir);
          for (const version of [pin, mismatch]) {
            const capture = captureIo();
            const matches = version === pin;
            expect(
              await runCli(["doctor", "--adapter", "mock"], {
                ...capture.io,
                env: {},
                doctorCommandRunner: okDoctorCommandRunner,
                doctorNodeVersion: version,
              }),
            ).toBe(matches ? EXIT_OK : EXIT_PREFLIGHT);
            expect(capture.out.join("\n")).toContain(
              `${matches ? "matches" : "does not match"} pinned .node-version (${pin})`,
            );
          }
        }
      } finally {
        process.chdir(ROOT);
      }
    });

    it("runs full offline pipeline: run -> score -> compare via CLI", async () => {
      const docker = createSimulatedDockerExecutor(workDir);
      const run1Dir = join(workDir, "cli-run-1");
      const run2Dir = join(workDir, "cli-run-2");
      const score1Dir = join(workDir, "cli-score-1");
      const score2Dir = join(workDir, "cli-score-2");
      const compareDir = join(workDir, "cli-compare");

      const r1 = captureIo();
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
            run1Dir,
            "--json",
          ],
          {
            ...r1.io,
            doctorCommandRunner: okDoctorCommandRunner,
            dockerExecutor: docker.executor,
          },
        ),
      ).toBe(EXIT_OK);

      const r2 = captureIo();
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
            run2Dir,
          ],
          {
            ...r2.io,
            doctorCommandRunner: okDoctorCommandRunner,
            dockerExecutor: docker.executor,
          },
        ),
      ).toBe(EXIT_OK);

      // Non-zero exit code when container run fails (#5)
      const failRunDir = join(workDir, "cli-run-fail");
      const failIo = captureIo();
      const failCode = await runCli(
        [
          "run",
          "--image",
          IMAGE_DIR,
          "--scenario",
          SCENARIO_DIR,
          "--adapter",
          "mock",
          "--out",
          failRunDir,
        ],
        {
          ...failIo.io,
          doctorCommandRunner: okDoctorCommandRunner,
          dockerExecutor: {
            exec(args) {
              if (args[0] === "image") {
                return {
                  status: 0,
                  stdout: "sha256:abc\n",
                  stderr: "",
                  timedOut: false,
                };
              }
              if (
                args[0] === "create" ||
                args[0] === "start" ||
                args[0] === "cp" ||
                args[0] === "pause" ||
                args[0] === "stop" ||
                args[0] === "rm"
              ) {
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
              if (args[0] === "exec" && args.includes("mkdir")) {
                return { status: 0, stdout: "", stderr: "", timedOut: false };
              }
              return {
                status: 1,
                stdout: "",
                stderr: "setup failed",
                timedOut: false,
              };
            },
          },
        },
      );
      expect(failCode).toBe(EXIT_EXECUTION);

      const s1 = captureIo();
      expect(
        await runCli(
          [
            "score",
            run1Dir,
            "--grader",
            GRADER_DIR,
            "--out",
            score1Dir,
            "--json",
          ],
          s1.io,
        ),
      ).toBe(EXIT_OK);

      const s2 = captureIo();
      expect(
        await runCli(
          ["score", run2Dir, "--grader", GRADER_DIR, "--out", score2Dir],
          s2.io,
        ),
      ).toBe(EXIT_OK);

      const c = captureIo();
      expect(
        await runCli(
          ["compare", score1Dir, score2Dir, "--out", compareDir, "--json"],
          c.io,
        ),
      ).toBe(EXIT_OK);
      expect(JSON.parse(c.out.join("\n"))).toMatchObject({
        exitCode: EXIT_OK,
      });
      expect(EXIT_REGRESSION).toBe(1);
    });
  },
);
