# Bug Viewer / IPAB Bug v1

A private Viewer with Agent-only editing for portable Bug reports. The exact
complete type is defined in [schemas/bug.json](schemas/bug.json). No npm
publication, automatic Swarm writes, external media hosting or issue-tracker
integration is involved.

## Contract

The manifest points to a JSON entry and the complete pure type definition:

```yaml
title: Draft disappears when switching products
entry: bug.json
type: bug-type.json
```

The entry has required `version: 1`, `title`, ordered `reproSteps` (1–24),
`expected` and `actual`. Each step/result is `{text, media: []}`. Text is plain
UTF-8, not HTML or executable Markdown. Optional metadata:

- `product: {name, version?}`: the affected product, not the reporting app.
- `priority`: P0 immediate, P1 next, P2 planned, P3 backlog, P4 optional.
  Priority represents scheduling, not impact; absence means not triaged.
- `severity`: blocker (cannot proceed), critical (severe impact), major (core
  function broken), minor (limited impact), trivial (cosmetic). Absence means
  not assessed; no automatic priority/severity conversion.
- `environment`: OS, browser, device, configuration and other reproduction
  context.

Each section can reference up to 8 media files:

```json
{
  "text": "The submit button has disappeared.",
  "media": [
    {
      "path": "media/after-submit.png",
      "contentType": "image/png",
      "alt": "The report form after submit, with no action buttons",
      "caption": "Actual result after the second reproduction step"
    },
    {
      "path": "media/reproduction.webm",
      "contentType": "video/webm",
      "alt": "Recording of the complete reproduction sequence"
    }
  ]
}
```

Paths are flat, safe Bundle-local files under `media/`; external URLs, SVG,
scripts, absolute paths and traversal are not supported. Supported declarations:
PNG, JPEG, GIF, WebP, MP4, WebM. `alt` is required; `caption` is optional. Video
codec availability depends on the browser. Declarations do not prove file
encoding; decode failures are visible in the UI. Reusing the same path requires
the same content type. Unknown entry fields are rejected, not silently dropped.
The type validates entry structure; the App additionally checks referenced
files, nonempty media, aggregate sizes and content-type consistency.

App budgets: compact encoded entry at most 24 KiB; original entry bytes also at
most 24 KiB; unique media at most 32 MiB total. Media stays in separate UnixFS
files, never embedded as base64 in the Bug JSON. Transfer uses bounded 24 KiB
chunks within the existing 64 KiB browser bridge. Local browser Blob URLs enable
image/video playback without granting remote network access. Playback is loaded
on demand, has no autoplay and reports unsupported formats. Agents supply
accessible descriptions; stored paths use SHA-256 names.

## Use in a Swarm

After explicit publication and registration (below), with the target Swarm
selected:

```sh
ipab template render bug "Draft disappears" -o ./my-bug
ipab bundle build ./my-bug
ipab open CONTENT_CID
```

The browser is read-only: it renders title, product/version, priority, severity,
environment, ordered steps, expected/actual results and image/video evidence. It
displays `revision`, `dirty` and `confirmedCid`, and follows Agent edits, saves
and Bundle loads live. There are no forms, upload/delete controls or save
buttons. The Bug v1 contract has no comments or timeline fields; this viewer
preserves that exact type rather than inventing or discarding fields.

Agents use `update_bug` with the previous Bug for optimistic concurrency and
`attach_media` to add base64 evidence. Removing a reference or changing a
description/caption uses `update_bug`. The built-in `save` creates a Checkpoint;
`load_bundle({bundleCid, force?: boolean})` replaces the session content in
place and rejects unsaved changes unless `force: true` is explicit.

Use the Citations dock to pick report targets and share numbered references such
as `[1]` and `[2]` with an Agent. Title (`bug.title`), metadata (`bug.priority`,
`bug.product.version`, etc.), reproduction steps (`bug.reproSteps` and
individual steps like `bug.reproSteps.0`), results (`bug.expected`,
`bug.actual`) and evidence (`bug.actual.media.0`, etc.) expose stable DOM
target, label, kind and excerpt attributes. Agent `set_citations` directives can
replace/clear citations, expand/collapse the panel, enable/disable picking and
focus/scroll by locator or reference number without changing report revision or
dirty state. Highlights and the dock sit above the sticky header (z-index
10/20/30 for header/overlay/dock). Live rendering resynchronizes DOM citations;
unmount disposes selection listeners and media URLs without closing the session.

No automatic publication or Name update occurs. A checkpoint is retained only
while the execution lives; explicitly retain it under a local Swarm path before
closing if needed, for example `ipab --swarm local fs set snapshots/bug CID`.
Finish retention follows enabled execution history. Cancel, closing a tab and
terminating the process are not Finish. Input Bundles remain unchanged;
unmodified resources/metadata retain their original links. Removed media can
remain as unreferenced files because the Viewer SDK patch API preserves other
files. Do not treat removal from a report as erasure of published historical
evidence.

## Build and explicit delivery

```sh
pnpm --filter @ipab/bug-viewer build
pnpm --filter @ipab/bug-viewer typecheck
pnpm --filter @ipab/bug-viewer test
npx eslint bundles/bug-viewer --max-warnings=0
npx prettier --check bundles/bug-viewer
pnpm --filter @ipab/bug-viewer test-coverage
```

Build creates `dist/app.car`, `dist/app.source.car`, `dist/bug-example.car`,
`dist/bug-template.car` and `dist/bug-contract.car`, without importing into the
device Store. The template and example get the authoritative type directly from
the App schema, not a parallel hand-maintained definition. The template uses the
standard exact Template type. App support is derived from its Viewer codecs.

Authorized operators can explicitly publish and register:

```sh
ipab --swarm DAMoE fs set apps/bug --source ./bundles/bug-viewer/dist/app.car
ipab --swarm DAMoE fs publish types/bug ./bundles/bug-viewer/dist/bug-contract.car
ipab --swarm DAMoE template set bug ./bundles/bug-viewer/dist/bug-template.car
ipab --swarm DAMoE fs publish examples/bug ./bundles/bug-viewer/dist/bug-example.car
ipab binding set BUG_TYPE_CID APP_CID --swarm DAMoE
```

Use the Swarm's configured template prefix if it differs from `ipab/template`.
Inspect the example to get its exact Bug type CID; the `types/bug` content CID
identifies the documentation Bundle, **not** the Bug type itself. Occupied Names
require inspecting the current target and explicit `--expect OLD_TARGET_CID`; do
not blindly overwrite existing content.

The App uses `defineViewer` / `runViewer` from `@ipab/viewer-sdk@0.1.0` over the
zero-port `ipab.mcp` channel, with no application HTTP listener, stdout
descriptor or generic filesystem/CID proxy. Its offline `resources/mcp` view
assets are hosted by the Daemon. `read_bug` and `read_media` are read-only
queries with visibility `["model", "app"]`. `update_bug`, `attach_media`,
`save`, `load_bundle` and `set_citations` have visibility `["model"]`: the
browser cannot invoke writes. `session_state`, `close` and `session_suspend` are
SDK-managed app-only lifecycle tools. The browser boots with `bootViewer` and
mounts `mountViewerSelection` from `@ipab/viewer-sdk/view`; no legacy SDK
compatibility layer remains. Trusted Node execution is not a sandbox.
