import { openBundle, type ContentBundle } from "@ipab/bundle";
import { CID } from "multiformats/cid";
import {
  inspectUnixFsNode,
  listDirectoryLinks,
  readUnixFsFileBytes,
  resolvePathCid,
} from "./dag.js";
import { parseBlueprintDocument, parseCraftDocument } from "./schemas.js";
import type {
  BlueprintInspection,
  BlueprintLevelInspection,
  BundleSnapshot,
  CraftInspection,
  CraftLevelOverride,
  CraftOverallStatus,
  DagReader,
  DerivedLevelState,
  SkillAsset,
} from "./types.js";

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const MAX_TEXT_BYTES = 512 * 1024;

async function readStreamBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes = MAX_TEXT_BYTES,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          throw new Error(`Stream exceeds maximum size of ${maxBytes} bytes`);
        }
        chunks.push(chunk);
      },
    }),
    signal ? { signal } : undefined,
  );
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function makeResolveCid(reader: DagReader) {
  return (cid: CID, options: { signal?: AbortSignal }): Promise<Uint8Array> =>
    reader.readBlock(cid.toV1().toString(), options);
}

async function openSubBundle(
  reader: DagReader,
  cidText: string,
  signal?: AbortSignal,
): Promise<ContentBundle> {
  return openBundle(CID.parse(cidText), {
    resolveCid: makeResolveCid(reader),
    ...(signal ? { signal } : {}),
  });
}

function tryDecodeUtf8(bytes: Uint8Array): string | null {
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return null;
  }
}

export async function snapshotBundle(
  reader: DagReader,
  cidText: string,
  signal?: AbortSignal,
): Promise<BundleSnapshot> {
  const bundle = await openSubBundle(reader, cidText, signal);
  const filesText: Record<string, string> = {};
  for (const file of bundle.files) {
    const raw = await readStreamBytes(
      await bundle.readFile(file, signal ? { signal } : undefined),
      MAX_TEXT_BYTES,
      signal,
    );
    const decoded = tryDecodeUtf8(raw);
    if (decoded !== null) {
      filesText[file] = decoded;
    }
  }
  const entryText = filesText[bundle.manifest.entry] ?? "";
  return {
    cid: bundle.cid.toV1().toString(),
    title: bundle.manifest.title,
    description: bundle.manifest.description,
    entry: bundle.manifest.entry,
    contentType: bundle.schema.type.contentType,
    schemaCid: bundle.schema.cid.toV1().toString(),
    files: [...bundle.files],
    entryText,
    filesText,
  };
}

async function readSkillBundle(
  reader: DagReader,
  name: string,
  cidText: string,
  source: "blueprint" | "override",
  signal?: AbortSignal,
): Promise<SkillAsset> {
  const bundle = await openSubBundle(reader, cidText, signal);
  return {
    name,
    cid: bundle.cid.toV1().toString(),
    title: bundle.manifest.title,
    description: bundle.manifest.description,
    source,
  };
}

export async function inspectBlueprint(
  reader: DagReader,
  blueprintCid: string,
  signal?: AbortSignal,
): Promise<BlueprintInspection> {
  const normalizedCid = CID.parse(blueprintCid).toV1().toString();
  const bundle = await openSubBundle(reader, normalizedCid, signal);
  if (bundle.manifest.entry !== "blueprint.yaml") {
    throw new Error(
      `Blueprint entry must be "blueprint.yaml", got "${bundle.manifest.entry}"`,
    );
  }
  const entryBytes = await readStreamBytes(
    await bundle.readFile("blueprint.yaml", signal ? { signal } : undefined),
    MAX_TEXT_BYTES,
    signal,
  );
  const doc = parseBlueprintDocument(entryBytes);

  let overview: string | null = null;
  const overviewCid = await resolvePathCid(
    reader,
    normalizedCid,
    ["overview.md"],
    signal,
  );
  if (overviewCid !== null) {
    const rawOverview = await readUnixFsFileBytes(
      reader,
      overviewCid,
      MAX_TEXT_BYTES,
      signal,
    );
    overview = UTF8_DECODER.decode(rawOverview);
  }

  const levels: BlueprintLevelInspection[] = [];
  for (const level of doc.levels) {
    const levelDirCid = await resolvePathCid(
      reader,
      normalizedCid,
      ["levels", level.id],
      signal,
    );
    if (!levelDirCid) {
      throw new Error(
        `Blueprint level "${level.id}" directory is missing at levels/${level.id}`,
      );
    }

    const instructionsCid = await resolvePathCid(
      reader,
      levelDirCid,
      ["instructions.md"],
      signal,
    );
    if (!instructionsCid) {
      throw new Error(
        `Blueprint level "${level.id}" is missing required instructions.md`,
      );
    }
    const instructions = UTF8_DECODER.decode(
      await readUnixFsFileBytes(
        reader,
        instructionsCid,
        MAX_TEXT_BYTES,
        signal,
      ),
    );

    const sampleCid = await resolvePathCid(
      reader,
      levelDirCid,
      ["sample"],
      signal,
    );
    if (!sampleCid) {
      throw new Error(
        `Blueprint level "${level.id}" is missing required sample/ hardlink`,
      );
    }
    let sample: BundleSnapshot;
    try {
      sample = await snapshotBundle(reader, sampleCid, signal);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      throw new Error(
        `Blueprint level "${level.id}" has invalid sample/ bundle: ${msg}`,
        { cause },
      );
    }

    const viewerCid = await resolvePathCid(
      reader,
      levelDirCid,
      ["viewer"],
      signal,
    );
    if (!viewerCid) {
      throw new Error(
        `Blueprint level "${level.id}" is missing required viewer/ hardlink`,
      );
    }
    let viewerBundle: ContentBundle;
    try {
      viewerBundle = await openSubBundle(reader, viewerCid, signal);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      throw new Error(
        `Blueprint level "${level.id}" has invalid viewer/ bundle: ${msg}`,
        { cause },
      );
    }

    const skills: SkillAsset[] = [];
    const skillsDirCid = await resolvePathCid(
      reader,
      levelDirCid,
      ["skills"],
      signal,
    );
    if (skillsDirCid) {
      const links = await listDirectoryLinks(reader, skillsDirCid, signal);
      for (const link of links) {
        skills.push(
          await readSkillBundle(
            reader,
            link.name,
            link.cid,
            "blueprint",
            signal,
          ),
        );
      }
    }

    levels.push({
      id: level.id,
      title: level.title,
      goal: level.goal,
      instructions,
      sample,
      viewer: {
        cid: viewerBundle.cid.toV1().toString(),
        title: viewerBundle.manifest.title,
        description: viewerBundle.manifest.description,
        entry: viewerBundle.manifest.entry,
        contentType: viewerBundle.schema.type.contentType,
        schemaCid: viewerBundle.schema.cid.toV1().toString(),
      },
      skills,
    });
  }

  return {
    cid: normalizedCid,
    schemaCid: bundle.schema.cid.toV1().toString(),
    title: doc.title,
    summary: doc.summary,
    overview,
    levels,
  };
}

async function resolveLevelOverrides(
  reader: DagReader,
  craftCid: string,
  bpLevel: BlueprintLevelInspection,
  override: CraftLevelOverride | undefined,
  signal?: AbortSignal,
): Promise<{
  instructions: string;
  instructionsOverridden: boolean;
  skills: readonly SkillAsset[];
}> {
  let instructions = bpLevel.instructions;
  let instructionsOverridden = false;

  if (override?.instructions === true) {
    const overrideInstrCid = await resolvePathCid(
      reader,
      craftCid,
      ["overrides", bpLevel.id, "instructions.md"],
      signal,
    );
    if (!overrideInstrCid) {
      throw new Error(
        `Craft override for level "${bpLevel.id}" declares instructions: true, but overrides/${bpLevel.id}/instructions.md is missing`,
      );
    }
    instructions = UTF8_DECODER.decode(
      await readUnixFsFileBytes(
        reader,
        overrideInstrCid,
        MAX_TEXT_BYTES,
        signal,
      ),
    );
    instructionsOverridden = true;
  }

  const removeSet = new Set(override?.skills?.remove ?? []);
  const mergedSkills = bpLevel.skills.filter(
    (skill) => !removeSet.has(skill.name),
  );
  const existingNames = new Set(mergedSkills.map((skill) => skill.name));

  for (const addName of override?.skills?.add ?? []) {
    if (existingNames.has(addName)) {
      throw new Error(
        `Craft override for level "${bpLevel.id}" attempts to add duplicate skill "${addName}"`,
      );
    }
    const skillCid = await resolvePathCid(
      reader,
      craftCid,
      ["overrides", bpLevel.id, "skills", addName],
      signal,
    );
    if (!skillCid) {
      throw new Error(
        `Craft override for level "${bpLevel.id}" declares skill "${addName}", but overrides/${bpLevel.id}/skills/${addName} is missing`,
      );
    }
    mergedSkills.push(
      await readSkillBundle(reader, addName, skillCid, "override", signal),
    );
    existingNames.add(addName);
  }

  return {
    instructions,
    instructionsOverridden,
    skills: mergedSkills,
  };
}

export async function inspectCraft(
  reader: DagReader,
  craftCid: string,
  signal?: AbortSignal,
): Promise<CraftInspection> {
  const normalizedCid = CID.parse(craftCid).toV1().toString();
  const bundle = await openSubBundle(reader, normalizedCid, signal);
  if (bundle.manifest.entry !== "craft.yaml") {
    throw new Error(
      `Craft entry must be "craft.yaml", got "${bundle.manifest.entry}"`,
    );
  }
  const entryBytes = await readStreamBytes(
    await bundle.readFile("craft.yaml", signal ? { signal } : undefined),
    MAX_TEXT_BYTES,
    signal,
  );
  const doc = parseCraftDocument(entryBytes);

  const blueprintCid = await resolvePathCid(
    reader,
    normalizedCid,
    ["blueprint"],
    signal,
  );
  if (!blueprintCid) {
    throw new Error("Craft is missing required blueprint/ hardlink");
  }
  const blueprint = await inspectBlueprint(reader, blueprintCid, signal);

  const validLevelIds = new Set(blueprint.levels.map((level) => level.id));
  if (doc.overrides) {
    for (const overrideLevelId of Object.keys(doc.overrides)) {
      if (!validLevelIds.has(overrideLevelId)) {
        throw new Error(
          `Craft overrides references unknown blueprint level "${overrideLevelId}"`,
        );
      }
    }
  }

  const levelsDirCid = await resolvePathCid(
    reader,
    normalizedCid,
    ["levels"],
    signal,
  );
  const extraLevelDirs: string[] = [];
  if (levelsDirCid) {
    const dirLinks = await listDirectoryLinks(reader, levelsDirCid, signal);
    for (const link of dirLinks) {
      if (!validLevelIds.has(link.name)) {
        extraLevelDirs.push(link.name);
      }
    }
  }

  const derivedLevels: DerivedLevelState[] = [];
  for (let i = 0; i < blueprint.levels.length; i++) {
    const bpLevel = blueprint.levels[i]!;
    const resolvedOverride = await resolveLevelOverrides(
      reader,
      normalizedCid,
      bpLevel,
      doc.overrides?.[bpLevel.id],
      signal,
    );

    const shellCid = levelsDirCid
      ? await resolvePathCid(reader, levelsDirCid, [bpLevel.id], signal)
      : null;

    if (i === 0) {
      if (shellCid === null) {
        derivedLevels.push({
          index: 0,
          id: bpLevel.id,
          title: bpLevel.title,
          goal: bpLevel.goal,
          status: "unstarted",
          shellCid: null,
          contentCid: null,
          baseCid: null,
          expectedBaseCid: null,
          inheritedFromLevelId: null,
          inheritedViaHardlink: false,
          effectiveLevelId: null,
          content: null,
          instructions: resolvedOverride.instructions,
          instructionsOverridden: resolvedOverride.instructionsOverridden,
          skills: resolvedOverride.skills,
          sample: bpLevel.sample,
          viewer: bpLevel.viewer,
          error: null,
        });
        continue;
      }

      const contentCid = await resolvePathCid(
        reader,
        shellCid,
        ["content"],
        signal,
      );
      if (!contentCid) {
        derivedLevels.push({
          index: 0,
          id: bpLevel.id,
          title: bpLevel.title,
          goal: bpLevel.goal,
          status: "error",
          shellCid,
          contentCid: null,
          baseCid: null,
          expectedBaseCid: null,
          inheritedFromLevelId: null,
          inheritedViaHardlink: false,
          effectiveLevelId: null,
          content: null,
          instructions: resolvedOverride.instructions,
          instructionsOverridden: resolvedOverride.instructionsOverridden,
          skills: resolvedOverride.skills,
          sample: bpLevel.sample,
          viewer: bpLevel.viewer,
          error: `Level 0 ("${bpLevel.id}") shell exists but is missing content/`,
        });
        continue;
      }

      try {
        const content = await snapshotBundle(reader, contentCid, signal);
        derivedLevels.push({
          index: 0,
          id: bpLevel.id,
          title: bpLevel.title,
          goal: bpLevel.goal,
          status: "synced",
          shellCid,
          contentCid,
          baseCid: null,
          expectedBaseCid: null,
          inheritedFromLevelId: null,
          inheritedViaHardlink: false,
          effectiveLevelId: bpLevel.id,
          content,
          instructions: resolvedOverride.instructions,
          instructionsOverridden: resolvedOverride.instructionsOverridden,
          skills: resolvedOverride.skills,
          sample: bpLevel.sample,
          viewer: bpLevel.viewer,
          error: null,
        });
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : String(cause);
        derivedLevels.push({
          index: 0,
          id: bpLevel.id,
          title: bpLevel.title,
          goal: bpLevel.goal,
          status: "error",
          shellCid,
          contentCid,
          baseCid: null,
          expectedBaseCid: null,
          inheritedFromLevelId: null,
          inheritedViaHardlink: false,
          effectiveLevelId: null,
          content: null,
          instructions: resolvedOverride.instructions,
          instructionsOverridden: resolvedOverride.instructionsOverridden,
          skills: resolvedOverride.skills,
          sample: bpLevel.sample,
          viewer: bpLevel.viewer,
          error: `Level 0 ("${bpLevel.id}") content/ is unreadable or invalid: ${msg}`,
        });
      }
      continue;
    }

    // Level i >= 1
    const prev = derivedLevels[i - 1]!;
    const inheritedViaHardlink =
      shellCid !== null && prev.shellCid !== null && shellCid === prev.shellCid;

    if (shellCid === null || inheritedViaHardlink) {
      const canInherit = prev.effectiveLevelId !== null;
      derivedLevels.push({
        index: i,
        id: bpLevel.id,
        title: bpLevel.title,
        goal: bpLevel.goal,
        status: canInherit ? "inheriting" : "unreached",
        shellCid: inheritedViaHardlink ? shellCid : null,
        contentCid: null,
        baseCid: null,
        expectedBaseCid: prev.shellCid,
        inheritedFromLevelId: canInherit ? prev.effectiveLevelId : null,
        inheritedViaHardlink,
        effectiveLevelId: canInherit ? prev.effectiveLevelId : null,
        content: null,
        instructions: resolvedOverride.instructions,
        instructionsOverridden: resolvedOverride.instructionsOverridden,
        skills: resolvedOverride.skills,
        sample: bpLevel.sample,
        viewer: bpLevel.viewer,
        error: null,
      });
      continue;
    }

    const contentCid = await resolvePathCid(
      reader,
      shellCid,
      ["content"],
      signal,
    );
    const baseCid = await resolvePathCid(reader, shellCid, ["base"], signal);
    if (!contentCid || !baseCid) {
      const missing = [
        !contentCid ? "content/" : null,
        !baseCid ? "base/" : null,
      ]
        .filter((item): item is string => item !== null)
        .join(" and ");
      derivedLevels.push({
        index: i,
        id: bpLevel.id,
        title: bpLevel.title,
        goal: bpLevel.goal,
        status: "error",
        shellCid,
        contentCid,
        baseCid,
        expectedBaseCid: prev.shellCid,
        inheritedFromLevelId: null,
        inheritedViaHardlink: false,
        effectiveLevelId: null,
        content: null,
        instructions: resolvedOverride.instructions,
        instructionsOverridden: resolvedOverride.instructionsOverridden,
        skills: resolvedOverride.skills,
        sample: bpLevel.sample,
        viewer: bpLevel.viewer,
        error: `Level "${bpLevel.id}" shell is missing required ${missing}`,
      });
      continue;
    }

    try {
      await inspectUnixFsNode(reader, baseCid, signal);
      const content = await snapshotBundle(reader, contentCid, signal);
      const isSynced = prev.shellCid !== null && baseCid === prev.shellCid;
      derivedLevels.push({
        index: i,
        id: bpLevel.id,
        title: bpLevel.title,
        goal: bpLevel.goal,
        status: isSynced ? "synced" : "stale",
        shellCid,
        contentCid,
        baseCid,
        expectedBaseCid: prev.shellCid,
        inheritedFromLevelId: null,
        inheritedViaHardlink: false,
        effectiveLevelId: bpLevel.id,
        content,
        instructions: resolvedOverride.instructions,
        instructionsOverridden: resolvedOverride.instructionsOverridden,
        skills: resolvedOverride.skills,
        sample: bpLevel.sample,
        viewer: bpLevel.viewer,
        error: null,
      });
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      derivedLevels.push({
        index: i,
        id: bpLevel.id,
        title: bpLevel.title,
        goal: bpLevel.goal,
        status: "error",
        shellCid,
        contentCid,
        baseCid,
        expectedBaseCid: prev.shellCid,
        inheritedFromLevelId: null,
        inheritedViaHardlink: false,
        effectiveLevelId: null,
        content: null,
        instructions: resolvedOverride.instructions,
        instructionsOverridden: resolvedOverride.instructionsOverridden,
        skills: resolvedOverride.skills,
        sample: bpLevel.sample,
        viewer: bpLevel.viewer,
        error: `Level "${bpLevel.id}" shell is unreadable or invalid: ${msg}`,
      });
    }
  }

  const firstUnsynced = derivedLevels.find(
    (level) => level.status !== "synced",
  );
  const nextFocusLevelId = firstUnsynced ? firstUnsynced.id : null;
  let overallStatus: CraftOverallStatus;
  if (derivedLevels.some((level) => level.status === "error")) {
    overallStatus = "error";
  } else if (nextFocusLevelId === null) {
    overallStatus = "all-synced";
  } else {
    overallStatus = "in-progress";
  }

  return {
    cid: normalizedCid,
    schemaCid: bundle.schema.cid.toV1().toString(),
    title: doc.title,
    summary: doc.summary,
    blueprint,
    levels: derivedLevels,
    nextFocusLevelId,
    overallStatus,
    extraLevelDirs,
  };
}
