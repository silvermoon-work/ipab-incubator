import type { BundleType } from "@ipab/bundle";
import {
  type CallToolResult,
  type SchemaParser,
  type ViewerQuery,
} from "@ipab/viewer-sdk";
import { z } from "zod";
import wikiSchema from "../../schemas/wiki.json" with { type: "json" };
import {
  isWikiModel,
  type WikiModel,
  type WikiPageRecord,
} from "../shared/model.js";
import { normalizeWikiPath, searchWiki } from "../shared/wiki-index.js";
import {
  defineEditableViewer,
  type EditableCodec,
  type EditableOperator,
} from "./editable-runtime.js";
import {
  getFullWikiModel,
  loadWikiBundle,
  MAX_PAGE_BYTES,
  saveWikiBundle,
  updateWikiPage,
} from "./load.js";

export { supportedTypes } from "@ipab/viewer-sdk";

export const WIKI_VIEWER_URI = "ui://ipab-wiki-viewer/viewer" as const;
export const WIKI_VIEWER_ENTRY = "resources/mcp/index.html" as const;

export const wikiBundleType: BundleType = wikiSchema;

export const wikiModelParser: SchemaParser<WikiModel> = {
  parse(value) {
    if (!isWikiModel(value)) {
      throw new Error("Invalid wiki viewer payload.");
    }
    return value;
  },
};

export const wikiCodec: EditableCodec<WikiModel> = {
  type: wikiBundleType,
  load: (bundle, ctx) => loadWikiBundle(bundle, ctx),
  save: saveWikiBundle,
};

interface ActivePageState {
  readonly path: string;
  readonly seq: number;
  readonly contentKey: string;
}

const activePageBySession = new Map<string, ActivePageState>();

function sessionKey(sessionId: string | null): string {
  return sessionId ?? "default";
}

export function resetActivePageState(sessionId?: string | null): void {
  if (sessionId === undefined) {
    activePageBySession.clear();
  } else {
    activePageBySession.delete(sessionKey(sessionId));
  }
}

function getActivePage(
  model: WikiModel,
  sessionId: string | null,
): ActivePageState {
  const existing = activePageBySession.get(sessionKey(sessionId));
  if (
    existing &&
    existing.contentKey === model.contentKey &&
    Object.hasOwn(model.pageIndex, existing.path)
  ) {
    return existing;
  }
  return {
    path: model.home,
    // A content revision is not an Agent navigation request.
    seq: existing?.seq ?? 0,
    contentKey: model.contentKey,
  };
}

function setActivePage(
  model: WikiModel,
  sessionId: string | null,
  path: string,
): ActivePageState {
  const key = sessionKey(sessionId);
  const prev = getActivePage(model, sessionId);
  const next: ActivePageState = {
    path,
    seq: prev.path === path ? prev.seq : prev.seq + 1,
    contentKey: model.contentKey,
  };
  activePageBySession.set(key, next);
  return next;
}

function resolvePageOrThrow(model: WikiModel, rawPath: string): WikiPageRecord {
  const full = getFullWikiModel(model);
  const normalized = normalizeWikiPath(rawPath);
  const direct = full.pages[normalized];
  if (direct) return direct;
  if (!normalized.toLowerCase().endsWith(".md")) {
    const withMd = full.pages[`${normalized}.md`];
    if (withMd) return withMd;
  }
  throw new Error(`Wiki page not found: ${rawPath}`);
}

const emptyInputSchema = z.object({}).strict();

const pagePathInputSchema = z
  .object({
    path: z.string().min(1).max(512),
  })
  .strict();

const searchInputSchema = z
  .object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

function buildOverviewResult(
  model: WikiModel,
  active: ActivePageState,
): CallToolResult {
  const lines = [
    `Wiki: ${model.title}`,
    ...(model.description ? [`Description: ${model.description}`] : []),
    `Pages: ${String(model.stats.totalPages)} (${String(model.stats.markdownPages)} markdown, ${String(model.stats.attachmentPages)} attachments) across ${String(model.stats.groupCount)} groups`,
    `Internal links: ${String(model.stats.totalLinks)}`,
    `Active page: ${active.path}`,
  ];
  return {
    content: [{ type: "text", text: lines.join("\n") }],
    structuredContent: {
      contentKey: model.contentKey,
      title: model.title,
      description: model.description,
      home: model.home,
      activePath: active.path,
      activeSeq: active.seq,
      stats: model.stats,
      nav: model.nav,
    },
  };
}

function buildPageResult(
  page: WikiPageRecord,
  extra: Readonly<Record<string, unknown>> = {},
): CallToolResult {
  const header = [
    `# ${page.title}`,
    `Path: ${page.path}`,
    ...(page.badge !== undefined ? [`Badge: ${page.badge}`] : []),
    `Headings: ${String(page.headings.length)} | Outgoing links: ${String(page.outgoingLinks.length)} | Backlinks: ${String(page.backlinks.length)}`,
  ].join("\n");

  return {
    content: [{ type: "text", text: `${header}\n\n${page.content}` }],
    structuredContent: {
      path: page.path,
      title: page.title,
      kind: page.kind,
      ...(page.language !== undefined ? { language: page.language } : {}),
      ...(page.badge !== undefined ? { badge: page.badge } : {}),
      ...(page.description !== undefined
        ? { description: page.description }
        : {}),
      ...(page.groupTitle !== undefined ? { groupTitle: page.groupTitle } : {}),
      breadcrumbs: page.breadcrumbs,
      headings: page.headings,
      outgoingLinks: page.outgoingLinks,
      backlinks: page.backlinks,
      prev: page.prev,
      next: page.next,
      sizeBytes: page.sizeBytes,
      content: page.content,
      ...extra,
    },
  };
}

export const getWikiOverviewQuery: ViewerQuery<
  WikiModel,
  Record<string, never>
> = {
  description:
    "Return wiki metadata, grouped navigation tree, link statistics, and the currently active page path.",
  input: emptyInputSchema,
  viewUri: WIKI_VIEWER_URI,
  execute(model, _input, ctx) {
    const active = getActivePage(model, ctx.sessionId);
    return buildOverviewResult(model, active);
  },
};

export const readPageQuery: ViewerQuery<WikiModel, { readonly path: string }> =
  {
    description:
      "Read a single wiki page including its Markdown/text content, breadcrumbs, TOC headings, outgoing links, incoming backlinks, and prev/next pages.",
    input: pagePathInputSchema,
    execute(model, input) {
      const page = resolvePageOrThrow(model, input.path);
      return buildPageResult(page);
    },
  };

export const searchWikiQuery: ViewerQuery<
  WikiModel,
  { readonly query: string; readonly limit?: number | undefined }
> = {
  description:
    "Search across all wiki page titles, paths, headings, and body content with ranked match snippets.",
  input: searchInputSchema,
  execute(model, input) {
    const full = getFullWikiModel(model);
    const hits = searchWiki(full, input.query, input.limit ?? 20);
    const summary =
      hits.length === 0
        ? `No pages matched "${input.query}".`
        : hits
            .map(
              (hit, index) =>
                `${String(index + 1)}. ${hit.title} (${hit.path})${hit.badge ? ` [${hit.badge}]` : ""}\n   ${hit.snippet}`,
            )
            .join("\n");

    return {
      content: [{ type: "text", text: summary }],
      structuredContent: {
        query: input.query,
        totalHits: hits.length,
        hits,
      },
    };
  },
};

export const navigatePageQuery: ViewerQuery<
  WikiModel,
  { readonly path: string }
> = {
  description:
    "Jump the active wiki view to a specific page path and return its structured page metadata and content.",
  input: pagePathInputSchema,
  viewUri: WIKI_VIEWER_URI,
  execute(model, input, ctx) {
    const page = resolvePageOrThrow(model, input.path);
    const active = setActivePage(model, ctx.sessionId, page.path);
    return buildPageResult(page, {
      activePath: active.path,
      activeSeq: active.seq,
    });
  },
};

export const wikiViewStateSchema = z
  .object({
    activePage: z.string().min(1).max(512),
  })
  .strict();

export type WikiViewState = z.infer<typeof wikiViewStateSchema>;

export const updatePageOperator: EditableOperator<
  WikiModel,
  { readonly path: string; readonly content: string }
> = {
  description:
    "Replace the complete UTF-8 content of an existing Wiki page (Markdown or a referenced text attachment, at most 2 MiB). Rebuilds headings, search and backlinks and updates the open read-only view. Call save to persist the edited Bundle.",
  input: pagePathInputSchema
    .extend({ content: z.string().max(MAX_PAGE_BYTES) })
    .strict(),
  apply(prev, input, { signal }) {
    signal?.throwIfAborted();
    const page = resolvePageOrThrow(prev, input.path);
    const model = updateWikiPage(prev, page.path, input.content);
    return {
      model,
      result: {
        content: [{ type: "text", text: `Updated Wiki page: ${page.path}` }],
        structuredContent: { path: page.path },
      },
    };
  },
};

export const wikiViewer = defineEditableViewer<WikiModel>({
  name: "ipab-wiki-viewer",
  version: "0.1.0",
  model: wikiModelParser,
  codecs: [wikiCodec],
  queries: {
    get_wiki_overview: getWikiOverviewQuery,
    read_page: readPageQuery,
    search_wiki: searchWikiQuery,
    navigate_page: navigatePageQuery,
  },
  operators: {
    update_page: updatePageOperator,
  },
  viewState: {
    schema: wikiViewStateSchema,
    initial: (model: Readonly<WikiModel>) => ({ activePage: model.home }),
    description:
      "Currently active wiki page path displayed in the viewer (e.g. overview.md).",
  },
  views: [
    {
      resourceUri: WIKI_VIEWER_URI,
      name: "wiki-viewer",
      description:
        "Read-only multi-Markdown Wiki viewer with grouped navigation, full-text search, on-page TOC, and automatic backlinks.",
      entry: WIKI_VIEWER_ENTRY,
    },
  ],
});
