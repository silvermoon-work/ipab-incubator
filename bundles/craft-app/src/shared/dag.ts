import { CID } from "multiformats/cid";
import type { DagReader } from "./types.js";

const DAG_PB_CODEC = 0x70;
const RAW_CODEC = 0x55;
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

export interface DagLink {
  readonly name: string;
  readonly cid: string;
  readonly size: number;
}

export interface DecodedDagPbNode {
  readonly links: readonly DagLink[];
  readonly data: Uint8Array | null;
}

export interface UnixFsNodeInfo {
  readonly kind: "directory" | "file" | "raw";
  readonly links: readonly DagLink[];
  readonly data: Uint8Array;
}

function readVarint(
  bytes: Uint8Array,
  offset: number,
): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos++]!;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
    if (shift > 53) throw new Error("Protobuf varint exceeds safe integer");
  }
  throw new Error("Unexpected EOF while reading protobuf varint");
}

function readBytesField(
  bytes: Uint8Array,
  offset: number,
): { slice: Uint8Array; next: number } {
  const { value: length, next } = readVarint(bytes, offset);
  const end = next + length;
  if (end > bytes.length) {
    throw new Error("Protobuf length-delimited field exceeds buffer");
  }
  return { slice: bytes.subarray(next, end), next: end };
}

function skipField(
  bytes: Uint8Array,
  offset: number,
  wireType: number,
): number {
  if (wireType === 0) return readVarint(bytes, offset).next;
  if (wireType === 1) return offset + 8;
  if (wireType === 2) return readBytesField(bytes, offset).next;
  if (wireType === 5) return offset + 4;
  throw new Error(`Unsupported protobuf wire type: ${wireType}`);
}

function decodePBLink(bytes: Uint8Array): DagLink {
  let pos = 0;
  let cid: string | null = null;
  let name = "";
  let size = 0;
  while (pos < bytes.length) {
    const { value: tag, next } = readVarint(bytes, pos);
    pos = next;
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNumber === 1 && wireType === 2) {
      const { slice, next: after } = readBytesField(bytes, pos);
      cid = CID.decode(slice).toV1().toString();
      pos = after;
    } else if (fieldNumber === 2 && wireType === 2) {
      const { slice, next: after } = readBytesField(bytes, pos);
      name = UTF8_DECODER.decode(slice);
      pos = after;
    } else if (fieldNumber === 3 && wireType === 0) {
      const { value, next: after } = readVarint(bytes, pos);
      size = value;
      pos = after;
    } else {
      pos = skipField(bytes, pos, wireType);
    }
  }
  if (!cid) throw new Error("DAG-PB link is missing Hash");
  return { name, cid, size };
}

export function decodeDagPb(bytes: Uint8Array): DecodedDagPbNode {
  let pos = 0;
  const links: DagLink[] = [];
  let data: Uint8Array | null = null;
  while (pos < bytes.length) {
    const { value: tag, next } = readVarint(bytes, pos);
    pos = next;
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNumber === 2 && wireType === 2) {
      const { slice, next: after } = readBytesField(bytes, pos);
      links.push(decodePBLink(slice));
      pos = after;
    } else if (fieldNumber === 1 && wireType === 2) {
      const { slice, next: after } = readBytesField(bytes, pos);
      data = slice;
      pos = after;
    } else {
      pos = skipField(bytes, pos, wireType);
    }
  }
  return { links, data };
}

function decodeUnixFsData(bytes: Uint8Array): {
  type: number;
  data: Uint8Array;
} {
  let pos = 0;
  let type = 0;
  let data: Uint8Array = new Uint8Array(0);
  while (pos < bytes.length) {
    const { value: tag, next } = readVarint(bytes, pos);
    pos = next;
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNumber === 1 && wireType === 0) {
      const { value, next: after } = readVarint(bytes, pos);
      type = value;
      pos = after;
    } else if (fieldNumber === 2 && wireType === 2) {
      const { slice, next: after } = readBytesField(bytes, pos);
      data = slice;
      pos = after;
    } else {
      pos = skipField(bytes, pos, wireType);
    }
  }
  return { type, data };
}

export async function inspectUnixFsNode(
  reader: DagReader,
  cidText: string,
  signal?: AbortSignal,
): Promise<UnixFsNodeInfo> {
  const parsed = CID.parse(cidText);
  const block = await reader.readBlock(
    parsed.toV1().toString(),
    signal ? { signal } : undefined,
  );
  if (parsed.code === RAW_CODEC) {
    return { kind: "raw", links: [], data: block };
  }
  if (parsed.code !== DAG_PB_CODEC) {
    throw new Error(
      `Unsupported UnixFS CID codec: 0x${parsed.code.toString(16)}`,
    );
  }
  const pb = decodeDagPb(block);
  if (!pb.data) {
    return { kind: "directory", links: pb.links, data: new Uint8Array(0) };
  }
  const unixfs = decodeUnixFsData(pb.data);
  if (unixfs.type === 1 || unixfs.type === 5) {
    return { kind: "directory", links: pb.links, data: unixfs.data };
  }
  return { kind: "file", links: pb.links, data: unixfs.data };
}

export async function listDirectoryLinks(
  reader: DagReader,
  dirCid: string,
  signal?: AbortSignal,
): Promise<readonly DagLink[]> {
  const node = await inspectUnixFsNode(reader, dirCid, signal);
  if (node.kind !== "directory") {
    throw new Error(`CID ${dirCid} is not a UnixFS directory`);
  }
  return node.links;
}

export async function resolvePathCid(
  reader: DagReader,
  rootCid: string,
  segments: readonly string[],
  signal?: AbortSignal,
): Promise<string | null> {
  let current = CID.parse(rootCid).toV1().toString();
  for (const segment of segments) {
    const node = await inspectUnixFsNode(reader, current, signal);
    if (node.kind !== "directory") return null;
    const match = node.links.find((link) => link.name === segment);
    if (!match) return null;
    current = match.cid;
  }
  return current;
}

export async function readUnixFsFileBytes(
  reader: DagReader,
  fileCid: string,
  maxBytes = 2 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;

  const walk = async (cidText: string): Promise<void> => {
    const node = await inspectUnixFsNode(reader, cidText, signal);
    if (node.kind === "directory") {
      throw new Error(`Expected UnixFS file but found directory: ${cidText}`);
    }
    if (node.data.byteLength > 0) {
      total += node.data.byteLength;
      if (total > maxBytes) {
        throw new Error(`UnixFS file exceeds ${maxBytes} bytes`);
      }
      chunks.push(node.data);
    }
    for (const link of node.links) {
      await walk(link.cid);
    }
  };

  await walk(fileCid);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function extractCarV1Blocks(carBytes: Uint8Array): {
  blocks: Map<string, Uint8Array>;
} {
  let pos = 0;
  const header = readVarint(carBytes, pos);
  pos = header.next + header.value;
  if (pos > carBytes.length) {
    throw new Error("Invalid CAR v1 header length");
  }
  const blocks = new Map<string, Uint8Array>();
  while (pos < carBytes.length) {
    const section = readVarint(carBytes, pos);
    pos = section.next;
    const end = pos + section.value;
    if (end > carBytes.length) {
      throw new Error("Truncated CAR v1 block section");
    }
    const sectionBytes = carBytes.subarray(pos, end);
    const version = readVarint(sectionBytes, 0);
    let cidLen: number;
    if (version.value === 1) {
      const codec = readVarint(sectionBytes, version.next);
      const hashCode = readVarint(sectionBytes, codec.next);
      const hashLen = readVarint(sectionBytes, hashCode.next);
      cidLen = hashLen.next + hashLen.value;
    } else {
      throw new Error(`Unsupported CAR CID version: ${version.value}`);
    }
    const cid = CID.decode(sectionBytes.subarray(0, cidLen)).toV1().toString();
    blocks.set(cid, sectionBytes.slice(cidLen));
    pos = end;
  }
  return { blocks };
}

export function memoryDagReader(
  blocks: ReadonlyMap<string, Uint8Array>,
): DagReader {
  return {
    async readBlock(cid, options) {
      options?.signal?.throwIfAborted();
      const key = CID.parse(cid).toV1().toString();
      const bytes = blocks.get(key);
      if (!bytes) {
        throw new Error(`Missing DAG block: ${key}`);
      }
      return Promise.resolve(bytes);
    },
  };
}
