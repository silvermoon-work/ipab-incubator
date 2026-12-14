import {
  computeDeterministicFallbackStateLayout,
  computeSelfLoopWaypoints,
  resolveAbsoluteStateNodeBoxes,
  type AbsoluteBox,
} from "../layout/state-elk.js";
import { computeSequenceGeometry } from "../layout/sequence-geom.js";
import {
  formatTransitionLabel,
  type Point2D,
  type SequenceView,
  type StateView,
  type UmlDocument,
  type UmlState,
} from "../schema.js";

export interface ExportSvgOptions {
  viewId: string;
  elementIds?: readonly string[];
  padding?: number;
}

export interface ExportSvgResult {
  svg: string;
  width: number;
  height: number;
  viewBox: string;
  exportedElementIds: string[];
}

export function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function createBounds(): Bounds {
  return {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };
}

function expandBounds(
  bounds: Bounds,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): void {
  if (minX < bounds.minX) bounds.minX = minX;
  if (minY < bounds.minY) bounds.minY = minY;
  if (maxX > bounds.maxX) bounds.maxX = maxX;
  if (maxY > bounds.maxY) bounds.maxY = maxY;
}

const SHARED_SVG_DEFS = `<defs>
  <marker id="uml-arrow-filled" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#1e293b"/>
  </marker>
  <marker id="uml-arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
    <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
  <marker id="uml-arrow-reply" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
    <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="#475569" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
</defs>`;

const SHARED_SVG_STYLE = `<style>
  .uml-canvas { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, "DejaVu Sans", sans-serif; }
  .uml-title { font-size: 13px; font-weight: 600; fill: #0f172a; }
  .uml-sub { font-size: 11px; fill: #475569; }
  .uml-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "DejaVu Sans Mono", monospace; font-size: 11px; fill: #334155; }
  .uml-label-bg { fill: #ffffff; stroke: #cbd5e1; stroke-width: 1; rx: 4; }
  .uml-state-box { fill: #ffffff; stroke: #334155; stroke-width: 1.5; }
  .uml-composite-box { fill: #f8fafc; stroke: #64748b; stroke-width: 1.5; stroke-dasharray: 6 3; }
  .uml-choice { fill: #fefce8; stroke: #a16207; stroke-width: 1.5; }
  .uml-edge { fill: none; stroke: #1e293b; stroke-width: 1.5; }
  .uml-edge-dashed { fill: none; stroke: #475569; stroke-width: 1.5; stroke-dasharray: 5 4; }
  .uml-lifeline { stroke: #94a3b8; stroke-width: 1.25; stroke-dasharray: 5 4; }
  .uml-activation { fill: #e0f2fe; stroke: #0284c7; stroke-width: 1.25; }
  .uml-fragment { fill: rgba(248, 250, 252, 0.55); stroke: #64748b; stroke-width: 1.25; }
  .uml-fragment-tab { fill: #e2e8f0; stroke: #64748b; stroke-width: 1.25; }
  .uml-invariant { fill: #f0fdf4; stroke: #15803d; stroke-width: 1.4; }
  .uml-note { fill: #fffbeb; stroke: #d97706; stroke-width: 1.25; }
</style>`;

function computeEdgeEndpoints(
  src: AbsoluteBox,
  dst: AbsoluteBox,
): { start: Point2D; end: Point2D } {
  const srcCx = src.x + src.width / 2;
  const srcCy = src.y + src.height / 2;
  const dstCx = dst.x + dst.width / 2;
  const dstCy = dst.y + dst.height / 2;
  const dx = dstCx - srcCx;
  const dy = dstCy - srcCy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const startX = dx >= 0 ? src.x + src.width : src.x;
    const endX = dx >= 0 ? dst.x : dst.x + dst.width;
    return {
      start: { x: round(startX), y: round(srcCy) },
      end: { x: round(endX), y: round(dstCy) },
    };
  }
  const startY = dy >= 0 ? src.y + src.height : src.y;
  const endY = dy >= 0 ? dst.y : dst.y + dst.height;
  return {
    start: { x: round(srcCx), y: round(startY) },
    end: { x: round(dstCx), y: round(endY) },
  };
}

function renderStateViewSvg(
  doc: UmlDocument,
  view: StateView,
  elementIds: readonly string[] | undefined,
  padding: number,
): ExportSvgResult {
  const sm = doc.backbone.stateMachines.find(
    (m) => m.id === view.stateMachineId,
  );
  if (!sm) {
    throw new Error(
      `State view "${view.id}" references missing stateMachineId "${view.stateMachineId}".`,
    );
  }

  const stateMap = new Map(sm.states.map((s) => [s.id, s]));
  const transitionMap = new Map(sm.transitions.map((t) => [t.id, t]));
  const eventMap = new Map(doc.backbone.events.map((e) => [e.id, e]));

  // Merge persisted layout with deterministic fallback for any missing state
  const missingAny = sm.states.some((s) => !(s.id in view.layout.nodes));
  const mergedNodes = missingAny
    ? {
        ...computeDeterministicFallbackStateLayout(sm, view.layout.direction)
          .nodes,
        ...view.layout.nodes,
      }
    : view.layout.nodes;

  const absBoxes = resolveAbsoluteStateNodeBoxes(sm, mergedNodes);

  // Determine exported semantic closure
  let includedStateIds: Set<string>;
  let includedTransitionIds: Set<string>;

  if (elementIds && elementIds.length > 0) {
    includedStateIds = new Set<string>();
    includedTransitionIds = new Set<string>();

    const addStateWithAncestors = (sid: string): void => {
      let cursor: string | undefined = sid;
      const guard = new Set<string>();
      while (cursor !== undefined && !guard.has(cursor)) {
        guard.add(cursor);
        includedStateIds.add(cursor);
        cursor = stateMap.get(cursor)?.parentStateId;
      }
    };

    for (const id of elementIds) {
      if (stateMap.has(id)) {
        addStateWithAncestors(id);
      } else if (transitionMap.has(id)) {
        includedTransitionIds.add(id);
        const tr = transitionMap.get(id);
        if (tr) {
          addStateWithAncestors(tr.sourceStateId);
          addStateWithAncestors(tr.targetStateId);
        }
      } else {
        throw new Error(
          `Unknown elementId "${id}" in state view "${view.id}".`,
        );
      }
    }

    // Include transitions whose both endpoints are in includedStateIds when states were selected
    const hadExplicitState = elementIds.some((id) => stateMap.has(id));
    if (hadExplicitState) {
      for (const tr of sm.transitions) {
        if (
          includedStateIds.has(tr.sourceStateId) &&
          includedStateIds.has(tr.targetStateId)
        ) {
          includedTransitionIds.add(tr.id);
        }
      }
    }
  } else {
    includedStateIds = new Set(sm.states.map((s) => s.id));
    includedTransitionIds = new Set(sm.transitions.map((t) => t.id));
  }

  // Sort states so composite parents render beneath their children
  const depthOf = (s: UmlState): number => {
    let depth = 0;
    let cursor = s.parentStateId;
    const seen = new Set<string>();
    while (cursor !== undefined && !seen.has(cursor)) {
      seen.add(cursor);
      depth += 1;
      cursor = stateMap.get(cursor)?.parentStateId;
    }
    return depth;
  };

  const orderedStates = sm.states
    .filter((s) => includedStateIds.has(s.id))
    .sort((a, b) => depthOf(a) - depthOf(b));
  const orderedTransitions = sm.transitions.filter((t) =>
    includedTransitionIds.has(t.id),
  );

  const bounds = createBounds();
  const layers: string[] = [];
  const exportedIds: string[] = [];

  for (const state of orderedStates) {
    const box = absBoxes.get(state.id)!;
    exportedIds.push(state.id);
    expandBounds(bounds, box.x, box.y, box.x + box.width, box.y + box.height);

    const parts: string[] = [];
    if (state.kind === "initial") {
      const cx = round(box.x + box.width / 2);
      const cy = round(box.y + box.height / 2);
      const r = round(Math.min(box.width, box.height) / 2);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#0f172a"/>`);
    } else if (state.kind === "final") {
      const cx = round(box.x + box.width / 2);
      const cy = round(box.y + box.height / 2);
      const outerR = round(Math.min(box.width, box.height) / 2);
      const innerR = round(outerR * 0.58);
      parts.push(
        `<circle cx="${cx}" cy="${cy}" r="${outerR}" fill="#ffffff" stroke="#0f172a" stroke-width="2"/>`,
        `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#0f172a"/>`,
      );
    } else if (state.kind === "choice") {
      const cx = round(box.x + box.width / 2);
      const cy = round(box.y + box.height / 2);
      const points = `${cx},${box.y} ${round(box.x + box.width)},${cy} ${cx},${round(box.y + box.height)} ${box.x},${cy}`;
      parts.push(`<polygon points="${points}" class="uml-choice"/>`);
    } else if (state.kind === "composite") {
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" class="uml-composite-box"/>`,
        `<line x1="${box.x}" y1="${round(box.y + 32)}" x2="${round(box.x + box.width)}" y2="${round(box.y + 32)}" stroke="#94a3b8" stroke-width="1"/>`,
        `<text x="${round(box.x + 12)}" y="${round(box.y + 21)}" class="uml-title">${escapeXml(state.name)}</text>`,
      );
    } else {
      const actionLines: string[] = [];
      if (state.entryAction?.trim()) {
        actionLines.push(`entry / ${state.entryAction.trim()}`);
      }
      if (state.doActivity?.trim()) {
        actionLines.push(`do / ${state.doActivity.trim()}`);
      }
      if (state.exitAction?.trim()) {
        actionLines.push(`exit / ${state.exitAction.trim()}`);
      }
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" class="uml-state-box"/>`,
        `<text x="${round(box.x + box.width / 2)}" y="${round(box.y + 24)}" text-anchor="middle" class="uml-title">${escapeXml(state.name)}</text>`,
      );
      if (actionLines.length > 0) {
        parts.push(
          `<line x1="${box.x}" y1="${round(box.y + 34)}" x2="${round(box.x + box.width)}" y2="${round(box.y + 34)}" stroke="#cbd5e1" stroke-width="1"/>`,
        );
        actionLines.forEach((line, idx) => {
          parts.push(
            `<text x="${round(box.x + 12)}" y="${round(box.y + 52 + idx * 18)}" class="uml-mono">${escapeXml(line)}</text>`,
          );
        });
      }
    }

    layers.push(
      `<g data-uml-id="${escapeXml(state.id)}" data-uml-kind="state">${parts.join("")}</g>`,
    );
  }

  for (const tr of orderedTransitions) {
    const srcBox = absBoxes.get(tr.sourceStateId)!;
    const dstBox = absBoxes.get(tr.targetStateId)!;
    exportedIds.push(tr.id);

    const edgeLayout = view.layout.edges[tr.id];
    const isSelf = tr.sourceStateId === tr.targetStateId;
    let d: string;
    let labelX: number;
    let labelY: number;

    if (isSelf) {
      const pts =
        edgeLayout?.waypoints && edgeLayout.waypoints.length >= 4
          ? edgeLayout.waypoints
          : computeSelfLoopWaypoints(srcBox);
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const p2 = pts[2]!;
      const p3 = pts[3]!;
      d = `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`;
      for (const pt of [p0, p1, p2, p3]) {
        expandBounds(bounds, pt.x, pt.y, pt.x, pt.y);
      }
      labelX = round((p1.x + p2.x) / 2 + (edgeLayout?.labelOffset?.x ?? 0));
      labelY = round(
        Math.min(p1.y, p2.y) - 6 + (edgeLayout?.labelOffset?.y ?? 0),
      );
    } else if (edgeLayout?.waypoints && edgeLayout.waypoints.length >= 2) {
      const pts = edgeLayout.waypoints;
      d = pts
        .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
        .join(" ");
      for (const pt of pts) {
        expandBounds(bounds, pt.x, pt.y, pt.x, pt.y);
      }
      const mid = pts[Math.floor(pts.length / 2)]!;
      labelX = round(mid.x + (edgeLayout.labelOffset?.x ?? 0));
      labelY = round(mid.y - 8 + (edgeLayout.labelOffset?.y ?? -6));
    } else {
      const { start, end } = computeEdgeEndpoints(srcBox, dstBox);
      const midX = round((start.x + end.x) / 2);
      const midY = round((start.y + end.y) / 2);
      d = `M ${start.x} ${start.y} Q ${midX} ${start.y}, ${end.x} ${end.y}`;
      expandBounds(
        bounds,
        Math.min(start.x, end.x),
        Math.min(start.y, end.y),
        Math.max(start.x, end.x),
        Math.max(start.y, end.y),
      );
      labelX = round(midX + (edgeLayout?.labelOffset?.x ?? 0));
      labelY = round(midY - 8 + (edgeLayout?.labelOffset?.y ?? 0));
    }

    const labelText = formatTransitionLabel(
      tr,
      tr.eventId ? eventMap.get(tr.eventId) : undefined,
    );
    const parts: string[] = [
      `<path d="${d}" class="uml-edge" marker-end="url(#uml-arrow-filled)"/>`,
    ];
    if (labelText.length > 0) {
      const pillW = round(labelText.length * 6.5 + 14);
      const pillH = 20;
      const pillX = round(labelX - pillW / 2);
      const pillY = round(labelY - 14);
      expandBounds(bounds, pillX, pillY, pillX + pillW, pillY + pillH);
      parts.push(
        `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" class="uml-label-bg"/>`,
        `<text x="${labelX}" y="${labelY}" text-anchor="middle" class="uml-sub">${escapeXml(labelText)}</text>`,
      );
    }

    layers.push(
      `<g data-uml-id="${escapeXml(tr.id)}" data-uml-kind="transition">${parts.join("")}</g>`,
    );
  }

  if (!Number.isFinite(bounds.minX)) {
    expandBounds(bounds, 0, 0, 200, 120);
  }

  const vbX = round(bounds.minX - padding);
  const vbY = round(bounds.minY - padding);
  const width = round(Math.max(1, bounds.maxX - bounds.minX + padding * 2));
  const height = round(Math.max(1, bounds.maxY - bounds.minY + padding * 2));
  const viewBox = `${vbX} ${vbY} ${width} ${height}`;

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" class="uml-canvas">`,
    SHARED_SVG_DEFS,
    SHARED_SVG_STYLE,
    `<rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="#ffffff"/>`,
    ...layers,
    `</svg>`,
  ].join("\n");

  return {
    svg,
    width,
    height,
    viewBox,
    exportedElementIds: exportedIds,
  };
}

function renderSequenceViewSvg(
  doc: UmlDocument,
  view: SequenceView,
  elementIds: readonly string[] | undefined,
  padding: number,
): ExportSvgResult {
  const geom = computeSequenceGeometry(doc, view);
  const participantMap = new Map(geom.participants.map((p) => [p.id, p]));
  const messageMap = new Map(geom.messages.map((m) => [m.id, m]));
  const fragmentMap = new Map(geom.fragments.map((f) => [f.id, f]));
  const invariantMap = new Map(geom.invariants.map((i) => [i.id, i]));
  const noteMap = new Map(geom.notes.map((n) => [n.id, n]));

  let incParticipants: Set<string>;
  let incMessages: Set<string>;
  let incFragments: Set<string>;
  let incInvariants: Set<string>;
  let incNotes: Set<string>;

  if (elementIds && elementIds.length > 0) {
    incParticipants = new Set<string>();
    incMessages = new Set<string>();
    incFragments = new Set<string>();
    incInvariants = new Set<string>();
    incNotes = new Set<string>();

    const includeMessage = (mid: string): void => {
      const m = messageMap.get(mid);
      if (!m) return;
      incMessages.add(mid);
      incParticipants.add(m.fromParticipantId);
      incParticipants.add(m.toParticipantId);
    };

    for (const id of elementIds) {
      if (participantMap.has(id)) {
        incParticipants.add(id);
      } else if (messageMap.has(id)) {
        includeMessage(id);
      } else if (fragmentMap.has(id)) {
        incFragments.add(id);
        for (const mid of fragmentMap.get(id)!.messageIds) {
          includeMessage(mid);
        }
      } else if (invariantMap.has(id)) {
        incInvariants.add(id);
        incParticipants.add(invariantMap.get(id)!.participantId);
      } else if (noteMap.has(id)) {
        incNotes.add(id);
        for (const pid of noteMap.get(id)!.targetParticipantIds) {
          incParticipants.add(pid);
        }
      } else {
        throw new Error(
          `Unknown elementId "${id}" in sequence view "${view.id}".`,
        );
      }
    }

    // If participants were explicitly chosen, include messages between them & attached invariants/notes
    const hadExplicitParticipant = elementIds.some((id) =>
      participantMap.has(id),
    );
    if (hadExplicitParticipant) {
      for (const m of geom.messages) {
        if (
          incParticipants.has(m.fromParticipantId) &&
          incParticipants.has(m.toParticipantId)
        ) {
          incMessages.add(m.id);
        }
      }
      for (const inv of geom.invariants) {
        if (incParticipants.has(inv.participantId)) {
          incInvariants.add(inv.id);
        }
      }
      for (const note of geom.notes) {
        if (
          note.targetParticipantIds.every((pid) => incParticipants.has(pid))
        ) {
          incNotes.add(note.id);
        }
      }
    }
  } else {
    incParticipants = new Set(geom.participants.map((p) => p.id));
    incMessages = new Set(geom.messages.map((m) => m.id));
    incFragments = new Set(geom.fragments.map((f) => f.id));
    incInvariants = new Set(geom.invariants.map((i) => i.id));
    incNotes = new Set(geom.notes.map((n) => n.id));
  }

  const isPartial = Boolean(elementIds && elementIds.length > 0);
  const bounds = createBounds();
  const layers: string[] = [];
  const exportedIds: string[] = [];

  // For partial exports, tighten lifeline Y span around the included rows
  let partialMaxY = 0;
  if (isPartial) {
    for (const m of geom.messages) {
      if (incMessages.has(m.id)) {
        partialMaxY = Math.max(
          partialMaxY,
          m.y + (m.isSelf ? m.selfLoopHeight + 16 : 24),
        );
      }
    }
    for (const f of geom.fragments) {
      if (incFragments.has(f.id)) {
        partialMaxY = Math.max(partialMaxY, f.y + f.height + 12);
      }
    }
    for (const inv of geom.invariants) {
      if (incInvariants.has(inv.id)) {
        partialMaxY = Math.max(partialMaxY, inv.y + inv.height + 16);
      }
    }
    for (const n of geom.notes) {
      if (incNotes.has(n.id)) {
        partialMaxY = Math.max(partialMaxY, n.y + n.height + 16);
      }
    }
  }

  // 1. Fragments (background)
  for (const frag of geom.fragments) {
    if (!incFragments.has(frag.id)) continue;
    exportedIds.push(frag.id);
    expandBounds(
      bounds,
      frag.x,
      frag.y,
      frag.x + frag.width,
      frag.y + frag.height,
    );
    const tabW = Math.max(56, frag.kind.length * 9 + 26);
    const tabH = 22;
    const tabPoints = `${frag.x},${frag.y} ${round(frag.x + tabW)},${frag.y} ${round(frag.x + tabW)},${round(frag.y + tabH - 6)} ${round(frag.x + tabW - 8)},${round(frag.y + tabH)} ${frag.x},${round(frag.y + tabH)}`;
    const parts: string[] = [
      `<rect x="${frag.x}" y="${frag.y}" width="${frag.width}" height="${frag.height}" rx="4" class="uml-fragment"/>`,
      `<polygon points="${tabPoints}" class="uml-fragment-tab"/>`,
      `<text x="${round(frag.x + 8)}" y="${round(frag.y + 15)}" class="uml-title">${escapeXml(frag.kind)}</text>`,
    ];
    const headerGuard = frag.firstOperandGuard
      ? `[${frag.firstOperandGuard}]`
      : frag.label;
    if (headerGuard) {
      parts.push(
        `<text x="${round(frag.x + tabW + 8)}" y="${round(frag.y + 15)}" class="uml-sub">${escapeXml(headerGuard)}</text>`,
      );
    }
    for (const div of frag.dividers) {
      parts.push(
        `<line x1="${frag.x}" y1="${div.y}" x2="${round(frag.x + frag.width)}" y2="${div.y}" stroke="#64748b" stroke-width="1" stroke-dasharray="5 4"/>`,
      );
      if (div.guard) {
        parts.push(
          `<text x="${round(frag.x + 10)}" y="${round(div.y + 15)}" class="uml-sub">[${escapeXml(div.guard)}]</text>`,
        );
      }
    }
    layers.push(
      `<g data-uml-id="${escapeXml(frag.id)}" data-uml-kind="fragment">${parts.join("")}</g>`,
    );
  }

  // 2. Participants & lifelines
  for (const p of geom.participants) {
    if (!incParticipants.has(p.id)) continue;
    exportedIds.push(p.id);
    const lifelineEnd =
      isPartial && partialMaxY > p.lifelineStartY
        ? Math.min(p.lifelineEndY, partialMaxY)
        : p.lifelineEndY;
    expandBounds(
      bounds,
      p.headerX,
      p.headerY,
      p.headerX + p.headerWidth,
      lifelineEnd,
    );

    const parts: string[] = [
      `<line x1="${p.centerX}" y1="${p.lifelineStartY}" x2="${p.centerX}" y2="${lifelineEnd}" class="uml-lifeline"/>`,
    ];
    if (p.entityKind === "actor") {
      const cx = p.centerX;
      const top = p.headerY;
      parts.push(
        `<circle cx="${cx}" cy="${round(top + 10)}" r="7" fill="#ffffff" stroke="#1e293b" stroke-width="1.5"/>`,
        `<line x1="${cx}" y1="${round(top + 17)}" x2="${cx}" y2="${round(top + 33)}" stroke="#1e293b" stroke-width="1.5"/>`,
        `<line x1="${round(cx - 12)}" y1="${round(top + 23)}" x2="${round(cx + 12)}" y2="${round(top + 23)}" stroke="#1e293b" stroke-width="1.5"/>`,
        `<line x1="${cx}" y1="${round(top + 33)}" x2="${round(cx - 10)}" y2="${round(top + 44)}" stroke="#1e293b" stroke-width="1.5"/>`,
        `<line x1="${cx}" y1="${round(top + 33)}" x2="${round(cx + 10)}" y2="${round(top + 44)}" stroke="#1e293b" stroke-width="1.5"/>`,
        `<text x="${cx}" y="${round(top + 57)}" text-anchor="middle" class="uml-title">${escapeXml(p.label)}</text>`,
      );
    } else {
      parts.push(
        `<rect x="${p.headerX}" y="${p.headerY}" width="${p.headerWidth}" height="${p.headerHeight}" rx="6" class="uml-state-box"/>`,
      );
      if (p.stereotype) {
        parts.push(
          `<text x="${p.centerX}" y="${round(p.headerY + 17)}" text-anchor="middle" class="uml-sub">&lt;&lt;${escapeXml(p.stereotype)}&gt;&gt;</text>`,
          `<text x="${p.centerX}" y="${round(p.headerY + 35)}" text-anchor="middle" class="uml-title">${escapeXml(p.label)}</text>`,
        );
      } else {
        parts.push(
          `<text x="${p.centerX}" y="${round(p.headerY + p.headerHeight / 2 + 4)}" text-anchor="middle" class="uml-title">${escapeXml(p.label)}</text>`,
        );
      }
    }

    if (p.destroyedAtY !== undefined && p.destroyedAtY <= lifelineEnd) {
      const dy = p.destroyedAtY;
      parts.push(
        `<line x1="${round(p.centerX - 8)}" y1="${round(dy - 8)}" x2="${round(p.centerX + 8)}" y2="${round(dy + 8)}" stroke="#dc2626" stroke-width="2"/>`,
        `<line x1="${round(p.centerX + 8)}" y1="${round(dy - 8)}" x2="${round(p.centerX - 8)}" y2="${round(dy + 8)}" stroke="#dc2626" stroke-width="2"/>`,
      );
    }

    layers.push(
      `<g data-uml-id="${escapeXml(p.id)}" data-uml-kind="participant">${parts.join("")}</g>`,
    );
  }

  // 3. Activations
  if (!isPartial) {
    for (const act of geom.activations) {
      if (!incParticipants.has(act.participantId)) continue;
      layers.push(
        `<rect x="${act.x}" y="${act.y}" width="${act.width}" height="${act.height}" rx="2" class="uml-activation"/>`,
      );
    }
  }

  // 4. Messages
  for (const msg of geom.messages) {
    if (!incMessages.has(msg.id)) continue;
    exportedIds.push(msg.id);

    const marker =
      msg.kind === "async"
        ? "url(#uml-arrow-open)"
        : msg.kind === "reply"
          ? "url(#uml-arrow-reply)"
          : "url(#uml-arrow-filled)";
    const edgeClass = msg.kind === "reply" ? "uml-edge-dashed" : "uml-edge";
    const parts: string[] = [];

    if (msg.isSelf) {
      const x1 = msg.fromX;
      const x2 = round(msg.fromX + msg.selfLoopWidth);
      const y1 = msg.y;
      const y2 = round(msg.y + msg.selfLoopHeight);
      parts.push(
        `<path d="M ${x1} ${y1} L ${x2} ${y1} L ${x2} ${y2} L ${x1} ${y2}" class="${edgeClass}" marker-end="${marker}"/>`,
        `<text x="${round(x2 + 6)}" y="${round((y1 + y2) / 2 + 4)}" class="uml-sub">${escapeXml(msg.label)}</text>`,
      );
      expandBounds(bounds, x1, y1 - 12, x2 + msg.label.length * 7 + 12, y2 + 6);
    } else {
      const midX = round((msg.fromX + msg.toX) / 2);
      parts.push(
        `<line x1="${msg.fromX}" y1="${msg.y}" x2="${msg.toX}" y2="${msg.y}" class="${edgeClass}" marker-end="${marker}"/>`,
        `<text x="${midX}" y="${round(msg.y - 7)}" text-anchor="middle" class="uml-sub">${escapeXml(msg.label)}</text>`,
      );
      expandBounds(
        bounds,
        Math.min(msg.fromX, msg.toX),
        msg.y - 20,
        Math.max(msg.fromX, msg.toX),
        msg.y + 10,
      );
    }

    layers.push(
      `<g data-uml-id="${escapeXml(msg.id)}" data-uml-kind="message">${parts.join("")}</g>`,
    );
  }

  // 5. State Invariants
  for (const inv of geom.invariants) {
    if (!incInvariants.has(inv.id)) continue;
    exportedIds.push(inv.id);
    const left = round(inv.centerX - inv.width / 2);
    const right = round(inv.centerX + inv.width / 2);
    const top = inv.y;
    const bottom = round(inv.y + inv.height);
    const midY = round(inv.y + inv.height / 2);
    const notch = 12;
    const pts = `${round(left + notch)},${top} ${round(right - notch)},${top} ${right},${midY} ${round(right - notch)},${bottom} ${round(left + notch)},${bottom} ${left},${midY}`;
    expandBounds(bounds, left, top, right, bottom);
    layers.push(
      `<g data-uml-id="${escapeXml(inv.id)}" data-uml-kind="stateInvariant"><polygon points="${pts}" class="uml-invariant"/><text x="${inv.centerX}" y="${round(midY + 4)}" text-anchor="middle" class="uml-sub">${escapeXml(inv.label)}</text></g>`,
    );
  }

  // 6. Notes
  for (const note of geom.notes) {
    if (!incNotes.has(note.id)) continue;
    exportedIds.push(note.id);
    const right = round(note.x + note.width);
    const bottom = round(note.y + note.height);
    const fold = 10;
    const poly = `${note.x},${note.y} ${round(right - fold)},${note.y} ${right},${round(note.y + fold)} ${right},${bottom} ${note.x},${bottom}`;
    expandBounds(bounds, note.x, note.y, right, bottom);
    layers.push(
      `<g data-uml-id="${escapeXml(note.id)}" data-uml-kind="note"><polygon points="${poly}" class="uml-note"/><path d="M ${round(right - fold)} ${note.y} L ${round(right - fold)} ${round(note.y + fold)} L ${right} ${round(note.y + fold)}" fill="none" stroke="#d97706" stroke-width="1"/><text x="${round(note.x + note.width / 2)}" y="${round(note.y + note.height / 2 + 4)}" text-anchor="middle" class="uml-sub">${escapeXml(note.text)}</text></g>`,
    );
  }

  if (!Number.isFinite(bounds.minX)) {
    expandBounds(bounds, 0, 0, geom.width, geom.height);
  }

  const vbX = isPartial ? round(bounds.minX - padding) : 0;
  const vbY = isPartial ? round(bounds.minY - padding) : 0;
  const width = isPartial
    ? round(Math.max(1, bounds.maxX - bounds.minX + padding * 2))
    : geom.width;
  const height = isPartial
    ? round(Math.max(1, bounds.maxY - bounds.minY + padding * 2))
    : geom.height;
  const viewBox = `${vbX} ${vbY} ${width} ${height}`;

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" class="uml-canvas">`,
    SHARED_SVG_DEFS,
    SHARED_SVG_STYLE,
    `<rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="#ffffff"/>`,
    ...layers,
    `</svg>`,
  ].join("\n");

  return {
    svg,
    width,
    height,
    viewBox,
    exportedElementIds: exportedIds,
  };
}

/**
 * Pure TypeScript, zero-DOM deterministic SVG 1.1 exporter for State & Sequence views.
 * Supports full-view and semantic-closure partial subgraph export via `elementIds`.
 */
export function exportSvg(
  doc: UmlDocument,
  options: ExportSvgOptions,
): ExportSvgResult {
  const view = doc.views.find((v) => v.id === options.viewId);
  if (!view) {
    throw new Error(`View "${options.viewId}" not found.`);
  }
  const padding = options.padding ?? 24;
  if (view.kind === "state") {
    return renderStateViewSvg(doc, view, options.elementIds, padding);
  }
  return renderSequenceViewSvg(doc, view, options.elementIds, padding);
}
