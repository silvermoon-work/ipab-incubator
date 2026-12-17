// @vitest-environment jsdom
import {
  bootViewer,
  type ViewerCitationsDirective,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type * as ViewerView from "@ipab/viewer-sdk/view";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TowerBlueprint } from "../src/shared/model.js";
import { mountBlueprintEditor, startBlueprintEditor } from "../src/web/main.js";

vi.mock("@ipab/viewer-sdk/view", async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerView>()),
  bootViewer: vi.fn(),
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const INITIAL_BLUEPRINT: TowerBlueprint = {
  kind: "tower-blueprint",
  version: 1,
  title: "两层标准蓝图",
  description: "用于只读视图与双向引用测试。",
  layers: [
    {
      id: "l1-brief",
      name: "需求定位",
      expectedSchemaCid: null,
      typeLabel: "Open Bundle",
      prompt: "阐述目标与范围约束。",
      consensusLevel: "director",
    },
    {
      id: "l2-arch",
      name: "系统架构",
      expectedSchemaCid: "bafy-schema",
      typeLabel: "UML Studio",
      prompt: "输出状态机与关键时序图。",
      consensusLevel: "stakeholder",
      embed: {
        appCid: "bafy-app",
        viewUri: "ui://uml/view",
        defaultReadOnly: true,
      },
    },
  ],
};

function createRuntime() {
  let state: ViewerSessionState<TowerBlueprint> = {
    model: INITIAL_BLUEPRINT,
    meta: {
      revision: 1,
      confirmedCid: "bafy-bp-init",
      dirty: false,
      readOnly: false,
      status: "open",
      bundle: { cid: "bafy-bp-init", typeCid: "bafy-type" },
      target: null,
      pendingDraft: null,
    },
  };
  const listeners = new Set<
    (next: ViewerSessionState<TowerBlueprint>) => void
  >();
  const runtime = {
    get current() {
      return state;
    },
    hostContext: {},
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeHostContext: () => () => {},
    scheduleModelContext: vi.fn<
      ViewerRuntime<TowerBlueprint>["scheduleModelContext"]
    >(() => Promise.resolve()),
    sendMessage: vi.fn(() => Promise.resolve()),
    createEmbeddedSessionHostBridge: vi.fn(),
    query: vi.fn<ViewerRuntime<TowerBlueprint>["query"]>(),
    close: vi.fn(() => Promise.resolve()),
  } satisfies ViewerRuntime<TowerBlueprint>;
  return {
    runtime,
    listeners,
    emit: (next: ViewerSessionState<TowerBlueprint>) => {
      state = next;
      for (const listener of listeners) listener(next);
    },
  };
}

let dispose: (() => void) | undefined;
afterEach(() => {
  act(() => dispose?.());
  dispose = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

function mount(citations?: ViewerCitationsDirective) {
  const env = createRuntime();
  if (citations) {
    env.emit({
      ...env.runtime.current,
      meta: { ...env.runtime.current.meta, citations },
    });
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    dispose = mountBlueprintEditor(container, env.runtime);
  });
  const shadow = document.querySelector(
    "[data-ipab-selection-host]",
  )!.shadowRoot!;
  return { ...env, container, shadow };
}

function click(element: Element | null) {
  expect(element).not.toBeNull();
  act(() => {
    element!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function anchor(container: HTMLElement, locator: string): HTMLElement {
  return container.querySelector<HTMLElement>(
    `[data-ipab-target="${locator}"]`,
  )!;
}

describe("read-only Blueprint Viewer", { tags: ["mock"] }, () => {
  it("renders all fields and session state without editing or save controls; navigation still works", () => {
    const { container, runtime } = mount();
    expect(
      container.querySelector(
        "input, textarea, select, form, [contenteditable=true]",
      ),
    ).toBeNull();
    expect(
      [...container.querySelectorAll("button")].map(
        (button) => button.textContent,
      ),
    ).toEqual(["1. 需求定位", "2. 系统架构"]);
    expect(container.textContent).toContain("只读");
    expect(container.textContent).toContain("revision: 1");
    expect(container.textContent).toContain("dirty: false");
    expect(container.textContent).toContain("confirmedCid: bafy-bp-init");
    expect(container.textContent).toContain("开放类型");
    expect(container.textContent).toContain("bafy-app");
    for (const element of container.querySelectorAll("[data-ipab-target]")) {
      expect(element.getAttribute("data-ipab-label")).toBeTruthy();
      expect(element.getAttribute("data-ipab-kind")).toBeTruthy();
      expect(element.hasAttribute("data-ipab-excerpt")).toBe(true);
    }
    expect(anchor(container, "blueprint").getAttribute("data-ipab-kind")).toBe(
      "canvas",
    );
    expect(
      anchor(container, "blueprint/layers/l2-arch").getAttribute(
        "data-ipab-kind",
      ),
    ).toBe("node");
    const scroll = vi.fn();
    anchor(container, "blueprint/layers/l2-arch").scrollIntoView = scroll;
    click(container.querySelectorAll("button")[1]!);
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement).toBe(
      anchor(container, "blueprint/layers/l2-arch"),
    );
    expect(
      container.querySelectorAll("button")[1]!.getAttribute("aria-current"),
    ).toBe("true");
    expect(runtime.query).not.toHaveBeenCalled();
    expect("apply" in runtime).toBe(false);
    expect("save" in runtime).toBe(false);
  });

  it("picks [1]/[2], publishes locators and excerpts, and renders Agent citation focus/panel/picking directives", async () => {
    const { container, runtime, emit, shadow } = mount();
    click(shadow.querySelector('[data-action="toggle-panel"]'));
    click(anchor(container, "blueprint/title"));
    click(anchor(container, "blueprint/layers/l2-arch/prompt"));
    expect(shadow.querySelector('[data-ref="1"]')?.textContent).toContain(
      "[1]",
    );
    expect(shadow.querySelector('[data-ref="2"]')?.textContent).toContain(
      "[2]",
    );
    await vi.waitFor(() => {
      expect(
        runtime.scheduleModelContext.mock.lastCall?.[0]?.structuredContent,
      ).toMatchObject({
        citations: [
          {
            ref: 1,
            locator: "blueprint/title",
            excerpt: INITIAL_BLUEPRINT.title,
          },
          {
            ref: 2,
            locator: "blueprint/layers/l2-arch/prompt",
          },
        ],
      });
    });
    const field = anchor(container, "blueprint/layers/l1-brief/prompt");
    vi.spyOn(field, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 20, 120, 60),
    );
    const scroll = vi.fn();
    field.scrollIntoView = scroll;
    const before = runtime.current;
    act(() => {
      emit({
        ...before,
        meta: {
          ...before.meta,
          citations: {
            seq: 1,
            citations: [
              { locator: "blueprint/layers/l1-brief/prompt", ref: 2 },
            ],
            panelOpen: true,
            picking: true,
            focus: 2,
          },
        },
      });
    });
    expect(shadow.querySelector('[data-ref="1"]')).toBeNull();
    expect(
      shadow.querySelector('[data-ref="2"]')?.getAttribute("data-focused"),
    ).toBe("true");
    expect(
      shadow
        .querySelector('[data-action="pick"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      shadow
        .querySelector('[data-action="toggle-panel"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(scroll).toHaveBeenCalled();
    expect(shadow.querySelector(".box-selected")).not.toBeNull();
    expect(shadow.querySelector(".box-pulse")).not.toBeNull();
    expect(shadow.querySelector(".box-ref-badge")?.textContent).toBe("[2]");
    expect(runtime.current.meta.revision).toBe(before.meta.revision);
    expect(runtime.current.meta.dirty).toBe(false);
    expect(shadow.querySelector("style")?.textContent).toContain("z-index: 30");
    expect(shadow.querySelector("style")?.textContent).toContain("z-index: 40");
  });

  it("resolves initial Agent citations only after the Blueprint DOM is mounted", () => {
    const { shadow, runtime } = mount({
      seq: 1,
      citations: [{ locator: "blueprint/layers/l2-arch/prompt", ref: 1 }],
      panelOpen: true,
      focus: 1,
      scroll: false,
    });
    expect(
      shadow.querySelector('[data-ref="1"]')?.getAttribute("data-focused"),
    ).toBe("true");
    expect(
      runtime.scheduleModelContext.mock.lastCall?.[0]?.structuredContent,
    ).toMatchObject({
      citations: [
        {
          ref: 1,
          locator: "blueprint/layers/l2-arch/prompt",
          excerpt: INITIAL_BLUEPRINT.layers[1]!.prompt,
        },
      ],
    });
  });

  it("syncs citations after React updates, prunes removed nodes, clears on load_bundle and disposes subscriptions", () => {
    const { container, runtime, emit, shadow, listeners } = mount();
    click(shadow.querySelector('[data-action="toggle-panel"]'));
    click(anchor(container, "blueprint/title"));
    click(anchor(container, "blueprint/layers/l2-arch"));
    act(() => {
      emit({
        model: {
          ...INITIAL_BLUEPRINT,
          title: "Agent 已更新",
          layers: [INITIAL_BLUEPRINT.layers[0]!],
        },
        meta: { ...runtime.current.meta, revision: 2, dirty: true },
      });
    });
    expect(container.textContent).toContain("Agent 已更新");
    expect(container.textContent).toContain("revision: 2");
    expect(container.textContent).toContain("dirty: true");
    expect(
      runtime.scheduleModelContext.mock.lastCall?.[0]?.structuredContent,
    ).toMatchObject({
      citations: [
        { ref: 1, locator: "blueprint/title", excerpt: "Agent 已更新" },
      ],
    });
    expect(shadow.querySelector('[data-ref="2"]')).toBeNull();
    act(() => {
      emit({
        ...runtime.current,
        meta: {
          ...runtime.current.meta,
          revision: 3,
          dirty: false,
          confirmedCid: "bafy-bp-loaded",
          bundle: { cid: "bafy-bp-loaded", typeCid: "bafy-type" },
        },
      });
    });
    expect(container.textContent).toContain("confirmedCid: bafy-bp-loaded");
    expect(shadow.querySelector("[data-ref]")).toBeNull();
    act(() => dispose?.());
    dispose = undefined;
    expect(listeners.size).toBe(0);
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });

  it("boots with the read-only Viewer SDK and rejects a missing mount point", async () => {
    await expect(startBlueprintEditor(document)).rejects.toThrow(
      "Missing #blueprint-root",
    );
    const container = document.createElement("div");
    container.id = "blueprint-root";
    document.body.appendChild(container);
    vi.mocked(bootViewer).mockResolvedValueOnce({ dispose: vi.fn() });
    await startBlueprintEditor(document);
    expect(bootViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        container,
        mount: mountBlueprintEditor,
      }),
    );
  });
});
