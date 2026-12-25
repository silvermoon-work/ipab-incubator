# IPAB UML Viewer (`@ipab/uml-viewer`)

Unified multi-diagram UML Studio App Bundle built on `@ipab/viewer-sdk` and
`@ipab/uml-core`, combining read-only interactive viewing, bidirectional
citation tagging, and Agent-only editing operators, accompanied by a
ready-to-publish Order Checkout sample content Bundle.

## Overview

- **Kernel MCP transport**: Runs as an IPAB Kernel App and provides an offline
  multi-file React + React Flow + ELK + SVG view from `resources/mcp/`.
- **Read-only interactive View + bidirectional Citations + Agent-only write
  boundary**: Uses `defineViewer`, `runViewer`, and `bootViewer`. The browser
  View renders a pure read-only UML Studio workspace with live `revision` /
  `dirty` / `confirmedCid` status and bidirectional `[1]`/`[2]` citation
  tagging. All write operators, `save` (`saved` / `unchanged` / `conflict`),
  `load_bundle` (with `force?: boolean`), and `set_citations` are registered as
  Agent-only (`visibility: ["model"]`). In read-only sessions
  (`readOnly: true`), write operators and `save` are automatically hidden while
  all read-only queries, `load_bundle`, and `set_citations` remain available.
- **Exact Bundle Type**: Matches `schemas/uml-studio.json` (byte-identical to
  `packages/uml-core/schemas/uml-studio.json`).
- **Interactive View**: `ui://ipab-uml/viewer` (`resources/mcp/index.html`).

## Registered Queries (`visibility: ["model", "app"]`)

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

## Built-in Viewer Tools

- **Agent-only (`visibility: ["model"]`)**:
  - `save` (writable sessions only): serializes the current model and preview
    assets via `umlViewerCodec.save`, returning `saved` / `unchanged` /
    `conflict`.
  - `load_bundle`: live-syncs the open session to another Bundle CID in place
    (supports `force?: boolean` to discard unsaved edits or a pending draft).
  - `set_citations`: pushes bidirectional citation items, panel open/collapse,
    picking mode, focus, and scroll directives to the open browser View without
    bumping `revision` or `dirty`.
- **App-only (`visibility: ["app"]`)**: `session_state`, `close`,
  `session_suspend`.

## Registered Write Operators (Agent-only, Writable Sessions Only)

State layout edits rebase affected edge routes, including composite descendants
and self-loops. Persisted layout, SVG and PNG share the same State geometry and
explicit node dimensions. Layout quality reports distinguish node spacing, label
overlaps, edge/node intersections and label/edge intersections.

Snapshots contain `documentId`, `viewId` and a SHA-256 `modelDigest`. Do not
interpret the digest as a host revision or a PNG as a capture of the actual
browser viewport.

- **Document & Backbone**: `update_document_meta`, `upsert_entity`,
  `delete_entity`, `upsert_event`, `delete_event`
- **State Machine**: `create_state_machine`, `upsert_state`, `delete_state`,
  `upsert_transition`, `delete_transition`
- **Sequence Interaction**: `create_interaction`, `upsert_participant`,
  `reorder_participants`, `delete_participant`, `upsert_message`,
  `reorder_messages`, `delete_message`, `link_message_transition`,
  `upsert_fragment`, `delete_fragment`, `upsert_state_invariant`,
  `delete_state_invariant`, `upsert_note`, `delete_note`
- **Views & Layout**: `create_view`, `delete_view`, `update_state_layout`,
  `align_state_nodes`, `auto_layout_state_view`, `update_sequence_layout`
- **Interoperability**: `import_mermaid`

## Sample Content Bundle

Running `pnpm --filter @ipab/uml-viewer build` generates:

- `dist/app.car` — the UML Viewer IPAB App Bundle
- `dist/samples/order-checkout.car` — the multi-diagram Order Checkout System
  content Bundle (5 shared entities, 5 events, State Diagram + Sequence Diagram
  with cross-diagram `triggersTransition` and `stateRef` links)

Select the local workbench with `IPAB_STATE_DIR`. From the repository root:

```sh
ipab app set uml ./bundles/uml-viewer/dist/app.car
ipab fs set /examples/order-checkout ./bundles/uml-viewer/dist/samples/order-checkout.car
ipab --json bundle inspect /examples/order-checkout
ipab binding set UML_SCHEMA_CID uml
ipab exec uml -- --app-cid APP_CID CONTENT_CID
```

Use `schemaCid` as `UML_SCHEMA_CID` and `cid` as `CONTENT_CID` from the
inspection. Use `cid` from `ipab --json app inspect uml` as `APP_CID`. Agent
`save` returns a content CID; it does not publish or move the sample path.

## Build & Test

```sh
pnpm --filter @ipab/uml-viewer build
pnpm --filter @ipab/uml-viewer typecheck
pnpm --filter @ipab/uml-viewer test
pnpm --filter @ipab/uml-viewer test-coverage
```
