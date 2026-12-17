export type EmbedSlotKey = "blueprint" | `layer:${string}`;

export const BLUEPRINT_SLOT_KEY: EmbedSlotKey = "blueprint";

export function layerSlotKey(layerId: string): EmbedSlotKey {
  return `layer:${layerId}`;
}

export const VIEWPORT_MARGIN = 12;
export const DEFAULT_CAPSULE_INSET = 20;
export const DRAG_THRESHOLD_PX = 5;
export const MENU_GAP = 8;
export const MENU_MAX_WIDTH = 380;
export const MENU_MAX_HEIGHT = 540;
export const MENU_MIN_HEIGHT = 220;
export const MAX_KEEP_ALIVE_EMBEDS = 3;

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface Size2D {
  readonly width: number;
  readonly height: number;
}

export interface Rect2D {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FloatingMenuPlacement {
  readonly placement: "above" | "below";
  readonly align: "left" | "right";
  readonly left: number;
  readonly top?: number;
  readonly bottom?: number;
  readonly width: number;
  readonly maxHeight: number;
}

export function clampCapsulePosition(
  pos: Point2D,
  capsuleSize: Size2D,
  viewport: Size2D,
): Point2D {
  const maxX = Math.max(
    VIEWPORT_MARGIN,
    viewport.width - capsuleSize.width - VIEWPORT_MARGIN,
  );
  const maxY = Math.max(
    VIEWPORT_MARGIN,
    viewport.height - capsuleSize.height - VIEWPORT_MARGIN,
  );
  return {
    x: Math.min(Math.max(pos.x, VIEWPORT_MARGIN), maxX),
    y: Math.min(Math.max(pos.y, VIEWPORT_MARGIN), maxY),
  };
}

export function defaultCapsulePosition(
  capsuleSize: Size2D,
  viewport: Size2D,
): Point2D {
  return clampCapsulePosition(
    {
      x: viewport.width - capsuleSize.width - DEFAULT_CAPSULE_INSET,
      y: viewport.height - capsuleSize.height - DEFAULT_CAPSULE_INSET,
    },
    capsuleSize,
    viewport,
  );
}

export function computeFloatingMenuPlacement(
  capsuleRect: Rect2D,
  viewport: Size2D,
  panelWidth: number = MENU_MAX_WIDTH,
): FloatingMenuPlacement {
  const width = Math.max(
    0,
    Math.min(panelWidth, viewport.width - VIEWPORT_MARGIN * 2),
  );
  const spaceAbove = capsuleRect.y - VIEWPORT_MARGIN - MENU_GAP;
  const spaceBelow =
    viewport.height -
    (capsuleRect.y + capsuleRect.height) -
    VIEWPORT_MARGIN -
    MENU_GAP;
  const placeAbove = spaceAbove >= spaceBelow;
  const availableSpace = placeAbove ? spaceAbove : spaceBelow;
  const maxHeight = Math.min(
    MENU_MAX_HEIGHT,
    Math.max(MENU_MIN_HEIGHT, availableSpace),
  );

  const capsuleCenterX = capsuleRect.x + capsuleRect.width / 2;
  const alignRight = capsuleCenterX >= viewport.width / 2;
  const rawLeft = alignRight
    ? capsuleRect.x + capsuleRect.width - width
    : capsuleRect.x;
  const maxLeft = Math.max(
    VIEWPORT_MARGIN,
    viewport.width - width - VIEWPORT_MARGIN,
  );
  const left = Math.min(Math.max(rawLeft, VIEWPORT_MARGIN), maxLeft);

  if (placeAbove) {
    return {
      placement: "above",
      align: alignRight ? "right" : "left",
      left,
      bottom: viewport.height - capsuleRect.y + MENU_GAP,
      width,
      maxHeight,
    };
  }

  return {
    placement: "below",
    align: alignRight ? "right" : "left",
    left,
    top: capsuleRect.y + capsuleRect.height + MENU_GAP,
    width,
    maxHeight,
  };
}

export interface EmbedLifecycleGate {
  /** Register an async cleanup (teardown + detach) onto the shared serial chain. */
  enqueueCleanup(task: () => Promise<void>): Promise<void>;
  /** Wait for all currently queued cleanups to finish before calling embedOpen. */
  waitForPendingCleanups(): Promise<void>;
}

export function createEmbedLifecycleGate(): EmbedLifecycleGate {
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueueCleanup(task) {
      const next = tail
        .then(() => task())
        .catch(() => {
          // Best-effort cleanup never poisons the shared gate.
        });
      tail = next;
      return next;
    },
    async waitForPendingCleanups() {
      let current = tail;
      await current;
      while (tail !== current) {
        current = tail;
        await current;
      }
    },
  };
}
