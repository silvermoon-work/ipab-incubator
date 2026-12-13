import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  alignStateNodes,
  assertValidUmlDocument,
  autoLayoutStateView,
  createInteraction,
  createOrderCheckoutSampleDocument,
  createStateMachine,
  createView,
  deleteEntity,
  deleteEvent,
  deleteFragment,
  deleteMessage,
  deleteNote,
  deleteParticipant,
  deleteState,
  deleteStateInvariant,
  deleteTransition,
  deleteView,
  formatTransitionLabel,
  getBackbone,
  getDocumentSummary,
  getView,
  importMermaidIntoDocument,
  inspectElement,
  inspectViewLayout,
  linkMessageTransition,
  parseUmlDocument,
  reorderMessages,
  reorderParticipants,
  umlDocumentSchema,
  updateDocumentMeta,
  updateSequenceLayout,
  updateStateLayout,
  upsertEntity,
  upsertEvent,
  upsertFragment,
  upsertMessage,
  upsertNote,
  upsertParticipant,
  upsertState,
  upsertStateInvariant,
  upsertTransition,
  validateDocument,
  validateUmlDocument,
  type UmlDocument,
} from "../src/index.js";

const bundleTypeJson = JSON.parse(
  readFileSync(new URL("../schemas/uml-studio.json", import.meta.url), "utf8"),
) as {
  contentType: string;
  schema: {
    $schema: string;
    required: string[];
    properties: Record<string, unknown>;
    $defs: Record<string, unknown>;
  };
};

describe(
  "TC-003: Schema, sample document, and Bundle Type compatibility",
  { tags: ["unit"] },
  () => {
    it("validates the canonical Order Checkout multi-diagram sample document", () => {
      const sample = createOrderCheckoutSampleDocument();
      const parsed = parseUmlDocument(sample);
      expect(parsed.schemaVersion).toBe("1.0");
      expect(parsed.backbone.entities).toHaveLength(5);
      expect(parsed.backbone.events).toHaveLength(5);
      expect(parsed.views).toHaveLength(2);

      const validation = validateUmlDocument(parsed);
      expect(validation.valid).toBe(true);
      expect(validation.errors).toEqual([]);
      expect(validation.warnings).toEqual([]);
      expect(assertValidUmlDocument(parsed)).toBe(parsed);

      expect(umlDocumentSchema.safeParse(sample).success).toBe(true);
    });

    it("keeps schemas/uml-studio.json Bundle Type synchronized with UmlDocument", () => {
      const sample = createOrderCheckoutSampleDocument();
      expect(bundleTypeJson.contentType).toBe("application/json");
      expect(bundleTypeJson.schema.$schema).toContain("2020-12");
      for (const key of bundleTypeJson.schema.required) {
        expect(key in sample).toBe(true);
      }
      expect(Object.keys(bundleTypeJson.schema.properties).sort()).toEqual([
        "backbone",
        "description",
        "id",
        "schemaVersion",
        "title",
        "views",
      ]);
      expect(bundleTypeJson.schema.$defs).toHaveProperty("umlEntity");
      expect(bundleTypeJson.schema.$defs).toHaveProperty("stateView");
      expect(bundleTypeJson.schema.$defs).toHaveProperty("sequenceView");
    });

    it("formats transition labels cleanly across optional segments", () => {
      expect(
        formatTransitionLabel({
          id: "t1",
          sourceStateId: "a",
          targetStateId: "b",
          trigger: "pay",
          guard: "ok",
          action: "log()",
        }),
      ).toBe("pay [ok] / log()");
      expect(
        formatTransitionLabel(
          { id: "t2", sourceStateId: "a", targetStateId: "b" },
          { id: "e1", name: "Submit" },
        ),
      ).toBe("Submit");
      expect(
        formatTransitionLabel({
          id: "t3",
          sourceStateId: "a",
          targetStateId: "b",
        }),
      ).toBe("");
    });
  },
);

describe(
  "TC-004: Validation catches duplicates, cycles, and invalid cross-diagram links",
  { tags: ["unit"] },
  () => {
    it("reports duplicate entity and state IDs", () => {
      const doc = createOrderCheckoutSampleDocument();
      doc.backbone.entities.push({
        id: "customer",
        name: "Duplicate Customer",
        kind: "actor",
      });
      doc.backbone.stateMachines[0]!.states.push({
        id: "pending",
        name: "Dup Pending",
        kind: "normal",
      });

      const res = validateUmlDocument(doc);
      expect(res.valid).toBe(false);
      expect(res.errors.map((e) => e.code)).toContain("DUPLICATE_ENTITY_ID");
      expect(res.errors.map((e) => e.code)).toContain("DUPLICATE_STATE_ID");
      expect(() => assertValidUmlDocument(doc)).toThrow(/Invalid UML document/);
    });

    it("reports non-composite parentStateId and composite state parent cycles", () => {
      const doc1 = createOrderCheckoutSampleDocument();
      doc1.backbone.stateMachines[0]!.states.push({
        id: "bad-child",
        name: "Bad Child",
        kind: "normal",
        parentStateId: "pending",
      });
      const r1 = validateUmlDocument(doc1);
      expect(r1.valid).toBe(false);
      expect(r1.errors.map((e) => e.code)).toContain(
        "INVALID_PARENT_STATE_KIND",
      );

      const doc2 = createOrderCheckoutSampleDocument();
      doc2.backbone.stateMachines[0]!.states.push(
        { id: "comp-a", name: "A", kind: "composite", parentStateId: "comp-b" },
        { id: "comp-b", name: "B", kind: "composite", parentStateId: "comp-a" },
        {
          id: "orphan",
          name: "Orphan",
          kind: "normal",
          parentStateId: "missing-p",
        },
      );
      const r2 = validateUmlDocument(doc2);
      expect(r2.valid).toBe(false);
      expect(r2.errors.map((e) => e.code)).toContain("COMPOSITE_STATE_CYCLE");
      expect(r2.errors.map((e) => e.code)).toContain("DANGLING_PARENT_STATE");
    });

    it("reports dangling transition endpoints and events", () => {
      const doc = createOrderCheckoutSampleDocument();
      doc.backbone.stateMachines[0]!.ownerEntityId = "no-such-entity";
      doc.backbone.stateMachines[0]!.transitions.push({
        id: "tr-bad",
        sourceStateId: "missing-src",
        targetStateId: "missing-dst",
        eventId: "missing-evt",
      });

      const res = validateUmlDocument(doc);
      expect(res.valid).toBe(false);
      const codes = res.errors.map((e) => e.code);
      expect(codes).toContain("DANGLING_OWNER_ENTITY");
      expect(codes).toContain("DANGLING_TRANSITION_SOURCE");
      expect(codes).toContain("DANGLING_TRANSITION_TARGET");
      expect(codes).toContain("DANGLING_TRANSITION_EVENT");
    });

    it("reports invalid self message endpoints and dangling sequence references", () => {
      const doc = createOrderCheckoutSampleDocument();
      const interaction = doc.backbone.interactions[0]!;
      interaction.participants.push({
        id: "p-bad",
        entityId: "missing-ent",
        order: 9,
      });
      interaction.messages.push({
        id: "msg-bad-self",
        order: 99,
        fromParticipantId: "p-customer",
        toParticipantId: "p-checkout-ui",
        kind: "self",
        label: "Broken Self",
        eventId: "missing-evt",
        fragmentOperandId: "missing-op",
      });
      interaction.messages.push({
        id: "msg-dangling-p",
        order: 100,
        fromParticipantId: "ghost-1",
        toParticipantId: "ghost-2",
        kind: "sync",
        label: "Ghost",
      });
      interaction.fragments[0]!.operands.push({
        id: "op-approved",
        messageIds: ["ghost-msg"],
      });
      interaction.notes.push({
        id: "note-bad",
        text: "Bad note",
        targetParticipantIds: ["ghost-p"],
      });

      const res = validateUmlDocument(doc);
      expect(res.valid).toBe(false);
      const codes = res.errors.map((e) => e.code);
      expect(codes).toContain("INVALID_SELF_MESSAGE_ENDPOINTS");
      expect(codes).toContain("DANGLING_PARTICIPANT_ENTITY");
      expect(codes).toContain("DANGLING_MESSAGE_EVENT");
      expect(codes).toContain("DANGLING_MESSAGE_OPERAND");
      expect(codes).toContain("DANGLING_MESSAGE_FROM");
      expect(codes).toContain("DANGLING_MESSAGE_TO");
      expect(codes).toContain("DUPLICATE_FRAGMENT_OPERAND_ID");
      expect(codes).toContain("DANGLING_FRAGMENT_MESSAGE");
      expect(codes).toContain("DANGLING_NOTE_PARTICIPANT");
    });

    it("reports invalid cross-diagram links and dangling views plus orphan layout warnings", () => {
      const doc = createOrderCheckoutSampleDocument();
      const interaction = doc.backbone.interactions[0]!;
      interaction.messages[0]!.triggersTransition = {
        stateMachineId: "missing-sm",
        transitionId: "tr-submit",
      };
      interaction.messages[4]!.triggersTransition = {
        stateMachineId: "order-lifecycle",
        transitionId: "missing-tr",
      };
      interaction.stateInvariants[0]!.stateRef = {
        stateMachineId: "missing-sm",
        stateId: "processing",
      };
      interaction.stateInvariants[1]!.stateRef = {
        stateMachineId: "order-lifecycle",
        stateId: "missing-state",
      };
      interaction.stateInvariants.push({
        id: "inv-bad-p",
        participantId: "missing-p",
        afterMessageOrder: 1,
        label: "Bad",
      });
      doc.views.push(
        {
          id: "bad-state-view",
          kind: "state",
          title: "Broken State",
          stateMachineId: "missing-sm",
          layout: { direction: "RIGHT", nodes: {}, edges: {} },
        },
        {
          id: "bad-seq-view",
          kind: "sequence",
          title: "Broken Seq",
          interactionId: "missing-int",
          layout: {},
        },
      );
      const stateView = doc.views[0]!;
      if (stateView.kind === "state") {
        stateView.layout.nodes["ghost-state"] = { x: 0, y: 0 };
        stateView.layout.edges["ghost-edge"] = {};
      }
      const seqView = doc.views[1]!;
      if (seqView.kind === "sequence") {
        seqView.layout.participantOrder?.push("ghost-part");
      }

      const res = validateUmlDocument(doc);
      expect(res.valid).toBe(false);
      const codes = res.errors.map((e) => e.code);
      expect(codes).toContain("DANGLING_TRIGGER_STATE_MACHINE");
      expect(codes).toContain("DANGLING_TRIGGER_TRANSITION");
      expect(codes).toContain("DANGLING_INVARIANT_STATE_MACHINE");
      expect(codes).toContain("DANGLING_INVARIANT_STATE");
      expect(codes).toContain("DANGLING_INVARIANT_PARTICIPANT");
      expect(codes).toContain("DANGLING_VIEW_STATE_MACHINE");
      expect(codes).toContain("DANGLING_VIEW_INTERACTION");

      const warnCodes = res.warnings.map((w) => w.code);
      expect(warnCodes).toContain("ORPHAN_STATE_NODE_LAYOUT");
      expect(warnCodes).toContain("ORPHAN_STATE_EDGE_LAYOUT");
      expect(warnCodes).toContain("ORPHAN_PARTICIPANT_ORDER");
    });
  },
);

describe(
  "TC-005: Pure operators reference protection & cascade cleanup",
  { tags: ["unit"] },
  () => {
    it("protects referenced entities on deleteEntity and removes unreferenced entities", () => {
      const sample = createOrderCheckoutSampleDocument();
      expect(() => deleteEntity(sample, { entityId: "order-service" })).toThrow(
        /still referenced/,
      );
      expect(() => deleteEntity(sample, { entityId: "customer" })).toThrow(
        /still referenced/,
      );
      expect(() =>
        deleteEntity(sample, { entityId: "does-not-exist" }),
      ).toThrow(/not found/);

      // Original document is untouched
      expect(sample.backbone.entities).toHaveLength(5);

      const next = deleteEntity(sample, { entityId: "inventory-service" });
      expect(next.backbone.entities).toHaveLength(4);
      expect(sample.backbone.entities).toHaveLength(5);
      expect(validateUmlDocument(next).valid).toBe(true);
    });

    it("cascades deleteState across child states, transitions, layout, and cross-diagram refs", () => {
      const sample = createOrderCheckoutSampleDocument();
      // Delete composite state "processing" (has children, transitions, layout, and inv-processing stateRef)
      const after = deleteState(sample, {
        stateMachineId: "order-lifecycle",
        stateId: "processing",
      });

      const sm = after.backbone.stateMachines[0]!;
      expect(sm.states.find((s) => s.id === "processing")).toBeUndefined();
      expect(sm.states.find((s) => s.id === "payment-pending")).toBeUndefined();
      expect(sm.states.find((s) => s.id === "reserving-stock")).toBeUndefined();
      expect(sm.transitions.find((t) => t.id === "tr-submit")).toBeUndefined();
      expect(
        sm.transitions.find((t) => t.id === "tr-retry-payment"),
      ).toBeUndefined();

      const stateView = after.views[0]!;
      if (stateView.kind === "state") {
        expect(stateView.layout.nodes["processing"]).toBeUndefined();
        expect(stateView.layout.nodes["payment-pending"]).toBeUndefined();
        expect(stateView.layout.edges["tr-retry-payment"]).toBeUndefined();
      }

      const interaction = after.backbone.interactions[0]!;
      const invProc = interaction.stateInvariants.find(
        (i) => i.id === "inv-processing",
      );
      expect(invProc?.stateRef).toBeUndefined();
      const submitMsg = interaction.messages.find(
        (m) => m.id === "msg-submit-order",
      );
      expect(submitMsg?.triggersTransition).toBeUndefined();
      expect(validateUmlDocument(after).valid).toBe(true);
    });

    it("cascades deleteTransition across edge layout and message.triggersTransition", () => {
      const sample = createOrderCheckoutSampleDocument();
      const after = deleteTransition(sample, {
        stateMachineId: "order-lifecycle",
        transitionId: "tr-approved",
      });

      expect(
        after.backbone.stateMachines[0]!.transitions.find(
          (t) => t.id === "tr-approved",
        ),
      ).toBeUndefined();
      const approvedMsg = after.backbone.interactions[0]!.messages.find(
        (m) => m.id === "msg-payment-approved",
      );
      expect(approvedMsg?.triggersTransition).toBeUndefined();
      expect(validateUmlDocument(after).valid).toBe(true);
    });
  },
);

describe("Queries and remaining pure operators", { tags: ["unit"] }, () => {
  it("supports getDocumentSummary, getBackbone, getView, inspectElement, validateDocument, and inspectViewLayout", () => {
    const doc = createOrderCheckoutSampleDocument();

    const summary = getDocumentSummary(doc);
    expect(summary.counts.entities).toBe(5);
    expect(summary.counts.crossViewLinks).toBe(5);
    expect(summary.views).toHaveLength(2);

    expect(getBackbone(doc).entities).toHaveLength(5);
    expect(getBackbone(doc, { section: "entities" }).entities).toHaveLength(5);
    expect(getBackbone(doc, { section: "events" }).events).toHaveLength(5);
    expect(
      getBackbone(doc, { section: "stateMachines" }).stateMachines,
    ).toHaveLength(1);
    expect(
      getBackbone(doc, { section: "interactions" }).interactions,
    ).toHaveLength(1);

    const stateViewInfo = getView(doc, { viewId: "view-order-state" });
    expect(stateViewInfo.stateMachine?.id).toBe("order-lifecycle");
    expect(stateViewInfo.crossViewLinks.length).toBeGreaterThan(0);

    const seqViewInfo = getView(doc, { viewId: "view-checkout-seq" });
    expect(seqViewInfo.interaction?.id).toBe("checkout-payment-flow");
    expect(seqViewInfo.crossViewLinks.length).toBeGreaterThan(0);

    expect(inspectElement(doc, { elementId: "confirmed" }).elementKind).toBe(
      "state",
    );
    expect(
      inspectElement(doc, { elementId: "payment-pending" }).neighbors,
    ).toHaveProperty("parentState");
    expect(inspectElement(doc, { elementId: "tr-approved" }).elementKind).toBe(
      "transition",
    );
    expect(
      inspectElement(doc, { elementId: "tr-retry-payment" }).layout,
    ).toBeDefined();
    expect(inspectElement(doc, { elementId: "tr-init" }).elementKind).toBe(
      "transition",
    );
    expect(
      inspectElement(doc, { elementId: "msg-validate-totals" }).elementKind,
    ).toBe("message");
    expect(
      inspectElement(doc, { elementId: "p-order-service" }).elementKind,
    ).toBe("participant");
    expect(
      inspectElement(doc, { elementId: "msg-payment-approved" }).elementKind,
    ).toBe("message");
    expect(
      inspectElement(doc, { elementId: "frag-payment-outcome" }).elementKind,
    ).toBe("fragment");
    expect(
      inspectElement(doc, { elementId: "inv-confirmed" }).elementKind,
    ).toBe("stateInvariant");
    expect(
      inspectElement(doc, { elementId: "note-idempotency" }).elementKind,
    ).toBe("note");
    expect(inspectElement(doc, { elementId: "customer" }).elementKind).toBe(
      "entity",
    );
    expect(inspectElement(doc, { elementId: "submit-order" }).elementKind).toBe(
      "event",
    );
    expect(() => inspectElement(doc, { elementId: "unknown-id" })).toThrow(
      /not found/,
    );

    expect(validateDocument(doc).valid).toBe(true);

    const stateLayout = inspectViewLayout(doc, { viewId: "view-order-state" });
    expect(stateLayout.kind).toBe("state");
    if (stateLayout.kind === "state") {
      expect(stateLayout.overlappingPairs).toEqual([]);
      expect(stateLayout.unpositionedNodeIds).toEqual([]);
      expect(stateLayout.boundingBox.width).toBeGreaterThan(0);
    }

    // Detect overlaps & tight spacing cleanly
    const crowded = updateStateLayout(doc, {
      viewId: "view-order-state",
      nodes: {
        confirmed: { x: 1068, y: 60, width: 184, height: 66 },
        failed: { x: 1080, y: 70, width: 184, height: 66 },
        shipped: { x: 1260, y: 60, width: 184, height: 66 },
      },
    });
    const crowdedReport = inspectViewLayout(crowded, {
      viewId: "view-order-state",
    });
    if (crowdedReport.kind === "state") {
      expect(crowdedReport.overlappingPairs.length).toBeGreaterThan(0);
      expect(crowdedReport.tightSpacingPairs.length).toBeGreaterThan(0);
    }

    const seqLayout = inspectViewLayout(doc, { viewId: "view-checkout-seq" });
    expect(seqLayout.kind).toBe("sequence");
    if (seqLayout.kind === "sequence") {
      expect(seqLayout.participantCount).toBe(4);
      expect(seqLayout.messageCount).toBe(8);
    }
  });

  it("executes all CRUD, reorder, align, layout, and mermaid import operators cleanly", async () => {
    let doc: UmlDocument = createOrderCheckoutSampleDocument();

    doc = updateDocumentMeta(doc, {
      title: "Checkout v2",
      description: "Updated",
    });
    expect(doc.title).toBe("Checkout v2");
    doc = updateDocumentMeta(doc, { description: "" });
    expect(doc.description).toBeUndefined();

    doc = upsertEntity(doc, {
      id: "audit-log",
      name: "Audit Log",
      kind: "database",
    });
    doc = upsertEvent(doc, { id: "evt-audit", name: "Audit Recorded" });
    doc = deleteEvent(doc, { eventId: "submit-order" });
    expect(
      doc.backbone.events.find((e) => e.id === "submit-order"),
    ).toBeUndefined();

    doc = createStateMachine(doc, {
      id: "sm-aux",
      name: "Aux SM",
      ownerEntityId: "audit-log",
      description: "Auxiliary state machine",
    });
    const emptySmView = createView(doc, {
      id: "v-aux-empty-sm",
      kind: "state",
      title: "Empty Aux SM",
      stateMachineId: "sm-aux",
      layout: { direction: "RIGHT", nodes: {}, edges: {} },
    });
    const emptySmReport = inspectViewLayout(emptySmView, {
      viewId: "v-aux-empty-sm",
    });
    expect(
      emptySmReport.kind === "state" && emptySmReport.boundingBox.width,
    ).toBe(0);

    doc = upsertState(doc, {
      stateMachineId: "sm-aux",
      state: { id: "s1", name: "S1", kind: "normal" },
    });
    doc = upsertState(doc, {
      stateMachineId: "sm-aux",
      state: { id: "s2", name: "S2", kind: "normal" },
    });
    doc = upsertTransition(doc, {
      stateMachineId: "sm-aux",
      transition: { id: "t1", sourceStateId: "s1", targetStateId: "s2" },
    });

    doc = createInteraction(doc, {
      id: "int-aux",
      name: "Aux Interaction",
      description: "Auxiliary interaction",
    });
    doc = upsertParticipant(doc, {
      interactionId: "int-aux",
      participant: { id: "pa", entityId: "audit-log", order: 0 },
    });
    doc = createView(doc, {
      id: "view-aux-seq",
      kind: "sequence",
      title: "Aux Seq",
      interactionId: "int-aux",
      layout: { participantOrder: ["pa"] },
    });
    doc = upsertParticipant(doc, {
      interactionId: "int-aux",
      participant: { id: "pb", entityId: "customer", order: 1 },
    });
    doc = reorderParticipants(doc, {
      interactionId: "int-aux",
      participantIds: ["pb"],
    });
    doc = upsertMessage(doc, {
      interactionId: "int-aux",
      message: {
        id: "m1",
        order: 1,
        fromParticipantId: "pb",
        toParticipantId: "pa",
        kind: "sync",
        label: "write()",
      },
    });
    doc = upsertMessage(doc, {
      interactionId: "int-aux",
      message: {
        id: "m2",
        order: 2,
        fromParticipantId: "pa",
        toParticipantId: "pb",
        kind: "reply",
        label: "ok",
      },
    });
    doc = reorderMessages(doc, {
      interactionId: "int-aux",
      messageIds: ["m2"],
    });
    doc = linkMessageTransition(doc, {
      interactionId: "int-aux",
      messageId: "m1",
      triggersTransition: { stateMachineId: "sm-aux", transitionId: "t1" },
    });
    doc = linkMessageTransition(doc, {
      interactionId: "int-aux",
      messageId: "m1",
      triggersTransition: null,
    });
    doc = upsertFragment(doc, {
      interactionId: "int-aux",
      fragment: {
        id: "f1",
        kind: "opt",
        label: "Audit",
        operands: [{ id: "op1", guard: "enabled", messageIds: ["m1"] }],
      },
    });
    doc = upsertStateInvariant(doc, {
      interactionId: "int-aux",
      stateInvariant: {
        id: "inv1",
        participantId: "pa",
        afterMessageOrder: 1,
        label: "Logged",
        stateRef: { stateMachineId: "sm-aux", stateId: "s2" },
      },
    });
    doc = upsertNote(doc, {
      interactionId: "int-aux",
      note: { id: "n1", text: "Append only", targetParticipantIds: ["pa"] },
    });

    doc = updateSequenceLayout(doc, {
      viewId: "view-aux-seq",
      layout: { participantSpacing: 240, messageSpacing: 64 },
    });

    doc = deleteFragment(doc, { interactionId: "int-aux", fragmentId: "f1" });
    doc = deleteStateInvariant(doc, {
      interactionId: "int-aux",
      stateInvariantId: "inv1",
    });
    doc = deleteNote(doc, { interactionId: "int-aux", noteId: "n1" });
    doc = deleteMessage(doc, { interactionId: "int-aux", messageId: "m2" });
    doc = deleteParticipant(doc, {
      interactionId: "int-aux",
      participantId: "pb",
    });
    doc = deleteView(doc, { viewId: "view-aux-seq" });

    // Alignment modes on State View
    for (const mode of [
      "left",
      "right",
      "centerX",
      "top",
      "bottom",
      "centerY",
      "distributeH",
      "distributeV",
    ] as const) {
      doc = alignStateNodes(doc, {
        viewId: "view-order-state",
        stateIds: ["confirmed", "failed", "shipped"],
        mode,
      });
    }

    // ELK auto-layout operator
    doc = await autoLayoutStateView(doc, {
      viewId: "view-order-state",
      direction: "DOWN",
    });
    const stView = doc.views.find((v) => v.id === "view-order-state");
    expect(stView?.kind === "state" && stView.layout.direction).toBe("DOWN");

    // Mermaid import operator with ELK auto-layout
    const imported = await importMermaidIntoDocument(doc, {
      source: "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Active : start\n",
      title: "Imported SM",
      viewId: "v-imp-sm",
      mergeIntoBackbone: true,
    });
    expect(imported.diagramType).toBe("stateDiagram-v2");
    expect(validateUmlDocument(imported.document).valid).toBe(true);

    // Sequence Mermaid import operator
    const seqImp = await importMermaidIntoDocument(imported.document, {
      source: "sequenceDiagram\n  Customer->>Order: ping\n",
      title: "Imported Seq",
    });
    expect(seqImp.diagramType).toBe("sequenceDiagram");
    expect(validateUmlDocument(seqImp.document).valid).toBe(true);

    // updateStateLayout with direction and edges
    doc = updateStateLayout(doc, {
      viewId: "view-order-state",
      direction: "RIGHT",
      edges: { "tr-submit": { labelOffset: { x: 4, y: -4 } } },
    });
    // alignStateNodes with < 2 nodes returns unchanged doc
    expect(
      alignStateNodes(doc, {
        viewId: "view-order-state",
        stateIds: ["confirmed"],
        mode: "left",
      }),
    ).toBe(doc);
  });

  it("throws explicit errors on missing IDs, duplicates, and invalid inputs across queries and operators", async () => {
    const doc = createOrderCheckoutSampleDocument();

    expect(() => updateDocumentMeta(doc, { title: "   " })).toThrow(/empty/);
    expect(() => deleteEvent(doc, { eventId: "nope" })).toThrow(/not found/);
    expect(() =>
      createStateMachine(doc, { id: "order-lifecycle", name: "Dup" }),
    ).toThrow(/already exists/);
    expect(() =>
      upsertState(doc, {
        stateMachineId: "missing-sm",
        state: { id: "x", name: "X", kind: "normal" },
      }),
    ).toThrow(/not found/);
    expect(() =>
      deleteState(doc, { stateMachineId: "order-lifecycle", stateId: "nope" }),
    ).toThrow(/not found/);
    expect(() =>
      deleteTransition(doc, {
        stateMachineId: "order-lifecycle",
        transitionId: "nope",
      }),
    ).toThrow(/not found/);
    expect(() =>
      createInteraction(doc, { id: "checkout-payment-flow", name: "Dup" }),
    ).toThrow(/already exists/);
    expect(() =>
      upsertParticipant(doc, {
        interactionId: "missing-int",
        participant: { id: "px", entityId: "customer", order: 0 },
      }),
    ).toThrow(/not found/);
    expect(() =>
      reorderParticipants(doc, {
        interactionId: "checkout-payment-flow",
        participantIds: ["missing-p"],
      }),
    ).toThrow(/not found/);
    expect(() =>
      deleteParticipant(doc, {
        interactionId: "checkout-payment-flow",
        participantId: "missing-p",
      }),
    ).toThrow(/not found/);
    expect(() =>
      reorderMessages(doc, {
        interactionId: "checkout-payment-flow",
        messageIds: ["missing-m"],
      }),
    ).toThrow(/not found/);
    expect(() =>
      deleteMessage(doc, {
        interactionId: "checkout-payment-flow",
        messageId: "missing-m",
      }),
    ).toThrow(/not found/);
    expect(() =>
      linkMessageTransition(doc, {
        interactionId: "checkout-payment-flow",
        messageId: "missing-m",
        triggersTransition: null,
      }),
    ).toThrow(/not found/);
    expect(() =>
      deleteFragment(doc, {
        interactionId: "checkout-payment-flow",
        fragmentId: "missing-f",
      }),
    ).toThrow(/not found/);
    expect(() =>
      deleteStateInvariant(doc, {
        interactionId: "checkout-payment-flow",
        stateInvariantId: "missing-i",
      }),
    ).toThrow(/not found/);
    expect(() =>
      deleteNote(doc, {
        interactionId: "checkout-payment-flow",
        noteId: "missing-n",
      }),
    ).toThrow(/not found/);
    expect(() => createView(doc, doc.views[0]!)).toThrow(/already exists/);
    expect(() => deleteView(doc, { viewId: "missing-v" })).toThrow(/not found/);
    expect(() =>
      updateStateLayout(doc, { viewId: "missing-v", nodes: {} }),
    ).toThrow(/not found/);
    expect(() =>
      alignStateNodes(doc, {
        viewId: "missing-v",
        stateIds: ["a", "b"],
        mode: "left",
      }),
    ).toThrow(/not found/);
    await expect(
      autoLayoutStateView(doc, { viewId: "missing-v" }),
    ).rejects.toThrow(/not found/);
    expect(() =>
      updateSequenceLayout(doc, { viewId: "missing-v", layout: {} }),
    ).toThrow(/not found/);
    expect(() => getView(doc, { viewId: "missing-v" })).toThrow(/not found/);
    expect(() => inspectViewLayout(doc, { viewId: "missing-v" })).toThrow(
      /not found/,
    );
    expect(() =>
      inspectElement(doc, {
        elementId: "missing-el",
        viewId: "view-order-state",
      }),
    ).toThrow(/in view/);
  });
});
