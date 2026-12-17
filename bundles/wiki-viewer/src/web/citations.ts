import type {
  ViewerCitationsDirective,
  ViewerSelectionItem,
} from "@ipab/viewer-sdk/view";

export function wikiTarget(
  path: string,
  kind: string,
  id: string,
  label: string,
  excerpt = label,
) {
  return {
    "data-ipab-target": `wiki/${encodeURIComponent(path)}/${kind}/${encodeURIComponent(id)}`,
    "data-ipab-label": label,
    "data-ipab-kind": kind,
    "data-ipab-excerpt": excerpt.slice(0, 400),
  };
}

export function citationPage(locator: string): string | null {
  const match = /^wiki\/([^/]+)\//.exec(locator);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    throw new Error(`Invalid wiki citation locator: ${locator}`);
  }
}

export function citationFocus(
  directive: ViewerCitationsDirective,
  selected: readonly ViewerSelectionItem[],
): string | undefined {
  if (typeof directive.focus === "string") return directive.focus;
  const items = directive.citations ?? selected;
  if (typeof directive.focus !== "number") {
    return directive.scroll !== false ? items[0]?.locator : undefined;
  }
  // Match the SDK's stable reference allocation before the destination DOM exists.
  const reserved = new Set(
    items.flatMap((item) => (item.ref === undefined ? [] : [item.ref])),
  );
  const assigned = new Set<number>();
  const seen = new Set<string>();
  let next = 1;
  for (const item of items) {
    if (seen.has(item.locator)) continue;
    seen.add(item.locator);
    let ref = item.ref;
    if (ref === undefined || assigned.has(ref)) {
      while (reserved.has(next) || assigned.has(next)) next++;
      ref = next++;
    }
    assigned.add(ref);
    if (ref === directive.focus) return item.locator;
  }
  return undefined;
}
