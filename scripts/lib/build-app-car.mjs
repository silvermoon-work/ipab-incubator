import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { build as esbuild } from "esbuild";
import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

function yamlScalar(value) {
  return JSON.stringify(String(value));
}

export async function buildEsmEntry({
  entryPoint,
  outfile,
  cwd,
  alias,
  plugins,
  minify = false,
}) {
  await mkdir(path.dirname(outfile), { recursive: true });
  await esbuild({
    absWorkingDir: cwd,
    entryPoints: [entryPoint],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22.20",
    sourcemap: false,
    minify,
    ...(alias ? { alias } : {}),
    ...(plugins ? { plugins } : {}),
    banner: {
      js: 'import { createRequire as __ipabCreateRequire } from "node:module"; const require = __ipabCreateRequire(import.meta.url);',
    },
  });
}

const UNIXFS_CHUNK_BYTES = 262_144;
const RAW_CODEC = 0x55;
const DAG_PB_CODEC = 0x70;
const SHA256_MULTIHASH_CODE = 0x12;

function encodeVarint(value) {
  let n = BigInt(value);
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function encodePbBytes(fieldNumber, bytes) {
  const tag = encodeVarint((fieldNumber << 3) | 2);
  return Buffer.concat([tag, encodeVarint(bytes.length), bytes]);
}

function encodePbVarint(fieldNumber, value) {
  const tag = encodeVarint((fieldNumber << 3) | 0);
  return Buffer.concat([tag, encodeVarint(value)]);
}

function makeCidV1Bytes(codec, blockBytes) {
  const digest = createHash("sha256").update(blockBytes).digest();
  return Buffer.concat([
    encodeVarint(1),
    encodeVarint(codec),
    encodeVarint(SHA256_MULTIHASH_CODE),
    encodeVarint(digest.length),
    digest,
  ]);
}

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

function formatCidV1Base32(cidBytes) {
  let bits = 0;
  let value = 0;
  let out = "b";
  for (const byte of cidBytes) {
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

function encodePbLink({ hash, name, tsize }) {
  const nameBytes = Buffer.from(name, "utf8");
  return Buffer.concat([
    encodePbBytes(1, hash),
    encodePbBytes(2, nameBytes),
    encodePbVarint(3, tsize),
  ]);
}

function encodeDagPbNode(dataBytes, links) {
  const parts = [];
  for (const link of links) {
    parts.push(encodePbBytes(2, encodePbLink(link)));
  }
  parts.push(encodePbBytes(1, dataBytes));
  return Buffer.concat(parts);
}

function encodeCborCarHeader(rootCidBytes) {
  // CBOR map(2): { "roots": [ tag(42, bytes(0x00 || rootCidBytes)) ], "version": 1 }
  const taggedCid = Buffer.concat([Buffer.from([0x00]), rootCidBytes]);
  const cborBytes = (buf) => {
    if (buf.length < 24) {
      return Buffer.concat([Buffer.from([0x40 + buf.length]), buf]);
    }
    if (buf.length < 256) {
      return Buffer.concat([Buffer.from([0x58, buf.length]), buf]);
    }
    return Buffer.concat([
      Buffer.from([0x59, buf.length >> 8, buf.length & 0xff]),
      buf,
    ]);
  };
  const cborText = (str) => {
    const buf = Buffer.from(str, "utf8");
    return Buffer.concat([Buffer.from([0x60 + buf.length]), buf]);
  };
  return Buffer.concat([
    Buffer.from([0xa2]),
    cborText("roots"),
    Buffer.from([0x81, 0xd8, 42]),
    cborBytes(taggedCid),
    cborText("version"),
    Buffer.from([0x01]),
  ]);
}

function encodeUnixFsCarFromFiles(filesMap) {
  const blocks = new Map();
  const putBlock = (codec, bytes) => {
    const cidBytes = makeCidV1Bytes(codec, bytes);
    const key = formatCidV1Base32(cidBytes);
    if (!blocks.has(key)) {
      blocks.set(key, { cidBytes, bytes });
    }
    return { cidBytes, key, blockSize: bytes.length };
  };

  const rootDir = { dirs: new Map(), files: new Map() };
  for (const [relPath, bytes] of filesMap.entries()) {
    const parts = relPath.split("/");
    let node = rootDir;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      if (!node.dirs.has(seg)) {
        node.dirs.set(seg, { dirs: new Map(), files: new Map() });
      }
      node = node.dirs.get(seg);
    }
    node.files.set(parts[parts.length - 1], Buffer.from(bytes));
  }

  const encodeFile = (fileBytes) => {
    if (fileBytes.length === 0) {
      const unixfsData = Buffer.concat([
        encodePbVarint(1, 2),
        encodePbVarint(3, 0),
      ]);
      const pbNode = encodeDagPbNode(unixfsData, []);
      const { cidBytes, blockSize } = putBlock(DAG_PB_CODEC, pbNode);
      return { cidBytes, cumulativeSize: blockSize };
    }
    const links = [];
    const blockSizes = [];
    let childrenCumulative = 0;
    for (
      let offset = 0;
      offset < fileBytes.length;
      offset += UNIXFS_CHUNK_BYTES
    ) {
      const chunk = fileBytes.subarray(
        offset,
        Math.min(offset + UNIXFS_CHUNK_BYTES, fileBytes.length),
      );
      const { cidBytes } = putBlock(RAW_CODEC, chunk);
      links.push({ hash: cidBytes, name: "", tsize: chunk.length });
      blockSizes.push(chunk.length);
      childrenCumulative += chunk.length;
    }
    const dataParts = [
      encodePbVarint(1, 2),
      encodePbVarint(3, fileBytes.length),
    ];
    for (const size of blockSizes) {
      dataParts.push(encodePbVarint(4, size));
    }
    const pbNode = encodeDagPbNode(Buffer.concat(dataParts), links);
    const { cidBytes, blockSize } = putBlock(DAG_PB_CODEC, pbNode);
    return { cidBytes, cumulativeSize: blockSize + childrenCumulative };
  };

  const encodeDir = (dirNode) => {
    const entries = [];
    for (const [name, childDir] of dirNode.dirs.entries()) {
      entries.push({ name, encoded: encodeDir(childDir) });
    }
    for (const [name, fileBytes] of dirNode.files.entries()) {
      entries.push({ name, encoded: encodeFile(fileBytes) });
    }
    entries.sort((a, b) =>
      Buffer.compare(Buffer.from(a.name, "utf8"), Buffer.from(b.name, "utf8")),
    );
    const links = entries.map(({ name, encoded }) => ({
      hash: encoded.cidBytes,
      name,
      tsize: encoded.cumulativeSize,
    }));
    const childrenCumulative = entries.reduce(
      (sum, item) => sum + item.encoded.cumulativeSize,
      0,
    );
    const unixfsDirData = encodePbVarint(1, 1);
    const pbNode = encodeDagPbNode(unixfsDirData, links);
    const { cidBytes, blockSize } = putBlock(DAG_PB_CODEC, pbNode);
    return { cidBytes, cumulativeSize: blockSize + childrenCumulative };
  };

  const root = encodeDir(rootDir);
  const header = encodeCborCarHeader(root.cidBytes);
  const parts = [encodeVarint(header.length), header];
  for (const { cidBytes, bytes } of blocks.values()) {
    const sectionLen = cidBytes.length + bytes.length;
    parts.push(encodeVarint(sectionLen), cidBytes, bytes);
  }
  const carBuffer = Buffer.concat(parts);
  return { cid: formatCidV1Base32(root.cidBytes), carBuffer };
}

export async function readDirectoryFiles(rootDir) {
  const files = new Map();
  async function walk(currentDir, prefix) {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        files.set(rel, new Uint8Array(await readFile(full)));
      }
    }
  }
  await walk(rootDir, "");
  return files;
}

export async function writeBundleCar(sourceDir, outCar) {
  await mkdir(path.dirname(outCar), { recursive: true });
  const tempCar = `${outCar}.tmp-${String(process.pid)}`;
  const files = await readDirectoryFiles(sourceDir);
  // Validate manifest, type, and schema via @ipab/bundle-builder before packing.
  const encoded = await encodeBundleCar(memoryTree(files));
  try {
    let drainedBytes = 0;
    for await (const chunk of encoded.stream) {
      drainedBytes += chunk.byteLength;
    }
    if (drainedBytes < 0) {
      throw new Error("Unexpected negative CAR byte count");
    }
  } finally {
    await encoded.close();
  }
  const { cid, carBuffer } = encodeUnixFsCarFromFiles(files);
  await writeFile(tempCar, carBuffer);
  await rm(outCar, { force: true });
  await rename(tempCar, outCar);
  return { cid, bytes: carBuffer.byteLength };
}

export async function packAppBundleCar({
  stageDir,
  outCar,
  title,
  description,
  entry = "app.mjs",
}) {
  const bundleYaml = [
    `title: ${yamlScalar(title)}`,
    `description: ${yamlScalar(description)}`,
    `entry: ${yamlScalar(entry)}`,
    `type: ${yamlScalar("type.yaml")}`,
    "",
  ].join("\n");
  const bundleTypeYaml = `contentType: ${yamlScalar("text/javascript")}\n`;

  await writeFile(path.join(stageDir, ".bundle.yaml"), bundleYaml, "utf8");
  await writeFile(path.join(stageDir, "type.yaml"), bundleTypeYaml, "utf8");

  return writeBundleCar(stageDir, outCar);
}
