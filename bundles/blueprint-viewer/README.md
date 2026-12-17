# IPAB Blueprint Viewer (`@ipab/blueprint-viewer`)

Standalone and embeddable Viewer App for `tower-blueprint` v1 Content Bundles,
using `@ipab/viewer-sdk@0.1.0`. Editing and persistence are Agent-only; the
browser is a read-only Blueprint canvas with bidirectional citations.

## Content Bundle Format

A Blueprint Content Bundle is a lightweight pure-YAML IPAB Bundle without
embedded App binaries:

- `.bundle.yaml`: Bundle manifest (`entry: blueprint.yaml`,
  `type: .bundle-type.yaml`, `preview: .bundle-preview.yaml`)
- `.bundle-type.yaml`: Exact copy of `schemas/blueprint.json`
  (`contentType: "application/yaml"`)
- `blueprint.yaml`: `kind: "tower-blueprint"`, `version: 1`, `title`, optional
  `description`, and 1–20 ordered `layers`
- `.bundle-preview.yaml`: Compact Card Preview automatically maintained on the
  Agent's `save` tool

## Dual-Use Protocol

- **Standalone**: Open directly with
  `ipab open <blueprintCid> [--app <viewerAppCid>]`.
- **Embedded**: Hosted inside `@ipab/tower-viewer` without declaring
  `session.embed` itself. The browser remains read-only in every host/session
  mode. There are no editing forms, manual canvas mutations or Save buttons.
- **Agent tools**: `read_blueprint` is a read-only query visible to model and
  app. `update_blueprint` uses CAS `expectedModelHash`; it and built-in `save`
  are model-only and unavailable in read-only sessions. Built-in `load_bundle`
  and `set_citations` are model-only as well. Loading rejects dirty changes
  unless `force: true` is explicitly supplied (`force?: boolean`).
- **Live state**: The canvas updates on Agent edits, saves and `load_bundle`,
  displaying `revision`, `dirty`, `confirmedCid` and session status.
- **Citations**: Use the 引用/点选 controls to select nodes or fields as `[1]`,
  `[2]`, etc. The SDK publishes locators, labels, kinds and excerpts to model
  context. The Agent can use `set_citations` with `citations`, `panelOpen`,
  `picking`, `focus` (locator or ref), and `scroll` to highlight, expand and
  focus the view. Optional citation `region` anchors support canvas areas.
  Stable DOM locators are `blueprint`, `blueprint/title`,
  `blueprint/description`, `blueprint/layers/<id>` and
  `blueprint/layers/<id>/<field>` (including `embed/appCid`, `embed/viewUri`,
  `embed/defaultReadOnly`). All layers remain rendered so references can target
  offscreen content. React commits resync DOM anchors; removed nodes are pruned
  and loading another Bundle clears stale citations. Overlay/dock z-indices are
  30/40, above the sticky header's 20. Unmounting disposes selection UI and
  subscriptions.

## Build & Verification

```sh
pnpm --filter @ipab/blueprint-viewer build
pnpm --filter @ipab/blueprint-viewer typecheck
pnpm --filter @ipab/blueprint-viewer test
npx eslint bundles/blueprint-viewer --max-warnings=0
npx prettier --check bundles/blueprint-viewer
```

Build outputs:

- `dist/app.car`: `@ipab/blueprint-viewer` Viewer App Bundle
- `dist/samples/tower-blueprint-demo.car`: 3-layer heterogeneous Blueprint
  Content Bundle sample
