# IPAB Incubator

Incubator repository for domain IPAB App Bundles. Apps here consume published
core `@ipab/*` packages and graduate to standalone repositories as they mature.

## Incubating Bundles

- [Bug Desk](bundles/bug-app/README.md) (`@ipab/bug-app`)
- [Craft App](bundles/craft-app/README.md) (`@ipab/craft-app`)
- [Tower of Consensus Workbench](bundles/tower-app/README.md)
  (`@ipab/tower-app`,
  [Deployment & Acceptance Guide](bundles/tower-app/DEPLOYMENT.md))
- [Blueprint Editor](bundles/blueprint-editor/README.md)
  (`@ipab/blueprint-editor`)
- [Weekly Draft Editor](bundles/weekly-draft-editor/README.md)
  (`@ipab/weekly-draft-editor`)
- [Markdown Reader](bundles/markdown-reader/README.md) (`@ipab/markdown-reader`)
- [Office Opener](bundles/office-opener/README.md) (`@ipab/office-opener`)
- [UML Viewer](bundles/uml-viewer/README.md) (`@ipab/uml-viewer`)
- [UML Editor](bundles/uml-editor/README.md) (`@ipab/uml-editor`)
- [Template Viewer](bundles/template-viewer/README.md) (`@ipab/template-viewer`)
- [Open Note](bundles/open-note/README.md) (`@ipab/open-note`)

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

The workspace catalog pins the published `rc` channel: CLI (including Daemon)
`0.1.0-rc.25`, Bundle and Bundle Builder `0.1.0-rc.15`, IPFS Store
`0.1.0-rc.10`, Open SDK `0.1.0-rc.11`, App SDK `0.1.0-rc.2`, Web App SDK
`0.1.0-rc.3`, and MCP Apps SDK `0.1.0-rc.6`. The registry's `latest` tag still
identifies placeholder `0.0.0` packages; do not use it to update these
dependencies.

Bug Desk, Weekly Draft Editor and Markdown Reader use the zero-port `ipab.mcp`
channel. The Daemon hosts their browser views; they no longer start independent
Web or MCP HTTP listeners or emit stdout discovery descriptors. Open SDK rc.5
builds on the two-tier Viewer/Editor model (`defineViewer`/`defineEditor`,
`runViewer`/`runEditor`, `bootViewerView`/`bootEditorView`) with native MCP
`CallToolResult` query/operator results, multi-file offline `resources/mcp` view
assets hosted by the Daemon, and explicit `save`/`close` lifecycle semantics.
Closing a view does not close an editing session. Office Opener remains an
external-application launcher.

Craft's MCP migration is blocked on native browser ESM support in the Daemon
host. Its existing Web runtime and exact Viewer module semantics are retained;
the Viewer contract is not narrowed to accommodate the host's current CSP. Do
not treat this upgrade as completion of the all-MCP Apps migration.

CLI rc.21 also renames authoring and delivery commands: `build` becomes
`bundle assemble`, `templates` becomes `template`, `register` becomes `binding`,
and `get` / `publish` become `fs get` / `fs publish`. Builds explicitly compile
through `prepareApp` before assembling the prepared project. Use `daemon run`
for a foreground Daemon and `session view ID --no-open` to resolve its
browser-hosted UI without launching a browser. Installing workspace dependencies
does not update the global CLI or restart an already running Daemon.

After an IPAB upgrade, run `pnpm check` and then `pnpm test-coverage` to include
the real CAR, IPC, HTTP and MCP integration tests as well as coverage gates.
Build scratch directories (`.ipab-*-build-*`, `.ipab-app-*`) are generated
output, excluded from source checks so parallel formatting and builds do not
race.
