import { describe, expect, it } from "vitest";
import {
  hashDeliverableContent,
  shortHash,
  validateDeliverableContent,
} from "../src/shared/model.js";
import { reduceTowerState } from "../src/shared/reducer.js";
import {
  createSlidesTowerDemo,
  createSlidesTowerReevalDemo,
} from "../src/shared/samples.js";

describe("Tower State Reducing", { tags: ["unit"] }, () => {
  it("reduces the baseline Slides demo with L1/L2 consensus and L3 awaiting Director", () => {
    const model = createSlidesTowerDemo();
    const reduced = reduceTowerState(model);

    expect(reduced.totalCount).toBe(3);
    expect(reduced.consensusCount).toBe(2);
    expect(reduced.reevaluationCount).toBe(0);
    expect(reduced.orphanedDeliverables).toHaveLength(0);
    expect(reduced.layers[0]?.status).toBe("consensus");
    expect(reduced.layers[1]?.status).toBe("consensus");
    expect(reduced.layers[2]?.status).toBe("awaiting_consensus");
    expect(reduced.layers[2]?.achievedLevel).toBe("supervisor");
    expect(reduced.nextAction.layerId).toBe("deck-slides");
  });

  it("reduces cascading re-evaluation signals on lower base change and prompt change", () => {
    const model = createSlidesTowerReevalDemo();
    const reduced = reduceTowerState(model);

    expect(reduced.consensusCount).toBe(1);
    expect(reduced.reevaluationCount).toBe(2);
    expect(reduced.layers[0]?.status).toBe("consensus");

    const l2 = reduced.layers[1]!;
    expect(l2.status).toBe("needs_reevaluation");
    expect(l2.signals.map((s) => s.code)).toContain("base_changed");
    expect(l2.evaluation?.recommendation).toBe("reconfirm");

    const l3 = reduced.layers[2]!;
    expect(l3.status).toBe("needs_reevaluation");
    expect(l3.signals.map((s) => s.code)).toEqual(
      expect.arrayContaining(["prompt_changed", "base_changed"]),
    );
    expect(l3.promptDiff?.previous).not.toBe(l3.promptDiff?.current);
    expect(l3.evaluation?.recommendation).toBe("revise");
  });

  it("handles missing content, invalid slides/json, level elevation, and orphaned deliverables", () => {
    const model = createSlidesTowerDemo();
    // Delete L2 from blueprint while keeping its deliverable -> orphaned
    const removedLayer = model.blueprint.layers.splice(1, 1)[0]!;
    // Raise L1 consensus level to stakeholder -> awaiting_consensus without losing validity
    model.blueprint.layers[0]!.consensusLevel = "stakeholder";
    // Corrupt L3 slides JSON -> invalid
    model.deliverables["deck-slides"]!.content = "{not valid json";
    // Add a new L4 without content -> missing
    model.blueprint.layers.push({
      id: "speaker-script",
      name: "演讲逐字稿",
      deliverableType: "text",
      prompt: "基于 Slides 撰写逐字稿。",
      consensusLevel: "supervisor",
    });

    const reduced = reduceTowerState(model);
    expect(reduced.orphanedDeliverables.map((o) => o.layerId)).toEqual([
      removedLayer.id,
    ]);
    expect(reduced.layers[0]?.status).toBe("awaiting_consensus");
    expect(reduced.layers[0]?.confirmActionLabel).toBe("代理确认");
    expect(reduced.layers[1]?.status).toBe("invalid");
    expect(reduced.layers[1]?.signals[0]?.code).toBe("type_mismatch");
    expect(reduced.layers[2]?.status).toBe("missing");
    expect(reduced.layers[2]?.canConfirmConsensus).toBe(false);
  });

  it("validates deliverable types and hashes consistently", () => {
    const model = createSlidesTowerDemo();
    const d3 = model.deliverables["deck-slides"]!;
    expect(validateDeliverableContent(d3, "slides").valid).toBe(true);
    expect(validateDeliverableContent(d3, "markdown").valid).toBe(false);
    expect(
      validateDeliverableContent(
        { deliverableType: "json", content: '{"ok":true}' },
        "json",
      ).valid,
    ).toBe(true);
    expect(
      validateDeliverableContent(
        { deliverableType: "json", content: "bad" },
        "json",
      ).valid,
    ).toBe(false);
    expect(
      validateDeliverableContent(
        { deliverableType: "text", content: "   " },
        "text",
      ).valid,
    ).toBe(false);
    expect(shortHash(hashDeliverableContent(d3))).toHaveLength(8);
  });

  it("reduces removed_lower, missing_lower, and content_changed signals accurately", () => {
    const model = createSlidesTowerDemo();
    // Remove L1 while L2 still references L1 in baseSnapshots -> removed_lower
    model.blueprint.layers.splice(0, 1);
    const afterRemove = reduceTowerState(model);
    expect(
      afterRemove.layers[0]?.baseLinks.some(
        (link) => link.status === "removed_lower",
      ),
    ).toBe(true);
    expect(afterRemove.layers[0]?.signals.map((s) => s.code)).toContain(
      "base_changed",
    );

    // Clear L1 content while keeping L1 in blueprint -> missing_lower on L2
    const model2 = createSlidesTowerDemo();
    model2.deliverables["idea-brief"]!.content = "   ";
    const afterEmptyLower = reduceTowerState(model2);
    expect(afterEmptyLower.layers[0]?.status).toBe("missing");
    expect(
      afterEmptyLower.layers[1]?.baseLinks.some(
        (link) => link.status === "missing_lower",
      ),
    ).toBe(true);

    // Update L1 content after consensus -> content_changed on L1
    const model3 = createSlidesTowerDemo();
    model3.deliverables["idea-brief"]!.content = "# 新定位\n内容已变化。";
    const afterContentChange = reduceTowerState(model3);
    expect(afterContentChange.layers[0]?.status).toBe("awaiting_consensus");
    expect(afterContentChange.layers[0]?.signals.map((s) => s.code)).toContain(
      "content_changed",
    );

    // Stakeholder layer needing re-evaluation gets proxy reconfirm label
    const model4 = createSlidesTowerReevalDemo();
    model4.blueprint.layers[1]!.consensusLevel = "stakeholder";
    const afterStakeholderReeval = reduceTowerState(model4);
    expect(afterStakeholderReeval.layers[1]?.confirmActionLabel).toBe(
      "代理重确认",
    );

    // Schema-invalid slides JSON & empty markdown validation branches
    expect(
      validateDeliverableContent(
        { deliverableType: "slides", content: '{"title":"缺slides"}' },
        "slides",
      ).valid,
    ).toBe(false);
    expect(
      validateDeliverableContent(
        { deliverableType: "markdown", content: "   " },
        "markdown",
      ).valid,
    ).toBe(false);
    expect(
      validateDeliverableContent(
        { deliverableType: "json", content: "   " },
        "json",
      ).valid,
    ).toBe(false);
    expect(
      validateDeliverableContent(
        { deliverableType: "slides", content: "   " },
        "slides",
      ).valid,
    ).toBe(false);
    expect(
      validateDeliverableContent(
        { deliverableType: "text", content: "hello" },
        "text",
      ).valid,
    ).toBe(true);
  });
});
