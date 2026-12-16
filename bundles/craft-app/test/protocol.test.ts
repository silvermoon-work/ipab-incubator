import { describe, expect, it } from "vitest";
import { memoryDagReader, resolvePathCid } from "../src/shared/dag.js";
import { inspectBlueprint, inspectCraft } from "../src/shared/inspect.js";
import {
  BLUEPRINT_BUNDLE_TYPE,
  CRAFT_BUNDLE_TYPE,
  parseBlueprintDocument,
  parseCraftDocument,
} from "../src/shared/schemas.js";
import {
  buildCarBundle,
  buildLevelShellCar,
  buildMarkdownBundle,
  buildSampleSuite,
  buildSkillBundle,
  buildViewerBundle,
  VISION_VIEWER_SOURCE,
} from "../src/shared/samples.js";

const enc = new TextEncoder();

describe(
  "Craft & Blueprint protocol, derivation and overrides",
  { tags: ["unit"] },
  () => {
    it("TC-001: parses valid blueprint.yaml and craft.yaml without version/layout/emptyHint", () => {
      const bp = parseBlueprintDocument(
        enc.encode(
          `title: Demo\nsummary: Demo summary\nlevels:\n  - id: concept\n    title: Concept\n    goal: Align idea\n`,
        ),
      );
      expect(bp.title).toBe("Demo");
      expect(bp.levels).toHaveLength(1);
      expect(bp.levels[0]?.id).toBe("concept");

      const craft = parseCraftDocument(
        enc.encode(
          `title: My Craft\nsummary: Summary\noverrides:\n  concept:\n    instructions: true\n    skills:\n      add: [extra]\n      remove: [old]\n`,
        ),
      );
      expect(craft.title).toBe("My Craft");
      expect(craft.overrides?.concept?.instructions).toBe(true);
      expect(craft.overrides?.concept?.skills?.add).toEqual(["extra"]);
      expect(craft.overrides?.concept?.skills?.remove).toEqual(["old"]);
    });

    it("TC-002: rejects forbidden fields (version, layout, emptyHint), duplicate/invalid level ids, and illegal overrides", () => {
      expect(() =>
        parseBlueprintDocument(
          enc.encode(
            `version: 1\ntitle: Bad\nsummary: s\nlevels:\n  - id: a\n    title: A\n    goal: G\n`,
          ),
        ),
      ).toThrow();

      expect(() =>
        parseBlueprintDocument(
          enc.encode(
            `title: Bad\nsummary: s\nlevels:\n  - id: a\n    title: A\n    goal: G\n    layout: split\n`,
          ),
        ),
      ).toThrow();

      expect(() =>
        parseBlueprintDocument(
          enc.encode(
            `title: Bad\nsummary: s\nlevels:\n  - id: a\n    title: A\n    goal: G\n    emptyHint: hi\n`,
          ),
        ),
      ).toThrow();

      expect(() =>
        parseBlueprintDocument(
          enc.encode(
            `title: Bad\nsummary: s\nlevels:\n  - id: dup\n    title: A\n    goal: G\n  - id: dup\n    title: B\n    goal: G2\n`,
          ),
        ),
      ).toThrow(/Duplicate level id/);

      expect(() =>
        parseBlueprintDocument(
          enc.encode(
            `title: Bad\nsummary: s\nlevels:\n  - id: 01-bad\n    title: A\n    goal: G\n`,
          ),
        ),
      ).toThrow();

      expect(() =>
        parseCraftDocument(enc.encode(`version: 1\ntitle: Bad\nsummary: s\n`)),
      ).toThrow();

      expect(() =>
        parseCraftDocument(
          enc.encode(
            `title: Bad\nsummary: s\noverrides:\n  vision:\n    viewer: true\n`,
          ),
        ),
      ).toThrow();
    });

    it("TC-003: rejects blueprint missing instructions.md, sample/, viewer/, or with corrupted child bundles", async () => {
      const sample = await buildMarkdownBundle("S", "S", "# S");
      const viewer = await buildViewerBundle("V", "V", VISION_VIEWER_SOURCE);
      const bpMeta = {
        ".bundle.yaml":
          'title: "BP"\ndescription: "BP"\nentry: blueprint.yaml\ntype: .bundle-type.yaml\n',
        ".bundle-type.yaml": JSON.stringify(BLUEPRINT_BUNDLE_TYPE),
        "blueprint.yaml":
          "title: BP\nsummary: S\nlevels:\n  - id: vision\n    title: Vision\n    goal: Goal\n",
      };

      const missingInstr = await buildCarBundle(bpMeta, [
        {
          path: "levels/vision/sample",
          cid: sample.cid,
          blocks: sample.blocks,
        },
        {
          path: "levels/vision/viewer",
          cid: viewer.cid,
          blocks: viewer.blocks,
        },
      ]);
      await expect(
        inspectBlueprint(
          memoryDagReader(missingInstr.blocks),
          missingInstr.cid,
        ),
      ).rejects.toThrow(/missing required instructions\.md/);

      const missingSample = await buildCarBundle(
        { ...bpMeta, "levels/vision/instructions.md": "Read this" },
        [
          {
            path: "levels/vision/viewer",
            cid: viewer.cid,
            blocks: viewer.blocks,
          },
        ],
      );
      await expect(
        inspectBlueprint(
          memoryDagReader(missingSample.blocks),
          missingSample.cid,
        ),
      ).rejects.toThrow(/missing required sample\//);

      const missingViewer = await buildCarBundle(
        { ...bpMeta, "levels/vision/instructions.md": "Read this" },
        [
          {
            path: "levels/vision/sample",
            cid: sample.cid,
            blocks: sample.blocks,
          },
        ],
      );
      await expect(
        inspectBlueprint(
          memoryDagReader(missingViewer.blocks),
          missingViewer.cid,
        ),
      ).rejects.toThrow(/missing required viewer\//);

      const badSample = await buildCarBundle(
        {
          ...bpMeta,
          "levels/vision/instructions.md": "Read this",
          "levels/vision/sample/plain.txt": "not a bundle",
        },
        [
          {
            path: "levels/vision/viewer",
            cid: viewer.cid,
            blocks: viewer.blocks,
          },
        ],
      );
      await expect(
        inspectBlueprint(memoryDagReader(badSample.blocks), badSample.cid),
      ).rejects.toThrow(/invalid sample\/ bundle/);

      const badViewer = await buildCarBundle(
        {
          ...bpMeta,
          "levels/vision/instructions.md": "Read this",
          "levels/vision/viewer/plain.txt": "not a bundle",
        },
        [
          {
            path: "levels/vision/sample",
            cid: sample.cid,
            blocks: sample.blocks,
          },
        ],
      );
      await expect(
        inspectBlueprint(memoryDagReader(badViewer.blocks), badViewer.cid),
      ).rejects.toThrow(/invalid viewer\/ bundle/);

      const missingLevelDir = await buildCarBundle(bpMeta);
      await expect(
        inspectBlueprint(
          memoryDagReader(missingLevelDir.blocks),
          missingLevelDir.cid,
        ),
      ).rejects.toThrow(/directory is missing/);
    });

    it("TC-004 & TC-005: flags explicit structural errors for broken Level 0 and Level >= 1 shells", async () => {
      const suite = await buildSampleSuite();
      const bp = suite.blueprint;

      // Level 0 missing content/
      const brokenL0 = await buildCarBundle(
        {
          ".bundle.yaml":
            'title: "Broken L0"\ndescription: "Broken"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "craft.yaml": "title: Broken L0\nsummary: S\n",
          "levels/vision/readme.txt": "no content dir",
        },
        [{ path: "blueprint", cid: bp.cid, blocks: bp.blocks }],
      );
      const resL0 = await inspectCraft(
        memoryDagReader(brokenL0.blocks),
        brokenL0.cid,
      );
      expect(resL0.levels[0]?.status).toBe("error");
      expect(resL0.levels[0]?.error).toMatch(/missing content\//);
      expect(resL0.overallStatus).toBe("error");
      expect(resL0.nextFocusLevelId).toBe("vision");

      // Level 1 missing base/
      const vContent = await buildMarkdownBundle("V", "V", "# V");
      const sContent = await buildMarkdownBundle("S", "S", "# S");
      const vShell = await buildLevelShellCar({ content: vContent });
      const brokenL1 = await buildCarBundle(
        {
          ".bundle.yaml":
            'title: "Broken L1"\ndescription: "Broken"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "craft.yaml": "title: Broken L1\nsummary: S\n",
        },
        [
          { path: "blueprint", cid: bp.cid, blocks: bp.blocks },
          { path: "levels/vision", cid: vShell.cid, blocks: vShell.blocks },
          {
            path: "levels/structure/content",
            cid: sContent.cid,
            blocks: sContent.blocks,
          },
        ],
      );
      const resL1 = await inspectCraft(
        memoryDagReader(brokenL1.blocks),
        brokenL1.cid,
      );
      expect(resL1.levels[0]?.status).toBe("synced");
      expect(resL1.levels[1]?.status).toBe("error");
      expect(resL1.levels[1]?.error).toMatch(/base\//);
      expect(resL1.overallStatus).toBe("error");
      expect(resL1.nextFocusLevelId).toBe("structure");
    });

    it("TC-006, TC-007, TC-008, TC-009, TC-010: derives unstarted, inheriting (omitted & hardlink), synced, and stale states", async () => {
      const suite = await buildSampleSuite();

      // TC-006: no levels/ dir
      const emptyCraft = await buildCarBundle(
        {
          ".bundle.yaml":
            'title: "Empty"\ndescription: "Empty"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "craft.yaml": "title: Empty\nsummary: S\n",
        },
        [
          {
            path: "blueprint",
            cid: suite.blueprint.cid,
            blocks: suite.blueprint.blocks,
          },
        ],
      );
      const emptyRes = await inspectCraft(
        memoryDagReader(emptyCraft.blocks),
        emptyCraft.cid,
      );
      expect(emptyRes.levels.map((l) => l.status)).toEqual([
        "unstarted",
        "unreached",
        "unreached",
      ]);
      expect(emptyRes.nextFocusLevelId).toBe("vision");
      expect(emptyRes.overallStatus).toBe("in-progress");

      // TC-007: level0 only (omitted upper dirs)
      const l0Res = await inspectCraft(
        memoryDagReader(suite.crafts.level0.blocks),
        suite.crafts.level0.cid,
      );
      expect(l0Res.levels.map((l) => l.status)).toEqual([
        "synced",
        "inheriting",
        "inheriting",
      ]);
      expect(l0Res.levels[1]?.inheritedFromLevelId).toBe("vision");
      expect(l0Res.levels[1]?.inheritedViaHardlink).toBe(false);
      expect(l0Res.nextFocusLevelId).toBe("structure");

      // TC-008: upper level hardlinked directly to lower level shell
      const visionShellCid = l0Res.levels[0]!.shellCid!;
      const hardlinkCraft = await buildCarBundle(
        {
          ".bundle.yaml":
            'title: "Hardlink Inherit"\ndescription: "Hardlink"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "craft.yaml": "title: Hardlink Inherit\nsummary: S\n",
        },
        [
          {
            path: "blueprint",
            cid: suite.blueprint.cid,
            blocks: suite.blueprint.blocks,
          },
          {
            path: "levels/vision",
            cid: visionShellCid,
            blocks: suite.crafts.level0.blocks,
          },
          {
            path: "levels/structure",
            cid: visionShellCid,
            blocks: suite.crafts.level0.blocks,
          },
        ],
      );
      const hardlinkRes = await inspectCraft(
        memoryDagReader(hardlinkCraft.blocks),
        hardlinkCraft.cid,
      );
      expect(hardlinkRes.levels[1]?.status).toBe("inheriting");
      expect(hardlinkRes.levels[1]?.inheritedViaHardlink).toBe(true);
      expect(hardlinkRes.levels[1]?.shellCid).toBe(visionShellCid);
      expect(hardlinkRes.levels[1]?.inheritedFromLevelId).toBe("vision");

      // TC-009: all synced
      const syncedRes = await inspectCraft(
        memoryDagReader(suite.crafts.synced.blocks),
        suite.crafts.synced.cid,
      );
      expect(syncedRes.levels.map((l) => l.status)).toEqual([
        "synced",
        "synced",
        "synced",
      ]);
      expect(syncedRes.overallStatus).toBe("all-synced");
      expect(syncedRes.nextFocusLevelId).toBeNull();

      // TC-010: stale when lower level updated
      const staleRes = await inspectCraft(
        memoryDagReader(suite.crafts.stale.blocks),
        suite.crafts.stale.cid,
      );
      expect(staleRes.levels[0]?.status).toBe("synced");
      expect(staleRes.levels[1]?.status).toBe("stale");
      expect(staleRes.levels[1]?.baseCid).not.toBe(
        staleRes.levels[1]?.expectedBaseCid,
      );
      expect(staleRes.nextFocusLevelId).toBe("structure");
    });

    it("TC-011: handles blueprint upgrades (inserted level & extra dirs)", async () => {
      const suite = await buildSampleSuite();
      const syncedRes = await inspectCraft(
        memoryDagReader(suite.crafts.synced.blocks),
        suite.crafts.synced.cid,
      );
      const sample = await buildMarkdownBundle("Extra", "Extra", "# Extra");
      const viewer = await buildViewerBundle("V", "V", VISION_VIEWER_SOURCE);
      const upgradedBp = await buildCarBundle(
        {
          ".bundle.yaml":
            'title: "Upgraded BP"\ndescription: "Inserted level"\nentry: blueprint.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(BLUEPRINT_BUNDLE_TYPE),
          "blueprint.yaml": `title: Upgraded BP\nsummary: Inserted research level\nlevels:\n  - id: vision\n    title: Vision\n    goal: G0\n  - id: research\n    title: Research\n    goal: G1\n  - id: structure\n    title: Structure\n    goal: G2\n`,
          "levels/vision/instructions.md": "i0",
          "levels/research/instructions.md": "i1",
          "levels/structure/instructions.md": "i2",
        },
        [
          {
            path: "levels/vision/sample",
            cid: sample.cid,
            blocks: sample.blocks,
          },
          {
            path: "levels/vision/viewer",
            cid: viewer.cid,
            blocks: viewer.blocks,
          },
          {
            path: "levels/research/sample",
            cid: sample.cid,
            blocks: sample.blocks,
          },
          {
            path: "levels/research/viewer",
            cid: viewer.cid,
            blocks: viewer.blocks,
          },
          {
            path: "levels/structure/sample",
            cid: sample.cid,
            blocks: sample.blocks,
          },
          {
            path: "levels/structure/viewer",
            cid: viewer.cid,
            blocks: viewer.blocks,
          },
        ],
      );

      const upgradedCraft = await buildCarBundle(
        {
          ".bundle.yaml":
            'title: "Upgraded Craft"\ndescription: "Uses new BP"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "craft.yaml": "title: Upgraded Craft\nsummary: S\n",
        },
        [
          { path: "blueprint", cid: upgradedBp.cid, blocks: upgradedBp.blocks },
          {
            path: "levels/vision",
            cid: syncedRes.levels[0]!.shellCid!,
            blocks: suite.crafts.synced.blocks,
          },
          {
            path: "levels/structure",
            cid: syncedRes.levels[1]!.shellCid!,
            blocks: suite.crafts.synced.blocks,
          },
          {
            path: "levels/page",
            cid: syncedRes.levels[2]!.shellCid!,
            blocks: suite.crafts.synced.blocks,
          },
        ],
      );
      const res = await inspectCraft(
        memoryDagReader(upgradedCraft.blocks),
        upgradedCraft.cid,
      );
      expect(res.levels.map((l) => [l.id, l.status])).toEqual([
        ["vision", "synced"],
        ["research", "inheriting"],
        ["structure", "stale"],
      ]);
      expect(res.nextFocusLevelId).toBe("research");
      expect(res.extraLevelDirs).toEqual(["page"]);
    });

    it(
      "TC-012 & TC-013: isolates overrides from level shell CIDs, merges instructions/skills, and errors on invalid overrides",
      { timeout: 15_000 },
      async () => {
        const suite = await buildSampleSuite();
        const syncedReader = memoryDagReader(suite.crafts.synced.blocks);
        const syncedInspection = await inspectCraft(
          syncedReader,
          suite.crafts.synced.cid,
        );

        // Verify overrides took effect on synced sample
        expect(syncedInspection.levels[0]?.instructionsOverridden).toBe(true);
        expect(syncedInspection.levels[0]?.instructions).toContain(
          "项目级核心定位指引",
        );
        expect(syncedInspection.levels[0]?.skills.map((s) => s.name)).toEqual([
          "custom-review",
        ]);
        expect(syncedInspection.levels[0]?.skills[0]?.source).toBe("override");

        // Build an identical craft with DIFFERENT overrides and verify EVERY level shell CID is unchanged!
        const altSkill = await buildSkillBundle("Alt", "Alt desc", "# Alt");
        const altCraft = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "Alt Overrides"\ndescription: "Alt"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml":
              "title: Alt Overrides\nsummary: S\noverrides:\n  vision:\n    instructions: true\n    skills:\n      add:\n        - alt-skill\n",
            "overrides/vision/instructions.md":
              "Different project instructions",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
            {
              path: "overrides/vision/skills/alt-skill",
              cid: altSkill.cid,
              blocks: altSkill.blocks,
            },
            {
              path: "levels/vision",
              cid: syncedInspection.levels[0]!.shellCid!,
              blocks: suite.crafts.synced.blocks,
            },
            {
              path: "levels/structure",
              cid: syncedInspection.levels[1]!.shellCid!,
              blocks: suite.crafts.synced.blocks,
            },
            {
              path: "levels/page",
              cid: syncedInspection.levels[2]!.shellCid!,
              blocks: suite.crafts.synced.blocks,
            },
          ],
        );
        expect(altCraft.cid).not.toBe(suite.crafts.synced.cid);
        const altReader = memoryDagReader(altCraft.blocks);
        for (const level of syncedInspection.levels) {
          const shellCidInAlt = await resolvePathCid(altReader, altCraft.cid, [
            "levels",
            level.id,
          ]);
          expect(shellCidInAlt).toBe(level.shellCid);
        }

        // Unknown level id in overrides fails
        const badOverrideLevel = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "Bad"\ndescription: "Bad"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml":
              "title: Bad\nsummary: S\noverrides:\n  ghost:\n    instructions: true\n",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
          ],
        );
        await expect(
          inspectCraft(
            memoryDagReader(badOverrideLevel.blocks),
            badOverrideLevel.cid,
          ),
        ).rejects.toThrow(/unknown blueprint level "ghost"/);

        // Missing override instructions.md fails
        const missingOverrideFile = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "Bad"\ndescription: "Bad"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml":
              "title: Bad\nsummary: S\noverrides:\n  vision:\n    instructions: true\n",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
          ],
        );
        await expect(
          inspectCraft(
            memoryDagReader(missingOverrideFile.blocks),
            missingOverrideFile.cid,
          ),
        ).rejects.toThrow(/overrides\/vision\/instructions\.md is missing/);

        // Missing blueprint/ hardlink
        const noBpCraft = await buildCarBundle({
          ".bundle.yaml":
            'title: "No BP"\ndescription: "No BP"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "craft.yaml": "title: No BP\nsummary: S\n",
        });
        await expect(
          inspectCraft(memoryDagReader(noBpCraft.blocks), noBpCraft.cid),
        ).rejects.toThrow(/missing required blueprint\//);

        // Wrong entry names for blueprint & craft
        const wrongBpEntry = await buildCarBundle({
          ".bundle.yaml":
            'title: "Wrong"\ndescription: "W"\nentry: other.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(BLUEPRINT_BUNDLE_TYPE),
          "other.yaml":
            "title: W\nsummary: S\nlevels:\n  - id: a\n    title: A\n    goal: G\n",
        });
        await expect(
          inspectBlueprint(
            memoryDagReader(wrongBpEntry.blocks),
            wrongBpEntry.cid,
          ),
        ).rejects.toThrow(/Blueprint entry must be/);

        const wrongCraftEntry = await buildCarBundle({
          ".bundle.yaml":
            'title: "Wrong"\ndescription: "W"\nentry: other.yaml\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
          "other.yaml": "title: W\nsummary: S\n",
        });
        await expect(
          inspectCraft(
            memoryDagReader(wrongCraftEntry.blocks),
            wrongCraftEntry.cid,
          ),
        ).rejects.toThrow(/Craft entry must be/);

        // Duplicate skill add & missing override skill
        const dupSkillCraft = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "Dup"\ndescription: "Dup"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml":
              "title: Dup\nsummary: S\noverrides:\n  vision:\n    skills:\n      add: [positioning-review]\n",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
          ],
        );
        await expect(
          inspectCraft(
            memoryDagReader(dupSkillCraft.blocks),
            dupSkillCraft.cid,
          ),
        ).rejects.toThrow(/duplicate skill/);

        const missingSkillCraft = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "Miss"\ndescription: "Miss"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml":
              "title: Miss\nsummary: S\noverrides:\n  vision:\n    skills:\n      add: [nonexistent]\n",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
          ],
        );
        await expect(
          inspectCraft(
            memoryDagReader(missingSkillCraft.blocks),
            missingSkillCraft.cid,
          ),
        ).rejects.toThrow(/overrides\/vision\/skills\/nonexistent is missing/);

        // Binary file in content bundle (non-UTF8 bytes handled cleanly) & invalid L0/L1 content
        const binContent = await buildCarBundle({
          ".bundle.yaml":
            'title: "Bin"\ndescription: "Bin"\nentry: content.md\ntype: .bundle-type.yaml\n',
          ".bundle-type.yaml": "contentType: text/markdown\n",
          "content.md": "# With binary asset\n",
          "asset.bin": new Uint8Array([0xff, 0xfe, 0x00, 0x01]),
        });
        const binShell = await buildLevelShellCar({ content: binContent });
        const badContentCraft = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "BadContent"\ndescription: "Bad"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml": "title: BadContent\nsummary: S\n",
            "levels/structure/content/not-bundle.txt": "bad",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
            {
              path: "levels/vision",
              cid: binShell.cid,
              blocks: binShell.blocks,
            },
            {
              path: "levels/structure/base",
              cid: binShell.cid,
              blocks: binShell.blocks,
            },
          ],
        );
        const badRes = await inspectCraft(
          memoryDagReader(badContentCraft.blocks),
          badContentCraft.cid,
        );
        expect(badRes.levels[0]?.status).toBe("synced");
        expect(
          badRes.levels[0]?.content?.filesText["asset.bin"],
        ).toBeUndefined();
        expect(badRes.levels[1]?.status).toBe("error");
        expect(badRes.levels[1]?.error).toMatch(/unreadable or invalid/);

        // Unreadable L0 content/
        const badL0Content = await buildCarBundle(
          {
            ".bundle.yaml":
              'title: "BadL0"\ndescription: "Bad"\nentry: craft.yaml\ntype: .bundle-type.yaml\n',
            ".bundle-type.yaml": JSON.stringify(CRAFT_BUNDLE_TYPE),
            "craft.yaml": "title: BadL0\nsummary: S\n",
            "levels/vision/content/not-bundle.txt": "bad",
          },
          [
            {
              path: "blueprint",
              cid: suite.blueprint.cid,
              blocks: suite.blueprint.blocks,
            },
          ],
        );
        const badL0Res = await inspectCraft(
          memoryDagReader(badL0Content.blocks),
          badL0Content.cid,
        );
        expect(badL0Res.levels[0]?.status).toBe("error");
        expect(badL0Res.levels[0]?.error).toMatch(/unreadable or invalid/);

        // Missing imported block in buildCarBundle
        await expect(
          buildCarBundle(
            {
              ".bundle.yaml":
                'title: "X"\ndescription: "X"\nentry: a.txt\ntype: .bundle-type.yaml\n',
              ".bundle-type.yaml": "contentType: text/plain\n",
              "a.txt": "x",
            },
            [{ path: "sub", cid: binContent.cid, blocks: new Map() }],
          ),
        ).rejects.toThrow(/Missing imported block/);
      },
    );
  },
);
