# Product Profile proposal

This is a Markdown Content Bundle containing the
[Product Profile v1 and Viewer design](proposal.md), not an implemented Product
Profile type or website viewer. It includes the content model, an IPAB example,
validation rules, viewer interactions and acceptance criteria.

The proposal is outside `bundles/*` because it is content, not a code workspace.
No SSH keys, machine settings, generated App CARs or dependencies are included.

## Read locally

Open [proposal.md](proposal.md) in your editor's Markdown preview, or read it on
GitHub. This requires no installation or connection to the author's computer.

## Open in a local IPAB workbench

With a compatible IPAB CLI and a Markdown-capable App already installed in your
selected local workbench (`IPAB_STATE_DIR`), run from the repository root:

```sh
ipab --json bundle import ./proposals/product-profile
```

Use the import result's `cid` (not `schemaCid`) with your installed Markdown
App's documented invocation. The import neither publishes the proposal nor
registers an App or binding. This repository does not build a Markdown reader or
a dedicated Product Profile Viewer; without a compatible App, use the Markdown
preview above.
