import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const UNIXFS_CHUNK_SIZE = 262144;
const UNIXFS_DIR_DATA = Buffer.from([0x08, 0x01]);

function encodeBase32(bytes) {
  let bits = 0;
  let value = 0;
  let out = "";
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
  let n = BigInt(num);
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function encodeLengthDelimited(fieldNumber, bytes) {
  const tag = encodeVarint((fieldNumber << 3) | 2);
  return Buffer.concat([tag, encodeVarint(bytes.length), bytes]);
}

function encodeCidV1(codec, blockBytes) {
  const digest = createHash("sha256").update(blockBytes).digest();
  return Buffer.concat([
    encodeVarint(1),
    encodeVarint(codec),
    encodeVarint(0x12),
    encodeVarint(digest.length),
    digest,
  ]);
}

function encodePbLink(cidBytes, name, tsize) {
  return Buffer.concat([
    encodeLengthDelimited(1, cidBytes),
    encodeLengthDelimited(2, Buffer.from(name, "utf8")),
    encodeVarint((3 << 3) | 0),
    encodeVarint(tsize),
  ]);
}

function encodeFileNode(content) {
  if (content.length === 0) {
    const unixfsData = Buffer.from([0x08, 0x02, 0x18, 0x00]);
    const dagPb = encodeLengthDelimited(1, unixfsData);
    return { cidBytes: encodeCidV1(0x70, dagPb), tsize: dagPb.length };
  }
  const chunks = [];
  for (let offset = 0; offset < content.length; offset += UNIXFS_CHUNK_SIZE) {
    const slice = content.subarray(offset, offset + UNIXFS_CHUNK_SIZE);
    const cidBytes = encodeCidV1(0x55, slice);
    chunks.push({ cidBytes, size: slice.length });
  }
  // Matches ipfs-unixfs-importer with rawLeaves: true, reduceSingleLeafToSelf: false.
  const unixfsParts = [
    encodeVarint((1 << 3) | 0),
    encodeVarint(2),
    encodeVarint((3 << 3) | 0),
    encodeVarint(content.length),
  ];
  for (const chunk of chunks) {
    unixfsParts.push(encodeVarint((4 << 3) | 0), encodeVarint(chunk.size));
  }
  const unixfsData = Buffer.concat(unixfsParts);
  const linkParts = chunks.map((chunk) =>
    encodeLengthDelimited(2, encodePbLink(chunk.cidBytes, "", chunk.size)),
  );
  const dagPb = Buffer.concat([
    ...linkParts,
    encodeLengthDelimited(1, unixfsData),
  ]);
  const cidBytes = encodeCidV1(0x70, dagPb);
  return {
    cidBytes,
    tsize: dagPb.length + chunks.reduce((sum, c) => sum + c.size, 0),
  };
}

function encodeDirectoryNode(childrenMap) {
  const names = [...childrenMap.keys()].sort((a, b) =>
    Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")),
  );
  const encodedLinks = [];
  let childTsize = 0;
  for (const name of names) {
    const child = childrenMap.get(name);
    const node =
      child instanceof Map ? encodeDirectoryNode(child) : encodeFileNode(child);
    encodedLinks.push(
      encodeLengthDelimited(2, encodePbLink(node.cidBytes, name, node.tsize)),
    );
    childTsize += node.tsize;
  }
  const dagPb = Buffer.concat([
    ...encodedLinks,
    encodeLengthDelimited(1, UNIXFS_DIR_DATA),
  ]);
  const cidBytes = encodeCidV1(0x70, dagPb);
  return { cidBytes, tsize: dagPb.length + childTsize };
}

export async function computeDirCid(dirPath) {
  const root = new Map();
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
        const parts = rel.split("/").filter(Boolean);
        let node = root;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const seg = parts[i];
          let next = node.get(seg);
          if (!(next instanceof Map)) {
            next = new Map();
            node.set(seg, next);
          }
          node = next;
        }
        node.set(parts[parts.length - 1], await readFile(full));
      }
    }
  }
  await walk(dirPath);
  const { cidBytes } = encodeDirectoryNode(root);
  return `b${encodeBase32(cidBytes)}`;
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
