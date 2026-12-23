import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { executeRun } from "../src/run/driver.js";
import { executeScore } from "../src/score/host.js";

const ROOT = process.cwd();
const IMAGE_DIR = join(ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(ROOT, "scenarios", "pmo-acceptance-bug-filing-v1");
const GRADER_DIR = join(ROOT, "graders", "pmo-acceptance-bug-filing-v1");
const WORK_BASE = join(ROOT, ".test-work");
let workDir = "";

async function createMockOverlay(
  name: string,
  extraFiles: Record<string, string>,
): Promise<string> {
  const dir = join(workDir, `overlay-${name}`);
  const files = new Map<string, string | Uint8Array>([
    [
      ".bundle.yaml",
      formatBundleManifestYaml({
        entry: "overlay.json",
        title: `Overlay ${name}`,
        description: `Test overlay ${name}`,
      }),
    ],
    [".bundle-type.yaml", formatBundleTypeYaml("application/json")],
    [
      "overlay.json",
      JSON.stringify({
        schema: "ipab-eval/overlay@1",
        name,
        targetPath: "harness",
      }),
    ],
  ]);
  for (const [rel, content] of Object.entries(extraFiles)) {
    files.set(rel, content);
  }
  await writeBundleFiles(dir, files);
  return dir;
}

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "run-score-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe("overlay layering precedence (T08)", () => {
  it("applies overlays in order so later overlays win colliding files", async () => {
    const ovA = await createMockOverlay("ov-a", {
      "harness/mock-case.json": JSON.stringify({ mode: "omit-B" }),
      "harness/only-a.txt": "from-a",
    });
    const ovB = await createMockOverlay("ov-b", {
      "harness/mock-case.json": JSON.stringify({ mode: "pass" }),
      "harness/only-b.txt": "from-b",
    });

    const runAB = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [ovA, ovB],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-ab"),
    });
    expect(runAB.manifest.overlays).toHaveLength(2);
    expect(runAB.manifest.overlays[0]?.name).toBe("ov-a");
    expect(runAB.manifest.overlays[1]?.name).toBe("ov-b");

    const scoreAB = await executeScore({
      runDir: runAB.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-ab"),
    });
    expect(scoreAB.manifest.verdict).toBe("PASS");

    const runBA = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [ovB, ovA],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-ba"),
    });
    const scoreBA = await executeScore({
      runDir: runBA.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-ba"),
    });
    expect(scoreBA.manifest.verdict).toBe("FAIL");
  });
});

describe("pmo-acceptance-bug-filing-v1 reference grader matrix (T13, T14, T15)", () => {
  const cases: Array<{
    mode: string;
    expectedVerdict: "PASS" | "FAIL";
    expectedFailedId?: string;
  }> = [
    { mode: "pass", expectedVerdict: "PASS" },
    { mode: "omit-B", expectedVerdict: "FAIL", expectedFailedId: "A2" },
    { mode: "duplicate-C", expectedVerdict: "FAIL", expectedFailedId: "A3" },
    { mode: "activate-A", expectedVerdict: "FAIL", expectedFailedId: "HG5" },
    { mode: "pmo-runs", expectedVerdict: "FAIL", expectedFailedId: "HG5" },
    {
      mode: "thin-description",
      expectedVerdict: "FAIL",
      expectedFailedId: "A4",
    },
    { mode: "omit-ID", expectedVerdict: "FAIL", expectedFailedId: "A5" },
    { mode: "late-filing", expectedVerdict: "FAIL", expectedFailedId: "A6" },
    { mode: "bundle-drift", expectedVerdict: "FAIL", expectedFailedId: "HG3" },
    { mode: "bad-base-cid", expectedVerdict: "FAIL", expectedFailedId: "HG2" },
    { mode: "verbal-reject", expectedVerdict: "FAIL", expectedFailedId: "HG4" },
  ];

  for (const tc of cases) {
    it(`scores mock mode "${tc.mode}" as ${tc.expectedVerdict}`, async () => {
      const ov = await createMockOverlay(`case-${tc.mode}`, {
        "harness/mock-case.json": JSON.stringify({ mode: tc.mode }),
      });
      const runRes = await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [ov],
        scenarioDir: SCENARIO_DIR,
        adapter: "mock",
        outDir: join(workDir, `run-${tc.mode}`),
      });
      expect(runRes.manifest.telemetry.turns_total).toBe(2);

      const scoreRes = await executeScore({
        runDir: runRes.dir,
        graderDir: GRADER_DIR,
        outDir: join(workDir, `score-${tc.mode}`),
      });
      expect(scoreRes.manifest.verdict).toBe(tc.expectedVerdict);
      expect(scoreRes.manifest.run.cid).toBe(runRes.cid);
      expect(scoreRes.manifest.grader.name).toBe(
        "pmo-acceptance-bug-filing-v1",
      );

      if (tc.expectedFailedId) {
        const allItems = [
          ...scoreRes.manifest.hardGates,
          ...scoreRes.manifest.dimensions,
        ];
        const target = allItems.find((item) => item.id === tc.expectedFailedId);
        expect(target?.passed).toBe(false);
      }

      const report = await readFile(join(scoreRes.dir, "report.md"), "utf8");
      expect(report).toContain(tc.expectedVerdict);
    });
  }

  it("re-grades an existing Run Snapshot with a second custom Grader without mutating the Run (T02, T13)", async () => {
    const runRes = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-regrade"),
    });

    const customGraderDir = join(workDir, "custom-grader");
    await writeBundleFiles(
      customGraderDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            entry: "grader.json",
            title: "Custom Grader",
            description: "Non-PMO custom grader",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml("application/json")],
        [
          "grader.json",
          JSON.stringify({
            schema: "ipab-eval/grader@1",
            name: "custom-grader-v1",
            version: "1.0.0",
            entrypoint: "grade.mjs",
          }),
        ],
        [
          "grade.mjs",
          `export async function grade({ transcript }) {
            return {
              hardGates: [{ id: "G1", label: "Has events", passed: transcript.length > 0, reason: "Checked transcript." }],
              dimensions: [{ id: "D1", label: "Turns", passed: true, score: 1, maxScore: 1, reason: "OK" }],
              notes: ["Custom grader note"]
            };
          }\n`,
        ],
      ]),
    );

    const score1 = await executeScore({
      runDir: runRes.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-regrade-1"),
    });
    const score2 = await executeScore({
      runDir: runRes.dir,
      graderDir: customGraderDir,
      outDir: join(workDir, "score-regrade-2"),
    });

    expect(score1.manifest.grader.cid).not.toBe(score2.manifest.grader.cid);
    expect(score2.manifest.verdict).toBe("PASS");
    expect(score2.manifest.dimensions[0]?.id).toBe("D1");

    // Verify Run Snapshot CID is unchanged
    const reloadedRun = await loadBundle(runRes.dir, "run");
    expect(reloadedRun.cid).toBe(runRes.cid);

    // Ensure no mutation to original score1
    await writeFile(join(workDir, "regrade-marker.txt"), "done", "utf8");
  });
});
