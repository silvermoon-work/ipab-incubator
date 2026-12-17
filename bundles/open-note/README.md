# Open Note: Agent-edited note with a read-only citation view

Private example consuming `@ipab/viewer-sdk@0.1.0`, not an npm release. One
declarative Viewer supports two **exact** Bundle types: v1 `{title,text}` and v2
`{version:2,title,body:{text}}`. Both load into the same validated
`{title,text}` model and share `show_note` / `read_entry` queries and the
Agent-only `update_note` operator. Matching uses the complete type CID, never
MIME or structural guesses. Saving preserves the input format.

Codecs read only the entry with a 1 MiB UTF-8 limit, using `readViewerFile`, and
validate its shape. Saves patch only the entry; all other files, including the
manifest, exact type and `companion.txt`, survive unchanged. `save` creates an
immutable Checkpoint and advances `confirmedCid`. `close` submits the last
confirmed Checkpoint (or the input CID), never unsaved edits.

## Architecture

- [Server](src/app.ts): `noteViewer = defineViewer<NoteModel>(...)` declares
  codecs, queries, operators and the offline view.
- [Entry](src/main.ts): `runViewer({ viewer: noteViewer })` owns the session and
  MCP server over zero-port `openChannel("ipab.mcp")`. There is no separate HTTP
  listener or stdout discovery descriptor.
- [View](src/mcp-view.ts): `bootViewer` provides a strictly read-only runtime.
  The page displays the title, complete Markdown body as text blocks, revision,
  dirty state and confirmed CID. It has **no editor, local draft, Save button,
  or browser write calls**. Agent edits, saves and `load_bundle` refresh it
  automatically; terminated sessions remain read-only snapshots.
- **Citations**: `mountViewerSelection` supplies the picking overlay and
  Citations panel. Title (`title`), Markdown blocks (`block-0`, `block-1`, ...)
  and metadata (`meta.revision`, `meta.dirty`, `meta.confirmedCid`) have
  `data-ipab-target`, `data-ipab-label`, `data-ipab-kind` and
  `data-ipab-excerpt` attributes. `show_note` returns block IDs for Agent
  targeting. Picking content syncs numbered `[1]`, `[2]` references to model
  context; the panel can focus the page target. Agent `set_citations` can
  replace/clear citations, expand/collapse the panel, toggle picking and focus a
  locator or reference number (`scroll: false` suppresses page scrolling). Every
  rendered update calls `selection.syncDom()`; unmount disposes it.
  Overlay/header/dock layers are explicitly ordered at z-index 10/20/30.
  Citation numbers survive same-Bundle revisions for surviving targets;
  switching Bundle CID clears stale references.

## MCP interface

`createViewerMcpServer` (used internally by `runViewer`) registers these tools:

| Tool              | Visibility     | Input                                             | Effect                                                                                                           |
| ----------------- | -------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `show_note`       | `model`, `app` | `{}`                                              | Open the read-only view and return model, blocks and summary                                                     |
| `read_entry`      | `model`, `app` | `{}`                                              | Read current `{title,text}`                                                                                      |
| `update_note`     | `model`        | `{title,text}`                                    | Validate and replace the in-memory model (writable sessions only)                                                |
| `save`            | `model`        | `{expectCid?}`                                    | Confirm a Checkpoint; CAS write-back when target is writable                                                     |
| `load_bundle`     | `model`        | `{bundleCid,force?}`                              | Load a supported Bundle in place; reject dirty/pending-draft loads unless `force: true` explicitly discards them |
| `set_citations`   | `model`        | `{citations?,panelOpen?,picking?,focus?,scroll?}` | Control citations without changing document revision or dirty state                                              |
| `session_state`   | `app`          | `{}`                                              | Read model and session metadata, including Bundle and citation directives                                        |
| `close`           | `app`          | `{}`                                              | Close and submit the confirmed CID                                                                               |
| `session_suspend` | `app`          | `{}`                                              | Host-driven passive suspend                                                                                      |
| `restore_draft`   | `model`        | `{}`                                              | Restore a pending local Hot Exit draft (when available)                                                          |
| `discard_draft`   | `model`        | `{}`                                              | Discard a pending local Hot Exit draft (when available)                                                          |

Both queries have `readOnlyHint: true`. Browser access to Agent-only tools is
denied by the host. There is no legacy Open SDK compatibility layer.

For example, after `show_note`, an Agent can issue:

```json
{
  "citations": [
    { "locator": "title", "ref": 1 },
    { "locator": "block-1", "ref": 2 }
  ],
  "panelOpen": true,
  "picking": true,
  "focus": 2
}
```

## Build and validation

From the repository root with the specified Node/pnpm and installed
dependencies:

```sh
pnpm --filter @ipab/open-note build
pnpm --filter @ipab/open-note typecheck
pnpm --filter @ipab/open-note test
npx eslint bundles/open-note --max-warnings=0
npx prettier --check bundles/open-note
```

The build derives exact types with `supportedTypes(noteViewer)` and passes them
to `prepareApp`. Prebuild bundles `app.cjs` and self-contained offline
`mcp/viewer.html`. Outputs include `dist/app.car`, `dist/app.source.car`,
`dist/note.car` and `dist/note-v2.car`. Build does not register, publish, pin,
or import into your Store.

Tests cover both exact codecs, bounded/cancelled reads, validation, entry-only
saves, query/operator visibility, Checkpoint/CAS semantics, `load_bundle`
including `force`, pending drafts, citation directives, read-only browser
rendering and two-way numbered citations. Real CAR tests exercise the published
CLI Daemon MCP and verify browser writes are denied while Agent writes work.

## Shared routing (explicit action)

Inspect either note to obtain its exact type CID, then explicitly register both
formats if desired:

```sh
ipab binding set TYPE_CID APP_CID --swarm URL_OR_ALIAS
ipab open CONTENT_CID --swarm URL_OR_ALIAS
```

Registration writes shared Names in the selected Swarm. Open passes only the
content CID; custom registration argv is not supported.
