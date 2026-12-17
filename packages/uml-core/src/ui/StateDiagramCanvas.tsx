import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import {
  findCrossViewLinks,
  type UmlSelection,
} from "../context/selection-context.js";
import { renderStateNodeSvg, SHARED_SVG_STYLE } from "../export/svg.js";
import {
  computeDeterministicFallbackStateLayout,
  estimateStateNodeSize,
} from "../layout/state-elk.js";
import {
  computeStateGeometry,
  reflowStateLayout,
  type StateEdgeGeometry,
} from "../layout/state-geometry.js";
import { type StateView, type UmlDocument, type UmlState } from "../schema.js";
import { useUmlI18n } from "./i18n.js";
import {
  citationAttributes,
  elementLocator,
  viewLocator,
} from "./citations.js";

interface StateNodeData extends Record<string, unknown> {
  viewId: string;
  state: UmlState;
  width: number;
  height: number;
  crossLinkCount: number;
  selected: boolean;
}

interface TransitionEdgeData extends Record<string, unknown> {
  viewId: string;
  label: string;
  geometry: StateEdgeGeometry;
  crossLinkCount: number;
  selected: boolean;
}

type UmlFlowNode = Node<StateNodeData>;
type UmlFlowEdge = Edge<TransitionEdgeData>;

function UmlStateNode(props: NodeProps<UmlFlowNode>): ReactElement {
  const { state, crossLinkCount, selected, width, height } = props.data;
  const { t } = useUmlI18n();
  return (
    <div
      className={`uml-state-node${selected ? " uml-state-node--selected" : ""}`}
      data-uml-node-kind={state.kind}
      data-uml-id={state.id}
      data-uml-kind="state"
      {...citationAttributes({
        locator: elementLocator(props.data.viewId, "state", state.id),
        label: state.name || state.id,
        kind: "state",
      })}
    >
      {state.kind !== "initial" && (
        <Handle type="target" position={Position.Left} />
      )}
      <svg
        className="uml-canvas"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        dangerouslySetInnerHTML={{
          __html:
            SHARED_SVG_STYLE +
            renderStateNodeSvg(state, { x: 0, y: 0, width, height }),
        }}
      />
      {crossLinkCount > 0 && (
        <span
          className="uml-state-cross-link uml-badge uml-badge--accent"
          title={t("state.crossLinksTitle", { count: crossLinkCount })}
        >
          ⇄ {crossLinkCount}
        </span>
      )}
      {state.kind !== "final" && (
        <Handle type="source" position={Position.Right} />
      )}
    </div>
  );
}

export const STATE_EDGE_STROKE = "#1e293b";
export const STATE_EDGE_SELECTED_STROKE = "#2563eb";
export const CANVAS_PAPER_BG = "#ffffff";
export const CANVAS_GRID_DOT = "#cbd5e1";

export function UmlTransitionEdge(props: EdgeProps<UmlFlowEdge>): ReactElement {
  const { id, markerEnd, data } = props;

  const edgeData = data!;
  const { label, crossLinkCount, selected, geometry } = edgeData;

  return (
    <g
      data-uml-id={id}
      data-uml-kind="transition"
      {...citationAttributes({
        locator: elementLocator(edgeData.viewId, "transition", id),
        label: label || id,
        kind: "transition",
      })}
    >
      <BaseEdge
        id={id}
        path={geometry.path}
        style={{
          stroke: selected ? STATE_EDGE_SELECTED_STROKE : STATE_EDGE_STROKE,
          strokeWidth: 1.5,
        }}
        {...(markerEnd !== undefined ? { markerEnd } : {})}
      />
      {(label.length > 0 || crossLinkCount > 0) && (
        <EdgeLabelRenderer>
          <div
            data-uml-transition={id}
            {...citationAttributes({
              locator: elementLocator(edgeData.viewId, "transition", id),
              label: label || id,
              kind: "transition",
            })}
            data-uml-label-box={JSON.stringify(geometry.labelBox)}
            className={`uml-edge-label${selected ? " uml-state-node--selected" : ""}`}
            style={{
              position: "absolute",
              transform: `translate(${geometry.labelBox.x}px, ${geometry.labelBox.y}px)`,
              width: geometry.labelBox.width,
              height: geometry.labelBox.height,
              boxSizing: "border-box",
              pointerEvents: "all",
            }}
          >
            <svg
              className="uml-canvas"
              width={geometry.labelBox.width}
              height={geometry.labelBox.height}
              style={{ display: "block", overflow: "visible" }}
            >
              <rect
                x={0}
                y={0}
                width={geometry.labelBox.width}
                height={geometry.labelBox.height}
                className="uml-label-bg"
              />
              <text
                x={geometry.labelBox.width / 2}
                y={14}
                textAnchor="middle"
                className="uml-sub"
              >
                {label}
              </text>
            </svg>
            {crossLinkCount > 0 && (
              <span className="uml-edge-cross-link">⇄</span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

const NODE_TYPES: NodeTypes = {
  initial: UmlStateNode,
  final: UmlStateNode,
  choice: UmlStateNode,
  normal: UmlStateNode,
  composite: UmlStateNode,
};

const EDGE_TYPES: EdgeTypes = {
  umlTransition: UmlTransitionEdge,
};

export interface StateDiagramCanvasProps {
  document: UmlDocument;
  view: StateView;
  selection: UmlSelection | null;
  onSelect: (selection: UmlSelection | null) => void;
  focusSelection?: boolean;
  focusNonce?: number;
}

export function StateDiagramCanvas(
  props: StateDiagramCanvasProps,
): ReactElement {
  const {
    document,
    view,
    selection,
    onSelect,
    focusSelection = true,
    focusNonce = 0,
  } = props;
  const { t } = useUmlI18n();
  const [flow, setFlow] = useState<ReactFlowInstance<
    UmlFlowNode,
    UmlFlowEdge
  > | null>(null);

  const stateMachine = document.backbone.stateMachines.find(
    (m) => m.id === view.stateMachineId,
  );
  const nodes = useMemo(() => {
    if (!stateMachine) {
      return [];
    }
    const fallback = computeDeterministicFallbackStateLayout(
      stateMachine,
      view.layout.direction,
    );

    const stateDepth = new Map<string, number>();
    const byId = new Map(stateMachine.states.map((s) => [s.id, s]));
    for (const s of stateMachine.states) {
      let depth = 0;
      let cursor = s.parentStateId;
      const seen = new Set<string>();
      while (cursor !== undefined && !seen.has(cursor)) {
        seen.add(cursor);
        depth += 1;
        cursor = byId.get(cursor)?.parentStateId;
      }
      stateDepth.set(s.id, depth);
    }

    const sortedStates = [...stateMachine.states].sort(
      (a, b) => stateDepth.get(a.id)! - stateDepth.get(b.id)!,
    );

    const builtNodes: UmlFlowNode[] = sortedStates.map((state) => {
      const pos = view.layout.nodes[state.id] ?? fallback.nodes[state.id]!;
      const est = estimateStateNodeSize(state);
      const width = pos.width ?? est.width;
      const height = pos.height ?? est.height;
      const isSelected =
        selection?.elementKind === "state" && selection.elementId === state.id;
      const crossLinkCount = findCrossViewLinks(
        document,
        view.id,
        "state",
        state.id,
      ).length;

      return {
        id: state.id,
        type: state.kind,
        position: { x: pos.x, y: pos.y },
        ...(state.parentStateId !== undefined
          ? { parentId: state.parentStateId, extent: "parent" as const }
          : {}),
        selected: isSelected,
        style: { width, height },
        data: {
          viewId: view.id,
          state,
          width,
          height,
          crossLinkCount,
          selected: isSelected,
        },
      };
    });

    return builtNodes;
  }, [document, selection, stateMachine, view]);

  const edges = useMemo<UmlFlowEdge[]>(() => {
    if (!stateMachine) return [];
    const updates = Object.fromEntries(
      nodes.map((node) => [
        node.id,
        { ...view.layout.nodes[node.id], ...node.position },
      ]),
    );
    const layout = reflowStateLayout(stateMachine, view.layout, updates);
    const geometry = computeStateGeometry(
      stateMachine,
      { ...view, layout },
      document.backbone.events,
    );
    return stateMachine.transitions.map((tr) => {
      const isSelected =
        selection?.elementKind === "transition" &&
        selection.elementId === tr.id;
      const edge = geometry.edges.find((e) => e.id === tr.id)!;
      const crossLinkCount = findCrossViewLinks(
        document,
        view.id,
        "transition",
        tr.id,
      ).length;
      return {
        id: tr.id,
        source: tr.sourceStateId,
        target: tr.targetStateId,
        type: "umlTransition",
        selected: isSelected,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: isSelected ? STATE_EDGE_SELECTED_STROKE : STATE_EDGE_STROKE,
        },
        data: {
          viewId: view.id,
          label: edge.label,
          geometry: edge,
          crossLinkCount,
          selected: isSelected,
        },
      };
    });
  }, [document, nodes, selection, stateMachine, view]);

  useEffect(() => {
    if (!flow || !focusSelection) return;
    if (!selection) {
      if (focusNonce > 0) {
        void flow.fitView({ padding: 0.2, duration: 200 });
      }
      return;
    }
    const transition = stateMachine?.transitions.find(
      (item) => item.id === selection.elementId,
    );
    const ids =
      selection.elementKind === "state"
        ? [selection.elementId]
        : transition
          ? [transition.sourceStateId, transition.targetStateId]
          : [];
    if (ids.length > 0) {
      void flow.fitView({
        nodes: ids.map((id) => ({ id })),
        padding: 0.5,
        duration: 200,
      });
    }
  }, [flow, selection, stateMachine, focusSelection, focusNonce]);

  if (!stateMachine) {
    return (
      <div className="uml-canvas-stage" role="alert">
        {t("state.notFound", { id: view.stateMachineId })}
      </div>
    );
  }

  const stateCount = stateMachine.states.length;
  const transitionCount = stateMachine.transitions.length;

  return (
    <div
      className="uml-canvas-stage"
      data-canvas-kind="state"
      data-mode="viewer"
    >
      <div className="uml-canvas-subbar">
        <div className="uml-toolbar-group">
          <strong>{stateMachine.name}</strong>
          <span
            className="uml-badge uml-badge--mono"
            title={t("state.statsTitle", {
              states: stateCount,
              transitions: transitionCount,
            })}
          >
            {t("state.statsShort", {
              states: stateCount,
              transitions: transitionCount,
            })}
          </span>
        </div>
      </div>

      <div
        className="uml-flow-wrapper"
        data-canvas-surface="light"
        {...citationAttributes({
          locator: viewLocator(view.id),
          label: view.title,
          kind: "state",
        })}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onInit={setFlow}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          elementsSelectable={true}
          minZoom={0.1}
          fitView
          onNodeClick={(_evt, node) => {
            onSelect({
              elementKind: "state",
              elementId: node.id,
              label: node.data.state.name || node.id,
            });
          }}
          onEdgeClick={(_evt, edge) => {
            onSelect({
              elementKind: "transition",
              elementId: edge.id,
              label: edge.data?.label || edge.id,
            });
          }}
          onPaneClick={() => {
            onSelect(null);
          }}
        >
          <Background
            gap={18}
            size={1}
            color={CANVAS_GRID_DOT}
            bgColor={CANVAS_PAPER_BG}
          />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}
