// @vitest-environment jsdom
import type {
  CallToolResult,
  McpAppHostContext,
  ViewerRuntime,
  ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArenaModel } from "../src/shared/model.js";
import { ArenaApp } from "../src/web/ArenaApp.js";
import {
  isArenaCitationValid,
  parseArenaCitation,
} from "../src/web/citations.js";
import { mountArenaViewer, startArenaViewer } from "../src/web/main.js";
import { sampleArenaModel, sampleProposalDoc } from "./fixtures.js";

function createMockRuntime(
  initialModel: unknown = sampleArenaModel(),
  queryImpl?: (name: string, input: unknown) => Promise<CallToolResult>,
): {
  runtime: ViewerRuntime<ArenaModel>;
  emitState: (model: unknown) => void;
  emitHost: (ctx: McpAppHostContext) => void;
} {
  let current: ViewerSessionState<ArenaModel> = {
    model: initialModel as ArenaModel,
    meta: {
      revision: 1,
      confirmedCid:
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
      dirty: false,
      readOnly: true,
      status: "open",
      bundle: {
        cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
        typeCid: "bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
      },
      target: null,
      pendingDraft: null,
      viewState: null,
      viewStateSeq: 0,
    },
  };
  let hostContext: McpAppHostContext = { theme: "light" };
  const stateListeners = new Set<
    (next: ViewerSessionState<ArenaModel>) => void
  >();
  const hostListeners = new Set<(ctx: McpAppHostContext) => void>();

  const runtime = {
    get current() {
      return current;
    },
    get hostContext() {
      return hostContext;
    },
    subscribe(listener: (next: ViewerSessionState<ArenaModel>) => void) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    subscribeHostContext(listener: (ctx: McpAppHostContext) => void) {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    query: vi.fn((name: string, input: unknown) => {
      if (queryImpl) return queryImpl(name, input);
      const docPath =
        typeof input === "object" && input !== null && "docPath" in input
          ? String((input as { docPath: string }).docPath)
          : "docs/requirements.md";
      const doc = sampleProposalDoc(docPath);
      return Promise.resolve({
        content: [{ type: "text", text: doc.content }],
        structuredContent: doc as unknown as Record<string, unknown>,
      });
    }),
    apply: vi.fn(() => Promise.resolve({ content: [] })),
    save: vi.fn(() => Promise.resolve({ content: [] })),
    close: vi.fn(() => Promise.resolve()),
    setViewState: vi.fn(() => Promise.resolve()),
    scheduleModelContext: vi.fn(() => Promise.resolve()),
    app: {
      callServerTool: vi.fn(),
      updateModelContext: vi.fn(),
    },
  } as unknown as ViewerRuntime<ArenaModel>;

  return {
    runtime,
    emitState(model) {
      current = {
        ...current,
        model: model as ArenaModel,
        meta: { ...current.meta, revision: current.meta.revision + 1 },
      };
      for (const listener of stateListeners) listener(current);
    },
    emitHost(ctx) {
      hostContext = ctx;
      for (const listener of hostListeners) listener(ctx);
    },
  };
}

describe("design-arena citations", { tags: ["unit"] }, () => {
  it("parses and validates all citation locator types", () => {
    const model = sampleArenaModel();
    expect(parseArenaCitation("arena/round/round-1/candidate/A")).toEqual({
      kind: "candidate",
      roundId: "round-1",
      blindId: "A",
    });
    expect(parseArenaCitation("arena/round/round-1/judge/judge-1")).toEqual({
      kind: "judge",
      roundId: "round-1",
      judgeId: "judge-1",
    });
    expect(parseArenaCitation("arena/round/round-1/score/judge-1/A")).toEqual({
      kind: "score",
      roundId: "round-1",
      judgeId: "judge-1",
      blindId: "A",
    });
    expect(
      parseArenaCitation("arena/doc/docs%2Frequirements.md/heading/h-1"),
    ).toEqual({
      kind: "doc",
      docPath: "docs/requirements.md",
    });
    expect(parseArenaCitation("invalid/locator")).toBeNull();
    expect(parseArenaCitation("arena/doc/%E0%A4%A/heading/h-1")).toBeNull();

    expect(isArenaCitationValid("arena/round/round-1/candidate/A", model)).toBe(
      true,
    );
    expect(isArenaCitationValid("arena/round/round-1/candidate/Z", model)).toBe(
      false,
    );
    expect(
      isArenaCitationValid("arena/round/round-1/judge/judge-1", model),
    ).toBe(true);
    expect(
      isArenaCitationValid("arena/round/round-1/score/judge-1/A", model),
    ).toBe(true);
    expect(
      isArenaCitationValid(
        "arena/doc/docs%2Frequirements.md/heading/h-1",
        model,
      ),
    ).toBe(true);
    expect(
      isArenaCitationValid("arena/doc/docs%2Fmissing.md/heading/h-1", model),
    ).toBe(false);
    expect(isArenaCitationValid("arena/round/missing/candidate/A", model)).toBe(
      false,
    );
    expect(isArenaCitationValid("arena/round/round-1/candidate/A", null)).toBe(
      false,
    );
  });
});

describe("ArenaApp UI", { tags: ["mock"] }, () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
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

  it("renders leaderboard, switches rounds, inspects judge matrix/heatmap, and reads proposals", async () => {
    const { runtime, emitHost, emitState } = createMockRuntime();
    await act(async () => {
      root.render(<ArenaApp runtime={runtime} />);
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Kernel API Design Arena");
    expect(container.textContent).toContain("Model Alpha");
    expect(container.textContent).toContain("Model Beta");

    // Switch to Round 2
    const round2Btn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent.includes("Round 2: Evolution"),
    );
    expect(round2Btn).toBeDefined();
    act(() => {
      round2Btn?.click();
    });
    expect(container.textContent).toContain("v2: Model Alpha");
    expect(container.textContent).toContain("Anchor");

    // Switch to Judge Matrix & Heatmap
    const judgesTab = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Judge Matrix & Heatmap",
    );
    act(() => {
      judgesTab?.click();
    });
    expect(container.textContent).toContain("Per-Judge Ranking Matrix");
    expect(container.textContent).toContain("Isolated Score Heatmap");
    expect(container.textContent).toContain("Clear evolution.");

    // Filter critiques
    const selects = container.querySelectorAll("select");
    expect(selects.length).toBe(2);
    act(() => {
      selects[0]!.value = "B";
      selects[0]!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("Still strong anchor.");

    // Open Requirements Spec in Proposal Reader
    const reqBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Requirements Spec",
    );
    await act(async () => {
      reqBtn?.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Clean microkernel design.");

    // Host theme update & invalid state handling
    act(() => {
      emitHost({ theme: "dark" });
    });
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => {
      emitState({ broken: true });
    });
    expect(container.textContent).toContain(
      "Invalid design arena bundle payload.",
    );
  });

  it("mounts via mountArenaViewer and rejects missing #arena-root in startArenaViewer", async () => {
    const { runtime } = createMockRuntime();
    const mountEl = document.createElement("div");
    let dispose: (() => void) | undefined;
    act(() => {
      dispose = mountArenaViewer(mountEl, runtime);
    });
    expect(mountEl.textContent).toContain("Kernel API Design Arena");
    act(() => {
      dispose?.();
    });

    await expect(startArenaViewer(document)).rejects.toThrow(
      "Missing #arena-root mount point.",
    );
  });
});
