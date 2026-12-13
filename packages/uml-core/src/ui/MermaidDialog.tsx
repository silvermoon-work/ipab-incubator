import { useState, type ReactElement } from "react";
import { exportMermaid } from "../interop/mermaid.js";
import type { UmlDocument } from "../schema.js";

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
        err instanceof Error ? err.message : "Mermaid import failed.",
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
      aria-label="Mermaid Interoperability"
    >
      <div className="uml-modal">
        <div className="uml-modal-header">
          <strong>Mermaid Interoperability</strong>
          <button
            type="button"
            className="uml-btn uml-btn--sm"
            onClick={onClose}
          >
            Close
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
            Export Mermaid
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
              Import Mermaid
            </button>
          )}
        </div>

        {tab === "export" ? (
          <>
            <textarea
              className="uml-textarea"
              readOnly
              aria-label="Exported Mermaid source"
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
                {copied ? "Copied" : "Copy Mermaid"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="uml-field">
              <label htmlFor="uml-mermaid-title">View Title (optional)</label>
              <input
                id="uml-mermaid-title"
                className="uml-input"
                value={importTitle}
                onChange={(e) => {
                  setImportTitle(e.target.value);
                }}
                placeholder="Imported Diagram"
              />
            </div>
            <div className="uml-field">
              <label htmlFor="uml-mermaid-source">
                Mermaid Source (stateDiagram-v2 or sequenceDiagram)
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
                Cancel
              </button>
              <button
                type="button"
                className="uml-btn uml-btn--primary"
                onClick={() => {
                  void handleImportSubmit();
                }}
                disabled={submitting || importSource.trim().length === 0}
              >
                {submitting ? "Importing..." : "Import Diagram"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
