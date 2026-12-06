// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CraftApp, type ViewerLoader } from "../src/shared/CraftApp.js";
import {
  createBrowserViewerLoader,
  mountCraftBrowser,
} from "../src/web/main.js";
import {
  PAGE_VIEWER_SOURCE,
  STRUCTURE_VIEWER_SOURCE,
  VISION_VIEWER_SOURCE,
} from "../src/shared/samples.js";
import type {
  BundleSnapshot,
  CraftInspection,
  CraftViewerFactory,
  DerivedLevelState,
} from "../src/shared/types.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

async function compileViewerFromSource(
  source: string,
): Promise<CraftViewerFactory> {
  const url = `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
  const mod = (await import(/* @vite-ignore */ url)) as {
    default: CraftViewerFactory;
  };
  return mod.default;
}

function makeBundle(
  cid: string,
  title: string,
  entry: string,
  contentType: string,
  entryText: string,
): BundleSnapshot {
  return {
    cid,
    title,
    description: title,
    entry,
    contentType,
    schemaCid: "bafyreischema",
    files: [entry],
    entryText,
    filesText: { [entry]: entryText },
  };
}

function makeFixtureInspection(
  mode: "synced" | "level0" | "stale",
): CraftInspection {
  const visionSample = makeBundle(
    "bafysamplevision",
    "核心定位示范",
    "content.md",
    "text/markdown",
    "# 产品定位示范\n\n- 清晰受众",
  );
  const structureSample = makeBundle(
    "bafysamplestructure",
    "内容结构示范",
    "outline.yaml",
    "application/yaml",
    "sections:\n  - hero: 定位\n",
  );
  const pageSample = makeBundle(
    "bafysamplepage",
    "发布页示范",
    "content.md",
    "text/markdown",
    "# 示范发布页\n\n完整文案。",
  );

  const visionViewer = {
    cid: "bafyviewervision",
    title: "核心定位 Viewer",
    description: "Vision",
    entry: "viewer.mjs",
    contentType: "text/javascript",
    schemaCid: "bafyschema",
  };
  const structureViewer = {
    cid: "bafyviewerstructure",
    title: "内容结构 Viewer",
    description: "Structure",
    entry: "viewer.mjs",
    contentType: "text/javascript",
    schemaCid: "bafyschema",
  };
  const pageViewer = {
    cid: "bafyviewerpage",
    title: "发布页 Viewer",
    description: "Page",
    entry: "viewer.mjs",
    contentType: "text/javascript",
    schemaCid: "bafyschema",
  };

  const visionContent = makeBundle(
    "bafycontentvision",
    "Craft 协议核心定位",
    "content.md",
    "text/markdown",
    "# Craft 核心定位\n\n- 共识即入层",
  );
  const structureContent = makeBundle(
    "bafycontentstructure",
    "Craft 发布页结构",
    "outline.yaml",
    "application/yaml",
    "sections:\n  - hero: 盖楼\n",
  );
  const pageContent = makeBundle(
    "bafycontentpage",
    "Craft 发布页正文",
    "content.md",
    "text/markdown",
    "# Craft 发布页\n\n逐层具象化。",
  );

  const levels: DerivedLevelState[] = [
    {
      index: 0,
      id: "vision",
      title: "核心定位",
      goal: "明确核心定位",
      status: "synced",
      shellCid: "bafyshellvision",
      contentCid: visionContent.cid,
      baseCid: null,
      expectedBaseCid: null,
      inheritedFromLevelId: null,
      inheritedViaHardlink: false,
      effectiveLevelId: "vision",
      content: visionContent,
      instructions: "## 项目级核心定位指引",
      instructionsOverridden: mode === "synced",
      skills: [
        {
          name: "custom-review",
          cid: "bafyskillcustom",
          title: "项目复核",
          description: "复核术语",
          source: "override",
        },
      ],
      sample: visionSample,
      viewer: visionViewer,
      error: null,
    },
    {
      index: 1,
      id: "structure",
      title: "内容结构",
      goal: "规划信息结构",
      status:
        mode === "level0"
          ? "inheriting"
          : mode === "stale"
            ? "stale"
            : "synced",
      shellCid: mode === "level0" ? null : "bafyshellstructure",
      contentCid: mode === "level0" ? null : structureContent.cid,
      baseCid:
        mode === "level0"
          ? null
          : mode === "stale"
            ? "bafyshellvisionold"
            : "bafyshellvision",
      expectedBaseCid: "bafyshellvision",
      inheritedFromLevelId: mode === "level0" ? "vision" : null,
      inheritedViaHardlink: false,
      effectiveLevelId: mode === "level0" ? "vision" : "structure",
      content: mode === "level0" ? null : structureContent,
      instructions: "## 内容结构指引",
      instructionsOverridden: false,
      skills: [],
      sample: structureSample,
      viewer: structureViewer,
      error: null,
    },
    {
      index: 2,
      id: "page",
      title: "发布页文案",
      goal: "产出发布页文案",
      status: mode === "level0" ? "inheriting" : "synced",
      shellCid: mode === "level0" ? null : "bafyshellpage",
      contentCid: mode === "level0" ? null : pageContent.cid,
      baseCid: mode === "level0" ? null : "bafyshellstructure",
      expectedBaseCid: mode === "level0" ? null : "bafyshellstructure",
      inheritedFromLevelId: mode === "level0" ? "vision" : null,
      inheritedViaHardlink: false,
      effectiveLevelId: mode === "level0" ? "vision" : "page",
      content: mode === "level0" ? null : pageContent,
      instructions: "## 发布页指引",
      instructionsOverridden: false,
      skills: [],
      sample: pageSample,
      viewer: pageViewer,
      error: null,
    },
  ];

  return {
    cid: `bafycraft${mode}`,
    schemaCid: "bafycraftschema",
    title: `Craft ${mode}`,
    summary: "Summary",
    blueprint: {
      cid: "bafyblueprint",
      schemaCid: "bafybpschema",
      title: "产品发布方案蓝图",
      summary: "三层蓝图",
      overview: "# 产品发布方案蓝图\n\n概览说明。",
      levels: levels.map((l) => ({
        id: l.id,
        title: l.title,
        goal: l.goal,
        instructions: l.instructions,
        sample: l.sample,
        viewer: l.viewer,
        skills: l.skills,
      })),
    },
    levels,
    nextFocusLevelId: mode === "synced" ? null : "structure",
    overallStatus: mode === "synced" ? "all-synced" : "in-progress",
    extraLevelDirs: mode === "stale" ? ["legacy"] : [],
  };
}

describe(
  "CraftApp React host & embedded Viewer rendering",
  { tags: ["unit"] },
  () => {
    let root: Root | null = null;
    let container: HTMLDivElement | null = null;

    afterEach(async () => {
      if (root) {
        await act(async () => {
          root?.unmount();
          await Promise.resolve();
        });
        root = null;
      }
      container?.remove();
      container = null;
    });

    async function mount(element: ReturnType<typeof createElement>) {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
      await act(async () => {
        root!.render(element);
        await Promise.resolve();
      });
      return container;
    }

    it("TC-015: injects host React deps into ESM viewer factory and renders synced content", async () => {
      const inspection = makeFixtureInspection("synced");
      const factories = new Map<string, CraftViewerFactory>([
        [
          "bafyviewervision",
          await compileViewerFromSource(VISION_VIEWER_SOURCE),
        ],
        [
          "bafyviewerstructure",
          await compileViewerFromSource(STRUCTURE_VIEWER_SOURCE),
        ],
        ["bafyviewerpage", await compileViewerFromSource(PAGE_VIEWER_SOURCE)],
      ]);
      const loadViewer: ViewerLoader = (cid) => {
        const factory = factories.get(cid);
        if (!factory) return Promise.reject(new Error(`Unknown viewer ${cid}`));
        return Promise.resolve(factory);
      };

      const el = await mount(
        createElement(CraftApp, { inspection, loadViewer }),
      );
      expect(el.textContent).toContain("发布页预览视图");
      expect(el.textContent).toContain("Craft 发布页正文");

      const overviewBtn = el.querySelector(".craft-overview-toggle");
      expect(overviewBtn).not.toBeNull();
      await act(async () => {
        overviewBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
      });
      expect(el.querySelector(".craft-overview-panel")?.textContent).toContain(
        "产品发布方案蓝图",
      );

      const buttons =
        el.querySelectorAll<HTMLButtonElement>(".craft-level-btn");
      await act(async () => {
        buttons[0]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("核心定位视图");

      const tabs = el.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      await act(async () => {
        tabs[1]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("项目级已覆盖");
      expect(el.textContent).toContain("custom-review");
    });

    it("TC-016: renders inheriting notice with lower-level viewer and allows switching to current level sample preview", async () => {
      const inspection = makeFixtureInspection("level0");
      const visionFactory = await compileViewerFromSource(VISION_VIEWER_SOURCE);
      const structureFactory = await compileViewerFromSource(
        STRUCTURE_VIEWER_SOURCE,
      );
      const loadViewer: ViewerLoader = (cid) => {
        if (cid === "bafyviewervision") return Promise.resolve(visionFactory);
        if (cid === "bafyviewerstructure")
          return Promise.resolve(structureFactory);
        return Promise.reject(new Error("Missing viewer"));
      };

      const el = await mount(
        createElement(CraftApp, { inspection, loadViewer }),
      );
      expect(el.textContent).toContain(
        "本层尚未形成共识，当前沿用下层「核心定位」表达",
      );
      expect(el.textContent).toContain("核心定位视图");

      const tabs = el.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      await act(async () => {
        tabs[2]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("Sample 示范 · 内容结构");
      expect(el.textContent).toContain("内容结构示范");
    });

    it("TC-017: shows explicit error panels for invalid factory or render-time crash without crashing host navigation", async () => {
      const inspection = makeFixtureInspection("stale");
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      const brokenLoader: ViewerLoader = (cid) => {
        if (cid === "bafyviewerstructure") {
          return Promise.resolve((() => {
            return function CrashingViewer() {
              throw new Error("Simulated viewer crash");
            };
          }) as unknown as CraftViewerFactory);
        }
        return Promise.resolve(
          "not-a-function" as unknown as CraftViewerFactory,
        );
      };

      try {
        const el = await mount(
          createElement(CraftApp, { inspection, loadViewer: brokenLoader }),
        );
        expect(el.textContent).toContain("下层已变更，本层需复核翻修");
        expect(el.textContent).toContain("Simulated viewer crash");
        expect(el.textContent).toContain("legacy");

        const buttons =
          el.querySelectorAll<HTMLButtonElement>(".craft-level-btn");
        await act(async () => {
          buttons[0]?.click();
          await Promise.resolve();
        });
        expect(el.textContent).toContain("宿主不提供隐式 Default Viewer");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("covers browser loader caching, mountCraftBrowser hydration, unstarted/error states, and SSR idle state", async () => {
      const visionFactory = await compileViewerFromSource(VISION_VIEWER_SOURCE);
      let importCalls = 0;
      const importedUrls: string[] = [];
      const loader = createBrowserViewerLoader(
        "http://127.0.0.1:8080/frame/index.html",
        (url) => {
          importCalls++;
          importedUrls.push(url);
          return Promise.resolve({ default: visionFactory });
        },
      );
      const f1 = await loader("bafyview1", "viewer.mjs");
      const f2 = await loader("bafyview1", "viewer.mjs");
      expect(f1).toBe(visionFactory);
      expect(f2).toBe(visionFactory);
      expect(importCalls).toBe(1);
      expect(importedUrls).toEqual([
        "http://127.0.0.1:8080/resources/viewer/bafyview1/viewer.mjs",
      ]);

      const badLoader = createBrowserViewerLoader(
        "http://127.0.0.1:8080/",
        () => Promise.resolve({}),
      );
      await expect(badLoader("bafybad", "viewer.mjs")).rejects.toThrow(
        /未导出 default 或 createViewer/,
      );

      // mountCraftBrowser missing DOM
      await expect(mountCraftBrowser()).rejects.toThrow(
        /bootstrap elements are missing/,
      );

      // mountCraftBrowser full hydration
      const inspection = makeFixtureInspection("synced");
      const rootDiv = document.createElement("div");
      rootDiv.id = "craft-root";
      const stateScript = document.createElement("script");
      stateScript.id = "craft-state";
      stateScript.type = "application/json";
      stateScript.textContent = JSON.stringify(inspection);
      document.body.append(rootDiv, stateScript);
      let closed = false;
      const mounted = await mountCraftBrowser({
        connect: () =>
          Promise.resolve({
            close() {
              closed = true;
            },
          }),
        importer: () => Promise.resolve({ createViewer: visionFactory }),
      });
      await act(async () => {
        await Promise.resolve();
      });
      mounted.unmount();
      expect(closed).toBe(true);
      rootDiv.remove();
      stateScript.remove();

      // SSR idle (no loadViewer) + unstarted + error state
      const emptyInspection: CraftInspection = {
        ...inspection,
        overallStatus: "error",
        nextFocusLevelId: "vision",
        levels: [
          {
            ...inspection.levels[0]!,
            status: "error",
            content: null,
            error: "Missing content/",
            skills: [],
          },
          {
            ...inspection.levels[1]!,
            status: "unstarted",
            content: null,
            inheritedFromLevelId: null,
          },
        ],
      };
      const el = await mount(
        createElement(CraftApp, { inspection: emptyInspection }),
      );
      expect(el.textContent).toContain("存在结构错误");
      expect(el.textContent).toContain("Missing content/");

      // Switch to instructions tab with empty skills
      const tabs = el.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      await act(async () => {
        tabs[1]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("本层未挂载 Skill");

      // Switch to unstarted level
      const buttons =
        el.querySelectorAll<HTMLButtonElement>(".craft-level-btn");
      await act(async () => {
        buttons[1]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("下层尚无已落定表达");

      // Switch to sample tab without loadViewer -> SSR placeholder
      const tabsAfter = el.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      await act(async () => {
        tabsAfter[2]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("正在初始化内嵌 Viewer");

      // Switch back to content tab
      await act(async () => {
        tabsAfter[0]?.click();
        await Promise.resolve();
      });
      expect(el.textContent).toContain("下层尚无已落定表达");

      // Test factory returning non-component & inheritedViaHardlink text
      const hardlinkInspection: CraftInspection = {
        ...makeFixtureInspection("level0"),
        levels: makeFixtureInspection("level0").levels.map((l) =>
          l.id === "structure" ? { ...l, inheritedViaHardlink: true } : l,
        ),
      };
      const nonComponentLoader: ViewerLoader = () =>
        Promise.resolve((() => 42) as unknown as CraftViewerFactory);
      const el2 = await mount(
        createElement(CraftApp, {
          inspection: hardlinkInspection,
          loadViewer: nonComponentLoader,
        }),
      );
      expect(el2.textContent).toContain("通过整壳硬链沿用");
      expect(el2.textContent).toContain("未返回有效的 React Component");

      // Empty levels + null overview + blueprint skill source
      const emptyLevelsInspection: CraftInspection = {
        ...inspection,
        blueprint: { ...inspection.blueprint, overview: null },
        levels: [],
        nextFocusLevelId: null,
      };
      const el3 = await mount(
        createElement(CraftApp, { inspection: emptyLevelsInspection }),
      );
      expect(el3.textContent).toContain("蓝图未定义任何楼层");

      // Blueprint-sourced skill & stale with null expectedBaseCid & loader rejection
      const bpSkillInspection: CraftInspection = {
        ...makeFixtureInspection("stale"),
        blueprint: { ...inspection.blueprint, overview: null },
        levels: [
          {
            ...makeFixtureInspection("stale").levels[1]!,
            expectedBaseCid: null,
            skills: [
              {
                name: "bp-skill",
                cid: "bafyskillbp",
                title: "蓝图技能",
                description: "默认技能",
                source: "blueprint",
              },
            ],
          },
        ],
        nextFocusLevelId: "structure",
      };
      const rejectLoader: ViewerLoader = () =>
        Promise.reject(new Error("Viewer network failure"));
      const el4 = await mount(
        createElement(CraftApp, {
          inspection: bpSkillInspection,
          loadViewer: rejectLoader,
        }),
      );
      expect(el4.textContent).toContain("(无)");
      expect(el4.textContent).toContain("Viewer network failure");
      const tabs4 = el4.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      await act(async () => {
        tabs4[1]?.click();
        await Promise.resolve();
      });
      expect(el4.textContent).toContain("蓝图默认");
    });
  },
);
