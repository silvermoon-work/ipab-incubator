# IPAB Incubator

Incubator repository for domain IPAB App Bundles. Apps here consume published
core `@ipab/*` packages and graduate to standalone repositories as they mature.

## Incubating Bundles

- [Bug Viewer](bundles/bug-viewer/README.md) (`@ipab/bug-viewer`)
- [Tower Viewer](bundles/tower-viewer/README.md) (`@ipab/tower-viewer`,
  [Deployment & Acceptance Guide](bundles/tower-viewer/DEPLOYMENT.md))
- [Weekly Draft Viewer](bundles/weekly-draft-viewer/README.md)
  (`@ipab/weekly-draft-viewer`)
- [Office Opener](bundles/office-opener/README.md) (`@ipab/office-opener`)
- [UML Viewer](bundles/uml-viewer/README.md) (`@ipab/uml-viewer`)

> Graduated System Apps (`template-viewer`, `wiki-viewer`, and unified
> single-doc Markdown + Wiki support) have moved to `silvermoon-work/ipab-apps`.

## Design Proposals

- [Product Profile v1 and Viewer](proposals/product-profile/README.md): a
  portable Markdown design Bundle; the proposed product-profile viewer is not
  implemented.

## Development

```sh
pnpm install
pnpm check
```

### IPAB compatibility

The [workspace catalog](pnpm-workspace.yaml) pins Kernel ABI 1.0.0 tooling:
`@ipab/kernel` `0.3.1-rc.0`, `@ipab/kernel-client` `0.3.0`, `@ipab/app-protocol`
and `@ipab/viewer-sdk` `0.3.0-rc.0`, the App, MCP Apps and Web App SDKs
`0.2.0-rc.0`, and the direct `@ipab/bundle` and `@ipab/bundle-builder`
dependencies `0.2.0`. The single-tree `@ipab/cli` `0.3.0-rc.0` brings its own
host and Bundle tooling.

For local operations select the workbench with `IPAB_STATE_DIR` or the CLI
global `--state-dir` option. Use single-tree paths to store or look up content.
The pinned CLI's `open` does not pass the content CID in App arguments; launch
these Apps with `ipab exec APP -- CONTENT_CID`. MCP Viewers also need
`--app-cid APP_CID` as an App argument before the content CID so they can read
their packaged UI. Authority URIs are not workbench selectors or aliases for
paths.

The migrated App Bundles run under Kernel ABI 1.0.0 (`runKernelApp` +
`KernelClient`). Viewer SDK bundles (`bug-viewer`, `weekly-draft-viewer`,
`tower-viewer`, `uml-viewer`, `design-arena-viewer`) and `@ipab/uml-core` use
`@ipab/viewer-sdk` + `@ipab/mcp-apps-sdk` over Kernel session request/event
transport. Browser views are strictly read-only (`bootViewer` +
`mountViewerSelection`), displaying session status (`revision`, `dirty`,
`confirmedCid`) and bidirectional `[1]` / `[2]` Citation selection
(`data-ipab-target` + Agent `set_citations`). Write `operators`, `save`,
`load_bundle` (with `force?: boolean`), and `set_citations` are Agent-only
(`visibility: ["model"]`). Editable viewers persist saves natively via
`KernelClient.uploadFile` + `content.commit`. Office Opener remains an
external-application launcher adapted to `runKernelApp`.

After an IPAB upgrade, run `pnpm check` for static checks, builds, lint, and
unit/mock tests, and `pnpm check-release` to run coverage gates and real
`@ipab/kernel` E2E tests. Build scratch directories (`.ipab-*-build-*`,
`.ipab-app-*`) are generated output, excluded from source checks so parallel
formatting and builds do not race.
