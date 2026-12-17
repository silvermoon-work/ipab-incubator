import { describe, expect, it } from "vitest";
import { citationFocus, citationPage } from "../src/web/citations.js";

describe("citation directives", { tags: ["unit"] }, () => {
  it("resolves explicit focus, reserved references, duplicates and panel-only directives", () => {
    expect(
      citationFocus({ seq: 1, focus: "wiki/home.md/heading/home" }, []),
    ).toBe("wiki/home.md/heading/home");
    const citations = [
      { locator: "first", ref: 2 },
      { locator: "first", ref: 4 },
      { locator: "second", ref: 2 },
      { locator: "third" },
    ];
    expect(citationFocus({ seq: 1, citations, focus: 1 }, [])).toBe("second");
    expect(citationFocus({ seq: 1, citations, focus: 3 }, [])).toBe("third");
    expect(citationFocus({ seq: 1, citations, focus: 99 }, [])).toBeUndefined();
    expect(
      citationFocus({ seq: 1, citations, scroll: false }, []),
    ).toBeUndefined();
    expect(citationFocus({ seq: 1 }, [])).toBeUndefined();
    expect(citationPage("wiki/docs%2Fhello%20world.md/heading/hello")).toBe(
      "docs/hello world.md",
    );
    expect(citationPage("external-locator")).toBeNull();
    expect(() => citationPage("wiki/%broken/heading/x")).toThrow(
      /Invalid wiki citation/,
    );
  });
});
