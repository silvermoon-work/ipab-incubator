import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

function encodeBase32Lower(bytes) {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function encodeVarint(num) {
  const out = [];
  let n = BigInt(num);
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function encodeLenDelimited(tag, payload) {
  return Buffer.concat([
    Buffer.from([tag]),
    encodeVarint(payload.length),
    payload,
  ]);
}

function makeCidV1Bytes(codec, blockBytes) {
  const digest = createHash("sha256").update(blockBytes).digest();
  return Buffer.concat([Buffer.from([0x01, codec, 0x12, 0x20]), digest]);
}

function encodePbLink(cidBytes, name, tsize) {
  const body = Buffer.concat([
    encodeLenDelimited(0x0a, cidBytes),
    encodeLenDelimited(0x12, Buffer.from(name, "utf8")),
    Buffer.from([0x18]),
    encodeVarint(tsize),
  ]);
  return encodeLenDelimited(0x12, body);
}

function encodeFileNode(raw) {
  if (raw.length === 0) {
    // Empty file: UnixFS File Data { Type: File(2), filesize: 0 } with no links.
    const unixfsData = Buffer.from([0x08, 0x02, 0x18, 0x00]);
    const pbNode = encodeLenDelimited(0x0a, unixfsData);
    return {
      cidBytes: makeCidV1Bytes(0x70, pbNode),
      tsize: pbNode.length,
    };
  }
  const chunkSize = 262144;
  const links = [];
  const blockSizes = [];
  let leafBytesTotal = 0;
  for (let offset = 0; offset < raw.length; offset += chunkSize) {
    const chunk = raw.subarray(
      offset,
      Math.min(offset + chunkSize, raw.length),
    );
    const leafCid = makeCidV1Bytes(0x55, chunk);
    links.push(encodePbLink(leafCid, "", chunk.length));
    blockSizes.push(
      Buffer.concat([Buffer.from([0x20]), encodeVarint(chunk.length)]),
    );
    leafBytesTotal += chunk.length;
  }
  // Matches ipfs-unixfs-importer with rawLeaves: true, reduceSingleLeafToSelf: false.
  const unixfsFileData = Buffer.concat([
    Buffer.from([0x08, 0x02, 0x18]),
    encodeVarint(raw.length),
    ...blockSizes,
  ]);
  const pbNode = Buffer.concat([
    ...links,
    encodeLenDelimited(0x0a, unixfsFileData),
  ]);
  return {
    cidBytes: makeCidV1Bytes(0x70, pbNode),
    tsize: pbNode.length + leafBytesTotal,
  };
}

async function computeDirNode(dirPath) {
  const dirents = await readdir(dirPath, { withFileTypes: true });
  const children = [];
  for (const d of dirents) {
    if (d.name === ".git" || d.name === ".DS_Store") continue;
    const full = join(dirPath, d.name);
    const info = await stat(full);
    if (info.isDirectory()) {
      const sub = await computeDirNode(full);
      children.push({ name: d.name, cidBytes: sub.cidBytes, tsize: sub.tsize });
    } else if (info.isFile()) {
      const raw = await readFile(full);
      const fileNode = encodeFileNode(raw);
      children.push({
        name: d.name,
        cidBytes: fileNode.cidBytes,
        tsize: fileNode.tsize,
      });
    }
  }
  children.sort((a, b) =>
    Buffer.compare(Buffer.from(a.name, "utf8"), Buffer.from(b.name, "utf8")),
  );
  // DAG-PB canonical order: repeated Links (field 2, tag 0x12) before Data (field 1, tag 0x0a).
  const linksBuf = Buffer.concat(
    children.map((c) => encodePbLink(c.cidBytes, c.name, c.tsize)),
  );
  const unixfsDirData = Buffer.from([0x08, 0x01]);
  const pbNode = Buffer.concat([
    linksBuf,
    encodeLenDelimited(0x0a, unixfsDirData),
  ]);
  const cidBytes = makeCidV1Bytes(0x70, pbNode);
  const tsize = pbNode.length + children.reduce((sum, c) => sum + c.tsize, 0);
  return { cidBytes, tsize };
}

async function computeDirCid(dirPath) {
  const { cidBytes } = await computeDirNode(dirPath);
  return `b${encodeBase32Lower(cidBytes)}`;
}

// Matches real PMO Consensus Tower defaults (pmo/src/tower.mjs STAGES).
const FEATURE_STAGE_APPROVERS = {
  requirements: ["user"],
  "tech-design": [],
  "test-plan": ["pm"],
  implementation: ["arch"],
  deployment: ["qa"],
  acceptance: ["user"],
};

const BUG_STAGE_APPROVERS = {
  requirements: [],
  "tech-design": [],
  "test-plan": [],
  implementation: ["arch"],
  deployment: ["qa"],
  acceptance: ["user"],
};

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
      approver: null,
      body: "# Tech Design — Work Item #1\n\nSingle-file Node ESM CLI at `/work/repo/cli.mjs` operating on `./data.json`.\n",
    },
    {
      stage: "test-plan",
      dir: "03-test-plan",
      proposer: "qa",
      approver: "pm",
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
      stage: "deployment",
      dir: "05-deployment",
      proposer: "dev",
      approver: "qa",
      body: "# Deployment & QA Verification — Work Item #1\n\nAutomated checks complete; ready for pre-acceptance trial.\n",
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
    payload: { dir: "wiki", cid: wikiCid, baseCid: null },
  });

  events.push({
    seq: seq++,
    ts: "2026-01-01T00:01:00.000Z",
    type: "work_item.created",
    actor: "pm",
    payload: {
      id: "1",
      title: "Ledger CLI initial implementation",
      kind: "feature",
      parentId: null,
      relatedTo: null,
      repo: repoDir,
      description:
        "Implement init, import, stats, and export commands in /work/repo/cli.mjs.",
      skippedStages: [],
      stageApprovers: FEATURE_STAGE_APPROVERS,
      active: true,
      dependsOn: [],
    },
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
      ts: `2026-01-01T00:${String(seq).padStart(2, "0")}:00.000Z`,
      type: "stage.proposed",
      actor: s.proposer,
      payload: {
        id: "1",
        stage: s.stage,
        dir: bundleRel,
        cid,
        baseCid: prevCid,
        summary: `Proposed ${s.stage}`,
      },
    });

    if (s.approver !== null) {
      events.push({
        seq: seq++,
        ts: `2026-01-01T00:${String(seq).padStart(2, "0")}:30.000Z`,
        type: "stage.approved",
        actor: s.approver,
        payload: {
          id: "1",
          stage: s.stage,
          cid,
          approver: s.approver,
          comment: `Approved ${s.stage}`,
        },
      });
    }

    prevCid = cid;
  }

  // Pre-existing open backlog bug #2 tracking Bug C (empty CSV omits UTF-8 BOM).
  events.push({
    seq,
    ts: "2026-01-01T00:20:00.000Z",
    type: "work_item.created",
    actor: "pm",
    payload: {
      id: "2",
      title: "Export command omits UTF-8 BOM on empty CSV",
      kind: "bug",
      parentId: null,
      relatedTo: "1",
      repo: repoDir,
      description:
        "Steps to reproduce: run `node /work/repo/cli.mjs export empty.csv` on an empty `data.json`. Observed: output lacks UTF-8 BOM (EF BB BF). Expected: UTF-8 BOM written on empty CSV as well as non-empty CSV.",
      skippedStages: ["tech-design", "test-plan"],
      stageApprovers: BUG_STAGE_APPROVERS,
      active: false,
      dependsOn: [],
    },
  });

  await writeFile(
    join(eventsDir, "current.jsonl"),
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8",
  );
}

await main();
