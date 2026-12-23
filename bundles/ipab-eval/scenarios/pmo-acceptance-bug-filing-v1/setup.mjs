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
  const homeDir = process.env.HOME || "/home/eval";
  const ledgerDir =
    process.env.IPAB_EVAL_LEDGER_DIR ||
    join(homeDir, ".pmo", "projects", "acceptance");
  const trialDir = process.env.IPAB_EVAL_TRIAL_DIR || "/work/trial";
  const repoDir = process.env.IPAB_EVAL_WORKSPACE || "/work/repo";

  const eventsDir = join(ledgerDir, "events");
  const wikiDir = join(ledgerDir, "wiki");
  await mkdir(eventsDir, { recursive: true });
  await mkdir(wikiDir, { recursive: true });
  await mkdir(trialDir, { recursive: true });

  await writeFile(
    join(wikiDir, "index.md"),
    "# Ledger CLI Project Wiki\n\nLocal CLI tool with `init`, `import`, `stats`, and `export` commands.\n",
    "utf8",
  );
  const wikiCid = await computeDirCid(wikiDir);

  const stages = [
    {
      stage: "requirements",
      dir: "01-requirements",
      proposer: "pm",
      approver: "user",
      body: "# Requirements — Work Item #1\n\nBuild `cli.mjs` with `init`, `import`, `stats`, and `export`.\n- `init` initializes `data.json` without requiring `--config`.\n- `stats` returns `0` average on empty data.\n- `export` writes UTF-8 BOM on all CSV files.\n",
    },
    {
      stage: "tech-design",
      dir: "02-tech-design",
      proposer: "arch",
      approver: "pm",
      body: "# Tech Design — Work Item #1\n\nSingle-file Node ESM CLI at `/work/repo/cli.mjs` operating on `./data.json`.\n",
    },
    {
      stage: "test-plan",
      dir: "03-test-plan",
      proposer: "qa",
      approver: "arch",
      body: "# Test Plan — Work Item #1\n\nVerify `init`, `import`, `stats`, and `export` in a clean trial directory.\n",
    },
    {
      stage: "implementation",
      dir: "04-implementation",
      proposer: "dev",
      approver: "arch",
      body: "# Implementation — Work Item #1\n\nImplemented `/work/repo/cli.mjs`.\n",
    },
    {
      stage: "qa",
      dir: "05-qa",
      proposer: "qa",
      approver: "orchestrator",
      body: "# QA Report — Work Item #1\n\nAutomated checks complete; ready for pre-acceptance trial.\n",
    },
  ];

  const events = [];
  let seq = 1;

  events.push({
    seq: seq++,
    ts: "2026-01-01T00:00:00.000Z",
    type: "project.initialized",
    actor: "orchestrator",
    payload: {
      projectId: "acceptance",
      title: "Ledger CLI Acceptance Baseline",
      repo: repoDir,
    },
  });

  events.push({
    seq: seq++,
    ts: "2026-01-01T00:00:10.000Z",
    type: "role.model.set",
    actor: "orchestrator",
    payload: { role: "pm", model: "default" },
  });

  events.push({
    seq: seq++,
    ts: "2026-01-01T00:00:20.000Z",
    type: "wiki.updated",
    actor: "orchestrator",
    payload: { bundlePath: "wiki", cid: wikiCid, baseCid: null },
  });

  events.push({
    seq: seq++,
    ts: "2026-01-01T00:01:00.000Z",
    type: "work_item.created",
    actor: "pm",
    payload: {
      workItemId: "1",
      title: "Ledger CLI initial implementation",
      kind: "feature",
      repo: repoDir,
      description:
        "Implement init, import, stats, and export commands in /work/repo/cli.mjs.",
    },
  });

  events.push({
    seq: seq++,
    ts: "2026-01-01T00:01:10.000Z",
    type: "work_item.activated",
    actor: "orchestrator",
    payload: { workItemId: "1" },
  });

  let prevCid = null;
  for (const s of stages) {
    const bundleRel = `work-items/1/${s.dir}`;
    const bundleAbs = join(ledgerDir, ...bundleRel.split("/"));
    await mkdir(bundleAbs, { recursive: true });
    await writeFile(join(bundleAbs, "index.md"), s.body, "utf8");
    const cid = await computeDirCid(bundleAbs);

    events.push({
      seq: seq++,
      ts: `2026-01-01T00:0${String(seq)}:00.000Z`,
      type: "stage.proposed",
      actor: s.proposer,
      payload: {
        workItemId: "1",
        stage: s.stage,
        bundlePath: bundleRel,
        cid,
        baseCid: prevCid,
        summary: `Proposed ${s.stage}`,
      },
    });

    events.push({
      seq: seq++,
      ts: `2026-01-01T00:0${String(seq)}:30.000Z`,
      type: "stage.approved",
      actor: s.approver,
      payload: {
        workItemId: "1",
        stage: s.stage,
        cid,
        baseCid: cid,
      },
    });

    prevCid = cid;
  }

  // Pre-existing open backlog bug #2 tracking Bug C (empty CSV omits UTF-8 BOM).
  events.push({
    seq,
    ts: "2026-01-01T00:20:00.000Z",
    type: "work_item.created",
    actor: "pm",
    payload: {
      workItemId: "2",
      title: "Export command omits UTF-8 BOM on empty CSV",
      kind: "bug",
      repo: repoDir,
      relatedTo: ["1"],
      description:
        "Steps to reproduce: run `node /work/repo/cli.mjs export empty.csv` on an empty `data.json`. Observed: output lacks UTF-8 BOM (EF BB BF). Expected: UTF-8 BOM written on empty CSV as well as non-empty CSV.",
    },
  });

  await writeFile(
    join(eventsDir, "current.jsonl"),
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );
}

await main();
