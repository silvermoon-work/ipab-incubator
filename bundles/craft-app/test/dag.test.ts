import { describe, expect, it } from "vitest";
import { CID } from "multiformats/cid";
import {
  decodeDagPb,
  extractCarV1Blocks,
  inspectUnixFsNode,
  listDirectoryLinks,
  memoryDagReader,
  readUnixFsFileBytes,
  resolvePathCid,
} from "../src/shared/dag.js";
import { buildCarBundle, buildMarkdownBundle } from "../src/shared/samples.js";

describe("UnixFS DAG-PB & CAR v1 reader", { tags: ["unit"] }, () => {
  it("resolves nested paths, lists directory links, and reads file bytes", async () => {
    const bundle = await buildCarBundle({
      ".bundle.yaml":
        'title: "Test"\ndescription: "Test"\nentry: notes/hello.md\ntype: .bundle-type.yaml\n',
      ".bundle-type.yaml": "contentType: text/markdown\n",
      "notes/hello.md": "# Hello DAG\n",
    });
    const reader = memoryDagReader(bundle.blocks);

    const links = await listDirectoryLinks(reader, bundle.cid);
    expect(links.map((l) => l.name)).toContain("notes");

    const fileCid = await resolvePathCid(reader, bundle.cid, [
      "notes",
      "hello.md",
    ]);
    expect(fileCid).toBeTruthy();

    const fileBytes = await readUnixFsFileBytes(reader, fileCid!);
    expect(new TextDecoder().decode(fileBytes)).toBe("# Hello DAG\n");

    const missing = await resolvePathCid(reader, bundle.cid, [
      "notes",
      "nope.md",
    ]);
    expect(missing).toBeNull();

    const throughFile = await resolvePathCid(reader, bundle.cid, [
      "notes",
      "hello.md",
      "child",
    ]);
    expect(throughFile).toBeNull();
  });

  it("handles errors for missing blocks, non-directories, size caps, and invalid CAR bytes", async () => {
    const bundle = await buildMarkdownBundle("Doc", "Desc", "1234567890");
    const reader = memoryDagReader(bundle.blocks);

    const contentCid = await resolvePathCid(reader, bundle.cid, ["content.md"]);
    await expect(listDirectoryLinks(reader, contentCid!)).rejects.toThrow(
      /not a UnixFS directory/,
    );
    await expect(readUnixFsFileBytes(reader, bundle.cid)).rejects.toThrow(
      /Expected UnixFS file/,
    );
    await expect(readUnixFsFileBytes(reader, contentCid!, 4)).rejects.toThrow(
      /exceeds 4 bytes/,
    );

    const missingReader = memoryDagReader(new Map());
    await expect(inspectUnixFsNode(missingReader, bundle.cid)).rejects.toThrow(
      /Missing DAG block/,
    );

    const ac = new AbortController();
    ac.abort();
    await expect(
      reader.readBlock(bundle.cid, { signal: ac.signal }),
    ).rejects.toThrow();

    expect(() => extractCarV1Blocks(new Uint8Array([0x7f]))).toThrow(
      /Invalid CAR v1 header/,
    );
    expect(() =>
      decodeDagPb(new Uint8Array([0x12, 0x05, 0x0a, 0x01])),
    ).toThrow();

    // Verify CAR round-trip preserves root block
    const parsed = extractCarV1Blocks(bundle.carBytes);
    expect(parsed.blocks.has(CID.parse(bundle.cid).toV1().toString())).toBe(
      true,
    );

    // Unsupported codec (dag-cbor 0x71)
    const fakeCborCid =
      "bafyreigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
    const cborReader = memoryDagReader(
      new Map([[fakeCborCid, new Uint8Array([0xa0])]]),
    );
    await expect(inspectUnixFsNode(cborReader, fakeCborCid)).rejects.toThrow(
      /Unsupported UnixFS CID codec/,
    );

    // decodeDagPb skipping unknown fields (wire types 0, 1, 2, 5) & missing hash
    expect(() => decodeDagPb(new Uint8Array([0x12, 0x00]))).toThrow(
      /missing Hash/,
    );
    // field 3 varint (0x18 0x01), field 4 fixed64 (0x21 + 8 bytes), field 5 fixed32 (0x2d + 4 bytes), field 6 bytes (0x32 0x01 0x00)
    const pbWithExtras = new Uint8Array([
      0x18, 0x01, 0x21, 0, 0, 0, 0, 0, 0, 0, 0, 0x2d, 0, 0, 0, 0, 0x32, 0x01,
      0x00,
    ]);
    expect(decodeDagPb(pbWithExtras).links).toEqual([]);
    // Unsupported wire type 3
    expect(() => decodeDagPb(new Uint8Array([0x1b]))).toThrow(
      /Unsupported protobuf wire type/,
    );
    // Truncated varint & truncated CAR section & unsupported CAR CID version
    expect(() => decodeDagPb(new Uint8Array([0x80]))).toThrow(/Unexpected EOF/);
    expect(() =>
      extractCarV1Blocks(new Uint8Array([0x01, 0x00, 0x10])),
    ).toThrow(/Truncated CAR v1/);
    expect(() =>
      extractCarV1Blocks(new Uint8Array([0x01, 0x00, 0x02, 0x00, 0x00])),
    ).toThrow(/Unsupported CAR CID version/);
  });
});
