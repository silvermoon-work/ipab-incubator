import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  type BlueprintLayer,
  type DeliverablePreviewCard,
  type FocusState,
} from "../shared/model.js";
import type {
  OrphanedDeliverable,
  ReducedLayerState,
} from "../shared/reducer.js";
import type { TowerClient, TowerSnapshot } from "./api.js";
import {
  EmbeddedSessionFrame,
  type HostBridgeFactory,
} from "./EmbeddedSessionFrame.js";
import { FloatingCapsule } from "./FloatingCapsule.js";
import { FloatingMenu, type FloatingMenuTab } from "./FloatingMenu.js";
import { FloatingToast } from "./FloatingToast.js";
import {
  BLUEPRINT_SLOT_KEY,
  clampCapsulePosition,
  computeFloatingMenuPlacement,
  createEmbedLifecycleGate,
  defaultCapsulePosition,
  DRAG_THRESHOLD_PX,
  layerSlotKey,
  MAX_KEEP_ALIVE_EMBEDS,
  type EmbedLifecycleGate,
  type EmbedSlotKey,
  type Point2D,
  type Size2D,
} from "./layout.js";
import {
  createSerialMutationQueue,
  TOAST_AUTO_DISMISS_MS,
  type ToastInput,
  type ToastState,
} from "./mutation-queue.js";

export interface WorkbenchProps {
  readonly client: TowerClient;
  readonly createHostBridge?: HostBridgeFactory;
  readonly lifecycleGate?: EmbedLifecycleGate;
  readonly initialCapsulePosition?: Point2D;
}

const DEFAULT_CAPSULE_SIZE: Size2D = { width: 220, height: 40 };

interface DragTracker {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly originX: number;
  readonly originY: number;
  didDrag: boolean;
}

function readViewport(): Size2D {
  return {
    width: window.innerWidth > 0 ? window.innerWidth : 1280,
    height: window.innerHeight > 0 ? window.innerHeight : 720,
  };
}

function resolveInitialFocus(snap: TowerSnapshot): FocusState {
  if (snap.focus.target === "blueprint") {
    return { target: "blueprint", layerId: null };
  }
  if (
    snap.focus.layerId &&
    snap.blueprint.layers.some((layer) => layer.id === snap.focus.layerId)
  ) {
    return { target: "layer", layerId: snap.focus.layerId };
  }
  return {
    target: "layer",
    layerId:
      snap.reduced.nextAction.layerId ?? snap.blueprint.layers[0]?.id ?? null,
  };
}

function initialSlotForFocus(
  snap: TowerSnapshot,
  focus: FocusState,
): EmbedSlotKey[] {
  if (focus.target === "blueprint") {
    return snap.blueprintMeta.bundleCid ? [BLUEPRINT_SLOT_KEY] : [];
  }
  if (focus.layerId) {
    const layer = snap.reduced.layers.find((l) => l.layerId === focus.layerId);
    const cid =
      layer?.currentDeliverableCid ??
      snap.deliverables[focus.layerId]?.bundleCid;
    if (cid) {
      return [layerSlotKey(focus.layerId)];
    }
  }
  return [];
}

export function Workbench({
  client,
  createHostBridge,
  lifecycleGate: externalGate,
  initialCapsulePosition,
}: WorkbenchProps) {
  const [snapshot, setSnapshot] = useState<TowerSnapshot>(() => client.initial);
  const [focus, setFocus] = useState<FocusState>(() =>
    resolveInitialFocus(client.initial),
  );
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [menuTab, setMenuTab] = useState<FloatingMenuTab>("nav");
  const [viewport, setViewport] = useState<Size2D>(() => readViewport());
  const [capsulePos, setCapsulePos] = useState<Point2D>(() => {
    const vp = readViewport();
    return initialCapsulePosition
      ? clampCapsulePosition(initialCapsulePosition, DEFAULT_CAPSULE_SIZE, vp)
      : defaultCapsulePosition(DEFAULT_CAPSULE_SIZE, vp);
  });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [readOnlyOverrides, setReadOnlyOverrides] = useState<
    Partial<Record<EmbedSlotKey, boolean>>
  >({});
  const [keptAliveSlots, setKeptAliveSlots] = useState<EmbedSlotKey[]>(() =>
    initialSlotForFocus(client.initial, resolveInitialFocus(client.initial)),
  );
  const [previewCards, setPreviewCards] = useState<
    Record<string, DeliverablePreviewCard | null>
  >({});
  const [savedCid, setSavedCid] = useState<string | null>(
    () => client.initial.meta.confirmedCid,
  );
  const [inFlightCount, setInFlightCount] = useState<number>(0);
  const [hasSaveError, setHasSaveError] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const internalGateRef = useRef<EmbedLifecycleGate | null>(null);
  if (!internalGateRef.current) {
    internalGateRef.current = createEmbedLifecycleGate();
  }
  const lifecycleGate = externalGate ?? internalGateRef.current;

  const capsuleRef = useRef<HTMLButtonElement | null>(null);
  const dragRef = useRef<DragTracker | null>(null);
  const hasUserMovedCapsuleRef = useRef<boolean>(
    Boolean(initialCapsulePosition),
  );
  const suppressNextClickRef = useRef<boolean>(false);
  const toastSeqRef = useRef<number>(0);
  const slotAccessSeqRef = useRef<number>(1);
  const slotLastUsedRef = useRef<Map<EmbedSlotKey, number>>(new Map());
  const requestedPreviewsRef = useRef<Set<string>>(new Set());

  const snapshotRef = useRef<TowerSnapshot>(snapshot);
  snapshotRef.current = snapshot;
  const snapshotHashRef = useRef<string>(client.initial.hash);
  const viewportRef = useRef<Size2D>(viewport);
  viewportRef.current = viewport;

  const stopped = snapshot.meta.status !== "open" || snapshot.meta.readOnly;
  const stoppedRef = useRef<boolean>(stopped);
  stoppedRef.current = stopped;

  const showToast = useCallback((input: ToastInput) => {
    const id = ++toastSeqRef.current;
    setToast({ ...input, id });
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const applySnapshot = useCallback((next: TowerSnapshot) => {
    snapshotHashRef.current = next.hash;
    snapshotRef.current = next;
    setSnapshot(next);
    setSavedCid(next.meta.confirmedCid);
    setFocus((current) => {
      if (current.target === "blueprint") return current;
      if (
        current.layerId &&
        next.blueprint.layers.some((layer) => layer.id === current.layerId)
      ) {
        return current;
      }
      return {
        target: "layer",
        layerId:
          next.reduced.nextAction.layerId ??
          next.blueprint.layers[0]?.id ??
          null,
      };
    });
  }, []);

  const mutationQueue = useMemo(
    () =>
      createSerialMutationQueue({
        getSnapshotHash: () => snapshotHashRef.current,
        isStopped: () => stoppedRef.current,
        isDirty: () => snapshotRef.current.meta.dirty,
        applySnapshot,
        refreshSnapshot: () => client.refreshSnapshot(),
        save: () => client.save(),
        onSavedMeta: ({ bundleCid, revision }) => {
          setSavedCid(bundleCid);
          setSnapshot((prev) => ({
            ...prev,
            meta: {
              ...prev.meta,
              confirmedCid: bundleCid,
              revision,
              dirty: false,
            },
          }));
        },
        onInFlightChange: setInFlightCount,
        onToast: showToast,
        onRetryableErrorChange: setHasSaveError,
      }),
    [applySnapshot, client, showToast],
  );

  // Measure capsule dimensions (fallback to default size in jsdom)
  const measureCapsuleSize = useCallback((): Size2D => {
    const rect = capsuleRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
    return DEFAULT_CAPSULE_SIZE;
  }, []);

  // Re-align capsule on initial layout if real browser gives actual width
  useEffect(() => {
    if (hasUserMovedCapsuleRef.current) return;
    const rect = capsuleRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      setCapsulePos(
        defaultCapsulePosition(
          { width: rect.width, height: rect.height },
          viewportRef.current,
        ),
      );
    }
  }, []);

  // Track viewport resize & keep capsule clamped in safe bounds
  useEffect(() => {
    const handleResize = () => {
      const nextVp = readViewport();
      viewportRef.current = nextVp;
      setViewport(nextVp);
      const size = measureCapsuleSize();
      setCapsulePos((prev) => clampCapsulePosition(prev, size, nextVp));
    };
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, [measureCapsuleSize]);

  // Escape key closes Floating Menu from anywhere (including inside inputs)
  useEffect(() => {
    if (!menuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  // Hydrate server snapshot on mount
  useEffect(() => {
    let active = true;
    void client
      .refreshSnapshot()
      .then((fresh) => {
        if (active) applySnapshot(fresh);
      })
      .catch(() => {
        // Keep initial snapshot on transient failure.
      });
    return () => {
      active = false;
    };
  }, [applySnapshot, client]);

  // Subscribe to remote updates (Supervisor MCP writes / same-hash meta merge)
  useEffect(() => {
    return client.subscribe((next) => {
      if (next.meta.status !== "open") {
        applySnapshot(next);
        showToast({
          kind: "info",
          message: "编辑会话已关闭",
          retryable: false,
          autoDismissMs: TOAST_AUTO_DISMISS_MS,
        });
        return;
      }
      if (next.hash !== snapshotHashRef.current) {
        applySnapshot(next);
        showToast({
          kind: "info",
          message: "已同步最新塔状态",
          retryable: false,
          autoDismissMs: TOAST_AUTO_DISMISS_MS,
        });
        return;
      }
      // Same hash: silently merge session meta without blinking toast
      setSavedCid(next.meta.confirmedCid);
      setSnapshot((prev) => ({ ...prev, meta: next.meta }));
    });
  }, [applySnapshot, client, showToast]);

  // Lazily fetch Card Preview thumbnails for navigation menu & fallback cards
  useEffect(() => {
    const cids = new Set<string>();
    for (const layer of snapshot.reduced.layers) {
      if (layer.currentDeliverableCid) cids.add(layer.currentDeliverableCid);
    }
    for (const orphan of snapshot.reduced.orphanedDeliverables) {
      if (orphan.bundleCid) cids.add(orphan.bundleCid);
    }
    let cancelled = false;
    for (const cid of cids) {
      if (requestedPreviewsRef.current.has(cid)) continue;
      requestedPreviewsRef.current.add(cid);
      void client
        .readLayerPreview(cid)
        .then((card) => {
          if (!cancelled) {
            setPreviewCards((prev) => ({ ...prev, [cid]: card }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setPreviewCards((prev) => ({ ...prev, [cid]: null }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [client, snapshot.reduced.layers, snapshot.reduced.orphanedDeliverables]);

  const activeLayer: ReducedLayerState | undefined =
    focus.target === "layer"
      ? (snapshot.reduced.layers.find(
          (item) => item.layerId === focus.layerId,
        ) ?? snapshot.reduced.layers[0])
      : undefined;

  const activeSlotKey: EmbedSlotKey | null =
    focus.target === "blueprint"
      ? BLUEPRINT_SLOT_KEY
      : activeLayer
        ? layerSlotKey(activeLayer.layerId)
        : null;

  // Keep-Alive pool with stable DOM insertion order & LRU eviction (max 3)
  useEffect(() => {
    const validSlots = new Set<EmbedSlotKey>();
    if (snapshot.blueprintMeta.bundleCid) {
      validSlots.add(BLUEPRINT_SLOT_KEY);
    }
    for (const item of snapshot.reduced.layers) {
      const cid =
        item.currentDeliverableCid ??
        snapshot.deliverables[item.layerId]?.bundleCid;
      if (cid) {
        validSlots.add(layerSlotKey(item.layerId));
      }
    }

    if (activeSlotKey && validSlots.has(activeSlotKey)) {
      slotLastUsedRef.current.set(activeSlotKey, ++slotAccessSeqRef.current);
    }

    setKeptAliveSlots((prev) => {
      const next = prev.filter((key) => validSlots.has(key));
      if (
        activeSlotKey &&
        validSlots.has(activeSlotKey) &&
        !next.includes(activeSlotKey)
      ) {
        next.push(activeSlotKey);
      }
      while (next.length > MAX_KEEP_ALIVE_EMBEDS) {
        let evictIndex = -1;
        let oldestSeq = Infinity;
        for (let i = 0; i < next.length; i++) {
          const candidate = next[i]!;
          if (candidate === activeSlotKey) continue;
          const seq = slotLastUsedRef.current.get(candidate) ?? 0;
          if (seq < oldestSeq) {
            oldestSeq = seq;
            evictIndex = i;
          }
        }
        if (evictIndex < 0) break;
        next.splice(evictIndex, 1);
      }
      if (
        next.length === prev.length &&
        next.every((key, idx) => key === prev[idx])
      ) {
        return prev;
      }
      return next;
    });
  }, [
    activeSlotKey,
    snapshot.blueprintMeta.bundleCid,
    snapshot.deliverables,
    snapshot.reduced.layers,
  ]);

  // Publish focus context to MCP host
  useEffect(() => {
    const fullFocus: FocusState = {
      target: focus.target,
      layerId:
        focus.target === "blueprint" ? null : (activeLayer?.layerId ?? null),
      menuOpen,
      menuTab,
    };
    if (fullFocus.target === "layer" && !fullFocus.layerId) return;
    client.publishFocusContext(snapshot, fullFocus);
  }, [activeLayer?.layerId, client, focus.target, menuOpen, menuTab, snapshot]);

  const effectiveCreateHostBridge = useCallback<HostBridgeFactory>(
    (options) =>
      createHostBridge
        ? createHostBridge(options)
        : client.createEmbeddedSessionHostBridge(options),
    [client, createHostBridge],
  );

  // Drag lifecycle helpers with triple protection against iframe event swallowing
  const releaseCaptureSafely = useCallback((pointerId: number) => {
    try {
      capsuleRef.current?.releasePointerCapture(pointerId);
    } catch {
      // Ignore environments without active pointer capture (e.g. jsdom).
    }
  }, []);

  const abortDrag = useCallback(() => {
    const tracker = dragRef.current;
    if (!tracker) return;
    releaseCaptureSafely(tracker.pointerId);
    dragRef.current = null;
    setIsDragging(false);
  }, [releaseCaptureSafely]);

  const handleDragMove = useCallback(
    (clientX: number, clientY: number, pointerId: number) => {
      const tracker = dragRef.current;
      if (!tracker || tracker.pointerId !== pointerId) return;

      const distance = Math.hypot(
        clientX - tracker.startClientX,
        clientY - tracker.startClientY,
      );
      if (!tracker.didDrag && distance >= DRAG_THRESHOLD_PX) {
        tracker.didDrag = true;
        hasUserMovedCapsuleRef.current = true;
        setIsDragging(true);
        setMenuOpen(false);
      }

      if (tracker.didDrag) {
        const nextPos = clampCapsulePosition(
          {
            x: tracker.originX + (clientX - tracker.startClientX),
            y: tracker.originY + (clientY - tracker.startClientY),
          },
          measureCapsuleSize(),
          viewportRef.current,
        );
        setCapsulePos(nextPos);
      }
    },
    [measureCapsuleSize],
  );

  const finishDrag = useCallback(
    (pointerId: number) => {
      const tracker = dragRef.current;
      if (!tracker || tracker.pointerId !== pointerId) return;
      const wasDrag = tracker.didDrag;
      releaseCaptureSafely(pointerId);
      dragRef.current = null;
      setIsDragging(false);
      if (wasDrag) {
        suppressNextClickRef.current = true;
      } else {
        setMenuOpen((prev) => !prev);
        suppressNextClickRef.current = true;
        queueMicrotask(() => {
          suppressNextClickRef.current = false;
        });
      }
    },
    [releaseCaptureSafely],
  );

  // Window-level drag & blur fallback listeners so Drag Shield never gets stuck
  useEffect(() => {
    const onWinMove = (event: PointerEvent) => {
      handleDragMove(event.clientX, event.clientY, event.pointerId);
    };
    const onWinUp = (event: PointerEvent) => {
      finishDrag(event.pointerId);
    };
    const onWinCancel = () => {
      abortDrag();
    };
    const onWinBlur = () => {
      abortDrag();
    };
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
    window.addEventListener("pointercancel", onWinCancel);
    window.addEventListener("blur", onWinBlur);
    return () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinCancel);
      window.removeEventListener("blur", onWinBlur);
    };
  }, [abortDrag, finishDrag, handleDragMove]);

  const handleCapsulePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      suppressNextClickRef.current = false;
      dragRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originX: capsulePos.x,
        originY: capsulePos.y,
        didDrag: false,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in jsdom or unsupported pointer types.
      }
    },
    [capsulePos.x, capsulePos.y],
  );

  const handleCapsulePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      handleDragMove(event.clientX, event.clientY, event.pointerId);
    },
    [handleDragMove],
  );

  const handleCapsulePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      finishDrag(event.pointerId);
    },
    [finishDrag],
  );

  const handleCapsuleClick = useCallback(() => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    setMenuOpen((prev) => !prev);
  }, []);

  // Navigation & focus sync
  const switchFocus = useCallback(
    (nextFocus: FocusState) => {
      setFocus(nextFocus);
      setMenuOpen(false);
      if (!stoppedRef.current) {
        void client.setFocus({ focus: nextFocus }).catch(() => undefined);
      }
    },
    [client],
  );

  const handleSelectBlueprint = useCallback(() => {
    switchFocus({ target: "blueprint", layerId: null });
  }, [switchFocus]);

  const handleSelectLayer = useCallback(
    (layerId: string) => {
      switchFocus({ target: "layer", layerId });
    },
    [switchFocus],
  );

  // Serial auto-save mutations
  const handleDeliverableSaved = useCallback(
    (layerId: string, newCid: string) => {
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.putDeliverable({
            expectedModelHash,
            layerId,
            bundleCid: newCid,
            updatedBy: "embedded_app",
          }),
        successMessage: "已自动保存",
      });
    },
    [client, mutationQueue],
  );

  const handleBlueprintSaved = useCallback(
    (newCid: string) => {
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.putBlueprint({
            expectedModelHash,
            bundleCid: newCid,
            updatedBy: "embedded_app",
          }),
        successMessage: "已自动保存",
      });
    },
    [client, mutationQueue],
  );

  const handleConfirmConsensus = useCallback(
    (layerId: string) => {
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.confirmConsensus({
            expectedModelHash,
            layerId,
            resolveOpenFeedback: true,
          }),
        successMessage: "已确认共识并保存",
      });
    },
    [client, mutationQueue],
  );

  const handleAddFeedback = useCallback(
    (input: {
      readonly layerId: string;
      readonly message: string;
      readonly anchor?: string;
    }) => {
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.addFeedback({
            expectedModelHash,
            layerId: input.layerId,
            message: input.message,
            ...(input.anchor ? { anchor: input.anchor } : {}),
          }),
        successMessage: "已记录意见并保存",
      });
    },
    [client, mutationQueue],
  );

  const handleResolveFeedback = useCallback(
    (input: { readonly layerId: string; readonly feedbackId: string }) => {
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.resolveFeedback({
            expectedModelHash,
            layerId: input.layerId,
            feedbackId: input.feedbackId,
          }),
        successMessage: "已解决意见并保存",
      });
    },
    [client, mutationQueue],
  );

  const handleBindDeliverable = useCallback(
    (input: {
      readonly layerId: string;
      readonly bundleCid: string;
      readonly title?: string;
    }) => {
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.putDeliverable({
            expectedModelHash,
            layerId: input.layerId,
            bundleCid: input.bundleCid,
            ...(input.title ? { title: input.title } : {}),
            updatedBy: "director",
          }),
        successMessage: "已绑定并保存",
      });
    },
    [client, mutationQueue],
  );

  const handleReattachOrphan = useCallback(
    (orphan: OrphanedDeliverable) => {
      const newLayer: BlueprintLayer = {
        id: orphan.layerId,
        name: orphan.title || orphan.layerId,
        expectedSchemaCid: orphan.inspection?.actualSchemaCid ?? null,
        typeLabel: orphan.inspection?.contentType ?? "Restored Bundle",
        prompt: `基于历史交付物「${orphan.title}」继续演进并重新核验共识。`,
        consensusLevel: "director",
      };
      void mutationQueue.enqueue({
        kind: "mutate_and_save",
        mutate: (expectedModelHash) =>
          client.updateBlueprint({
            expectedModelHash,
            layers: [...snapshotRef.current.blueprint.layers, newLayer],
            actor: "director",
            changeSummary: `挂回历史产物「${orphan.layerId}」`,
          }),
        onAfterMutate: () => {
          switchFocus({ target: "layer", layerId: orphan.layerId });
        },
        successMessage: "已挂回并保存",
      });
    },
    [client, mutationQueue, switchFocus],
  );

  const handleRetrySave = useCallback(() => {
    void mutationQueue.enqueue({
      kind: "save_only",
      successMessage: "已保存",
    });
  }, [mutationQueue]);

  const handleRefresh = useCallback(() => {
    if (stoppedRef.current) return;
    void client
      .refreshDeliverables({ includeBlueprint: true })
      .then((next) => {
        applySnapshot(next);
        showToast({
          kind: "info",
          message: "已刷新最新检视",
          retryable: false,
          autoDismissMs: TOAST_AUTO_DISMISS_MS,
        });
      })
      .catch((error: unknown) => {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
          autoDismissMs: null,
        });
      });
  }, [applySnapshot, client, showToast]);

  const handleCloseSession = useCallback(() => {
    void client
      .closeSession()
      .then(() => {
        setMenuOpen(false);
        showToast({
          kind: "info",
          message: "会话已关闭",
          retryable: false,
          autoDismissMs: TOAST_AUTO_DISMISS_MS,
        });
      })
      .catch((error: unknown) => {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
          autoDismissMs: null,
        });
      });
  }, [client, showToast]);

  // Resolve readOnly per slot
  const resolveSlotReadOnly = useCallback(
    (slotKey: EmbedSlotKey): boolean => {
      if (stopped) return true;
      const override = readOnlyOverrides[slotKey];
      if (override !== undefined) return override;
      if (slotKey === BLUEPRINT_SLOT_KEY) return false;
      const layerId = slotKey.slice("layer:".length);
      const layer = snapshot.blueprint.layers.find((l) => l.id === layerId);
      return layer?.embed?.defaultReadOnly ?? false;
    },
    [readOnlyOverrides, snapshot.blueprint.layers, stopped],
  );

  const currentReadOnly = activeSlotKey
    ? resolveSlotReadOnly(activeSlotKey)
    : true;

  const handleToggleReadOnly = useCallback(
    (nextReadOnly: boolean) => {
      if (!activeSlotKey || stopped) return;
      setReadOnlyOverrides((prev) => ({
        ...prev,
        [activeSlotKey]: nextReadOnly,
      }));
    },
    [activeSlotKey, stopped],
  );

  const capsuleSize = measureCapsuleSize();
  const menuPlacement = computeFloatingMenuPlacement(
    {
      x: capsulePos.x,
      y: capsulePos.y,
      width: capsuleSize.width,
      height: capsuleSize.height,
    },
    viewport,
  );

  const showEmptyLayerCanvas =
    focus.target === "layer" &&
    Boolean(activeLayer) &&
    !activeLayer?.currentDeliverableCid;

  return (
    <div className="tower-canvas-root" data-testid="tower-workbench">
      <main className="tower-embed-pool" data-testid="embed-keep-alive-pool">
        {keptAliveSlots.map((slotKey) => {
          const isActive = slotKey === activeSlotKey;
          if (slotKey === BLUEPRINT_SLOT_KEY) {
            return (
              <div
                key={slotKey}
                className="embed-slot-pane"
                data-testid="embed-slot-pane"
                data-slot-key={slotKey}
                hidden={!isActive}
              >
                <EmbeddedSessionFrame
                  slotKey={BLUEPRINT_SLOT_KEY}
                  targetKind="blueprint"
                  targetLabel="Blueprint · 塔结构"
                  bundleCid={snapshot.blueprintMeta.bundleCid}
                  resolvedAppCid={snapshot.blueprintInspection.resolvedAppCid}
                  appSource={snapshot.blueprintInspection.appSource}
                  readOnly={resolveSlotReadOnly(BLUEPRINT_SLOT_KEY)}
                  viewportHeight={viewport.height}
                  embedAvailable={snapshot.embedAvailable}
                  towerAppCid={snapshot.appCid}
                  transportClient={client}
                  lifecycleGate={lifecycleGate}
                  createHostBridge={effectiveCreateHostBridge}
                  onBundleSaved={handleBlueprintSaved}
                  blueprint={snapshot.blueprint}
                  blueprintMeta={snapshot.blueprintMeta}
                  {...(snapshot.project.lastBlueprintChange
                    ? {
                        lastBlueprintChange:
                          snapshot.project.lastBlueprintChange,
                      }
                    : {})}
                />
              </div>
            );
          }

          const layerId = slotKey.slice("layer:".length);
          const item = snapshot.reduced.layers.find(
            (l) => l.layerId === layerId,
          );
          if (!item) return null;
          const bundleCid =
            item.currentDeliverableCid ??
            snapshot.deliverables[layerId]?.bundleCid;
          if (!bundleCid) return null;
          const inspection = snapshot.inspections[layerId];

          return (
            <div
              key={slotKey}
              className="embed-slot-pane"
              data-testid="embed-slot-pane"
              data-slot-key={slotKey}
              hidden={!isActive}
            >
              <EmbeddedSessionFrame
                slotKey={slotKey}
                targetKind="deliverable"
                targetLabel={`L${String(item.index + 1)} · ${item.layer.name}`}
                bundleCid={bundleCid}
                resolvedAppCid={inspection?.resolvedAppCid ?? null}
                appSource={inspection?.appSource ?? "swarm_default"}
                {...(item.layer.embed?.viewUri
                  ? { viewUri: item.layer.embed.viewUri }
                  : {})}
                readOnly={resolveSlotReadOnly(slotKey)}
                viewportHeight={viewport.height}
                embedAvailable={snapshot.embedAvailable}
                towerAppCid={snapshot.appCid}
                transportClient={client}
                lifecycleGate={lifecycleGate}
                createHostBridge={effectiveCreateHostBridge}
                onBundleSaved={(newCid) => {
                  handleDeliverableSaved(layerId, newCid);
                }}
                expectedSchemaCid={item.layer.expectedSchemaCid}
                {...(inspection ? { deliverableInspection: inspection } : {})}
                previewCard={previewCards[bundleCid] ?? null}
              />
            </div>
          );
        })}

        {showEmptyLayerCanvas && activeLayer ? (
          <div className="empty-layer-canvas" data-testid="empty-layer-canvas">
            <div className="empty-layer-card">
              <span className="eyebrow-pill">
                L{activeLayer.index + 1} · {activeLayer.layer.typeLabel}
              </span>
              <h2>{activeLayer.layer.name}</h2>
              <p className="muted">
                本层尚未绑定交付物 Bundle。可由 Supervisor
                自动生成写入，或在悬浮菜单「共识与意见」中手动绑定 CID。
              </p>
              <div className="empty-layer-prompt">
                <span className="fallback-section-label">本层 Prompt 规则</span>
                <p>{activeLayer.layer.prompt}</p>
              </div>
              <button
                type="button"
                className="menu-btn menu-btn-primary"
                data-testid="empty-layer-open-bind"
                onClick={() => {
                  setMenuTab("consensus");
                  setMenuOpen(true);
                }}
              >
                打开共识与意见面板
              </button>
            </div>
          </div>
        ) : null}
      </main>

      {menuOpen ? (
        <div
          className="menu-backdrop"
          data-testid="menu-backdrop"
          aria-hidden="true"
          onClick={() => {
            setMenuOpen(false);
          }}
        />
      ) : null}

      {isDragging ? (
        <div
          className="drag-shield"
          data-testid="capsule-drag-shield"
          aria-hidden="true"
        />
      ) : null}

      {menuOpen ? (
        <FloatingMenu
          snapshot={snapshot}
          focus={focus}
          activeLayer={activeLayer}
          activeTab={menuTab}
          placement={menuPlacement}
          previewCards={previewCards}
          currentReadOnly={currentReadOnly}
          savedCid={savedCid}
          stopped={stopped}
          inFlightCount={inFlightCount}
          onChangeTab={setMenuTab}
          onSelectBlueprint={handleSelectBlueprint}
          onSelectLayer={handleSelectLayer}
          onReattachOrphan={handleReattachOrphan}
          onConfirmConsensus={handleConfirmConsensus}
          onAddFeedback={handleAddFeedback}
          onResolveFeedback={handleResolveFeedback}
          onBindDeliverable={handleBindDeliverable}
          onToggleReadOnly={handleToggleReadOnly}
          onRefresh={handleRefresh}
          onManualSave={handleRetrySave}
          onCloseSession={handleCloseSession}
        />
      ) : null}

      <FloatingCapsule
        capsuleRef={capsuleRef}
        focus={focus}
        activeLayer={activeLayer}
        consensusCount={snapshot.reduced.consensusCount}
        totalCount={snapshot.reduced.totalCount}
        menuOpen={menuOpen}
        inFlightCount={inFlightCount}
        hasSaveError={hasSaveError}
        position={capsulePos}
        isDragging={isDragging}
        onPointerDown={handleCapsulePointerDown}
        onPointerMove={handleCapsulePointerMove}
        onPointerUp={handleCapsulePointerUp}
        onPointerCancel={abortDrag}
        onLostPointerCapture={abortDrag}
        onClick={handleCapsuleClick}
      />

      <FloatingToast
        toast={toast}
        onDismiss={dismissToast}
        onRetrySave={handleRetrySave}
      />
    </div>
  );
}
