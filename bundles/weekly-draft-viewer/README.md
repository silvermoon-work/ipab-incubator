# Weekly Draft Viewer

Private MCP Apps Bundle for one portable contribution draft. Agents edit the
validated model through `@ipab/viewer-sdk@0.1.0`; the browser is read-only.
Nothing contacts Weekly, uploads files, or publishes. The body is **plain
text**, not a claim of Weekly Markdown support.

## Build and open

From the repository root, using the pinned Node and pnpm:

```powershell
pnpm install
pnpm exec turbo run build --filter=@ipab/weekly-draft-viewer
```

Import the generated CARs, then run with the App CID and content CID:

```powershell
$app = (pnpm --filter @ipab/weekly-draft-viewer exec ipab --json bundle import .\dist\app.car | ConvertFrom-Json).cid
$draft = (pnpm --filter @ipab/weekly-draft-viewer exec ipab --json bundle import .\dist\draft.car | ConvertFrom-Json).cid
pnpm --filter @ipab/weekly-draft-viewer exec ipab exec $app $draft
```

The browser displays the draft, attribution, source link, attachments and live
`revision`, `dirty`, and `confirmedCid` state. There are no editing forms or
save buttons. Ask an Agent to edit and call `save` for a new content CID. While
the app is running, independently retain it with
`ipab --swarm local fs set snapshots/draft CID` (replace `CID` with the saved
value) if it must survive cancellation or history deletion. Closing the session
returns the final Bundle through execution history when enabled; closing a tab
does not finish the MCP session. The Daemon hosts the browser UI; the app opens
no HTTP port and declares no legacy Web interface. Its offline HTML includes its
browser code and uses MCP Apps postMessage calls over the zero-port `ipab.mcp`
channel. Trusted Node app, **not a sandbox**.

Outputs are `dist/app.car`, `dist/app.source.car`, and a blank `dist/draft.car`.
Build does not import, retain, register, or publish. Register the content's
exact type CID to the App CID in a selected Swarm to use `ipab open`.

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

Use the public CLI MCP service (`ipab mcp`) to start or attach to a Daemon
session. `session_exec` accepts the App CAR path and content CID in `argv`;
`session_view` displays the `ui://ipab-weekly-draft-viewer/viewer` view. Domain
tools are available through `session_call`, and browser calls through
`session_ui_call`; there is no app-owned HTTP MCP endpoint.

- `read_draft`: returns `{draft,hash}` from one snapshot.
- `update_draft`: `{expectedModelHash,draft}`; queued hash checks reject stale
  writes. Agent-only.
- `validate_submission`: errors, warnings, Unicode character counts.
- `prepare_contribution`: working-copy fields and attachment list, no network.
- `save`: Agent-only checkpoint creation and optional target CAS write-back.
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

See [Open App](../../docs/open-app.md) for immutable inputs, exact-type routing,
snapshot retention and completion semantics.
