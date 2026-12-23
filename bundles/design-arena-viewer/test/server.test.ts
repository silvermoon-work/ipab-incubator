import { describe, expect, it } from "vitest";
import {
  arenaCodec,
  arenaModelParser,
  compareProposalsQuery,
  designArenaViewer,
  getArenaOverviewQuery,
  getRoundDetailsQuery,
  readProposalQuery,
} from "../src/server/app.js";
import { stripIpabHostMarkers } from "../src/server/app.js";
import { getProposalDocument, loadArenaBundle } from "../src/server/load.js";
import { makeMockBundleReader, sampleArenaData } from "./fixtures.js";

describe(
  "design-arena L1 host launch marker filtering",
  { tags: ["unit"] },
  () => {
    it("strips --ipab-* host markers while preserving business args and invalid flags", () => {
      expect(
        stripIpabHostMarkers([
          "--app-cid",
          "bafyapp",
          "bafybundle",
          "--ipab-run-id=11111111-1111-4111-8111-111111111111",
          "--ipab-activity-id=22222222-2222-4222-8222-222222222222",
          "--ipab-future",
        ]),
      ).toEqual(["--app-cid", "bafyapp", "bafybundle"]);
      expect(
        stripIpabHostMarkers([
          "bafybundle",
          "--unknown",
          "--ipab-",
          "--ipab-=1",
        ]),
      ).toEqual(["bafybundle", "--unknown", "--ipab-", "--ipab-=1"]);
    });
  },
);

describe("design-arena server & MCP queries", { tags: ["unit"] }, () => {
  const ctx = {
    sessionId: "s1",
    revision: 1,
    signal: new AbortController().signal,
  };

  async function loadSample() {
    const data = sampleArenaData();
    const reader = makeMockBundleReader({
      "arena.json": JSON.stringify(data),
      "docs/requirements.md": "# Requirements\nSpec body.",
      "docs/r1-alpha.md": "# Alpha v1\nProposal body.",
      "docs/r1-beta.md": "# Beta v1\nProposal body.",
      "docs/r2-alpha.md": "# Alpha v2\nEvolved proposal.",
    });
    return loadArenaBundle(reader);
  }

  it("loads bundle, caches proposal docs, and validates model parser", async () => {
    const model = await loadSample();
    expect(model.availableDocs).toEqual([
      "docs/r1-alpha.md",
      "docs/r1-beta.md",
      "docs/r2-alpha.md",
      "docs/requirements.md",
    ]);
    expect(arenaModelParser.parse(model)).toEqual(model);
    expect(() => arenaModelParser.parse({})).toThrow(
      "Invalid design arena viewer payload.",
    );

    const req = getProposalDocument(model, "docs/requirements.md");
    expect(req.kind).toBe("requirements");
    expect(req.content).toContain("Spec body");

    const alpha = getProposalDocument(model, "docs/r1-alpha.md");
    expect(alpha.kind).toBe("proposal");
    expect(alpha.candidates).toHaveLength(2);

    expect(() => getProposalDocument(model, "docs/nope.md")).toThrow(
      "Arena document not found",
    );
    expect(() =>
      getProposalDocument(
        { ...model, contentKey: "missing" },
        "docs/requirements.md",
      ),
    ).toThrow("snapshot is unavailable");
  });

  it("rejects missing referenced documents and invalid UTF-8", async () => {
    const data = sampleArenaData();
    const missingReader = makeMockBundleReader({
      "arena.json": JSON.stringify(data),
      "docs/requirements.md": "# Req",
    });
    await expect(arenaCodec.load(missingReader, {})).rejects.toThrow(
      "missing from Bundle",
    );

    const badUtf8Reader = makeMockBundleReader({
      "arena.json": JSON.stringify(data),
      "docs/requirements.md": new Uint8Array([0xff, 0xfe]),
      "docs/r1-alpha.md": "# A",
      "docs/r1-beta.md": "# B",
      "docs/r2-alpha.md": "# A2",
    });
    await expect(loadArenaBundle(badUtf8Reader)).rejects.toThrow(
      "must be valid UTF-8",
    );
  });

  it("executes get_arena_overview, get_round_details, read_proposal, and compare_proposals", async () => {
    const model = await loadSample();

    const overview = await getArenaOverviewQuery.execute(model, {}, ctx);
    expect(overview.structuredContent?.title).toBe("Kernel API Design Arena");
    expect((overview.structuredContent?.rounds as unknown[]).length).toBe(2);

    const details = await getRoundDetailsQuery.execute(
      model,
      { roundId: "round-1" },
      ctx,
    );
    expect(details.structuredContent?.id).toBe("round-1");
    await expect(async () =>
      getRoundDetailsQuery.execute(model, { roundId: "missing" }, ctx),
    ).rejects.toThrow("Arena round not found");

    const proposal = await readProposalQuery.execute(
      model,
      { docPath: "docs/r2-alpha.md" },
      ctx,
    );
    expect(proposal.structuredContent?.docPath).toBe("docs/r2-alpha.md");
    expect(proposal.structuredContent?.content).toContain("Evolved proposal");

    const cmp = await compareProposalsQuery.execute(
      model,
      { roundId: "round-1", blindIds: ["A", "B"] },
      ctx,
    );
    expect((cmp.structuredContent?.comparisons as unknown[]).length).toBe(2);

    await expect(async () =>
      compareProposalsQuery.execute(
        model,
        { roundId: "round-1", blindIds: ["A", "A"] },
        ctx,
      ),
    ).rejects.toThrow("at least 2 distinct blindIds");

    await expect(async () =>
      compareProposalsQuery.execute(
        model,
        { roundId: "round-1", blindIds: ["A", "Z"] },
        ctx,
      ),
    ).rejects.toThrow("Candidate Z not found");

    expect(designArenaViewer.name).toBe("ipab-design-arena-viewer");
  });
});
