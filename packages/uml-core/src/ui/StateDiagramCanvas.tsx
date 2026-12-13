import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  getBezierPath,
  type Connection,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
  type OnNodesChange,
} from "@xyflow/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
} from "react";
import {
  findCrossViewLinks,
  type UmlSelection,
} from "../context/selection-context.js";
import {
  computeDeterministicFallbackStateLayout,
  estimateStateNodeSize,
} from "../layout/state-elk.js";
import type { StateAlignMode } from "../operators.js";
import {
  formatTransitionLabel,
  type StateNodeLayout,
  type StateView,
  type UmlDocument,
  type UmlState,
} from "../schema.js";

interface StateNodeData extends Record<string, unknown> {
  state: UmlState;
  crossLinkCount: number;
  selected: boolean;
}

interface TransitionEdgeData extends Record<string, unknown> {
  label: string;
  isSelf: boolean;
  crossLinkCount: number;
  selected: boolean;
}

type UmlFlowNode = Node<StateNodeData>;
type UmlFlowEdge = Edge<TransitionEdgeData>;

function InitialStateNode(): ReactElement {
  return (
    <div className="uml-rf-initial" data-uml-node-kind="initial">
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function FinalStateNode(): ReactElement {
  return (
    <div className="uml-rf-final" data-uml-node-kind="final">
      <div className="uml-rf-final-inner" />
      <Handle type="target" position={Position.Left} />
    </div>
  );
}

function ChoiceStateNode(): ReactElement {
  return (
    <div data-uml-node-kind="choice">
      <Handle type="target" position={Position.Left} />
      <div className="uml-rf-choice" />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function NormalStateNode(props: NodeProps<UmlFlowNode>): ReactElement {
  const { state, crossLinkCount, selected } = props.data;
  const actions: string[] = [];
  if (state.entryAction?.trim()) actions.push(`entry / ${state.entryAction}`);
  if (state.doActivity?.trim()) actions.push(`do / ${state.doActivity}`);
  if (state.exitAction?.trim()) actions.push(`exit / ${state.exitAction}`);

  return (
    <div
      className={`uml-rf-normal${selected ? " uml-rf-normal--selected" : ""}`}
      data-uml-node-kind="normal"
    >
      <Handle type="target" position={Position.Left} />
      <div className="uml-rf-normal-header">
        <span>{state.name}</span>
        {crossLinkCount > 0 && (
          <span
            className="uml-badge uml-badge--accent"
            title={`${crossLinkCount} cross-view link(s)`}
          >
            ⇄ {crossLinkCount}
          </span>
        )}
      </div>
      {actions.length > 0 && (
        <div className="uml-rf-normal-actions">
          {actions.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function CompositeStateNode(props: NodeProps<UmlFlowNode>): ReactElement {
  const { state, crossLinkCount } = props.data;
  return (
    <div className="uml-rf-composite" data-uml-node-kind="composite">
      <Handle type="target" position={Position.Left} />
      <div className="uml-rf-composite-header">
        <span>{state.name}</span>
        {crossLinkCount > 0 && (
          <span className="uml-badge uml-badge--accent">
            ⇄ {crossLinkCount}
          </span>
        )}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export function computeTransitionEdgePath(params: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  isSelf: boolean;
}): { edgePath: string; labelX: number; labelY: number } {
  if (params.isSelf) {
    const loopX = params.sourceX;
    const loopY = params.sourceY - 12;
    return {
      edgePath: `M ${loopX - 24} ${loopY - 16} C ${loopX - 24} ${loopY - 56}, ${loopX + 42} ${loopY - 56}, ${loopX + 4} ${loopY}`,
      labelX: loopX + 10,
      labelY: loopY - 54,
    };
  }
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX: params.sourceX,
    sourceY: params.sourceY,
    sourcePosition: params.sourcePosition,
    targetX: params.targetX,
    targetY: params.targetY,
    targetPosition: params.targetPosition,
  });
  return { edgePath, labelX, labelY };
}

export function UmlTransitionEdge(props: EdgeProps<UmlFlowEdge>): ReactElement {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    data,
  } = props;

  const edgeData = data!;
  const { edgePath, labelX, labelY } = computeTransitionEdgePath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    isSelf: edgeData.isSelf,
  });

  const { label, crossLinkCount, selected } = edgeData;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        {...(markerEnd !== undefined ? { markerEnd } : {})}
      />
      {(label.length > 0 || crossLinkCount > 0) && (
        <EdgeLabelRenderer>
          <div
            className={`uml-edge-pill${selected ? " uml-edge-pill--selected" : ""}`}
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
          >
            {label}
            {crossLinkCount > 0 ? ` ⇄` : ""}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const NODE_TYPES: NodeTypes = {
  initial: InitialStateNode,
  final: FinalStateNode,
  choice: ChoiceStateNode,
  normal: NormalStateNode,
  composite: CompositeStateNode,
};

const EDGE_TYPES: EdgeTypes = {
  umlTransition: UmlTransitionEdge,
};

export interface StateDiagramCanvasProps {
  mode: "viewer" | "editor";
  document: UmlDocument;
  view: StateView;
  selection: UmlSelection | null;
  onSelect: (selection: UmlSelection | null) => void;
  onUpdateNodesLayout?: (nodes: Record<string, StateNodeLayout>) => void;
  onCreateTransition?: (sourceStateId: string, targetStateId: string) => void;
  onAlignNodes?: (stateIds: string[], mode: StateAlignMode) => void;
  onAddState?: () => void;
}

export function StateDiagramCanvas(
  props: StateDiagramCanvasProps,
): ReactElement {
  const {
    mode,
    document,
    view,
    selection,
    onSelect,
    onUpdateNodesLayout,
    onCreateTransition,
    onAlignNodes,
    onAddState,
  } = props;

  const stateMachine = document.backbone.stateMachines.find(
    (m) => m.id === view.stateMachineId,
  );
  const eventMap = useMemo(
    () => new Map(document.backbone.events.map((e) => [e.id, e])),
    [document.backbone.events],
  );

  const { nodes, edges } = useMemo(() => {
    if (!stateMachine) {
      return { nodes: [] as UmlFlowNode[], edges: [] as UmlFlowEdge[] };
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
        ...(state.kind === "composite" ? { style: { width, height } } : {}),
        data: {
          state,
          crossLinkCount,
          selected: isSelected,
        },
      };
    });

    const builtEdges: UmlFlowEdge[] = stateMachine.transitions.map((tr) => {
      const isSelected =
        selection?.elementKind === "transition" &&
        selection.elementId === tr.id;
      const label = formatTransitionLabel(
        tr,
        tr.eventId ? eventMap.get(tr.eventId) : undefined,
      );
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
        markerEnd: { type: MarkerType.ArrowClosed },
        data: {
          label,
          isSelf: tr.sourceStateId === tr.targetStateId,
          crossLinkCount,
          selected: isSelected,
        },
      };
    });

    return { nodes: builtNodes, edges: builtEdges };
  }, [document, eventMap, selection, stateMachine, view]);

  const [flowNodes, setFlowNodes] = useState<UmlFlowNode[]>(nodes);

  useEffect(() => {
    setFlowNodes(nodes);
  }, [nodes]);

  const handleNodesChange: OnNodesChange<UmlFlowNode> = useCallback(
    (changes) => {
      setFlowNodes((prev) => changes.applyTo(prev));
    },
    [],
  );

  if (!stateMachine) {
    return (
      <div className="uml-canvas-stage" role="alert">
        State machine &quot;{view.stateMachineId}&quot; not found.
      </div>
    );
  }

  const topLevelStateIds = stateMachine.states
    .filter((s) => s.parentStateId === undefined)
    .map((s) => s.id);

  const handleConnect = (conn: Connection): void => {
    if (mode !== "editor" || !onCreateTransition) return;
    if (conn.source && conn.target) {
      onCreateTransition(conn.source, conn.target);
    }
  };

  return (
    <div className="uml-canvas-stage" data-canvas-kind="state" data-mode={mode}>
      <div className="uml-canvas-subbar">
        <div className="uml-toolbar-group">
          <strong>{stateMachine.name}</strong>
          <span className="uml-badge uml-badge--mono">
            {stateMachine.states.length} states ·{" "}
            {stateMachine.transitions.length} transitions
          </span>
        </div>
        {mode === "editor" && (
          <div className="uml-toolbar-group">
            {onAddState && (
              <button
                type="button"
                className="uml-btn uml-btn--sm"
                onClick={onAddState}
              >
                + Add State
              </button>
            )}
            {onAlignNodes && topLevelStateIds.length >= 2 && (
              <>
                <button
                  type="button"
                  className="uml-btn uml-btn--sm"
                  onClick={() => {
                    onAlignNodes(topLevelStateIds, "left");
                  }}
                >
                  Align Left
                </button>
                <button
                  type="button"
                  className="uml-btn uml-btn--sm"
                  onClick={() => {
                    onAlignNodes(topLevelStateIds, "top");
                  }}
                >
                  Align Top
                </button>
                <button
                  type="button"
                  className="uml-btn uml-btn--sm"
                  onClick={() => {
                    onAlignNodes(topLevelStateIds, "distributeH");
                  }}
                >
                  Distribute H
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Accessible quick-selection strip for keyboard & screen readers */}
      <div
        className="uml-canvas-subbar"
        aria-label="State Diagram Elements"
        style={{ background: "var(--uml-bg)" }}
      >
        <div className="uml-toolbar-group">
          {stateMachine.states.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`uml-btn uml-btn--sm${
                selection?.elementKind === "state" &&
                selection.elementId === s.id
                  ? " uml-btn--primary"
                  : ""
              }`}
              data-uml-id={s.id}
              data-uml-kind="state"
              onClick={() => {
                onSelect({
                  elementKind: "state",
                  elementId: s.id,
                  label: s.name || s.id,
                });
              }}
            >
              {s.name || s.id}
            </button>
          ))}
          {stateMachine.transitions.map((tr) => {
            const label =
              formatTransitionLabel(
                tr,
                tr.eventId ? eventMap.get(tr.eventId) : undefined,
              ) || `${tr.sourceStateId}→${tr.targetStateId}`;
            return (
              <button
                key={tr.id}
                type="button"
                className={`uml-btn uml-btn--sm${
                  selection?.elementKind === "transition" &&
                  selection.elementId === tr.id
                    ? " uml-btn--primary"
                    : ""
                }`}
                data-uml-id={tr.id}
                data-uml-kind="transition"
                onClick={() => {
                  onSelect({
                    elementKind: "transition",
                    elementId: tr.id,
                    label,
                  });
                }}
              >
                ⟶ {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="uml-flow-wrapper">
        <ReactFlow
          nodes={flowNodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          nodesDraggable={mode === "editor"}
          nodesConnectable={mode === "editor"}
          elementsSelectable={true}
          fitView
          {...(mode === "editor" ? { onNodesChange: handleNodesChange } : {})}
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
          onNodeDragStop={(_evt, node, draggedNodes?: UmlFlowNode[]) => {
            if (mode !== "editor" || !onUpdateNodesLayout) return;
            const moved =
              draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node];
            const updates: Record<string, StateNodeLayout> = {};
            for (const item of moved) {
              const prev = view.layout.nodes[item.id];
              updates[item.id] = {
                x: Math.round(item.position.x * 100) / 100,
                y: Math.round(item.position.y * 100) / 100,
                ...(prev?.width !== undefined ? { width: prev.width } : {}),
                ...(prev?.height !== undefined ? { height: prev.height } : {}),
              };
            }
            onUpdateNodesLayout(updates);
          }}
          onConnect={handleConnect}
        >
          <Background gap={18} size={1} />
          <Controls showInteractive={mode === "editor"} />
        </ReactFlow>
      </div>
    </div>
  );
}
