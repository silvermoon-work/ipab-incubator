import { orderSequenceParticipants } from "../layout/sequence-geom.js";
import { computeDeterministicFallbackStateLayout } from "../layout/state-elk.js";
import {
  formatTransitionLabel,
  type SequenceView,
  type StateView,
  type UmlDocument,
  type UmlEntity,
  type UmlFragment,
  type UmlFragmentKind,
  type UmlFragmentOperand,
  type UmlInteraction,
  type UmlMessage,
  type UmlMessageKind,
  type UmlNote,
  type UmlParticipant,
  type UmlState,
  type UmlStateInvariant,
  type UmlStateMachine,
  type UmlTransition,
} from "../schema.js";

export type MermaidDiagramType = "stateDiagram-v2" | "sequenceDiagram";

export interface ExportMermaidResult {
  mermaid: string;
  diagramType: MermaidDiagramType;
  warnings: string[];
}

export interface ImportMermaidOptions {
  document?: UmlDocument;
  viewId?: string;
  title?: string;
  mergeIntoBackbone?: boolean;
}

export interface ImportMermaidResult {
  document: UmlDocument;
  viewId: string;
  diagramType: MermaidDiagramType;
  warnings: string[];
}

export class MermaidSyntaxError extends Error {
  readonly line: number;

  constructor(line: number, detail: string) {
    super(`Line ${line}: ${detail}`);
    this.name = "MermaidSyntaxError";
    this.line = line;
  }
}

function sanitizeMermaidId(raw: string): string {
  const cleaned = raw.trim().replaceAll(/[^A-Za-z0-9_-]/g, "_");
  return cleaned.length > 0 ? cleaned : "item";
}

function escapeMermaidQuote(text: string): string {
  return text.replaceAll('"', "'");
}

function nextUniqueId(
  prefix: string,
  existingIds: ReadonlySet<string>,
): string {
  let counter = existingIds.size + 1;
  while (existingIds.has(`${prefix}${counter}`)) {
    counter += 1;
  }
  return `${prefix}${counter}`;
}

function exportStateMermaid(
  doc: UmlDocument,
  view: StateView,
): ExportMermaidResult {
  const sm = doc.backbone.stateMachines.find(
    (m) => m.id === view.stateMachineId,
  );
  if (!sm) {
    throw new Error(
      `State view "${view.id}" references missing state machine "${view.stateMachineId}".`,
    );
  }

  const warnings: string[] = [];
  const eventMap = new Map(doc.backbone.events.map((e) => [e.id, e]));
  const stateMap = new Map(sm.states.map((s) => [s.id, s]));
  const childrenByParent = new Map<string | undefined, UmlState[]>();
  for (const s of sm.states) {
    const list = childrenByParent.get(s.parentStateId) ?? [];
    list.push(s);
    childrenByParent.set(s.parentStateId, list);
  }

  if (Object.keys(view.layout.nodes).length > 0) {
    warnings.push(
      "Manual state diagram layout coordinates are not preserved in Mermaid stateDiagram-v2.",
    );
  }
  if (sm.ownerEntityId) {
    warnings.push(
      `State machine ownerEntityId "${sm.ownerEntityId}" is not natively represented in Mermaid stateDiagram-v2.`,
    );
  }

  const lines: string[] = ["stateDiagram-v2"];
  if (view.layout.direction === "RIGHT") {
    lines.push("  direction LR");
  } else {
    lines.push("  direction TB");
  }

  const refOf = (stateId: string): string => {
    const s = stateMap.get(stateId);
    if (s && (s.kind === "initial" || s.kind === "final")) {
      return "[*]";
    }
    return sanitizeMermaidId(stateId);
  };

  const emitStateBlock = (
    parentId: string | undefined,
    indent: string,
  ): void => {
    const children = childrenByParent.get(parentId) ?? [];
    for (const s of children) {
      if (s.kind === "initial" || s.kind === "final") continue;
      const mid = sanitizeMermaidId(s.id);
      if (s.kind === "choice") {
        lines.push(`${indent}state ${mid} <<choice>>`);
      } else if (s.kind === "composite") {
        lines.push(
          `${indent}state "${escapeMermaidQuote(s.name)}" as ${mid} {`,
        );
        emitStateBlock(s.id, `${indent}  `);
        // Emit transitions strictly internal to this composite state
        const childIds = new Set(
          (childrenByParent.get(s.id) ?? []).map((c) => c.id),
        );
        for (const tr of sm.transitions) {
          if (
            childIds.has(tr.sourceStateId) &&
            childIds.has(tr.targetStateId)
          ) {
            const label = formatTransitionLabel(
              tr,
              tr.eventId ? eventMap.get(tr.eventId) : undefined,
            );
            const suffix = label.length > 0 ? ` : ${label}` : "";
            lines.push(
              `${indent}  ${refOf(tr.sourceStateId)} --> ${refOf(tr.targetStateId)}${suffix}`,
            );
          }
        }
        lines.push(`${indent}}`);
      } else {
        if (s.name && s.name !== mid) {
          lines.push(
            `${indent}state "${escapeMermaidQuote(s.name)}" as ${mid}`,
          );
        }
        if (s.entryAction?.trim()) {
          lines.push(`${indent}${mid} : entry / ${s.entryAction.trim()}`);
        }
        if (s.doActivity?.trim()) {
          lines.push(`${indent}${mid} : do / ${s.doActivity.trim()}`);
        }
        if (s.exitAction?.trim()) {
          lines.push(`${indent}${mid} : exit / ${s.exitAction.trim()}`);
        }
      }
    }
  };

  emitStateBlock(undefined, "  ");

  // Emit transitions not strictly internal to a composite state
  for (const tr of sm.transitions) {
    const srcParent = stateMap.get(tr.sourceStateId)?.parentStateId;
    const dstParent = stateMap.get(tr.targetStateId)?.parentStateId;
    if (srcParent !== undefined && srcParent === dstParent) {
      continue;
    }
    const label = formatTransitionLabel(
      tr,
      tr.eventId ? eventMap.get(tr.eventId) : undefined,
    );
    const suffix = label.length > 0 ? ` : ${label}` : "";
    lines.push(
      `  ${refOf(tr.sourceStateId)} --> ${refOf(tr.targetStateId)}${suffix}`,
    );
  }

  return {
    mermaid: `${lines.join("\n")}\n`,
    diagramType: "stateDiagram-v2",
    warnings,
  };
}

function arrowForMessageKind(kind: UmlMessageKind): string {
  switch (kind) {
    case "sync":
    case "create":
    case "destroy":
    case "self":
      return "->>";
    case "async":
      return "-)";
    case "reply":
      return "-->>";
  }
}

function exportSequenceMermaid(
  doc: UmlDocument,
  view: SequenceView,
): ExportMermaidResult {
  const interaction = doc.backbone.interactions.find(
    (item) => item.id === view.interactionId,
  );
  if (!interaction) {
    throw new Error(
      `Sequence view "${view.id}" references missing interaction "${view.interactionId}".`,
    );
  }

  const warnings: string[] = [];
  const entityMap = new Map(doc.backbone.entities.map((e) => [e.id, e]));
  const orderedParticipants = orderSequenceParticipants(
    interaction.participants,
    view.layout.participantOrder,
  );

  const lines: string[] = ["sequenceDiagram"];

  const createdParticipantIds = new Set(
    interaction.messages
      .filter((m) => m.kind === "create")
      .map((m) => m.toParticipantId),
  );

  for (const p of orderedParticipants) {
    if (createdParticipantIds.has(p.id)) continue;
    const entity = entityMap.get(p.entityId);
    const decl = entity?.kind === "actor" ? "actor" : "participant";
    const label = p.alias?.trim() || entity?.name || p.id;
    const pid = sanitizeMermaidId(p.id);
    if (label !== pid) {
      lines.push(`  ${decl} ${pid} as ${label}`);
    } else {
      lines.push(`  ${decl} ${pid}`);
    }
  }

  const sortedMessages = [...interaction.messages].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );

  // Check for cross-view metadata that cannot be represented losslessly
  const linkedMessages = sortedMessages.filter((m) => m.triggersTransition);
  if (linkedMessages.length > 0) {
    warnings.push(
      `${linkedMessages.length} message triggersTransition cross-view link(s) cannot be natively represented in Mermaid sequenceDiagram.`,
    );
  }
  const linkedInvariants = interaction.stateInvariants.filter(
    (i) => i.stateRef,
  );
  if (linkedInvariants.length > 0) {
    warnings.push(
      `${linkedInvariants.length} stateInvariant stateRef cross-view link(s) cannot be natively represented in Mermaid sequenceDiagram.`,
    );
  }

  const invariantsByOrder = new Map<number, UmlStateInvariant[]>();
  for (const inv of interaction.stateInvariants) {
    const list = invariantsByOrder.get(inv.afterMessageOrder) ?? [];
    list.push(inv);
    invariantsByOrder.set(inv.afterMessageOrder, list);
  }
  const notesByOrder = new Map<number, UmlNote[]>();
  for (const note of interaction.notes) {
    const key = note.afterMessageOrder ?? 0;
    const list = notesByOrder.get(key) ?? [];
    list.push(note);
    notesByOrder.set(key, list);
  }

  const emitDecorations = (orderVal: number, indent: string): void => {
    for (const inv of invariantsByOrder.get(orderVal) ?? []) {
      lines.push(
        `${indent}Note over ${sanitizeMermaidId(inv.participantId)}: <<state>> ${inv.label}`,
      );
    }
    for (const note of notesByOrder.get(orderVal) ?? []) {
      const targets = note.targetParticipantIds
        .map(sanitizeMermaidId)
        .join(",");
      lines.push(`${indent}Note over ${targets}: ${note.text}`);
    }
  };

  // Precompute fragment span indices over sortedMessages
  const msgIndexById = new Map(sortedMessages.map((m, i) => [m.id, i]));
  interface FragSpan {
    frag: UmlFragment;
    startIdx: number;
    endIdx: number;
    operandStarts: Map<number, { guard?: string; isFirst: boolean }>;
  }
  const fragSpans: FragSpan[] = [];
  for (const frag of interaction.fragments) {
    const indices = frag.operands
      .flatMap((op) => op.messageIds)
      .map((id) => msgIndexById.get(id))
      .filter((i): i is number => i !== undefined);
    if (indices.length === 0) continue;
    const startIdx = Math.min(...indices);
    const endIdx = Math.max(...indices);
    const operandStarts = new Map<
      number,
      { guard?: string; isFirst: boolean }
    >();
    frag.operands.forEach((op, opIdx) => {
      const opIndices = op.messageIds
        .map((id) => msgIndexById.get(id))
        .filter((i): i is number => i !== undefined);
      if (opIndices.length === 0) return;
      const firstIdx = Math.min(...opIndices);
      operandStarts.set(firstIdx, {
        ...(op.guard !== undefined ? { guard: op.guard } : {}),
        isFirst: opIdx === 0,
      });
    });
    fragSpans.push({ frag, startIdx, endIdx, operandStarts });
  }
  // Sort outer fragments (wider spans) first when opening
  fragSpans.sort(
    (a, b) =>
      a.startIdx - b.startIdx ||
      b.endIdx - b.startIdx - (a.endIdx - a.startIdx),
  );

  emitDecorations(0, "  ");

  const openStack: FragSpan[] = [];
  const participantById = new Map(orderedParticipants.map((p) => [p.id, p]));

  sortedMessages.forEach((msg, idx) => {
    // Open fragments starting at idx
    for (const span of fragSpans) {
      if (span.startIdx === idx) {
        const indent = "  ".repeat(openStack.length + 1);
        const firstGuard = span.frag.operands[0]?.guard;
        const headerText = firstGuard ?? span.frag.label;
        lines.push(
          `${indent}${span.frag.kind}${headerText ? ` ${headerText}` : ""}`,
        );
        openStack.push(span);
      }
    }

    // Emit else / and for any currently open fragment whose non-first operand begins at idx
    for (let sIdx = openStack.length - 1; sIdx >= 0; sIdx -= 1) {
      const span = openStack[sIdx]!;
      const opStart = span.operandStarts.get(idx);
      if (opStart && !opStart.isFirst) {
        const indent = "  ".repeat(sIdx + 1);
        const kw = span.frag.kind === "par" ? "and" : "else";
        lines.push(`${indent}${kw}${opStart.guard ? ` ${opStart.guard}` : ""}`);
      }
    }

    const indent = "  ".repeat(openStack.length + 1);
    const fromId = sanitizeMermaidId(msg.fromParticipantId);
    const toId = sanitizeMermaidId(msg.toParticipantId);

    if (msg.kind === "create") {
      const targetP = participantById.get(msg.toParticipantId);
      const entity = targetP ? entityMap.get(targetP.entityId) : undefined;
      const decl = entity?.kind === "actor" ? "actor" : "participant";
      const label = targetP?.alias?.trim() || entity?.name || toId;
      lines.push(
        `${indent}create ${decl} ${toId}${label !== toId ? ` as ${label}` : ""}`,
      );
    }

    lines.push(
      `${indent}${fromId}${arrowForMessageKind(msg.kind)}${toId}: ${msg.label}`,
    );

    if (msg.kind === "destroy") {
      lines.push(`${indent}destroy ${toId}`);
    }

    emitDecorations(msg.order, indent);

    // Close fragments ending at idx (LIFO)
    while (
      openStack.length > 0 &&
      openStack[openStack.length - 1]!.endIdx === idx
    ) {
      openStack.pop();
      const closeIndent = "  ".repeat(openStack.length + 1);
      lines.push(`${closeIndent}end`);
    }
  });

  return {
    mermaid: `${lines.join("\n")}\n`,
    diagramType: "sequenceDiagram",
    warnings,
  };
}

export function exportMermaid(
  doc: UmlDocument,
  viewId: string,
): ExportMermaidResult {
  const view = doc.views.find((v) => v.id === viewId);
  if (!view) {
    throw new Error(`View "${viewId}" not found.`);
  }
  if (view.kind === "state") {
    return exportStateMermaid(doc, view);
  }
  return exportSequenceMermaid(doc, view);
}

function parseTransitionLabelText(raw: string): {
  trigger?: string;
  guard?: string;
  action?: string;
} {
  let rest = raw.trim();
  let action: string | undefined;
  const slashIdx = rest.indexOf("/");
  if (slashIdx !== -1) {
    action = rest.slice(slashIdx + 1).trim();
    rest = rest.slice(0, slashIdx).trim();
  }
  let guard: string | undefined;
  const guardMatch = /\[([^\]]+)\]/.exec(rest);
  if (guardMatch) {
    guard = guardMatch[1]!.trim();
    rest = (
      rest.slice(0, guardMatch.index) +
      rest.slice(guardMatch.index + guardMatch[0].length)
    ).trim();
  }
  const trigger = rest.length > 0 ? rest : undefined;
  return {
    ...(trigger ? { trigger } : {}),
    ...(guard ? { guard } : {}),
    ...(action ? { action } : {}),
  };
}

function parseStateDiagram(
  lines: readonly string[],
  startIndex: number,
  options: ImportMermaidOptions,
): ImportMermaidResult {
  const warnings: string[] = [];
  const statesById = new Map<string, UmlState>();
  const transitions: UmlTransition[] = [];
  const parentStack: string[] = [];
  let direction: "RIGHT" | "DOWN" = "RIGHT";
  let initialCounter = 0;
  let finalCounter = 0;
  let trCounter = 0;

  const ensureState = (
    id: string,
    kind: UmlState["kind"],
    name?: string,
    parentId?: string,
  ): UmlState => {
    const existing = statesById.get(id);
    if (existing) {
      if (kind !== "normal" && existing.kind === "normal") {
        existing.kind = kind;
      }
      if (name !== undefined && existing.name === existing.id) {
        existing.name = name;
      }
      if (parentId !== undefined && existing.parentStateId === undefined) {
        existing.parentStateId = parentId;
      }
      return existing;
    }
    const created: UmlState = {
      id,
      name: name ?? id,
      kind,
      ...(parentId !== undefined ? { parentStateId: parentId } : {}),
    };
    statesById.set(id, created);
    return created;
  };

  for (let i = startIndex; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const raw = lines[i]!.trim();
    if (raw.length === 0 || raw.startsWith("%%")) continue;

    const currentParent = parentStack[parentStack.length - 1];

    if (raw === "}") {
      if (parentStack.length === 0) {
        throw new MermaidSyntaxError(lineNum, 'Unexpected closing brace "}".');
      }
      parentStack.pop();
      continue;
    }

    const dirMatch = /^direction\s+(LR|RL|TB|TD|BT)$/i.exec(raw);
    if (dirMatch) {
      const d = dirMatch[1]!.toUpperCase();
      direction = d === "LR" || d === "RL" ? "RIGHT" : "DOWN";
      continue;
    }

    // Choice state: state id <<choice>>
    const choiceMatch = /^state\s+([A-Za-z0-9_-]+)\s+<<choice>>$/i.exec(raw);
    if (choiceMatch) {
      const id = choiceMatch[1]!;
      ensureState(id, "choice", id, currentParent);
      continue;
    }

    // Composite block: state "Label" as id {  OR  state id {
    const compAliasMatch =
      /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_-]+)\s*\{$/.exec(raw);
    if (compAliasMatch) {
      const label = compAliasMatch[1]!;
      const id = compAliasMatch[2]!;
      ensureState(id, "composite", label, currentParent);
      parentStack.push(id);
      continue;
    }

    const compSimpleMatch = /^state\s+([A-Za-z0-9_-]+)\s*\{$/.exec(raw);
    if (compSimpleMatch) {
      const id = compSimpleMatch[1]!;
      ensureState(id, "composite", id, currentParent);
      parentStack.push(id);
      continue;
    }

    // State alias: state "Label" as id
    const stateAliasMatch = /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_-]+)$/.exec(
      raw,
    );
    if (stateAliasMatch) {
      const label = stateAliasMatch[1]!;
      const id = stateAliasMatch[2]!;
      ensureState(id, "normal", label, currentParent);
      continue;
    }

    // Transition: src --> dst (: label)?
    const trMatch =
      /^(\[\*\]|[A-Za-z0-9_-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_-]+)(?:\s*:\s*(.*))?$/.exec(
        raw,
      );
    if (trMatch) {
      const rawSrc = trMatch[1]!;
      const rawDst = trMatch[2]!;
      const rawLabel = trMatch[3]?.trim() ?? "";

      let srcId: string;
      if (rawSrc === "[*]") {
        const candidateId =
          currentParent !== undefined
            ? `${currentParent}-initial`
            : "state-initial";
        srcId =
          statesById.has(candidateId) &&
          statesById.get(candidateId)?.kind === "initial"
            ? candidateId
            : initialCounter === 0 && currentParent === undefined
              ? candidateId
              : `${candidateId}-${++initialCounter}`;
        ensureState(srcId, "initial", "Start", currentParent);
      } else {
        srcId = rawSrc;
        ensureState(srcId, "normal", srcId, currentParent);
      }

      let dstId: string;
      if (rawDst === "[*]") {
        const candidateId =
          currentParent !== undefined
            ? `${currentParent}-final`
            : "state-final";
        dstId =
          statesById.has(candidateId) &&
          statesById.get(candidateId)?.kind === "final"
            ? candidateId
            : finalCounter === 0 && currentParent === undefined
              ? candidateId
              : `${candidateId}-${++finalCounter}`;
        ensureState(dstId, "final", "End", currentParent);
      } else {
        dstId = rawDst;
        ensureState(dstId, "normal", dstId, currentParent);
      }

      const parsedLabel = parseTransitionLabelText(rawLabel);
      trCounter += 1;
      transitions.push({
        id: `tr-imp-${trCounter}`,
        sourceStateId: srcId,
        targetStateId: dstId,
        ...parsedLabel,
      });
      continue;
    }

    // State action or description line: id : entry / ... | do / ... | exit / ...
    const actionMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(raw);
    if (actionMatch) {
      const id = actionMatch[1]!;
      const body = actionMatch[2]!.trim();
      const state = ensureState(id, "normal", id, currentParent);
      const entryMatch = /^entry\s*\/\s*(.+)$/i.exec(body);
      const doMatch = /^do\s*\/\s*(.+)$/i.exec(body);
      const exitMatch = /^exit\s*\/\s*(.+)$/i.exec(body);
      if (entryMatch) {
        state.entryAction = entryMatch[1]!.trim();
      } else if (doMatch) {
        state.doActivity = doMatch[1]!.trim();
      } else if (exitMatch) {
        state.exitAction = exitMatch[1]!.trim();
      } else {
        state.description = state.description
          ? `${state.description}\n${body}`
          : body;
      }
      continue;
    }

    // Note directive (warn & skip gracefully)
    if (/^note\s+/i.test(raw)) {
      warnings.push(`Line ${lineNum}: State diagram note ignored ("${raw}").`);
      continue;
    }

    throw new MermaidSyntaxError(
      lineNum,
      `Unrecognized stateDiagram syntax: "${raw}".`,
    );
  }

  if (parentStack.length > 0) {
    throw new MermaidSyntaxError(
      lines.length,
      `Unclosed composite state block "${parentStack[parentStack.length - 1]}".`,
    );
  }

  const baseDoc = options.document;
  const existingSmIds = new Set(
    (baseDoc?.backbone.stateMachines ?? []).map((m) => m.id),
  );
  const existingViewIds = new Set((baseDoc?.views ?? []).map((v) => v.id));
  const smId = options.viewId
    ? `sm-${options.viewId}`
    : nextUniqueId("sm-imported-", existingSmIds);
  const viewId = options.viewId ?? nextUniqueId("view-state-", existingViewIds);
  const title = options.title ?? "Imported State Diagram";

  const stateMachine: UmlStateMachine = {
    id: smId,
    name: title,
    states: [...statesById.values()],
    transitions,
  };

  const fallbackLayout = computeDeterministicFallbackStateLayout(
    stateMachine,
    direction,
  );
  const newView: StateView = {
    id: viewId,
    kind: "state",
    title,
    stateMachineId: smId,
    layout: fallbackLayout,
  };

  const document: UmlDocument = baseDoc
    ? {
        ...baseDoc,
        backbone: {
          ...baseDoc.backbone,
          stateMachines: [
            ...baseDoc.backbone.stateMachines.filter((m) => m.id !== smId),
            stateMachine,
          ],
        },
        views: [...baseDoc.views.filter((v) => v.id !== viewId), newView],
      }
    : {
        schemaVersion: "1.0",
        id: "doc-imported-mermaid",
        title,
        backbone: {
          entities: [],
          events: [],
          stateMachines: [stateMachine],
          interactions: [],
        },
        views: [newView],
      };

  return {
    document,
    viewId,
    diagramType: "stateDiagram-v2",
    warnings,
  };
}

function parseSequenceDiagram(
  lines: readonly string[],
  startIndex: number,
  options: ImportMermaidOptions,
): ImportMermaidResult {
  const warnings: string[] = [];
  const baseDoc = options.document;
  const mergeIntoBackbone = options.mergeIntoBackbone ?? true;

  const entities: UmlEntity[] = baseDoc ? [...baseDoc.backbone.entities] : [];
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const entityByLowerName = new Map(
    entities.map((e) => [e.name.trim().toLowerCase(), e]),
  );

  const participants: UmlParticipant[] = [];
  const participantById = new Map<string, UmlParticipant>();
  const messages: UmlMessage[] = [];
  const fragments: UmlFragment[] = [];
  const stateInvariants: UmlStateInvariant[] = [];
  const notes: UmlNote[] = [];

  const ensureParticipant = (
    rawId: string,
    kind: "actor" | "service",
    displayName?: string,
  ): UmlParticipant => {
    const existing = participantById.get(rawId);
    if (existing) return existing;

    const label = displayName?.trim() || rawId;
    let entity: UmlEntity | undefined;
    if (mergeIntoBackbone) {
      entity =
        entityById.get(rawId) ?? entityByLowerName.get(label.toLowerCase());
    }
    if (!entity) {
      let entId = sanitizeMermaidId(rawId);
      while (entityById.has(entId)) {
        entId = `${entId}-ent`;
      }
      entity = {
        id: entId,
        name: label,
        kind,
      };
      entities.push(entity);
      entityById.set(entity.id, entity);
      entityByLowerName.set(entity.name.toLowerCase(), entity);
    }

    const participant: UmlParticipant = {
      id: rawId,
      entityId: entity.id,
      ...(label !== entity.name ? { alias: label } : {}),
      order: participants.length,
    };
    participants.push(participant);
    participantById.set(rawId, participant);
    return participant;
  };

  interface ActiveFragment {
    frag: UmlFragment;
    currentOperand: UmlFragmentOperand;
    openLine: number;
  }
  const fragStack: ActiveFragment[] = [];
  let fragCounter = 0;
  let opCounter = 0;
  let msgCounter = 0;
  let invCounter = 0;
  let noteCounter = 0;
  let pendingCreateTarget: string | null = null;

  for (let i = startIndex; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const raw = lines[i]!.trim();
    if (raw.length === 0 || raw.startsWith("%%")) continue;

    if (/^autonumber$/i.test(raw)) {
      warnings.push(`Line ${lineNum}: Directive "${raw}" ignored.`);
      continue;
    }

    // create participant/actor id (as Name)?
    const createMatch =
      /^create\s+(participant|actor)\s+([A-Za-z0-9_-]+)(?:\s+as\s+(.+))?$/i.exec(
        raw,
      );
    if (createMatch) {
      const kind =
        createMatch[1]!.toLowerCase() === "actor" ? "actor" : "service";
      const pid = createMatch[2]!;
      const alias = createMatch[3]?.trim();
      ensureParticipant(pid, kind, alias);
      pendingCreateTarget = pid;
      continue;
    }

    // destroy id (marks immediately preceding message to id as destroy)
    const destroyMatch = /^destroy\s+([A-Za-z0-9_-]+)$/i.exec(raw);
    if (destroyMatch) {
      const pid = destroyMatch[1]!;
      const lastMsg = messages[messages.length - 1];
      if (lastMsg && lastMsg.toParticipantId === pid) {
        lastMsg.kind = "destroy";
      } else {
        warnings.push(
          `Line ${lineNum}: "destroy ${pid}" has no immediately preceding message targeting "${pid}".`,
        );
      }
      continue;
    }

    // participant / actor declaration
    const declMatch =
      /^(participant|actor)\s+([A-Za-z0-9_-]+)(?:\s+as\s+(.+))?$/i.exec(raw);
    if (declMatch) {
      const kind =
        declMatch[1]!.toLowerCase() === "actor" ? "actor" : "service";
      const pid = declMatch[2]!;
      const alias = declMatch[3]?.trim();
      ensureParticipant(pid, kind, alias);
      continue;
    }

    // activate / deactivate directives
    if (/^(activate|deactivate)\s+[A-Za-z0-9_-]+$/i.test(raw)) {
      continue;
    }

    // Fragment open: alt / opt / loop / par
    const fragOpenMatch = /^(alt|opt|loop|par)(?:\s+(.*))?$/i.exec(raw);
    if (fragOpenMatch) {
      const kind = fragOpenMatch[1]!.toLowerCase() as UmlFragmentKind;
      const guardText = fragOpenMatch[2]?.trim() ?? "";
      fragCounter += 1;
      opCounter += 1;
      const firstOp: UmlFragmentOperand = {
        id: `op-imp-${opCounter}`,
        ...(guardText ? { guard: guardText } : {}),
        messageIds: [],
      };
      const frag: UmlFragment = {
        id: `frag-imp-${fragCounter}`,
        kind,
        label: guardText || kind.toUpperCase(),
        operands: [firstOp],
      };
      fragments.push(frag);
      fragStack.push({ frag, currentOperand: firstOp, openLine: lineNum });
      continue;
    }

    // Fragment operand separator: else / and
    const fragSepMatch = /^(else|and)(?:\s+(.*))?$/i.exec(raw);
    if (fragSepMatch) {
      const top = fragStack[fragStack.length - 1];
      if (!top) {
        throw new MermaidSyntaxError(
          lineNum,
          `Unexpected "${fragSepMatch[1]}" outside any fragment block.`,
        );
      }
      const guardText = fragSepMatch[2]?.trim() ?? "";
      opCounter += 1;
      const nextOp: UmlFragmentOperand = {
        id: `op-imp-${opCounter}`,
        ...(guardText ? { guard: guardText } : {}),
        messageIds: [],
      };
      top.frag.operands.push(nextOp);
      top.currentOperand = nextOp;
      continue;
    }

    if (/^end$/i.test(raw)) {
      if (fragStack.length === 0) {
        throw new MermaidSyntaxError(
          lineNum,
          'Unexpected "end" with no open fragment block.',
        );
      }
      fragStack.pop();
      continue;
    }

    // Note over / left of / right of
    const noteMatch =
      /^Note\s+(?:over|left of|right of)\s+([A-Za-z0-9_,\s-]+)\s*:\s*(.+)$/i.exec(
        raw,
      );
    if (noteMatch) {
      const targets = noteMatch[1]!
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const pid of targets) {
        ensureParticipant(pid, "service");
      }
      const text = noteMatch[2]!.trim();
      const afterOrder = messages.length;
      const invMatch = /^<<state>>\s*(.+)$/i.exec(text);
      if (invMatch && targets[0]) {
        invCounter += 1;
        stateInvariants.push({
          id: `inv-imp-${invCounter}`,
          participantId: targets[0],
          afterMessageOrder: afterOrder,
          label: invMatch[1]!.trim(),
        });
      } else if (targets.length > 0) {
        noteCounter += 1;
        notes.push({
          id: `note-imp-${noteCounter}`,
          text,
          targetParticipantIds: targets,
          afterMessageOrder: afterOrder,
        });
      }
      continue;
    }

    // Message arrow: A ->> B : label  |  -->>  |  -)  |  --)  |  ->  |  --> (optional +/-)
    const msgMatch =
      /^([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*(-->>|->>|--\)|-\)|-->|->)([+-])?\s*([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*:\s*(.*)$/.exec(
        raw,
      );
    if (msgMatch) {
      const fromId = msgMatch[1]!;
      const arrow = msgMatch[2]!;
      const toId = msgMatch[4]!;
      const label = msgMatch[5]!.trim();

      ensureParticipant(fromId, "service");
      ensureParticipant(toId, "service");

      let kind: UmlMessageKind;
      if (pendingCreateTarget === toId) {
        kind = "create";
        pendingCreateTarget = null;
      } else if (fromId === toId) {
        kind = "self";
      } else if (arrow === "-->>" || arrow === "-->") {
        kind = "reply";
      } else if (arrow === "-)" || arrow === "--)") {
        kind = "async";
      } else {
        kind = "sync";
      }

      msgCounter += 1;
      const msgId = `msg-imp-${msgCounter}`;
      const topFrag = fragStack[fragStack.length - 1];
      const message: UmlMessage = {
        id: msgId,
        order: msgCounter,
        fromParticipantId: fromId,
        toParticipantId: toId,
        kind,
        label,
        ...(topFrag ? { fragmentOperandId: topFrag.currentOperand.id } : {}),
      };
      messages.push(message);
      for (const active of fragStack) {
        active.currentOperand.messageIds.push(msgId);
      }
      continue;
    }

    throw new MermaidSyntaxError(
      lineNum,
      `Unrecognized sequenceDiagram syntax: "${raw}".`,
    );
  }

  if (fragStack.length > 0) {
    const unclosed = fragStack[fragStack.length - 1]!;
    throw new MermaidSyntaxError(
      unclosed.openLine,
      `Unclosed "${unclosed.frag.kind}" fragment block missing "end".`,
    );
  }

  const existingIntIds = new Set(
    (baseDoc?.backbone.interactions ?? []).map((item) => item.id),
  );
  const existingViewIds = new Set((baseDoc?.views ?? []).map((v) => v.id));
  const intId = options.viewId
    ? `int-${options.viewId}`
    : nextUniqueId("int-imported-", existingIntIds);
  const viewId = options.viewId ?? nextUniqueId("view-seq-", existingViewIds);
  const title = options.title ?? "Imported Sequence Diagram";

  const interaction: UmlInteraction = {
    id: intId,
    name: title,
    participants,
    messages,
    fragments,
    stateInvariants,
    notes,
  };

  const newView: SequenceView = {
    id: viewId,
    kind: "sequence",
    title,
    interactionId: intId,
    layout: {
      participantOrder: participants.map((p) => p.id),
      participantSpacing: 220,
      messageSpacing: 56,
    },
  };

  const document: UmlDocument = baseDoc
    ? {
        ...baseDoc,
        backbone: {
          ...baseDoc.backbone,
          entities,
          interactions: [
            ...baseDoc.backbone.interactions.filter(
              (item) => item.id !== intId,
            ),
            interaction,
          ],
        },
        views: [...baseDoc.views.filter((v) => v.id !== viewId), newView],
      }
    : {
        schemaVersion: "1.0",
        id: "doc-imported-mermaid",
        title,
        backbone: {
          entities,
          events: [],
          stateMachines: [],
          interactions: [interaction],
        },
        views: [newView],
      };

  return {
    document,
    viewId,
    diagramType: "sequenceDiagram",
    warnings,
  };
}

/**
 * Pure TypeScript parser importing Mermaid `stateDiagram-v2` / `stateDiagram`
 * or `sequenceDiagram` into a `UmlDocument` (merging into an existing backbone if provided).
 */
export function importMermaid(
  source: string,
  options: ImportMermaidOptions = {},
): ImportMermaidResult {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  let headerIdx = -1;
  let header = "";

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed.length === 0 || trimmed.startsWith("%%")) continue;
    headerIdx = i;
    header = trimmed;
    break;
  }

  if (headerIdx === -1) {
    throw new MermaidSyntaxError(1, "Mermaid source is empty.");
  }

  if (header === "stateDiagram-v2" || header === "stateDiagram") {
    return parseStateDiagram(lines, headerIdx + 1, options);
  }
  if (header === "sequenceDiagram") {
    return parseSequenceDiagram(lines, headerIdx + 1, options);
  }

  throw new MermaidSyntaxError(
    headerIdx + 1,
    `Unsupported Mermaid diagram type "${header}". Expected "stateDiagram-v2", "stateDiagram", or "sequenceDiagram".`,
  );
}
