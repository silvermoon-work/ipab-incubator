# IPAB Blueprint Editor (`@ipab/blueprint-editor`)

Standalone and embeddable Open App for authoring `tower-blueprint` v1 Content
Bundles.

## Content Bundle Format

A Blueprint Content Bundle is a lightweight pure-YAML IPAB Bundle without
embedded App binaries:

- `.bundle.yaml`: Bundle manifest (`entry: blueprint.yaml`,
  `type: .bundle-type.yaml`, `preview: .bundle-preview.yaml`)
- `.bundle-type.yaml`: Exact copy of `schemas/blueprint.json`
  (`contentType: "application/yaml"`)
- `blueprint.yaml`: `kind: "tower-blueprint"`, `version: 1`, `title`, optional
  `description`, and 1–20 ordered `layers`
- `.bundle-preview.yaml`: Compact Card Preview automatically maintained on
  `save()`

## Dual-Use Protocol

- **Standalone**: Open directly with
  `ipab open <blueprintCid> [--app <editorAppCid>]`.
- **Embedded (`ipab.embed/v1`)**: Hosted fullscreen inside `@ipab/tower-app`
  without declaring `session.embed` itself. Honors both session-level
  `meta.readOnly` / `meta.status !== "open"` and host-pushed
  `hostContext.ipab.readOnly` updates. Clicking Save commits `update_blueprint`
  (with CAS `expectedModelHash`) followed by `save()` so parent hosts
  immediately receive the new immutable Blueprint Bundle CID.

## Build & Verification

```sh
pnpm --filter @ipab/blueprint-editor build
pnpm --filter @ipab/blueprint-editor typecheck
pnpm --filter @ipab/blueprint-editor test-coverage
```

Build outputs:

- `dist/app.car`: `@ipab/blueprint-editor` Open App Bundle
- `dist/samples/tower-blueprint-demo.car`: 3-layer heterogeneous Blueprint
  Content Bundle sample
