# IPAB UML Viewer (`@ipab/uml-viewer`)

Strictly read-only multi-diagram UML Studio Viewer built on
`@ipab/open-sdk/viewer` and `@ipab/uml-core`.

## Overview

- **Zero-port `ipab.mcp` channel**: Runs inside the IPAB Daemon and serves an
  offline multi-file React + React Flow + SVG view from `resources/mcp/`.
- **Strict read-only contract**: Uses `defineViewer`, `runViewer`, and
  `bootViewerView`. Never exposes write operators, `save`, `session_suspend`, or
  draft recovery tools.
- **Exact Bundle Type**: Matches `schemas/uml-studio.json` (byte-identical to
  `packages/uml-core/schemas/uml-studio.json`), sharing the exact same Type CID
  as `@ipab/uml-editor`.
- **Interactive View**: `ui://ipab-uml/viewer` (`resources/mcp/index.html`).

## Registered Read-Only Queries

All queries are registered with `readOnlyHint: true`:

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

Built-in Viewer tools: `session_state` (returns `ViewerSessionMeta`) and `close`
(submits the original immutable input Bundle CID).

## Shared geometry and snapshot identity

State nodes have explicit model sizes. The interactive canvas, SVG export and
PNG snapshots consume the same resolved parent/child coordinates, edge paths and
label boxes. Moving nodes repairs stale routes, including descendant edges and
self-loops; Sequence views retain their shared geometry engine.

Snapshots identify `documentId`, `viewId` and a SHA-256 `modelDigest`. The
current Open SDK rc.5 Query context does not expose authoritative `sessionId` or
`revision`; those fields are explicitly `null`, not inferred from a counter or
caller input. This remains a host-metadata acceptance gap. A generated snapshot
is not a browser screenshot, and node-overlap checks alone do not prove visual
quality.

## Build & Test

```sh
pnpm --filter @ipab/uml-viewer build
pnpm --filter @ipab/uml-viewer typecheck
pnpm --filter @ipab/uml-viewer test
pnpm --filter @ipab/uml-viewer test-coverage
```

Building produces `dist/prepared-app/` (with multi-file
`resources/mcp/index.html` and `resources/mcp/assets/*`) and `dist/app.car`.
