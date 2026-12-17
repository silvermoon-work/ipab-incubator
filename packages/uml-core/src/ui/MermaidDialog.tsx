import { useState, type ReactElement } from "react";
import { exportMermaid } from "../interop/mermaid.js";
import type { UmlDocument } from "../schema.js";
import { useUmlI18n } from "./i18n.js";
import { CheckIcon, CloseIcon, CopyIcon } from "./icons.js";

export interface MermaidDialogProps {
  document: UmlDocument;
  activeViewId: string;
  onClose: () => void;
}

export function MermaidDialog({
  document,
  activeViewId,
  onClose,
}: MermaidDialogProps): ReactElement {
  const { t } = useUmlI18n();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exported = activeViewId ? exportMermaid(document, activeViewId) : null;
  const copy = async (): Promise<void> => {
    setError(null);
    try {
      await navigator.clipboard.writeText(exported?.mermaid ?? "");
      setCopied(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <div
      className="uml-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("mermaid.title")}
    >
      <div className="uml-modal">
        <div className="uml-modal-header">
          <strong>{t("mermaid.tabExport")}</strong>
          <button
            type="button"
            className="uml-btn uml-btn--icon"
            aria-label={t("action.close")}
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>
        <textarea
          className="uml-textarea"
          readOnly
          aria-label={t("mermaid.sourceAria")}
          value={exported?.mermaid ?? ""}
          rows={12}
        />
        {exported?.warnings.length ? (
          <div className="uml-banner uml-banner--info">
            {exported.warnings.join(" ")}
          </div>
        ) : null}
        {error && (
          <div role="alert" className="uml-banner uml-banner--error">
            {error}
          </div>
        )}
        <div className="uml-modal-footer">
          <button
            type="button"
            className="uml-btn uml-btn--primary"
            disabled={!exported}
            onClick={() => {
              void copy();
            }}
          >
            {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
            {copied ? t("action.copied") : t("action.copy")}
          </button>
        </div>
      </div>
    </div>
  );
}
