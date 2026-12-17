# `@ipab/wiki-viewer`

Read-only multi-Markdown Wiki Viewer Bundle for IPAB, powered by
`@ipab/viewer-sdk@0.2.0`.

## Bundle Schema (`schemas/wiki.json`)

- Entry content type: `application/yaml` (typically `wiki.yaml`)
- Required fields: `title`, `home`
- Optional fields: `description`, `nav` (array of collapsible groups with
  `{ title, path, badge?, description? }`)
- Any `.md` files present in the Bundle but omitted from `nav` are automatically
  discovered under **More Pages**.
- Non-Markdown files referenced in `nav` (e.g., `findings.yaml`, `.json`) render
  as syntax-styled code pages.

## MCP Tools

- `get_wiki_overview` — wiki metadata, nav tree, link stats, and active page
  path
- `read_page` — page content, breadcrumbs, extracted TOC headings, outgoing
  links, incoming backlinks, and prev/next pages
- `search_wiki` — ranked full-text + title search with context snippets
- `navigate_page` — jump the active wiki view to a page path

All four queries are read-only and visible to both the model and app. The SDK
provides `load_bundle` for live Bundle replacement, `set_citations` for
Agent-driven reference highlights, panel expansion, picking and focus, and
`get_view_state` / `set_view_state` for bidirectional, non-persistent active
page (`{ activePage }`) synchronization. The codec has no `save`, and the viewer
exposes no write operators.

## View and citations

The view uses `bootViewer` and `mountViewerSelection` with DOM strategy hooks
`onFocusTarget` and `isTargetValid`. Grouped navigation, full-text search, TOC,
backlinks and page history remain read-only. The top bar shows `revision`,
`dirty` and `confirmedCid` (full CID on hover).

Use the Citations dock to pick headings, paragraphs, code, tables, list items,
navigation, TOC and backlinks as `[1]`, `[2]` references shared with the Agent.
DOM targets use `wiki/<encoded-page-path>/<kind>/<encoded-id>` locators, with
label, kind and excerpt attributes. For example,
`wiki/overview.md/heading/key-findings` selects that heading. Citations on other
pages are preserved across page navigation (validated by `isTargetValid`) and
restore their overlay when returning to the page. Both Citations panel Locate
clicks and Agent `set_citations` focus directives invoke `onFocusTarget` to load
the page and expand its navigation group before resolving and highlighting the
DOM target (`scroll: false` suppresses scrolling without suppressing page
navigation). The overlay sits below the top bar (18 vs 20), while the citation
dock sits above it (30). Selection DOM is synchronized after rendering and
disposed on unmount; loading another Bundle clears stale page caches and
references.

## Verification

```bash
pnpm --filter @ipab/wiki-viewer typecheck
pnpm --filter @ipab/wiki-viewer test
pnpm --filter @ipab/wiki-viewer test-coverage
pnpm --filter @ipab/wiki-viewer build
npx eslint bundles/wiki-viewer --max-warnings=0
npx prettier --check bundles/wiki-viewer
```

Coverage uses the workspace's unchanged 90% gates for statements, branches,
functions and lines. Tests exercise MCP queries and lifecycle tools, bounded
UTF-8 Bundle loading, search ranking and snippets, navigation history, browser
mount/unmount, grouped and mobile navigation, attachment rendering, theme
updates, debounced search, failed/stale page requests, and bidirectional
citations across page and Bundle changes.
