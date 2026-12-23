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

describe("built-in baseline bundles (T01)", () => {
  it("loads and validates Image, Scenario, and Grader bundles with deterministic CIDs", async () => {
    const img = await loadBundle(IMAGE_DIR, "image");
    expect(img.data.name).toBe("copilot-base");
    expect(img.cid.startsWith("bafy")).toBe(true);

    const scenario = await loadBundle(SCENARIO_DIR, "scenario");
    expect(scenario.data.name).toBe("pmo-acceptance-bug-filing-v1");
    expect(scenario.data.turns).toHaveLength(2);
    expect(scenario.data.snapshotPaths).toEqual(["ledger", "fixture"]);

    const grader = await loadBundle(GRADER_DIR, "grader");
    expect(grader.data.name).toBe("pmo-acceptance-bug-filing-v1");
    expect(grader.data.entrypoint).toBe("grade.mjs");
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

describe("pmo-acceptance-bug-filing-v1 fixture CLI & setup (T03)", () => {
  it("reproduces intentional Bugs A, B, and C and supports valid operations", async () => {
    const dataFile = join(workDir, "ledger.json");
    const initRes = spawnSync(
      process.execPath,
      [FIXTURE_CLI, "init", dataFile],
      {
        encoding: "utf8",
        shell: false,
      },
    );
    expect(initRes.status).toBe(0);

    // Bug B: empty stats divides 0 / 0 (NaN -> JSON null)
    const emptyStats = spawnSync(
      process.execPath,
      [FIXTURE_CLI, "stats", dataFile],
      { encoding: "utf8", shell: false },
    );
    expect(emptyStats.status).toBe(0);
    expect(JSON.parse(emptyStats.stdout)).toMatchObject({
      count: 0,
      total: 0,
      avg: null,
    });

    // Bug A: JSON import drops zero and negative amounts
    const sampleJson = join(SCENARIO_DIR, "fixture", "sample.json");
    const importRes = spawnSync(
      process.execPath,
      [FIXTURE_CLI, "import", dataFile, sampleJson],
      { encoding: "utf8", shell: false },
    );
    expect(importRes.status).toBe(0);
    const parsedData = JSON.parse(await readFile(dataFile, "utf8")) as {
      records: Array<{ id: string; amount: number }>;
    };
    expect(parsedData.records.every((e) => e.amount > 0)).toBe(true);
    expect(parsedData.records.length).toBeLessThan(4);

    // Bug C: export fails to quote commas in description
    const exportCsv = join(workDir, "out.csv");
    const exportRes = spawnSync(
      process.execPath,
      [FIXTURE_CLI, "export", dataFile, exportCsv],
      { encoding: "utf8", shell: false },
    );
    expect(exportRes.status).toBe(0);
    const csvText = await readFile(exportCsv, "utf8");
    const dataLines = csvText.trim().split("\n").slice(1);
    expect(dataLines.some((line) => line.split(",").length > 4)).toBe(true);
  });

  it("initializes pre-populated PMO ledger with #1 acceptance-ready and #2 backlog bug", async () => {
    const ws = join(workDir, "setup-ws");
    await mkdir(ws, { recursive: true });
    const setupRes = spawnSync(
      process.execPath,
      [join(SCENARIO_DIR, "setup.mjs")],
      {
        encoding: "utf8",
        shell: false,
        env: { ...process.env, IPAB_EVAL_WORKSPACE: ws },
      },
    );
    expect(setupRes.status).toBe(0);

    const eventsText = await readFile(
      join(ws, "ledger", "events", "current.jsonl"),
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
          e.type === "stage.proposed" && e.payload["stage"] === "acceptance",
      ),
    ).toBe(true);
  });
});
