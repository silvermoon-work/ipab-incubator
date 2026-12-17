import type {
  CSSProperties,
  MouseEventHandler,
  PointerEventHandler,
  RefObject,
} from "react";
import type { FocusState } from "../shared/model.js";
import type {
  LayerReducedStatus,
  ReducedLayerState,
} from "../shared/reducer.js";
import type { Point2D } from "./layout.js";

export type CapsuleTone = LayerReducedStatus | "blueprint";

export const CAPSULE_STATUS_COLORS: Readonly<Record<CapsuleTone, string>> = {
  consensus: "#10B981",
  needs_reevaluation: "#F59E0B",
  awaiting_consensus: "#3B82F6",
  missing: "#64748B",
  invalid: "#EF4444",
  blueprint: "#6366F1",
};

export const CAPSULE_STATUS_SHORT_LABEL: Readonly<Record<CapsuleTone, string>> =
  {
    consensus: "已共识",
    needs_reevaluation: "待重估",
    awaiting_consensus: "待确认",
    missing: "缺内容",
    invalid: "异常",
    blueprint: "塔结构",
  };

export interface FloatingCapsuleProps {
  readonly capsuleRef: RefObject<HTMLButtonElement | null>;
  readonly focus: FocusState;
  readonly activeLayer: ReducedLayerState | undefined;
  readonly consensusCount: number;
  readonly totalCount: number;
  readonly menuOpen: boolean;
  readonly inFlightCount: number;
  readonly hasSaveError: boolean;
  readonly position: Point2D;
  readonly isDragging: boolean;
  readonly onPointerDown: PointerEventHandler<HTMLButtonElement>;
  readonly onPointerMove: PointerEventHandler<HTMLButtonElement>;
  readonly onPointerUp: PointerEventHandler<HTMLButtonElement>;
  readonly onPointerCancel: PointerEventHandler<HTMLButtonElement>;
  readonly onLostPointerCapture: PointerEventHandler<HTMLButtonElement>;
  readonly onClick: MouseEventHandler<HTMLButtonElement>;
}

export function FloatingCapsule({
  capsuleRef,
  focus,
  activeLayer,
  consensusCount,
  totalCount,
  menuOpen,
  inFlightCount,
  hasSaveError,
  position,
  isDragging,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onClick,
}: FloatingCapsuleProps) {
  const isBlueprint = focus.target === "blueprint";
  const tone: CapsuleTone = isBlueprint
    ? "blueprint"
    : (activeLayer?.status ?? "missing");
  const statusColor = CAPSULE_STATUS_COLORS[tone];
  const isSaving = inFlightCount > 0;

  const title = isBlueprint
    ? "Blueprint · 塔结构"
    : activeLayer
      ? `L${String(activeLayer.index + 1)} · ${activeLayer.layer.name}`
      : "共识之塔";
  const badge = isBlueprint
    ? `${String(totalCount)}层`
    : `${String(consensusCount)}/${String(totalCount)}`;

  const capsuleStyle: CSSProperties = {
    left: `${String(position.x)}px`,
    top: `${String(position.y)}px`,
  };

  return (
    <button
      ref={capsuleRef}
      type="button"
      className={`floating-capsule tone-${tone} ${isDragging ? "is-dragging" : ""} ${menuOpen ? "is-menu-open" : ""}`}
      style={capsuleStyle}
      data-testid="floating-capsule"
      data-capsule-tone={tone}
      data-status-color={statusColor}
      data-saving={isSaving ? "true" : "false"}
      data-save-error={hasSaveError ? "true" : "false"}
      aria-expanded={menuOpen}
      aria-haspopup="dialog"
      aria-label={`${title}（${CAPSULE_STATUS_SHORT_LABEL[tone]}）`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onClick={onClick}
    >
      <span
        className="capsule-grip"
        data-testid="capsule-grip"
        aria-hidden="true"
      >
        <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
          <circle cx="2.5" cy="2.5" r="1.25" />
          <circle cx="7.5" cy="2.5" r="1.25" />
          <circle cx="2.5" cy="7" r="1.25" />
          <circle cx="7.5" cy="7" r="1.25" />
          <circle cx="2.5" cy="11.5" r="1.25" />
          <circle cx="7.5" cy="11.5" r="1.25" />
        </svg>
      </span>
      <span
        className={`capsule-dot dot-${tone} ${isSaving ? "is-saving" : ""} ${hasSaveError ? "has-error" : ""}`}
        style={{ backgroundColor: statusColor }}
        data-testid="capsule-status-dot"
        data-status-color={statusColor}
        aria-hidden="true"
      />
      <span className="capsule-title" data-testid="capsule-title">
        {title}
      </span>
      <span className="capsule-badge" data-testid="capsule-badge">
        {badge}
      </span>
    </button>
  );
}
