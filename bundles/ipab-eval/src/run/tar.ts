function readNullTerminatedAscii(
  buf: Uint8Array,
  start: number,
  length: number,
): string {
  let end = start;
  const max = Math.min(buf.length, start + length);
  while (end < max && buf[end] !== 0) {
    end += 1;
  }
  return Buffer.from(buf.subarray(start, end)).toString("utf8");
}

function parseOctalSize(
  buf: Uint8Array,
  start: number,
  length: number,
): number {
  const raw = readNullTerminatedAscii(buf, start, length).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid tar entry size "${raw}"`);
  }
  return parsed;
}

function parsePaxPath(data: Uint8Array): string | null {
  const text = Buffer.from(data).toString("utf8");
  let idx = 0;
  while (idx < text.length) {
    const sp = text.indexOf(" ", idx);
    if (sp < 0) break;
    const len = Number.parseInt(text.slice(idx, sp), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(sp + 1, idx + len).replace(/\n$/, "");
    if (record.startsWith("path=")) {
      return record.slice("path=".length);
    }
    idx += len;
  }
  return null;
}

function normalizeTarRelPath(raw: string): string | null {
  let cleaned = raw.replaceAll("\\", "/").replace(/^\.\//, "");
  cleaned = cleaned.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!cleaned || cleaned === ".") return null;
  const parts = cleaned.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") {
      throw new Error(`Unsafe tar path "${raw}"`);
    }
  }
  return parts.join("/");
}

/**
 * Parses a POSIX ustar/PAX tar stream in memory without writing to host disk.
 * Symlinks and hardlinks are skipped; unsafe traversal paths throw.
 */
export function parseTarArchive(archive: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let offset = 0;
  let pendingPaxPath: string | null = null;
  let pendingGnuLongName: string | null = null;

  while (offset + 512 <= archive.length) {
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (archive[offset + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const nameField = readNullTerminatedAscii(archive, offset, 100);
    const size = parseOctalSize(archive, offset + 124, 12);
    const typeFlag = archive[offset + 156];
    const prefix = readNullTerminatedAscii(archive, offset + 345, 155);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > archive.length) {
      throw new Error("Truncated tar archive entry");
    }
    const data = archive.subarray(dataStart, dataEnd);
    const paddedBlocks = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedBlocks;

    // PAX extended header ('x')
    if (typeFlag === 0x78) {
      pendingPaxPath = parsePaxPath(data);
      continue;
    }
    // GNU LongLink ('L')
    if (typeFlag === 0x4c) {
      pendingGnuLongName = Buffer.from(data)
        .toString("utf8")
        .replace(/\0+$/, "");
      continue;
    }

    const combinedName =
      pendingPaxPath ??
      pendingGnuLongName ??
      (prefix ? `${prefix}/${nameField}` : nameField);
    pendingPaxPath = null;
    pendingGnuLongName = null;

    // Only accept regular files ('0' or '\0'). Skip dirs ('5'), symlinks ('2'), hardlinks ('1').
    if (typeFlag !== 0 && typeFlag !== 0x30) {
      continue;
    }

    const safeRel = normalizeTarRelPath(combinedName);
    if (!safeRel) continue;
    files.set(safeRel, new Uint8Array(data));
  }

  return files;
}

function writeOctal(
  buf: Uint8Array,
  offset: number,
  length: number,
  value: number,
): void {
  const str = value.toString(8).padStart(length - 1, "0");
  buf.set(Buffer.from(str, "ascii").subarray(0, length - 1), offset);
  buf[offset + length - 1] = 0;
}

/**
 * Encodes a map of relative file paths to a POSIX ustar tar archive in memory.
 */
export function encodeTarArchive(
  files: ReadonlyMap<string, Uint8Array>,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const sorted = [...files.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [relPath, content] of sorted) {
    const header = new Uint8Array(512);
    const nameBytes = Buffer.from(relPath, "utf8");
    if (nameBytes.length > 100) {
      // Emit GNU LongLink header for paths > 100 bytes.
      const longHeader = new Uint8Array(512);
      longHeader.set(Buffer.from("././@LongLink", "ascii"), 0);
      writeOctal(longHeader, 100, 8, 0o644);
      writeOctal(longHeader, 108, 8, 0);
      writeOctal(longHeader, 116, 8, 0);
      writeOctal(longHeader, 124, 12, nameBytes.length + 1);
      writeOctal(longHeader, 136, 12, 0);
      longHeader.fill(0x20, 148, 156);
      longHeader[156] = 0x4c; // 'L'
      longHeader.set(Buffer.from("ustar\0", "ascii"), 257);
      longHeader.set(Buffer.from("00", "ascii"), 263);
      let lSum = 0;
      for (let i = 0; i < 512; i += 1) lSum += longHeader[i] ?? 0;
      writeOctal(longHeader, 148, 7, lSum);
      longHeader[155] = 0x20;
      chunks.push(longHeader);
      const longPad = Math.ceil((nameBytes.length + 1) / 512) * 512;
      const longData = new Uint8Array(longPad);
      longData.set(nameBytes, 0);
      chunks.push(longData);
    }
    header.set(nameBytes.subarray(0, 100), 0);
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, content.length);
    writeOctal(header, 136, 12, 0);
    header.fill(0x20, 148, 156);
    header[156] = 0x30; // '0' regular file
    header.set(Buffer.from("ustar\0", "ascii"), 257);
    header.set(Buffer.from("00", "ascii"), 263);
    let checksum = 0;
    for (let i = 0; i < 512; i += 1) checksum += header[i] ?? 0;
    writeOctal(header, 148, 7, checksum);
    header[155] = 0x20;
    chunks.push(header);

    const padded = Math.ceil(content.length / 512) * 512;
    if (padded > 0) {
      const dataBlock = new Uint8Array(padded);
      dataBlock.set(content, 0);
      chunks.push(dataBlock);
    }
  }
  // Two 512-byte zero blocks terminate a tar archive.
  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
