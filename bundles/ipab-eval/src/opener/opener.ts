import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { encodeSchema } from "@ipab/bundle";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  CompareManifestSchema,
  type CompareManifest,
} from "../types.js";
import type { AppContext } from "./context.js";

export interface OpenCompareOptions {
  baseDir?: string;
  launchBrowser?: (targetPath: string) => Promise<void>;
}

export interface OpenedCompareResult {
  cid: string;
  dir: string;
  entryPath: string;
  manifest: CompareManifest;
}

const COMPARE_SCHEMA = { contentType: BUNDLE_CONTENT_TYPES.compare };

function assertSafeRelativePath(relPath: string): string {
  const normalized = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (
    !normalized ||
    normalized.includes("..") ||
    normalized.includes("\0") ||
    normalized.startsWith("/")
  ) {
    throw new Error(`Unsafe bundle relative path: ${relPath}`);
  }
  return normalized;
}

async function writeVerifiedFile(
  rootDir: string,
  relPath: string,
  bytes: Uint8Array,
): Promise<string> {
  const safeRel = assertSafeRelativePath(relPath);
  const fullPath = resolve(rootDir, safeRel);
  const relCheck = relative(rootDir, fullPath);
  if (!relCheck || relCheck.startsWith("..") || relCheck.includes(`..${sep}`)) {
    throw new Error(`Path escapes output directory: ${relPath}`);
  }
  await mkdir(dirname(fullPath), { recursive: true, mode: 0o700 });
  await writeFile(fullPath, bytes, { flag: "wx", mode: 0o600 });
  return fullPath;
}

export async function defaultLaunchBrowser(targetPath: string): Promise<void> {
  let command: string;
  let args: string[];
  if (process.platform === "win32") {
    command = "powershell.exe";
    args = [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Start-Process",
      "-FilePath",
      targetPath,
    ];
  } else if (process.platform === "darwin") {
    command = "open";
    args = [targetPath];
  } else {
    command = "xdg-open";
    args = [targetPath];
  }

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      shell: false,
    });
    child.on("error", rejectPromise);
    child.on("spawn", () => {
      child.unref();
      resolvePromise();
    });
  });
}

export async function openCompareBundle(
  ctx: AppContext,
  cid: string,
  options: OpenCompareOptions = {},
): Promise<OpenedCompareResult> {
  const trimmedCid = cid.trim();
  if (!trimmedCid) {
    throw new Error("Compare Bundle CID is required.");
  }

  const bundle = await ctx.inspectBundle(trimmedCid);
  if (bundle.cid !== trimmedCid) {
    throw new Error(
      `Bundle CID mismatch: requested ${trimmedCid}, inspected ${bundle.cid}.`,
    );
  }

  const expectedSchemaCid = (await encodeSchema(COMPARE_SCHEMA)).cid.toString();
  if (bundle.schemaCid !== expectedSchemaCid) {
    throw new Error(
      `Unsupported bundle schema CID: expected ${expectedSchemaCid}, got ${bundle.schemaCid}.`,
    );
  }

  if (bundle.entry !== BUNDLE_ENTRIES.compare) {
    throw new Error(
      `Unsupported compare bundle entry: expected ${BUNDLE_ENTRIES.compare}, got ${bundle.entry}.`,
    );
  }

  const compareJsonBytes = await ctx.readFile(trimmedCid, "compare.json");
  const parsedCompare: unknown = JSON.parse(
    new TextDecoder().decode(compareJsonBytes),
  );
  const manifest = CompareManifestSchema.parse(parsedCompare);

  const baseDir = resolve(
    options.baseDir ?? join(homedir(), ".ipab", "eval-compares"),
  );
  await mkdir(baseDir, { recursive: true, mode: 0o700 });
  const slug = `${trimmedCid.slice(0, 16)}-${randomBytes(6).toString("hex")}`;
  const outDir = join(baseDir, slug);
  await mkdir(outDir, { mode: 0o700 });

  const coreFiles = [
    BUNDLE_ENTRIES.compare,
    "viewer.js",
    "viewer.css",
    "compare.json",
  ];
  const scoreFiles = [
    manifest.baseline.packagedPath,
    manifest.baseline.reportPath,
    manifest.baseline.reviewPacketPath,
    ...manifest.candidates.flatMap((c) => [
      c.packagedPath,
      c.reportPath,
      c.reviewPacketPath,
    ]),
  ];

  await writeVerifiedFile(outDir, "compare.json", compareJsonBytes);
  for (const relPath of [...coreFiles, ...scoreFiles]) {
    if (relPath === "compare.json") continue;
    const bytes = await ctx.readFile(trimmedCid, relPath);
    await writeVerifiedFile(outDir, relPath, bytes);
  }

  const entryPath = join(outDir, BUNDLE_ENTRIES.compare);
  const launch = options.launchBrowser ?? defaultLaunchBrowser;
  await launch(entryPath);

  return {
    cid: trimmedCid,
    dir: outDir,
    entryPath,
    manifest,
  };
}
