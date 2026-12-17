import { useEffect, useState } from "react";
import { TOAST_LEAVE_ANIMATION_MS, type ToastState } from "./mutation-queue.js";

export interface FloatingToastProps {
  readonly toast: ToastState | null;
  readonly onDismiss: () => void;
  readonly onRetrySave: () => void;
}

export function FloatingToast({
  toast,
  onDismiss,
  onRetrySave,
}: FloatingToastProps) {
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    setIsLeaving(false);
    if (!toast || toast.autoDismissMs === null) return;

    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    const dismissTimer = setTimeout(() => {
      setIsLeaving(true);
      leaveTimer = setTimeout(() => {
        onDismiss();
      }, TOAST_LEAVE_ANIMATION_MS);
    }, toast.autoDismissMs);

    return () => {
      clearTimeout(dismissTimer);
      if (leaveTimer !== undefined) {
        clearTimeout(leaveTimer);
      }
    };
  }, [toast, onDismiss]);

  if (!toast) return null;

  const isError = toast.kind === "error";

  return (
    <div className="floating-toast-wrap" data-testid="floating-toast-wrap">
      <div
        className={`floating-toast toast-${toast.kind} ${isLeaving ? "is-leaving" : ""}`}
        data-testid="floating-toast"
        data-toast-kind={toast.kind}
        role={isError ? "alert" : "status"}
        aria-live={isError ? "assertive" : "polite"}
      >
        <span
          className={`toast-dot toast-dot-${toast.kind}`}
          aria-hidden="true"
        />
        <span className="toast-message">{toast.message}</span>
        {isError ? (
          <div className="toast-actions">
            {toast.retryable ? (
              <button
                type="button"
                className="toast-btn toast-btn-primary"
                data-testid="toast-retry-save"
                onClick={onRetrySave}
              >
                重试保存
              </button>
            ) : null}
            <button
              type="button"
              className="toast-btn"
              data-testid="toast-dismiss"
              onClick={onDismiss}
            >
              关闭
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
