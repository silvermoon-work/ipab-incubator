# IPAB UML Viewer (`@ipab/uml-viewer`)

Strictly read-only multi-diagram UML Studio Viewer built on `@ipab/viewer-sdk`
and `@ipab/uml-core`.

## Overview

- **Zero-port `ipab.mcp` channel**: Runs inside the IPAB Daemon and serves an
  offline multi-file React + React Flow + SVG view from `resources/mcp/`.
- **Strict read-only contract**: Uses `defineViewer`, `runViewer`, and
  `bootViewer`. Its codec omits `save`, so sessions are read-only and never
  expose write operators, `save`, or draft recovery tools.
- **Live sync & bidirectional Citations**: Supports built-in `load_bundle` for
  in-place Bundle switching and `set_citations` paired with `UmlStudioApp`'s
  `mountViewerSelection` integration for bidirectional element/region citations.
- **Exact Bundle Type**: Matches `schemas/uml-studio.json` (byte-identical to
  `packages/uml-core/schemas/uml-studio.json`), sharing the exact same Type CID
  as `@ipab/uml-editor`.
- **Interactive View**: `ui://ipab-uml/viewer` (`resources/mcp/index.html`).

## Registered Read-Only Queries

All queries are registered with `readOnlyHint: true` and
`visibility: ["model", "app"]`:

- `get_document_summary` (bound to `ui://ipab-uml/viewer`)
- `get_backbone`
- `get_view`
- `inspect_element`
- `inspect_view_layout`
- `validate_document`
- `export_svg`
- `export_mermaid`
- `render_view_snapshot` (renders a full view or cropped `elementIds` subgraph
  to an inline `image/png` snapshot with geometry metadata for visual
  inspection)

Built-in Viewer tools:

- Model-visible (`visibility: ["model"]`): `load_bundle` (in-place live sync to
  a new UML Bundle CID) and `set_citations` (Agent-driven citations and panel
  focus directives).
- App-visible (`visibility: ["app"]`): `session_state` (returns
  `ViewerSessionState` with `ViewerSessionMeta`), `close` (submits the active
  confirmed Bundle CID), and `session_suspend`.

## Shared geometry and snapshot identity

State nodes have explicit model sizes. The interactive canvas, SVG export and
PNG snapshots consume the same resolved parent/child coordinates, edge paths and
label boxes. Moving nodes repairs stale routes, including descendant edges and
self-loops; Sequence views retain their shared geometry engine.

Snapshots identify `documentId`, `viewId` and a SHA-256 `modelDigest`. A
generated snapshot is not a browser screenshot, and node-overlap checks alone do
not prove visual quality.

## Build & Test

```sh
pnpm --filter @ipab/uml-viewer build
pnpm --filter @ipab/uml-viewer typecheck
pnpm --filter @ipab/uml-viewer test
pnpm --filter @ipab/uml-viewer test-coverage
```

Building produces `dist/prepared-app/` (with multi-file
`resources/mcp/index.html` and `resources/mcp/assets/*`) and `dist/app.car`.
