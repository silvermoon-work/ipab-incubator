# IPAB Incubator

Incubator repository for domain IPAB App Bundles. Apps here consume published
core `@ipab/*` packages and graduate to standalone repositories as they mature.

## Incubating Bundles

- [Bug Viewer](bundles/bug-viewer/README.md) (`@ipab/bug-viewer`)
- [Craft App](bundles/craft-app/README.md) (`@ipab/craft-app`)
- [Tower Viewer](bundles/tower-viewer/README.md) (`@ipab/tower-viewer`,
  [Deployment & Acceptance Guide](bundles/tower-viewer/DEPLOYMENT.md))
- [Weekly Draft Viewer](bundles/weekly-draft-viewer/README.md)
  (`@ipab/weekly-draft-viewer`)
- [Office Opener](bundles/office-opener/README.md) (`@ipab/office-opener`)
- [UML Viewer](bundles/uml-viewer/README.md) (`@ipab/uml-viewer`)
- [Template Viewer](bundles/template-viewer/README.md) (`@ipab/template-viewer`)
- [Wiki Viewer](bundles/wiki-viewer/README.md) (`@ipab/wiki-viewer`)
- [Markdown Viewer](bundles/markdown-viewer/README.md) (`@ipab/markdown-viewer`,
  read-only plain Markdown Bundles with embedded MCP Apps)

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

The workspace catalog pins the Kernel ABI 1.0.0 core packages: `@ipab/kernel`
`0.3.0`, `@ipab/kernel-client` `0.2.0`, `@ipab/app-sdk` `0.2.0`,
`@ipab/mcp-apps-sdk` `0.2.0`, `@ipab/web-app-sdk` `0.2.0`, `@ipab/viewer-sdk`
`0.3.0`, `@ipab/bundle` `0.2.0`, `@ipab/bundle-builder` `0.2.0`, and `@ipab/cli`
`0.1.0`.

The migrated App Bundles run under Kernel ABI 1.0.0 (`runKernelApp` +
`KernelClient`). Markdown Viewer separately pins published Viewer SDK `0.2.1`
and MCP Apps SDK `0.1.0` to run on the currently installed CLI `0.2.0` App
protocol; it does not require upgrading the local daemon. Viewer SDK bundles
(`bug-viewer`, `weekly-draft-viewer`, `template-viewer`, `wiki-viewer`,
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

Craft App runs via `@ipab/web-app-sdk`'s `createWebKernelApp` under
`runKernelApp`, retaining its Web runtime and exact Viewer module semantics.

After an IPAB upgrade, run `pnpm check` for static checks, builds, lint, and
unit/mock tests, and `pnpm check-release` to run coverage gates and real
`@ipab/kernel` E2E tests. Build scratch directories (`.ipab-*-build-*`,
`.ipab-app-*`) are generated output, excluded from source checks so parallel
formatting and builds do not race.
