import { useState, type ReactElement } from "react";
import { exportMermaid } from "../interop/mermaid.js";
import type { UmlDocument } from "../schema.js";
import { useUmlI18n } from "./i18n.js";
import { CheckIcon, CloseIcon, CopyIcon, MermaidImportIcon } from "./icons.js";

export interface MermaidDialogProps {
  mode: "viewer" | "editor";
  initialTab: "export" | "import";
  document: UmlDocument;
  activeViewId: string;
  onClose: () => void;
  onImport?: (input: { source: string; title?: string }) => Promise<void>;
}

export function MermaidDialog(props: MermaidDialogProps): ReactElement {
  const { mode, document, activeViewId, onClose, onImport } = props;
  const { t } = useUmlI18n();
  const hasActiveView = activeViewId.trim().length > 0;
  const [tab, setTab] = useState<"export" | "import">(
    mode === "editor"
      ? hasActiveView
        ? props.initialTab
        : "import"
      : "export",
  );
  const [importSource, setImportSource] = useState<string>("");
  const [importTitle, setImportTitle] = useState<string>("");
  const [importError, setImportError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const exported = hasActiveView ? exportMermaid(document, activeViewId) : null;
  const exportedMermaid = exported?.mermaid ?? "";
  const exportWarnings = exported?.warnings ?? [];

  const handleCopy = (): void => {
    if ("clipboard" in navigator) {
      void navigator.clipboard.writeText(exportedMermaid);
    }
    setCopied(true);
  };

  const handleImportSubmit = async (): Promise<void> => {
    if (!onImport) return;
    setImportError(null);
    setSubmitting(true);
    try {
      await onImport({
        source: importSource,
        ...(importTitle.trim() ? { title: importTitle.trim() } : {}),
      });
      onClose();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : t("status.importFailed"),
      );
    } finally {
      setSubmitting(false);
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
          <strong>{t("mermaid.title")}</strong>
          <button
            type="button"
            className="uml-btn uml-btn--icon uml-btn--sm"
            aria-label={t("action.close")}
            title={t("action.close")}
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="uml-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "export"}
            disabled={!hasActiveView}
            className="uml-tab"
            onClick={() => {
              setTab("export");
            }}
          >
            {t("mermaid.tabExport")}
          </button>
          {mode === "editor" && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "import"}
              className="uml-tab"
              onClick={() => {
                setTab("import");
              }}
            >
              {t("mermaid.tabImport")}
            </button>
          )}
        </div>

        {tab === "export" ? (
          <>
            <textarea
              className="uml-textarea"
              readOnly
              aria-label={t("mermaid.sourceAria")}
              value={exportedMermaid}
              rows={12}
            />
            {exportWarnings.length > 0 && (
              <div className="uml-banner uml-banner--info">
                <span>{exportWarnings.join(" ")}</span>
              </div>
            )}
            <div className="uml-modal-footer">
              <button
                type="button"
                className="uml-btn uml-btn--primary"
                disabled={!hasActiveView}
                onClick={handleCopy}
              >
                {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                <span>{copied ? t("action.copied") : t("action.copy")}</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="uml-field">
              <label htmlFor="uml-mermaid-title">
                {t("mermaid.titleLabel")}
              </label>
              <input
                id="uml-mermaid-title"
                className="uml-input"
                value={importTitle}
                onChange={(e) => {
                  setImportTitle(e.target.value);
                }}
                placeholder={t("mermaid.titlePlaceholder")}
              />
            </div>
            <div className="uml-field">
              <label htmlFor="uml-mermaid-source">
                {t("mermaid.sourceLabel")}
              </label>
              <textarea
                id="uml-mermaid-source"
                className="uml-textarea"
                value={importSource}
                onChange={(e) => {
                  setImportSource(e.target.value);
                }}
                placeholder={"stateDiagram-v2\n  [*] --> Ready"}
                rows={10}
              />
            </div>
            {importError && (
              <div className="uml-banner uml-banner--error" role="alert">
                {importError}
              </div>
            )}
            <div className="uml-modal-footer">
              <button
                type="button"
                className="uml-btn"
                onClick={onClose}
                disabled={submitting}
              >
                {t("action.cancel")}
              </button>
              <button
                type="button"
                className="uml-btn uml-btn--primary"
                onClick={() => {
                  void handleImportSubmit();
                }}
                disabled={submitting || importSource.trim().length === 0}
              >
                <MermaidImportIcon size={14} />
                <span>
                  {submitting ? t("action.importing") : t("action.import")}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
