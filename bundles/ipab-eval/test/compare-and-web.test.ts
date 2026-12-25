import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { decodePayloadBytes, encodePayloadBytes } from "@ipab/app-sdk";
import { encodeSchema } from "@ipab/bundle";
import { KernelClient } from "@ipab/kernel-client";
import { JSDOM } from "jsdom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
  writeBundleFiles,
} from "../src/bundle.js";
import { executeCompare, resolveViewerScript } from "../src/compare/pack.js";
import { EXIT_OK, EXIT_REGRESSION, EXIT_USAGE } from "../src/errors.js";
import { createCompareOpenerApp } from "../src/opener/main.js";
import { openCompareBundle } from "../src/opener/opener.js";
import { executeRun } from "../src/run/driver.js";
import { executeScore } from "../src/score/host.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  type CompareManifest,
} from "../src/types.js";
import {
  mountCompareViewer,
  type CompareViewerPayload,
} from "../src/web/viewer.js";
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

it(
  "starts the packed Compare Opener on a real Kernel and rejects a legacy target before opening",
  { tags: ["release-e2e"], timeout: 60_000 },
  async () => {
    const fixture = await mcpFixture();
    try {
      const session = await fixture.startRawSession(
        join(ROOT, "dist", "app.car"),
        ["ipab://local/compare"],
      );
      await expect(
        session.requestJson({ op: "compare.open" }),
      ).rejects.toThrow();
      expect((await session.waitForExit()).process.state).toMatchObject({
        kind: "exited",
        exit: { kind: "code", code: 1 },
      });
    } finally {
      await fixture.close();
    }
  },
);

describe(
  "compare bundle, regression gate, and self-contained offline Web App (T16–T21)",
  { tags: ["unit"] },
  () => {
    it(
      "enforces same-Grader CID, regression gate exit 1, embedded Score CIDs, and offline HTML",
      { timeout: 30_000 },
      async () => {
        const ovPass1 = await makeOverlay("base-pass", "pass");
        const ovPass2 = await makeOverlay("cand-pass", "pass");
        const ovFail = await makeOverlay("cand-fail", "omit-B");

        const dockerExecutor = createSimulatedDockerExecutor(
          join(workDir, "sim-docker"),
        ).executor;
        const runBase = await executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [ovPass1],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "run-base"),
          doctorCommandRunner: okDoctorCommandRunner,
          doctorNodeVersion: "v26.15.1",
          dockerExecutor,
        });
        const runGood = await executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [ovPass2],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "run-good"),
          doctorCommandRunner: okDoctorCommandRunner,
          doctorNodeVersion: "v26.15.1",
          dockerExecutor,
        });
        const runBad = await executeRun({
          imageDir: IMAGE_DIR,
          overlayDirs: [ovFail],
          scenarioDir: SCENARIO_DIR,
          adapter: "mock",
          outDir: join(workDir, "run-bad"),
          doctorCommandRunner: okDoctorCommandRunner,
          doctorNodeVersion: "v26.15.1",
          dockerExecutor,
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
        expect(
          cmpReg.manifest.candidates.filter((c) => c.regressed),
        ).toHaveLength(1);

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
        const viewerJs = await readFile(
          join(relocatedDir, "viewer.js"),
          "utf8",
        );
        const viewerCss = await readFile(
          join(relocatedDir, "viewer.css"),
          "utf8",
        );
        expect(html).toContain('id="ipab-eval-data"');
        expect(html).toContain('src="./viewer.js"');
        expect(html).toContain('href="./viewer.css"');
        expect(html).not.toMatch(/https?:\/\//i);
        expect(viewerJs).not.toMatch(/https?:\/\//i);
        expect(viewerCss).not.toMatch(/https?:\/\//i);

        // Opener verifies CID + schemaCid, materializes offline bundle, and launches browser (T21, #12/#15)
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
        const client = new KernelClient({ stateDir: workDir });
        const inspect = vi.spyOn(client.content, "inspect").mockResolvedValue({
          rootCid: cmpReg.cid,
          cid: cmpReg.cid,
          node: {
            kind: "bundle",
            tid: compareSchemaCid,
            entries: "0",
            manifestCid: cmpReg.cid,
            manifest: {
              title: "Compare",
              description: "",
              type: ".bundle-type.yaml",
              entry: BUNDLE_ENTRIES.compare,
              preview: null,
            },
          },
        });
        vi.spyOn(client, "downloadFile").mockImplementation(
          async ({ target }) => {
            const bytes = await readFile(
              join(relocatedDir, target.path.slice(1)),
            );
            return {
              status: 200,
              rootCid: cmpReg.cid,
              nodeCid: cmpReg.cid,
              etag: cmpReg.cid,
              acceptRanges: "bytes",
              contentLength: bytes.length,
              contentRange: null,
              stream: Readable.from([bytes]),
            };
          },
        );
        const launchBrowser = vi
          .fn<(file: string) => Promise<void>>()
          .mockResolvedValue(undefined);
        const app = createCompareOpenerApp({
          baseDir: join(workDir, "opener-out"),
          launchBrowser,
        });
        const signal = new AbortController().signal;
        const ctx = {
          client,
          signal,
          argv: [cmpReg.cid],
          emit: () => Promise.resolve(),
        };
        const request = (body: object) =>
          encodePayloadBytes(new TextEncoder().encode(JSON.stringify(body)));
        await expect(
          app.request(ctx, request({ op: "compare.open", cid: cmpOk.cid })),
        ).rejects.toThrow();
        expect(inspect).not.toHaveBeenCalled();
        const body = request({ op: "compare.open" });
        const reply = await app.request(ctx, body);
        expect(await app.request(ctx, body)).toEqual(reply);
        expect(inspect).toHaveBeenCalledExactlyOnceWith(
          {
            target: { root: cmpReg.cid, path: "/" },
          },
          { signal },
        );
        const { file } = JSON.parse(
          new TextDecoder().decode(decodePayloadBytes(reply)),
        ) as { file: string };
        expect(launchBrowser).toHaveBeenCalledExactlyOnceWith(file);
        const openedHtml = await readFile(file, "utf8");
        expect(openedHtml).toContain("IPAB Eval Compare");

        // Opener rejects wrong schemaCid (#12)
        await expect(
          openCompareBundle(
            {
              inspectBundle: (cid) =>
                Promise.resolve({
                  cid,
                  schemaCid: "bafywrongschema",
                  entry: BUNDLE_ENTRIES.compare,
                  files: ["compare.json"],
                }),
              readFile: () => Promise.resolve(bytesToStream(new Uint8Array())),
            },
            cmpReg.cid,
          ),
        ).rejects.toThrow(/schema/i);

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
                dimensions: [
                  {
                    id: "D1",
                    label: "Dim 1",
                    type: "boolean",
                    gate: true,
                    regression_gate: true,
                  },
                  {
                    id: "D2",
                    label: "Dim 2",
                    type: "rating",
                    scale: [1, 2, 3, 4, 5],
                    gate: false,
                    regression_gate: false,
                  },
                ],
              }),
            ],
            [
              "grade.mjs",
              `export function grade() { return { hardGates: [{ id: "G1", label: "G1", passed: true, reason: "ok" }], dimensions: [{ id: "D1", label: "Dim 1", type: "boolean", gate: true, passed: true, value: true, reason: "ok" }, { id: "D2", label: "Dim 2", type: "rating", gate: false, passed: true, value: 4, reason: "ok" }], notes: [] }; }\n`,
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
      },
    );

    it("preserves numeric ratings and only gates regression_gate=true dimensions (#10)", async () => {
      const dockerExecutor = createSimulatedDockerExecutor(
        join(workDir, "sim-docker-rating"),
      ).executor;
      const ratingGraderDir = join(workDir, "rating-grader");
      await writeBundleFiles(
        ratingGraderDir,
        new Map<string, string | Uint8Array>([
          [
            ".bundle.yaml",
            formatBundleManifestYaml({
              entry: "grader.json",
              title: "Rating Grader",
              description: "Tests rating preservation and gate-only regression",
            }),
          ],
          [".bundle-type.yaml", formatBundleTypeYaml("application/json")],
          [
            "grader.json",
            JSON.stringify({
              schema: "ipab-eval/grader@1",
              name: "rating-grader",
              version: "1.0.0",
              entrypoint: "grade.mjs",
              dimensions: [
                {
                  id: "B_GATE",
                  label: "Gated boolean",
                  type: "boolean",
                  gate: true,
                  regression_gate: true,
                },
                {
                  id: "R_INFO",
                  label: "Non-gated rating",
                  type: "rating",
                  scale: [1, 2, 3, 4, 5],
                  gate: false,
                  regression_gate: false,
                },
              ],
            }),
          ],
          [
            "grade.mjs",
            `export function grade(input) {
            const isLowInfo = input.run.overlays.some((o) => o.name === "low-info");
            return {
              hardGates: [{ id: "G1", label: "G1", passed: true, reason: "ok" }],
              dimensions: [
                { id: "B_GATE", label: "Gated boolean", type: "boolean", gate: true, passed: true, value: true, reason: "ok" },
                { id: "R_INFO", label: "Non-gated rating", type: "rating", gate: false, passed: !isLowInfo, value: isLowInfo ? 2 : 5, reason: isLowInfo ? "dropped" : "ok" },
              ],
              notes: [],
            };
          }\n`,
          ],
        ]),
      );

      const ovBase = await makeOverlay("high-info", "pass");
      const ovCand = await makeOverlay("low-info", "pass");
      const rBase = await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [ovBase],
        scenarioDir: SCENARIO_DIR,
        adapter: "mock",
        outDir: join(workDir, "run-rating-base"),
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor,
      });
      const rCand = await executeRun({
        imageDir: IMAGE_DIR,
        overlayDirs: [ovCand],
        scenarioDir: SCENARIO_DIR,
        adapter: "mock",
        outDir: join(workDir, "run-rating-cand"),
        doctorCommandRunner: okDoctorCommandRunner,
        doctorNodeVersion: "v26.15.1",
        dockerExecutor,
      });
      const sBase = await executeScore({
        runDir: rBase.dir,
        graderDir: ratingGraderDir,
        outDir: join(workDir, "score-rating-base"),
      });
      const sCand = await executeScore({
        runDir: rCand.dir,
        graderDir: ratingGraderDir,
        outDir: join(workDir, "score-rating-cand"),
      });
      const cmp = await executeCompare({
        baselineDir: sBase.dir,
        candidateDirs: [sCand.dir],
        outDir: join(workDir, "cmp-rating"),
      });
      // Non-gated 1-5 rating drop must NOT trip the regression gate (#10)
      expect(cmp.exitCode).toBe(EXIT_OK);
      expect(cmp.manifest.regressionGatePassed).toBe(true);
      const infoDiff = cmp.manifest.candidates[0]?.dimensionDiffs.find(
        (d) => d.id === "R_INFO",
      );
      expect(infoDiff?.type).toBe("rating");
      expect(infoDiff?.gate).toBe(false);
      expect(infoDiff?.baseline).toBe(5);
      expect(infoDiff?.candidate).toBe(2);
      expect(infoDiff?.delta).toBe(-3);
      expect(infoDiff?.transition).toBe("5->2 (-3)");
      expect(infoDiff?.regressed).toBe(false);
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
          grader: { name: "g", cid: "bafygrader" },
          scenario: { name: "sc", cid: "bafysc" },
          regressionGatePassed: false,
          warnings: [
            "candidate-1 uses a different Image CID than baseline (bafyimg2 vs bafyimg1)",
          ],
          baseline: {
            id: "baseline",
            label: "baseline",
            scoreCid: "bafybase",
            runCid: "bafyrunbase",
            adapter: "mock",
            image: { name: "img", cid: "bafyimg1" },
            imageDigest: "sha256:img1",
            scenario: { name: "sc", cid: "bafysc" },
            verdict: "PASS",
            dimensionPassCount: 1,
            dimensionTotalCount: 1,
            overlays: [],
            packagedPath: "scores/baseline/score.json",
            reportPath: "scores/baseline/report.md",
            reviewPacketPath: "scores/baseline/review-packet.json",
          },
          candidates: [
            {
              id: "candidate-1",
              label: "candidate-1",
              scoreCid: "bafycand1",
              runCid: "bafyrunc1",
              adapter: "mock",
              image: { name: "img", cid: "bafyimg2" },
              imageDigest: "sha256:img2",
              scenario: { name: "sc", cid: "bafysc" },
              verdict: "FAIL",
              verdictTransition: "PASS->FAIL",
              regressed: true,
              improved: false,
              status: "regressed",
              dimensionPassCount: 0,
              dimensionTotalCount: 1,
              packagedPath: "scores/candidate-1/score.json",
              reportPath: "scores/candidate-1/report.md",
              reviewPacketPath: "scores/candidate-1/review-packet.json",
              axisDiff: {
                imageChanged: true,
                imageDigestChanged: true,
                scenarioChanged: false,
                adapterChanged: false,
                overlaysChanged: true,
                changedAxes: ["image", "overlays"],
              },
              warnings: ["Image CID changed between baseline and candidate."],
              regressions: ["HG1: PASS->FAIL", "A1: PASS->FAIL"],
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
                  type: "boolean",
                  gate: true,
                  baseline: true,
                  candidate: false,
                  delta: null,
                  transition: "PASS->FAIL",
                  regressed: true,
                  improved: false,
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
                {
                  key: "nullableMetric",
                  baseline: null,
                  candidate: null,
                  delta: null,
                },
              ],
              overlays: [{ name: "ov", cid: "bafyov" }],
            },
            {
              id: "candidate-2",
              label: "candidate-2",
              scoreCid: "bafycand2",
              runCid: "bafyrunc2",
              adapter: "mock",
              image: { name: "img", cid: "bafyimg1" },
              imageDigest: "sha256:img1",
              scenario: { name: "sc", cid: "bafysc" },
              verdict: "PASS",
              verdictTransition: "FAIL->PASS",
              regressed: false,
              improved: true,
              status: "improved",
              dimensionPassCount: 1,
              dimensionTotalCount: 1,
              packagedPath: "scores/candidate-2/score.json",
              reportPath: "scores/candidate-2/report.md",
              reviewPacketPath: "scores/candidate-2/review-packet.json",
              axisDiff: {
                imageChanged: false,
                imageDigestChanged: false,
                scenarioChanged: false,
                adapterChanged: false,
                overlaysChanged: false,
                changedAxes: [],
              },
              warnings: [],
              regressions: [],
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
                  type: "boolean",
                  gate: true,
                  baseline: false,
                  candidate: true,
                  delta: null,
                  transition: "FAIL->PASS",
                  regressed: false,
                  improved: true,
                  baselineReason: "failed",
                  candidateReason: "fixed",
                },
                {
                  id: "A2",
                  label: "Dim 2",
                  type: "rating",
                  gate: false,
                  baseline: 2,
                  candidate: 2,
                  delta: 0,
                  transition: "2->2",
                  regressed: false,
                  improved: false,
                  baselineReason: "ok",
                  candidateReason: "ok",
                },
              ],
              telemetryDeltas: [],
              overlays: [],
            },
          ],
        };

        const payload: CompareViewerPayload = {
          manifest,
          drilldowns: {
            baseline: {
              id: "baseline",
              scoreCid: "bafy-b",
              scoreJson: '{"verdict":"PASS"}',
              reportMd: "# Baseline Report",
              reviewPacketJson: '{"schema":"ipab-eval/review-packet@1"}',
            },
            "candidate-1": {
              id: "candidate-1",
              scoreCid: "bafy-c1",
              scoreJson: '{"verdict":"FAIL"}',
              reportMd: "",
              reviewPacketJson: '{"schema":"ipab-eval/review-packet@1"}',
            },
          },
        };

        mountCompareViewer(root as unknown as HTMLElement, payload);
        const rendered = root.collectText();
        expect(rendered).toContain(untrusted);
        expect(rendered).toContain("different Image CID");

        // Click filter and drilldown buttons cleanly (including Unchanged -> empty state)
        for (let i = 0; i < 4; i += 1) {
          const buttons = root.findAll((el) => el.tagName === "button");
          buttons[i]?.click();
        }
        const unchangedBtn = root.findAll(
          (el) => el.tagName === "button" && el.textContent === "Unchanged",
        )[0];
        unchangedBtn?.click();
        expect(root.collectText()).toContain("No candidates");
        const allBtn = root.findAll(
          (el) => el.tagName === "button" && el.textContent === "All",
        )[0];
        allBtn?.click();
        const reportButtons = root.findAll(
          (el) => el.tagName === "button" && el.textContent === "Report",
        );
        for (const btn of reportButtons) btn.click();
        expect(root.collectText()).toContain("(empty report.md)");

        // Also mount with no warnings to cover empty-warnings branch
        const rootNoWarn = new FakeEl("div");
        mountCompareViewer(rootNoWarn as unknown as HTMLElement, {
          ...payload,
          manifest: { ...manifest, warnings: [] },
        });
        expect(rootNoWarn.collectText()).toContain("Overview");
      } finally {
        (globalThis as unknown as { document: unknown }).document =
          prevDocument;
      }
    });

    it("preserves keyboard focus on activated filter and drilldown controls across re-renders (Bug #17)", () => {
      const dom = new JSDOM(
        '<!doctype html><html><body><div id="app"></div></body></html>',
      );
      const prevDocument = globalThis.document;
      try {
        (globalThis as unknown as { document: Document }).document =
          dom.window.document;
        const appEl = dom.window.document.getElementById("app");
        expect(appEl).not.toBeNull();
        if (!appEl) return;

        const manifest: CompareManifest = {
          schema: "ipab-eval/compare@1",
          grader: { name: "g", cid: "bafygrader" },
          scenario: { name: "sc", cid: "bafysc" },
          regressionGatePassed: false,
          warnings: [],
          baseline: {
            id: "baseline",
            label: "baseline",
            scoreCid: "bafybase",
            runCid: "bafyrunbase",
            adapter: "mock",
            image: { name: "img", cid: "bafyimg1" },
            imageDigest: "sha256:img1",
            scenario: { name: "sc", cid: "bafysc" },
            verdict: "PASS",
            dimensionPassCount: 1,
            dimensionTotalCount: 1,
            overlays: [],
            packagedPath: "scores/baseline/score.json",
            reportPath: "scores/baseline/report.md",
            reviewPacketPath: "scores/baseline/review-packet.json",
          },
          candidates: [
            {
              id: "candidate-1",
              label: "candidate-1",
              scoreCid: "bafycand1",
              runCid: "bafyrunc1",
              adapter: "mock",
              image: { name: "img", cid: "bafyimg1" },
              imageDigest: "sha256:img1",
              scenario: { name: "sc", cid: "bafysc" },
              verdict: "FAIL",
              verdictTransition: "PASS->FAIL",
              regressed: true,
              improved: false,
              status: "regressed",
              dimensionPassCount: 0,
              dimensionTotalCount: 1,
              packagedPath: "scores/candidate-1/score.json",
              reportPath: "scores/candidate-1/report.md",
              reviewPacketPath: "scores/candidate-1/review-packet.json",
              axisDiff: {
                imageChanged: false,
                imageDigestChanged: false,
                scenarioChanged: false,
                adapterChanged: false,
                overlaysChanged: false,
                changedAxes: [],
              },
              warnings: [],
              regressions: ["A1: PASS->FAIL"],
              hardGateDiffs: [],
              dimensionDiffs: [],
              telemetryDeltas: [],
              overlays: [],
            },
          ],
        };

        const payload: CompareViewerPayload = {
          manifest,
          drilldowns: {
            baseline: {
              id: "baseline",
              scoreCid: "bafybase",
              scoreJson: '{"verdict":"PASS"}',
              reportMd: "# Base",
              reviewPacketJson: '{"ok":true}',
            },
            "candidate-1": {
              id: "candidate-1",
              scoreCid: "bafycand1",
              scoreJson: '{"verdict":"FAIL"}',
              reportMd: "# Cand",
              reviewPacketJson: '{"ok":false}',
            },
          },
        };

        mountCompareViewer(appEl, payload);

        // Activate "Regressed" filter button -> focus must stay on filter:regressed, not BODY
        const regressedBtn = appEl.querySelector<HTMLButtonElement>(
          'button[data-focus-key="filter:regressed"]',
        );
        expect(regressedBtn).not.toBeNull();
        regressedBtn?.focus();
        regressedBtn?.click();
        expect(dom.window.document.activeElement?.tagName).toBe("BUTTON");
        expect(
          dom.window.document.activeElement?.getAttribute("data-focus-key"),
        ).toBe("filter:regressed");

        // Activate "Unchanged" (empty candidate state) -> focus must stay on filter:unchanged
        const unchangedBtn = appEl.querySelector<HTMLButtonElement>(
          'button[data-focus-key="filter:unchanged"]',
        );
        unchangedBtn?.focus();
        unchangedBtn?.click();
        expect(
          dom.window.document.activeElement?.getAttribute("data-focus-key"),
        ).toBe("filter:unchanged");

        // Switch back to All and activate a drilldown tab -> focus must stay on tab button
        const allBtn = appEl.querySelector<HTMLButtonElement>(
          'button[data-focus-key="filter:all"]',
        );
        allBtn?.focus();
        allBtn?.click();
        const candReviewBtn = appEl.querySelector<HTMLButtonElement>(
          'button[data-focus-key="tab:candidate-1:review"]',
        );
        candReviewBtn?.focus();
        candReviewBtn?.click();
        expect(
          dom.window.document.activeElement?.getAttribute("data-focus-key"),
        ).toBe("tab:candidate-1:review");
      } finally {
        (globalThis as unknown as { document: unknown }).document =
          prevDocument;
      }
    });

    it("declares web/viewer.js in ipab.yaml resources and resolves full interactive viewer script (Bug #18)", async () => {
      const ipabYaml = await readFile(join(ROOT, "ipab.yaml"), "utf8");
      expect(ipabYaml).toContain("web/viewer.js");

      const script = await resolveViewerScript();
      expect(script).toContain("Source Axis Matrix");
      expect(script).toContain("data-focus-key");
      expect(script.length).toBeGreaterThan(1000);

      await expect(
        resolveViewerScript(undefined, [
          join(workDir, "nonexistent-viewer.js"),
        ]),
      ).rejects.toMatchObject({
        code: "MISSING_VIEWER_ASSET",
      });
    });
  },
);
