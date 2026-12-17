import { describe, expect, it } from "vitest";
import {
  buildSelectionModelContext,
  createOrderCheckoutSampleDocument,
  findCrossViewLinks,
  type UmlElementKind,
} from "../src/index.js";
import { getViewTargets } from "../src/ui/citations.js";

describe("Citation semantic context", { tags: ["unit"] }, () => {
  it("resolves state details, incoming/outgoing transitions and linked sequence views", () => {
    const doc = createOrderCheckoutSampleDocument();
    const context = buildSelectionModelContext(doc, "view-order-state", {
      elementKind: "state",
      elementId: "confirmed",
    });
    expect(context.structuredContent).toMatchObject({
      selection: { elementId: "confirmed", label: "Confirmed" },
      semanticSlice: { state: { id: "confirmed" } },
    });
    expect(context.structuredContent?.crossViewLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          relation: "observedByInvariant",
          targetElementId: "inv-confirmed",
        }),
        expect.objectContaining({
          relation: "triggeredByMessage",
          targetElementId: "msg-payment-approved",
        }),
      ]),
    );
    expect(
      buildSelectionModelContext(doc, "view-order-state", {
        elementKind: "state",
        elementId: "confirmed",
        label: "Agent checkpoint",
      }).content?.[0]?.text,
    ).toContain("Agent checkpoint");
    const transition = buildSelectionModelContext(doc, "view-order-state", {
      elementKind: "transition",
      elementId: "tr-approved",
    });
    expect(transition.structuredContent?.semanticSlice).toMatchObject({
      transition: { id: "tr-approved" },
      sourceState: { id: "payment-decision" },
      targetState: { id: "confirmed" },
    });
    expect(
      buildSelectionModelContext(doc, "view-order-state", {
        elementKind: "transition",
        elementId: "tr-init",
      }).content?.[0]?.text,
    ).toContain("tr-init");
  });

  it("links a shared entity across multiple interactions and handles machines without an owner", () => {
    const doc = createOrderCheckoutSampleDocument();
    const interaction = doc.backbone.interactions[0]!;
    doc.backbone.interactions.push({
      ...interaction,
      id: "refund",
      participants: [
        { id: "refund-order", entityId: "order-service", order: 0 },
      ],
      messages: [],
      fragments: [],
      stateInvariants: [],
      notes: [],
    });
    doc.views.push({
      id: "refund-view",
      title: "Refund",
      kind: "sequence",
      interactionId: "refund",
      layout: {},
    });
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "participant",
        "p-order-service",
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          relation: "entityParticipant",
          targetElementId: "refund-order",
        }),
        expect.objectContaining({ relation: "ownedStateMachine" }),
      ]),
    );
    delete doc.backbone.stateMachines[0]!.ownerEntityId;
    expect(
      buildSelectionModelContext(doc, "view-order-state", null)
        .structuredContent?.semanticSlice,
    ).toMatchObject({
      ownerEntity: undefined,
    });
    doc.backbone.entities = [];
    expect(
      buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "participant",
        elementId: "p-order-service",
      }).structuredContent?.selection,
    ).toMatchObject({ label: "p-order-service" });
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "participant",
        "p-order-service",
      )[0]?.summary,
    ).toContain("order-service");
  });

  it("does not invent links or details for deleted elements, missing models or unlinked annotations", () => {
    const doc = createOrderCheckoutSampleDocument();
    const kinds: UmlElementKind[] = [
      "state",
      "transition",
      "participant",
      "message",
      "fragment",
      "stateInvariant",
      "note",
    ];
    for (const view of doc.views) {
      for (const elementKind of kinds) {
        expect(
          buildSelectionModelContext(doc, view.id, {
            elementKind,
            elementId: "removed",
          }).structuredContent?.selection,
        ).toBeNull();
      }
    }
    expect(
      findCrossViewLinks(doc, "removed-view", "state", "confirmed"),
    ).toEqual([]);
    doc.backbone.stateMachines = [];
    doc.backbone.interactions[0]!.stateInvariants.forEach((invariant) => {
      delete invariant.stateRef;
    });
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "stateInvariant",
        "inv-confirmed",
      ),
    ).toEqual([]);
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "message",
        "msg-submit-order",
      ),
    ).toEqual([]);
    expect(getViewTargets(doc, doc.views[0]!)).toEqual([]);
    expect(
      buildSelectionModelContext(doc, "view-order-state", null)
        .structuredContent?.semanticSlice,
    ).toEqual({});
    expect(
      buildSelectionModelContext(doc, "view-order-state", {
        elementKind: "state",
        elementId: "confirmed",
      }).structuredContent?.selection,
    ).toBeNull();
    doc.backbone.interactions = [];
    expect(getViewTargets(doc, doc.views[1]!)).toEqual([]);
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "message",
        "msg-submit-order",
      ),
    ).toEqual([]);
    expect(
      buildSelectionModelContext(doc, "view-checkout-seq", null)
        .structuredContent?.semanticSlice,
    ).toEqual({});
    expect(
      buildSelectionModelContext(doc, "view-checkout-seq", {
        elementKind: "message",
        elementId: "msg-submit-order",
      }).structuredContent?.selection,
    ).toBeNull();
  });

  it("keeps stable locators and useful ID fallbacks while references are being removed", () => {
    const doc = createOrderCheckoutSampleDocument();
    const machine = doc.backbone.stateMachines[0]!;
    const interaction = doc.backbone.interactions[0]!;
    machine.states.forEach((state) => {
      state.name = "";
    });
    doc.backbone.entities = [];
    expect(getViewTargets(doc, doc.views[0]!)[0]?.label).toBe(
      machine.states[0]!.id,
    );
    expect(getViewTargets(doc, doc.views[1]!)[0]?.label).toBe("customer");
    interaction.messages[0]!.triggersTransition = {
      stateMachineId: machine.id,
      transitionId: "tr-init",
    };
    machine.states = [];
    const link = findCrossViewLinks(
      doc,
      "view-checkout-seq",
      "message",
      "msg-submit-order",
    )[0]!;
    expect(link.summary).toContain("state-initial");
    expect(link.summary).not.toContain("()");
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "participant",
        "p-order-service",
      ),
    ).toEqual([]);
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "stateInvariant",
        "inv-confirmed",
      ),
    ).toEqual([]);
    machine.transitions = [];
    expect(
      findCrossViewLinks(
        doc,
        "view-checkout-seq",
        "message",
        "msg-submit-order",
      ),
    ).toEqual([]);
  });
});
