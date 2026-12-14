import { describe, expect, it } from "vitest";
import {
  COMPOSITE_PADDING,
  computeDeterministicFallbackStateLayout,
  computeSequenceGeometry,
  computeStateAutoLayout,
  computeStateGeometry,
  createOrderCheckoutSampleDocument,
  estimateStateNodeSize,
  resolveAbsoluteStateNodeBoxes,
  updateStateLayout,
  exportSvg,
  inspectViewLayout,
  type UmlDocument,
} from "../src/index.js";

describe(
  "TC-006: elkjs deterministic state layout, composite enclosure, and self-loop geometry",
  { tags: ["unit"] },
  () => {
    it("produces 100% deterministic identical coordinates across repeated runs in RIGHT and DOWN", async () => {
      const sample = createOrderCheckoutSampleDocument();
      const sm = sample.backbone.stateMachines[0]!;

      for (const direction of ["RIGHT", "DOWN"] as const) {
        const run1 = await computeStateAutoLayout(sm, { direction });
        const run2 = await computeStateAutoLayout(sm, { direction });
        expect(run1).toEqual(run2);
        expect(run1.direction).toBe(direction);

        // Every state has finite coordinates
        for (const s of sm.states) {
          const box = run1.nodes[s.id];
          expect(box).toBeDefined();
          expect(Number.isFinite(box!.x)).toBe(true);
          expect(Number.isFinite(box!.y)).toBe(true);
          expect(box!.width).toBeGreaterThan(0);
          expect(box!.height).toBeGreaterThan(0);
        }

        // Composite state strictly encloses its children's local bounding boxes with padding
        const comp = run1.nodes["processing"]!;
        const child1 = run1.nodes["payment-pending"]!;
        const child2 = run1.nodes["reserving-stock"]!;
        expect(comp.width!).toBeGreaterThanOrEqual(
          child1.x + child1.width! + COMPOSITE_PADDING.right - 0.1,
        );
        expect(comp.height!).toBeGreaterThanOrEqual(
          child1.y + child1.height! + COMPOSITE_PADDING.bottom - 0.1,
        );
        expect(comp.width!).toBeGreaterThanOrEqual(
          child2.x + child2.width! + COMPOSITE_PADDING.right - 0.1,
        );

        // Self-loop has 4 non-degenerate waypoints outside top-right corner of payment-pending
        const absBoxes = resolveAbsoluteStateNodeBoxes(sm, run1.nodes);
        const targetBox = absBoxes.get("payment-pending")!;
        const selfLoop = run1.edges["tr-retry-payment"];
        expect(selfLoop?.waypoints).toHaveLength(4);
        const [p0, p1, p2, p3] = selfLoop!.waypoints!;
        expect(p1!.y).toBeLessThan(targetBox.y);
        expect(p2!.x).toBeGreaterThan(targetBox.x + targetBox.width);
        expect(p0!.x).not.toBe(p3!.x);
      }
    });

    it("scales normal state height deterministically by entry/do/exit action lines", () => {
      const bare = estimateStateNodeSize({
        id: "s0",
        name: "Idle",
        kind: "normal",
      });
      const one = estimateStateNodeSize({
        id: "s1",
        name: "Idle",
        kind: "normal",
        entryAction: "init()",
      });
      const three = estimateStateNodeSize({
        id: "s3",
        name: "Idle",
        kind: "normal",
        entryAction: "init()",
        doActivity: "poll()",
        exitAction: "cleanup()",
      });
      expect(one.height - bare.height).toBe(20);
      expect(three.height - bare.height).toBe(60);
      expect(
        estimateStateNodeSize({ id: "i", name: "", kind: "initial" }),
      ).toEqual({
        width: 20,
        height: 20,
      });
      expect(
        estimateStateNodeSize({ id: "f", name: "", kind: "final" }),
      ).toEqual({
        width: 24,
        height: 24,
      });
      expect(
        estimateStateNodeSize({ id: "c", name: "", kind: "choice" }),
      ).toEqual({
        width: 44,
        height: 44,
      });
    });

    it("computes synchronous deterministic fallback layout in both directions and handles default options", async () => {
      const sm = createOrderCheckoutSampleDocument().backbone.stateMachines[0]!;
      const lr = computeDeterministicFallbackStateLayout(sm, "RIGHT");
      const tb = computeDeterministicFallbackStateLayout(sm, "DOWN");
      expect(Object.keys(lr.nodes)).toHaveLength(sm.states.length);
      expect(Object.keys(tb.nodes)).toHaveLength(sm.states.length);
      expect(lr.edges["tr-retry-payment"]?.waypoints).toHaveLength(4);

      const defLayout = await computeStateAutoLayout(sm);
      expect(defLayout.direction).toBe("RIGHT");
      const emptyLayout = await computeStateAutoLayout({
        id: "sm-empty",
        name: "Empty",
        states: [],
        transitions: [],
      });
      expect(Object.keys(emptyLayout.nodes)).toHaveLength(0);

      // Resolve boxes when layout omits width/height (falls back to estimateStateNodeSize)
      const partialBoxes = resolveAbsoluteStateNodeBoxes(sm, {
        pending: { x: 10, y: 20 },
      });
      expect(partialBoxes.get("pending")?.width).toBeGreaterThanOrEqual(160);
      expect(partialBoxes.get("confirmed")?.x).toBe(0);
    });
  },
);

describe(
  "TC-022: shared State geometry and layout edits",
  { tags: ["unit"] },
  () => {
    it("reports obstructed routes and unresolved label collisions instead of a node-only visual pass", () => {
      const doc = createOrderCheckoutSampleDocument();
      const sm = doc.backbone.stateMachines[0]!;
      const view = doc.views[0]!;
      if (view.kind !== "state") throw new Error("Expected state");
      const edge = computeStateGeometry(
        sm,
        view,
        doc.backbone.events,
      ).edges.find((e) => e.id === "tr-submit")!;
      const first = edge.points[0]!;
      const last = edge.points.at(-1)!;
      sm.states.push({
        id: "route-blocker",
        name: "Route blocker",
        kind: "normal",
      });
      view.layout.nodes["route-blocker"] = {
        x: (first.x + last.x) / 2 - 8,
        y: (first.y + last.y) / 2 - 8,
        width: 16,
        height: 16,
      };
      const obstructed = inspectViewLayout(doc, { viewId: view.id });
      if (obstructed.kind !== "state") throw new Error("Expected state");
      expect(obstructed.edgeNodeIntersections).toContainEqual({
        transitionId: "tr-submit",
        stateId: "route-blocker",
      });
      view.layout.nodes.pending = {
        x: -5000,
        y: -5000,
        width: 10000,
        height: 10000,
      };
      const crowded = inspectViewLayout(doc, { viewId: view.id });
      if (crowded.kind !== "state") throw new Error("Expected state");
      expect(crowded.labelOverlaps.length).toBeGreaterThan(0);
    });

    it("rebases choice, compound descendants and self-loops without changing semantics", () => {
      const doc = createOrderCheckoutSampleDocument();
      const before = doc.views[0]!;
      if (before.kind !== "state") throw new Error("Expected state");
      const sm = doc.backbone.stateMachines[0]!;
      const old = computeStateGeometry(sm, before, doc.backbone.events);
      const parent = before.layout.nodes.processing!;
      const moved = updateStateLayout(doc, {
        viewId: before.id,
        nodes: {
          processing: { ...parent, x: parent.x + 120, y: parent.y + 180 },
          "payment-decision": { x: 1700, y: 600, width: 44, height: 44 },
        },
      });
      const view = moved.views[0]!;
      if (view.kind !== "state") throw new Error("Expected state");
      const geom = computeStateGeometry(sm, view, doc.backbone.events);
      const oldLoop = old.edges.find((e) => e.id === "tr-retry-payment")!;
      expect(geom.edges.find((e) => e.id === oldLoop.id)!.points).toEqual(
        oldLoop.points.map((p) => ({ x: p.x + 120, y: p.y + 180 })),
      );
      const toChoice = geom.edges.find((e) => e.id === "tr-to-decision")!;
      expect(toChoice.points.at(-1)).toEqual({ x: 1700, y: 622 });
      expect(moved.backbone).toEqual(doc.backbone);
      expect(moved.views[1]).toEqual(doc.views[1]);
      const svg = exportSvg(moved, { viewId: before.id }).svg;
      for (const edge of geom.edges) {
        expect(svg).toContain(`d="${edge.path}"`);
        if (edge.label)
          expect(svg).toContain(
            `x="${edge.labelAnchor.x}" y="${edge.labelAnchor.y}"`,
          );
      }
    });

    it("uses explicit routes and label offsets but repairs legacy disconnected endpoints", () => {
      const doc = createOrderCheckoutSampleDocument();
      const view = doc.views[0]!;
      if (view.kind !== "state") throw new Error("Expected state");
      const sm = doc.backbone.stateMachines[0]!;
      const boxes = resolveAbsoluteStateNodeBoxes(sm, view.layout.nodes);
      const a = boxes.get("confirmed")!;
      const b = boxes.get("shipped")!;
      const points = [
        { x: a.x + a.width, y: a.y + a.height / 2 },
        { x: (a.x + a.width + b.x) / 2, y: a.y + a.height / 2 },
        { x: b.x, y: b.y + b.height / 2 },
      ];
      view.layout.edges["tr-ship"] = {
        waypoints: points,
        labelOffset: { x: 20, y: -300 },
      };
      expect(
        computeStateGeometry(sm, view).edges.find((e) => e.id === "tr-ship")!
          .points,
      ).toEqual(points);
      view.layout.nodes.shipped = { ...view.layout.nodes.shipped!, y: 800 };
      expect(
        computeStateGeometry(sm, view)
          .edges.find((e) => e.id === "tr-ship")!
          .points.at(-1)!.y,
      ).toBe(800 + b.height / 2);
      view.layout.direction = "DOWN";
      view.layout.edges = {};
      expect(
        computeStateGeometry(sm, view)
          .edges.find((e) => e.id === "tr-ship")!
          .points.at(-1)!.y,
      ).toBe(800);
      view.layout.nodes = {};
      expect(computeStateGeometry(sm, view).boxes.size).toBe(sm.states.length);
    });

    it("lays out long labels with deterministic readable shared label boxes", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const sm = doc.backbone.stateMachines[0]!;
      const view = doc.views[0]!;
      if (view.kind !== "state") throw new Error("Expected state");
      for (const direction of ["RIGHT", "DOWN"] as const) {
        view.layout = await computeStateAutoLayout(sm, {
          direction,
          events: doc.backbone.events,
        });
        const geom = computeStateGeometry(sm, view, doc.backbone.events);
        expect(geom).toEqual(
          computeStateGeometry(sm, view, doc.backbone.events),
        );
        const report = inspectViewLayout(doc, { viewId: view.id });
        if (report.kind !== "state") throw new Error("Expected state");
        expect(report.labelOverlaps).toEqual([]);
        expect(report.overlappingPairs).toEqual([]);
        expect(report.edgeNodeIntersections).toEqual([]);
        expect(report.labelEdgeIntersections).toEqual([]);
        expect(report.boundingBox.width).toBeLessThan(4500);
        expect(report.boundingBox.height).toBeLessThan(4500);
      }
    });
  },
);

describe(
  "TC-007: Sequence diagram pure geometry engine",
  { tags: ["unit"] },
  () => {
    function createFullSixMessageDoc(): UmlDocument {
      return {
        schemaVersion: "1.0",
        id: "doc-seq-full",
        title: "Full Sequence Coverage",
        backbone: {
          entities: [
            { id: "e-user", name: "User", kind: "actor" },
            { id: "e-api", name: "API", kind: "service", stereotype: "rest" },
            { id: "e-worker", name: "Worker", kind: "service" },
            { id: "e-temp", name: "TempSession", kind: "component" },
          ],
          events: [],
          stateMachines: [],
          interactions: [
            {
              id: "int-full",
              name: "Full Flow",
              participants: [
                { id: "p-user", entityId: "e-user", order: 0 },
                { id: "p-api", entityId: "e-api", order: 1 },
                { id: "p-worker", entityId: "e-worker", order: 2 },
                { id: "p-temp", entityId: "e-temp", order: 3 },
              ],
              messages: [
                {
                  id: "m-sync",
                  order: 1,
                  fromParticipantId: "p-user",
                  toParticipantId: "p-api",
                  kind: "sync",
                  label: "startJob()",
                },
                {
                  id: "m-create",
                  order: 2,
                  fromParticipantId: "p-api",
                  toParticipantId: "p-temp",
                  kind: "create",
                  label: "<<create>>",
                },
                {
                  id: "m-self",
                  order: 3,
                  fromParticipantId: "p-api",
                  toParticipantId: "p-api",
                  kind: "self",
                  label: "validate()",
                },
                {
                  id: "m-nested-sync",
                  order: 4,
                  fromParticipantId: "p-api",
                  toParticipantId: "p-worker",
                  kind: "sync",
                  label: "runStep()",
                },
                {
                  id: "m-async",
                  order: 5,
                  fromParticipantId: "p-worker",
                  toParticipantId: "p-temp",
                  kind: "async",
                  label: "streamLog()",
                },
                {
                  id: "m-reply-worker",
                  order: 6,
                  fromParticipantId: "p-worker",
                  toParticipantId: "p-api",
                  kind: "reply",
                  label: "stepDone",
                },
                {
                  id: "m-destroy",
                  order: 7,
                  fromParticipantId: "p-api",
                  toParticipantId: "p-temp",
                  kind: "destroy",
                  label: "<<destroy>>",
                },
                {
                  id: "m-reply-api",
                  order: 8,
                  fromParticipantId: "p-api",
                  toParticipantId: "p-user",
                  kind: "reply",
                  label: "200 OK",
                },
              ],
              fragments: [
                {
                  id: "f-alt",
                  kind: "alt",
                  label: "Branch",
                  operands: [
                    {
                      id: "op-1",
                      guard: "valid",
                      messageIds: ["m-nested-sync", "m-async"],
                    },
                    {
                      id: "op-2",
                      guard: "done",
                      messageIds: ["m-reply-worker"],
                    },
                  ],
                },
                {
                  id: "f-loop",
                  kind: "loop",
                  label: "Retry",
                  operands: [
                    { id: "op-l", guard: "3x", messageIds: ["m-async"] },
                  ],
                },
                {
                  id: "f-par",
                  kind: "par",
                  label: "Parallel",
                  operands: [
                    { id: "op-p1", guard: "A", messageIds: ["m-self"] },
                    { id: "op-p2", guard: "B", messageIds: ["m-nested-sync"] },
                  ],
                },
              ],
              stateInvariants: [
                {
                  id: "inv-before",
                  participantId: "p-user",
                  afterMessageOrder: 0,
                  label: "Ready",
                },
                {
                  id: "inv-mid",
                  participantId: "p-api",
                  afterMessageOrder: 3,
                  label: "Validated",
                },
                {
                  id: "inv-late",
                  participantId: "p-worker",
                  afterMessageOrder: 99,
                  label: "Idle",
                },
              ],
              notes: [
                {
                  id: "note-span",
                  text: "Shared session lifecycle",
                  targetParticipantIds: ["p-api", "p-temp"],
                  afterMessageOrder: 2,
                },
              ],
            },
          ],
        },
        views: [
          {
            id: "v-seq",
            kind: "sequence",
            title: "Full Flow",
            interactionId: "int-full",
            layout: {
              participantOrder: ["p-user", "p-api", "p-worker", "p-temp"],
              participantSpacing: 200,
              messageSpacing: 52,
            },
          },
        ],
      };
    }

    it("computes lifelines, nested activations, create/destroy shifts, fragments, invariants, and notes with no NaN or negative coords", () => {
      const doc = createFullSixMessageDoc();
      const view = doc.views[0]!;
      if (view.kind !== "sequence") throw new Error("Expected sequence view");

      const g1 = computeSequenceGeometry(doc, view);
      expect(g1.width).toBeGreaterThan(0);
      expect(g1.height).toBeGreaterThan(0);
      expect(g1.participants.map((p) => p.id)).toEqual([
        "p-user",
        "p-api",
        "p-worker",
        "p-temp",
      ]);

      // Equal participant spacing
      expect(g1.participants[1]!.centerX - g1.participants[0]!.centerX).toBe(
        200,
      );
      expect(g1.participants[2]!.centerX - g1.participants[1]!.centerX).toBe(
        200,
      );

      // Create shifted header down & destroy truncated lifeline
      const pTemp = g1.participants.find((p) => p.id === "p-temp")!;
      const createMsg = g1.messages.find((m) => m.id === "m-create")!;
      const destroyMsg = g1.messages.find((m) => m.id === "m-destroy")!;
      expect(pTemp.createdAtY).toBe(createMsg.y);
      expect(pTemp.headerY).toBeGreaterThan(24);
      expect(pTemp.destroyedAtY).toBe(destroyMsg.y);
      expect(pTemp.lifelineEndY).toBe(destroyMsg.y);

      // Activations derived from sync/reply + self
      expect(g1.activations.length).toBeGreaterThanOrEqual(3);
      for (const act of g1.activations) {
        expect(act.height).toBeGreaterThan(0);
        expect(Number.isFinite(act.x)).toBe(true);
      }

      // Fragments wrap their messages and emit operand dividers
      const altFrag = g1.fragments.find((f) => f.id === "f-alt")!;
      expect(altFrag.dividers).toHaveLength(1);
      const mNested = g1.messages.find((m) => m.id === "m-nested-sync")!;
      const mReply = g1.messages.find((m) => m.id === "m-reply-worker")!;
      expect(altFrag.y).toBeLessThan(mNested.y);
      expect(altFrag.y + altFrag.height).toBeGreaterThan(mReply.y);

      // State invariants centered on target participant and below afterMessageOrder
      const invMid = g1.invariants.find((i) => i.id === "inv-mid")!;
      const pApi = g1.participants.find((p) => p.id === "p-api")!;
      const mSelf = g1.messages.find((m) => m.id === "m-self")!;
      expect(invMid.centerX).toBe(pApi.centerX);
      expect(invMid.y).toBeGreaterThan(mSelf.y);
      expect(invMid.y).toBeGreaterThanOrEqual(0);

      // Reordering participants and changing spacing updates coordinates deterministically
      view.layout.participantOrder = ["p-temp", "p-worker", "p-api", "p-user"];
      view.layout.participantSpacing = 260;
      view.layout.messageSpacing = 70;
      const g2 = computeSequenceGeometry(doc, view);
      expect(g2.participants.map((p) => p.id)).toEqual([
        "p-temp",
        "p-worker",
        "p-api",
        "p-user",
      ]);
      expect(g2.participants[1]!.centerX - g2.participants[0]!.centerX).toBe(
        260,
      );
      expect(g2.height).toBeGreaterThan(g1.height);

      // Unclosed sync call closes gracefully & missing interaction throws
      doc.backbone.interactions[0]!.messages.push({
        id: "m-unclosed-sync",
        order: 9,
        fromParticipantId: "p-user",
        toParticipantId: "p-worker",
        kind: "sync",
        label: "fireAndWait()",
      });
      const g3 = computeSequenceGeometry(doc, view);
      expect(g3.activations.length).toBeGreaterThan(g1.activations.length);

      // Default spacing/order, participant alias, guardless fragment, and note without afterMessageOrder
      const minimalSeqDoc = structuredClone(doc);
      minimalSeqDoc.backbone.interactions[0]!.participants[0]!.alias =
        "Shopper";
      minimalSeqDoc.backbone.interactions[0]!.notes.push({
        id: "note-top",
        text: "Top note",
        targetParticipantIds: ["p-user"],
      });
      minimalSeqDoc.backbone.interactions[0]!.fragments.push({
        id: "f-noguard",
        kind: "opt",
        label: "Optional Step",
        operands: [{ id: "op-ng", messageIds: ["m-sync"] }],
      });
      const minView = {
        ...view,
        layout: {},
      };
      const gMin = computeSequenceGeometry(minimalSeqDoc, minView);
      expect(gMin.participants[0]!.label).toBe("Shopper");
      expect(gMin.notes.some((n) => n.id === "note-top")).toBe(true);

      expect(() =>
        computeSequenceGeometry(doc, {
          ...view,
          interactionId: "missing-int",
        }),
      ).toThrow(/missing interaction/);
    });
  },
);
