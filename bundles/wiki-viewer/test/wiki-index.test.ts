import { describe, expect, it } from "vitest";
import { parseWikiManifest } from "../src/shared/model.js";
import {
  buildWikiModel,
  extractMarkdownHeadings,
  extractMarkdownLinks,
  normalizeWikiPath,
  resolveWikiLink,
  searchWiki,
} from "../src/shared/wiki-index.js";

const SAMPLE_CID =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

describe("wiki-index", { tags: ["unit"] }, () => {
  it("normalizes relative paths and rejects traversal above root", () => {
    expect(normalizeWikiPath("./docs/../overview.md")).toBe("overview.md");
    expect(normalizeWikiPath("issues\\ARCH-001.md")).toBe("issues/ARCH-001.md");
    expect(() => normalizeWikiPath("../secret.md")).toThrow(/traversal/i);
  });

  it("extracts headings with Unicode/Chinese slugs and deduplicates repeats", () => {
    const md = [
      "---",
      "title: Ignored",
      "---",
      "# Overview",
      "```md",
      "## Not A Heading",
      "```",
      "## 架构边界",
      "### Details",
      "### Details",
    ].join("\n");

    const headings = extractMarkdownHeadings(md);
    expect(headings).toEqual([
      { level: 1, text: "Overview", id: "overview" },
      { level: 2, text: "架构边界", id: "架构边界" },
      { level: 3, text: "Details", id: "details" },
      { level: 3, text: "Details", id: "details-2" },
    ]);
  });

  it("extracts markdown links while skipping fenced and inline code", () => {
    const md = [
      "See [ARCH-001](./issues/ARCH-001.md) and `[ignored](./fake.md)`.",
      "```md",
      "[also-ignored](./fake2.md)",
      "```",
      "Also ![img](./pic.png) and [Ext](https://example.com) and [Home](../overview.md#summary).",
    ].join("\n");

    expect(extractMarkdownLinks(md)).toEqual([
      "./issues/ARCH-001.md",
      "https://example.com",
      "../overview.md#summary",
    ]);
  });

  it("resolves internal relative links, fragments, and extensionless targets", () => {
    const known = new Set([
      "overview.md",
      "dimensions/01.md",
      "issues/ARCH-001.md",
      "findings.yaml",
    ]);

    expect(
      resolveWikiLink("overview.md", "./issues/ARCH-001.md", known),
    ).toEqual({ path: "issues/ARCH-001.md", fragment: "" });
    expect(
      resolveWikiLink("dimensions/01.md", "../issues/ARCH-001#fix", known),
    ).toEqual({ path: "issues/ARCH-001.md", fragment: "fix" });
    expect(resolveWikiLink("overview.md", "#section-a", known)).toEqual({
      path: "overview.md",
      fragment: "section-a",
    });
    expect(resolveWikiLink("overview.md", "findings.yaml", known)).toEqual({
      path: "findings.yaml",
      fragment: "",
    });
    expect(
      resolveWikiLink("overview.md", "https://example.com", known),
    ).toBeNull();
    expect(resolveWikiLink("overview.md", "./missing.md", known)).toBeNull();
  });

  it("builds wiki model with auto-discovered pages, backlinks, attachments, and search", () => {
    const manifest = parseWikiManifest({
      title: "Architecture Wiki",
      description: "Multi-document review",
      home: "overview.md",
      nav: [
        {
          title: "Core",
          items: [
            { title: "Overview", path: "overview.md" },
            { title: "ARCH-001", path: "issues/ARCH-001.md", badge: "P0" },
          ],
        },
        {
          title: "Data",
          collapsed: true,
          items: [{ title: "Findings YAML", path: "findings.yaml" }],
        },
      ],
    });

    const model = buildWikiModel({
      cid: SAMPLE_CID,
      manifest,
      files: [
        {
          path: "overview.md",
          content:
            "# Review Overview\n\nCritical blocker: [ARCH-001](./issues/ARCH-001.md) and [Notes](./notes.md).",
          sizeBytes: 90,
        },
        {
          path: "issues/ARCH-001.md",
          content:
            "# ARCH-001 Daemon Timeout\n\n## Root Cause\nSee [Overview](../overview.md).",
          sizeBytes: 72,
        },
        {
          path: "notes.md",
          content:
            "# Extra Notes\n\nUnlisted page referencing [ARCH-001](./issues/ARCH-001.md).",
          sizeBytes: 68,
        },
        {
          path: "findings.yaml",
          content: "findings:\n  - id: ARCH-001\n    severity: P0\n",
          sizeBytes: 44,
        },
      ],
    });

    expect(model.stats.totalPages).toBe(4);
    expect(model.stats.markdownPages).toBe(3);
    expect(model.stats.attachmentPages).toBe(1);
    expect(model.nav.map((g) => g.title)).toEqual([
      "Core",
      "Data",
      "More Pages",
    ]);
    expect(model.pages["notes.md"]?.title).toBe("Extra Notes");
    expect(model.pages["findings.yaml"]?.kind).toBe("code");
    expect(model.pages["findings.yaml"]?.language).toBe("yaml");

    // Backlinks into ARCH-001 should include both overview.md and notes.md.
    const archBacklinks = model.pages["issues/ARCH-001.md"]?.backlinks ?? [];
    expect(archBacklinks.map((b) => b.path)).toEqual([
      "overview.md",
      "notes.md",
    ]);

    // Prev / Next ordering follows nav groups.
    expect(model.pages["overview.md"]?.prev).toBeNull();
    expect(model.pages["overview.md"]?.next?.path).toBe("issues/ARCH-001.md");
    expect(model.pages["issues/ARCH-001.md"]?.prev?.path).toBe("overview.md");

    // Search ranks title/id matches cleanly and produces snippets.
    const hits = searchWiki(model, "daemon timeout");
    expect(hits.length).toBe(1);
    expect(hits[0]?.path).toBe("issues/ARCH-001.md");
    expect(hits[0]?.badge).toBe("P0");
    expect(hits[0]?.snippet.toLowerCase()).toContain("daemon");
  });
});
