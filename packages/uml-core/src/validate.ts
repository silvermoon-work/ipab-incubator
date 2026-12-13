import type { UmlDocument, UmlState } from "./schema.js";

export type ValidationSeverity = "error" | "warning";

export interface ValidationDiagnostic {
  code: string;
  path: string;
  message: string;
  severity: ValidationSeverity;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationDiagnostic[];
  warnings: ValidationDiagnostic[];
  diagnostics: ValidationDiagnostic[];
}

function checkUniqueIds(
  items: readonly { id: string }[],
  basePath: string,
  code: string,
  label: string,
  diagnostics: ValidationDiagnostic[],
): Set<string> {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.id)) {
      diagnostics.push({
        code,
        path: `${basePath}[${index}].id`,
        message: `Duplicate ${label} ID "${item.id}".`,
        severity: "error",
      });
    } else {
      seen.add(item.id);
    }
  });
  return seen;
}

function detectParentCycles(
  states: readonly UmlState[],
  stateMap: ReadonlyMap<string, UmlState>,
  basePath: string,
  diagnostics: ValidationDiagnostic[],
): void {
  const reported = new Set<string>();
  states.forEach((state, index) => {
    if (!state.parentStateId) return;
    const visited = new Set<string>([state.id]);
    let cursor: string | undefined = state.parentStateId;
    while (cursor !== undefined) {
      if (visited.has(cursor)) {
        if (!reported.has(state.id)) {
          reported.add(state.id);
          diagnostics.push({
            code: "COMPOSITE_STATE_CYCLE",
            path: `${basePath}[${index}].parentStateId`,
            message: `Composite state parent cycle detected involving state "${state.id}".`,
            severity: "error",
          });
        }
        break;
      }
      visited.add(cursor);
      const next = stateMap.get(cursor);
      cursor = next?.parentStateId;
    }
  });
}

export function validateUmlDocument(doc: UmlDocument): ValidationResult {
  const diagnostics: ValidationDiagnostic[] = [];

  const entityIds = checkUniqueIds(
    doc.backbone.entities,
    "backbone.entities",
    "DUPLICATE_ENTITY_ID",
    "entity",
    diagnostics,
  );
  const eventIds = checkUniqueIds(
    doc.backbone.events,
    "backbone.events",
    "DUPLICATE_EVENT_ID",
    "event",
    diagnostics,
  );
  const stateMachineIds = checkUniqueIds(
    doc.backbone.stateMachines,
    "backbone.stateMachines",
    "DUPLICATE_STATE_MACHINE_ID",
    "state machine",
    diagnostics,
  );
  const interactionIds = checkUniqueIds(
    doc.backbone.interactions,
    "backbone.interactions",
    "DUPLICATE_INTERACTION_ID",
    "interaction",
    diagnostics,
  );
  checkUniqueIds(doc.views, "views", "DUPLICATE_VIEW_ID", "view", diagnostics);

  const stateIdsByMachine = new Map<string, Set<string>>();
  const transitionIdsByMachine = new Map<string, Set<string>>();

  doc.backbone.stateMachines.forEach((sm, smIndex) => {
    const smPath = `backbone.stateMachines[${smIndex}]`;
    if (sm.ownerEntityId !== undefined && !entityIds.has(sm.ownerEntityId)) {
      diagnostics.push({
        code: "DANGLING_OWNER_ENTITY",
        path: `${smPath}.ownerEntityId`,
        message: `State machine "${sm.id}" references missing ownerEntityId "${sm.ownerEntityId}".`,
        severity: "error",
      });
    }

    const stateIds = checkUniqueIds(
      sm.states,
      `${smPath}.states`,
      "DUPLICATE_STATE_ID",
      "state",
      diagnostics,
    );
    const transitionIds = checkUniqueIds(
      sm.transitions,
      `${smPath}.transitions`,
      "DUPLICATE_TRANSITION_ID",
      "transition",
      diagnostics,
    );
    stateIdsByMachine.set(sm.id, stateIds);
    transitionIdsByMachine.set(sm.id, transitionIds);

    const stateMap = new Map<string, UmlState>();
    for (const s of sm.states) {
      if (!stateMap.has(s.id)) {
        stateMap.set(s.id, s);
      }
    }

    sm.states.forEach((state, stIndex) => {
      if (state.parentStateId !== undefined) {
        const parent = stateMap.get(state.parentStateId);
        if (!parent) {
          diagnostics.push({
            code: "DANGLING_PARENT_STATE",
            path: `${smPath}.states[${stIndex}].parentStateId`,
            message: `State "${state.id}" references missing parentStateId "${state.parentStateId}".`,
            severity: "error",
          });
        } else if (parent.kind !== "composite") {
          diagnostics.push({
            code: "INVALID_PARENT_STATE_KIND",
            path: `${smPath}.states[${stIndex}].parentStateId`,
            message: `State "${state.id}" parentStateId "${state.parentStateId}" must reference a composite state (got "${parent.kind}").`,
            severity: "error",
          });
        }
      }
    });

    detectParentCycles(sm.states, stateMap, `${smPath}.states`, diagnostics);

    sm.transitions.forEach((tr, trIndex) => {
      const trPath = `${smPath}.transitions[${trIndex}]`;
      if (!stateIds.has(tr.sourceStateId)) {
        diagnostics.push({
          code: "DANGLING_TRANSITION_SOURCE",
          path: `${trPath}.sourceStateId`,
          message: `Transition "${tr.id}" references missing sourceStateId "${tr.sourceStateId}".`,
          severity: "error",
        });
      }
      if (!stateIds.has(tr.targetStateId)) {
        diagnostics.push({
          code: "DANGLING_TRANSITION_TARGET",
          path: `${trPath}.targetStateId`,
          message: `Transition "${tr.id}" references missing targetStateId "${tr.targetStateId}".`,
          severity: "error",
        });
      }
      if (tr.eventId !== undefined && !eventIds.has(tr.eventId)) {
        diagnostics.push({
          code: "DANGLING_TRANSITION_EVENT",
          path: `${trPath}.eventId`,
          message: `Transition "${tr.id}" references missing eventId "${tr.eventId}".`,
          severity: "error",
        });
      }
    });
  });

  doc.backbone.interactions.forEach((interaction, intIndex) => {
    const intPath = `backbone.interactions[${intIndex}]`;
    const participantIds = checkUniqueIds(
      interaction.participants,
      `${intPath}.participants`,
      "DUPLICATE_PARTICIPANT_ID",
      "participant",
      diagnostics,
    );
    const messageIds = checkUniqueIds(
      interaction.messages,
      `${intPath}.messages`,
      "DUPLICATE_MESSAGE_ID",
      "message",
      diagnostics,
    );
    checkUniqueIds(
      interaction.fragments,
      `${intPath}.fragments`,
      "DUPLICATE_FRAGMENT_ID",
      "fragment",
      diagnostics,
    );
    checkUniqueIds(
      interaction.stateInvariants,
      `${intPath}.stateInvariants`,
      "DUPLICATE_STATE_INVARIANT_ID",
      "state invariant",
      diagnostics,
    );
    checkUniqueIds(
      interaction.notes,
      `${intPath}.notes`,
      "DUPLICATE_NOTE_ID",
      "note",
      diagnostics,
    );

    const operandIds = new Set<string>();
    interaction.fragments.forEach((frag, fIndex) => {
      frag.operands.forEach((op, opIndex) => {
        if (operandIds.has(op.id)) {
          diagnostics.push({
            code: "DUPLICATE_FRAGMENT_OPERAND_ID",
            path: `${intPath}.fragments[${fIndex}].operands[${opIndex}].id`,
            message: `Duplicate fragment operand ID "${op.id}".`,
            severity: "error",
          });
        } else {
          operandIds.add(op.id);
        }
        op.messageIds.forEach((msgId, mIndex) => {
          if (!messageIds.has(msgId)) {
            diagnostics.push({
              code: "DANGLING_FRAGMENT_MESSAGE",
              path: `${intPath}.fragments[${fIndex}].operands[${opIndex}].messageIds[${mIndex}]`,
              message: `Fragment operand "${op.id}" references missing message "${msgId}".`,
              severity: "error",
            });
          }
        });
      });
    });

    interaction.participants.forEach((p, pIndex) => {
      if (!entityIds.has(p.entityId)) {
        diagnostics.push({
          code: "DANGLING_PARTICIPANT_ENTITY",
          path: `${intPath}.participants[${pIndex}].entityId`,
          message: `Participant "${p.id}" references missing entityId "${p.entityId}".`,
          severity: "error",
        });
      }
    });

    interaction.messages.forEach((msg, mIndex) => {
      const mPath = `${intPath}.messages[${mIndex}]`;
      if (!participantIds.has(msg.fromParticipantId)) {
        diagnostics.push({
          code: "DANGLING_MESSAGE_FROM",
          path: `${mPath}.fromParticipantId`,
          message: `Message "${msg.id}" references missing fromParticipantId "${msg.fromParticipantId}".`,
          severity: "error",
        });
      }
      if (!participantIds.has(msg.toParticipantId)) {
        diagnostics.push({
          code: "DANGLING_MESSAGE_TO",
          path: `${mPath}.toParticipantId`,
          message: `Message "${msg.id}" references missing toParticipantId "${msg.toParticipantId}".`,
          severity: "error",
        });
      }
      if (
        msg.kind === "self" &&
        msg.fromParticipantId !== msg.toParticipantId
      ) {
        diagnostics.push({
          code: "INVALID_SELF_MESSAGE_ENDPOINTS",
          path: `${mPath}.toParticipantId`,
          message: `Self message "${msg.id}" must have identical fromParticipantId ("${msg.fromParticipantId}") and toParticipantId ("${msg.toParticipantId}").`,
          severity: "error",
        });
      }
      if (msg.eventId !== undefined && !eventIds.has(msg.eventId)) {
        diagnostics.push({
          code: "DANGLING_MESSAGE_EVENT",
          path: `${mPath}.eventId`,
          message: `Message "${msg.id}" references missing eventId "${msg.eventId}".`,
          severity: "error",
        });
      }
      if (
        msg.fragmentOperandId !== undefined &&
        !operandIds.has(msg.fragmentOperandId)
      ) {
        diagnostics.push({
          code: "DANGLING_MESSAGE_OPERAND",
          path: `${mPath}.fragmentOperandId`,
          message: `Message "${msg.id}" references missing fragmentOperandId "${msg.fragmentOperandId}".`,
          severity: "error",
        });
      }
      if (msg.triggersTransition !== undefined) {
        const { stateMachineId, transitionId } = msg.triggersTransition;
        const machineTransitions = transitionIdsByMachine.get(stateMachineId);
        if (!machineTransitions) {
          diagnostics.push({
            code: "DANGLING_TRIGGER_STATE_MACHINE",
            path: `${mPath}.triggersTransition.stateMachineId`,
            message: `Message "${msg.id}" triggersTransition references missing stateMachineId "${stateMachineId}".`,
            severity: "error",
          });
        } else if (!machineTransitions.has(transitionId)) {
          diagnostics.push({
            code: "DANGLING_TRIGGER_TRANSITION",
            path: `${mPath}.triggersTransition.transitionId`,
            message: `Message "${msg.id}" triggersTransition references missing transitionId "${transitionId}" in state machine "${stateMachineId}".`,
            severity: "error",
          });
        }
      }
    });

    interaction.stateInvariants.forEach((inv, iIndex) => {
      const iPath = `${intPath}.stateInvariants[${iIndex}]`;
      if (!participantIds.has(inv.participantId)) {
        diagnostics.push({
          code: "DANGLING_INVARIANT_PARTICIPANT",
          path: `${iPath}.participantId`,
          message: `State invariant "${inv.id}" references missing participantId "${inv.participantId}".`,
          severity: "error",
        });
      }
      if (inv.stateRef !== undefined) {
        const { stateMachineId, stateId } = inv.stateRef;
        const machineStates = stateIdsByMachine.get(stateMachineId);
        if (!machineStates) {
          diagnostics.push({
            code: "DANGLING_INVARIANT_STATE_MACHINE",
            path: `${iPath}.stateRef.stateMachineId`,
            message: `State invariant "${inv.id}" references missing stateMachineId "${stateMachineId}".`,
            severity: "error",
          });
        } else if (!machineStates.has(stateId)) {
          diagnostics.push({
            code: "DANGLING_INVARIANT_STATE",
            path: `${iPath}.stateRef.stateId`,
            message: `State invariant "${inv.id}" references missing stateId "${stateId}" in state machine "${stateMachineId}".`,
            severity: "error",
          });
        }
      }
    });

    interaction.notes.forEach((note, nIndex) => {
      note.targetParticipantIds.forEach((pid, tIndex) => {
        if (!participantIds.has(pid)) {
          diagnostics.push({
            code: "DANGLING_NOTE_PARTICIPANT",
            path: `${intPath}.notes[${nIndex}].targetParticipantIds[${tIndex}]`,
            message: `Note "${note.id}" references missing participantId "${pid}".`,
            severity: "error",
          });
        }
      });
    });
  });

  doc.views.forEach((view, vIndex) => {
    const vPath = `views[${vIndex}]`;
    if (view.kind === "state") {
      if (!stateMachineIds.has(view.stateMachineId)) {
        diagnostics.push({
          code: "DANGLING_VIEW_STATE_MACHINE",
          path: `${vPath}.stateMachineId`,
          message: `State view "${view.id}" references missing stateMachineId "${view.stateMachineId}".`,
          severity: "error",
        });
      } else {
        const machineStates = stateIdsByMachine.get(view.stateMachineId);
        const machineTransitions = transitionIdsByMachine.get(
          view.stateMachineId,
        );
        for (const nodeId of Object.keys(view.layout.nodes)) {
          if (machineStates && !machineStates.has(nodeId)) {
            diagnostics.push({
              code: "ORPHAN_STATE_NODE_LAYOUT",
              path: `${vPath}.layout.nodes.${nodeId}`,
              message: `State view "${view.id}" has layout for unknown state "${nodeId}".`,
              severity: "warning",
            });
          }
        }
        for (const edgeId of Object.keys(view.layout.edges)) {
          if (machineTransitions && !machineTransitions.has(edgeId)) {
            diagnostics.push({
              code: "ORPHAN_STATE_EDGE_LAYOUT",
              path: `${vPath}.layout.edges.${edgeId}`,
              message: `State view "${view.id}" has layout for unknown transition "${edgeId}".`,
              severity: "warning",
            });
          }
        }
      }
    } else {
      if (!interactionIds.has(view.interactionId)) {
        diagnostics.push({
          code: "DANGLING_VIEW_INTERACTION",
          path: `${vPath}.interactionId`,
          message: `Sequence view "${view.id}" references missing interactionId "${view.interactionId}".`,
          severity: "error",
        });
      } else if (view.layout.participantOrder) {
        const interaction = doc.backbone.interactions.find(
          (i) => i.id === view.interactionId,
        );
        const participantIds = new Set(
          interaction?.participants.map((p) => p.id) ?? [],
        );
        view.layout.participantOrder.forEach((pid, idx) => {
          if (!participantIds.has(pid)) {
            diagnostics.push({
              code: "ORPHAN_PARTICIPANT_ORDER",
              path: `${vPath}.layout.participantOrder[${idx}]`,
              message: `Sequence view "${view.id}" participantOrder references unknown participant "${pid}".`,
              severity: "warning",
            });
          }
        });
      }
    }
  });

  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    diagnostics,
  };
}

export function assertValidUmlDocument(doc: UmlDocument): UmlDocument {
  const result = validateUmlDocument(doc);
  if (!result.valid) {
    const summary = result.errors
      .map((err) => `[${err.code}] ${err.path}: ${err.message}`)
      .join("; ");
    throw new Error(`Invalid UML document: ${summary}`);
  }
  return doc;
}
