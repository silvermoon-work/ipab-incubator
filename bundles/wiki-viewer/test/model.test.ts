import { describe, expect, it } from "vitest";
import {
  isWikiModel,
  isWikiPageRecord,
  isWikiSearchHit,
  parseWikiManifest,
} from "../src/shared/model.js";
import { buildWikiModel, toLightWikiModel } from "../src/shared/wiki-index.js";

describe("wiki transport validation", { tags: ["unit"] }, () => {
  it("accepts loaded payloads and rejects malformed records at the transport boundary", () => {
    const full = buildWikiModel({
      contentKey: "validation",
      manifest: { title: "Wiki", home: "home.md" },
      files: [{ path: "home.md", content: "# Home", sizeBytes: 6 }],
    });
    const model = toLightWikiModel(full);
    expect(isWikiModel(model)).toBe(true);
    for (const value of [
      null,
      [],
      "invalid",
      {},
      { ...model, stats: null },
      { ...model, stats: {} },
      { ...model, initialPage: {} },
    ]) {
      expect(isWikiModel(value)).toBe(false);
    }
    for (const value of [
      null,
      {},
      { ...model.initialPage, kind: "binary" },
      { ...model.initialPage, headings: null },
    ]) {
      expect(isWikiPageRecord(value)).toBe(false);
    }
    expect(isWikiPageRecord({ ...model.initialPage, kind: "text" })).toBe(true);
    const hit = {
      path: "home.md",
      title: "Home",
      score: 1,
      snippet: "Home",
      matchedInTitle: true,
    };
    expect(isWikiSearchHit(hit)).toBe(true);
    for (const value of [
      null,
      [],
      {},
      { ...hit, snippet: 1 },
      { ...hit, score: "1" },
    ])
      expect(isWikiSearchHit(value)).toBe(false);
    expect(() => parseWikiManifest({ title: "Wiki", home: "" })).toThrow();
    expect(() =>
      parseWikiManifest({ title: "Wiki", home: "home.md", unknown: true }),
    ).toThrow();
  });
});
