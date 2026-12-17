// @vitest-environment jsdom
import type {
  CallToolResult,
  EditorViewRuntime,
  McpAppHostContext,
  McpAppModelContextParams,
  OpenSaveResult,
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashBlueprintModel,
  type BlueprintLayer,
  type TowerBlueprint,
} from "../src/shared/model.js";
import {
  buildBlueprintModelContext,
  createRuntimeBlueprintClient,
  extractHostState,
} from "../src/web/api.js";
import { BlueprintEditor } from "../src/web/BlueprintEditor.js";
import { mountBlueprintEditor, startBlueprintEditor } from "../src/web/main.js";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const INITIAL_BLUEPRINT: TowerBlueprint = {
  kind: "tower-blueprint",
  version: 1,
  title: "两层标准蓝图",
  description: "用于 UI 交互测试的初始两层蓝图。",
  layers: [
    {
      id: "l1-brief",
      name: "需求定位",
      expectedSchemaCid: "bafyreib-note-01",
      typeLabel: "Open Note",
      prompt: "阐述目标与范围约束。",
      consensusLevel: "director",
    },
    {
      id: "l2-arch",
      name: "系统架构",
      expectedSchemaCid: "bafyreib-uml-02",
      typeLabel: "UML Studio",
      prompt: "输出状态机与关键时序图。",
      consensusLevel: "stakeholder",
    },
  ],
};

const BASE_META: OpenSessionMeta = {
  revision: 1,
  confirmedCid: "bafy-bp-init",
  dirty: false,
  readOnly: false,
  status: "open",
  target: null,
  pendingDraft: null,
};

function setControlValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function createMockRuntime(options?: {
  readonly model?: TowerBlueprint;
  readonly meta?: Partial<OpenSessionMeta>;
  readonly hostContext?: McpAppHostContext;
  readonly saveResult?: OpenSaveResult;
  readonly saveDelay?: boolean;
}) {
  let state: OpenSessionViewState<TowerBlueprint> = {
    model: options?.model ?? INITIAL_BLUEPRINT,
    meta: { ...BASE_META, ...options?.meta },
  };
  let hostContext: McpAppHostContext = options?.hostContext ?? {};

  const stateListeners = new Set<
    (next: OpenSessionViewState<TowerBlueprint>) => void
  >();
  const hostListeners = new Set<(ctx: McpAppHostContext) => void>();
  const callOrder: string[] = [];
  const modelContextCalls: Array<McpAppModelContextParams | null> = [];

  let resolvePendingSave: ((result: OpenSaveResult) => void) | null = null;

  const query = vi.fn((name: string): Promise<CallToolResult> => {
    callOrder.push(`query:${name}`);
    return Promise.resolve({
      content: [{ type: "text", text: "ok" }],
      structuredContent: {
        hash: hashBlueprintModel(state.model),
        blueprint: state.model,
      },
    });
  });

  const apply = vi.fn(
    (
      operator: string,
      input: Record<string, unknown>,
    ): Promise<CallToolResult> => {
      callOrder.push(`apply:${operator}`);
      const nextModel: TowerBlueprint = {
        kind: "tower-blueprint",
        version: 1,
        title: (input["title"] as string | undefined) ?? state.model.title,
        ...(typeof input["description"] === "string" &&
        input["description"].length > 0
          ? { description: input["description"] }
          : {}),
        layers: input["layers"] as BlueprintLayer[],
      };
      state = {
        model: nextModel,
        meta: {
          ...state.meta,
          revision: state.meta.revision + 1,
          dirty: true,
        },
      };
      for (const listener of stateListeners) {
        listener(state);
      }
      return Promise.resolve({
        content: [{ type: "text", text: "updated" }],
        structuredContent: {
          hash: hashBlueprintModel(nextModel),
          blueprint: nextModel,
        },
      });
    },
  );

  const save = vi.fn((): Promise<OpenSaveResult> => {
    callOrder.push("save");
    const defaultResult: OpenSaveResult = options?.saveResult ?? {
      status: "saved",
      bundleCid: "bafy-bp-saved-2",
      revision: state.meta.revision,
      uri: null,
    };
    const finish = (result: OpenSaveResult) => {
      if (result.status === "saved") {
        state = {
          ...state,
          meta: {
            ...state.meta,
            confirmedCid: result.bundleCid,
            dirty: false,
          },
        };
        for (const listener of stateListeners) {
          listener(state);
        }
      }
      return result;
    };
    if (options?.saveDelay) {
      return new Promise<OpenSaveResult>((resolve) => {
        resolvePendingSave = (res) => {
          resolve(finish(res));
        };
      });
    }
    return Promise.resolve(finish(defaultResult));
  });

  const close = vi.fn(() => {
    callOrder.push("close");
    return Promise.resolve();
  });

  const scheduleModelContext = vi.fn(
    (params: McpAppModelContextParams | null) => {
      modelContextCalls.push(params);
      return Promise.resolve();
    },
  );

  const runtime: EditorViewRuntime<TowerBlueprint> = {
    get current() {
      return state;
    },
    get hostContext() {
      return hostContext;
    },
    subscribe(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    subscribeHostContext(listener) {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    scheduleModelContext,
    createEmbeddedSessionHostBridge: vi.fn() as never,
    query,
    apply,
    save,
    close,
  };

  return {
    runtime,
    query,
    apply,
    save,
    close,
    scheduleModelContext,
    callOrder,
    modelContextCalls,
    pushMeta(patch: Partial<OpenSessionMeta>) {
      state = { ...state, meta: { ...state.meta, ...patch } };
      for (const listener of stateListeners) {
        listener(state);
      }
    },
    pushModel(nextModel: TowerBlueprint) {
      state = {
        ...state,
        model: nextModel,
        meta: { ...state.meta, revision: state.meta.revision + 1 },
      };
      for (const listener of stateListeners) {
        listener(state);
      }
    },
    pushHostContext(next: McpAppHostContext) {
      hostContext = next;
      for (const listener of hostListeners) {
        listener(hostContext);
      }
    },
    resolveSave(result?: OpenSaveResult) {
      resolvePendingSave?.(
        result ?? {
          status: "saved",
          bundleCid: "bafy-bp-saved-delayed",
          revision: state.meta.revision,
          uri: null,
        },
      );
      resolvePendingSave = null;
    },
  };
}

describe(
  "TC-03: Blueprint Editor standalone & embedded dual-use UI interactions",
  { tags: ["mock"] },
  () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it("renders clean initial state, adds unique layers, reorders linearly, deletes safely, and enforces 20-layer limit", () => {
      const mock = createMockRuntime();
      const client = createRuntimeBlueprintClient(mock.runtime);

      act(() => {
        root.render(<BlueprintEditor client={client} />);
      });

      // 1. Clean initial state
      const titleInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="蓝图标题"]',
      )!;
      expect(titleInput.value).toBe("两层标准蓝图");
      expect(
        container.querySelector('[data-testid="layer-count"]')?.textContent,
      ).toBe("2 层");

      const saveBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "保存",
      )!;
      expect(saveBtn.disabled).toBe(true);

      // Existing layer ID is locked (readOnly + disabled)
      const idInput =
        container.querySelector<HTMLInputElement>("#bp-layer-id")!;
      expect(idInput.value).toBe("l1-brief");
      expect(idInput.disabled).toBe(true);
      expect(idInput.readOnly).toBe(true);
      expect(
        container.querySelector('[data-testid="schema-mode-badge"]')
          ?.textContent,
      ).toBe("精确匹配");

      // 2. Add layer: unique slug ID, default open layer, Open Bundle, director, auto-selected & focused
      const addBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "+ 新增层",
      )!;
      act(() => {
        addBtn.click();
      });

      expect(
        container.querySelector('[data-testid="layer-count"]')?.textContent,
      ).toBe("3 层");
      const nameInput =
        container.querySelector<HTMLInputElement>("#bp-layer-name")!;
      expect(document.activeElement).toBe(nameInput);

      const newIdInput =
        container.querySelector<HTMLInputElement>("#bp-layer-id")!;
      expect(newIdInput.disabled).toBe(false);
      expect(newIdInput.value).toBe("layer-3");

      const typeInput =
        container.querySelector<HTMLInputElement>("#bp-layer-type")!;
      expect(typeInput.value).toBe("Open Bundle");

      const consensusSelect = container.querySelector<HTMLSelectElement>(
        "#bp-layer-consensus",
      )!;
      expect(consensusSelect.value).toBe("director");

      const schemaInput =
        container.querySelector<HTMLInputElement>("#bp-layer-schema")!;
      expect(schemaInput.value).toBe("");
      expect(
        container.querySelector('[data-testid="schema-mode-badge"]')
          ?.textContent,
      ).toBe("开放层");

      // Edit new layer fields + embed hints
      act(() => {
        setControlValue(nameInput, "交付验证");
        setControlValue(newIdInput, "l3-verify");
        setControlValue(typeInput, "Verification Bundle");
        setControlValue(consensusSelect, "supervisor");
        setControlValue(
          container.querySelector<HTMLTextAreaElement>("#bp-layer-prompt")!,
          "执行上线前核验。",
        );
        setControlValue(schemaInput, "bafyreib-custom");
      });
      expect(
        container.querySelector('[data-testid="schema-mode-badge"]')
          ?.textContent,
      ).toBe("精确匹配");

      // Clear expectedSchemaCid back to open layer
      act(() => {
        setControlValue(schemaInput, "   ");
      });
      expect(
        container.querySelector('[data-testid="schema-mode-badge"]')
          ?.textContent,
      ).toBe("开放层");

      // Toggle embed config group and edit embed hints
      const embedToggle =
        container.querySelector<HTMLButtonElement>(".bp-embed-toggle")!;
      act(() => {
        embedToggle.click();
      });
      act(() => {
        setControlValue(
          container.querySelector<HTMLInputElement>("#bp-embed-app-cid")!,
          "bafybei-custom-app",
        );
        setControlValue(
          container.querySelector<HTMLInputElement>("#bp-embed-view-uri")!,
          "ui://custom/view",
        );
        container
          .querySelector<HTMLInputElement>("#bp-embed-readonly")!
          .click();
      });

      // 3. Linear reorder bounds & swap
      const up1 = container.querySelector<HTMLButtonElement>(
        'button[aria-label="上移 L1"]',
      )!;
      const down3 = container.querySelector<HTMLButtonElement>(
        'button[aria-label="下移 L3"]',
      )!;
      const up3 = container.querySelector<HTMLButtonElement>(
        'button[aria-label="上移 L3"]',
      )!;
      expect(up1.disabled).toBe(true);
      expect(down3.disabled).toBe(true);
      expect(up3.disabled).toBe(false);

      // Move L3 up to L2, then move L2 back down to L3
      act(() => {
        up3.click();
      });
      let layerNames = [...container.querySelectorAll(".bp-layer-name")].map(
        (el) => el.textContent,
      );
      expect(layerNames).toEqual(["需求定位", "交付验证", "系统架构"]);

      act(() => {
        container
          .querySelector<HTMLButtonElement>('button[aria-label="下移 L2"]')!
          .click();
      });
      layerNames = [...container.querySelectorAll(".bp-layer-name")].map(
        (el) => el.textContent,
      );
      expect(layerNames).toEqual(["需求定位", "系统架构", "交付验证"]);

      // Delete non-selected L2 then selected L2 down to 1 layer
      act(() => {
        container
          .querySelector<HTMLButtonElement>('button[aria-label="删除 L2"]')!
          .click();
      });
      act(() => {
        container
          .querySelector<HTMLButtonElement>('button[aria-label="删除 L2"]')!
          .click();
      });
      expect(
        container.querySelector('[data-testid="layer-count"]')?.textContent,
      ).toBe("1 层");
      expect(
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="删除 L1"]',
        )!.disabled,
      ).toBe(true);

      // Add up to 20 layers -> consecutive unique IDs, + 新增层 disabled at 20
      for (let i = 0; i < 19; i++) {
        act(() => {
          addBtn.click();
        });
      }
      expect(
        container.querySelector('[data-testid="layer-count"]')?.textContent,
      ).toBe("20 层");
      expect(addBtn.disabled).toBe(true);
    });

    it("validates fields in real time and blocks invalid saves until corrected", () => {
      const mock = createMockRuntime();
      const client = createRuntimeBlueprintClient(mock.runtime);

      act(() => {
        root.render(<BlueprintEditor client={client} />);
      });

      const addBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "+ 新增层",
      )!;
      const saveBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "保存",
      )!;

      // Add a new layer so ID is editable
      act(() => {
        addBtn.click();
      });

      const nameInput =
        container.querySelector<HTMLInputElement>("#bp-layer-name")!;
      const idInput =
        container.querySelector<HTMLInputElement>("#bp-layer-id")!;
      const typeInput =
        container.querySelector<HTMLInputElement>("#bp-layer-type")!;
      const promptInput =
        container.querySelector<HTMLTextAreaElement>("#bp-layer-prompt")!;
      const titleInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="蓝图标题"]',
      )!;

      // Invalid uppercase ID
      act(() => {
        setControlValue(idInput, "Invalid_ID");
      });
      expect(container.textContent).toContain("仅允许小写字母");
      expect(saveBtn.disabled).toBe(true);

      // Duplicate ID
      act(() => {
        setControlValue(idInput, "l1-brief");
      });
      expect(container.textContent).toContain("与其他层重复");
      expect(saveBtn.disabled).toBe(true);

      // Empty title, name, typeLabel, prompt
      act(() => {
        setControlValue(idInput, "l3-clean");
        setControlValue(titleInput, "   ");
        setControlValue(nameInput, "");
        setControlValue(typeInput, "");
        setControlValue(promptInput, "");
      });
      expect(container.textContent).toContain("蓝图标题不能为空");
      expect(container.textContent).toContain("层名称不能为空");
      expect(container.textContent).toContain("类型标签不能为空");
      expect(container.textContent).toContain("层 Prompt 不能为空");
      expect(saveBtn.disabled).toBe(true);
      expect(mock.apply).not.toHaveBeenCalled();

      // Max-length validation errors
      const descToggle = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "说明",
      )!;
      act(() => {
        descToggle.click();
      });
      act(() => {
        setControlValue(titleInput, "标".repeat(201));
        setControlValue(
          container.querySelector<HTMLTextAreaElement>(
            "#bp-description-input",
          )!,
          "说".repeat(2001),
        );
        setControlValue(nameInput, "名".repeat(121));
        setControlValue(typeInput, "类".repeat(121));
        setControlValue(promptInput, "提".repeat(12001));
      });
      expect(container.textContent).toContain("蓝图标题不能超过 200 字符");
      expect(container.textContent).toContain("蓝图说明不能超过 2000 字符");
      expect(container.textContent).toContain("层名称不能超过 120 字符");
      expect(container.textContent).toContain("类型标签不能超过 120 字符");
      expect(container.textContent).toContain("层 Prompt 不能超过 12000 字符");
      expect(saveBtn.disabled).toBe(true);

      // Fix all errors -> Save becomes enabled
      act(() => {
        setControlValue(titleInput, "修正后的蓝图");
        setControlValue(
          container.querySelector<HTMLTextAreaElement>(
            "#bp-description-input",
          )!,
          "合法说明",
        );
        setControlValue(nameInput, "新层名称");
        setControlValue(typeInput, "Open Bundle");
        setControlValue(promptInput, "合法提示词内容");
      });
      expect(saveBtn.disabled).toBe(false);
    });

    it("executes two-step atomic save (update_blueprint -> save) with saving state and conflict feedback", async () => {
      const mock = createMockRuntime({ saveDelay: true });
      const client = createRuntimeBlueprintClient(mock.runtime);

      act(() => {
        root.render(<BlueprintEditor client={client} />);
      });

      // Open description drawer & edit title, description, and prompt
      const descToggle = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "说明",
      )!;
      act(() => {
        descToggle.click();
      });
      act(() => {
        setControlValue(
          container.querySelector<HTMLInputElement>(
            'input[aria-label="蓝图标题"]',
          )!,
          "已修订蓝图",
        );
        setControlValue(
          container.querySelector<HTMLTextAreaElement>(
            "#bp-description-input",
          )!,
          "补充了详细协作说明。",
        );
        setControlValue(
          container.querySelector<HTMLTextAreaElement>("#bp-layer-prompt")!,
          "修订后的 L1 提示词。",
        );
      });

      const saveBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "保存",
      )!;
      expect(saveBtn.disabled).toBe(false);
      expect(saveBtn.classList.contains("is-dirty")).toBe(true);

      await act(async () => {
        saveBtn.click();
        await Promise.resolve();
      });

      // While saving in flight, button shows 保存中…
      expect(saveBtn.textContent).toBe("保存中…");
      expect(saveBtn.disabled).toBe(true);

      // Verify update_blueprint was called before save with expectedModelHash & full draft
      expect(mock.callOrder).toEqual(["apply:update_blueprint", "save"]);
      expect(mock.apply).toHaveBeenCalledWith(
        "update_blueprint",
        expect.objectContaining({
          expectedModelHash: hashBlueprintModel(INITIAL_BLUEPRINT),
          title: "已修订蓝图",
          description: "补充了详细协作说明。",
        }),
      );

      // Complete save
      await act(async () => {
        mock.resolveSave({
          status: "saved",
          bundleCid: "bafy-bp-v2",
          revision: 2,
          uri: null,
        });
        await Promise.resolve();
      });

      expect(saveBtn.textContent).toBe("保存");
      expect(saveBtn.disabled).toBe(true);
      expect(container.textContent).toContain("已保存");

      // Also test save conflict banner
      const conflictMock = createMockRuntime({
        saveResult: {
          status: "conflict",
          uri: "ipab://swarm/bp",
          baseCid: "bafy-bp-init",
          localCid: "bafy-bp-local",
          remoteCid: "bafy-remote-999",
          revision: 2,
        },
      });
      const conflictClient = createRuntimeBlueprintClient(conflictMock.runtime);
      act(() => {
        root.render(<BlueprintEditor client={conflictClient} />);
      });
      act(() => {
        setControlValue(
          container.querySelector<HTMLInputElement>(
            'input[aria-label="蓝图标题"]',
          )!,
          "触发冲突标题",
        );
      });
      const conflictSaveBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "保存",
      )!;
      await act(async () => {
        conflictSaveBtn.click();
        await Promise.resolve();
      });
      expect(container.textContent).toContain("保存冲突");
      expect(container.textContent).toContain("bafy-remote-999");
    });

    it("enforces dual-channel readOnly (session meta + hostContext hot toggle) without losing unsaved draft", () => {
      const mock = createMockRuntime({
        hostContext: { ipab: { embedded: true, readOnly: false } },
      });
      const client = createRuntimeBlueprintClient(mock.runtime);

      act(() => {
        root.render(<BlueprintEditor client={client} />);
      });

      // Make an unsaved local edit first
      const titleInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="蓝图标题"]',
      )!;
      act(() => {
        setControlValue(titleInput, "未保存草稿标题");
      });

      // Channel A1: meta.readOnly = true
      act(() => {
        mock.pushMeta({ readOnly: true });
      });
      expect(
        container.querySelector('[data-testid="readonly-badge"]')?.textContent,
      ).toBe("只读");
      expect(titleInput.disabled).toBe(true);
      expect(
        [...container.querySelectorAll("button")].find(
          (btn) => btn.textContent === "+ 新增层",
        )!.disabled,
      ).toBe(true);
      expect(
        [...container.querySelectorAll("button")].find(
          (btn) => btn.textContent === "保存",
        )!.disabled,
      ).toBe(true);

      // Channel A2: meta.status = "closed" with meta.readOnly = false
      act(() => {
        mock.pushMeta({ readOnly: false, status: "closed" });
      });
      expect(
        container.querySelector('[data-testid="readonly-badge"]')?.textContent,
      ).toBe("只读");
      expect(titleInput.disabled).toBe(true);

      // Restore writable session
      act(() => {
        mock.pushMeta({ readOnly: false, status: "open" });
      });
      expect(
        container.querySelector('[data-testid="readonly-badge"]'),
      ).toBeNull();
      expect(titleInput.disabled).toBe(false);

      // Channel B: hostContext readOnly = true -> locks controls
      act(() => {
        mock.pushHostContext({ ipab: { embedded: true, readOnly: true } });
      });
      expect(
        container.querySelector('[data-testid="readonly-badge"]')?.textContent,
      ).toBe("只读");
      expect(titleInput.disabled).toBe(true);

      // Hot-toggle hostContext readOnly back to false -> re-enables AND preserves unsaved draft!
      act(() => {
        mock.pushHostContext({ ipab: { embedded: true, readOnly: false } });
      });
      expect(
        container.querySelector('[data-testid="readonly-badge"]'),
      ).toBeNull();
      expect(titleInput.disabled).toBe(false);
      expect(titleInput.value).toBe("未保存草稿标题");
      expect(mock.apply).not.toHaveBeenCalled();
      expect(mock.save).not.toHaveBeenCalled();
    });

    it("distinguishes standalone vs embedded close button and publishes model context on selection and dirty changes", async () => {
      // Standalone mode: Close button visible and invokes runtime.close()
      const standalone = createMockRuntime({ hostContext: {} });
      const standaloneClient = createRuntimeBlueprintClient(standalone.runtime);
      act(() => {
        root.render(<BlueprintEditor client={standaloneClient} />);
      });

      const closeBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "关闭",
      );
      expect(closeBtn).toBeDefined();
      act(() => {
        closeBtn!.click();
      });
      expect(standalone.close).toHaveBeenCalledTimes(1);

      // Model context synced on initial render, layer switch, and dirty change
      expect(standalone.modelContextCalls.at(-1)?.structuredContent).toEqual({
        title: "两层标准蓝图",
        layerId: "l1-brief",
        layerCount: 2,
        dirty: false,
      });

      // Switch to L2
      const layerButtons =
        container.querySelectorAll<HTMLButtonElement>(".bp-layer-select");
      act(() => {
        layerButtons[1]!.click();
      });
      expect(standalone.modelContextCalls.at(-1)?.structuredContent).toEqual({
        title: "两层标准蓝图",
        layerId: "l2-arch",
        layerCount: 2,
        dirty: false,
      });

      // Edit title -> dirty becomes true in model context
      act(() => {
        setControlValue(
          container.querySelector<HTMLInputElement>(
            'input[aria-label="蓝图标题"]',
          )!,
          "上下文同步蓝图",
        );
      });
      expect(standalone.modelContextCalls.at(-1)?.structuredContent).toEqual({
        title: "上下文同步蓝图",
        layerId: "l2-arch",
        layerCount: 2,
        dirty: true,
      });

      // Embedded mode: Close button hidden
      const embedded = createMockRuntime({
        hostContext: { ipab: { embedded: true, readOnly: false } },
      });
      const embeddedClient = createRuntimeBlueprintClient(embedded.runtime);
      act(() => {
        root.render(<BlueprintEditor client={embeddedClient} />);
      });
      expect(
        [...container.querySelectorAll("button")].find(
          (btn) => btn.textContent === "关闭",
        ),
      ).toBeUndefined();

      // Verify readBlueprint & extractHostState fallback + mount helper
      const readSnap = await standaloneClient.readBlueprint();
      expect(readSnap.blueprint.title).toBe("两层标准蓝图");
      expect(extractHostState({ embedded: true, readOnly: true })).toEqual({
        embedded: true,
        readOnly: true,
      });
      expect(extractHostState(undefined)).toEqual({
        embedded: false,
        readOnly: false,
      });

      const mountTarget = document.createElement("div");
      document.body.appendChild(mountTarget);
      let dispose: (() => void) | undefined;
      act(() => {
        dispose = mountBlueprintEditor(mountTarget, standalone.runtime);
      });
      expect(mountTarget.querySelector(".bp-shell")).not.toBeNull();
      act(() => {
        dispose?.();
      });
      mountTarget.remove();

      await expect(startBlueprintEditor(document)).rejects.toThrow(
        /Missing #blueprint-root/,
      );

      // Additional edge-case coverage: remote sync, error handling, meta.dirty save-only, API fallbacks
      const remoteMock = createMockRuntime({
        meta: { dirty: true },
      });
      const remoteClient = createRuntimeBlueprintClient(remoteMock.runtime);
      act(() => {
        root.render(<BlueprintEditor client={remoteClient} />);
      });
      // Remote model update while locally clean syncs draft
      act(() => {
        remoteMock.pushModel({
          ...INITIAL_BLUEPRINT,
          title: "远端同步标题",
        });
      });
      expect(
        container.querySelector<HTMLInputElement>(
          'input[aria-label="蓝图标题"]',
        )!.value,
      ).toBe("远端同步标题");

      // Save when meta.dirty === true and local draft is clean calls save() directly without update_blueprint
      const directSaveBtn = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "保存",
      )!;
      await act(async () => {
        directSaveBtn.click();
        await Promise.resolve();
      });
      expect(remoteMock.apply).not.toHaveBeenCalled();
      expect(remoteMock.save).toHaveBeenCalledTimes(1);

      // Remote update while locally dirty preserves unsaved local draft
      act(() => {
        setControlValue(
          container.querySelector<HTMLInputElement>(
            'input[aria-label="蓝图标题"]',
          )!,
          "本地优先草稿",
        );
      });
      act(() => {
        remoteMock.pushModel({
          ...INITIAL_BLUEPRINT,
          title: "远端覆盖尝试",
        });
      });
      expect(
        container.querySelector<HTMLInputElement>(
          'input[aria-label="蓝图标题"]',
        )!.value,
      ).toBe("本地优先草稿");

      // Error thrown during save displays inline error message
      remoteMock.apply.mockRejectedValueOnce(new Error("CAS conflict error"));
      await act(async () => {
        [...container.querySelectorAll("button")]
          .find((btn) => btn.textContent === "保存")!
          .click();
        await Promise.resolve();
      });
      expect(container.textContent).toContain("CAS conflict error");

      // API helper edge branches: isError with text, isError empty fallback, missing structuredContent fallback, blank model context
      remoteMock.query.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "read failed text" }],
      });
      await expect(remoteClient.readBlueprint()).rejects.toThrow(
        "read failed text",
      );

      remoteMock.query.mockResolvedValueOnce({
        isError: true,
        content: [],
      });
      await expect(remoteClient.readBlueprint()).rejects.toThrow(
        "Query read_blueprint failed.",
      );

      remoteMock.query.mockResolvedValueOnce({
        content: [],
      });
      const fallbackRead = await remoteClient.readBlueprint();
      expect(fallbackRead.blueprint.title).toBe("远端覆盖尝试");

      remoteMock.apply.mockResolvedValueOnce({
        content: [],
      });
      const fallbackUpdate = await remoteClient.updateBlueprint({
        expectedModelHash: fallbackRead.hash,
        layers: INITIAL_BLUEPRINT.layers,
      });
      expect(fallbackUpdate.hash).toBe(
        hashBlueprintModel(remoteMock.runtime.current.model),
      );

      const blankCtx = buildBlueprintModelContext({
        title: "   ",
        selectedLayerId: null,
        layerCount: 1,
        dirty: false,
      });
      expect(blankCtx.content?.[0]?.text).toContain("(未命名蓝图)");
      expect(blankCtx.content?.[0]?.text).toContain("未选中层");
    });
  },
);
