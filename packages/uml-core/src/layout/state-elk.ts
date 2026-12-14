import ELK from "elkjs/lib/elk.bundled.js";
import type {
  ELK as ElkInstance,
  ElkExtendedEdge,
  ElkNode,
} from "elkjs/lib/elk-api.js";
import {
  formatTransitionLabel,
  type UmlEvent,
  type Point2D,
  type StateEdgeLayout,
  type StateLayoutDirection,
  type StateNodeLayout,
  type StateViewLayout,
  type UmlState,
  type UmlStateMachine,
} from "../schema.js";

export const ELK_BASE_OPTIONS = {
  "elk.algorithm": "layered",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.crossingMinimization.semiInteractive": "true",
  "elk.spacing.nodeNode": "48",
  "elk.layered.spacing.nodeNodeBetweenLayers": "72",
  "elk.padding": "[top=44,left=24,bottom=24,right=24]",
} as const;

export const COMPOSITE_PADDING = {
  top: 44,
  left: 24,
  bottom: 24,
  right: 24,
} as const;

export interface AbsoluteBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function clamp(min: number, value: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Deterministic size estimation without browser font measurement. */
export function estimateStateNodeSize(state: UmlState): {
  width: number;
  height: number;
} {
  switch (state.kind) {
    case "initial":
      return { width: 20, height: 20 };
    case "final":
      return { width: 24, height: 24 };
    case "choice":
      return { width: 44, height: 44 };
    case "composite":
      return { width: 220, height: 140 };
    case "normal": {
      const actionLines: string[] = [];
      if (state.entryAction && state.entryAction.trim().length > 0) {
        actionLines.push(`entry / ${state.entryAction.trim()}`);
      }
      if (state.doActivity && state.doActivity.trim().length > 0) {
        actionLines.push(`do / ${state.doActivity.trim()}`);
      }
      if (state.exitAction && state.exitAction.trim().length > 0) {
        actionLines.push(`exit / ${state.exitAction.trim()}`);
      }
      const allLines = [state.name, ...actionLines];
      const maxLineChars = allLines.reduce(
        (max, line) => Math.max(max, line.length),
        0,
      );
      const width = clamp(160, maxLineChars * 8 + 32, 320);
      const height = 46 + actionLines.length * 20;
      return { width, height };
    }
  }
}

/** Computes 4 deterministic cubic-bezier control waypoints outside the top-right corner of a node. */
export function computeSelfLoopWaypoints(absBox: AbsoluteBox): Point2D[] {
  const startX = roundCoord(
    absBox.x + absBox.width - Math.min(36, absBox.width * 0.25),
  );
  const startY = roundCoord(absBox.y);
  const cp1X = roundCoord(startX);
  const cp1Y = roundCoord(absBox.y - 38);
  const cp2X = roundCoord(absBox.x + absBox.width + 44);
  const cp2Y = roundCoord(absBox.y - 38);
  const endX = roundCoord(absBox.x + absBox.width);
  const endY = roundCoord(absBox.y + Math.min(28, absBox.height * 0.35));
  return [
    { x: startX, y: startY },
    { x: cp1X, y: cp1Y },
    { x: cp2X, y: cp2Y },
    { x: endX, y: endY },
  ];
}

/** Resolves relative child node coordinates inside composite parents into absolute coordinates. */
export function resolveAbsoluteStateNodeBoxes(
  stateMachine: UmlStateMachine,
  layoutNodes: Readonly<Record<string, StateNodeLayout>>,
): Map<string, AbsoluteBox> {
  const stateMap = new Map<string, UmlState>();
  for (const s of stateMachine.states) {
    stateMap.set(s.id, s);
  }
  const cache = new Map<string, AbsoluteBox>();

  const resolveOne = (stateId: string, visiting: Set<string>): AbsoluteBox => {
    const existing = cache.get(stateId);
    if (existing) return existing;

    const state = stateMap.get(stateId);
    const est = state
      ? estimateStateNodeSize(state)
      : { width: 160, height: 46 };
    const local = layoutNodes[stateId] ?? { x: 0, y: 0 };
    const width = local.width ?? est.width;
    const height = local.height ?? est.height;

    let absX = local.x;
    let absY = local.y;
    if (
      state?.parentStateId !== undefined &&
      stateMap.has(state.parentStateId) &&
      !visiting.has(state.parentStateId)
    ) {
      visiting.add(stateId);
      const parentBox = resolveOne(state.parentStateId, visiting);
      absX += parentBox.x;
      absY += parentBox.y;
    }

    const box: AbsoluteBox = {
      x: roundCoord(absX),
      y: roundCoord(absY),
      width: roundCoord(width),
      height: roundCoord(height),
    };
    cache.set(stateId, box);
    return box;
  };

  for (const state of stateMachine.states) {
    resolveOne(state.id, new Set());
  }
  return cache;
}

/** Pure synchronous fallback layout when persisted coordinates are missing. */
export function computeDeterministicFallbackStateLayout(
  stateMachine: UmlStateMachine,
  direction: StateLayoutDirection = "RIGHT",
): StateViewLayout {
  const childrenByParent = new Map<string | undefined, UmlState[]>();
  for (const state of stateMachine.states) {
    const key = state.parentStateId;
    const list = childrenByParent.get(key) ?? [];
    list.push(state);
    childrenByParent.set(key, list);
  }

  const nodes: Record<string, StateNodeLayout> = {};
  const gap = 56;

  const layoutGroup = (
    parentId: string | undefined,
    offsetX: number,
    offsetY: number,
  ): { width: number; height: number } => {
    const group = childrenByParent.get(parentId) ?? [];
    let cursorX = offsetX;
    let cursorY = offsetY;
    let maxRight = offsetX;
    let maxBottom = offsetY;

    for (const state of group) {
      if (state.kind === "composite") {
        const inner = layoutGroup(
          state.id,
          COMPOSITE_PADDING.left,
          COMPOSITE_PADDING.top,
        );
        const width = Math.max(220, inner.width + COMPOSITE_PADDING.right);
        const height = Math.max(140, inner.height + COMPOSITE_PADDING.bottom);
        nodes[state.id] = {
          x: roundCoord(cursorX),
          y: roundCoord(cursorY),
          width: roundCoord(width),
          height: roundCoord(height),
        };
        maxRight = Math.max(maxRight, cursorX + width);
        maxBottom = Math.max(maxBottom, cursorY + height);
        if (direction === "RIGHT") {
          cursorX += width + gap;
        } else {
          cursorY += height + gap;
        }
      } else {
        const size = estimateStateNodeSize(state);
        nodes[state.id] = {
          x: roundCoord(cursorX),
          y: roundCoord(cursorY),
          width: size.width,
          height: size.height,
        };
        maxRight = Math.max(maxRight, cursorX + size.width);
        maxBottom = Math.max(maxBottom, cursorY + size.height);
        if (direction === "RIGHT") {
          cursorX += size.width + gap;
        } else {
          cursorY += size.height + gap;
        }
      }
    }

    return {
      width: Math.max(0, maxRight),
      height: Math.max(0, maxBottom),
    };
  };

  layoutGroup(undefined, 24, 24);

  const absBoxes = resolveAbsoluteStateNodeBoxes(stateMachine, nodes);
  const edges: Record<string, StateEdgeLayout> = {};
  for (const tr of stateMachine.transitions) {
    if (tr.sourceStateId === tr.targetStateId) {
      const box = absBoxes.get(tr.sourceStateId);
      if (box) {
        edges[tr.id] = {
          waypoints: computeSelfLoopWaypoints(box),
          labelOffset: { x: 12, y: -14 },
        };
      }
    }
  }

  return { direction, nodes, edges };
}

function getAncestorChain(
  stateId: string,
  stateMap: ReadonlyMap<string, UmlState>,
): string[] {
  const chain: string[] = [];
  const visited = new Set<string>();
  let cursor: string | undefined = stateId;
  while (cursor !== undefined && !visited.has(cursor)) {
    visited.add(cursor);
    chain.push(cursor);
    cursor = stateMap.get(cursor)?.parentStateId;
  }
  return chain;
}

function findLowestCommonParent(
  sourceId: string,
  targetId: string,
  stateMap: ReadonlyMap<string, UmlState>,
): string | undefined {
  const sourceParents = new Set(getAncestorChain(sourceId, stateMap).slice(1));
  const targetParents = getAncestorChain(targetId, stateMap).slice(1);
  for (const parentId of targetParents) {
    if (sourceParents.has(parentId)) {
      return parentId;
    }
  }
  return undefined;
}

function createElkInstance(): ElkInstance {
  const mod: unknown = ELK;
  const Ctor =
    typeof mod === "function"
      ? (mod as new () => ElkInstance)
      : (mod as { default: new () => ElkInstance }).default;
  return new Ctor();
}

/**
 * Computes a 100% deterministic layered layout for a UML state machine using
 * `elkjs/lib/elk.bundled.js` (zero Worker dependency, identical in Node and browser).
 */
export async function computeStateAutoLayout(
  stateMachine: UmlStateMachine,
  options?: { direction?: StateLayoutDirection; events?: readonly UmlEvent[] },
): Promise<StateViewLayout> {
  const direction: StateLayoutDirection = options?.direction ?? "RIGHT";
  const labelWidth = (tr: UmlStateMachine["transitions"][number]): number =>
    formatTransitionLabel(
      tr,
      options?.events?.find((e) => e.id === tr.eventId),
    ).length *
      6.5 +
    14;
  const stateMap = new Map<string, UmlState>();
  const childrenByParent = new Map<string | undefined, UmlState[]>();

  for (const state of stateMachine.states) {
    stateMap.set(state.id, state);
    const parentKey =
      state.parentStateId !== undefined ? state.parentStateId : undefined;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(state);
    childrenByParent.set(parentKey, list);
  }

  const edgesByContainer = new Map<string | undefined, ElkExtendedEdge[]>();
  const selfLoopIds: string[] = [];

  for (const tr of stateMachine.transitions) {
    if (tr.sourceStateId === tr.targetStateId) {
      selfLoopIds.push(tr.id);
      continue;
    }
    if (!stateMap.has(tr.sourceStateId) || !stateMap.has(tr.targetStateId)) {
      continue;
    }
    const container = findLowestCommonParent(
      tr.sourceStateId,
      tr.targetStateId,
      stateMap,
    );
    const list = edgesByContainer.get(container) ?? [];
    list.push({
      id: tr.id,
      sources: [tr.sourceStateId],
      targets: [tr.targetStateId],
      labels: [{ text: tr.trigger ?? "", width: labelWidth(tr), height: 20 }],
    });
    edgesByContainer.set(container, list);
  }

  const buildElkNode = (state: UmlState): ElkNode => {
    const est = estimateStateNodeSize(state);
    const children = childrenByParent.get(state.id) ?? [];
    const containerEdges = edgesByContainer.get(state.id) ?? [];
    if (state.kind === "composite") {
      const node: ElkNode = {
        id: state.id,
        width: est.width,
        height: est.height,
        layoutOptions: {
          "elk.direction": direction,
          "elk.padding": "[top=110,left=32,bottom=40,right=40]",
          "elk.nodeSize.constraints": "MINIMUM_SIZE",
          "elk.nodeSize.minimum": `(${est.width},${est.height})`,
          "elk.spacing.nodeNode": ELK_BASE_OPTIONS["elk.spacing.nodeNode"],
          "elk.layered.spacing.nodeNodeBetweenLayers":
            ELK_BASE_OPTIONS["elk.layered.spacing.nodeNodeBetweenLayers"],
        },
        children: children.map(buildElkNode),
        edges: containerEdges,
      };
      return node;
    }
    return {
      id: state.id,
      width: est.width,
      height: est.height,
    };
  };

  const rootChildren = (childrenByParent.get(undefined) ?? []).map(
    buildElkNode,
  );
  const rootGraph: ElkNode = {
    id: `root:${stateMachine.id}`,
    layoutOptions: {
      ...ELK_BASE_OPTIONS,
      "elk.direction": direction,
    },
    children: rootChildren,
    edges: edgesByContainer.get(undefined) ?? [],
  };

  const elk = createElkInstance();
  const laidOut = await elk.layout(rootGraph);

  const nodes: Record<string, StateNodeLayout> = {};
  const edges: Record<string, StateEdgeLayout> = {};

  const collectNode = (
    elkNode: ElkNode,
    parentAbsX: number,
    parentAbsY: number,
  ): void => {
    const isState = stateMap.has(elkNode.id);
    const localX = roundCoord(elkNode.x ?? 0);
    const localY = roundCoord(elkNode.y ?? 0);
    const width = roundCoord(elkNode.width ?? 160);
    const height = roundCoord(elkNode.height ?? 46);

    if (isState) {
      nodes[elkNode.id] = { x: localX, y: localY, width, height };
    }

    const thisAbsX = isState ? parentAbsX + localX : 0;
    const thisAbsY = isState ? parentAbsY + localY : 0;

    for (const child of elkNode.children ?? []) {
      collectNode(child, thisAbsX, thisAbsY);
    }

    for (const elkEdge of elkNode.edges ?? []) {
      const points: Point2D[] = [];
      for (const section of elkEdge.sections ?? []) {
        points.push({
          x: roundCoord(thisAbsX + section.startPoint.x),
          y: roundCoord(thisAbsY + section.startPoint.y),
        });
        for (const bp of section.bendPoints ?? []) {
          points.push({
            x: roundCoord(thisAbsX + bp.x),
            y: roundCoord(thisAbsY + bp.y),
          });
        }
        points.push({
          x: roundCoord(thisAbsX + section.endPoint.x),
          y: roundCoord(thisAbsY + section.endPoint.y),
        });
      }
      if (points.length >= 2) {
        edges[elkEdge.id] = { waypoints: points };
      }
    }
  };

  collectNode(laidOut, 0, 0);

  // Enforce composite parent minimum enclosure over all child local bounding boxes
  for (const state of stateMachine.states) {
    if (state.kind !== "composite") continue;
    const children = childrenByParent.get(state.id) ?? [];
    const parentLayout = nodes[state.id]!;
    let minWidth = Math.max(220, parentLayout.width!);
    let minHeight = Math.max(140, parentLayout.height!);
    for (const child of children) {
      const childLayout = nodes[child.id]!;
      const childRight = childLayout.x + childLayout.width!;
      const childBottom = childLayout.y + childLayout.height!;
      minWidth = Math.max(minWidth, childRight + COMPOSITE_PADDING.right);
      minHeight = Math.max(minHeight, childBottom + COMPOSITE_PADDING.bottom);
    }
    nodes[state.id] = {
      x: parentLayout.x,
      y: parentLayout.y,
      width: roundCoord(minWidth),
      height: roundCoord(minHeight),
    };
  }

  // Add deterministic self-loop control points in absolute coordinates
  const absBoxes = resolveAbsoluteStateNodeBoxes(stateMachine, nodes);
  for (const loopId of selfLoopIds) {
    const tr = stateMachine.transitions.find((t) => t.id === loopId)!;
    const box = absBoxes.get(tr.sourceStateId)!;
    edges[tr.id] = {
      waypoints: computeSelfLoopWaypoints(box),
      labelOffset: { x: 12, y: -14 },
    };
  }

  return {
    direction,
    nodes,
    edges,
  };
}
