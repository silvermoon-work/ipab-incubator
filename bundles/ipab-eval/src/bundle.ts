import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseBundleManifest, parseBundleType } from "@ipab/bundle";
import type { z } from "zod";
import { computeBundleCidFromFiles } from "./cid.js";
import { EvalError, EXIT_USAGE } from "./errors.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  CompareManifestSchema,
  GraderManifestSchema,
  ImageManifestSchema,
  OverlayManifestSchema,
  RunManifestSchema,
  ScenarioManifestSchema,
  ScoreManifestSchema,
  type BundleKind,
  type CompareManifest,
  type GraderManifest,
  type ImageManifest,
  type OverlayManifest,
  type RunManifest,
  type ScenarioManifest,
  type ScoreManifest,
} from "./types.js";

const IGNORED_NAMES = new Set([".git", ".DS_Store"]);

export interface LoadedBundle<T> {
  kind: BundleKind;
  dir: string;
  cid: string;
  title: string;
  entry: string;
  data: T;
  files: ReadonlyMap<string, Uint8Array>;
}

export async function readSafeDirectoryFiles(
  rootDir: string,
): Promise<Map<string, Uint8Array>> {
  const absRoot = resolve(rootDir);
  let rootStat;
  try {
    rootStat = await lstat(absRoot);
  } catch {
    throw new EvalError(
      "BUNDLE_NOT_FOUND",
      `Bundle directory does not exist: ${rootDir}`,
      EXIT_USAGE,
    );
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new EvalError(
      "BUNDLE_INVALID_ROOT",
      `Bundle path must be a real directory (symlinks are rejected): ${rootDir}`,
      EXIT_USAGE,
    );
  }

  const files = new Map<string, Uint8Array>();

  async function walk(relDir: string): Promise<void> {
    const fullDir = relDir ? join(absRoot, relDir) : absRoot;
    const entries = await readdir(fullDir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      if (
        entry.name === "." ||
        entry.name === ".." ||
        entry.name.includes("/") ||
        entry.name.includes("\\")
      ) {
        throw new EvalError(
          "BUNDLE_UNSAFE_PATH",
          `Unsafe path segment in bundle: ${entry.name}`,
          EXIT_USAGE,
        );
      }
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const fullPath = join(fullDir, entry.name);
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink()) {
        throw new EvalError(
          "BUNDLE_SYMLINK_REJECTED",
          `Symlinks are forbidden inside bundles: ${relPath}`,
          EXIT_USAGE,
        );
      }
      if (stat.isDirectory()) {
        await walk(relPath);
      } else if (stat.isFile()) {
        files.set(relPath, new Uint8Array(await readFile(fullPath)));
      } else {
        throw new EvalError(
          "BUNDLE_SPECIAL_FILE",
          `Unsupported special file inside bundle: ${relPath}`,
          EXIT_USAGE,
        );
      }
    }
  }

  await walk("");
  return files;
}

function getSchemaForKind(kind: BundleKind): z.ZodType | null {
  switch (kind) {
    case "image":
      return ImageManifestSchema;
    case "overlay":
      return OverlayManifestSchema;
    case "scenario":
      return ScenarioManifestSchema;
    case "grader":
      return GraderManifestSchema;
    case "run":
      return RunManifestSchema;
    case "score":
      return ScoreManifestSchema;
    case "compare":
      return CompareManifestSchema;
  }
}

export async function loadBundle(
  dir: string,
  expectedKind: "image",
): Promise<LoadedBundle<ImageManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: "overlay",
): Promise<LoadedBundle<OverlayManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: "scenario",
): Promise<LoadedBundle<ScenarioManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: "grader",
): Promise<LoadedBundle<GraderManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: "run",
): Promise<LoadedBundle<RunManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: "score",
): Promise<LoadedBundle<ScoreManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: "compare",
): Promise<LoadedBundle<CompareManifest>>;
export async function loadBundle(
  dir: string,
  expectedKind: BundleKind,
): Promise<LoadedBundle<unknown>> {
  const absDir = resolve(dir);
  const files = await readSafeDirectoryFiles(absDir);
  const manifestBytes = files.get(".bundle.yaml");
  if (!manifestBytes) {
    throw new EvalError(
      "BUNDLE_MISSING_MANIFEST",
      `Missing .bundle.yaml in ${expectedKind} bundle: ${dir}`,
      EXIT_USAGE,
    );
  }
  const typeBytes = files.get(".bundle-type.yaml");
  if (!typeBytes) {
    throw new EvalError(
      "BUNDLE_MISSING_TYPE",
      `Missing .bundle-type.yaml in ${expectedKind} bundle: ${dir}`,
      EXIT_USAGE,
    );
  }

  let manifest;
  let bundleType;
  try {
    manifest = parseBundleManifest(manifestBytes);
    bundleType = parseBundleType(typeBytes);
  } catch (error) {
    throw new EvalError(
      "BUNDLE_INVALID_METADATA",
      `Invalid bundle metadata in ${dir}: ${error instanceof Error ? error.message : String(error)}`,
      EXIT_USAGE,
    );
  }

  const expectedEntry = BUNDLE_ENTRIES[expectedKind];
  const expectedContentType = BUNDLE_CONTENT_TYPES[expectedKind];
  if (manifest.entry !== expectedEntry) {
    throw new EvalError(
      "BUNDLE_ENTRY_MISMATCH",
      `Expected ${expectedKind} bundle entry "${expectedEntry}", got "${manifest.entry}" in ${dir}`,
      EXIT_USAGE,
    );
  }
  if (bundleType.contentType !== expectedContentType) {
    throw new EvalError(
      "BUNDLE_TYPE_MISMATCH",
      `Expected ${expectedKind} bundle contentType "${expectedContentType}", got "${bundleType.contentType}" in ${dir}`,
      EXIT_USAGE,
    );
  }

  const dataPath =
    expectedKind === "compare" ? "compare.json" : BUNDLE_ENTRIES[expectedKind];
  const dataBytes = files.get(dataPath);
  if (!dataBytes) {
    throw new EvalError(
      "BUNDLE_MISSING_ENTRY",
      `Missing ${dataPath} in ${expectedKind} bundle: ${dir}`,
      EXIT_USAGE,
    );
  }
  if (expectedKind === "compare" && !files.has("index.html")) {
    throw new EvalError(
      "BUNDLE_MISSING_ENTRY",
      `Missing index.html in compare bundle: ${dir}`,
      EXIT_USAGE,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(new TextDecoder().decode(dataBytes));
  } catch (error) {
    throw new EvalError(
      "BUNDLE_INVALID_JSON",
      `Invalid JSON in ${dataPath} (${dir}): ${error instanceof Error ? error.message : String(error)}`,
      EXIT_USAGE,
    );
  }

  const schema = getSchemaForKind(expectedKind);
  const validated = schema ? schema.safeParse(parsedJson) : null;
  if (validated && !validated.success) {
    throw new EvalError(
      "BUNDLE_SCHEMA_ERROR",
      `Schema validation failed for ${expectedKind} bundle (${dir}): ${validated.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
      EXIT_USAGE,
    );
  }

  const cid = await computeBundleCidFromFiles(files);
  return {
    kind: expectedKind,
    dir: absDir,
    cid,
    title: manifest.title,
    entry: manifest.entry,
    data: validated ? validated.data : parsedJson,
    files,
  };
}

export function formatBundleManifestYaml(options: {
  title: string;
  description?: string;
  entry: string;
}): string {
  const lines = [`title: ${JSON.stringify(options.title)}`];
  if (options.description) {
    lines.push(`description: ${JSON.stringify(options.description)}`);
  }
  lines.push(`entry: ${JSON.stringify(options.entry)}`);
  lines.push('type: ".bundle-type.yaml"');
  return `${lines.join("\n")}\n`;
}

export function formatBundleTypeYaml(contentType: string): string {
  return `contentType: ${JSON.stringify(contentType)}\n`;
}

export async function writeBundleFiles(
  targetDir: string,
  files: ReadonlyMap<string, Uint8Array | string>,
): Promise<string> {
  const absDir = resolve(targetDir);
  await mkdir(absDir, { recursive: true });
  const byteMap = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  const sortedPaths = [...files.keys()].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const relPath of sortedPaths) {
    const raw = files.get(relPath);
    if (raw === undefined) continue;
    const bytes = typeof raw === "string" ? encoder.encode(raw) : raw;
    byteMap.set(relPath, bytes);
    const fullPath = join(absDir, ...relPath.split("/"));
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, bytes);
  }
  return computeBundleCidFromFiles(byteMap);
}
