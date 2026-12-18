import type {
  WikiFullModel,
  WikiHeading,
  WikiLinkRef,
  WikiManifest,
  WikiModel,
  WikiNavGroup,
  WikiNavItem,
  WikiPageKind,
  WikiPageRecord,
  WikiPageSummary,
  WikiSearchHit,
} from "./model.js";

const MARKDOWN_EXT = /\.md$/i;
const CODE_EXTENSIONS: Readonly<Record<string, string>> = {
  yaml: "yaml",
  yml: "yaml",
  json: "json",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  sh: "bash",
  css: "css",
  html: "html",
  xml: "xml",
  sql: "sql",
};

const EXTERNAL_SCHEME = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

export function normalizeWikiPath(rawPath: string): string {
  const cleaned = rawPath.replaceAll("\\", "/").trim();
  const segments = cleaned.split("/");
  const stack: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) {
        throw new Error(`Invalid wiki path traversal: ${rawPath}`);
      }
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  const normalized = stack.join("/");
  if (!normalized) {
    throw new Error(`Wiki path cannot be empty: ${rawPath}`);
  }
  return normalized;
}

export function isMarkdownPath(path: string): boolean {
  return MARKDOWN_EXT.test(path);
}

export function detectPageKind(path: string): {
  readonly kind: WikiPageKind;
  readonly language?: string;
} {
  if (isMarkdownPath(path)) {
    return { kind: "markdown" };
  }
  const dot = path.lastIndexOf(".");
  if (dot > -1) {
    const ext = path.slice(dot + 1).toLowerCase();
    const language = CODE_EXTENSIONS[ext];
    if (language !== undefined) {
      return { kind: "code", language };
    }
  }
  return { kind: "text" };
}

export function stripFrontmatter(markdown: string): {
  readonly frontmatter: string | null;
  readonly body: string;
} {
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(
    markdown,
  );
  if (!match) {
    return { frontmatter: null, body: markdown };
  }
  return {
    frontmatter: match[1] ?? "",
    body: markdown.slice(match[0].length),
  };
}

export function headingBaseSlug(text: string): string {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()<>]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "section";
}

export function createHeadingSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string): string => {
    const base = headingBaseSlug(text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${String(count + 1)}`;
  };
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~]+/g, "")
    .trim();
}

export function extractMarkdownHeadings(markdown: string): WikiHeading[] {
  const { body } = stripFrontmatter(markdown);
  const lines = body.split(/\r?\n/);
  const headings: WikiHeading[] = [];
  const nextSlug = createHeadingSlugger();
  let inFence = false;
  let fenceMarker = "";

  for (const line of lines) {
    const fence = /^(\s*)(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const marker = fence[2] ?? "";
      if (!inFence) {
        inFence = true;
        fenceMarker = marker[0] ?? "`";
      } else if (marker[0] === fenceMarker) {
        inFence = false;
        fenceMarker = "";
      }
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const level = (match[1] ?? "#").length;
    const text = stripInlineMarkdown(match[2] ?? "");
    if (!text) continue;
    headings.push({
      level,
      text,
      id: nextSlug(text),
    });
  }
  return headings;
}

export function extractMarkdownLinks(markdown: string): string[] {
  const { body } = stripFrontmatter(markdown);
  const lines = body.split(/\r?\n/);
  const links: string[] = [];
  let inFence = false;
  let fenceMarker = "";

  for (const line of lines) {
    const fence = /^(\s*)(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const marker = fence[2] ?? "";
      if (!inFence) {
        inFence = true;
        fenceMarker = marker[0] ?? "`";
      } else if (marker[0] === fenceMarker) {
        inFence = false;
        fenceMarker = "";
      }
      continue;
    }
    if (inFence) continue;

    // Remove inline code spans so code examples do not produce false links.
    const withoutCode = line.replace(/`[^`]*`/g, "");
    const linkPattern =
      /(?<!!)\[[^\]]*\]\(\s*([^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g;
    let match = linkPattern.exec(withoutCode);
    while (match !== null) {
      const href = match[1]?.trim();
      if (href) {
        links.push(href);
      }
      match = linkPattern.exec(withoutCode);
    }
  }
  return links;
}

export function resolveWikiLink(
  fromPagePath: string,
  rawHref: string,
  knownPaths: ReadonlySet<string>,
): { readonly path: string; readonly fragment: string } | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;

  const hashIndex = trimmed.indexOf("#");
  const targetPart = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const fragment = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : "";

  if (!targetPart) {
    return knownPaths.has(fromPagePath)
      ? { path: fromPagePath, fragment }
      : null;
  }

  if (EXTERNAL_SCHEME.test(targetPart)) {
    return null;
  }

  let decodedTarget: string;
  try {
    decodedTarget = decodeURIComponent(targetPart);
  } catch {
    decodedTarget = targetPart;
  }

  const queryIndex = decodedTarget.indexOf("?");
  const cleanTarget =
    queryIndex >= 0 ? decodedTarget.slice(0, queryIndex) : decodedTarget;
  if (!cleanTarget) return null;

  const baseDir = fromPagePath.includes("/")
    ? fromPagePath.slice(0, fromPagePath.lastIndexOf("/"))
    : "";

  const candidates: string[] = [];
  const tryPush = (candidateRaw: string): void => {
    try {
      const normalized = normalizeWikiPath(candidateRaw);
      if (!candidates.includes(normalized)) {
        candidates.push(normalized);
      }
    } catch {
      // Ignore paths that traverse above the bundle root.
    }
  };

  if (cleanTarget.startsWith("/")) {
    tryPush(cleanTarget.slice(1));
  } else {
    tryPush(baseDir ? `${baseDir}/${cleanTarget}` : cleanTarget);
    // Also allow root-relative shorthand when relative resolution misses.
    if (baseDir && !cleanTarget.startsWith(".")) {
      tryPush(cleanTarget);
    }
  }

  for (const candidate of candidates) {
    if (knownPaths.has(candidate)) {
      return { path: candidate, fragment };
    }
    if (!MARKDOWN_EXT.test(candidate) && knownPaths.has(`${candidate}.md`)) {
      return { path: `${candidate}.md`, fragment };
    }
  }
  return null;
}

export function deriveTitleFromContent(
  path: string,
  content: string,
  headings: readonly WikiHeading[],
): string {
  const h1 = headings.find((h) => h.level === 1);
  if (h1) return h1.text;

  const { frontmatter } = stripFrontmatter(content);
  if (frontmatter) {
    const titleMatch = /^title:\s*["']?(.+?)["']?\s*$/m.exec(frontmatter);
    if (titleMatch?.[1]) {
      return titleMatch[1].trim();
    }
  }

  const basename = path.includes("/")
    ? path.slice(path.lastIndexOf("/") + 1)
    : path;
  const stem = basename.replace(MARKDOWN_EXT, "");
  return stem.replace(/[-_]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export interface RawWikiFile {
  readonly path: string;
  readonly content: string;
  readonly sizeBytes: number;
}

export interface BuildWikiModelInput {
  readonly contentKey: string;
  readonly manifest: WikiManifest;
  readonly files: readonly RawWikiFile[];
}

export function buildWikiModel(input: BuildWikiModelInput): WikiFullModel {
  const fileMap = new Map<string, RawWikiFile>();
  for (const file of input.files) {
    const normalized = normalizeWikiPath(file.path);
    fileMap.set(normalized, {
      path: normalized,
      content: file.content,
      sizeBytes: file.sizeBytes,
    });
  }

  const homePath = normalizeWikiPath(input.manifest.home);
  if (!fileMap.has(homePath)) {
    throw new Error(`Wiki home page not found in bundle: ${homePath}`);
  }

  const knownPaths = new Set<string>(fileMap.keys());
  const listedPaths = new Set<string>();
  const itemMeta = new Map<
    string,
    {
      readonly title: string;
      readonly badge?: string;
      readonly description?: string;
      readonly groupTitle: string;
    }
  >();

  const navGroups: WikiNavGroup[] = [];
  const manifestNav = input.manifest.nav ?? [];

  for (let i = 0; i < manifestNav.length; i++) {
    const rawGroup = manifestNav[i];
    if (!rawGroup) continue;
    const items: WikiNavItem[] = [];
    for (const rawItem of rawGroup.items) {
      const normalizedPath = normalizeWikiPath(rawItem.path);
      if (!fileMap.has(normalizedPath)) continue;
      listedPaths.add(normalizedPath);
      const item: WikiNavItem = {
        title: rawItem.title,
        path: normalizedPath,
        ...(rawItem.badge !== undefined ? { badge: rawItem.badge } : {}),
        ...(rawItem.description !== undefined
          ? { description: rawItem.description }
          : {}),
      };
      items.push(item);
      if (!itemMeta.has(normalizedPath)) {
        itemMeta.set(normalizedPath, {
          title: rawItem.title,
          groupTitle: rawGroup.title,
          ...(rawItem.badge !== undefined ? { badge: rawItem.badge } : {}),
          ...(rawItem.description !== undefined
            ? { description: rawItem.description }
            : {}),
        });
      }
    }
    if (items.length > 0) {
      navGroups.push({
        id: `group-${String(i)}`,
        title: rawGroup.title,
        collapsed: rawGroup.collapsed ?? false,
        items,
      });
    }
  }

  // Ensure home is reachable even if omitted from nav.
  const unlistedMarkdown = [...fileMap.keys()]
    .filter((path) => isMarkdownPath(path) && !listedPaths.has(path))
    .sort((a, b) => a.localeCompare(b));

  if (!listedPaths.has(homePath) && !unlistedMarkdown.includes(homePath)) {
    unlistedMarkdown.unshift(homePath);
  }

  if (unlistedMarkdown.length > 0) {
    const groupTitle = navGroups.length === 0 ? "Pages" : "More Pages";
    const items: WikiNavItem[] = [];
    for (const path of unlistedMarkdown) {
      const rawFile = fileMap.get(path);
      if (!rawFile) continue;
      const headings = isMarkdownPath(path)
        ? extractMarkdownHeadings(rawFile.content)
        : [];
      const title = deriveTitleFromContent(path, rawFile.content, headings);
      items.push({ title, path });
      itemMeta.set(path, { title, groupTitle });
      listedPaths.add(path);
    }
    navGroups.push({
      id: `group-${String(navGroups.length)}`,
      title: groupTitle,
      collapsed: navGroups.length > 0,
      items,
    });
  }

  // Build ordered navigation list (deduplicated) for prev/next traversal.
  const orderedPaths: string[] = [];
  const orderedSet = new Set<string>();
  for (const group of navGroups) {
    for (const item of group.items) {
      if (!orderedSet.has(item.path)) {
        orderedSet.add(item.path);
        orderedPaths.push(item.path);
      }
    }
  }

  // First pass: extract headings, titles, and outgoing links for every page.
  const intermediate = new Map<
    string,
    {
      readonly path: string;
      readonly title: string;
      readonly kind: WikiPageKind;
      readonly language?: string;
      readonly content: string;
      readonly headings: readonly WikiHeading[];
      readonly outgoingLinks: readonly string[];
      readonly badge?: string;
      readonly description?: string;
      readonly groupTitle?: string;
      readonly sizeBytes: number;
    }
  >();

  for (const path of orderedPaths) {
    const rawFile = fileMap.get(path);
    if (!rawFile) continue;
    const { kind, language } = detectPageKind(path);
    const headings =
      kind === "markdown" ? extractMarkdownHeadings(rawFile.content) : [];
    const meta = itemMeta.get(path);
    const title =
      meta?.title ?? deriveTitleFromContent(path, rawFile.content, headings);

    const outgoingSet = new Set<string>();
    if (kind === "markdown") {
      for (const href of extractMarkdownLinks(rawFile.content)) {
        const resolved = resolveWikiLink(path, href, knownPaths);
        if (
          resolved &&
          resolved.path !== path &&
          orderedSet.has(resolved.path)
        ) {
          outgoingSet.add(resolved.path);
        }
      }
    }

    intermediate.set(path, {
      path,
      title,
      kind,
      ...(language !== undefined ? { language } : {}),
      content: rawFile.content,
      headings,
      outgoingLinks: [...outgoingSet],
      ...(meta?.badge !== undefined ? { badge: meta.badge } : {}),
      ...(meta?.description !== undefined
        ? { description: meta.description }
        : {}),
      ...(meta?.groupTitle !== undefined
        ? { groupTitle: meta.groupTitle }
        : {}),
      sizeBytes: rawFile.sizeBytes,
    });
  }

  // Second pass: compute incoming backlinks in navigation order.
  const backlinkMap = new Map<string, WikiLinkRef[]>();
  for (const path of orderedPaths) {
    backlinkMap.set(path, []);
  }

  let totalLinks = 0;
  for (const sourcePath of orderedPaths) {
    const source = intermediate.get(sourcePath);
    if (!source) continue;
    const ref: WikiLinkRef = {
      path: source.path,
      title: source.title,
      ...(source.badge !== undefined ? { badge: source.badge } : {}),
      ...(source.groupTitle !== undefined
        ? { groupTitle: source.groupTitle }
        : {}),
    };
    for (const targetPath of source.outgoingLinks) {
      totalLinks++;
      const list = backlinkMap.get(targetPath);
      if (list) {
        list.push(ref);
      }
    }
  }

  const makeLinkRef = (path: string | undefined): WikiLinkRef | null => {
    if (!path) return null;
    const page = intermediate.get(path);
    if (!page) return null;
    return {
      path: page.path,
      title: page.title,
      ...(page.badge !== undefined ? { badge: page.badge } : {}),
      ...(page.groupTitle !== undefined ? { groupTitle: page.groupTitle } : {}),
    };
  };

  // Finalize pages record.
  const pages: Record<string, WikiPageRecord> = {};
  let markdownPages = 0;
  let attachmentPages = 0;

  for (let idx = 0; idx < orderedPaths.length; idx++) {
    const path = orderedPaths[idx];
    if (!path) continue;
    const entry = intermediate.get(path);
    if (!entry) continue;

    if (entry.kind === "markdown") {
      markdownPages++;
    } else {
      attachmentPages++;
    }

    const breadcrumbs =
      entry.groupTitle !== undefined
        ? [entry.groupTitle, entry.title]
        : [entry.title];

    pages[path] = {
      path: entry.path,
      title: entry.title,
      kind: entry.kind,
      ...(entry.language !== undefined ? { language: entry.language } : {}),
      content: entry.content,
      headings: entry.headings,
      outgoingLinks: entry.outgoingLinks,
      backlinks: backlinkMap.get(path) ?? [],
      ...(entry.badge !== undefined ? { badge: entry.badge } : {}),
      ...(entry.description !== undefined
        ? { description: entry.description }
        : {}),
      ...(entry.groupTitle !== undefined
        ? { groupTitle: entry.groupTitle }
        : {}),
      breadcrumbs,
      prev: makeLinkRef(orderedPaths[idx - 1]),
      next: makeLinkRef(orderedPaths[idx + 1]),
      sizeBytes: entry.sizeBytes,
    };
  }

  return {
    contentKey: input.contentKey,
    title: input.manifest.title,
    description: input.manifest.description ?? "",
    home: homePath,
    nav: navGroups,
    pages,
    orderedPaths,
    stats: {
      totalPages: orderedPaths.length,
      markdownPages,
      attachmentPages,
      groupCount: navGroups.length,
      totalLinks,
    },
  };
}

function buildSnippet(content: string, terms: readonly string[]): string {
  const { body } = stripFrontmatter(content);
  const plain = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!plain) return "";
  const lower = plain.toLowerCase();

  let bestIndex = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (bestIndex === -1 || idx < bestIndex)) {
      bestIndex = idx;
    }
  }

  if (bestIndex === -1) {
    return plain.length > 140 ? `${plain.slice(0, 140)}…` : plain;
  }

  const start = Math.max(0, bestIndex - 48);
  const end = Math.min(plain.length, bestIndex + 112);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < plain.length ? "…" : "";
  return `${prefix}${plain.slice(start, end).trim()}${suffix}`;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let offset = 0;
  while (offset < haystack.length) {
    const found = haystack.indexOf(needle, offset);
    if (found === -1) break;
    count++;
    offset = found + needle.length;
    if (count >= 12) break;
  }
  return count;
}

export function toLightWikiModel(full: WikiFullModel): WikiModel {
  const pageIndex: Record<string, WikiPageSummary> = {};
  for (const path of full.orderedPaths) {
    const page = full.pages[path];
    if (!page) continue;
    pageIndex[path] = {
      path: page.path,
      title: page.title,
      kind: page.kind,
      ...(page.language !== undefined ? { language: page.language } : {}),
      ...(page.badge !== undefined ? { badge: page.badge } : {}),
      ...(page.description !== undefined
        ? { description: page.description }
        : {}),
      ...(page.groupTitle !== undefined ? { groupTitle: page.groupTitle } : {}),
      sizeBytes: page.sizeBytes,
      headingCount: page.headings.length,
      backlinkCount: page.backlinks.length,
    };
  }

  const initialPage =
    full.pages[full.home] ??
    (full.orderedPaths[0] ? full.pages[full.orderedPaths[0]] : undefined);
  if (!initialPage) {
    throw new Error(`Wiki home page missing in index: ${full.home}`);
  }

  return {
    contentKey: full.contentKey,
    title: full.title,
    description: full.description,
    home: full.home,
    nav: full.nav,
    pageIndex,
    initialPage,
    orderedPaths: full.orderedPaths,
    stats: full.stats,
  };
}

export function searchWikiIndex(
  model: WikiModel,
  query: string,
  limit = 25,
): WikiSearchHit[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];
  const terms = normalizedQuery.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const cappedLimit = Math.max(1, Math.min(limit, 100));
  const hits: WikiSearchHit[] = [];

  for (const path of model.orderedPaths) {
    const page = model.pageIndex[path];
    if (!page) continue;

    const titleLower = page.title.toLowerCase();
    const pathLower = page.path.toLowerCase();
    const badgeLower = (page.badge ?? "").toLowerCase();
    const groupLower = (page.groupTitle ?? "").toLowerCase();
    const descLower = (page.description ?? "").toLowerCase();
    const combined = `${titleLower} ${pathLower} ${badgeLower} ${groupLower} ${descLower}`;

    if (!terms.every((term) => combined.includes(term))) {
      continue;
    }

    let score = 0;
    let matchedInTitle = false;
    if (titleLower.includes(normalizedQuery)) {
      score += 60;
      matchedInTitle = true;
    }
    if (pathLower.includes(normalizedQuery)) {
      score += 35;
    }
    for (const term of terms) {
      if (titleLower.includes(term)) {
        score += 20;
        matchedInTitle = true;
      }
      if (pathLower.includes(term)) score += 12;
      if (badgeLower.includes(term)) score += 15;
      if (groupLower.includes(term)) score += 6;
    }

    hits.push({
      path: page.path,
      title: page.title,
      ...(page.badge !== undefined ? { badge: page.badge } : {}),
      ...(page.groupTitle !== undefined ? { groupTitle: page.groupTitle } : {}),
      score,
      snippet: page.description ?? page.groupTitle ?? page.path,
      matchedInTitle,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return hits.slice(0, cappedLimit);
}

export function searchWiki(
  model: WikiFullModel,
  query: string,
  limit = 25,
): WikiSearchHit[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];
  const terms = normalizedQuery.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const cappedLimit = Math.max(1, Math.min(limit, 100));
  const hits: WikiSearchHit[] = [];

  for (const path of model.orderedPaths) {
    const page = model.pages[path];
    if (!page) continue;

    const titleLower = page.title.toLowerCase();
    const pathLower = page.path.toLowerCase();
    const badgeLower = (page.badge ?? "").toLowerCase();
    const descLower = (page.description ?? "").toLowerCase();
    const headingsLower = page.headings
      .map((h) => h.text.toLowerCase())
      .join("\n");
    const bodyLower = page.content.toLowerCase();

    let allMatched = true;
    let score = 0;
    let matchedInTitle = false;

    for (const term of terms) {
      const inTitle = titleLower.includes(term);
      const inPath = pathLower.includes(term);
      const inBadge = badgeLower.includes(term);
      const inDesc = descLower.includes(term);
      const inHeadings = headingsLower.includes(term);
      const bodyCount = countOccurrences(bodyLower, term);

      if (
        !inTitle &&
        !inPath &&
        !inBadge &&
        !inDesc &&
        !inHeadings &&
        bodyCount === 0
      ) {
        allMatched = false;
        break;
      }

      if (inTitle) {
        matchedInTitle = true;
        score += titleLower === term ? 40 : 20;
      }
      if (inPath) score += 14;
      if (inBadge) score += 12;
      if (inDesc) score += 8;
      if (inHeadings) score += 10;
      score += Math.min(bodyCount, 10) * 2;
    }

    if (!allMatched) continue;

    if (titleLower.includes(normalizedQuery)) score += 25;
    if (pathLower.includes(normalizedQuery)) score += 15;

    hits.push({
      path: page.path,
      title: page.title,
      ...(page.badge !== undefined ? { badge: page.badge } : {}),
      ...(page.groupTitle !== undefined ? { groupTitle: page.groupTitle } : {}),
      score,
      snippet: buildSnippet(page.content, terms),
      matchedInTitle,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return hits.slice(0, cappedLimit);
}
