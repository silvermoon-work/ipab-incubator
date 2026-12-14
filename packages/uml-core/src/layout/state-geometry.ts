import {
  computeDeterministicFallbackStateLayout,
  computeSelfLoopWaypoints,
  resolveAbsoluteStateNodeBoxes,
  type AbsoluteBox,
} from "./state-elk.js";
import {
  formatTransitionLabel,
  type Point2D,
  type StateEdgeLayout,
  type StateNodeLayout,
  type StateView,
  type StateViewLayout,
  type UmlEvent,
  type UmlStateMachine,
} from "../schema.js";

export interface StateEdgeGeometry {
  id: string;
  path: string;
  points: Point2D[];
  label: string;
  labelBox: AbsoluteBox;
  labelAnchor: Point2D;
}

export function boxesOverlap(a: AbsoluteBox, b: AbsoluteBox, gap = 0): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

export function segmentIntersectsBox(
  a: Point2D,
  b: Point2D,
  box: AbsoluteBox,
): boolean {
  let low = 0;
  let high = 1;
  for (const [start, delta, min, max] of [
    [a.x, b.x - a.x, box.x + 1, box.x + box.width - 1],
    [a.y, b.y - a.y, box.y + 1, box.y + box.height - 1],
  ]) {
    if (delta === 0) {
      if (start! <= min! || start! >= max!) return false;
    } else {
      const t1 = (min! - start!) / delta!;
      const t2 = (max! - start!) / delta!;
      low = Math.max(low, Math.min(t1, t2));
      high = Math.min(high, Math.max(t1, t2));
      if (low >= high) return false;
    }
  }
  return true;
}

export function routeStateEdge(
  src: AbsoluteBox,
  dst: AbsoluteBox,
  self: boolean,
  direction: "RIGHT" | "DOWN",
): Point2D[] {
  if (self) return computeSelfLoopWaypoints(src);
  const sx = src.x + src.width / 2;
  const sy = src.y + src.height / 2;
  const tx = dst.x + dst.width / 2;
  const ty = dst.y + dst.height / 2;
  if (direction === "DOWN") {
    const sign = ty >= sy ? 1 : -1;
    const y1 = sy + (sign * src.height) / 2;
    const y2 = ty - (sign * dst.height) / 2;
    return [
      { x: sx, y: y1 },
      { x: sx, y: (y1 + y2) / 2 },
      { x: tx, y: (y1 + y2) / 2 },
      { x: tx, y: y2 },
    ];
  }
  const sign = tx >= sx ? 1 : -1;
  const x1 = sx + (sign * src.width) / 2;
  const x2 = tx - (sign * dst.width) / 2;
  return [
    { x: x1, y: sy },
    { x: (x1 + x2) / 2, y: sy },
    { x: (x1 + x2) / 2, y: ty },
    { x: x2, y: ty },
  ];
}

function onBoundary(point: Point2D, box: AbsoluteBox): boolean {
  const withinX = point.x >= box.x - 1 && point.x <= box.x + box.width + 1;
  const withinY = point.y >= box.y - 1 && point.y <= box.y + box.height + 1;
  return (
    withinX &&
    withinY &&
    (Math.abs(point.x - box.x) <= 1 ||
      Math.abs(point.x - box.x - box.width) <= 1 ||
      Math.abs(point.y - box.y) <= 1 ||
      Math.abs(point.y - box.y - box.height) <= 1)
  );
}

/** Rebase routes for all affected descendants, not only directly moved endpoints. */
export function reflowStateLayout(
  sm: UmlStateMachine,
  layout: StateViewLayout,
  updates: Readonly<Record<string, StateNodeLayout>>,
): StateViewLayout {
  const nodes = { ...layout.nodes, ...updates };
  const before = resolveAbsoluteStateNodeBoxes(sm, layout.nodes);
  const after = resolveAbsoluteStateNodeBoxes(sm, nodes);
  const edges = { ...layout.edges };
  for (const tr of sm.transitions) {
    const a = before.get(tr.sourceStateId)!;
    const b = before.get(tr.targetStateId)!;
    const c = after.get(tr.sourceStateId)!;
    const d = after.get(tr.targetStateId)!;
    const dx = c.x - a.x;
    const dy = c.y - a.y;
    const sameSize =
      a.width === c.width &&
      a.height === c.height &&
      b.width === d.width &&
      b.height === d.height;
    if (sameSize && dx === 0 && dy === 0 && b.x === d.x && b.y === d.y)
      continue;
    const old = layout.edges[tr.id];
    const together = sameSize && dx === d.x - b.x && dy === d.y - b.y;
    edges[tr.id] = {
      ...(old?.labelOffset ? { labelOffset: old.labelOffset } : {}),
      waypoints:
        together && old?.waypoints
          ? old.waypoints.map((p) => ({ x: p.x + dx, y: p.y + dy }))
          : routeStateEdge(
              c,
              d,
              tr.sourceStateId === tr.targetStateId,
              layout.direction,
            ),
    };
  }
  return { ...layout, nodes, edges };
}

function edgePoints(
  src: AbsoluteBox,
  dst: AbsoluteBox,
  self: boolean,
  edge: StateEdgeLayout | undefined,
  direction: "RIGHT" | "DOWN",
): Point2D[] {
  const points = edge?.waypoints;
  if (
    points &&
    points.length >= (self ? 4 : 2) &&
    onBoundary(points[0]!, src) &&
    onBoundary(points.at(-1)!, dst)
  ) {
    return points;
  }
  return routeStateEdge(src, dst, self, direction);
}

/** One model-coordinate geometry for the interactive canvas, SVG and PNG. */
export function computeStateGeometry(
  sm: UmlStateMachine,
  view: StateView,
  events: readonly UmlEvent[] = [],
): { boxes: Map<string, AbsoluteBox>; edges: StateEdgeGeometry[] } {
  const missing = sm.states.some((s) => !view.layout.nodes[s.id]);
  const nodes = missing
    ? {
        ...computeDeterministicFallbackStateLayout(sm, view.layout.direction)
          .nodes,
        ...view.layout.nodes,
      }
    : view.layout.nodes;
  const boxes = resolveAbsoluteStateNodeBoxes(sm, nodes);
  const obstacles = sm.states.map((s) => {
    const box = boxes.get(s.id)!;
    return s.kind === "composite" ? { ...box, height: 32 } : box;
  });
  const labels: AbsoluteBox[] = [];
  const routes = sm.transitions.map((tr) => {
    const self = tr.sourceStateId === tr.targetStateId;
    const stored = view.layout.edges[tr.id];
    const points = edgePoints(
      boxes.get(tr.sourceStateId)!,
      boxes.get(tr.targetStateId)!,
      self,
      stored,
      view.layout.direction,
    );
    const path = self
      ? `M ${points[0]!.x} ${points[0]!.y} C ${points[1]!.x} ${points[1]!.y}, ${points[2]!.x} ${points[2]!.y}, ${points[3]!.x} ${points[3]!.y}`
      : points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    return { tr, self, stored, points, path };
  });
  const edges = routes.map(({ tr, self, stored, points, path }) => {
    const label = formatTransitionLabel(
      tr,
      events.find((e) => e.id === tr.eventId),
    );
    const segments = points
      .slice(1)
      .map((p, i) => {
        const prev = points[i]!;
        return {
          x: (prev.x + p.x) / 2,
          y: (prev.y + p.y) / 2,
          length: Math.hypot(p.x - prev.x, p.y - prev.y),
        };
      })
      .sort((a, b) => b.length - a.length);
    const middle = segments[0]!;
    const anchor = self
      ? {
          x: (points[1]!.x + points[2]!.x) / 2,
          y: Math.min(points[1]!.y, points[2]!.y) - 6,
        }
      : { x: middle.x, y: middle.y - 14 };
    anchor.x += stored?.labelOffset?.x ?? 0;
    anchor.y += stored?.labelOffset?.y ?? 0;
    const width = label.length * 6.5 + 14;
    let labelBox = {
      x: anchor.x - width / 2,
      y: anchor.y - 14,
      width,
      height: 20,
    };
    if (label) {
      const original = { ...labelBox };
      for (let step = 0; step < 80; step += 1) {
        const distance = Math.ceil(step / 4) * 24;
        const candidates = [
          { x: 0, y: -distance },
          { x: 0, y: distance },
          { x: -distance, y: 0 },
          { x: distance, y: 0 },
        ];
        const offset = candidates[step % 4]!;
        labelBox = {
          ...original,
          x: original.x + offset.x,
          y: original.y + offset.y,
        };
        const crossesOtherEdge = routes.some(
          (route) =>
            route.tr.id !== tr.id &&
            route.points
              .slice(1)
              .some((p, i) =>
                segmentIntersectsBox(route.points[i]!, p, labelBox),
              ),
        );
        if (
          !crossesOtherEdge &&
          ![...obstacles, ...labels].some((b) => boxesOverlap(labelBox, b, 6))
        )
          break;
      }
      labels.push(labelBox);
    }
    return {
      id: tr.id,
      points,
      path,
      label,
      labelBox,
      labelAnchor: { x: labelBox.x + width / 2, y: labelBox.y + 14 },
    };
  });
  return { boxes, edges };
}
