# Weekly Draft Viewer

Private MCP Apps Bundle for one portable contribution draft. Agents edit the
validated model through `@ipab/viewer-sdk`; the browser is read-only. Nothing
contacts Weekly, uploads files, or publishes. The body is **plain text**, not a
claim of Weekly Markdown support.

## Build and open

From the repository root, using the pinned Node and pnpm:

```powershell
pnpm install
pnpm exec turbo run build --filter=@ipab/weekly-draft-viewer
```

Select the local workbench with `IPAB_STATE_DIR`, then register the generated
CARs from the repository root:

```powershell
$app = ipab --json app set weekly-draft .\bundles\weekly-draft-viewer\dist\app.car | ConvertFrom-Json
ipab fs set /drafts/weekly .\bundles\weekly-draft-viewer\dist\draft.car
$draft = ipab --json bundle inspect /drafts/weekly | ConvertFrom-Json
ipab binding set $draft.schemaCid weekly-draft
ipab exec weekly-draft -- --app-cid $app.cid $draft.cid
```

The browser displays the draft, attribution, source link, attachments and live
`revision`, `dirty`, and `confirmedCid` state. There are no editing forms or
save buttons. Ask an Agent to edit and call `save` for a new content CID. To
retain it under a local path in the same workbench, run
`ipab fs set /snapshots/draft SAVED_CID`. Neither operation publishes or submits
the draft. Closing the browser tab does not stop the MCP session. The App
provides offline MCP Apps assets, not its own HTTP listener. Trusted Node app,
**not a sandbox**.

Outputs are `dist/app.car` and a blank `dist/draft.car`. Build does not import,
retain, register, or publish.

## Format and authoring

The manifest selects `draft.json`. The complete type comes from
`schemas/contribution.json`; build generates the sample's pure type from it.
Required fields are `kind: "weekly-contribution"`, `version: 1`, `title`,
`body`. Optional fields: ordered `authors`, HTTP(S) `externalLink`,
`attachments`. Empty title/body can be saved but fail submission checks. Authors
omitted means unspecified/preserve existing; `[]` means explicitly clear, never
inferred.

Existing attachments must use safe unique `assets/` paths and unique IDs, with
`mediaType` PNG/JPEG/WebP/MP4. The loader checks existence and file signatures
(not full media decoding), with a 16 MiB per-file read budget. Attachment
references are read-only in this viewer; add files using author tooling and
rebuild the Bundle. The UI lists their descriptions, not an inline media player.
Untouched files retain their original links on save.

## Agent interface

Use a compatible IPAB MCP Apps client to call the active App session's tools and
display `ui://ipab-weekly-draft-viewer/viewer` when the host exposes it. There
is no app-owned HTTP MCP endpoint.

- `read_draft`: returns `{draft,hash}` from one snapshot.
- `update_draft`: `{expectedModelHash,draft}`; queued hash checks reject stale
  writes. Agent-only.
- `validate_submission`: errors, warnings, Unicode character counts.
- `prepare_contribution`: working-copy fields and attachment list, no network.
- `save`: Agent-only creation of a new content Bundle.
- `load_bundle`: Agent-only `{bundleCid,force?:boolean}` in-place live reload.
  Unsaved edits are protected unless `force: true`.
- `set_citations`: Agent-only citation and panel control, without changing the
  draft revision or dirty state.
- `close`, `session_state`: built-in app lifecycle tools.

The three read-only queries have `visibility: ["model", "app"]`. Write
operators, `save`, `load_bundle`, and `set_citations` have
`visibility: ["model"]`; the UI has no write runtime or compatibility layer.

## Citations

The view uses `bootViewer` and `mountViewerSelection`. Use the Citations dock to
pick targets as `[1]`, `[2]` and share their labels/excerpts with the Agent.
Stable DOM locators include `draft.title`, `draft.body`, `draft.body.1` (1-based
paragraphs), `draft.authors`, `draft.authors.1`, `draft.link`,
`draft.attachments`, `draft.attachments.<encoded attachment ID>`,
`draft.session-meta`, `draft.status`, and `draft.bundle-cid`. Each target has
`data-ipab-target`, `data-ipab-label`, `data-ipab-kind`, and
`data-ipab-excerpt`.

Agents can highlight targets, open/collapse the panel, enable picking, and focus
a locator or citation number:

```json
{
  "citations": [{ "locator": "draft.title" }, { "locator": "draft.body.1" }],
  "panelOpen": true,
  "picking": true,
  "focus": 2
}
```

Citation state is synchronized after each render; removed targets are pruned,
and loading a different Bundle clears stale citations. The sticky header is at
z-index 10, with the selection overlay at 20 and dock at 30.

For actual supply: checkpoint, independently retain, read that **exact saved
CID**, confirm destination/attribution, then use an outer Agent's Weekly MCP
connection. Read the latest remote revision before `save_content`; attachments
require separate authorization/export/upload. This App neither possesses nor
proxies the host Agent's Weekly connection. Dropping a link locally does not
establish how Weekly clears an existing remote link.

## Validation

```powershell
pnpm --filter @ipab/weekly-draft-viewer typecheck
pnpm --filter @ipab/weekly-draft-viewer test
pnpm check
```
