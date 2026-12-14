# IPAB UML Editor (`@ipab/uml-editor`)

Full writable multi-diagram UML Studio Editor built on `@ipab/open-sdk/editor`
and `@ipab/uml-core`, accompanied by a ready-to-publish Order Checkout sample
content Bundle.

## Overview

- **Zero-port `ipab.mcp` channel**: Runs inside the IPAB Daemon and serves an
  offline multi-file React + React Flow + ELK + SVG view from `resources/mcp/`.
- **Serialized pure operators & explicit persistence**: Uses `defineEditor`,
  `runEditor`, and `bootEditorView`. All write operators are pure transitions
  serialized by `OpenSession`, with explicit `save` (`saved` / `unchanged` /
  `conflict`), `close`, and `session_suspend`.
- **Exact Bundle Type**: Matches `schemas/uml-studio.json` (byte-identical to
  `packages/uml-core/schemas/uml-studio.json`), sharing the exact same Type CID
  as `@ipab/uml-viewer`.
- **Interactive View**: `ui://ipab-uml/editor` (`resources/mcp/index.html`).

## Registered Queries

- `get_document_summary` (bound to `ui://ipab-uml/editor`)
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

## Registered Write Operators (Writable Sessions Only)

State layout edits rebase affected edge routes, including composite descendants
and self-loops. Live dragging, persisted layout, SVG and PNG share the same
State geometry and explicit node dimensions. Layout quality reports distinguish
node spacing, label overlaps, edge/node intersections and label/edge
intersections.

Closing a dirty editor through the UML toolbar requires an explicit choice: keep
editing, save and close, or discard and close. A save conflict leaves the editor
open. Host-initiated termination is outside this toolbar's control and must be
diagnosed separately; it is not an implicit successful save.

Snapshots contain `documentId`, `viewId` and a SHA-256 `modelDigest`.
Authoritative host `sessionId`/`revision` are unavailable in the current rc.5
Query context and are explicitly `null`; do not interpret the digest as a host
revision or a PNG as a capture of the actual browser viewport.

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

Running `pnpm --filter @ipab/uml-editor build` generates:

- `dist/app.car` — the UML Editor IPAB App Bundle
- `dist/samples/order-checkout.car` — the multi-diagram Order Checkout System
  content Bundle (5 shared entities, 5 events, State Diagram + Sequence Diagram
  with cross-diagram `triggersTransition` and `stateRef` links)

## Build & Test

```sh
pnpm --filter @ipab/uml-editor build
pnpm --filter @ipab/uml-editor typecheck
pnpm --filter @ipab/uml-editor test
pnpm --filter @ipab/uml-editor test-coverage
```
