# IPAB Incubator

Incubator repository for domain IPAB App Bundles. Apps here consume published
core `@ipab/*` packages and graduate to standalone repositories as they mature.

## Incubating Bundles

- [Bug Desk](bundles/bug-app/README.md) (`@ipab/bug-app`)
- [Craft App](bundles/craft-app/README.md) (`@ipab/craft-app`)
- [Weekly Draft Editor](bundles/weekly-draft-editor/README.md)
  (`@ipab/weekly-draft-editor`)
- [Markdown Reader](bundles/markdown-reader/README.md) (`@ipab/markdown-reader`)
- [Office Opener](bundles/office-opener/README.md) (`@ipab/office-opener`)

## Design Proposals

- [Product Profile v1 and Viewer](proposals/product-profile/README.md): a
  portable Markdown design Bundle; the proposed product-profile viewer is not
  implemented.

## Development

```sh
pnpm install
pnpm check
```
