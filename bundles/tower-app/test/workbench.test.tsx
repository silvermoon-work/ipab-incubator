// @vitest-environment jsdom
import type {
  EditorViewRuntime,
  OpenSaveResult,
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hashDeliverableContent,
  hashLayerPrompt,
  hashTowerModel,
  type FocusState,
  type TowerModel,
} from "../src/shared/model.js";
import {
  currentLowerBaseSnapshots,
  reduceTowerState,
} from "../src/shared/reducer.js";
import { createSlidesTowerReevalDemo } from "../src/shared/samples.js";
import {
  buildFocusModelContext,
  createRuntimeTowerClient,
  type TowerClient,
  type TowerSnapshot,
} from "../src/web/api.js";
import { mountTowerWorkbench, startTowerWorkbench } from "../src/web/main.js";
import { Workbench } from "../src/web/Workbench.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function createMockClient(initial: TowerModel) {
  const model: TowerModel = structuredClone(initial);
  const focusCalls: FocusState[] = [];
  const publishedContexts: FocusState[] = [];
  const listeners = new Set<(snapshot: TowerSnapshot) => void>();
  let meta: OpenSessionMeta = {
    revision: 0,
    confirmedCid: "bafy-initial-cid",
    dirty: false,
    readOnly: false,
    status: "open",
    target: null,
    pendingDraft: null,
  };

  const toSnapshot = (): TowerSnapshot => ({
    hash: hashTowerModel(model),
    project: structuredClone(model.project),
    blueprint: structuredClone(model.blueprint),
    deliverables: structuredClone(model.deliverables),
    reduced: reduceTowerState(model),
    meta: { ...meta },
  });

  const bump = () => {
    meta = { ...meta, revision: meta.revision + 1, dirty: true };
    const snap = toSnapshot();
    for (const listener of listeners) listener(snap);
    return snap;
  };

  const confirmConsensusMock = vi.fn<TowerClient["confirmConsensus"]>(
    (input) => {
      const idx = model.blueprint.layers.findIndex(
        (l) => l.id === input.layerId,
      );
      const layer = model.blueprint.layers[idx]!;
      const deliv = model.deliverables[layer.id]!;
      const baseSnapshots = currentLowerBaseSnapshots(model, idx);
      deliv.baseRefs = baseSnapshots;
      model.project.state.consensus[layer.id] = {
        achievedLevel: input.level ?? layer.consensusLevel,
        deliverableHash: hashDeliverableContent(deliv),
        promptHash: hashLayerPrompt(layer),
        promptSnapshot: layer.prompt,
        baseSnapshots,
        confirmedAt: "2026-12-14T12:00:00.000Z",
        confirmedBy: "director",
      };
      delete model.project.state.evaluations[layer.id];
      return Promise.resolve(bump());
    },
  );
  const setFocusMock = vi.fn<TowerClient["setFocus"]>((input) => {
    focusCalls.push(input.focus);
    model.project.state.focus = input.focus;
    return Promise.resolve(toSnapshot());
  });
  const saveMock = vi.fn<TowerClient["save"]>(() => {
    meta = {
      ...meta,
      dirty: false,
      confirmedCid: "bafy-saved-1",
    };
    const snap = toSnapshot();
    for (const listener of listeners) listener(snap);
    return Promise.resolve({
      status: "saved",
      bundleCid: "bafy-saved-1",
      revision: meta.revision,
      uri: null,
    });
  });
  const closeSessionMock = vi.fn<TowerClient["closeSession"]>(() => {
    meta = { ...meta, status: "closed" };
    const snap = toSnapshot();
    for (const listener of listeners) listener(snap);
    return Promise.resolve();
  });

  const client: TowerClient = {
    get initial() {
      return toSnapshot();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    putDeliverable: vi.fn<TowerClient["putDeliverable"]>((input) => {
      const idx = model.blueprint.layers.findIndex(
        (l) => l.id === input.layerId,
      );
      model.deliverables[input.layerId] = {
        kind: "tower-deliverable",
        version: 1,
        layerId: input.layerId,
        deliverableType: input.deliverableType,
        title: input.title,
        content: input.content,
        baseRefs: currentLowerBaseSnapshots(model, idx),
        updatedAt: "2026-12-14T12:00:00.000Z",
        updatedBy: input.updatedBy,
      };
      return Promise.resolve(bump());
    }),
    confirmConsensus: confirmConsensusMock,
    updateBlueprint: vi.fn<TowerClient["updateBlueprint"]>((input) => {
      model.blueprint.layers = input.layers;
      model.project.state.lastBlueprintChange = {
        actor: input.actor ?? "director",
        summary: input.changeSummary,
        at: "2026-12-14T12:00:00.000Z",
      };
      return Promise.resolve(bump());
    }),
    addFeedback: vi.fn<TowerClient["addFeedback"]>((input) => {
      model.project.state.feedback.push({
        id: `fb-${model.project.state.feedback.length + 1}`,
        layerId: input.layerId,
        message: input.message,
        ...(input.slideIndex !== undefined
          ? { slideIndex: input.slideIndex }
          : {}),
        createdAt: "2026-12-14T12:00:00.000Z",
        resolved: false,
      });
      return Promise.resolve(bump());
    }),
    resolveFeedback: vi.fn<TowerClient["resolveFeedback"]>((input) => {
      const item = model.project.state.feedback.find(
        (fb) => fb.id === input.feedbackId,
      );
      if (item) item.resolved = true;
      return Promise.resolve(bump());
    }),
    setFocus: setFocusMock,
    publishFocusContext: vi.fn<TowerClient["publishFocusContext"]>(
      (_model, focus) => {
        publishedContexts.push(focus);
      },
    ),
    save: saveMock,
    closeSession: closeSessionMock,
  };

  return {
    client,
    focusCalls,
    publishedContexts,
    mocks: {
      confirmConsensus: confirmConsensusMock,
      setFocus: setFocusMock,
      save: saveMock,
      closeSession: closeSessionMock,
    },
  };
}

describe("Tower focus model context", { tags: ["unit"] }, () => {
  it("puts the selected layer first and distinguishes it from the next action", () => {
    const model = createSlidesTowerReevalDemo();
    const context = buildFocusModelContext(model, {
      layerId: "idea-brief",
      pane: "deliverable",
      focusMode: false,
      slideIndex: 0,
    });

    expect(context.content?.[0]?.text).toMatch(
      /^L1 想法与受众定位｜已共识 · 交付物面\n/,
    );
    expect(context.content?.[0]?.text).toContain(
      "下一步建议（非当前选择）：L2 逐页叙事大纲",
    );
    expect(context.content?.[0]?.text).toContain("对照规则审阅当前交付物");
    expect(context.structuredContent).toMatchObject({
      projectTitle: model.project.title,
      layerId: "idea-brief",
      layerIndex: 0,
      layerName: "想法与受众定位",
      layerStatus: "consensus",
      pane: "deliverable",
      focusMode: false,
      slideIndex: 0,
      activeSlideId: null,
      activeSlideTitle: null,
      nextAction: { layerId: "story-outline" },
    });
  });

  it("front-loads the visible slide position and includes its precise locator", () => {
    const context = buildFocusModelContext(createSlidesTowerReevalDemo(), {
      layerId: "deck-slides",
      pane: "deliverable",
      focusMode: true,
      slideIndex: 4,
    });

    expect(context.content?.[0]?.text).toMatch(
      /^L3 · 5\/6 页 演示文稿 Slides｜待重估 · 交付物面 · 聚焦预览\n/,
    );
    expect(context.content?.[0]?.text).toContain("s5-workbench");
    expect(context.content?.[0]?.text).toContain("解释当前页");
    expect(context.content?.[0]?.text).toContain(
      "修改蓝图或确认共识仍需 Director 明确授权",
    );
    expect(context.structuredContent).toMatchObject({
      slideIndex: 4,
      activeSlideId: "s5-workbench",
      activeSlideTitle: "一个 Project Bundle，双端实时共享真相",
    });
  });

  it("does not describe a remembered slide as visible on the rule pane", () => {
    const context = buildFocusModelContext(createSlidesTowerReevalDemo(), {
      layerId: "deck-slides",
      pane: "rule",
      focusMode: false,
      slideIndex: 4,
    });

    expect(context.content?.[0]?.text).toMatch(
      /^L3 演示文稿 Slides｜待重估 · 规则面\n/,
    );
    expect(context.content?.[0]?.text).toContain("解释当前层规则");
    expect(context.content?.[0]?.text).not.toContain("s5-workbench");
    expect(context.structuredContent).toMatchObject({
      pane: "rule",
      slideIndex: 4,
      activeSlideId: null,
      activeSlideTitle: null,
    });
  });

  it("does not invent a slide or selected layer for stale focus", () => {
    const model = createSlidesTowerReevalDemo();
    const outsideDeck = buildFocusModelContext(model, {
      layerId: "deck-slides",
      pane: "deliverable",
      focusMode: false,
      slideIndex: 99,
    });
    expect(outsideDeck.content?.[0]?.text).not.toContain("100/6");
    expect(outsideDeck.structuredContent).toMatchObject({
      activeSlideId: null,
      activeSlideTitle: null,
    });

    const removedLayer = buildFocusModelContext(model, {
      layerId: "removed-layer",
      pane: "deliverable",
      focusMode: false,
    });
    expect(removedLayer.content?.[0]?.text).toMatch(
      /^共识之塔｜未选中有效层\n/,
    );
    expect(removedLayer.content?.[0]?.text).toContain("解释当前塔的下一步建议");
    expect(removedLayer.structuredContent).toMatchObject({
      layerName: null,
      layerIndex: null,
      activeSlideId: null,
    });
  });
});

describe("Director Workbench UI", { tags: ["unit"] }, () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
        await Promise.resolve();
      });
    }
    container?.remove();
    root = null;
    container = null;
  });

  async function renderWorkbench(client: TowerClient) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(createElement(Workbench, { client }));
      await Promise.resolve();
    });
    return container;
  }

  function findButton(rootEl: HTMLElement, text: string): HTMLButtonElement {
    const found = [...rootEl.querySelectorAll("button")].find((btn) =>
      btn.textContent.includes(text),
    );
    if (!found) throw new Error(`Button not found: ${text}`);
    return found;
  }

  async function clickButton(btn: HTMLButtonElement) {
    await act(async () => {
      btn.click();
      await Promise.resolve();
    });
  }

  it("renders inverted tower spine, shows re-evaluation & Slides preview, and syncs Focus Mode + Model Context", async () => {
    const { client, focusCalls, publishedContexts } = createMockClient(
      createSlidesTowerReevalDemo(),
    );
    const el = await renderWorkbench(client);

    // Inverted tower order L1 -> L2 -> L3
    const layerIndices = [...el.querySelectorAll(".layer-index")].map(
      (n) => n.textContent,
    );
    expect(layerIndices).toEqual(["L1", "L2", "L3"]);
    expect(el.textContent).toContain("2 层待重估");
    expect(el.textContent).toContain("Supervisor 重估建议");

    // Reconfirm L2 directly -> reduces reevaluationCount to 1
    await clickButton(findButton(el, "重确认"));
    expect(el.textContent).toContain("1 层待重估");

    // Select L3 (Slides) and inspect interactive slide stage
    await clickButton(findButton(el, "演示文稿 Slides"));
    expect(el.querySelector(".slide-stage")).not.toBeNull();
    expect(el.textContent).toContain("第 1 / 6 页");

    // Navigate to next slide -> syncs slideIndex=1 to both focus state and MCP model context
    await clickButton(findButton(el, "下一页"));
    expect(el.textContent).toContain("第 2 / 6 页");
    expect(focusCalls.at(-1)?.slideIndex).toBe(1);
    expect(publishedContexts.at(-1)?.slideIndex).toBe(1);

    // Enter Focus Mode -> hides tower spine & syncs focusMode=true
    await clickButton(findButton(el, "聚焦预览"));
    expect(el.querySelector(".tower-spine")).toBeNull();
    expect(focusCalls.at(-1)?.focusMode).toBe(true);

    // Exit Focus Mode & switch to Rule Pane
    await clickButton(findButton(el, "退出聚焦"));
    expect(el.querySelector(".tower-spine")).not.toBeNull();

    await clickButton(findButton(el, "规则面"));
    expect(el.textContent).toContain("规则面（Blueprint）");
    expect(el.textContent).toContain("Supervisor 经授权代改");

    // Trigger atomic Save and verify CID badge
    await clickButton(findButton(el, "保存"));
    expect(el.textContent).toContain("bafy-saved-1");
  });

  it("supports deleting a layer into the orphaned drawer and reattaching it", async () => {
    const { client } = createMockClient(createSlidesTowerReevalDemo());
    const el = await renderWorkbench(client);

    const deleteButtons = [
      ...el.querySelectorAll<HTMLButtonElement>('button[title^="删除本层"]'),
    ];
    expect(deleteButtons).toHaveLength(3);

    await clickButton(deleteButtons[1]!);
    expect(el.textContent).toContain("历史 / 未归属产物（1）");

    await clickButton(findButton(el, "历史 / 未归属产物（1）"));
    await clickButton(findButton(el, "6 页叙事大纲"));
    await clickButton(findButton(el, "挂回塔尾"));
    expect(el.textContent).toContain("历史 / 未归属产物（0）");
  });

  it("supports inline deliverable edit, inserting layers, and feedback cycle", async () => {
    const { client } = createMockClient(createSlidesTowerReevalDemo());
    const el = await renderWorkbench(client);

    const setValue = (
      node: HTMLInputElement | HTMLTextAreaElement,
      value: string,
    ) => {
      const proto =
        node instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && typeof desc.set === "function") {
        desc.set.bind(node)(value);
      }
      node.dispatchEvent(new Event("input", { bubbles: true }));
    };

    // Open feedback box on L2 and submit a comment
    await clickButton(findButton(el, "留意见"));
    const fbInput = el.querySelector<HTMLTextAreaElement>(
      ".feedback-compose textarea",
    )!;
    await act(async () => {
      setValue(fbInput, "补充第 5 页关于自用 MVP 的说明");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "提交意见"));
    expect(el.textContent).toContain("补充第 5 页关于自用 MVP 的说明");

    await clickButton(findButton(el, "已解决"));
    expect(el.textContent).not.toContain("补充第 5 页关于自用 MVP 的说明");

    // Inline edit deliverable content
    await clickButton(findButton(el, "编辑内容"));
    const editorArea = el.querySelector<HTMLTextAreaElement>(".code-textarea")!;
    await act(async () => {
      setValue(editorArea, "# 精简版 6 页叙事大纲\n适配 12 分钟节奏。");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "保存内容"));
    expect(el.textContent).toContain("精简版 6 页叙事大纲");

    // Insert a new layer at the end of the tower
    await clickButton(findButton(el, "+ 增层"));
    const insertName =
      el.querySelector<HTMLInputElement>(".insert-form input")!;
    const insertPrompt = el.querySelector<HTMLTextAreaElement>(
      ".insert-form textarea",
    )!;
    await act(async () => {
      setValue(insertName, "演讲逐字稿");
      setValue(insertPrompt, "根据 Slides 产出 12 分钟口语化逐字稿。");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "插入"));
    expect(el.querySelectorAll(".layer-index")).toHaveLength(4);
    expect(el.textContent).toContain("本层尚未生成交付物");

    // Empty layer manual fill -> cancel then submit
    await clickButton(findButton(el, "填入内容"));
    await clickButton(findButton(el, "取消"));
    await clickButton(findButton(el, "填入内容"));
    const titleInput = el.querySelector<HTMLInputElement>(
      ".deliverable-editor input",
    )!;
    const contentArea = el.querySelector<HTMLTextAreaElement>(
      ".deliverable-editor textarea",
    )!;
    await act(async () => {
      setValue(titleInput, "首版逐字稿");
      setValue(contentArea, "大家好，今天介绍共识之塔。");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "保存内容"));
    expect(el.textContent).toContain("首版逐字稿");
  });

  it("covers RulePane edits, SlidesPreview layouts/keys/notes, signal diff, focus navigation, layer reorder, and save/close branches", async () => {
    const { client, mocks } = createMockClient(createSlidesTowerReevalDemo());
    const el = await renderWorkbench(client);

    const setValue = (
      node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
      value: string,
    ) => {
      const proto =
        node instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : node instanceof HTMLSelectElement
            ? HTMLSelectElement.prototype
            : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && typeof desc.set === "function") {
        desc.set.bind(node)(value);
      }
      node.dispatchEvent(
        new Event(node instanceof HTMLSelectElement ? "change" : "input", {
          bubbles: true,
        }),
      );
    };

    // Select L3 (Slides), expand Prompt Diff signal detail
    await clickButton(findButton(el, "演示文稿 Slides"));
    await clickButton(findButton(el, "Prompt 已变 ▾"));
    expect(el.textContent).toContain("上次共识时的 Prompt");

    // Browse all 6 Slides layouts (cover, bullets, two-column, metrics, quote) via thumbnails, buttons & keyboard
    const thumbs = [...el.querySelectorAll<HTMLButtonElement>(".slide-thumb")];
    expect(thumbs).toHaveLength(6);
    for (const thumb of thumbs) {
      await clickButton(thumb);
    }
    expect(el.querySelector(".slide-quote")).not.toBeNull();

    // Navigate back with 上一页 and keyboard ArrowLeft / ArrowRight
    await clickButton(findButton(el, "上一页"));
    expect(el.textContent).toContain("第 5 / 6 页");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
      await Promise.resolve();
    });
    expect(el.textContent).toContain("第 4 / 6 页");
    expect(el.querySelector(".slide-metrics")).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      await Promise.resolve();
    });
    expect(el.textContent).toContain("第 5 / 6 页");

    // Toggle speaker notes
    await clickButton(findButton(el, "隐藏备注"));
    expect(el.querySelector(".slide-notes")).toBeNull();
    await clickButton(findButton(el, "显示备注"));
    expect(el.querySelector(".slide-notes")).not.toBeNull();

    // Focus mode: layer up/down & inline feedback submit via Enter
    await clickButton(findButton(el, "聚焦预览"));
    await clickButton(findButton(el, "留意见"));
    const focusFbInput = el.querySelector<HTMLInputElement>(
      ".focus-feedback-drawer input",
    )!;
    await act(async () => {
      // Arrow key inside input must not change slide
      focusFbInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      );
      setValue(focusFbInput, "第 5 页补一句自用约束");
      await Promise.resolve();
    });
    await act(async () => {
      focusFbInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await Promise.resolve();
    });
    await clickButton(findButton(el, "上一层"));
    expect(el.textContent).toContain("L2 · 逐页叙事大纲");
    await clickButton(findButton(el, "下一层"));
    expect(el.textContent).toContain("L3 · 演示文稿 Slides");
    await clickButton(findButton(el, "退出聚焦"));

    // Move L3 up and back down
    const moveUpButtons = [
      ...el.querySelectorAll<HTMLButtonElement>('button[title="上移"]'),
    ];
    await clickButton(moveUpButtons[2]!);
    const moveDownButtons = [
      ...el.querySelectorAll<HTMLButtonElement>('button[title="下移"]'),
    ];
    await clickButton(moveDownButtons[1]!);

    // Edit RulePane (name, type, level, prompt) and submit
    await clickButton(findButton(el, "规则面"));
    const nameInput = el.querySelector<HTMLInputElement>(
      ".rule-grid input:not([readonly])",
    )!;
    const selects = [
      ...el.querySelectorAll<HTMLSelectElement>(".rule-grid select"),
    ];
    const promptArea = el.querySelector<HTMLTextAreaElement>(
      ".rule-pane textarea",
    )!;
    await act(async () => {
      setValue(nameInput, "演示文稿 JSON");
      setValue(selects[0]!, "json");
      setValue(selects[1]!, "stakeholder");
      setValue(promptArea, "输出合法 JSON 结构。");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "保存规则"));
    expect(el.textContent).toContain("Director 修改");

    // Switch back to Deliverable Pane -> renders valid JSON preview
    await clickButton(findButton(el, "交付物面"));
    expect(el.querySelector(".raw-preview")).not.toBeNull();

    // Save unchanged, conflict, and error branches
    mocks.save.mockResolvedValueOnce({
      status: "unchanged",
      bundleCid: "bafy-same",
      revision: 1,
      uri: null,
    });
    await clickButton(findButton(el, "保存"));
    expect(el.textContent).toContain("当前没有未保存的变更");

    mocks.save.mockResolvedValueOnce({
      status: "conflict",
      uri: "ipab://local/test",
      baseCid: "bafy-base",
      localCid: "bafy-local",
      remoteCid: "bafy-remote",
      revision: 2,
    });
    await clickButton(findButton(el, "保存"));
    expect(el.textContent).toContain("保存冲突");

    mocks.save.mockRejectedValueOnce(new Error("网络断开"));
    await clickButton(findButton(el, "保存"));
    expect(el.textContent).toContain("网络断开");

    // Close session: cancel confirm first, then confirm
    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    await clickButton(findButton(el, "关闭会话"));
    expect(mocks.closeSession).not.toHaveBeenCalled();
    await clickButton(findButton(el, "关闭会话"));
    expect(mocks.closeSession).toHaveBeenCalledTimes(1);
    confirmSpy.mockRestore();
  });

  it("renders invalid deliverable callout and text deliverable preview", async () => {
    const model = createSlidesTowerReevalDemo();
    model.blueprint.layers[0]!.deliverableType = "text";
    model.blueprint.layers[1]!.deliverableType = "json";
    model.deliverables["story-outline"]!.content = "{broken";
    const { client } = createMockClient(model);
    const el = await renderWorkbench(client);

    // L2 starts selected (nextAction) and is invalid JSON
    expect(el.textContent).toContain("交付物与蓝图类型不合规");

    // Switch to L1 (text type) -> raw-preview
    await clickButton(findButton(el, "想法与受众定位"));
    expect(el.querySelector(".raw-preview")).not.toBeNull();
  });

  it("covers minimal slides, empty slides/json templates, focus confirm, insert form selects, and external updates/errors", async () => {
    const model = createSlidesTowerReevalDemo();
    delete model.project.state.focus;
    delete model.project.state.lastBlueprintChange;
    // Minimal 1-slide deck without theme/kicker/subtitle/notes/attribution
    model.deliverables["deck-slides"]!.content = JSON.stringify({
      title: "极简 deck",
      slides: [
        {
          id: "min-1",
          layout: "quote",
          title: "极简页",
          quote: { text: "少即是多" },
        },
      ],
    });
    // Empty slides layer & empty json layer to exercise template defaults
    model.blueprint.layers.push(
      {
        id: "empty-slides",
        name: "空 Slides",
        deliverableType: "slides",
        prompt: "生成 Slides",
        consensusLevel: "director",
      },
      {
        id: "empty-json",
        name: "空 JSON",
        deliverableType: "json",
        prompt: "生成 JSON",
        consensusLevel: "supervisor",
      },
    );

    const { client, mocks } = createMockClient(model);
    const el = await renderWorkbench(client);

    const setValue = (
      node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
      value: string,
    ) => {
      const proto =
        node instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : node instanceof HTMLSelectElement
            ? HTMLSelectElement.prototype
            : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && typeof desc.set === "function") {
        desc.set.bind(node)(value);
      }
      node.dispatchEvent(
        new Event(node instanceof HTMLSelectElement ? "change" : "input", {
          bubbles: true,
        }),
      );
    };

    // Empty orphan drawer message
    await clickButton(findButton(el, "历史 / 未归属产物（0）"));
    expect(el.textContent).toContain("删层后的旧交付物会自动保留在这里");

    // Minimal slide boundary navigation (PageUp / PageDown on 1-slide deck)
    await clickButton(findButton(el, "演示文稿 Slides"));
    expect(el.querySelector(".slide-notes")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp" }));
      await Promise.resolve();
    });

    // Focus mode markdown & confirm button in focus mode
    await clickButton(findButton(el, "逐页叙事大纲"));
    await clickButton(findButton(el, "聚焦预览"));
    expect(el.querySelector(".markdown-preview.is-focused")).not.toBeNull();
    await clickButton(findButton(el, "重确认"));
    await clickButton(findButton(el, "退出聚焦"));

    // Feedback box cancel button
    await clickButton(findButton(el, "留意见"));
    await clickButton(findButton(el, "取消"));
    expect(el.querySelector(".feedback-compose")).toBeNull();

    // Empty slides & json template defaults + blank title fallback
    await clickButton(findButton(el, "空 Slides"));
    await clickButton(findButton(el, "聚焦预览"));
    await clickButton(findButton(el, "填入内容"));
    const slideTitleInput = el.querySelector<HTMLInputElement>(
      ".deliverable-editor input",
    )!;
    await act(async () => {
      setValue(slideTitleInput, "   ");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "保存内容"));
    expect(el.textContent).toContain("空 Slides");
    await clickButton(findButton(el, "退出聚焦"));

    await clickButton(findButton(el, "空 JSON"));
    await clickButton(findButton(el, "填入内容"));
    expect(
      el.querySelector<HTMLTextAreaElement>(".deliverable-editor textarea")
        ?.value,
    ).toContain("{}");
    await clickButton(findButton(el, "取消"));

    // RulePane without lastBlueprintChange & single-field edit
    await clickButton(findButton(el, "规则面"));
    expect(el.textContent).not.toContain("最近蓝图变更");
    const rulePrompt = el.querySelector<HTMLTextAreaElement>(
      ".rule-pane textarea",
    )!;
    await act(async () => {
      setValue(rulePrompt, "仅更新 Prompt 文本");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "保存规则"));

    // Insert form via inline "+" button, select type/level, then cancel
    const inlineAddBtns = [
      ...el.querySelectorAll<HTMLButtonElement>(
        'button[title="在此层下方插入新层"]',
      ),
    ];
    await clickButton(inlineAddBtns[0]!);
    const insertSelects = [
      ...el.querySelectorAll<HTMLSelectElement>(".insert-form select"),
    ];
    await act(async () => {
      setValue(insertSelects[0]!, "slides");
      setValue(insertSelects[1]!, "stakeholder");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "取消"));

    // Orphan inspect -> 返回主线
    const deleteBtns = [
      ...el.querySelectorAll<HTMLButtonElement>('button[title^="删除本层"]'),
    ];
    await clickButton(deleteBtns[0]!);
    await clickButton(findButton(el, "演讲定位与受众定义"));
    await clickButton(findButton(el, "返回主线"));
    expect(el.querySelector(".pane-tabs")).not.toBeNull();

    // runAction error banner (Error & non-Error) + closeSession error banner
    mocks.confirmConsensus
      .mockRejectedValueOnce(new Error("共识冲突"))
      .mockRejectedValueOnce("未知异常");
    await clickButton(findButton(el, "演示文稿 Slides"));
    await clickButton(findButton(el, "重确认"));
    expect(el.textContent).toContain("共识冲突");
    await clickButton(findButton(el, "重确认"));
    expect(el.textContent).toContain("未知异常");

    // Duplicate layer name triggers makeLayerId collision suffix (-2)
    await clickButton(findButton(el, "+ 增层"));
    const dupName1 = el.querySelector<HTMLInputElement>(".insert-form input")!;
    const dupPrompt1 = el.querySelector<HTMLTextAreaElement>(
      ".insert-form textarea",
    )!;
    await act(async () => {
      setValue(dupName1, "中文新层");
      setValue(dupPrompt1, "规则 1");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "插入"));
    await clickButton(findButton(el, "+ 增层"));
    const dupName2 = el.querySelector<HTMLInputElement>(".insert-form input")!;
    const dupPrompt2 = el.querySelector<HTMLTextAreaElement>(
      ".insert-form textarea",
    )!;
    await act(async () => {
      setValue(dupName2, "中文新层");
      setValue(dupPrompt2, "规则 2");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "插入"));
    expect(
      client.initial.blueprint.layers.some((layer) => layer.id === "layer-2"),
    ).toBe(true);

    mocks.closeSession
      .mockRejectedValueOnce(new Error("关闭失败"))
      .mockRejectedValueOnce("非错误对象");
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    await clickButton(findButton(el, "关闭会话"));
    expect(el.textContent).toContain("关闭失败");
    await clickButton(findButton(el, "关闭会话"));
    expect(el.textContent).toContain("非错误对象");
    confirmSpy.mockRestore();

    // setFocus failure is swallowed (best-effort)
    mocks.setFocus.mockRejectedValueOnce(new Error("focus fail"));
    await clickButton(findButton(el, "逐页叙事大纲"));

    // save non-Error rejection
    mocks.save.mockRejectedValueOnce("保存异常");
    await clickButton(findButton(el, "保存"));
    expect(el.textContent).toContain("保存异常");
  });

  it("wraps EditorViewRuntime in createRuntimeTowerClient and mounts via main.tsx", async () => {
    const model = createSlidesTowerReevalDemo();
    const listeners = new Set<
      (state: OpenSessionViewState<TowerModel>) => void
    >();
    const currentState: OpenSessionViewState<TowerModel> = {
      model,
      meta: {
        revision: 0,
        confirmedCid: "bafy-init",
        dirty: false,
        readOnly: false,
        status: "open",
        target: null,
        pendingDraft: null,
      },
    };
    const apply = vi.fn<EditorViewRuntime<TowerModel>["apply"]>(() =>
      Promise.resolve({ content: [] }),
    );
    const scheduleModelContext = vi.fn<
      EditorViewRuntime<TowerModel>["scheduleModelContext"]
    >(() => Promise.resolve());
    const save = vi.fn<EditorViewRuntime<TowerModel>["save"]>(() =>
      Promise.resolve<OpenSaveResult>({
        status: "saved",
        bundleCid: "bafy-next",
        revision: 1,
        uri: null,
      }),
    );
    const close = vi.fn<EditorViewRuntime<TowerModel>["close"]>(() =>
      Promise.resolve(),
    );

    const runtime: EditorViewRuntime<TowerModel> = {
      get current() {
        return currentState;
      },
      hostContext: {},
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      subscribeHostContext: () => () => undefined,
      scheduleModelContext,
      query: () => Promise.resolve({ content: [] }),
      apply,
      save,
      close,
    };

    const client = createRuntimeTowerClient(runtime);
    expect(client.initial.project.title).toBe(model.project.title);

    const received: TowerSnapshot[] = [];
    const unsub = client.subscribe((snap) => received.push(snap));
    for (const listener of listeners) listener(currentState);
    expect(received).toHaveLength(1);
    unsub();

    await client.putDeliverable({
      expectedModelHash: client.initial.hash,
      layerId: "idea-brief",
      deliverableType: "markdown",
      title: "t",
      content: "c",
      updatedBy: "director",
    });
    await client.confirmConsensus({
      expectedModelHash: client.initial.hash,
      layerId: "idea-brief",
    });
    await client.updateBlueprint({
      expectedModelHash: client.initial.hash,
      layers: model.blueprint.layers,
      changeSummary: "sync",
    });
    await client.addFeedback({
      expectedModelHash: client.initial.hash,
      layerId: "idea-brief",
      message: "ok",
    });
    await client.resolveFeedback({
      expectedModelHash: client.initial.hash,
      feedbackId: "fb-1",
    });
    await client.setFocus({
      focus: { layerId: "idea-brief", pane: "deliverable", focusMode: false },
    });
    client.publishFocusContext(model, {
      layerId: "idea-brief",
      pane: "deliverable",
      focusMode: false,
    });
    expect(scheduleModelContext).toHaveBeenCalledTimes(1);
    expect((await client.save()).status).toBe("saved");
    await client.closeSession();
    expect(close).toHaveBeenCalledTimes(1);

    // Error propagation from runtime.apply
    apply.mockResolvedValueOnce({
      isError: true,
      content: [{ type: "text", text: "Hash conflict" }],
    });
    await expect(
      client.resolveFeedback({
        expectedModelHash: "bad",
        feedbackId: "fb-1",
      }),
    ).rejects.toThrow("Hash conflict");

    apply.mockResolvedValueOnce({ isError: true, content: [] });
    await expect(
      client.resolveFeedback({
        expectedModelHash: "bad",
        feedbackId: "fb-1",
      }),
    ).rejects.toThrow(/Operator resolve_feedback failed/);

    // mountTowerWorkbench & startTowerWorkbench missing root guard
    const mountEl = document.createElement("div");
    document.body.appendChild(mountEl);
    let unmount: (() => void) | undefined;
    await act(async () => {
      unmount = mountTowerWorkbench(mountEl, runtime);
      await Promise.resolve();
    });
    expect(mountEl.textContent).toContain("倒塔脊柱");
    await act(async () => {
      unmount?.();
      await Promise.resolve();
    });
    mountEl.remove();

    const emptyDoc = document.implementation.createHTMLDocument("empty");
    await expect(startTowerWorkbench(emptyDoc)).rejects.toThrow(
      /Missing #tower-root/,
    );
  });
});
