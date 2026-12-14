// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSelectionModelContext,
  computeStateGeometry,
  createInteraction,
  createOrderCheckoutSampleDocument,
  createView,
  upsertParticipant,
  updateStateLayout,
  exportSvg,
  type SelectionModelContextPayload,
} from "../src/index.js";

// Enable React 19 act environment in jsdom
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Capture ReactFlow props so we can deterministically invoke drag, connect, click & edge renderers
let capturedFlowProps: Record<string, unknown> = {};
let capturedBackgroundProps: Record<string, unknown> = {};

vi.mock("@xyflow/react", () => ({
  Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
  MarkerType: { ArrowClosed: "arrowclosed" },
  getBezierPath: () => ["M 0 0 C 20 0, 80 40, 100 40", 50, 20],
  Handle: () => null,
  Background: (props: Record<string, unknown>) => {
    capturedBackgroundProps = props;
    return null;
  },
  Controls: () => null,
  BaseEdge: ({
    id,
    path,
    style,
  }: {
    id?: string;
    path: string;
    style?: React.CSSProperties;
  }) => (
    <path
      data-testid="rf-edge"
      data-edge-id={id}
      data-stroke={style?.stroke}
      data-stroke-width={style?.strokeWidth}
      d={path}
    />
  ),
  EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="rf-edge-label">{children}</div>
  ),
  ReactFlow: (props: Record<string, unknown>) => {
    capturedFlowProps = props;
    const nodes = (Array.isArray(props.nodes) ? props.nodes : []) as Array<{
      id: string;
      type: string;
      data: unknown;
    }>;
    const edges = (Array.isArray(props.edges) ? props.edges : []) as Array<{
      id: string;
      type: string;
      data: unknown;
    }>;
    const nodeTypes = props.nodeTypes as Record<
      string,
      React.ComponentType<Record<string, unknown>>
    >;
    const edgeTypes = props.edgeTypes as Record<
      string,
      React.ComponentType<Record<string, unknown>>
    >;
    return (
      <div data-testid="mock-react-flow">
        {props.children as React.ReactNode}
        {nodes.map((n) => {
          const Comp = nodeTypes[n.type];
          return Comp ? <Comp key={n.id} id={n.id} data={n.data} /> : null;
        })}
        <svg>
          {edges.map((e) => {
            const Comp = edgeTypes[e.type];
            return Comp ? (
              <Comp
                key={e.id}
                id={e.id}
                sourceX={10}
                sourceY={20}
                targetX={110}
                targetY={60}
                sourcePosition="right"
                targetPosition="left"
                data={e.data}
              />
            ) : null;
          })}
        </svg>
      </div>
    );
  },
}));

import { StateDiagramCanvas } from "../src/ui/StateDiagramCanvas.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
});

describe(
  "StateDiagramCanvas ReactFlow callbacks, custom nodes, and self-loop edge renderer",
  { tags: ["mock"] },
  () => {
    it("renders all 5 UML state node kinds & transition edges and invokes drag/connect/click/align callbacks", () => {
      const doc = createOrderCheckoutSampleDocument();
      const stateView = doc.views[0]!;
      if (stateView.kind !== "state") throw new Error("Expected state view");

      const onSelect = vi.fn();
      const onUpdateNodesLayout = vi.fn();
      const onCreateTransition = vi.fn();
      const onAutoLayout = vi.fn();
      const onAlignNodes = vi.fn();
      const onAddState = vi.fn();

      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);

      act(() => {
        root!.render(
          <StateDiagramCanvas
            mode="editor"
            document={doc}
            view={stateView}
            selection={{ elementKind: "state", elementId: "pending" }}
            onSelect={onSelect}
            onUpdateNodesLayout={onUpdateNodesLayout}
            onCreateTransition={onCreateTransition}
            onAutoLayout={onAutoLayout}
            onAlignNodes={onAlignNodes}
            onAddState={onAddState}
          />,
        );
      });

      expect(
        container.querySelector('[data-uml-node-kind="initial"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-uml-node-kind="final"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-uml-node-kind="choice"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-uml-node-kind="normal"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-uml-node-kind="composite"]'),
      ).not.toBeNull();
      expect(
        container.querySelectorAll('[data-testid="rf-edge"]').length,
      ).toBeGreaterThan(5);

      // Invoke ReactFlow callbacks
      const onNodeClick = capturedFlowProps.onNodeClick as (
        e: unknown,
        n: { id: string; data: { state: { name: string } } },
      ) => void;
      onNodeClick(
        {},
        { id: "confirmed", data: { state: { name: "Confirmed" } } },
      );
      expect(onSelect).toHaveBeenCalledWith({
        elementKind: "state",
        elementId: "confirmed",
        label: "Confirmed",
      });

      const onEdgeClick = capturedFlowProps.onEdgeClick as (
        e: unknown,
        edge: { id: string; data?: { label?: string } },
      ) => void;
      onEdgeClick(
        {},
        { id: "tr-approved", data: { label: "paymentApproved" } },
      );
      expect(onSelect).toHaveBeenCalledWith({
        elementKind: "transition",
        elementId: "tr-approved",
        label: "paymentApproved",
      });

      const onPaneClick = capturedFlowProps.onPaneClick as () => void;
      onPaneClick();
      expect(onSelect).toHaveBeenCalledWith(null);

      // Live dragging via onNodesChange updates controlled flowNodes in editor mode
      const onNodesChange = capturedFlowProps.onNodesChange as (changes: {
        applyTo: (
          prev: Array<{ id: string; position: { x: number; y: number } }>,
        ) => Array<{ id: string; position: { x: number; y: number } }>;
      }) => void;
      expect(typeof onNodesChange).toBe("function");
      act(() => {
        onNodesChange({
          applyTo: (prev) =>
            prev.map((item) =>
              item.id === "pending"
                ? { ...item, position: { x: 250, y: 175 } }
                : item,
            ),
        });
      });
      const updatedNodes = capturedFlowProps.nodes as Array<{
        id: string;
        position: { x: number; y: number };
      }>;
      expect(
        updatedNodes.find((item) => item.id === "pending")?.position,
      ).toEqual({ x: 250, y: 175 });
      const preview = updateStateLayout(doc, {
        viewId: stateView.id,
        nodes: {
          pending: { ...stateView.layout.nodes.pending!, x: 250, y: 175 },
        },
      });
      const previewSvg = exportSvg(preview, { viewId: stateView.id }).svg;
      for (const path of container.querySelectorAll(
        '[data-testid="rf-edge"]',
      )) {
        expect(previewSvg).toContain(`d="${path.getAttribute("d")!}"`);
      }
      const renderedNodes = capturedFlowProps.nodes as Array<{
        id: string;
        style: { width: number; height: number };
      }>;
      expect(renderedNodes.find((n) => n.id === "pending")?.style).toEqual({
        width: stateView.layout.nodes.pending!.width,
        height: stateView.layout.nodes.pending!.height,
      });

      const onNodeDragStop = capturedFlowProps.onNodeDragStop as (
        e: unknown,
        n: { id: string; position: { x: number; y: number } },
        draggedNodes?: Array<{
          id: string;
          position: { x: number; y: number };
        }>,
      ) => void;
      // Fallback to [node] when draggedNodes is omitted
      onNodeDragStop(
        {},
        { id: "pending", position: { x: 142.345, y: 88.123 } },
      );
      const dragArg = onUpdateNodesLayout.mock.calls[0]?.[0] as {
        pending: { x: number; y: number };
      };
      expect(dragArg.pending.x).toBe(142.35);
      expect(dragArg.pending.y).toBe(88.12);

      // Multi-node drag persists every dragged node in a single layout update
      onNodeDragStop(
        {},
        { id: "pending", position: { x: 150.556, y: 90.444 } },
        [
          { id: "pending", position: { x: 150.556, y: 90.444 } },
          { id: "confirmed", position: { x: 420.129, y: 210.981 } },
        ],
      );
      const multiDragArg = onUpdateNodesLayout.mock.calls[1]?.[0] as Record<
        string,
        { x: number; y: number }
      >;
      expect(multiDragArg.pending).toMatchObject({ x: 150.56, y: 90.44 });
      expect(multiDragArg.confirmed).toMatchObject({ x: 420.13, y: 210.98 });

      // Empty draggedNodes array also falls back to [node]
      onNodeDragStop({}, { id: "confirmed", position: { x: 300, y: 120 } }, []);
      expect(onUpdateNodesLayout.mock.calls[2]?.[0]).toMatchObject({
        confirmed: { x: 300, y: 120 },
      });

      const onConnect = capturedFlowProps.onConnect as (conn: {
        source: string;
        target: string;
      }) => void;
      onConnect({ source: "pending", target: "confirmed" });
      expect(onCreateTransition).toHaveBeenCalledWith("pending", "confirmed");

      // Viewer mode does not attach onNodesChange
      act(() => {
        root!.render(
          <StateDiagramCanvas
            mode="viewer"
            document={doc}
            view={stateView}
            selection={null}
            onSelect={onSelect}
          />,
        );
      });
      expect(capturedFlowProps.onNodesChange).toBeUndefined();

      // Re-render editor mode to test auto-layout and alignment buttons
      act(() => {
        root!.render(
          <StateDiagramCanvas
            mode="editor"
            document={doc}
            view={stateView}
            selection={{ elementKind: "state", elementId: "pending" }}
            onSelect={onSelect}
            onUpdateNodesLayout={onUpdateNodesLayout}
            onCreateTransition={onCreateTransition}
            onAutoLayout={onAutoLayout}
            onAlignNodes={onAlignNodes}
            onAddState={onAddState}
          />,
        );
      });

      // Click Auto-layout, Align Top, and Distribute H icon buttons
      const autoLayoutBtn = container.querySelector<HTMLButtonElement>(
        '.uml-canvas-subbar button[aria-label="Auto-layout"]',
      )!;
      const alignTop = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Align top"]',
      )!;
      const distH = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Distribute horizontally"]',
      )!;
      act(() => {
        autoLayoutBtn.click();
        alignTop.click();
        distH.click();
      });
      expect(onAutoLayout).toHaveBeenCalledOnce();
      expect(onAlignNodes).toHaveBeenCalledWith(expect.any(Array), "top");
      expect(onAlignNodes).toHaveBeenCalledWith(
        expect.any(Array),
        "distributeH",
      );

      const geometry = computeStateGeometry(
        doc.backbone.stateMachines[0]!,
        stateView,
        doc.backbone.events,
      );
      expect(
        geometry.edges.find((e) => e.id === "tr-retry-payment")?.path,
      ).toContain("C ");

      // Missing state machine fallback render
      act(() => {
        root!.render(
          <StateDiagramCanvas
            mode="viewer"
            document={doc}
            view={{ ...stateView, stateMachineId: "nonexistent" }}
            selection={null}
            onSelect={onSelect}
          />,
        );
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        "not found",
      );
    });

    it("keeps the State canvas on a light paper surface with SVG-aligned #1e293b edges and markers", () => {
      const doc = createOrderCheckoutSampleDocument();
      const stateView = doc.views[0]!;
      if (stateView.kind !== "state") throw new Error("Expected state view");

      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);

      act(() => {
        root!.render(
          <StateDiagramCanvas
            mode="viewer"
            document={doc}
            view={stateView}
            selection={{ elementKind: "transition", elementId: "tr-approved" }}
            onSelect={vi.fn()}
          />,
        );
      });

      expect(
        container
          .querySelector(".uml-flow-wrapper")
          ?.getAttribute("data-canvas-surface"),
      ).toBe("light");
      expect(capturedBackgroundProps).toMatchObject({
        bgColor: "#ffffff",
        color: "#cbd5e1",
      });

      const edges = capturedFlowProps.edges as Array<{
        id: string;
        markerEnd?: { color?: string };
      }>;
      expect(edges.find((e) => e.id === "tr-submit")?.markerEnd?.color).toBe(
        "#1e293b",
      );
      expect(edges.find((e) => e.id === "tr-approved")?.markerEnd?.color).toBe(
        "#2563eb",
      );

      const unselectedPath = container.querySelector(
        '[data-testid="rf-edge"][data-edge-id="tr-submit"]',
      );
      expect(unselectedPath?.getAttribute("data-stroke")).toBe("#1e293b");
      expect(unselectedPath?.getAttribute("data-stroke-width")).toBe("1.5");

      const selectedPath = container.querySelector(
        '[data-testid="rf-edge"][data-edge-id="tr-approved"]',
      );
      expect(selectedPath?.getAttribute("data-stroke")).toBe("#2563eb");
    });

    it("covers all selection-context element kinds, entityParticipant links, and empty-view fallback", () => {
      let doc = createOrderCheckoutSampleDocument();
      doc = createInteraction(doc, { id: "int-refund", name: "Refund Flow" });
      doc = upsertParticipant(doc, {
        interactionId: "int-refund",
        participant: { id: "p-ref-order", entityId: "order-service", order: 0 },
      });
      doc = createView(doc, {
        id: "view-refund-seq",
        kind: "sequence",
        title: "Refund Flow",
        interactionId: "int-refund",
        layout: {},
      });

      // Participant with ownedStateMachine + entityParticipant links
      const pCtx = buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "participant",
        elementId: "p-order-service",
      });
      const pPayload =
        pCtx.structuredContent as unknown as SelectionModelContextPayload;
      expect(
        pPayload.crossViewLinks.some((l) => l.relation === "ownedStateMachine"),
      ).toBe(true);
      expect(
        pPayload.crossViewLinks.some((l) => l.relation === "entityParticipant"),
      ).toBe(true);

      // Fragment, stateInvariant, and note selection contexts
      const fragPayload = buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "fragment",
        elementId: "frag-payment-outcome",
      }).structuredContent as unknown as SelectionModelContextPayload;
      expect(fragPayload.selection?.elementKind).toBe("fragment");

      const invPayload = buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "stateInvariant",
        elementId: "inv-confirmed",
      }).structuredContent as unknown as SelectionModelContextPayload;
      expect(
        invPayload.crossViewLinks.some(
          (l) => l.relation === "stateInvariantRef",
        ),
      ).toBe(true);

      const notePayload = buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "note",
        elementId: "note-idempotency",
      }).structuredContent as unknown as SelectionModelContextPayload;
      expect(notePayload.selection?.elementKind).toBe("note");

      // Empty views document
      const emptyViewsDoc = { ...doc, views: [] };
      const emptyCtx = buildSelectionModelContext(emptyViewsDoc, "none", null);
      expect(emptyCtx.content?.[0]?.text).toContain("no active view");

      // Transition without trigger/eventId & unknown activeViewId
      const bareTrCtx = buildSelectionModelContext(doc, "view-order-state", {
        elementKind: "transition",
        elementId: "tr-init",
      }).structuredContent as unknown as SelectionModelContextPayload;
      expect(bareTrCtx.selection?.label).toBe("tr-init");

      const bareMsgCtx = buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "message",
        elementId: "msg-validate-totals",
      }).structuredContent as unknown as SelectionModelContextPayload;
      expect(bareMsgCtx.selection?.label).toBe("validateTotals()");

      // Unknown viewId returns [] crossViewLinks, and stateMachine without ownerEntityId works cleanly
      const noOwnerDoc = {
        ...doc,
        backbone: {
          ...doc.backbone,
          stateMachines: doc.backbone.stateMachines.map((sm) => {
            const copy = { ...sm };
            delete copy.ownerEntityId;
            return copy;
          }),
        },
      };
      const noOwnerCtx = buildSelectionModelContext(
        noOwnerDoc,
        "view-order-state",
        null,
      );
      expect(noOwnerCtx.structuredContent).toBeDefined();
      expect(
        buildSelectionModelContext(doc, "nonexistent-view", null)
          .structuredContent,
      ).toBeDefined();
    });
  },
);
