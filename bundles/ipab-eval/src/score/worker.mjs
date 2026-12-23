import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { importer } from "ipfs-unixfs-importer";
import { fixedSize } from "ipfs-unixfs-importer/chunker";
import { balanced } from "ipfs-unixfs-importer/layout";

const PMO_UNIXFS_OPTS = {
  cidVersion: 1,
  rawLeaves: true,
  reduceSingleLeafToSelf: false,
  shardSplitThresholdBytes: 262144,
  shardSplitStrategy: "block-bytes",
  shardFanoutBits: 8,
  fileImportConcurrency: 1,
  blockWriteConcurrency: 1,
  chunker: fixedSize({ chunkSize: 262144 }),
  layout: balanced({ maxChildrenPerNode: 174 }),
};

const noopBlockstore = {
  async put(cid) {
    return cid;
  },
  async *putMany(source) {
    for await (const { cid } of source) {
      yield cid;
    }
  },
};

export async function computeDirCid(dirPath) {
  const entries = [];
  async function walk(cur) {
    const dirents = await readdir(cur, { withFileTypes: true });
    for (const d of dirents) {
      if (d.name === ".git" || d.name === ".DS_Store") continue;
      const full = join(cur, d.name);
      const info = await stat(full);
      if (info.isDirectory()) {
        await walk(full);
      } else if (info.isFile()) {
        const rel = relative(dirPath, full).replaceAll("\\", "/");
        entries.push({ path: rel, content: await readFile(full) });
      }
    }
  }
  await walk(dirPath);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  let rootCid = null;
  for await (const item of importer(entries, noopBlockstore, {
    ...PMO_UNIXFS_OPTS,
    wrapWithDirectory: true,
  })) {
    rootCid = item.cid.toString();
  }
  if (!rootCid) {
    throw new Error(
      `Unable to compute UnixFS CID for empty directory: ${dirPath}`,
    );
  }
  return rootCid;
}

export async function executeWorkerPayload(payload) {
  const entryUrl = pathToFileURL(payload.entryFull).href;
  const mod = await import(entryUrl);
  if (typeof mod.grade !== "function") {
    throw new Error('Grader entrypoint must export a function named "grade".');
  }
  return await mod.grade({
    runDir: payload.runDir,
    runCid: payload.runCid,
    run: payload.run,
    transcript: payload.transcript,
    snapshotDir: payload.snapshotDir,
    graderDir: payload.graderDir,
    graderCid: payload.graderCid,
    grader: payload.grader,
    computeDirCid,
  });
}

/* v8 ignore start */
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const rawInput = await readStdin();
  const payload = JSON.parse(rawInput);
  const result = await executeWorkerPayload(payload);
  process.stdout.write(`${JSON.stringify({ ok: true, result })}\n`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
    process.exitCode = 1;
  });
}
/* v8 ignore stop */
