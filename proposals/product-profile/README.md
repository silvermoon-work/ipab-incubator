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

## Open with Markdown Reader

With a compatible IPAB CLI already installed and the repository's documented
Node/pnpm environment prepared, run from the repository root:

```sh
pnpm install
pnpm --filter @ipab/markdown-reader build
ipab --swarm local --json bundle import ./bundles/markdown-reader/dist/app.car
ipab --swarm local --json bundle import ./proposals/product-profile
```

Use the `cid` returned by each import, not its `schemaCid`:

```sh
ipab --swarm local exec <reader-app-cid> <proposal-content-cid>
```

The reader opens in the browser on **your own computer**. Imports do not publish
to a collaborative Swarm or register an application association. No application
or content CID from the author's local Store is required.

Building the reader requires the published core dependencies to be available. If
installation or building fails, Markdown preview remains available; do not
substitute cross-repository core source paths or weaken checks.
