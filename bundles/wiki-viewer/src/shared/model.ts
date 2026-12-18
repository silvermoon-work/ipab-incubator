import { z } from "zod";

export const wikiNavItemSchema = z
  .object({
    title: z.string().min(1).max(200),
    path: z.string().min(1).max(512),
    badge: z.string().min(1).max(24).optional(),
    description: z.string().max(400).optional(),
  })
  .strict();

export const wikiNavGroupSchema = z
  .object({
    title: z.string().min(1).max(120),
    collapsed: z.boolean().optional(),
    items: z.array(wikiNavItemSchema),
  })
  .strict();

export const wikiManifestSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(1000).optional(),
    home: z.string().min(1).max(512),
    nav: z.array(wikiNavGroupSchema).optional(),
  })
  .strict();

export type WikiManifestNavItem = z.infer<typeof wikiNavItemSchema>;
export type WikiManifestNavGroup = z.infer<typeof wikiNavGroupSchema>;
export type WikiManifest = z.infer<typeof wikiManifestSchema>;

export interface WikiNavItem {
  readonly title: string;
  readonly path: string;
  readonly badge?: string;
  readonly description?: string;
}

export interface WikiNavGroup {
  readonly id: string;
  readonly title: string;
  readonly collapsed: boolean;
  readonly items: readonly WikiNavItem[];
}

export interface WikiHeading {
  readonly level: number;
  readonly text: string;
  readonly id: string;
}

export interface WikiLinkRef {
  readonly path: string;
  readonly title: string;
  readonly badge?: string;
  readonly groupTitle?: string;
}

export type WikiPageKind = "markdown" | "code" | "text";

export interface WikiPageRecord {
  readonly path: string;
  readonly title: string;
  readonly kind: WikiPageKind;
  readonly language?: string;
  readonly content: string;
  readonly headings: readonly WikiHeading[];
  readonly outgoingLinks: readonly string[];
  readonly backlinks: readonly WikiLinkRef[];
  readonly badge?: string;
  readonly description?: string;
  readonly groupTitle?: string;
  readonly breadcrumbs: readonly string[];
  readonly prev: WikiLinkRef | null;
  readonly next: WikiLinkRef | null;
  readonly sizeBytes: number;
}

export interface WikiStats {
  readonly totalPages: number;
  readonly markdownPages: number;
  readonly attachmentPages: number;
  readonly groupCount: number;
  readonly totalLinks: number;
}

export interface WikiSearchHit {
  readonly path: string;
  readonly title: string;
  readonly badge?: string;
  readonly groupTitle?: string;
  readonly score: number;
  readonly snippet: string;
  readonly matchedInTitle: boolean;
}

export interface WikiPageSummary {
  readonly path: string;
  readonly title: string;
  readonly kind: WikiPageKind;
  readonly language?: string;
  readonly badge?: string;
  readonly description?: string;
  readonly groupTitle?: string;
  readonly sizeBytes: number;
  readonly headingCount: number;
  readonly backlinkCount: number;
}

export interface WikiFullModel {
  readonly contentKey: string;
  readonly title: string;
  readonly description: string;
  readonly home: string;
  readonly nav: readonly WikiNavGroup[];
  readonly pages: Readonly<Record<string, WikiPageRecord>>;
  readonly orderedPaths: readonly string[];
  readonly stats: WikiStats;
}

export interface WikiModel {
  readonly contentKey: string;
  readonly title: string;
  readonly description: string;
  readonly home: string;
  readonly nav: readonly WikiNavGroup[];
  readonly pageIndex: Readonly<Record<string, WikiPageSummary>>;
  readonly initialPage: WikiPageRecord;
  readonly orderedPaths: readonly string[];
  readonly stats: WikiStats;
}

export function parseWikiManifest(raw: unknown): WikiManifest {
  return wikiManifestSchema.parse(raw);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isWikiPageRecord(value: unknown): value is WikiPageRecord {
  if (!isObjectRecord(value)) return false;
  return (
    typeof value.path === "string" &&
    typeof value.title === "string" &&
    (value.kind === "markdown" ||
      value.kind === "code" ||
      value.kind === "text") &&
    typeof value.content === "string" &&
    Array.isArray(value.headings) &&
    Array.isArray(value.outgoingLinks) &&
    Array.isArray(value.backlinks) &&
    Array.isArray(value.breadcrumbs) &&
    typeof value.sizeBytes === "number"
  );
}

export function isWikiSearchHit(value: unknown): value is WikiSearchHit {
  if (!isObjectRecord(value)) return false;
  return (
    typeof value.path === "string" &&
    typeof value.title === "string" &&
    typeof value.score === "number" &&
    typeof value.snippet === "string" &&
    typeof value.matchedInTitle === "boolean"
  );
}

export function isWikiModel(value: unknown): value is WikiModel {
  if (!isObjectRecord(value)) return false;
  if (
    typeof value.contentKey !== "string" ||
    typeof value.title !== "string" ||
    typeof value.description !== "string" ||
    typeof value.home !== "string" ||
    !Array.isArray(value.nav) ||
    !Array.isArray(value.orderedPaths) ||
    !isObjectRecord(value.pageIndex) ||
    !isWikiPageRecord(value.initialPage) ||
    !isObjectRecord(value.stats)
  ) {
    return false;
  }
  return (
    typeof value.stats.totalPages === "number" &&
    typeof value.stats.markdownPages === "number" &&
    typeof value.stats.attachmentPages === "number" &&
    typeof value.stats.groupCount === "number" &&
    typeof value.stats.totalLinks === "number"
  );
}
