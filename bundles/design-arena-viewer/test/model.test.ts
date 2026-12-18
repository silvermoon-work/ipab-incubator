import { describe, expect, it } from "vitest";
import {
  findRound,
  formatBytes,
  getJudgeLabel,
  isArenaModel,
  isProposalDocument,
  normalizeDocPath,
  parseArenaData,
  sortCandidates,
} from "../src/shared/model.js";
import {
  sampleArenaData,
  sampleArenaModel,
  sampleProposalDoc,
} from "./fixtures.js";

describe("design-arena shared model", { tags: ["unit"] }, () => {
  it("parses valid ArenaData and rejects invalid payloads", () => {
    const data = sampleArenaData();
    expect(parseArenaData(data)).toEqual(data);
    expect(() => parseArenaData({ version: 2 })).toThrow();
    expect(isArenaModel(sampleArenaModel())).toBe(true);
    expect(isArenaModel({ invalid: true })).toBe(false);
    expect(isProposalDocument(sampleProposalDoc())).toBe(true);
    expect(isProposalDocument(null)).toBe(false);
  });

  it("normalizes document paths", () => {
    expect(normalizeDocPath(" ./docs\\requirements.md ")).toBe(
      "docs/requirements.md",
    );
    expect(normalizeDocPath("/docs/r1-alpha.md")).toBe("docs/r1-alpha.md");
  });

  it("sorts candidates by avgRank, then bordaScore, then overallScore, then blindId", () => {
    const round = sampleArenaData().rounds[0];
    if (!round) throw new Error("Missing round");
    const sorted = sortCandidates([...round.candidates].reverse());
    expect(sorted.map((c) => c.blindId)).toEqual(["A", "B"]);

    const tied = sortCandidates([
      {
        ...round.candidates[0]!,
        blindId: "C",
        avgRank: 2,
        bordaScore: 5,
        overallScore: 8.0,
      },
      {
        ...round.candidates[0]!,
        blindId: "A",
        avgRank: 2,
        bordaScore: 5,
        overallScore: 8.5,
      },
      {
        ...round.candidates[0]!,
        blindId: "B",
        avgRank: 2,
        bordaScore: 5,
        overallScore: 8.0,
      },
    ]);
    expect(tied.map((c) => c.blindId)).toEqual(["A", "B", "C"]);
  });

  it("finds rounds, resolves judge labels, and formats byte sizes", () => {
    const data = sampleArenaData();
    expect(findRound(data, "round-2")?.title).toBe("Round 2: Evolution");
    expect(findRound(data, "missing")).toBeUndefined();

    expect(getJudgeLabel(data, "judge-1")).toBe("Judge One");
    expect(getJudgeLabel(data, "unknown-judge")).toBe("unknown-judge");

    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.00 MB");
  });
});
