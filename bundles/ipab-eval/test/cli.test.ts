import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import {
  EXIT_OK,
  EXIT_PREFLIGHT,
  EXIT_REGRESSION,
  EXIT_USAGE,
} from "../src/errors.js";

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
    },
  };
}

describe("CLI end-to-end commands and exit codes (T01, T04, T13, T16, T17, T23)", () => {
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
  });

  it("runs doctor with mock (exit 0) and copilot without auth (exit 3)", async () => {
    const mockRes = captureIo();
    const mockCode = await runCli(["doctor", "--adapter", "mock", "--json"], {
      ...mockRes.io,
      env: {},
      doctorCommandRunner: () => ({ status: 1, stdout: "", stderr: "down" }),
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
        r1.io,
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
        r2.io,
      ),
    ).toBe(EXIT_OK);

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
});
