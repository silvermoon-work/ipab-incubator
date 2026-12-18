import { describe, expect, it } from "vitest";
import type { ViewerBundleReader } from "@ipab/viewer-sdk";
import {
  wikiBundleType,
  wikiCodec,
  wikiModelParser,
  readPageQuery,
  searchWikiQuery,
  getWikiOverviewQuery,
  navigatePageQuery,
  resetActivePageState,
  updatePageOperator,
} from "../src/server/app.js";
import {
  getFullWikiModel,
  loadWikiBundle,
  MAX_PAGE_BYTES,
  saveWikiBundle,
  updateWikiPage,
} from "../src/server/load.js";
import { buildWikiModel, toLightWikiModel } from "../src/shared/wiki-index.js";

function bundle(
  files: Record<string, string | Uint8Array>,
): ViewerBundleReader {
  return {
    cid: "load-fixture",
    typeCid: "wiki-type",
    type: wikiBundleType,
    manifest: {
      title: "Test",
      description: "",
      entry: "wiki.yaml",
      type: ".bundle-type.yaml",
    },
    files: Object.keys(files),
    readFile(path) {
      const value = files[path];
      if (value === undefined)
        return Promise.reject(new Error(`Missing ${path}`));
      return Promise.resolve(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              typeof value === "string"
                ? new TextEncoder().encode(value)
                : value,
            );
            controller.close();
          },
        }),
      );
    },
  };
}

describe("wiki bundle loading", { tags: ["unit"] }, () => {
  it("loads referenced attachments while ignoring private files and handles a reader failure", async () => {
    const reader = bundle({
      "wiki.yaml":
        "title: Attachments\nhome: data.json\nnav:\n  - title: Data\n    items:\n      - title: Plain\n        path: plain.txt\n      - title: Missing\n        path: gone.txt",
      "data.json": "{}",
      "plain.txt": "text",
      ".hidden.md": "# Hidden",
      "notes.md": "# Notes",
    });
    const loaded = await loadWikiBundle(reader);
    expect(loaded.pageIndex).not.toHaveProperty(".hidden.md");
    expect(loaded.pageIndex).not.toHaveProperty("gone.txt");
    expect(getFullWikiModel(loaded).pages["plain.txt"]?.content).toBe("text");
    expect(
      getFullWikiModel(structuredClone(loaded)).pages["notes.md"]?.content,
    ).toBe("# Notes");
    expect(wikiModelParser.parse(loaded)).toBe(loaded);
    expect(() => wikiModelParser.parse({})).toThrow(/Invalid wiki/);
    await expect(
      loadWikiBundle({
        ...reader,
        readFile: () => Promise.reject(new Error("storage offline")),
      }),
    ).rejects.toThrow("storage offline");
    await expect(
      wikiCodec.load(reader, {
        signal: AbortSignal.abort(new Error("cancelled")),
      }),
    ).rejects.toThrow("cancelled");
  });

  it("rejects malformed, oversized and invalid UTF-8 wiki files", async () => {
    await expect(
      loadWikiBundle(bundle({ "wiki.yaml": "home: page.md", "page.md": "" })),
    ).rejects.toThrow();
    await expect(
      loadWikiBundle(bundle({ "wiki.yaml": "x".repeat(512 * 1024 + 1) })),
    ).rejects.toThrow();
    await expect(
      loadWikiBundle(
        bundle({
          "wiki.yaml": "title: Wiki\nhome: page.md",
          "page.md": new Uint8Array([0xff]),
        }),
      ),
    ).rejects.toThrow(/valid UTF-8/);
    await expect(
      loadWikiBundle(
        bundle({
          "wiki.yaml": "title: Wiki\nhome: page.md",
          "page.md": "x".repeat(2 * 1024 * 1024 + 1),
        }),
      ),
    ).rejects.toThrow();
  });

  it("bounds UTF-8 edits, preserves BOMs, and rejects unavailable snapshots and metadata writes", async () => {
    const reader = bundle({
      "wiki.yaml": "title: Editing\nhome: home.md",
      "home.md": "# Home",
    });
    const original = await loadWikiBundle(reader);
    const content = "\u00e9".repeat(MAX_PAGE_BYTES / 2);
    const updated = updateWikiPage(original, "home.md", content);
    expect(updated.initialPage.sizeBytes).toBe(MAX_PAGE_BYTES);
    expect(() => updateWikiPage(original, "home.md", content + "a")).toThrow(
      /exceeds .* bytes/,
    );
    expect(() => updateWikiPage(original, "home.md", "\ud800")).toThrow(
      /valid Unicode/,
    );
    expect(() => updateWikiPage(original, "missing.md", "")).toThrow(
      /not found/,
    );
    expect(() => updateWikiPage(original, "../home.md", "")).toThrow();
    expect(() =>
      updateWikiPage({ ...original, contentKey: "unavailable" }, "home.md", ""),
    ).toThrow(/snapshot is unavailable/);
    const metadata = await loadWikiBundle(
      bundle({
        "wiki.yaml": "title: Metadata\nhome: wiki.yaml",
      }),
    );
    expect(() => updateWikiPage(metadata, "wiki.yaml", "")).toThrow(/metadata/);
    const bom = updateWikiPage(original, "home.md", "\ufeff# New");
    const patch = await saveWikiBundle(bom, { bundle: reader });
    const roundtrip = await loadWikiBundle(
      bundle({
        "wiki.yaml": "title: Editing\nhome: home.md",
        ...patch,
      }),
    );
    expect(roundtrip).toEqual(bom);
    const empty = updateWikiPage(original, "home.md", "");
    expect(empty.initialPage.content).toBe("");
    expect(empty.initialPage.sizeBytes).toBe(0);
    expect(updateWikiPage(original, "home.md", "# Home")).toEqual(original);
    expect(
      Object.keys(await saveWikiBundle(original, { bundle: reader })),
    ).toEqual([]);
    await expect(
      saveWikiBundle(updated, {
        bundle: reader,
        signal: AbortSignal.abort(new Error("cancelled save")),
      }),
    ).rejects.toThrow("cancelled save");
    expect(() =>
      updatePageOperator.apply(
        original,
        { path: "home.md", content: "" },
        { signal: AbortSignal.abort(new Error("cancelled edit")) },
      ),
    ).toThrow("cancelled edit");
    expect(() =>
      updatePageOperator.input.parse({ path: "home.md", content: 1 }),
    ).toThrow();
  });

  it("retains a usable home-page projection when handed an uncached transport model", async () => {
    const model = toLightWikiModel(
      buildWikiModel({
        contentKey: "uncached",
        manifest: { title: "Local", home: "home.md" },
        files: [{ path: "home.md", content: "# Local", sizeBytes: 7 }],
      }),
    );
    expect(getFullWikiModel(model).pages["home.md"]?.content).toBe("# Local");
    const context = {
      sessionId: "isolated",
      revision: 0,
      signal: new AbortController().signal,
    };
    expect(
      (await readPageQuery.execute(model, { path: "home" }, context))
        .structuredContent?.path,
    ).toBe("home.md");
    expect(() =>
      readPageQuery.execute(model, { path: "missing.md" }, context),
    ).toThrow(/not found/);
    expect(() =>
      readPageQuery.execute(model, { path: "missing" }, context),
    ).toThrow(/not found/);
    const result = await searchWikiQuery.execute(
      model,
      { query: "absent" },
      context,
    );
    expect(result.structuredContent).toMatchObject({ totalHits: 0 });
    expect(
      (await searchWikiQuery.execute(model, { query: "local" }, context))
        .structuredContent,
    ).toMatchObject({ totalHits: 1 });
    expect(
      (await getWikiOverviewQuery.execute(model, {}, context)).structuredContent
        ?.activePath,
    ).toBe("home.md");
    await navigatePageQuery.execute(model, { path: "home.md" }, context);
    expect(
      (await navigatePageQuery.execute(model, { path: "home.md" }, context))
        .structuredContent?.activeSeq,
    ).toBe(0);
    resetActivePageState("isolated");
    resetActivePageState(null);
  });
});
