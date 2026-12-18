import { describe, expect, it } from "vitest";
import { buildWikiModel, toLightWikiModel } from "../src/shared/wiki-index.js";
import {
  citationPage,
  isWikiCitationValid,
  wikiTarget,
} from "../src/web/citations.js";

describe("citation helpers", { tags: ["unit"] }, () => {
  it("parses wiki citation pages and validates locators against the wiki model", () => {
    const model = toLightWikiModel(
      buildWikiModel({
        contentKey: "cit-test",
        manifest: { title: "Wiki", home: "docs/hello world.md" },
        files: [
          { path: "docs/hello world.md", content: "# Hello", sizeBytes: 7 },
        ],
      }),
    );

    const target = wikiTarget(
      "docs/hello world.md",
      "heading",
      "hello",
      "Hello",
    );
    expect(citationPage(target["data-ipab-target"])).toBe(
      "docs/hello world.md",
    );
    expect(citationPage("external-locator")).toBeNull();
    expect(citationPage("wiki/%broken/heading/x")).toBeNull();

    expect(isWikiCitationValid(target["data-ipab-target"], model)).toBe(true);
    expect(isWikiCitationValid("wiki/missing.md/heading/x", model)).toBe(false);
    expect(isWikiCitationValid("external-locator", model)).toBe(false);
    expect(isWikiCitationValid("wiki/%broken/heading/x", model)).toBe(false);
    expect(isWikiCitationValid(target["data-ipab-target"], null)).toBe(false);
  });
});
