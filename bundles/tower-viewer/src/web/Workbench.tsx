import { useCallback, useEffect, useRef, useState } from "react";
import type { ViewerSelectionController } from "@ipab/viewer-sdk/view";
import type { DeliverablePreviewCard, FocusState } from "../shared/model.js";
import type { TowerClient, TowerSnapshot } from "./api.js";
import {
  EmbeddedSessionFrame,
  type HostBridgeFactory,
} from "./EmbeddedSessionFrame.js";
import { FloatingCapsule } from "./FloatingCapsule.js";
import { FloatingMenu, type FloatingMenuTab } from "./FloatingMenu.js";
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

export interface WorkbenchTargetBridge {
  onFocusTarget?: (
    locator: string,
    options: { readonly scroll: boolean },
  ) => void | Promise<void>;
  isTargetValid?: (locator: string) => boolean;
}

export interface WorkbenchProps {
  readonly client: TowerClient;
  readonly selection?: ViewerSelectionController;
  readonly targetBridge?: WorkbenchTargetBridge;
  readonly createHostBridge?: HostBridgeFactory;
  readonly lifecycleGate?: EmbedLifecycleGate;
  readonly initialCapsulePosition?: Point2D;
}

export function isTowerTargetValid(
  snapshot: TowerSnapshot,
  locator: string,
): boolean {
  if (
    locator === "tower" ||
    locator === "tower:progress" ||
    locator === "blueprint" ||
    locator === "session"
  ) {
    return true;
  }
  if (locator === "embed:blueprint" || locator.startsWith("embed:blueprint:")) {
    if (locator.startsWith("embed:blueprint:layer:")) {
      const layerId = locator.slice("embed:blueprint:layer:".length);
      return snapshot.reduced.layers.some((item) => item.layerId === layerId);
    }
    return Boolean(snapshot.blueprintMeta.bundleCid);
  }
  if (locator.startsWith("orphan:")) {
    const layerId = locator.slice("orphan:".length);
    return snapshot.reduced.orphanedDeliverables.some(
      (item) => item.layerId === layerId,
    );
  }
  if (locator.startsWith("embed:layer:")) {
    const rest = locator.slice("embed:layer:".length);
    return snapshot.reduced.layers.some(
      (item) =>
        (rest === item.layerId || rest.startsWith(`${item.layerId}:`)) &&
        Boolean(item.currentDeliverableCid),
    );
  }
  if (locator.startsWith("layer:")) {
    const rest = locator.slice("layer:".length);
    const layer = snapshot.reduced.layers.find(
      (item) => rest === item.layerId || rest.startsWith(`${item.layerId}:`),
    );
    if (!layer) return false;
    const suffix = rest.slice(layer.layerId.length);
    if (!suffix || suffix === ":card" || suffix === ":status") return true;
    if (suffix === ":empty") return !layer.currentDeliverableCid;
    if (suffix === ":prompt-diff") return Boolean(layer.promptDiff);
    if (suffix === ":evaluation") return Boolean(layer.evaluation);
    if (suffix.startsWith(":base:")) {
      const baseId = suffix.slice(":base:".length);
      return layer.baseLinks.some((base) => base.layerId === baseId);
    }
    if (suffix.startsWith(":feedback:")) {
      const feedbackId = suffix.slice(":feedback:".length);
      return layer.openFeedback.some((fb) => fb.id === feedbackId);
    }
    if (suffix.startsWith(":consensus:")) {
      const index = Number(suffix.slice(":consensus:".length));
      return (
        Number.isInteger(index) &&
        index >= 0 &&
        index < layer.consensusHistory.length
      );
    }
  }
  return false;
}

const CAPSULE_SIZE: Size2D = { width: 220, height: 40 };
function readViewport(): Size2D {
  return {
    width: window.innerWidth || 1280,
    height: window.innerHeight || 720,
  };
}
function resolveFocus(snapshot: TowerSnapshot): FocusState {
  if (snapshot.focus.target === "blueprint") return snapshot.focus;
  return {
    target: "layer",
    layerId: snapshot.blueprint.layers.some(
      (layer) => layer.id === snapshot.focus.layerId,
    )
      ? snapshot.focus.layerId
      : (snapshot.reduced.nextAction.layerId ??
        snapshot.blueprint.layers[0]?.id ??
        null),
  };
}

export function Workbench({
  client,
  selection,
  targetBridge,
  createHostBridge,
  lifecycleGate: externalGate,
  initialCapsulePosition,
}: WorkbenchProps) {
  const [snapshot, setSnapshot] = useState(() => client.initial);
  const [focus, setFocus] = useState(() => resolveFocus(client.initial));
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<FloatingMenuTab>("nav");
  const [viewport, setViewport] = useState(readViewport);
  const [capsulePos, setCapsulePos] = useState(
    () =>
      initialCapsulePosition ??
      defaultCapsulePosition(CAPSULE_SIZE, readViewport()),
  );
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewCards, setPreviewCards] = useState<
    Record<string, DeliverablePreviewCard | null>
  >({});
  const [keptAliveSlots, setKeptAliveSlots] = useState<EmbedSlotKey[]>([]);
  const [internalGate] = useState(createEmbedLifecycleGate);
  const lifecycleGate = externalGate ?? internalGate;
  const capsuleRef = useRef<HTMLButtonElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    origin: Point2D;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const lastUsed = useRef(new Map<EmbedSlotKey, number>());
  const sequence = useRef(0);
  const serverFocus = useRef(JSON.stringify(client.initial.focus));
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const focusFrame = useRef<number | null>(null);
  const reportError = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause));
  }, []);
  const applySnapshot = useCallback((next: TowerSnapshot) => {
    setSnapshot(next);
    const key = JSON.stringify(next.focus);
    if (serverFocus.current !== key) {
      serverFocus.current = key;
      setFocus(resolveFocus(next));
    } else {
      setFocus((current) =>
        current.target === "blueprint" ||
        next.blueprint.layers.some((layer) => layer.id === current.layerId)
          ? current
          : resolveFocus(next),
      );
    }
  }, []);
  useEffect(() => {
    let active = true;
    void client
      .refreshSnapshot()
      .then((next) => {
        if (active) applySnapshot(next);
      })
      .catch((cause: unknown) => {
        if (active) reportError(cause);
      });
    const unsubscribe = client.subscribe(applySnapshot);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [applySnapshot, client, reportError]);
  useEffect(() => {
    const resize = () => {
      const next = readViewport();
      setViewport(next);
      setCapsulePos((pos) => clampCapsulePosition(pos, CAPSULE_SIZE, next));
    };
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
    };
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
    };
  }, []);
  const activeLayer =
    focus.target === "layer"
      ? snapshot.reduced.layers.find((layer) => layer.layerId === focus.layerId)
      : undefined;
  const activeSlot =
    focus.target === "blueprint"
      ? BLUEPRINT_SLOT_KEY
      : activeLayer
        ? layerSlotKey(activeLayer.layerId)
        : null;
  useEffect(() => {
    const valid = new Set<EmbedSlotKey>([
      ...(snapshot.blueprintMeta.bundleCid ? [BLUEPRINT_SLOT_KEY] : []),
      ...snapshot.reduced.layers
        .filter((layer) => layer.currentDeliverableCid)
        .map((layer) => layerSlotKey(layer.layerId)),
    ]);
    if (activeSlot) lastUsed.current.set(activeSlot, ++sequence.current);
    setKeptAliveSlots((previous) => {
      const next = previous.filter((slot) => valid.has(slot));
      if (activeSlot && valid.has(activeSlot) && !next.includes(activeSlot))
        next.push(activeSlot);
      while (next.length > MAX_KEEP_ALIVE_EMBEDS) {
        const oldest = next
          .filter((slot) => slot !== activeSlot)
          .sort(
            (a, b) =>
              (lastUsed.current.get(a) ?? 0) - (lastUsed.current.get(b) ?? 0),
          )[0]!;
        next.splice(next.indexOf(oldest), 1);
      }
      return next.length === previous.length &&
        next.every((slot, index) => slot === previous[index])
        ? previous
        : next;
    });
  }, [activeSlot, snapshot]);
  useEffect(() => {
    let active = true;
    const cids = new Set(
      snapshot.reduced.layers.flatMap((layer) =>
        layer.currentDeliverableCid ? [layer.currentDeliverableCid] : [],
      ),
    );
    for (const cid of cids) {
      void client
        .readLayerPreview(cid)
        .then((card) => {
          if (active)
            setPreviewCards((previous) => ({ ...previous, [cid]: card }));
        })
        .catch((cause: unknown) => {
          if (active) reportError(cause);
        });
    }
    return () => {
      active = false;
    };
  }, [client, snapshot.reduced.layers, reportError]);
  useEffect(() => {
    if (!selection || selection.getSnapshot().items.length === 0) {
      client.publishFocusContext(snapshot, { ...focus, menuOpen, menuTab });
    }
  }, [client, snapshot, focus, menuOpen, menuTab, selection]);
  useEffect(() => {
    selection?.syncDom();
  });
  const revealTarget = useCallback((locator: string): Promise<void> => {
    const currentSnapshot = snapshotRef.current;
    if (locator === "blueprint") {
      setMenuTab("nav");
      setMenuOpen(true);
      setFocus({ target: "blueprint", layerId: null });
    } else if (
      locator === "embed:blueprint" ||
      locator.startsWith("embed:blueprint:")
    ) {
      setFocus({ target: "blueprint", layerId: null });
    } else if (locator === "session") {
      setMenuTab("session");
      setMenuOpen(true);
    } else if (locator.startsWith("orphan:")) {
      setMenuTab("nav");
      setMenuOpen(true);
    } else if (locator.startsWith("embed:layer:")) {
      const rest = locator.slice("embed:layer:".length);
      const layer = currentSnapshot.reduced.layers.find(
        (item) => rest === item.layerId || rest.startsWith(`${item.layerId}:`),
      );
      if (layer) setFocus({ target: "layer", layerId: layer.layerId });
    } else if (locator.startsWith("layer:")) {
      const rest = locator.slice("layer:".length);
      const layer = currentSnapshot.reduced.layers.find(
        (item) => rest === item.layerId || rest.startsWith(`${item.layerId}:`),
      );
      if (layer) {
        setFocus({ target: "layer", layerId: layer.layerId });
        const suffix = rest.slice(layer.layerId.length);
        if (!suffix || suffix === ":card") {
          setMenuTab("nav");
          setMenuOpen(true);
        } else if (suffix !== ":empty") {
          setMenuTab("consensus");
          setMenuOpen(true);
        }
      }
    }
    return new Promise<void>((resolve) => {
      if (focusFrame.current !== null)
        window.cancelAnimationFrame(focusFrame.current);
      focusFrame.current = window.requestAnimationFrame(() => {
        focusFrame.current = null;
        const target = Array.from(
          document.querySelectorAll<HTMLElement>("[data-ipab-target]"),
        ).find((node) => node.dataset.ipabTarget === locator);
        target?.focus({ preventScroll: true });
        resolve();
      });
    });
  }, []);
  useEffect(() => {
    if (!targetBridge) return;
    targetBridge.onFocusTarget = revealTarget;
    targetBridge.isTargetValid = (locator) =>
      isTowerTargetValid(snapshotRef.current, locator);
    return () => {
      delete targetBridge.onFocusTarget;
      delete targetBridge.isTargetValid;
    };
  }, [targetBridge, revealTarget]);
  useEffect(
    () => () => {
      if (focusFrame.current !== null)
        window.cancelAnimationFrame(focusFrame.current);
    },
    [],
  );

  const switchFocus = (next: FocusState) => {
    setFocus(next);
    void client.setFocus({ focus: next }).catch(reportError);
  };
  const bridgeFactory = useCallback<HostBridgeFactory>(
    (options) =>
      createHostBridge
        ? createHostBridge(options)
        : client.createEmbeddedSessionHostBridge(options),
    [client, createHostBridge],
  );
  useEffect(() => {
    const stop = () => {
      dragRef.current = null;
      setIsDragging(false);
    };
    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (
        Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >=
        DRAG_THRESHOLD_PX
      )
        drag.moved = true;
      if (!drag.moved) return;
      suppressClick.current = true;
      setIsDragging(true);
      setMenuOpen(false);
      setCapsulePos(
        clampCapsulePosition(
          {
            x: drag.origin.x + event.clientX - drag.x,
            y: drag.origin.y + event.clientY - drag.y,
          },
          CAPSULE_SIZE,
          readViewport(),
        ),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
    };
  }, []);
  const placement = computeFloatingMenuPlacement(
    { ...capsulePos, ...CAPSULE_SIZE },
    viewport,
  );

  return (
    <div
      className="tower-canvas-root"
      data-testid="tower-workbench"
      data-ipab-target="tower"
      data-ipab-label={snapshot.project.title}
      data-ipab-kind="project"
      data-ipab-excerpt={snapshot.project.description ?? snapshot.project.title}
      tabIndex={-1}
    >
      <main className="tower-embed-pool" data-testid="embed-keep-alive-pool">
        {keptAliveSlots.map((slot) => {
          const blueprint = slot === BLUEPRINT_SLOT_KEY;
          const layer = blueprint
            ? undefined
            : snapshot.reduced.layers.find(
                (item) => layerSlotKey(item.layerId) === slot,
              );
          const cid = blueprint
            ? snapshot.blueprintMeta.bundleCid
            : layer?.currentDeliverableCid;
          if (!cid) return null;
          const inspection = layer
            ? snapshot.inspections[layer.layerId]
            : undefined;
          return (
            <div
              key={slot}
              className="embed-slot-pane"
              data-testid="embed-slot-pane"
              data-slot-key={slot}
              hidden={slot !== activeSlot}
            >
              <EmbeddedSessionFrame
                slotKey={slot}
                targetKind={blueprint ? "blueprint" : "deliverable"}
                targetLabel={
                  blueprint ? "Blueprint · 塔结构" : layer!.layer.name
                }
                bundleCid={cid}
                resolvedAppCid={
                  blueprint
                    ? snapshot.blueprintInspection.resolvedAppCid
                    : (inspection?.resolvedAppCid ?? null)
                }
                appSource={
                  blueprint
                    ? snapshot.blueprintInspection.appSource
                    : (inspection?.appSource ?? "swarm_default")
                }
                {...(layer?.layer.embed?.viewUri
                  ? { viewUri: layer.layer.embed.viewUri }
                  : {})}
                readOnly={true}
                viewportHeight={viewport.height}
                embedAvailable={
                  snapshot.embedAvailable && snapshot.meta.status === "open"
                }
                towerViewerCid={snapshot.appCid}
                transportClient={client}
                lifecycleGate={lifecycleGate}
                createHostBridge={bridgeFactory}
                {...(blueprint
                  ? {
                      blueprint: snapshot.blueprint,
                      blueprintMeta: snapshot.blueprintMeta,
                      ...(snapshot.project.lastBlueprintChange
                        ? {
                            lastBlueprintChange:
                              snapshot.project.lastBlueprintChange,
                          }
                        : {}),
                    }
                  : {
                      expectedSchemaCid: layer!.layer.expectedSchemaCid,
                      ...(inspection
                        ? { deliverableInspection: inspection }
                        : {}),
                      previewCard: previewCards[cid] ?? null,
                    })}
              />
            </div>
          );
        })}
        {activeLayer && !activeLayer.currentDeliverableCid ? (
          <div className="empty-layer-canvas" data-testid="empty-layer-canvas">
            <div
              className="empty-layer-card"
              data-ipab-target={`layer:${activeLayer.layerId}:empty`}
              data-ipab-label={activeLayer.layer.name}
              data-ipab-kind="status"
              data-ipab-excerpt={activeLayer.layer.prompt}
            >
              <h2>{activeLayer.layer.name}</h2>
              <p>本层尚未绑定交付物 Bundle，请通过 Agent 写入。</p>
              <p>{activeLayer.layer.prompt}</p>
            </div>
          </div>
        ) : null}
      </main>
      {error ? (
        <div role="alert" className="floating-toast">
          {error}
        </div>
      ) : null}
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
      {/* Keep citation targets mounted so Agent directives can reveal a closed panel. */}
      <div
        hidden={!menuOpen}
        onFocusCapture={() => {
          setMenuOpen(true);
        }}
      >
        <FloatingMenu
          snapshot={snapshot}
          focus={focus}
          activeLayer={activeLayer}
          activeTab={menuTab}
          placement={placement}
          previewCards={previewCards}
          onChangeTab={setMenuTab}
          onSelectBlueprint={() => {
            switchFocus({ target: "blueprint", layerId: null });
          }}
          onSelectLayer={(layerId) => {
            switchFocus({ target: "layer", layerId });
          }}
          onRefresh={() => {
            void client
              .refreshSnapshot()
              .then(applySnapshot)
              .catch(reportError);
          }}
        />
      </div>
      <FloatingCapsule
        capsuleRef={capsuleRef}
        focus={focus}
        activeLayer={activeLayer}
        consensusCount={snapshot.reduced.consensusCount}
        totalCount={snapshot.reduced.totalCount}
        menuOpen={menuOpen}
        position={capsulePos}
        isDragging={isDragging}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          suppressClick.current = false;
          dragRef.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            origin: capsulePos,
            moved: false,
          };
          if (typeof event.currentTarget.setPointerCapture === "function")
            event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={() => undefined}
        onPointerUp={() => {
          dragRef.current = null;
          setIsDragging(false);
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setIsDragging(false);
        }}
        onLostPointerCapture={() => {
          dragRef.current = null;
          setIsDragging(false);
        }}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          setMenuOpen((open) => !open);
        }}
      />
    </div>
  );
}
