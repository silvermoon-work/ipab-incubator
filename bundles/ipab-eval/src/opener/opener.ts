import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { encodeSchema } from "@ipab/bundle";
import { resolveViewerScript } from "../compare/pack.js";
import { COMPARE_VIEWER_CSS, renderCompareHtml } from "../compare/html.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  CompareManifestSchema,
  ReviewPacketSchema,
  ScoreManifestSchema,
  type CompareManifest,
  type CompareViewerPayload,
  type PackagedScoreDrilldown,
} from "../types.js";
import type { AppContext } from "./context.js";

export interface OpenCompareOptions {
  baseDir?: string;
  launchBrowser?: (targetPath: string) => Promise<void>;
  maxFileBytes?: number;
  viewerJs?: string;
}

export interface OpenedCompareResult {
  cid: string;
  dir: string;
  entryPath: string;
  manifest: CompareManifest;
}

const COMPARE_SCHEMA = { contentType: BUNDLE_CONTENT_TYPES.compare };
const DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024;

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

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  label: string,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("byte limit exceeded");
        throw new Error(
          `Bundle file "${label}" exceeds maximum size (${String(maxBytes)} bytes).`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function writeVerifiedFile(
  rootDir: string,
  relPath: string,
  content: Uint8Array | string,
): Promise<string> {
  const safeRel = assertSafeRelativePath(relPath);
  const fullPath = resolve(rootDir, safeRel);
  const relCheck = relative(rootDir, fullPath);
  if (!relCheck || relCheck.startsWith("..") || relCheck.includes(`..${sep}`)) {
    throw new Error(`Path escapes output directory: ${relPath}`);
  }
  await mkdir(dirname(fullPath), { recursive: true, mode: 0o700 });
  await writeFile(fullPath, content, { flag: "wx", mode: 0o600 });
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

async function readVerifiedScoreDrilldown(
  ctx: AppContext,
  bundleCid: string,
  id: string,
  scoreCid: string,
  paths: {
    scorePath: string;
    reportPath: string;
    reviewPacketPath: string;
  },
  maxBytes: number,
): Promise<{
  drilldown: PackagedScoreDrilldown;
  scoreBytes: Uint8Array;
  reportBytes: Uint8Array;
  reviewBytes: Uint8Array;
}> {
  const scoreBytes = await readStreamWithLimit(
    await ctx.readFile(bundleCid, paths.scorePath),
    maxBytes,
    paths.scorePath,
  );
  const reportBytes = await readStreamWithLimit(
    await ctx.readFile(bundleCid, paths.reportPath),
    maxBytes,
    paths.reportPath,
  );
  const reviewBytes = await readStreamWithLimit(
    await ctx.readFile(bundleCid, paths.reviewPacketPath),
    maxBytes,
    paths.reviewPacketPath,
  );

  const scoreJson = new TextDecoder().decode(scoreBytes);
  const reportMd = new TextDecoder().decode(reportBytes);
  const reviewPacketJson = new TextDecoder().decode(reviewBytes);

  // Validate packaged JSON artifacts before trusting them in the local viewer.
  ScoreManifestSchema.parse(JSON.parse(scoreJson));
  ReviewPacketSchema.parse(JSON.parse(reviewPacketJson));

  return {
    drilldown: {
      id,
      scoreCid,
      scoreJson,
      reportMd,
      reviewPacketJson,
    },
    scoreBytes,
    reportBytes,
    reviewBytes,
  };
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

  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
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

  const compareJsonBytes = await readStreamWithLimit(
    await ctx.readFile(trimmedCid, "compare.json"),
    maxBytes,
    "compare.json",
  );
  const parsedCompare: unknown = JSON.parse(
    new TextDecoder().decode(compareJsonBytes),
  );
  const manifest = CompareManifestSchema.parse(parsedCompare);

  // Validate all manifest relative paths BEFORE reading from the bundle or writing to disk.
  const baseDir = resolve(
    options.baseDir ?? join(homedir(), ".ipab", "eval-compares"),
  );
  const slug = `${trimmedCid.slice(0, 16)}-${randomBytes(6).toString("hex")}`;
  const outDir = join(baseDir, slug);
  for (const relPath of [
    manifest.baseline.packagedPath,
    manifest.baseline.reportPath,
    manifest.baseline.reviewPacketPath,
    ...manifest.candidates.flatMap((c) => [
      c.packagedPath,
      c.reportPath,
      c.reviewPacketPath,
    ]),
  ]) {
    assertSafeRelativePath(relPath);
  }

  const baselineData = await readVerifiedScoreDrilldown(
    ctx,
    trimmedCid,
    "baseline",
    manifest.baseline.scoreCid,
    {
      scorePath: manifest.baseline.packagedPath,
      reportPath: manifest.baseline.reportPath,
      reviewPacketPath: manifest.baseline.reviewPacketPath,
    },
    maxBytes,
  );

  const drilldowns: Record<string, PackagedScoreDrilldown> = {
    baseline: baselineData.drilldown,
  };
  const candidateFiles: Array<{
    paths: { scorePath: string; reportPath: string; reviewPacketPath: string };
    data: Awaited<ReturnType<typeof readVerifiedScoreDrilldown>>;
  }> = [];

  for (const cand of manifest.candidates) {
    const paths = {
      scorePath: cand.packagedPath,
      reportPath: cand.reportPath,
      reviewPacketPath: cand.reviewPacketPath,
    };
    const data = await readVerifiedScoreDrilldown(
      ctx,
      trimmedCid,
      cand.id,
      cand.scoreCid,
      paths,
      maxBytes,
    );
    drilldowns[cand.id] = data.drilldown;
    candidateFiles.push({ paths, data });
  }

  // Always render trusted local viewer assets instead of launching unverified
  // HTML/JS copied from the remote bundle.
  const trustedViewerJs = await resolveViewerScript(options.viewerJs);
  const payload: CompareViewerPayload = { manifest, drilldowns };
  const trustedHtml = renderCompareHtml(payload);

  await mkdir(baseDir, { recursive: true, mode: 0o700 });
  await mkdir(outDir, { mode: 0o700 });

  await writeVerifiedFile(outDir, "compare.json", compareJsonBytes);
  await writeVerifiedFile(outDir, BUNDLE_ENTRIES.compare, trustedHtml);
  await writeVerifiedFile(outDir, "viewer.js", trustedViewerJs);
  await writeVerifiedFile(outDir, "viewer.css", COMPARE_VIEWER_CSS);

  await writeVerifiedFile(
    outDir,
    manifest.baseline.packagedPath,
    baselineData.scoreBytes,
  );
  await writeVerifiedFile(
    outDir,
    manifest.baseline.reportPath,
    baselineData.reportBytes,
  );
  await writeVerifiedFile(
    outDir,
    manifest.baseline.reviewPacketPath,
    baselineData.reviewBytes,
  );

  for (const { paths, data } of candidateFiles) {
    await writeVerifiedFile(outDir, paths.scorePath, data.scoreBytes);
    await writeVerifiedFile(outDir, paths.reportPath, data.reportBytes);
    await writeVerifiedFile(outDir, paths.reviewPacketPath, data.reviewBytes);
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
