# IPAB Template Viewer App

A private read-only IPAB MCP App built on the published `@ipab/open-sdk` for
inspecting and interactively previewing Project Template Content Bundles
(`urn:ipab:project-template.v1`, canonical type CID
`bafyreieosvcalrhqa3brr3zmxuoryztfmqez2y5ugb37kgrsamvq6n6v5u`).

## Capabilities

- **Template inspection**: displays bundle metadata (`title`, `description`,
  source CID), declared parameters, and the `project/` output tree.
- **Live Liquid preview**: fills declared parameters (`string`, `number`,
  `boolean`, `json`) in the browser and renders `.liquid` files in real time
  using the same restricted Liquid tag/filter allowlist as the IPAB CLI.
  Supports **Rendered**, **Source**, and **Split** views.
- **Copyable CLI command**: generates a shell-quoted `ipab template render`
  command in PowerShell or POSIX syntax reflecting the current parameter values.
- **Local folder preview**: open a local template directory via
  `ipab open <folder>` which snapshots the directory to a content CID and opens
  the MCP App View in the Daemon Browser Host or connected MCP Host.
- **Theme adaptation**: follows explicit MCP Host light/dark theme changes, with
  system color preference as the standalone viewer fallback.
- **Rendered export**: packages rendered output into an uncompressed `.zip`
  archive or single file for browser download. (When running inside IPAB's
  sandboxed iframe where browser downloads are restricted, use the copyable
  `ipab template render` command to materialize files on disk.)

It is read-only and never installs dependencies, writes to the filesystem, or
executes template code.

## Usage

From the repository root:

```powershell
pnpm --filter @ipab/template-viewer build
pnpm --filter @ipab/template-viewer exec ipab bundle build test\fixtures\node --output dist\node.car --no-import --replace
pnpm --filter @ipab/template-viewer exec ipab bundle import dist\app.car
```

Register the App for the canonical template type in a Swarm and open any
Template Bundle (by CID or local folder):

```powershell
pnpm --filter @ipab/template-viewer exec ipab binding set bafyreieosvcalrhqa3brr3zmxuoryztfmqez2y5ugb37kgrsamvq6n6v5u <viewer-app-cid> --swarm <url-or-alias>
pnpm --filter @ipab/template-viewer exec ipab open <template-cid> --swarm <url-or-alias>
pnpm --filter @ipab/template-viewer exec ipab open .\test\fixtures\node --swarm <url-or-alias>
```

## Development

This bundle was migrated from `silvermoon-work/ipab` at
`08e0574b1f3e3b40981f78622f043050f13a19ba`. It consumes published `@ipab/*`
packages and keeps the Node template test fixture locally.

```sh
pnpm --filter @ipab/template-viewer typecheck
pnpm --filter @ipab/template-viewer test
pnpm --filter @ipab/template-viewer test-coverage
```
