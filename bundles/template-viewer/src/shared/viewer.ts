import { createElement, type ReactElement } from "react";
import type { ViewerCitationsDirective } from "@ipab/viewer-sdk/view";
import { isTemplateBundleViewData } from "./model.js";
import { TemplateViewer } from "./TemplateViewer.js";

export type TemplateViewerComponent = (props: {
  readonly data: unknown;
  readonly citations?: ViewerCitationsDirective | null | undefined;
  readonly onDomChange?: (() => void) | undefined;
}) => ReactElement;

export const viewer: TemplateViewerComponent = ({
  data,
  citations,
  onDomChange,
}) => {
  if (!isTemplateBundleViewData(data)) {
    return createElement(
      "p",
      { role: "alert", className: "tv-render-error" },
      "Invalid template viewer payload.",
    );
  }
  return createElement(TemplateViewer, { data, citations, onDomChange });
};
