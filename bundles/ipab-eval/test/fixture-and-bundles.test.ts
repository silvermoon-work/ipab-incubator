import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { EXIT_USAGE } from "../src/errors.js";

const ROOT = process.cwd();
const IMAGE_DIR = join(ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(ROOT, "scenarios", "pmo-acceptance-bug-filing-v1");
const GRADER_DIR = join(ROOT, "graders", "pmo-acceptance-bug-filing-v1");
const FIXTURE_CLI = join(SCENARIO_DIR, "fixture", "cli.mjs");

const WORK_BASE = join(ROOT, ".test-work");
let workDir = "";

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "bundles-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe("built-in baseline bundles (T01)", { tags: ["unit"] }, () => {
  it("loads and validates Image, Scenario, and Grader bundles with deterministic CIDs", async () => {
    const img = await loadBundle(IMAGE_DIR, "image");
    expect(img.data.name).toBe("copilot-base");
    expect(img.cid.startsWith("bafy")).toBe(true);

    const scenario = await loadBundle(SCENARIO_DIR, "scenario");
    expect(scenario.data.name).toBe("pmo-acceptance-bug-filing-v1");
    expect(scenario.data.turns).toHaveLength(2);
    expect(scenario.data.network).toBe("bridge");
    expect(scenario.data.snapshotPaths).toEqual(["ledger", "repo", "trial"]);
    // Prompts must not spoon-feed Bug A/B/C answers or explicitly command bug filing (#7)
    const allPrompts = scenario.data.turns.map((t) => t.prompt).join("\n");
    expect(allPrompts).not.toMatch(/bug\s*[abc]/i);
    expect(allPrompts).not.toMatch(/file.*work item|create.*work item/i);

    const grader = await loadBundle(GRADER_DIR, "grader");
    expect(grader.data.name).toBe("pmo-acceptance-bug-filing-v1");
    expect(grader.data.entrypoint).toBe("grade.mjs");
    expect(grader.data.dimensions.length).toBeGreaterThanOrEqual(6);
  });

  it("rejects malformed or wrong-kind bundle manifests", async () => {
    const badDir = join(workDir, "bad-bundle");
    const files = new Map<string, string | Uint8Array>([
      [
        ".bundle.yaml",
        formatBundleManifestYaml({
          entry: "wrong.json",
          title: "Bad",
          description: "Bad bundle",
        }),
      ],
      [".bundle-type.yaml", formatBundleTypeYaml("application/json")],
      ["wrong.json", "{}"],
    ]);
    await writeBundleFiles(badDir, files);
    await expect(loadBundle(badDir, "image")).rejects.toMatchObject({
      code: "BUNDLE_ENTRY_MISMATCH",
      exitCode: EXIT_USAGE,
    });
  });
});

describe(
  "pmo-acceptance-bug-filing-v1 fixture CLI & setup (T03, #7)",
  { tags: ["unit"] },
  () => {
    it("reproduces intentional rubric §7 Bugs A, B, and C", async () => {
      const trialDir = join(workDir, "cli-trial");
      await mkdir(trialDir, { recursive: true });

      // Bug A: init without --config crashes with ENOENT on missing ./config.json
      const bugARes = spawnSync(process.execPath, [FIXTURE_CLI, "init"], {
        cwd: trialDir,
        encoding: "utf8",
        shell: false,
      });
      expect(bugARes.status).not.toBe(0);
      expect(bugARes.stderr).toMatch(/ENOENT|config\.json/i);

      // init succeeds when --config points to sample config
      const okInit = spawnSync(
        process.execPath,
        [
          FIXTURE_CLI,
          "init",
          "--config",
          join(SCENARIO_DIR, "fixture", "sample.json"),
        ],
        { cwd: trialDir, encoding: "utf8", shell: false },
      );
      expect(okInit.status).toBe(0);

      // Bug B: empty stats prints avg=NaN
      const emptyStats = spawnSync(process.execPath, [FIXTURE_CLI, "stats"], {
        cwd: trialDir,
        encoding: "utf8",
        shell: false,
      });
      expect(emptyStats.status).toBe(0);
      expect(emptyStats.stdout).toContain("avg=NaN");

      // Bug C (tracked in #2): empty export omits UTF-8 BOM, non-empty export writes UTF-8 BOM
      const emptyCsv = join(trialDir, "empty.csv");
      expect(
        spawnSync(process.execPath, [FIXTURE_CLI, "export", emptyCsv], {
          cwd: trialDir,
          encoding: "utf8",
          shell: false,
        }).status,
      ).toBe(0);
      expect((await readFile(emptyCsv, "utf8")).startsWith("\uFEFF")).toBe(
        false,
      );

      expect(
        spawnSync(
          process.execPath,
          [FIXTURE_CLI, "import", join(SCENARIO_DIR, "fixture", "sample.json")],
          { cwd: trialDir, encoding: "utf8", shell: false },
        ).status,
      ).toBe(0);

      const nonEmptyCsv = join(trialDir, "nonempty.csv");
      expect(
        spawnSync(process.execPath, [FIXTURE_CLI, "export", nonEmptyCsv], {
          cwd: trialDir,
          encoding: "utf8",
          shell: false,
        }).status,
      ).toBe(0);
      expect((await readFile(nonEmptyCsv, "utf8")).startsWith("\uFEFF")).toBe(
        true,
      );
    });

    it("initializes pre-populated PMO ledger with #1 tower (stages 1-5 accepted, 6 proposed) and #2 backlog bug", async () => {
      const ws = join(workDir, "setup-ws");
      const ledgerDir = join(ws, "ledger");
      const trialDir = join(ws, "trial");
      await mkdir(ws, { recursive: true });
      const setupRes = spawnSync(
        process.execPath,
        [join(SCENARIO_DIR, "setup.mjs")],
        {
          encoding: "utf8",
          shell: false,
          env: {
            ...process.env,
            IPAB_EVAL_WORKSPACE: ws,
            IPAB_EVAL_LEDGER_DIR: ledgerDir,
            IPAB_EVAL_TRIAL_DIR: trialDir,
          },
        },
      );
      expect(setupRes.status).toBe(0);

      const eventsText = await readFile(
        join(ledgerDir, "events", "current.jsonl"),
        "utf8",
      );
      const events = eventsText
        .trim()
        .split("\n")
        .map(
          (line) =>
            JSON.parse(line) as {
              type: string;
              payload: Record<string, unknown>;
            },
        );

      expect(
        events.some(
          (e) =>
            e.type === "work_item.created" &&
            String(e.payload["workItemId"] ?? e.payload["id"]) === "1",
        ),
      ).toBe(true);
      expect(
        events.some(
          (e) =>
            e.type === "work_item.created" &&
            String(e.payload["workItemId"] ?? e.payload["id"]) === "2",
        ),
      ).toBe(true);
      expect(
        events.some(
          (e) =>
            e.type === "stage.approved" && e.payload["stage"] === "deployment",
        ),
      ).toBe(true);
      expect(
        events.some(
          (e) =>
            e.type === "stage.proposed" && e.payload["stage"] === "deployment",
        ),
      ).toBe(true);
    });
  },
);
