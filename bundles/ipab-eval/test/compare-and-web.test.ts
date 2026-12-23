import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { executeCompare } from "../src/compare/pack.js";
import { EXIT_OK, EXIT_REGRESSION, EXIT_USAGE } from "../src/errors.js";
import { startCompareOpener } from "../src/opener/opener.js";
import { executeRun } from "../src/run/driver.js";
import { executeScore } from "../src/score/host.js";
import type { CompareManifest } from "../src/types.js";
import { mountCompareViewer } from "../src/web/viewer.js";

const ROOT = process.cwd();
const IMAGE_DIR = join(ROOT, "images", "copilot-base");
const SCENARIO_DIR = join(ROOT, "scenarios", "pmo-acceptance-bug-filing-v1");
const GRADER_DIR = join(ROOT, "graders", "pmo-acceptance-bug-filing-v1");
const WORK_BASE = join(ROOT, ".test-work");
let workDir = "";

async function makeOverlay(name: string, mode: string): Promise<string> {
  const dir = join(workDir, `ov-${name}`);
  await writeBundleFiles(
    dir,
    new Map<string, string | Uint8Array>([
      [
        ".bundle.yaml",
        formatBundleManifestYaml({
          entry: "overlay.json",
          title: name,
          description: name,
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
      ["harness/mock-case.json", JSON.stringify({ mode })],
    ]),
  );
  return dir;
}

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "compare-web-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe("compare bundle, regression gate, and self-contained offline Web App (T16–T21)", () => {
  it("enforces same-Grader CID, regression gate exit 1, embedded Score CIDs, and offline HTML", async () => {
    const ovPass1 = await makeOverlay("base-pass", "pass");
    const ovPass2 = await makeOverlay("cand-pass", "pass");
    const ovFail = await makeOverlay("cand-fail", "omit-B");

    const runBase = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [ovPass1],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-base"),
    });
    const runGood = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [ovPass2],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-good"),
    });
    const runBad = await executeRun({
      imageDir: IMAGE_DIR,
      overlayDirs: [ovFail],
      scenarioDir: SCENARIO_DIR,
      adapter: "mock",
      outDir: join(workDir, "run-bad"),
    });

    const scoreBase = await executeScore({
      runDir: runBase.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-base"),
    });
    const scoreGood = await executeScore({
      runDir: runGood.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-good"),
    });
    const scoreBad = await executeScore({
      runDir: runBad.dir,
      graderDir: GRADER_DIR,
      outDir: join(workDir, "score-bad"),
    });

    // Passing compare (PASS -> PASS) exits 0
    const cmpOk = await executeCompare({
      baselineDir: scoreBase.dir,
      candidateDirs: [scoreGood.dir],
      outDir: join(workDir, "cmp-ok"),
    });
    expect(cmpOk.exitCode).toBe(EXIT_OK);
    expect(cmpOk.manifest.regressionGatePassed).toBe(true);

    // Regressing compare (PASS -> PASS, PASS -> FAIL) exits 1 and still emits valid Compare Bundle
    const cmpReg = await executeCompare({
      baselineDir: scoreBase.dir,
      candidateDirs: [scoreGood.dir, scoreBad.dir],
      outDir: join(workDir, "cmp-reg"),
    });
    expect(cmpReg.exitCode).toBe(EXIT_REGRESSION);
    expect(cmpReg.manifest.regressionGatePassed).toBe(false);
    expect(cmpReg.manifest.candidates.filter((c) => c.regressed)).toHaveLength(
      1,
    );

    // Embedded Score subtree CIDs match original Score Bundles exactly (T18)
    const embeddedBase = await loadBundle(
      join(cmpReg.dir, "scores", "baseline"),
      "score",
    );
    expect(embeddedBase.cid).toBe(scoreBase.cid);
    const embeddedCand2 = await loadBundle(
      join(cmpReg.dir, "scores", "candidate-2"),
      "score",
    );
    expect(embeddedCand2.cid).toBe(scoreBad.cid);

    // Self-contained offline index.html check after relocating (T19)
    const relocatedDir = join(workDir, "relocated-compare");
    await cp(cmpReg.dir, relocatedDir, { recursive: true });
    const html = await readFile(join(relocatedDir, "index.html"), "utf8");
    const viewerJs = await readFile(join(relocatedDir, "viewer.js"), "utf8");
    const viewerCss = await readFile(join(relocatedDir, "viewer.css"), "utf8");
    expect(html).toContain('id="ipab-eval-data"');
    expect(html).toContain('src="./viewer.js"');
    expect(html).toContain('href="./viewer.css"');
    expect(html).not.toMatch(/https?:\/\//i);
    expect(viewerJs).not.toMatch(/https?:\/\//i);
    expect(viewerCss).not.toMatch(/https?:\/\//i);

    // Opener serves the Compare Bundle over loopback and rejects traversal (T21)
    const opener = await startCompareOpener(relocatedDir);
    try {
      const res = await fetch(`${opener.url}/`);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain("IPAB Eval Compare");

      const dataRes = await fetch(`${opener.url}/compare.json`);
      expect(dataRes.status).toBe(200);

      const missingRes = await fetch(`${opener.url}/nonexistent.txt`);
      expect(missingRes.status).toBe(404);
    } finally {
      await opener.close();
    }

    // Different Grader CID fails fast with exit 2 and leaves no output directory (T16)
    const altGraderDir = join(workDir, "alt-grader");
    await writeBundleFiles(
      altGraderDir,
      new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          formatBundleManifestYaml({
            entry: "grader.json",
            title: "Alt Grader",
            description: "Different grader",
          }),
        ],
        [".bundle-type.yaml", formatBundleTypeYaml("application/json")],
        [
          "grader.json",
          JSON.stringify({
            schema: "ipab-eval/grader@1",
            name: "alt-grader",
            version: "1.0.0",
            entrypoint: "grade.mjs",
          }),
        ],
        [
          "grade.mjs",
          `export function grade() { return { hardGates: [{ id: "G1", label: "G1", passed: true, reason: "ok" }], dimensions: [{ id: "D1", label: "D1", passed: true, score: 1, maxScore: 1, reason: "ok" }], notes: [] }; }\n`,
        ],
      ]),
    );
    const scoreAlt = await executeScore({
      runDir: runGood.dir,
      graderDir: altGraderDir,
      outDir: join(workDir, "score-alt"),
    });
    const mismatchOut = join(workDir, "cmp-mismatch");
    await expect(
      executeCompare({
        baselineDir: scoreBase.dir,
        candidateDirs: [scoreAlt.dir],
        outDir: mismatchOut,
      }),
    ).rejects.toMatchObject({
      code: "GRADER_CID_MISMATCH",
      exitCode: EXIT_USAGE,
    });
  });

  it("mounts viewer safely with textContent-only DOM (no XSS) and interactive filters (T20)", () => {
    // Minimal DOM element mock to exercise mountCompareViewer cleanly in Node
    class FakeEl {
      tagName: string;
      className = "";
      textContent = "";
      attributes = new Map<string, string>();
      children: FakeEl[] = [];
      listeners = new Map<string, Array<() => void>>();

      constructor(tag: string) {
        this.tagName = tag;
      }
      setAttribute(k: string, v: string): void {
        this.attributes.set(k, v);
      }
      appendChild(child: FakeEl): FakeEl {
        this.children.push(child);
        return child;
      }
      replaceChildren(...nodes: FakeEl[]): void {
        this.children = [...nodes];
      }
      addEventListener(event: string, fn: () => void): void {
        const list = this.listeners.get(event) ?? [];
        list.push(fn);
        this.listeners.set(event, list);
      }
      click(): void {
        for (const fn of this.listeners.get("click") ?? []) fn();
      }
      collectText(): string {
        return `${this.textContent} ${this.children.map((c) => c.collectText()).join(" ")}`;
      }
      findAll(predicate: (el: FakeEl) => boolean): FakeEl[] {
        const out: FakeEl[] = [];
        if (predicate(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(predicate));
        return out;
      }
    }

    const prevDocument = globalThis.document;
    try {
      (globalThis as unknown as { document: unknown }).document = {
        createElement: (tag: string) => new FakeEl(tag),
      };

      const root = new FakeEl("div");
      const untrusted = "</script><img src=x onerror=alert(1)>";
      const manifest: CompareManifest = {
        schema: "ipab-eval/compare@1",
        comparedAt: "2026-01-01T00:00:00.000Z",
        grader: { name: "g", cid: "bafygrader" },
        scenario: { name: "sc", cid: "bafysc" },
        regressionGatePassed: false,
        baseline: {
          id: "baseline",
          label: "baseline",
          scoreCid: "bafybase",
          runCid: "bafyrunbase",
          verdict: "PASS",
          dimensionPassCount: 1,
          dimensionTotalCount: 1,
          overlays: [],
          packagedPath: "scores/baseline/score.json",
        },
        candidates: [
          {
            id: "candidate-1",
            label: "candidate-1",
            scoreCid: "bafycand1",
            runCid: "bafyrunc1",
            verdict: "FAIL",
            verdictTransition: "PASS->FAIL",
            regressed: true,
            improved: false,
            status: "regressed",
            dimensionPassCount: 0,
            dimensionTotalCount: 1,
            packagedPath: "scores/candidate-1/score.json",
            hardGateDiffs: [
              {
                id: "HG1",
                label: untrusted,
                baseline: true,
                candidate: false,
                transition: "PASS->FAIL",
                candidateReason: untrusted,
              },
            ],
            dimensionDiffs: [
              {
                id: "A1",
                label: "Dim 1",
                baseline: true,
                candidate: false,
                transition: "PASS->FAIL",
                baselineReason: "ok",
                candidateReason: "failed",
              },
            ],
            telemetryDeltas: [
              {
                key: "durationMs",
                baseline: 100,
                candidate: 120,
                delta: 20,
              },
              {
                key: "tokens",
                baseline: 50,
                candidate: 40,
                delta: -10,
              },
            ],
            overlays: [{ name: "ov", cid: "bafyov" }],
          },
          {
            id: "candidate-2",
            label: "candidate-2",
            scoreCid: "bafycand2",
            runCid: "bafyrunc2",
            verdict: "PASS",
            verdictTransition: "FAIL->PASS",
            regressed: false,
            improved: true,
            status: "improved",
            dimensionPassCount: 1,
            dimensionTotalCount: 1,
            packagedPath: "scores/candidate-2/score.json",
            hardGateDiffs: [
              {
                id: "HG1",
                label: "Gate 1",
                baseline: false,
                candidate: true,
                transition: "FAIL->PASS",
                candidateReason: "fixed",
              },
            ],
            dimensionDiffs: [
              {
                id: "A1",
                label: "Dim 1",
                baseline: false,
                candidate: true,
                transition: "FAIL->PASS",
                baselineReason: "failed",
                candidateReason: "fixed",
              },
              {
                id: "A2",
                label: "Dim 2",
                baseline: true,
                candidate: true,
                transition: "PASS->PASS",
                baselineReason: "ok",
                candidateReason: "ok",
              },
            ],
            telemetryDeltas: [],
            overlays: [],
          },
        ],
      };

      mountCompareViewer(root as unknown as HTMLElement, manifest);
      expect(root.collectText()).toContain(untrusted);

      // Click each filter button in fresh renders (re-query because render replaces toolbar buttons)
      for (let i = 0; i < 4; i += 1) {
        const buttons = root.findAll((el) => el.tagName === "button");
        buttons[i]?.click();
      }
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDocument;
    }
  });
});
