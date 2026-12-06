import type React from "react";

export interface DagReader {
  readBlock(
    cid: string,
    options?: { signal?: AbortSignal },
  ): Promise<Uint8Array>;
}

export interface BlueprintLevelSpec {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
}

export interface BlueprintDocument {
  readonly title: string;
  readonly summary: string;
  readonly levels: readonly BlueprintLevelSpec[];
}

export interface CraftSkillOverride {
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
}

export interface CraftLevelOverride {
  readonly instructions?: boolean;
  readonly skills?: CraftSkillOverride;
}

export interface CraftDocument {
  readonly title: string;
  readonly summary: string;
  readonly overrides?: Readonly<Record<string, CraftLevelOverride>>;
}

export interface BundleSnapshot {
  readonly cid: string;
  readonly title: string;
  readonly description: string;
  readonly entry: string;
  readonly contentType: string;
  readonly schemaCid: string;
  readonly files: readonly string[];
  readonly entryText: string;
  readonly filesText: Readonly<Record<string, string>>;
}

export interface SkillAsset {
  readonly name: string;
  readonly cid: string;
  readonly title: string;
  readonly description: string;
  readonly source: "blueprint" | "override";
}

export interface BlueprintLevelInspection {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly instructions: string;
  readonly sample: BundleSnapshot;
  readonly viewer: {
    readonly cid: string;
    readonly title: string;
    readonly description: string;
    readonly entry: string;
    readonly contentType: string;
    readonly schemaCid: string;
  };
  readonly skills: readonly SkillAsset[];
}

export interface BlueprintInspection {
  readonly cid: string;
  readonly schemaCid: string;
  readonly title: string;
  readonly summary: string;
  readonly overview: string | null;
  readonly levels: readonly BlueprintLevelInspection[];
}

export type LevelStatus =
  "unstarted" | "unreached" | "inheriting" | "stale" | "synced" | "error";

export interface DerivedLevelState {
  readonly index: number;
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly status: LevelStatus;
  readonly shellCid: string | null;
  readonly contentCid: string | null;
  readonly baseCid: string | null;
  readonly expectedBaseCid: string | null;
  readonly inheritedFromLevelId: string | null;
  readonly inheritedViaHardlink: boolean;
  readonly effectiveLevelId: string | null;
  readonly content: BundleSnapshot | null;
  readonly instructions: string;
  readonly instructionsOverridden: boolean;
  readonly skills: readonly SkillAsset[];
  readonly sample: BundleSnapshot;
  readonly viewer: BlueprintLevelInspection["viewer"];
  readonly error: string | null;
}

export type CraftOverallStatus = "all-synced" | "in-progress" | "error";

export interface CraftInspection {
  readonly cid: string;
  readonly schemaCid: string;
  readonly title: string;
  readonly summary: string;
  readonly blueprint: BlueprintInspection;
  readonly levels: readonly DerivedLevelState[];
  readonly nextFocusLevelId: string | null;
  readonly overallStatus: CraftOverallStatus;
  readonly extraLevelDirs: readonly string[];
}

export interface ViewerHostDeps {
  readonly React: typeof React;
  readonly createElement: typeof React.createElement;
  readonly Fragment: typeof React.Fragment;
}

export interface CraftViewerBundleView {
  readonly cid: string;
  readonly title: string;
  readonly description: string;
  readonly entry: string;
  readonly contentType: string;
  readonly files: readonly string[];
}

export interface CraftViewerProps {
  readonly bundle: CraftViewerBundleView;
  readonly entryText: string;
  readonly filesText: Readonly<Record<string, string>>;
  readonly mode: "content" | "sample";
  readonly level: BlueprintLevelSpec;
}

export type CraftViewerFactory = (
  deps: ViewerHostDeps,
) => React.ComponentType<CraftViewerProps>;
