import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { encodeSchema } from "@ipab/bundle/data";
import {
  createViewerSession,
  createViewerMcpServer,
  type ViewerStorage,
  type ViewerTargetHostSaveResult,
} from "@ipab/viewer-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  DRAFT_VIEW_URI,
  applyDraftUpdate,
  draftViewer,
  readDraftOutputSchema,
  supportedTypes,
} from "../src/app.js";
import { checkAttachments, draftCodec } from "../src/format.js";
import {
  contribution,
  draftSchema,
  hashDraft,
  validateSubmission,
} from "../src/model.js";
import type { Draft } from "../src/model.js";

const blank: Draft = {
  kind: "weekly-contribution",
  version: 1,
  title: "",
  body: "",
};
const filled: Draft = {
  ...blank,
  title: "A useful change",
  body: "What happened.\n\nWhy it matters.",
};
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));

async function fixture(
  value: Draft = blank,
  options: {
    target?: { uri: string; writable: boolean };
    onSaveTarget?: (params: {
      cid: string;
      expectCid: string;
    }) => Promise<ViewerTargetHostSaveResult>;
  } = {},
) {
  const typeCid = (await encodeSchema(draftCodec.type)).cid.toString();
  const original = (
    await encodeSchema({
      contentType: "application/json",
      schema: { const: "original" },
    })
  ).cid.toString();
  const states = new Map<string, Record<string, Uint8Array>>([
    [
      original,
      { "draft.json": bytes(value), "companion.txt": new Uint8Array([17, 18]) },
    ],
  ]);
  let submitted: string | undefined;
  let currentRemoteCid = original;
  const storage: ViewerStorage = {
    open(cid) {
      const files = states.get(cid);
      if (!files) throw new Error("Missing snapshot");
      return Promise.resolve({
        cid,
        typeCid,
        type: draftCodec.type,
        manifest: {
          title: "Weekly Contribution Draft",
          description: "",
          entry: "draft.json",
          type: ".bundle-type.yaml",
        },
        files: Object.keys(files),
        readFile(path) {
          const entry = files[path];
          if (!entry) return Promise.reject(new Error("Missing file"));
          return Promise.resolve(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(entry);
                controller.close();
              },
            }),
          );
        },
      });
    },
    async save({ baseCid, files }) {
      const cid = (
        await encodeSchema({
          contentType: "application/json",
          schema: { const: states.size },
        })
      ).cid.toString();
      states.set(cid, { ...states.get(baseCid), ...files });
      return cid;
    },
    submit(cid) {
      submitted = cid;
      return Promise.resolve();
    },
    ...(options.target
      ? {
          getOpenTarget: () =>
            Promise.resolve({
              ...options.target!,
              baseCid: currentRemoteCid,
            }),
          saveOpenTarget: ({ cid, expectCid }) => {
            if (options.onSaveTarget) {
              return options.onSaveTarget({ cid, expectCid });
            }
            if (expectCid !== currentRemoteCid) {
              return Promise.resolve({
                status: "conflict",
                uri: options.target!.uri,
                baseCid: expectCid,
                localCid: cid,
                remoteCid: currentRemoteCid,
              });
            }
            const previousCid = currentRemoteCid;
            currentRemoteCid = cid;
            return Promise.resolve({
              status: "saved",
              uri: options.target!.uri,
              cid,
              previousCid,
            });
          },
        }
      : {}),
  };
  const session = await createViewerSession({
    viewer: draftViewer,
    bundleCid: original,
    storage,
  });
  return {
    session,
    storage,
    states,
    original,
    submitted: () => submitted,
    advanceRemote(cid: string) {
      currentRemoteCid = cid;
    },
  };
}

describe("Weekly contribution draft", { tags: ["unit"] }, () => {
  it("reports unchanged save on unmodified draft, blocks incomplete handoff, and submits inputCid on close", async () => {
    const work = await fixture();
    expect(await supportedTypes(draftViewer)).toHaveLength(1);
    expect(await work.session.save()).toMatchObject({
      status: "unchanged",
      bundleCid: work.original,
    });
    expect(validateSubmission(blank).errors).toHaveLength(2);
    await expect(
      work.session.query("prepare_contribution", {}),
    ).rejects.toThrow("title");
    await work.session.close();
    expect(work.submitted()).toBe(work.original);
  });

  it("preserves authors omission, explicit clearing and order in exported fields", () => {
    expect(contribution(filled).fields).not.toHaveProperty("authors");
    expect(contribution({ ...filled, authors: [] }).fields.authors).toEqual([]);
    expect(
      contribution({ ...filled, authors: ["Second", "First"] }).fields.authors,
    ).toEqual(["Second", "First"]);
    expect(() => draftSchema.parse({ ...filled, authors: [" "] })).toThrow();
    expect(() =>
      draftSchema.parse({ ...filled, authors: Array<string>(21).fill("a") }),
    ).toThrow();
  });

  it("checks Unicode boundaries, safe links, unknown fields and attachment references", () => {
    expect(
      draftSchema.parse({ ...filled, title: "😀".repeat(2000) }).title,
    ).toHaveLength(4000);
    expect(() =>
      draftSchema.parse({ ...filled, title: "😀".repeat(2001) }),
    ).toThrow();
    expect(
      draftSchema.parse({ ...filled, body: "x".repeat(200000) }).body.length,
    ).toBe(200000);
    expect(() =>
      draftSchema.parse({ ...filled, body: "x".repeat(200001) }),
    ).toThrow();
    expect(() =>
      draftSchema.parse({ ...filled, externalLink: "javascript:alert(1)" }),
    ).toThrow();
    expect(() =>
      draftSchema.parse({ ...filled, token: "not allowed" }),
    ).toThrow();
    const file = {
      id: "image",
      path: "assets/image.png",
      mediaType: "image/png",
    };
    expect(() =>
      draftSchema.parse({ ...filled, attachments: [file, file] }),
    ).toThrow("Duplicate");
    expect(() =>
      draftSchema.parse({
        ...filled,
        attachments: [{ ...file, path: "assets/../secret" }],
      }),
    ).toThrow();
  });

  it("rejects stale queued writes, preserves CAS conflict handling on save, and roundtrips companion files", async () => {
    const work = await fixture(blank, {
      target: { uri: "ipab://local/drafts/weekly", writable: true },
    });
    const before = readDraftOutputSchema.parse(
      (await work.session.query("read_draft", {})).structuredContent,
    );
    await work.session.apply("update_draft", {
      expectedModelHash: before.hash,
      draft: filled,
    });
    await expect(
      work.session.apply("update_draft", {
        expectedModelHash: before.hash,
        draft: { ...filled, title: "Stale" },
      }),
    ).rejects.toThrow("conflict");

    // Simulate remote CAS conflict first
    work.advanceRemote("bafyremoteconflict");
    const conflict = await work.session.save();
    expect(conflict).toMatchObject({
      status: "conflict",
      uri: "ipab://local/drafts/weekly",
      remoteCid: "bafyremoteconflict",
    });

    // Save with matching expectCid succeeds
    const snapshot = await work.session.save({
      expectCid: "bafyremoteconflict",
    });
    expect(snapshot.status).toBe("saved");
    if (snapshot.status !== "saved") throw new Error("Expected saved");
    expect(snapshot.bundleCid).not.toBe(work.original);
    expect(work.states.get(snapshot.bundleCid)?.["companion.txt"]).toEqual(
      new Uint8Array([17, 18]),
    );

    const reopened = await createViewerSession({
      viewer: draftViewer,
      storage: work.storage,
      bundleCid: snapshot.bundleCid,
    });
    expect(reopened.model).toEqual(filled);
    expect(
      (await reopened.query("prepare_contribution", {})).structuredContent,
    ).toMatchObject({
      fields: { title: filled.title },
    });
    await reopened.abort();
    await work.session.close();
    expect(work.submitted()).toBe(snapshot.bundleCid);
  });

  it("prevents changing attachment references without mutating the previous model", () => {
    const snapshot = structuredClone(filled);
    expect(() =>
      applyDraftUpdate(filled, {
        expectedModelHash: hashDraft(filled),
        draft: { ...filled, attachments: [] },
      }),
    ).toThrow("read-only");
    expect(filled).toEqual(snapshot);
  });

  it("rejects missing and signature-mismatched attachment bytes", async () => {
    const work = await fixture();
    const bundle = await work.storage.open(work.original, {});
    const draft: Draft = {
      ...filled,
      attachments: [
        { id: "bad", path: "assets/bad.png", mediaType: "image/png" },
      ],
    };
    await expect(checkAttachments(bundle, draft)).rejects.toThrow(
      "Missing attachment",
    );
    const forged = {
      ...bundle,
      files: ["assets/bad.png"],
      readFile: () =>
        Promise.resolve(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]));
              controller.close();
            },
          }),
        ),
    };
    await expect(checkAttachments(forged, draft)).rejects.toThrow("signature");
    await work.session.abort();
  });

  it.each([
    ["image/png", [137, 80, 78, 71, 13, 10, 26, 10]],
    ["image/jpeg", [255, 216, 255, 0]],
    ["image/webp", [...new TextEncoder().encode("RIFF0000WEBP")]],
    ["video/mp4", [0, 0, 0, 20, ...new TextEncoder().encode("ftypisom")]],
  ] as const)(
    "accepts %s signatures and rejects truncated files",
    async (mediaType, values) => {
      const work = await fixture();
      const original = await work.storage.open(work.original, {});
      const path = "assets/media";
      const value: Draft = {
        ...filled,
        attachments: [{ id: "media", path, mediaType }],
      };
      const bundle = (data: Uint8Array) => ({
        ...original,
        files: [path],
        readFile: () =>
          Promise.resolve(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(data);
                controller.close();
              },
            }),
          ),
      });
      await expect(
        checkAttachments(
          bundle(new Uint8Array(values)),
          value,
          new AbortController().signal,
        ),
      ).resolves.toBeUndefined();
      await expect(
        checkAttachments(bundle(new Uint8Array(values.slice(0, 1))), value),
      ).rejects.toThrow("signature");
      await work.session.close();
    },
  );

  it("enforces encoded entry byte budgets and cancellation, independently of character limits", async () => {
    const work = await fixture();
    const bundle = await work.storage.open(work.original, {});
    await expect(
      draftCodec.load(bundle, { signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    const large: Draft = { ...filled, body: "\u0000".repeat(200000) };
    expect(draftSchema.parse(large).body.length).toBe(200000);
    expect(() => draftCodec.save!(large, { bundle })).toThrow("1 MiB");
    expect(() =>
      draftSchema.parse({ ...filled, externalLink: "not a URL" }),
    ).toThrow("HTTP");
    await work.session.close();
  });

  it("ships offline non-publishing index.html with relative script entry", async () => {
    const html = await readFile(
      new URL("../index.html", import.meta.url),
      "utf8",
    );
    const normalized = html.replace(/\s+/g, " ");
    expect(normalized).toContain("Weekly Draft Viewer");
    expect(normalized).toContain("Nothing here submits to Weekly");
    expect(normalized).toContain('<script src="draft.js" defer></script>');
    expect(html).not.toMatch(/https?:\/\/[^"\s]*\.js/i);
  });

  it("exposes read-only app queries and Agent-only edit, save, load_bundle and citations tools", async () => {
    const work = await fixture(filled);
    const html = await readFile(
      new URL("../index.html", import.meta.url),
      "utf8",
    );
    const server = createViewerMcpServer(draftViewer, work.session, {
      readAppAsset: (path) => {
        expect(path).toBe("resources/mcp/index.html");
        return Promise.resolve(new TextEncoder().encode(html));
      },
    });
    const client = new Client({ name: "weekly-test", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(right);
      await client.connect(left);
      const tools = (await client.listTools()).tools;
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          "read_draft",
          "validate_submission",
          "prepare_contribution",
          "update_draft",
          "session_state",
          "save",
          "load_bundle",
          "set_citations",
          "close",
        ]),
      );
      for (const name of [
        "read_draft",
        "validate_submission",
        "prepare_contribution",
      ]) {
        expect(tools.find((tool) => tool.name === name)).toMatchObject({
          annotations: { readOnlyHint: true },
          _meta: { ui: { visibility: ["model", "app"] } },
        });
      }
      for (const name of [
        "update_draft",
        "save",
        "load_bundle",
        "set_citations",
      ]) {
        expect(tools.find((tool) => tool.name === name)?._meta).toMatchObject({
          ui: { visibility: ["model"] },
        });
      }
      const view = await client.readResource({ uri: DRAFT_VIEW_URI });
      expect(view.contents[0]!.mimeType).toBe("text/html;profile=mcp-app");
      expect(
        z.object({ text: z.string() }).parse(view.contents[0]).text,
      ).toContain("Weekly Draft Viewer");
      await client.callTool({
        name: "update_draft",
        arguments: {
          expectedModelHash: hashDraft(filled),
          draft: { ...filled, title: "Agent edit" },
        },
      });
      const response = await client.callTool({
        name: "read_draft",
        arguments: {},
      });
      expect(JSON.stringify(response)).toContain("Agent edit");
      expect(
        (
          await client.callTool({
            name: "update_draft",
            arguments: { expectedModelHash: hashDraft(filled), draft: filled },
          })
        ).isError,
      ).toBe(true);
      expect(
        (await client.callTool({ name: "validate_submission", arguments: {} }))
          .isError,
      ).not.toBe(true);
      expect(
        (await client.callTool({ name: "prepare_contribution", arguments: {} }))
          .isError,
      ).not.toBe(true);
      const beforeCitations = work.session.state();
      expect(
        (
          await client.callTool({
            name: "set_citations",
            arguments: {
              citations: [
                { locator: "draft.title" },
                { locator: "draft.body.1" },
              ],
              panelOpen: true,
              picking: true,
              focus: 2,
              scroll: false,
            },
          })
        ).isError,
      ).not.toBe(true);
      expect(work.session.state()).toMatchObject({
        model: beforeCitations.model,
        meta: {
          revision: beforeCitations.meta.revision,
          dirty: true,
          citations: {
            seq: 1,
            panelOpen: true,
            picking: true,
            focus: 2,
            scroll: false,
            citations: [
              { locator: "draft.title" },
              { locator: "draft.body.1" },
            ],
          },
        },
      });
      for (const force of [undefined, false]) {
        expect(
          (
            await client.callTool({
              name: "load_bundle",
              arguments: {
                bundleCid: work.original,
                ...(force === undefined ? {} : { force }),
              },
            })
          ).isError,
        ).toBe(true);
        expect(work.session.model.title).toBe("Agent edit");
      }
      expect(
        (await client.callTool({ name: "save", arguments: {} })).isError,
      ).not.toBe(true);
      const savedCid = work.session.confirmedCid;
      await work.session.apply("update_draft", {
        expectedModelHash: hashDraft(work.session.model),
        draft: { ...filled, title: "Unsaved Agent edit" },
      });
      expect(
        (
          await client.callTool({
            name: "load_bundle",
            arguments: { bundleCid: work.original, force: true },
          })
        ).isError,
      ).not.toBe(true);
      expect(work.session.model).toEqual(filled);
      expect(work.session.state().meta).toMatchObject({
        dirty: false,
        confirmedCid: work.original,
        bundle: { cid: work.original },
      });
      expect(
        (
          await client.callTool({
            name: "load_bundle",
            arguments: { bundleCid: savedCid },
          })
        ).isError,
      ).not.toBe(true);
      expect(work.session.model.title).toBe("Agent edit");
      expect(
        (await client.callTool({ name: "close", arguments: {} })).isError,
      ).not.toBe(true);
      expect(work.submitted()).toBeDefined();
    } finally {
      await client.close();
      await server.close();
      await work.session.close();
    }
  });
});
