// @vitest-environment jsdom
import type { ComponentType, ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSelectionModelContext,
  createOrderCheckoutSampleDocument,
  type StateView,
} from "../src/index.js";
import { elementLocator } from "../src/ui/citations.js";
import { StateDiagramCanvas } from "../src/ui/StateDiagramCanvas.js";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let captured: Record<string, unknown> = {};

vi.mock("@xyflow/react", () => ({
  Position: { Left: "left", Right: "right" },
  MarkerType: { ArrowClosed: "arrowclosed" },
  Handle: () => null,
  Background: () => <div data-testid="background" />,
  Controls: ({ showInteractive }: { showInteractive: boolean }) => (
    <div data-testid="controls" data-interactive={String(showInteractive)} />
  ),
  BaseEdge: ({ id, path }: { id: string; path: string }) => (
    <path data-edge-id={id} d={path} />
  ),
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => (
    <foreignObject>{children}</foreignObject>
  ),
  ReactFlow: (props: Record<string, unknown>) => {
    captured = props;
    type Item = { id: string; type: string; data: unknown };
    const nodes = props.nodes as Item[];
    const edges = props.edges as Item[];
    const nodeTypes = props.nodeTypes as Record<
      string,
      ComponentType<Record<string, unknown>>
    >;
    const edgeTypes = props.edgeTypes as Record<
      string,
      ComponentType<Record<string, unknown>>
    >;
    return (
      <div>
        {props.children as ReactNode}
        {nodes.map((node) => {
          const Component = nodeTypes[node.type]!;
          return (
            <div
              key={node.id}
              onClick={() => {
                const click = props.onNodeClick as (
                  event: unknown,
                  node: Item,
                ) => void;
                click(null, node);
              }}
            >
              <Component id={node.id} data={node.data} />
            </div>
          );
        })}
        <svg>
          {edges.map((edge) => {
            const Component = edgeTypes[edge.type]!;
            return (
              <g
                key={edge.id}
                onClick={() => {
                  const click = props.onEdgeClick as (
                    event: unknown,
                    edge: Item,
                  ) => void;
                  click(null, edge);
                }}
              >
                <Component id={edge.id} data={edge.data} />
              </g>
            );
          })}
        </svg>
      </div>
    );
  },
}));

let root: Root | null = null;
let container: HTMLDivElement;
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
});

function mount(
  selection: { elementKind: "state"; elementId: string } | null = null,
) {
  const doc = createOrderCheckoutSampleDocument();
  const view = doc.views.find(
    (item): item is StateView => item.kind === "state",
  )!;
  const onSelect = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <StateDiagramCanvas
        document={doc}
        view={view}
        selection={selection}
        onSelect={onSelect}
      />,
    );
  });
  return { doc, view, onSelect };
}

describe("Read-only state canvas", { tags: ["mock"] }, () => {
  it("renders nodes and transitions with citation anchors and leaves only browsing/selection callbacks", () => {
    const { view, onSelect } = mount();
    expect(captured.nodesDraggable).toBe(false);
    expect(captured.nodesConnectable).toBe(false);
    expect(captured.edgesReconnectable).toBe(false);
    expect(captured.deleteKeyCode).toBeNull();
    expect(captured.onNodeDragStop).toBeUndefined();
    expect(captured.onNodesChange).toBeUndefined();
    expect(captured.onConnect).toBeUndefined();
    expect(captured.fitView).toBe(true);
    expect(
      container
        .querySelector('[data-testid="controls"]')
        ?.getAttribute("data-interactive"),
    ).toBe("false");
    for (const kind of ["initial", "normal", "composite", "choice", "final"]) {
      expect(
        container.querySelector(`[data-uml-node-kind="${kind}"]`),
      ).not.toBeNull();
    }
    const node = container.querySelector<HTMLElement>(
      '[data-uml-id="pending"]',
    )!;
    expect(node.dataset.ipabTarget).toBe(
      elementLocator(view.id, "state", "pending"),
    );
    expect(node.dataset.ipabKind).toBe("state");
    expect(node.dataset.ipabLabel).toBeTruthy();
    expect(node.dataset.ipabExcerpt).toBeTruthy();
    act(() => {
      node.click();
    });
    expect(onSelect).toHaveBeenLastCalledWith(
      expect.objectContaining({ elementKind: "state", elementId: "pending" }),
    );
    const edge = container.querySelector('[data-uml-kind="transition"]')!;
    expect(edge.getAttribute("data-ipab-target")).toContain("/transition/");
    act(() => {
      edge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenLastCalledWith(
      expect.objectContaining({ elementKind: "transition" }),
    );
    expect(container.querySelector("form, input")).toBeNull();
  });

  it("highlights and fits a selected state without changing the model or layout", async () => {
    const { doc } = mount({ elementKind: "state", elementId: "pending" });
    const original = JSON.stringify(doc);
    expect(
      container
        .querySelector('[data-uml-id="pending"]')
        ?.classList.contains("uml-state-node--selected"),
    ).toBe(true);
    const fitView = vi.fn(() => Promise.resolve(true));
    const initialize = captured.onInit as (instance: {
      fitView: typeof fitView;
    }) => void;
    await act(async () => {
      initialize({ fitView });
      await Promise.resolve();
    });
    expect(fitView).toHaveBeenCalledWith({
      nodes: [{ id: "pending" }],
      padding: 0.5,
      duration: 200,
    });
    const paneClick = captured.onPaneClick as () => void;
    act(paneClick);
    expect(JSON.stringify(doc)).toBe(original);
  });

  it("keeps semantic selection and bidirectional cross-view context for all sequence element kinds", () => {
    const { doc } = mount();
    for (const [elementKind, elementId] of [
      ["participant", "p-order-service"],
      ["message", "msg-validate-totals"],
      ["fragment", "frag-payment-outcome"],
      ["stateInvariant", "inv-confirmed"],
      ["note", "note-idempotency"],
    ] as const) {
      expect(
        buildSelectionModelContext(doc, "view-checkout-seq", {
          elementKind,
          elementId,
        }).structuredContent,
      ).toMatchObject({
        selection: { elementKind, elementId },
      });
    }
    expect(
      buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "stateInvariant",
        elementId: "inv-confirmed",
      }).structuredContent?.crossViewLinks,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relation: "stateInvariantRef" }),
      ]),
    );
    expect(
      buildSelectionModelContext({ ...doc, views: [] }, "none", null)
        .content?.[0]?.text,
    ).toContain("no active view");
  });

  it("uses fallback node sizes and ID labels for sparse layouts and focuses both transition endpoints", async () => {
    const { doc, view, onSelect } = mount();
    const machine = doc.backbone.stateMachines[0]!;
    machine.states[0]!.name = "";
    view.layout.nodes = {};
    const transition = machine.transitions[0]!;
    act(() => {
      root?.render(
        <StateDiagramCanvas
          document={{ ...doc }}
          view={{ ...view }}
          selection={{ elementKind: "transition", elementId: transition.id }}
          onSelect={onSelect}
        />,
      );
    });
    const nodes = captured.nodes as {
      id: string;
      style: { width: number; height: number };
      position: { x: number; y: number };
    }[];
    expect(
      nodes.every(
        (node) =>
          node.style.width > 0 &&
          node.style.height > 0 &&
          Number.isFinite(node.position.x) &&
          Number.isFinite(node.position.y),
      ),
    ).toBe(true);
    expect(
      container
        .querySelector(`[data-uml-id="${machine.states[0]!.id}"]`)
        ?.getAttribute("data-ipab-label"),
    ).toBe(machine.states[0]!.id);
    const fitView = vi.fn(() => Promise.resolve(true));
    const initialize = captured.onInit as (instance: {
      fitView: typeof fitView;
    }) => void;
    await act(async () => {
      initialize({ fitView });
      await Promise.resolve();
    });
    expect(fitView).toHaveBeenLastCalledWith({
      nodes: [
        { id: transition.sourceStateId },
        { id: transition.targetStateId },
      ],
      padding: 0.5,
      duration: 200,
    });
    expect(
      container
        .querySelector(
          `[data-uml-kind="transition"][data-uml-id="${transition.id}"] path`,
        )
        ?.getAttribute("d"),
    ).toBeTruthy();
    fitView.mockClear();
    act(() => {
      root?.render(
        <StateDiagramCanvas
          document={doc}
          view={view}
          selection={{ elementKind: "state", elementId: "pending" }}
          onSelect={onSelect}
          focusSelection={false}
        />,
      );
    });
    expect(fitView).not.toHaveBeenCalled();
  });

  it("reports a removed state machine instead of rendering a misleading empty graph", () => {
    const { doc, view, onSelect } = mount();
    act(() => {
      root?.render(
        <StateDiagramCanvas
          document={{
            ...doc,
            backbone: { ...doc.backbone, stateMachines: [] },
          }}
          view={view}
          selection={null}
          onSelect={onSelect}
        />,
      );
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      view.stateMachineId,
    );
    expect(container.querySelector('[data-testid="controls"]')).toBeNull();
  });
});
