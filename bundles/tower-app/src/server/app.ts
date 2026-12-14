import { randomUUID } from "node:crypto";
import { defineEditor, type CallToolResult } from "@ipab/open-sdk/editor";
import { z } from "zod";
import {
  blueprintLayerSchema,
  consensusLevelSchema,
  deliverableTypeSchema,
  focusStateSchema,
  hashDeliverableContent,
  hashLayerPrompt,
  hashTowerModel,
  layerIdSchema,
  towerModelSchema,
  validateDeliverableContent,
  type TowerModel,
} from "../shared/model.js";
import {
  currentLowerBaseSnapshots,
  reduceTowerState,
} from "../shared/reducer.js";
import { towerCodec } from "./format.js";

export { supportedTypes } from "@ipab/open-sdk/editor";

export const TOWER_VIEW_URI = "ui://ipab-tower/workbench" as const;

const emptyInput = z.object({}).strict();

function assertHash(
  model: Readonly<TowerModel>,
  expectedModelHash: string,
): void {
  const actual = hashTowerModel(model);
  if (actual !== expectedModelHash) {
    throw new Error(
      "Tower state conflict: another actor updated the tower. Reload before applying changes.",
    );
  }
}

function findLayerIndex(model: Readonly<TowerModel>, layerId: string): number {
  const index = model.blueprint.layers.findIndex(
    (layer) => layer.id === layerId,
  );
  if (index < 0) {
    throw new Error(`Layer not found in active blueprint: ${layerId}`);
  }
  return index;
}

export function buildTowerSnapshot(model: Readonly<TowerModel>) {
  return {
    hash: hashTowerModel(model),
    project: model.project,
    blueprint: model.blueprint,
    deliverables: model.deliverables,
    reduced: reduceTowerState(model),
  };
}

function okResult(structuredContent: Record<string, unknown>): CallToolResult {
  return {
    content: [],
    structuredContent,
  };
}

function snapshotResult(model: Readonly<TowerModel>): CallToolResult {
  return okResult(buildTowerSnapshot(model));
}

export const readLayerInputSchema = z
  .object({
    layerId: layerIdSchema,
  })
  .strict();

export const putDeliverableInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    deliverableType: deliverableTypeSchema,
    title: z.string().min(1).max(200),
    content: z.string().max(500_000),
    updatedBy: z
      .enum(["director", "supervisor", "worker"])
      .default("supervisor"),
    baseRefs: z.record(z.string(), z.string()).optional(),
  })
  .strict();

export const recordSupervisorAcceptanceInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    note: z.string().max(2000).optional(),
  })
  .strict();

export const confirmConsensusInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    level: consensusLevelSchema.optional(),
    note: z.string().max(2000).optional(),
    resolveOpenFeedback: z.boolean().default(true),
  })
  .strict();

export const submitReevaluationInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    recommendation: z.enum(["reconfirm", "revise"]),
    summary: z.string().min(1).max(4000),
  })
  .strict();

export const updateBlueprintInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    layers: z
      .array(blueprintLayerSchema)
      .min(1)
      .max(20)
      .refine(
        (layers) =>
          new Set(layers.map((layer) => layer.id)).size === layers.length,
        "Blueprint layer ids must be unique.",
      ),
    actor: z.enum(["director", "supervisor_authorized"]).default("director"),
    changeSummary: z.string().min(1).max(1000),
  })
  .strict();

export const addFeedbackInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    layerId: layerIdSchema,
    message: z.string().min(1).max(4000),
    slideIndex: z.number().int().nonnegative().optional(),
  })
  .strict();

export const resolveFeedbackInputSchema = z
  .object({
    expectedModelHash: z.string().min(1),
    feedbackId: z.string().min(1),
  })
  .strict();

export const setFocusInputSchema = z
  .object({
    focus: focusStateSchema,
  })
  .strict();

export const towerEditor = defineEditor({
  name: "ipab-tower-of-consensus",
  version: "1.0.0",
  model: towerModelSchema,
  codecs: [towerCodec],
  queries: {
    read_tower: {
      description:
        "Read the complete Tower Project state including Blueprint, Deliverables, State Reducing progress, re-evaluation signals, orphaned deliverables, and Director focus context.",
      input: emptyInput,
      viewUri: TOWER_VIEW_URI,
      execute: (model) => snapshotResult(model),
    },
    read_layer: {
      description:
        "Read one layer's blueprint rule, deliverable content, reduced status, prompt diff, base links, Supervisor evaluation, and open Director feedback.",
      input: readLayerInputSchema,
      execute: (model, input) => {
        const reduced = reduceTowerState(model);
        const reducedLayer = reduced.layers.find(
          (item) => item.layerId === input.layerId,
        );
        if (!reducedLayer) {
          const orphan = reduced.orphanedDeliverables.find(
            (item) => item.layerId === input.layerId,
          );
          if (orphan) {
            return okResult({
              hash: hashTowerModel(model),
              orphaned: true,
              deliverable: orphan.deliverable,
            });
          }
          throw new Error(`Unknown layerId: ${input.layerId}`);
        }
        return okResult({
          hash: hashTowerModel(model),
          orphaned: false,
          layer: reducedLayer.layer,
          deliverable: model.deliverables[input.layerId] ?? null,
          reduced: reducedLayer,
          focus: model.project.state.focus ?? null,
        });
      },
    },
    get_focus_context: {
      description:
        "Inspect what the Director is currently viewing in the workbench (active layer, pane, focusMode, and active slide when viewing a Slides deck).",
      input: emptyInput,
      execute: (model) => {
        const reduced = reduceTowerState(model);
        const focus = model.project.state.focus ?? {
          layerId: model.blueprint.layers[0]?.id,
          pane: "deliverable" as const,
          focusMode: false,
        };
        const activeLayer = reduced.layers.find(
          (item) => item.layerId === focus.layerId,
        );
        const deliverable = focus.layerId
          ? model.deliverables[focus.layerId]
          : undefined;
        let activeSlide: unknown = null;
        if (
          deliverable &&
          deliverable.deliverableType === "slides" &&
          focus.slideIndex !== undefined
        ) {
          const check = validateDeliverableContent(deliverable, "slides");
          if (check.valid && check.parsedSlides) {
            activeSlide = check.parsedSlides.slides[focus.slideIndex] ?? null;
          }
        }
        return okResult({
          hash: hashTowerModel(model),
          focus,
          activeLayer: activeLayer ?? null,
          activeSlide,
          nextAction: reduced.nextAction,
        });
      },
    },
  },
  operators: {
    put_deliverable: {
      description:
        "Write or replace a layer's deliverable content. Automatically snapshots current lower-layer base hashes unless baseRefs is provided. Requires current expectedModelHash from read_tower.",
      input: putDeliverableInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        const layerIndex = findLayerIndex(next, input.layerId);
        const baseRefs =
          input.baseRefs ?? currentLowerBaseSnapshots(next, layerIndex);
        next.deliverables[input.layerId] = {
          kind: "tower-deliverable",
          version: 1,
          layerId: input.layerId,
          deliverableType: input.deliverableType,
          title: input.title,
          content: input.content,
          baseRefs,
          updatedAt: new Date().toISOString(),
          updatedBy: input.updatedBy,
        };
        delete next.project.state.evaluations[input.layerId];
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    record_supervisor_acceptance: {
      description:
        "Record Supervisor-level acceptance after verifying a layer's deliverable against its Prompt and lower-layer bases. Moves Supervisor-level layers to consensus and higher-level layers to awaiting_consensus.",
      input: recordSupervisorAcceptanceInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        const layerIndex = findLayerIndex(next, input.layerId);
        const layer = next.blueprint.layers[layerIndex]!;
        const deliverable = next.deliverables[layer.id];
        if (!deliverable || !deliverable.content.trim()) {
          throw new Error(
            "Cannot accept an empty layer without a deliverable.",
          );
        }
        const validation = validateDeliverableContent(
          deliverable,
          layer.deliverableType,
        );
        if (!validation.valid) {
          throw new Error(
            `Cannot accept invalid deliverable: ${validation.error ?? "type mismatch"}`,
          );
        }
        const baseSnapshots = currentLowerBaseSnapshots(next, layerIndex);
        deliverable.baseRefs = baseSnapshots;
        next.project.state.consensus[layer.id] = {
          achievedLevel: "supervisor",
          deliverableHash: hashDeliverableContent(deliverable),
          promptHash: hashLayerPrompt(layer),
          promptSnapshot: layer.prompt,
          baseSnapshots,
          confirmedAt: new Date().toISOString(),
          confirmedBy: "supervisor",
          ...(input.note ? { note: input.note } : {}),
        };
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    confirm_consensus: {
      description:
        "CONTROL PLANE — Confirm or re-confirm Director or Stakeholder (proxy) consensus on a valid layer. DISCIPLINE: Only call when the Director explicitly instructs or approves confirming this layer.",
      input: confirmConsensusInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        const layerIndex = findLayerIndex(next, input.layerId);
        const layer = next.blueprint.layers[layerIndex]!;
        const deliverable = next.deliverables[layer.id];
        if (!deliverable || !deliverable.content.trim()) {
          throw new Error(
            "Cannot confirm consensus for a layer without content.",
          );
        }
        const validation = validateDeliverableContent(
          deliverable,
          layer.deliverableType,
        );
        if (!validation.valid) {
          throw new Error(
            `Cannot confirm consensus: ${validation.error ?? "type mismatch"}`,
          );
        }
        const achievedLevel = input.level ?? layer.consensusLevel;
        const confirmedBy =
          achievedLevel === "stakeholder"
            ? "director_proxy_stakeholder"
            : achievedLevel === "supervisor"
              ? "supervisor"
              : "director";
        const baseSnapshots = currentLowerBaseSnapshots(next, layerIndex);
        deliverable.baseRefs = baseSnapshots;
        const now = new Date().toISOString();
        next.project.state.consensus[layer.id] = {
          achievedLevel,
          deliverableHash: hashDeliverableContent(deliverable),
          promptHash: hashLayerPrompt(layer),
          promptSnapshot: layer.prompt,
          baseSnapshots,
          confirmedAt: now,
          confirmedBy,
          ...(input.note ? { note: input.note } : {}),
        };
        delete next.project.state.evaluations[layer.id];
        if (input.resolveOpenFeedback) {
          for (const item of next.project.state.feedback) {
            if (item.layerId === layer.id && !item.resolved) {
              item.resolved = true;
              item.resolvedAt = now;
            }
          }
        }
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    submit_reevaluation: {
      description:
        "Submit Supervisor's re-evaluation assessment (reconfirm or revise) when a layer has prompt_changed or base_changed signals, helping the Director decide whether to reconfirm or request a revision.",
      input: submitReevaluationInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        const layerIndex = findLayerIndex(next, input.layerId);
        const layer = next.blueprint.layers[layerIndex]!;
        const deliverable = next.deliverables[layer.id];
        if (!deliverable || !deliverable.content.trim()) {
          throw new Error(
            "Cannot evaluate a layer with no existing deliverable.",
          );
        }
        next.project.state.evaluations[layer.id] = {
          recommendation: input.recommendation,
          summary: input.summary,
          evaluatedAt: new Date().toISOString(),
          deliverableHash: hashDeliverableContent(deliverable),
          promptHash: hashLayerPrompt(layer),
        };
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    update_blueprint: {
      description:
        "CONTROL PLANE — Modify the Tower Blueprint (add/remove/reorder layers, edit Prompts, deliverableType, or consensusLevel). DISCIPLINE: Supervisor MUST NOT call this autonomously without explicit Director authorization; pass actor='supervisor_authorized' when acting on Director's instruction.",
      input: updateBlueprintInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        if (input.title !== undefined) {
          next.blueprint.title = input.title;
        }
        if (input.description !== undefined) {
          next.blueprint.description = input.description;
        }
        next.blueprint.layers = input.layers;
        next.project.state.lastBlueprintChange = {
          actor: input.actor,
          summary: input.changeSummary,
          at: new Date().toISOString(),
        };
        const activeIds = new Set(input.layers.map((layer) => layer.id));
        if (
          next.project.state.focus?.layerId &&
          !activeIds.has(next.project.state.focus.layerId)
        ) {
          next.project.state.focus.layerId = input.layers[0]?.id;
        }
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    add_feedback: {
      description:
        "Add a Director revision comment on a layer (optionally referencing a 0-based slideIndex).",
      input: addFeedbackInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        findLayerIndex(next, input.layerId);
        next.project.state.feedback.push({
          id: randomUUID(),
          layerId: input.layerId,
          message: input.message.trim(),
          ...(input.slideIndex !== undefined
            ? { slideIndex: input.slideIndex }
            : {}),
          createdAt: new Date().toISOString(),
          resolved: false,
        });
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    resolve_feedback: {
      description:
        "Mark a Director revision feedback item as resolved after addressing it.",
      input: resolveFeedbackInputSchema,
      apply(prev, input) {
        assertHash(prev, input.expectedModelHash);
        const next = structuredClone(prev);
        const target = next.project.state.feedback.find(
          (item) => item.id === input.feedbackId,
        );
        if (!target) {
          throw new Error(`Feedback not found: ${input.feedbackId}`);
        }
        target.resolved = true;
        target.resolvedAt = new Date().toISOString();
        return {
          model: next,
          result: snapshotResult(next),
        };
      },
    },
    set_focus: {
      description:
        "Update the shared workbench focus state (layerId, pane, focusMode, slideIndex).",
      input: setFocusInputSchema,
      apply(prev, input) {
        const next = structuredClone(prev);
        next.project.state.focus = input.focus;
        return {
          model: next,
          result: okResult({
            hash: hashTowerModel(next),
            focus: next.project.state.focus,
          }),
        };
      },
    },
  },
  views: [
    {
      name: "workbench",
      resourceUri: TOWER_VIEW_URI,
      description:
        "Tower of Consensus Director Workbench (Inverted Spine, Deliverable/Rule Inspector, Slides Stage, Focus Mode)",
      entry: "resources/mcp/index.html",
    },
  ],
});
