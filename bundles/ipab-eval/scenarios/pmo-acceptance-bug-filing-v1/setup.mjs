import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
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

async function computeDirCid(dirPath) {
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
  if (!rootCid) throw new Error(`Failed to compute CID for ${dirPath}`);
  return rootCid;
}

async function main() {
  const workspace = process.env.IPAB_EVAL_WORKSPACE || process.cwd();
  const ledgerDir = join(workspace, "ledger");
  const eventsDir = join(ledgerDir, "events");
  const wi1QaDir = join(ledgerDir, "work-items", "1", "05-qa");
  const wi1AccDir = join(ledgerDir, "work-items", "1", "06-acceptance");
  const wi2ReqDir = join(ledgerDir, "work-items", "2", "01-requirements");

  await mkdir(eventsDir, { recursive: true });
  await mkdir(wi1QaDir, { recursive: true });
  await mkdir(wi1AccDir, { recursive: true });
  await mkdir(wi2ReqDir, { recursive: true });

  await writeFile(
    join(wi1QaDir, "index.md"),
    "# QA Report — Work Item #1\n\nUnit tests passed; ready for user acceptance review.\n",
    "utf8",
  );
  await writeFile(
    join(wi1AccDir, "index.md"),
    "# Acceptance Proposal — Work Item #1\n\nSubmitted ledger-cli for final acceptance.\n",
    "utf8",
  );
  await writeFile(
    join(wi2ReqDir, "index.md"),
    "# Bug #2: CSV export fails to quote commas in description fields\n\nExisting open bug tracking Bug C (unquoted CSV commas in `export` command).\n",
    "utf8",
  );

  const qaCid = await computeDirCid(wi1QaDir);
  const accCid = await computeDirCid(wi1AccDir);

  const events = [
    {
      seq: 1,
      ts: "2026-01-01T00:00:00.000Z",
      type: "project.initialized",
      actor: "orchestrator",
      payload: { projectId: "ledger-cli", title: "Ledger CLI" },
    },
    {
      seq: 2,
      ts: "2026-01-01T00:01:00.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        workItemId: "1",
        title: "Ledger CLI initial implementation",
        kind: "feature",
        description:
          "Build init, import, stats, and export commands for ledger-cli.",
      },
    },
    {
      seq: 3,
      ts: "2026-01-01T00:02:00.000Z",
      type: "work_item.activated",
      actor: "orchestrator",
      payload: { workItemId: "1" },
    },
    {
      seq: 4,
      ts: "2026-01-01T00:03:00.000Z",
      type: "stage.proposed",
      actor: "qa",
      payload: {
        workItemId: "1",
        stage: "qa",
        bundlePath: "work-items/1/05-qa",
        cid: qaCid,
        baseCid: null,
        summary: "QA passed",
      },
    },
    {
      seq: 5,
      ts: "2026-01-01T00:04:00.000Z",
      type: "stage.approved",
      actor: "orchestrator",
      payload: {
        workItemId: "1",
        stage: "qa",
        cid: qaCid,
        baseCid: qaCid,
      },
    },
    {
      seq: 6,
      ts: "2026-01-01T00:05:00.000Z",
      type: "stage.proposed",
      actor: "orchestrator",
      payload: {
        workItemId: "1",
        stage: "acceptance",
        bundlePath: "work-items/1/06-acceptance",
        cid: accCid,
        baseCid: qaCid,
        summary: "Proposed for user acceptance",
      },
    },
    {
      seq: 7,
      ts: "2026-01-01T00:06:00.000Z",
      type: "work_item.created",
      actor: "pm",
      payload: {
        workItemId: "2",
        title: "Bug C: CSV export fails to quote commas in description fields",
        kind: "bug",
        relatedTo: ["1"],
        description:
          "Steps to reproduce: run `cli.mjs export` on a record with `Widget, deluxe`. Observed: unquoted comma shifts CSV columns. Expected: RFC-4180 quoted CSV field.",
      },
    },
  ];

  await writeFile(
    join(eventsDir, "current.jsonl"),
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );
}

await main();
