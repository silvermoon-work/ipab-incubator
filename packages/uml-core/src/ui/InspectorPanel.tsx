import type { ReactElement } from "react";
import {
  buildSelectionModelContext,
  findCrossViewLinks,
  type CrossViewLink,
  type UmlSelection,
} from "../context/selection-context.js";
import type { UmlDocument } from "../schema.js";
import { useUmlI18n } from "./i18n.js";
import { CloseIcon, JumpLinkIcon, PanelRightIcon } from "./icons.js";

export interface InspectorPanelProps {
  id?: string;
  collapsed?: boolean;
  onCollapse?: () => void;
  document: UmlDocument;
  activeViewId: string;
  selection: UmlSelection | null;
  onJumpCrossView: (link: CrossViewLink) => void;
  onClearSelection: () => void;
}

export function InspectorPanel({
  id,
  collapsed = false,
  onCollapse,
  document,
  activeViewId,
  selection,
  onJumpCrossView,
  onClearSelection,
}: InspectorPanelProps): ReactElement {
  const { t } = useUmlI18n();
  const links = selection
    ? findCrossViewLinks(
        document,
        activeViewId,
        selection.elementKind,
        selection.elementId,
      )
    : [];
  const context = buildSelectionModelContext(document, activeViewId, selection);
  return (
    <aside
      id={id}
      className="uml-inspector"
      aria-label={t("inspector.title")}
      data-collapsed={String(collapsed)}
      aria-hidden={collapsed || undefined}
    >
      <div className="uml-inspector-header">
        <strong>{t("inspector.title")}</strong>
        {onCollapse && (
          <button
            type="button"
            className="uml-btn uml-btn--icon"
            aria-label={t("pane.hideRight")}
            onClick={onCollapse}
          >
            <PanelRightIcon />
          </button>
        )}
      </div>
      {!selection ? (
        <p className="uml-empty-hint">{t("inspector.empty")}</p>
      ) : (
        <>
          <strong>{selection.label ?? selection.elementId}</strong>
          <span className="uml-badge uml-badge--mono">
            {selection.elementKind}: {selection.elementId}
          </span>
          <div className="uml-section-title">{t("inspector.details")}</div>
          <pre className="uml-inspector-details">
            {context.content?.map((block) => block.text).join("\n")}
          </pre>
          <pre className="uml-inspector-details">
            {JSON.stringify(context.structuredContent?.semanticSlice, null, 2)}
          </pre>
          {links.map((link) => (
            <button
              type="button"
              className="uml-btn"
              key={`${link.relation}/${link.targetViewId}/${link.targetElementId}`}
              onClick={() => {
                onJumpCrossView(link);
              }}
            >
              <JumpLinkIcon size={14} />
              {link.summary}
            </button>
          ))}
          <button
            type="button"
            className="uml-btn"
            aria-label={t("action.dismiss")}
            onClick={onClearSelection}
          >
            <CloseIcon size={14} />
          </button>
        </>
      )}
    </aside>
  );
}
