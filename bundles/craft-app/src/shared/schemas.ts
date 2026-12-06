import {
  inspectSchema,
  parseData,
  validateSchemaValue,
  type BundleType,
} from "@ipab/bundle";
import blueprintTypeJson from "../../schemas/blueprint.json" with { type: "json" };
import craftTypeJson from "../../schemas/craft.json" with { type: "json" };
import type {
  BlueprintDocument,
  BlueprintLevelSpec,
  CraftDocument,
  CraftLevelOverride,
} from "./types.js";

export const BLUEPRINT_BUNDLE_TYPE: BundleType = blueprintTypeJson;
export const CRAFT_BUNDLE_TYPE: BundleType = craftTypeJson;

const blueprintDefinitions = inspectSchema(BLUEPRINT_BUNDLE_TYPE.schema);
const craftDefinitions = inspectSchema(CRAFT_BUNDLE_TYPE.schema);

function validateAgainst(
  definitions: ReturnType<typeof inspectSchema>,
  value: unknown,
): void {
  let steps = 0;
  validateSchemaValue(definitions, value, {
    depth: 64,
    charge() {
      if (++steps > 100_000)
        throw new Error("Schema validation budget exceeded");
    },
  });
}

export function parseBlueprintDocument(bytes: Uint8Array): BlueprintDocument {
  const parsed = parseData(bytes, "application/yaml");
  validateAgainst(blueprintDefinitions, parsed);
  const doc = parsed as {
    title: string;
    summary: string;
    levels: { id: string; title: string; goal: string }[];
  };
  const seen = new Set<string>();
  const levels: BlueprintLevelSpec[] = [];
  for (const item of doc.levels) {
    if (seen.has(item.id)) {
      throw new Error(`Duplicate level id in blueprint.yaml: ${item.id}`);
    }
    seen.add(item.id);
    levels.push({
      id: item.id,
      title: item.title,
      goal: item.goal,
    });
  }
  return {
    title: doc.title,
    summary: doc.summary,
    levels,
  };
}

export function parseCraftDocument(bytes: Uint8Array): CraftDocument {
  const parsed = parseData(bytes, "application/yaml");
  validateAgainst(craftDefinitions, parsed);
  const doc = parsed as {
    title: string;
    summary: string;
    overrides?: Record<
      string,
      {
        instructions?: boolean;
        skills?: { add?: string[]; remove?: string[] };
      }
    >;
  };
  let overrides: Record<string, CraftLevelOverride> | undefined;
  if (doc.overrides !== undefined) {
    overrides = {};
    for (const [levelId, rawOverride] of Object.entries(doc.overrides)) {
      const skills =
        rawOverride.skills !== undefined
          ? {
              ...(rawOverride.skills.add !== undefined
                ? { add: [...rawOverride.skills.add] }
                : {}),
              ...(rawOverride.skills.remove !== undefined
                ? { remove: [...rawOverride.skills.remove] }
                : {}),
            }
          : undefined;
      overrides[levelId] = {
        ...(rawOverride.instructions !== undefined
          ? { instructions: rawOverride.instructions }
          : {}),
        ...(skills !== undefined ? { skills } : {}),
      };
    }
  }
  return {
    title: doc.title,
    summary: doc.summary,
    ...(overrides !== undefined ? { overrides } : {}),
  };
}
