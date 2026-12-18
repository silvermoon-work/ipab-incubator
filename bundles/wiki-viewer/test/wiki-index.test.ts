import { describe, expect, it } from "vitest";
import { parseWikiManifest } from "../src/shared/model.js";
import {
  buildWikiModel,
  deriveTitleFromContent,
  detectPageKind,
  extractMarkdownHeadings,
  extractMarkdownLinks,
  normalizeWikiPath,
  resolveWikiLink,
  searchWiki,
  searchWikiIndex,
  stripFrontmatter,
  toLightWikiModel,
} from "../src/shared/wiki-index.js";

const SAMPLE_CID =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

describe("wiki-index", { tags: ["unit"] }, () => {
  it("resolves encoded, absolute, query-only and unsafe links without escaping the bundle", () => {
    const known = new Set(["home.md", "folder/a b.md", "folder/%broken.md"]);
    for (const href of [
      "",
      " ",
      "?query",
      "https://example.com",
      "//example.com",
      "../../secret",
      "/../secret",
      "missing",
    ]) {
      expect(resolveWikiLink("folder/a b.md", href, known)).toBeNull();
    }
    expect(resolveWikiLink("unknown.md", "#part", known)).toBeNull();
    expect(resolveWikiLink("folder/a b.md", "home?x=1#top", known)).toEqual({
      path: "home.md",
      fragment: "top",
    });
    expect(resolveWikiLink("home.md", "/folder/a%20b.md#top", known)).toEqual({
      path: "folder/a b.md",
      fragment: "top",
    });
    expect(resolveWikiLink("folder/a b.md", "%broken.md", known)?.path).toBe(
      "folder/%broken.md",
    );
    expect(() => normalizeWikiPath("./")).toThrow(/empty/);
  });

  it("derives titles from frontmatter or filenames and ignores mixed fenced headings", () => {
    expect(
      deriveTitleFromContent(
        "docs/my_notes.md",
        "---\ntitle: 'From metadata'\n---\nBody",
        [],
      ),
    ).toBe("From metadata");
    expect(
      deriveTitleFromContent(
        "docs/my_notes.md",
        "---\nauthor: Test\n---\nBody",
        [],
      ),
    ).toBe("My Notes");
    expect(deriveTitleFromContent("read-me.md", "", [])).toBe("Read Me");
    expect(detectPageKind("README")).toEqual({ kind: "text" });
    expect(detectPageKind("notes.txt")).toEqual({ kind: "text" });
    expect(detectPageKind("data.JSON")).toEqual({
      kind: "code",
      language: "json",
    });
    expect(stripFrontmatter("\uFEFF---\r\ntitle: BOM\r\n---")).toEqual({
      frontmatter: "title: BOM",
      body: "",
    });
    const fenced =
      '~~~md\n```\n# Hidden\n[Hidden](bad.md)\n~~~\n## **Visible**\n### ***\n### !!!\n[One](home.md "title") [Two](other.md)';
    expect(extractMarkdownHeadings(fenced)).toEqual([
      { level: 2, text: "Visible", id: "visible" },
      { level: 3, text: "!!!", id: "section" },
    ]);
    expect(extractMarkdownLinks(fenced)).toEqual(["home.md", "other.md"]);
  });

  it("handles absent navigation, duplicate entries, missing nav files and a non-Markdown home", () => {
    expect(() =>
      buildWikiModel({
        contentKey: "missing",
        manifest: { title: "Missing", home: "none.md" },
        files: [],
      }),
    ).toThrow(/home page not found/);
    const files = [
      { path: "data.json", content: "{}", sizeBytes: 2 },
      {
        path: "alpha.md",
        content:
          "# Alpha\n[Self](alpha.md) [Data](data.json) [Missing](missing.md)",
        sizeBytes: 50,
      },
      { path: "beta.md", content: "", sizeBytes: 0 },
    ];
    const model = buildWikiModel({
      contentKey: "attachments",
      manifest: {
        title: "Attachments",
        home: "data.json",
        nav: [
          { title: "Gone", items: [{ title: "Missing", path: "gone.md" }] },
          {
            title: "Main",
            items: [
              {
                title: "Alpha",
                path: "alpha.md",
                badge: "P1",
                description: "Searchable description",
              },
            ],
          },
          { title: "Duplicate", items: [{ title: "Alias", path: "alpha.md" }] },
        ],
      },
      files,
    });
    expect(model.orderedPaths).toEqual(["alpha.md", "data.json", "beta.md"]);
    expect(model.pages["alpha.md"]?.outgoingLinks).toEqual(["data.json"]);
    expect(model.pages["data.json"]?.backlinks[0]).toMatchObject({
      title: "Alpha",
      badge: "P1",
    });
    expect(toLightWikiModel(model).pageIndex["alpha.md"]?.description).toBe(
      "Searchable description",
    );
    expect(toLightWikiModel(model).pageIndex["data.json"]?.language).toBe(
      "json",
    );
    const noNav = buildWikiModel({
      contentKey: "no-nav",
      manifest: { title: "No nav", home: "data.json" },
      files,
    });
    expect(noNav.nav[0]?.title).toBe("Pages");
    expect(noNav.orderedPaths[0]).toBe("data.json");
    expect(() =>
      toLightWikiModel({ ...noNav, pages: {}, orderedPaths: [] }),
    ).toThrow(/missing in index/);
    expect(
      toLightWikiModel({
        ...noNav,
        home: "missing",
        orderedPaths: ["data.json", "ghost"],
      }).initialPage.path,
    ).toBe("data.json");
  });

  it("ranks full-text and lightweight searches with badges, descriptions, snippets and limits", () => {
    const full = buildWikiModel({
      contentKey: "search",
      manifest: {
        title: "Search",
        home: "a.md",
        nav: [
          {
            title: "Team",
            items: [
              {
                title: "Needle",
                path: "a.md",
                badge: "P0",
                description: "special description",
              },
              {
                title: "Needle",
                path: "b.md",
                badge: "P0",
                description: "special description",
              },
              { title: "Empty", path: "empty.md", badge: "P0" },
              { title: "Long", path: "long.md", badge: "P0" },
              { title: "Middle", path: "middle.md" },
            ],
          },
        ],
      },
      files: [
        {
          path: "a.md",
          content: "# Needle\n## Headingonly\n" + "needle ".repeat(20),
          sizeBytes: 150,
        },
        {
          path: "b.md",
          content: "# Needle\n## Headingonly\n" + "needle ".repeat(20),
          sizeBytes: 150,
        },
        { path: "empty.md", content: "```js\ncode\n```", sizeBytes: 15 },
        { path: "long.md", content: "long ".repeat(100), sizeBytes: 500 },
        {
          path: "middle.md",
          content: "before ".repeat(20) + "unique " + "after ".repeat(30),
          sizeBytes: 400,
        },
      ],
    });
    const light = toLightWikiModel(full);
    for (const search of [
      (query: string, limit?: number) => searchWiki(full, query, limit),
      (query: string, limit?: number) => searchWikiIndex(light, query, limit),
    ]) {
      expect(search("  ")).toEqual([]);
      expect(search("absent")).toEqual([]);
      expect(search("needle", 0)).toHaveLength(1);
      expect(search("needle", 200)).toHaveLength(2);
      expect(search("p0 special")).toHaveLength(2);
      expect(search("a.md")[0]?.path).toBe("a.md");
    }
    expect(searchWiki(full, "headingonly")).toHaveLength(2);
    expect(
      searchWiki(full, "p0").find((hit) => hit.path === "empty.md")?.snippet,
    ).toBe("");
    expect(
      searchWiki(full, "p0")
        .find((hit) => hit.path === "long.md")
        ?.snippet.endsWith("…"),
    ).toBe(true);
    expect(searchWiki(full, "unique")[0]?.snippet).toMatch(/^….*unique.*…$/);
    expect(searchWikiIndex(light, "team")).toHaveLength(5);
    expect(searchWikiIndex(light, "empty")[0]?.snippet).toBe("Team");
    const detached = { ...full.pages["a.md"]! };
    delete detached.badge;
    const summary = { ...light.pageIndex["a.md"]! };
    delete summary.badge;
    delete summary.description;
    delete summary.groupTitle;
    const minimal = {
      ...light,
      orderedPaths: ["absent", "a.md"],
      pageIndex: { "a.md": summary },
    };
    expect(searchWikiIndex(minimal, "a.md")[0]?.snippet).toBe("a.md");
    expect(
      searchWiki(
        {
          ...full,
          pages: { "a.md": detached },
          orderedPaths: ["absent", "a.md"],
        },
        "needle",
      ),
    ).toHaveLength(1);
  });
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
      contentKey: SAMPLE_CID,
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
