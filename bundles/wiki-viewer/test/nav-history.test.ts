import { describe, expect, it } from "vitest";
import {
  canGoBack,
  canGoForward,
  createNavHistory,
  nextHistoryEntry,
  previousHistoryEntry,
  pushNavHistory,
  stepNavHistory,
} from "../src/shared/nav-history.js";

describe("nav-history", { tags: ["unit"] }, () => {
  it("tracks back/forward navigation, preserves scroll positions, and truncates forward branch on new push", () => {
    let history = createNavHistory("overview.md");
    expect(canGoBack(history)).toBe(false);
    expect(canGoForward(history)).toBe(false);

    // Follow link from overview.md (scrolled to 420px) to ARCH-002.md
    history = pushNavHistory(history, {
      path: "issues/ARCH-002.md",
      currentScrollTop: 420,
    });
    expect(canGoBack(history)).toBe(true);
    expect(canGoForward(history)).toBe(false);
    expect(previousHistoryEntry(history)).toEqual({
      path: "overview.md",
      scrollTop: 420,
    });

    // Follow another link from ARCH-002.md (scrolled to 180px) to D1 report
    history = pushNavHistory(history, {
      path: "dimensions/01-boundaries-and-debt.md",
      fragment: "summary",
      currentScrollTop: 180,
    });
    expect(history.index).toBe(2);

    // Step back to ARCH-002.md
    const back1 = stepNavHistory(history, -1, 95);
    history = back1.state;
    expect(back1.entry).toEqual({
      path: "issues/ARCH-002.md",
      scrollTop: 180,
    });
    expect(canGoBack(history)).toBe(true);
    expect(canGoForward(history)).toBe(true);
    expect(nextHistoryEntry(history)?.path).toBe(
      "dimensions/01-boundaries-and-debt.md",
    );

    // Step back to overview.md and confirm scrollTop restored
    const back2 = stepNavHistory(history, -1, 200);
    history = back2.state;
    expect(back2.entry).toEqual({ path: "overview.md", scrollTop: 420 });
    expect(canGoBack(history)).toBe(false);
    expect(canGoForward(history)).toBe(true);

    // Step forward to ARCH-002.md
    const fwd1 = stepNavHistory(history, 1, 420);
    history = fwd1.state;
    expect(fwd1.entry).toEqual({
      path: "issues/ARCH-002.md",
      scrollTop: 200,
    });

    // Push a brand new page from middle of stack -> forward branch is truncated
    history = pushNavHistory(history, {
      path: "issues/ARCH-010.md",
      currentScrollTop: 260,
    });
    expect(canGoForward(history)).toBe(false);
    expect(history.entries.map((e) => e.path)).toEqual([
      "overview.md",
      "issues/ARCH-002.md",
      "issues/ARCH-010.md",
    ]);
  });

  it("deduplicates consecutive identical path+fragment pushes", () => {
    let history = createNavHistory("overview.md");
    history = pushNavHistory(history, {
      path: "overview.md",
      currentScrollTop: 100,
    });
    expect(history.entries).toHaveLength(1);
    expect(canGoBack(history)).toBe(false);
  });
});
