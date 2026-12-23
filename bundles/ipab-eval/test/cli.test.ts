import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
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
      expect(allDoctor.out.join("\n")).toContain('"adapter": "all"');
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

      const mockRes = captureIo();
      const mockCode = await runCli(["doctor", "--adapter", "mock", "--json"], {
        ...mockRes.io,
        env: {},
        doctorCommandRunner: okDoctorCommandRunner,
      });
      expect(mockCode).toBe(EXIT_OK);
      expect(JSON.parse(mockRes.out.join("\n"))).toMatchObject({ ok: true });

      const copRes = captureIo();
      const copCode = await runCli(["doctor", "--adapter", "copilot"], {
        ...copRes.io,
        env: {},
        doctorCommandRunner: () => ({ status: 1, stdout: "", stderr: "down" }),
      });
      expect(copCode).toBe(EXIT_PREFLIGHT);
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
