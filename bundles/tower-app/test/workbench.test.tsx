// @vitest-environment jsdom
import type { OpenSessionMeta } from "@ipab/open-sdk/editor/view";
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
import type { TowerClient, TowerSnapshot } from "../src/web/api.js";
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
    confirmConsensus: vi.fn<TowerClient["confirmConsensus"]>((input) => {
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
    }),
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
    setFocus: vi.fn<TowerClient["setFocus"]>((input) => {
      focusCalls.push(input.focus);
      model.project.state.focus = input.focus;
      return Promise.resolve(toSnapshot());
    }),
    publishFocusContext: vi.fn<TowerClient["publishFocusContext"]>(
      (_model, focus) => {
        publishedContexts.push(focus);
      },
    ),
    save: vi.fn<TowerClient["save"]>(() => {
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
    }),
    closeSession: vi.fn<TowerClient["closeSession"]>(() => {
      meta = { ...meta, status: "closed" };
      const snap = toSnapshot();
      for (const listener of listeners) listener(snap);
      return Promise.resolve();
    }),
  };

  return { client, focusCalls, publishedContexts };
}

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
    await clickButton(findButton(el, "直接重确认共识"));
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
    await clickButton(findButton(el, "Save"));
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
    await clickButton(findButton(el, "作为新层挂回塔尾"));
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
    await clickButton(findButton(el, "留意见待修订"));
    const fbInput = el.querySelector<HTMLTextAreaElement>(
      ".feedback-compose textarea",
    )!;
    await act(async () => {
      setValue(fbInput, "补充第 5 页关于自用 MVP 的说明");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "提交修订意见"));
    expect(el.textContent).toContain("补充第 5 页关于自用 MVP 的说明");

    await clickButton(findButton(el, "标记已解决"));
    expect(el.textContent).not.toContain("补充第 5 页关于自用 MVP 的说明");

    // Inline edit deliverable content
    await clickButton(findButton(el, "编辑内容"));
    const editorArea = el.querySelector<HTMLTextAreaElement>(".code-textarea")!;
    await act(async () => {
      setValue(editorArea, "# 精简版 6 页叙事大纲\n适配 12 分钟节奏。");
      await Promise.resolve();
    });
    await clickButton(findButton(el, "保存交付物并归约"));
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
  });
});
