import { createElement, type ReactElement } from "react";
import { isTemplateBundleViewData, type TemplateViewState } from "./model.js";
import { TemplateViewer } from "./TemplateViewer.js";

export type TemplateViewerComponent = (props: {
  readonly data: unknown;
  readonly viewState?: TemplateViewState | undefined;
  readonly viewStateSeq?: number | undefined;
  readonly onViewStateChange?: ((next: TemplateViewState) => void) | undefined;
  readonly onRegisterFocusTarget?:
    ((handler: ((locator: string) => void) | null) => void) | undefined;
  readonly onDomChange?: (() => void) | undefined;
}) => ReactElement;

export const viewer: TemplateViewerComponent = ({
  data,
  viewState,
  viewStateSeq,
  onViewStateChange,
  onRegisterFocusTarget,
  onDomChange,
}) => {
  if (!isTemplateBundleViewData(data)) {
    return createElement(
      "p",
      { role: "alert", className: "tv-render-error" },
      "Invalid template viewer payload.",
    );
  }
  return createElement(TemplateViewer, {
    data,
    viewState,
    viewStateSeq,
    onViewStateChange,
    onRegisterFocusTarget,
    onDomChange,
  });
};
