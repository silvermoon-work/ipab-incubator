import type { OpenSaveResult } from "@ipab/open-sdk/editor/view";
import type { TowerSnapshot } from "./api.js";

export const TOAST_AUTO_DISMISS_MS = 2500;
export const TOAST_LEAVE_ANIMATION_MS = 180;

export interface ToastInput {
  readonly kind: "success" | "info" | "error";
  readonly message: string;
  readonly retryable: boolean;
  readonly autoDismissMs: number | null;
}

export interface ToastState extends ToastInput {
  readonly id: number;
}

export interface SerialMutationTask {
  readonly kind: "mutate_and_save" | "save_only";
  readonly mutate?: (expectedModelHash: string) => Promise<TowerSnapshot>;
  readonly onAfterMutate?: (snapshot: TowerSnapshot) => void;
  readonly successMessage?: string;
  readonly unchangedMessage?: string;
}

export interface SerialMutationQueueDeps {
  readonly getSnapshotHash: () => string;
  readonly isStopped: () => boolean;
  readonly isDirty?: () => boolean;
  readonly applySnapshot: (snapshot: TowerSnapshot) => void;
  readonly refreshSnapshot: () => Promise<TowerSnapshot>;
  readonly save: () => Promise<OpenSaveResult>;
  readonly onSavedMeta?: (res: {
    readonly bundleCid: string;
    readonly revision: number;
  }) => void;
  readonly onInFlightChange: (count: number) => void;
  readonly onToast: (toast: ToastInput) => void;
  readonly onRetryableErrorChange: (hasError: boolean) => void;
}

export interface SerialMutationQueue {
  enqueue(task: SerialMutationTask): Promise<void>;
  getInFlightCount(): number;
}

function isCasHashConflictMessage(message: string): boolean {
  return /expectedModelHash|model hash|hash mismatch|hash conflict|stale hash|并发冲突|哈希冲突/i.test(
    message,
  );
}

export function createSerialMutationQueue(
  deps: SerialMutationQueueDeps,
): SerialMutationQueue {
  let tail: Promise<void> = Promise.resolve();
  let inFlightCount = 0;

  const setInFlight = (delta: 1 | -1) => {
    inFlightCount = Math.max(0, inFlightCount + delta);
    deps.onInFlightChange(inFlightCount);
  };

  const runTask = async (task: SerialMutationTask): Promise<void> => {
    if (deps.isStopped()) return;

    let mutated = false;
    try {
      if (task.kind === "mutate_and_save" && task.mutate) {
        const expectedHash = deps.getSnapshotHash();
        const nextSnap = await task.mutate(expectedHash);
        mutated = true;
        deps.applySnapshot(nextSnap);
        task.onAfterMutate?.(nextSnap);
      }

      const saveRes = await deps.save();
      if (saveRes.status === "saved") {
        deps.onSavedMeta?.({
          bundleCid: saveRes.bundleCid,
          revision: saveRes.revision,
        });
        deps.onRetryableErrorChange(false);
        deps.onToast({
          kind: "success",
          message: task.successMessage ?? "已自动保存",
          retryable: false,
          autoDismissMs: TOAST_AUTO_DISMISS_MS,
        });
        return;
      }

      if (saveRes.status === "unchanged") {
        deps.onRetryableErrorChange(false);
        const msg =
          task.unchangedMessage ??
          (task.kind === "save_only"
            ? "当前无未保存改动"
            : task.successMessage);
        if (msg) {
          deps.onToast({
            kind: task.kind === "save_only" ? "info" : "success",
            message: msg,
            retryable: false,
            autoDismissMs: TOAST_AUTO_DISMISS_MS,
          });
        }
        return;
      }

      // saveRes.status === "conflict"
      deps.onRetryableErrorChange(true);
      const remoteHint = saveRes.remoteCid
        ? `远端已更新至 ${saveRes.remoteCid}`
        : "远端存在更新版本";
      deps.onToast({
        kind: "error",
        message: `保存冲突：${remoteHint}`,
        retryable: true,
        autoDismissMs: null,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!mutated && isCasHashConflictMessage(msg)) {
        try {
          const fresh = await deps.refreshSnapshot();
          deps.applySnapshot(fresh);
        } catch {
          // Preserve error toast even if snapshot refresh fails.
        }
      }
      const retryable =
        mutated || task.kind === "save_only" || Boolean(deps.isDirty?.());
      deps.onRetryableErrorChange(retryable);
      deps.onToast({
        kind: "error",
        message: msg || "操作失败",
        retryable,
        autoDismissMs: null,
      });
    }
  };

  return {
    enqueue(task) {
      setInFlight(1);
      const next = tail
        .then(() => runTask(task))
        .catch(() => {
          // Never poison tail chain on unexpected errors.
        })
        .finally(() => {
          setInFlight(-1);
        });
      tail = next;
      return next;
    },
    getInFlightCount: () => inFlightCount,
  };
}
