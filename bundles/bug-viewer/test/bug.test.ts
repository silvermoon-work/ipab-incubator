import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createViewerMcpServer } from "@ipab/viewer-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BUG_VIEW_URI,
  bugCodec,
  bugViewer,
  readMediaChunk,
  supportedTypes,
} from "../src/app.js";
import {
  CHUNK_SIZE,
  ENTRY_LIMIT,
  MEDIA_LIMIT,
  bugModel,
  decodeBase64,
  parseBug,
  referencedMedia,
} from "../src/model.js";
import { example, fixture, sessionFixture } from "./fixtures.js";

describe("portable Bug contract", { tags: ["unit"] }, () => {
  it("uses one exact type and round-trips edits and attachments without losing unrelated files", async () => {
    const { session, patches, snapshots, submitted } = await sessionFixture();
    expect(await supportedTypes(bugViewer)).toHaveLength(1);
    expect((await supportedTypes(bugViewer))[0]!.typeCid).toBe(
      session.bundle.typeCid,
    );
    const previous = session.model.bug;
    const edited = { ...previous, title: "Changed", priority: "P0" as const };
    await session.apply("update_bug", { previous, bug: edited });
    const input = {
      previous: edited,
      section: edited.reproSteps.length + 1,
      media: {
        contentType: "video/webm" as const,
        alt: "Reproduction recording",
      },
      data: Buffer.from("video bytes").toString("base64"),
    };
    await session.apply("attach_media", input);
    const saved = await session.save();
    expect(saved.status).toBe("saved");
    if (saved.status !== "saved") throw new Error("Expected saved");
    expect(saved.revision).toBe(2);
    const path = session.model.bug.actual.media[0]!.path;
    expect(path).toMatch(/^media\/[a-f0-9]{64}\.webm$/);
    expect(Buffer.from(snapshots.get(saved.bundleCid)![path]!).toString()).toBe(
      "video bytes",
    );
    expect(snapshots.get(saved.bundleCid)!["companion.txt"]).toEqual(
      (await fixture()).files["companion.txt"],
    );
    expect(Object.keys(patches[0]!)).toEqual(["bug.json", path]);
    expect(await session.save()).toMatchObject({
      status: "unchanged",
      bundleCid: saved.bundleCid,
    });
    await session.close();
    expect(submitted).toEqual([saved.bundleCid]);
  });

  it("preserves original media links, replaces changed bytes and rejects missing or empty files", async () => {
    const bug = await example();
    const media = {
      path: "media/screenshot.png",
      contentType: "image/png" as const,
      alt: "Screenshot",
    };
    bug.actual.media.push(media);
    const encoded = new TextEncoder().encode(JSON.stringify(bug));
    const source = await fixture({
      "bug.json": encoded,
      [media.path]: new Uint8Array([1, 2, 3]),
    });
    const model = bugModel.parse(await bugCodec.load(source.bundle, {}));
    expect(source.paths).toEqual(["bug.json", media.path]);
    model.bug.title = "New title";
    expect(
      Object.keys(await bugCodec.save!(model, { bundle: source.bundle })),
    ).toEqual(["bug.json"]);
    model.media[media.path] = "BA==";
    const patch = await bugCodec.save!(model, { bundle: source.bundle });
    expect([...patch[media.path]!]).toEqual([4]);
    await expect(
      bugCodec.load((await fixture({ "bug.json": encoded })).bundle, {}),
    ).rejects.toThrow("Missing file");
    await expect(
      bugCodec.load(
        (await fixture({ "bug.json": encoded, [media.path]: new Uint8Array() }))
          .bundle,
        {},
      ),
    ).rejects.toThrow("Empty media");
  });

  it("rejects malformed entries, unsafe paths, unknown fields and incomplete reports", async () => {
    const bug = await example();
    for (const value of [
      { ...bug, title: "  " },
      { ...bug, version: 2 },
      { ...bug, priority: "urgent" },
      { ...bug, severity: "P0" },
      { ...bug, reproSteps: [] },
      { ...bug, extension: true },
      { ...bug, product: { name: "" } },
      {
        ...bug,
        actual: {
          text: "Actual",
          media: [{ path: "../secret", contentType: "image/png", alt: "x" }],
        },
      },
      {
        ...bug,
        actual: {
          text: "Actual",
          media: [
            {
              path: "https://example.com/x.png",
              contentType: "image/png",
              alt: "x",
            },
          ],
        },
      },
      {
        ...bug,
        actual: {
          text: "Actual",
          media: [
            { path: "media/x.svg", contentType: "image/svg+xml", alt: "x" },
          ],
        },
      },
    ])
      expect(() => parseBug(value)).toThrow();
    const { bundle } = await fixture();
    for (const bytes of [
      new Uint8Array([255]),
      new TextEncoder().encode("{"),
      new Uint8Array(ENTRY_LIMIT + 1),
    ]) {
      await expect(
        bugCodec.load((await fixture({ "bug.json": bytes })).bundle, {}),
      ).rejects.toThrow();
    }
    await expect(
      bugCodec.load(bundle, { signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    await expect(
      bugCodec.save!(
        { bug, media: {} },
        { bundle, signal: AbortSignal.abort() },
      ),
    ).rejects.toThrow();
    expect(() =>
      parseBug({
        ...bug,
        reproSteps: Array.from({ length: 10 }, () => ({
          text: "x".repeat(3000),
          media: [],
        })),
      }),
    ).toThrow("24 KiB");
  });

  it("enforces complete and consistent media, canonical encoding and the aggregate size limit", async () => {
    const bug = await example();
    const first = {
      path: "media/x.png",
      contentType: "image/png" as const,
      alt: "x",
    };
    bug.actual.media.push(first);
    bug.expected.media.push({ ...first, contentType: "video/mp4" });
    expect(() => referencedMedia(bug)).toThrow("Conflicting");
    bug.expected.media = [{ ...first }];
    expect(referencedMedia(bug)).toHaveLength(1);
    expect(() => bugModel.parse({ bug, media: {} })).toThrow("match");
    expect(() =>
      bugModel.parse({ bug, media: { "media/other": "eA==" } }),
    ).toThrow("Missing media");
    expect(() => bugModel.parse({ bug, media: { [first.path]: "" } })).toThrow(
      "Empty media",
    );
    expect(() => decodeBase64("eA")).toThrow("Invalid media base64");
    expect(() => decodeBase64("!")).toThrow();
    const data = Buffer.alloc(MEDIA_LIMIT, 1).toString("base64");
    expect(bugModel.parse({ bug, media: { [first.path]: data } }).bug).toEqual(
      bug,
    );
    expect(() =>
      bugModel.parse({
        bug,
        media: {
          [first.path]: Buffer.alloc(MEDIA_LIMIT + 1).toString("base64"),
        },
      }),
    ).toThrow("32 MiB");
  });

  it("rejects stale drafts, arbitrary new references, failed attachment transactions, and invalid media reads", async () => {
    const { session } = await sessionFixture();
    const previous = session.model.bug;
    await session.apply("update_bug", {
      previous,
      bug: { ...previous, title: "Other tab" },
    });
    await expect(
      session.apply("update_bug", { previous, bug: previous }),
    ).rejects.toThrow("another tab");
    const current = session.model.bug;
    await expect(
      session.apply("update_bug", {
        previous: current,
        bug: {
          ...current,
          actual: {
            text: "x",
            media: [
              { path: "media/unread.png", contentType: "image/png", alt: "x" },
            ],
          },
        },
      }),
    ).rejects.toThrow("attach_media");
    for (const [section, data] of [
      [25, "eA=="],
      [0, ""],
    ] as const) {
      await expect(
        session.apply("attach_media", {
          previous: current,
          section,
          data,
          media: { contentType: "image/png", alt: "x" },
        }),
      ).rejects.toThrow();
    }
    expect(session.revision).toBe(1);
    expect(session.model.media).toEqual({});

    // Attach multi-chunk media and verify chunked read_media + bounds
    const payload = Buffer.alloc(CHUNK_SIZE + 1, 2);
    await session.apply("attach_media", {
      previous: current,
      section: 0,
      media: { contentType: "video/mp4", alt: "Recording" },
      data: payload.toString("base64"),
    });
    const path = session.model.bug.reproSteps[0]!.media[0]!.path;
    expect(readMediaChunk(session.model, { path, offset: CHUNK_SIZE })).toEqual(
      {
        data: "Ag==",
        size: CHUNK_SIZE + 1,
      },
    );
    expect(() => readMediaChunk(session.model, { path, offset: 1 })).toThrow(
      "offset",
    );
    expect(() =>
      readMediaChunk(session.model, { path, offset: CHUNK_SIZE * 2 }),
    ).toThrow("offset");
    expect(() =>
      readMediaChunk(session.model, { path: "media/other.mp4", offset: 0 }),
    ).toThrow("not referenced");
    await session.abort();
  });

  it("exposes Viewer MCP queries, operators, multi-file view resource, save, and close", async () => {
    const { session, submitted } = await sessionFixture();
    const html = await readFile(
      new URL("../index.html", import.meta.url),
      "utf8",
    );
    const server = createViewerMcpServer(bugViewer, session, {
      readAppAsset: (path) => {
        expect(path).toBe("resources/mcp/index.html");
        return Promise.resolve(new TextEncoder().encode(html));
      },
    });
    const client = new Client({ name: "bug-test", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(right);
      await client.connect(left);
      const definitions = (await client.listTools()).tools;
      const tools = definitions.map((tool) => tool.name);
      for (const name of ["read_bug", "read_media"]) {
        expect(definitions.find((tool) => tool.name === name)).toMatchObject({
          annotations: { readOnlyHint: true },
          _meta: { ui: { visibility: ["model", "app"] } },
        });
      }
      for (const name of [
        "update_bug",
        "attach_media",
        "save",
        "load_bundle",
        "set_citations",
      ]) {
        expect(definitions.find((tool) => tool.name === name)).toMatchObject({
          _meta: { ui: { visibility: ["model"] } },
        });
      }
      expect(tools).toEqual(
        expect.arrayContaining([
          "read_bug",
          "read_media",
          "update_bug",
          "attach_media",
          "session_state",
          "save",
          "load_bundle",
          "set_citations",
          "close",
        ]),
      );
      const view = await client.readResource({ uri: BUG_VIEW_URI });
      expect(view.contents[0]!.mimeType).toBe("text/html;profile=mcp-app");
      const text = z.object({ text: z.string() }).parse(view.contents[0]).text;
      expect(text).toContain('href="bug.css"');
      expect(text).toContain('src="bug.js"');
      const read = await client.callTool({ name: "read_bug", arguments: {} });
      expect(read.isError).not.toBe(true);
      const previous = z
        .object({ bug: z.unknown() })
        .parse(read.structuredContent).bug;
      const attached = await client.callTool({
        name: "attach_media",
        arguments: {
          previous,
          section: 0,
          media: { contentType: "image/png", alt: "Shot" },
          data: "AQID",
        },
      });
      expect(attached.isError).not.toBe(true);
      const path = session.model.bug.reproSteps[0]!.media[0]!.path;
      const chunk = await client.callTool({
        name: "read_media",
        arguments: { path, offset: 0 },
      });
      expect(chunk.structuredContent).toEqual({ data: "AQID", size: 3 });
      const revision = session.revision;
      const citations = await client.callTool({
        name: "set_citations",
        arguments: {
          citations: [{ locator: "bug.title", ref: 1 }],
          panelOpen: true,
          picking: true,
          focus: 1,
          scroll: false,
        },
      });
      expect(citations.isError).not.toBe(true);
      expect(session.state().meta.citations).toMatchObject({
        citations: [{ locator: "bug.title", ref: 1 }],
        panelOpen: true,
        picking: true,
        focus: 1,
      });
      expect(session.revision).toBe(revision);
      expect(session.dirty).toBe(true);
      const denied = await client.callTool({
        name: "load_bundle",
        arguments: { bundleCid: session.bundle.cid },
      });
      expect(denied.isError).toBe(true);
      const saved = await client.callTool({ name: "save", arguments: {} });
      expect(saved.structuredContent).toMatchObject({ status: "saved" });
      const previousCid = session.confirmedCid;
      await session.apply("update_bug", {
        previous: session.model.bug,
        bug: { ...session.model.bug, title: "Unsaved Agent edit" },
      });
      const loaded = await client.callTool({
        name: "load_bundle",
        arguments: { bundleCid: previousCid, force: true },
      });
      expect(loaded.isError).not.toBe(true);
      expect(session.dirty).toBe(false);
      expect(session.model.bug.title).not.toBe("Unsaved Agent edit");
      const closed = await client.callTool({ name: "close", arguments: {} });
      expect(closed.structuredContent).toMatchObject({ status: "closed" });
      expect(submitted).toHaveLength(1);
    } finally {
      await client.close();
      await server.close();
      await session.close();
    }
  });
});
