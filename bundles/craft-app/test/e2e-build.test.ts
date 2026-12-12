import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractCarV1Blocks, memoryDagReader } from "../src/shared/dag.js";
import { inspectBlueprint, inspectCraft } from "../src/shared/inspect.js";

const bundleRoot = fileURLToPath(new URL("../", import.meta.url));
const cliEntry = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);

describe(
  "Built App CAR & sample CARs end-to-end verification",
  { tags: ["release-e2e"] },
  () => {
    it(
      "TC-018 & TC-019: verifies dist/app.car and dist/samples/*.car with @ipab/cli inspect and offline derivation",
      { timeout: 30_000 },
      async () => {
        const appCar = join(bundleRoot, "dist", "app.car");
        const samplesDir = join(bundleRoot, "dist", "samples");
        const blueprintCar = join(samplesDir, "blueprint.car");
        const level0Car = join(samplesDir, "craft-level0.car");
        const syncedCar = join(samplesDir, "craft-synced.car");
        const staleCar = join(samplesDir, "craft-stale.car");

        for (const file of [
          appCar,
          blueprintCar,
          level0Car,
          syncedCar,
          staleCar,
        ]) {
          expect(existsSync(file)).toBe(true);
        }

        const work = mkdtempSync(join(bundleRoot, ".ipab-craft-e2e-"));
        try {
          const inspectWithCli = (carPath: string) => {
            const res = spawnSync(
              process.execPath,
              [
                cliEntry,
                "--json",
                "--state-dir",
                join(work, "state"),
                "bundle",
                "inspect",
                carPath,
              ],
              { encoding: "utf8", shell: false },
            );
            expect(res.status, res.stderr).toBe(0);
            return JSON.parse(res.stdout) as { cid: string; entry: string };
          };

          const appMeta = inspectWithCli(appCar);
          expect(appMeta.cid).toBeTruthy();

          const bpMeta = inspectWithCli(blueprintCar);
          const bpBlocks = extractCarV1Blocks(
            readFileSync(blueprintCar),
          ).blocks;
          const bp = await inspectBlueprint(
            memoryDagReader(bpBlocks),
            bpMeta.cid,
          );
          expect(bp.levels.map((l) => l.id)).toEqual([
            "vision",
            "structure",
            "page",
          ]);

          const l0Meta = inspectWithCli(level0Car);
          const l0 = await inspectCraft(
            memoryDagReader(extractCarV1Blocks(readFileSync(level0Car)).blocks),
            l0Meta.cid,
          );
          expect(l0.nextFocusLevelId).toBe("structure");

          const syncedMeta = inspectWithCli(syncedCar);
          const synced = await inspectCraft(
            memoryDagReader(extractCarV1Blocks(readFileSync(syncedCar)).blocks),
            syncedMeta.cid,
          );
          expect(synced.overallStatus).toBe("all-synced");

          const staleMeta = inspectWithCli(staleCar);
          const stale = await inspectCraft(
            memoryDagReader(extractCarV1Blocks(readFileSync(staleCar)).blocks),
            staleMeta.cid,
          );
          expect(stale.levels[1]?.status).toBe("stale");
        } finally {
          rmSync(work, { recursive: true, force: true });
        }
      },
    );
  },
);
