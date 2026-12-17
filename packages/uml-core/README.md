# UML Core

Shared UML model, operators, renderers and read-only browser UI. The UI accepts
`UmlStudioApp({ runtime: ViewerRuntime<UmlDocument> })` from
`@ipab/viewer-sdk/view`. All document mutations and saves belong to the Agent
session; the browser provides navigation, inspection, zoom and exports only. The
toolbar displays the session's `revision`, `dirty` and `confirmedCid`.

## Citations

Use the SDK Citations dock to pick diagram elements. Shift-drag over a diagram
or node to cite a rectangular region, expressed as clamped ratios relative to
that anchor's bounding box. Agent `meta.citations` directives also accept
`region` in `ratio` or `px` units.

Stable locators are `uml/view/<encoded-view-id>` for diagrams and
`uml/view/<encoded-view-id>/<kind>/<encoded-element-id>` for elements. Kinds
include `state`, `transition`, `participant`, `message`, `fragment`,
`stateInvariant` and `note`. IDs use `encodeURIComponent`.

Agent citation focus (locator or citation reference number) switches diagrams,
expands the navigator and inspector, selects the element and brings it into
view, unless scrolling is suppressed. Citations survive diagram switches and
same-bundle revisions; removed targets are pruned and loading another bundle
clears the previous bundle's citations. Highlights sit below the toolbar and
dialogs; the Citations dock sits above them.

## Validation

```sh
pnpm --filter @ipab/uml-core build
pnpm --filter @ipab/uml-core typecheck
pnpm --filter @ipab/uml-core test
pnpm --filter @ipab/uml-core test-coverage
npx eslint packages/uml-core --max-warnings=0
npx prettier --check packages/uml-core
```
