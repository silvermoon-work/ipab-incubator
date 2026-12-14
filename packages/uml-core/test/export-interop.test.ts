import { describe, expect, it } from "vitest";
import {
  MermaidSyntaxError,
  createOrderCheckoutSampleDocument,
  escapeXml,
  exportMermaid,
  exportSvg,
  importMermaid,
  resolveAbsoluteStateNodeBoxes,
  validateUmlDocument,
} from "../src/index.js";

describe(
  "TC-012: Pure-TS zero-DOM deterministic full-view SVG export",
  { tags: ["unit"] },
  () => {
    it("runs in pure Node (no DOM) and produces byte-identical SVG with proper XML escaping", () => {
      expect(typeof globalThis.document).toBe("undefined");

      const doc = createOrderCheckoutSampleDocument();
      // Inject special XML characters to verify escaping
      doc.backbone.stateMachines[0]!.states[1]!.name = `Pending <A & "B"> 'C'`;
      doc.backbone.interactions[0]!.messages[0]!.label = `Submit <Order & "Cart"> '1'`;

      for (const viewId of ["view-order-state", "view-checkout-seq"]) {
        const first = exportSvg(doc, { viewId });
        const second = exportSvg(doc, { viewId });
        expect(first.svg).toBe(second.svg);
        expect(first.width).toBeGreaterThan(0);
        expect(first.height).toBeGreaterThan(0);
        expect(first.viewBox.split(" ")).toHaveLength(4);
        expect(first.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
        expect(first.svg).toContain("<defs>");
        expect(first.svg).toContain("<style>");
        expect(first.svg).not.toContain("http://fonts");
        expect(first.svg).not.toContain("https://");

        for (const id of first.exportedElementIds) {
          expect(first.svg).toContain(`data-uml-id="${escapeXml(id)}"`);
        }
      }

      const stateSvg = exportSvg(doc, { viewId: "view-order-state" }).svg;
      expect(stateSvg).toContain(
        "Pending &lt;A &amp; &quot;B&quot;&gt; &apos;C&apos;",
      );

      const seqSvg = exportSvg(doc, { viewId: "view-checkout-seq" }).svg;
      expect(seqSvg).toContain(
        "Submit &lt;Order &amp; &quot;Cart&quot;&gt; &apos;1&apos;",
      );
    });

    it("falls back deterministically when a state view has empty persisted layout nodes", () => {
      const doc = createOrderCheckoutSampleDocument();
      const sv = doc.views[0]!;
      if (sv.kind === "state") {
        sv.layout.nodes = {};
        sv.layout.edges = {};
      }
      const res = exportSvg(doc, { viewId: "view-order-state" });
      expect(res.width).toBeGreaterThan(100);
      expect(res.exportedElementIds.length).toBeGreaterThan(5);
    });

    it("renders polyline waypoints, vertical state edges, create/destroy sequence lifelines, and empty view bounds", () => {
      const doc = createOrderCheckoutSampleDocument();
      const sv = doc.views[0]!;
      if (sv.kind === "state") {
        const boxes = resolveAbsoluteStateNodeBoxes(
          doc.backbone.stateMachines[0]!,
          sv.layout.nodes,
        );
        const a = boxes.get("pending")!;
        const b = boxes.get("processing")!;
        sv.layout.edges["tr-submit"] = {
          waypoints: [
            { x: a.x + a.width, y: a.y + a.height / 2 },
            { x: 340, y: 165 },
            { x: b.x, y: b.y + b.height / 2 },
          ],
          labelOffset: { x: 4, y: -4 },
        };
        // Vertical transition layout (dy > dx)
        sv.layout.nodes["confirmed"] = {
          x: 1068,
          y: 40,
          width: 184,
          height: 66,
        };
        sv.layout.nodes["shipped"] = {
          x: 1068,
          y: 260,
          width: 184,
          height: 66,
        };
      }
      const stateOut = exportSvg(doc, { viewId: "view-order-state" });
      expect(stateOut.svg).toContain("L 340 165");

      // Sequence partial export on invariant & note, plus create/destroy rendering
      const invSub = exportSvg(doc, {
        viewId: "view-checkout-seq",
        elementIds: ["inv-confirmed"],
      });
      expect(invSub.exportedElementIds).toContain("inv-confirmed");
      expect(invSub.exportedElementIds).toContain("p-order-service");

      const noteSub = exportSvg(doc, {
        viewId: "view-checkout-seq",
        elementIds: ["note-idempotency"],
      });
      expect(noteSub.exportedElementIds).toContain("note-idempotency");

      // Create/destroy sequence SVG export
      const rich = importMermaid(
        [
          "sequenceDiagram",
          "  actor A as Alice",
          "  create participant B as Bob",
          "  A->>B: init()",
          "  B->>B: work()",
          "  A->>B: stop()",
          "  destroy B",
          "  Note left of A: Done",
        ].join("\n"),
      );
      const richSvg = exportSvg(rich.document, { viewId: rich.viewId });
      expect(richSvg.svg).toContain('stroke="#dc2626"');
      expect(richSvg.svg).toContain("Done");

      // Empty state & sequence views and backward/upward state transitions (dx < 0, dy < 0)
      const emptyAndBackDoc = createOrderCheckoutSampleDocument();
      emptyAndBackDoc.backbone.stateMachines.push({
        id: "sm-empty",
        name: "Empty",
        states: [],
        transitions: [],
      });
      emptyAndBackDoc.backbone.interactions.push({
        id: "int-empty",
        name: "Empty Seq",
        participants: [],
        messages: [],
        fragments: [],
        stateInvariants: [],
        notes: [],
      });
      emptyAndBackDoc.views.push(
        {
          id: "v-empty-st",
          kind: "state",
          title: "Empty State",
          stateMachineId: "sm-empty",
          layout: { direction: "RIGHT", nodes: {}, edges: {} },
        },
        {
          id: "v-empty-seq",
          kind: "sequence",
          title: "Empty Seq",
          interactionId: "int-empty",
          layout: {},
        },
      );
      expect(
        exportSvg(emptyAndBackDoc, { viewId: "v-empty-st" }).width,
      ).toBeGreaterThan(0);
      expect(
        exportSvg(emptyAndBackDoc, { viewId: "v-empty-seq" }).width,
      ).toBeGreaterThan(0);

      // Reverse horizontal (dx < 0) & upward vertical (dy < 0) transitions
      const sv2 = emptyAndBackDoc.views[0]!;
      if (sv2.kind === "state") {
        sv2.layout.nodes["confirmed"] = {
          x: 1400,
          y: 300,
          width: 160,
          height: 60,
        };
        sv2.layout.nodes["shipped"] = {
          x: 1100,
          y: 300,
          width: 160,
          height: 60,
        };
        sv2.layout.nodes["failed"] = { x: 1100, y: 40, width: 160, height: 60 };
        emptyAndBackDoc.backbone.stateMachines[0]!.transitions.push({
          id: "tr-up",
          sourceStateId: "shipped",
          targetStateId: "failed",
        });
      }
      const backSvg = exportSvg(emptyAndBackDoc, {
        viewId: "view-order-state",
      });
      expect(backSvg.exportedElementIds).toContain("tr-up");
    });
  },
);

describe(
  "TC-013: Partial subgraph SVG export via elementIds with tight viewBox",
  { tags: ["unit"] },
  () => {
    it("clips State View to substate + ancestor composite container with strictly smaller viewBox", () => {
      const doc = createOrderCheckoutSampleDocument();
      const full = exportSvg(doc, { viewId: "view-order-state" });

      const sub = exportSvg(doc, {
        viewId: "view-order-state",
        elementIds: ["payment-pending"],
        padding: 16,
      });
      expect(sub.exportedElementIds).toContain("processing");
      expect(sub.exportedElementIds).toContain("payment-pending");
      expect(sub.exportedElementIds).toContain("tr-retry-payment");
      expect(sub.exportedElementIds).not.toContain("shipped");
      expect(sub.width).toBeLessThan(full.width);

      // Single transition selection includes both endpoints & ancestors
      const trOnly = exportSvg(doc, {
        viewId: "view-order-state",
        elementIds: ["tr-approved"],
      });
      expect(trOnly.exportedElementIds).toContain("tr-approved");
      expect(trOnly.exportedElementIds).toContain("payment-decision");
      expect(trOnly.exportedElementIds).toContain("confirmed");
      expect(trOnly.exportedElementIds).not.toContain("pending");
      expect(trOnly.width).toBeLessThan(full.width);
    });

    it("clips Sequence View to selected message/fragment/participant and rejects unknown IDs", () => {
      const doc = createOrderCheckoutSampleDocument();
      const full = exportSvg(doc, { viewId: "view-checkout-seq" });

      const msgSub = exportSvg(doc, {
        viewId: "view-checkout-seq",
        elementIds: ["msg-payment-approved"],
      });
      expect(msgSub.exportedElementIds).toContain("msg-payment-approved");
      expect(msgSub.exportedElementIds).toContain("p-payment-gateway");
      expect(msgSub.exportedElementIds).toContain("p-order-service");
      expect(msgSub.exportedElementIds).not.toContain("p-customer");
      expect(msgSub.exportedElementIds).not.toContain("msg-submit-order");
      expect(msgSub.width).toBeLessThan(full.width);

      const fragSub = exportSvg(doc, {
        viewId: "view-checkout-seq",
        elementIds: ["frag-reserve-stock"],
      });
      expect(fragSub.exportedElementIds).toContain("frag-reserve-stock");
      expect(fragSub.exportedElementIds).toContain("msg-reserve-stock");

      const partSub = exportSvg(doc, {
        viewId: "view-checkout-seq",
        elementIds: ["p-order-service", "p-payment-gateway"],
      });
      expect(partSub.exportedElementIds).toContain("msg-authorize-payment");
      expect(partSub.exportedElementIds).toContain("note-idempotency");
      expect(partSub.exportedElementIds).toContain("inv-processing");

      expect(() =>
        exportSvg(doc, {
          viewId: "view-order-state",
          elementIds: ["does-not-exist"],
        }),
      ).toThrow(/Unknown elementId/);
      expect(() =>
        exportSvg(doc, {
          viewId: "view-checkout-seq",
          elementIds: ["does-not-exist"],
        }),
      ).toThrow(/Unknown elementId/);
      expect(() => exportSvg(doc, { viewId: "no-view" })).toThrow(/not found/);
    });
  },
);

describe(
  "TC-014: Mermaid stateDiagram-v2 & sequenceDiagram round-trip and syntax errors",
  { tags: ["unit"] },
  () => {
    it("round-trips stateDiagram-v2 preserving initial, final, choice, composite, actions, and transitions", () => {
      const doc = createOrderCheckoutSampleDocument();
      const exported = exportMermaid(doc, "view-order-state");
      expect(exported.diagramType).toBe("stateDiagram-v2");
      expect(exported.mermaid).toContain("stateDiagram-v2");
      expect(exported.mermaid).toContain("<<choice>>");
      expect(exported.mermaid).toContain('state "Processing" as processing {');
      expect(exported.mermaid).toContain("pending : entry / createDraft()");
      expect(exported.mermaid).toContain("pending : do / validateCart()");
      expect(exported.mermaid).toContain("pending : exit / lockTotal()");
      expect(exported.warnings.length).toBeGreaterThan(0);

      const imported = importMermaid(exported.mermaid, {
        document: doc,
        title: "Roundtrip State",
      });
      expect(imported.diagramType).toBe("stateDiagram-v2");
      expect(validateUmlDocument(imported.document).valid).toBe(true);

      const reExported = exportMermaid(imported.document, imported.viewId);
      expect(reExported.mermaid).toContain("<<choice>>");
      expect(reExported.mermaid).toContain(
        'state "Processing" as processing {',
      );
      expect(reExported.mermaid).toContain("pending : entry / createDraft()");
      expect(reExported.mermaid).toContain("[items.length > 0]");
    });

    it("round-trips sequenceDiagram preserving actors, participants, 6 message kinds, fragments, invariants, and notes", () => {
      const doc = createOrderCheckoutSampleDocument();
      const exported = exportMermaid(doc, "view-checkout-seq");
      expect(exported.diagramType).toBe("sequenceDiagram");
      expect(exported.mermaid).toContain("actor p-customer as Customer");
      expect(exported.mermaid).toContain("alt payment approved");
      expect(exported.mermaid).toContain("else payment declined");
      expect(exported.mermaid).toContain("opt physical items");
      expect(exported.mermaid).toContain("<<state>> Order == Processing");
      expect(
        exported.warnings.some((w) => w.includes("triggersTransition")),
      ).toBe(true);
      expect(exported.warnings.some((w) => w.includes("stateRef"))).toBe(true);

      const imported = importMermaid(exported.mermaid, {
        document: doc,
        title: "Roundtrip Seq",
        mergeIntoBackbone: true,
      });
      expect(imported.diagramType).toBe("sequenceDiagram");
      expect(validateUmlDocument(imported.document).valid).toBe(true);

      // Also test create, destroy, par/and, loop, async, self, autonumber warning
      const richSeq = [
        "sequenceDiagram",
        "  autonumber",
        "  actor U as User",
        "  participant S as Service",
        "  create participant W as Worker",
        "  U->>W: spawn()",
        "  par task A",
        "    S->>S: selfCheck()",
        "  and task B",
        "    S-)W: notifyAsync()",
        "  end",
        "  loop retry",
        "    W-->>S: ack",
        "  end",
        "  S->>W: terminate()",
        "  destroy W",
        "  Note over U,S: End-to-end trace",
      ].join("\n");

      const parsedRich = importMermaid(richSeq);
      expect(parsedRich.warnings.length).toBeGreaterThan(0);
      expect(validateUmlDocument(parsedRich.document).valid).toBe(true);
      const richInteraction = parsedRich.document.backbone.interactions[0]!;
      expect(richInteraction.messages.map((m) => m.kind)).toEqual([
        "create",
        "self",
        "async",
        "reply",
        "destroy",
      ]);
      const reExpRich = exportMermaid(parsedRich.document, parsedRich.viewId);
      expect(reExpRich.mermaid).toContain("create participant W");
      expect(reExpRich.mermaid).toContain("destroy W");
      expect(reExpRich.mermaid).toContain("par task A");
      expect(reExpRich.mermaid).toContain("and task B");

      // Extra stateDiagram features: direction TB, simple composite block, descriptions, note warning, destroy warning
      const stParsed = importMermaid(
        [
          "stateDiagram",
          "  direction TB",
          "  state Group {",
          "    [*] --> Sub1",
          "    Sub1 : custom description",
          "    Sub1 : second line",
          "    Sub1 --> [*]",
          "  }",
          "  note right of Group : Ignored note",
        ].join("\n"),
      );
      expect(stParsed.warnings.some((w) => w.includes("note ignored"))).toBe(
        true,
      );
      expect(validateUmlDocument(stParsed.document).valid).toBe(true);
      const stExport = exportMermaid(stParsed.document, stParsed.viewId);
      expect(stExport.mermaid).toContain("direction TB");

      const strayDestroy = importMermaid(
        "sequenceDiagram\n  participant A\n  activate A\n  deactivate A\n  destroy A\n",
      );
      expect(strayDestroy.warnings.length).toBeGreaterThan(0);
      expect(() => exportMermaid(doc, "missing-view")).toThrow(/not found/);
    });

    it("throws line-numbered MermaidSyntaxError on malformed inputs", () => {
      expect(() => importMermaid("   \n%% comment only\n")).toThrow(
        MermaidSyntaxError,
      );
      expect(() => importMermaid("flowchart TD\n  A --> B")).toThrow(
        /Line 1:.*Unsupported/,
      );
      expect(() =>
        importMermaid("stateDiagram-v2\n  state Block {\n    A --> B"),
      ).toThrow(/Line 3:.*Unclosed composite/);
      expect(() => importMermaid("stateDiagram-v2\n  }")).toThrow(
        /Line 2:.*Unexpected closing brace/,
      );
      expect(() =>
        importMermaid("stateDiagram-v2\n  not valid syntax!!"),
      ).toThrow(/Line 2:/);
      expect(() =>
        importMermaid("sequenceDiagram\n  alt ok\n    A->>B: hi"),
      ).toThrow(/Line 2:.*Unclosed "alt"/);
      expect(() => importMermaid("sequenceDiagram\n  else bad")).toThrow(
        /Line 2:.*Unexpected "else"/,
      );
      expect(() => importMermaid("sequenceDiagram\n  end")).toThrow(
        /Line 2:.*Unexpected "end"/,
      );
      expect(() => importMermaid("sequenceDiagram\n  A === B invalid")).toThrow(
        /Line 2:/,
      );
    });

    it("generates non-colliding viewId, smId, and intId after deleting an earlier view/model", () => {
      // State diagram collision scenario: delete earlier view/stateMachine leaving view-state-2 / sm-imported-2
      const firstState = importMermaid("stateDiagram-v2\n  [*] --> Alpha", {
        title: "First State",
      });
      const secondState = importMermaid("stateDiagram-v2\n  [*] --> Beta", {
        document: firstState.document,
        title: "Second State",
      });
      expect(secondState.viewId).toBe("view-state-2");

      // Remove first view & first state machine so lengths drop back to 1 (length + 1 == 2 would collide!)
      const docAfterStateDelete = {
        ...secondState.document,
        backbone: {
          ...secondState.document.backbone,
          stateMachines: secondState.document.backbone.stateMachines.filter(
            (m) => m.id !== "sm-imported-1",
          ),
        },
        views: secondState.document.views.filter(
          (v) => v.id !== firstState.viewId,
        ),
      };

      const thirdState = importMermaid("stateDiagram-v2\n  [*] --> Gamma", {
        document: docAfterStateDelete,
        title: "Third State",
      });
      expect(thirdState.viewId).not.toBe(secondState.viewId);
      expect(thirdState.document.views).toHaveLength(2);
      expect(thirdState.document.backbone.stateMachines).toHaveLength(2);
      expect(
        thirdState.document.views.some((v) => v.title === "Second State"),
      ).toBe(true);
      expect(
        thirdState.document.views.some((v) => v.title === "Third State"),
      ).toBe(true);
      expect(validateUmlDocument(thirdState.document).valid).toBe(true);

      // Sequence diagram collision scenario: delete earlier view/interaction leaving view-seq-2 / int-imported-2
      const firstSeq = importMermaid("sequenceDiagram\n  A->>B: one()", {
        title: "First Seq",
      });
      const secondSeq = importMermaid("sequenceDiagram\n  A->>B: two()", {
        document: firstSeq.document,
        title: "Second Seq",
      });
      expect(secondSeq.viewId).toBe("view-seq-2");

      const docAfterSeqDelete = {
        ...secondSeq.document,
        backbone: {
          ...secondSeq.document.backbone,
          interactions: secondSeq.document.backbone.interactions.filter(
            (item) => item.id !== "int-imported-1",
          ),
        },
        views: secondSeq.document.views.filter((v) => v.id !== firstSeq.viewId),
      };

      const thirdSeq = importMermaid("sequenceDiagram\n  A->>B: three()", {
        document: docAfterSeqDelete,
        title: "Third Seq",
      });
      expect(thirdSeq.viewId).not.toBe(secondSeq.viewId);
      expect(thirdSeq.document.views).toHaveLength(2);
      expect(thirdSeq.document.backbone.interactions).toHaveLength(2);
      expect(
        thirdSeq.document.views.some((v) => v.title === "Second Seq"),
      ).toBe(true);
      expect(thirdSeq.document.views.some((v) => v.title === "Third Seq")).toBe(
        true,
      );
      expect(validateUmlDocument(thirdSeq.document).valid).toBe(true);
    });
  },
);
