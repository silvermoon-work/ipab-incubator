# `@ipab/wiki-viewer`

Read-only multi-Markdown Wiki Open App Bundle for IPAB.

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

## Verification

```bash
pnpm --filter @ipab/wiki-viewer typecheck
pnpm --filter @ipab/wiki-viewer test
pnpm --filter @ipab/wiki-viewer build
```
