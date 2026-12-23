import { randomBytes } from "node:crypto";
import { lstat, mkdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { writeBundleFiles } from "./bundle.js";
import { EvalError, EXIT_EXECUTION, EXIT_USAGE } from "./errors.js";

const FORBIDDEN_HOME_SUBDIRS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".docker",
  ".config/gh",
];

function isSameOrInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function normalizeSafeRelPath(rawPath: string): string {
  if (!rawPath || rawPath.includes("\0")) {
    throw new EvalError(
      "UNSAFE_PATH",
      `Invalid relative path: ${JSON.stringify(rawPath)}`,
      EXIT_USAGE,
    );
  }
  const rawPosix = rawPath.replaceAll("\\", "/");
  if (rawPosix.startsWith("/") || /^[A-Za-z]:/.test(rawPosix)) {
    throw new EvalError(
      "UNSAFE_PATH",
      `Absolute path is forbidden: ${rawPath}`,
      EXIT_USAGE,
    );
  }
  const segments = rawPosix.split("/").filter((s) => s.length > 0 && s !== ".");
  if (segments.length === 0 || segments.some((s) => s === "..")) {
    throw new EvalError(
      "UNSAFE_PATH",
      `Path traversal is forbidden: ${rawPath}`,
      EXIT_USAGE,
    );
  }
  return segments.join("/");
}

export async function assertSafeOutputDir(
  outputDir: string,
  inputDirs: readonly string[] = [],
): Promise<string> {
  const absOut = resolve(outputDir);
  const parsed = parse(absOut);
  if (absOut === parsed.root) {
    throw new EvalError(
      "UNSAFE_OUTPUT_PATH",
      `Refusing to write to filesystem root: ${absOut}`,
      EXIT_USAGE,
    );
  }

  const home = resolve(homedir());
  if (absOut === home) {
    throw new EvalError(
      "UNSAFE_OUTPUT_PATH",
      `Refusing to write directly to home directory: ${absOut}`,
      EXIT_USAGE,
    );
  }
  for (const sub of FORBIDDEN_HOME_SUBDIRS) {
    const forbidden = resolve(home, sub);
    if (isSameOrInside(forbidden, absOut)) {
      throw new EvalError(
        "UNSAFE_OUTPUT_PATH",
        `Refusing to write inside sensitive directory: ${forbidden}`,
        EXIT_USAGE,
      );
    }
  }

  for (const inputDir of inputDirs) {
    const absIn = resolve(inputDir);
    if (isSameOrInside(absIn, absOut) || isSameOrInside(absOut, absIn)) {
      throw new EvalError(
        "OUTPUT_OVERLAPS_INPUT",
        `Output directory (${absOut}) overlaps input directory (${absIn}).`,
        EXIT_USAGE,
      );
    }
  }

  try {
    await lstat(absOut);
    throw new EvalError(
      "OUTPUT_EXISTS",
      `Output directory already exists: ${absOut}`,
      EXIT_USAGE,
    );
  } catch (error) {
    if (error instanceof EvalError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw new EvalError(
        "OUTPUT_STAT_FAILED",
        `Cannot inspect output path ${absOut}: ${error instanceof Error ? error.message : String(error)}`,
        EXIT_EXECUTION,
      );
    }
  }

  return absOut;
}

export async function publishBundleAtomically(
  targetDir: string,
  files: ReadonlyMap<string, Uint8Array | string>,
  inputDirs: readonly string[] = [],
): Promise<{ dir: string; cid: string }> {
  const absOut = await assertSafeOutputDir(targetDir, inputDirs);
  const parent = dirname(absOut);
  await mkdir(parent, { recursive: true });
  const stageDir = join(
    parent,
    `.ipab-eval-stage-${randomBytes(6).toString("hex")}`,
  );
  try {
    const cid = await writeBundleFiles(stageDir, files);
    await rename(stageDir, absOut);
    return { dir: absOut, cid };
  } catch (error) {
    await rm(stageDir, { recursive: true, force: true });
    throw error;
  }
}
