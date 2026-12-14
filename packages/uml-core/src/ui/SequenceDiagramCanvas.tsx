import { useMemo, useState, type ReactElement } from "react";
import {
  findCrossViewLinks,
  type CrossViewLink,
  type UmlSelection,
} from "../context/selection-context.js";
import { computeSequenceGeometry } from "../layout/sequence-geom.js";
import type { SequenceView, UmlDocument } from "../schema.js";
import { useUmlI18n } from "./i18n.js";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  PlusIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "./icons.js";

export interface SequenceDiagramCanvasProps {
  mode: "viewer" | "editor";
  document: UmlDocument;
  view: SequenceView;
  selection: UmlSelection | null;
  onSelect: (selection: UmlSelection | null) => void;
  onJumpCrossView: (link: CrossViewLink) => void;
  onReorderParticipants?: (participantIds: string[]) => void;
  onReorderMessages?: (messageIds: string[]) => void;
  onAddMessage?: () => void;
}

export function SequenceDiagramCanvas(
  props: SequenceDiagramCanvasProps,
): ReactElement {
  const {
    mode,
    document,
    view,
    selection,
    onSelect,
    onJumpCrossView,
    onReorderParticipants,
    onReorderMessages,
    onAddMessage,
  } = props;
  const { t } = useUmlI18n();

  const [zoom, setZoom] = useState<number>(1);
  const geom = useMemo(
    () => computeSequenceGeometry(document, view),
    [document, view],
  );

  const orderedParticipantIds = geom.participants.map((p) => p.id);
  const orderedMessageIds = geom.messages.map((m) => m.id);

  const moveItem = (
    list: readonly string[],
    id: string,
    delta: -1 | 1,
  ): string[] | null => {
    const idx = list.indexOf(id);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= list.length) return null;
    const copy = [...list];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item!);
    return copy;
  };

  const selectedParticipantIdx =
    selection?.elementKind === "participant"
      ? orderedParticipantIds.indexOf(selection.elementId)
      : -1;
  const selectedMessageIdx =
    selection?.elementKind === "message"
      ? orderedMessageIds.indexOf(selection.elementId)
      : -1;

  const triggerFirstCrossLink = (
    kind: "message" | "stateInvariant",
    id: string,
  ): void => {
    const links = findCrossViewLinks(document, view.id, kind, id);
    const first = links[0];
    if (first) onJumpCrossView(first);
  };

  return (
    <div
      className="uml-canvas-stage"
      data-canvas-kind="sequence"
      data-mode={mode}
    >
      <div className="uml-canvas-subbar">
        <div className="uml-toolbar-group">
          <strong>{view.title}</strong>
          <span
            className="uml-badge uml-badge--mono"
            title={t("seq.statsTitle", {
              participants: geom.participants.length,
              messages: geom.messages.length,
            })}
          >
            {t("seq.statsShort", {
              participants: geom.participants.length,
              messages: geom.messages.length,
            })}
          </span>
        </div>

        <div className="uml-seq-reorder-bar">
          {mode === "editor" && onAddMessage && (
            <button
              type="button"
              className="uml-btn uml-btn--sm"
              title={t("seq.addMessageTitle")}
              aria-label={t("seq.addMessageTitle")}
              onClick={onAddMessage}
            >
              <PlusIcon size={14} />
              <span>{t("seq.addMessage")}</span>
            </button>
          )}
          {mode === "editor" &&
            onReorderParticipants &&
            selectedParticipantIdx !== -1 && (
              <>
                <button
                  type="button"
                  className="uml-btn uml-btn--icon uml-btn--sm"
                  aria-label={t("seq.moveLeft")}
                  title={t("seq.moveLeft")}
                  disabled={selectedParticipantIdx === 0}
                  onClick={() => {
                    const next = moveItem(
                      orderedParticipantIds,
                      selection!.elementId,
                      -1,
                    );
                    if (next) onReorderParticipants(next);
                  }}
                >
                  <ArrowLeftIcon size={14} />
                </button>
                <button
                  type="button"
                  className="uml-btn uml-btn--icon uml-btn--sm"
                  aria-label={t("seq.moveRight")}
                  title={t("seq.moveRight")}
                  disabled={
                    selectedParticipantIdx === orderedParticipantIds.length - 1
                  }
                  onClick={() => {
                    const next = moveItem(
                      orderedParticipantIds,
                      selection!.elementId,
                      1,
                    );
                    if (next) onReorderParticipants(next);
                  }}
                >
                  <ArrowRightIcon size={14} />
                </button>
              </>
            )}
          {mode === "editor" &&
            onReorderMessages &&
            selectedMessageIdx !== -1 && (
              <>
                <button
                  type="button"
                  className="uml-btn uml-btn--icon uml-btn--sm"
                  aria-label={t("seq.moveUp")}
                  title={t("seq.moveUp")}
                  disabled={selectedMessageIdx === 0}
                  onClick={() => {
                    const next = moveItem(
                      orderedMessageIds,
                      selection!.elementId,
                      -1,
                    );
                    if (next) onReorderMessages(next);
                  }}
                >
                  <ArrowUpIcon size={14} />
                </button>
                <button
                  type="button"
                  className="uml-btn uml-btn--icon uml-btn--sm"
                  aria-label={t("seq.moveDown")}
                  title={t("seq.moveDown")}
                  disabled={selectedMessageIdx === orderedMessageIds.length - 1}
                  onClick={() => {
                    const next = moveItem(
                      orderedMessageIds,
                      selection!.elementId,
                      1,
                    );
                    if (next) onReorderMessages(next);
                  }}
                >
                  <ArrowDownIcon size={14} />
                </button>
              </>
            )}

          <button
            type="button"
            className="uml-btn uml-btn--icon uml-btn--sm"
            aria-label={t("seq.zoomOut")}
            title={t("seq.zoomOut")}
            onClick={() => {
              setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10));
            }}
          >
            <ZoomOutIcon size={14} />
          </button>
          <button
            type="button"
            className="uml-badge uml-badge--mono uml-badge--btn"
            aria-label={t("seq.zoomReset")}
            title={t("seq.zoomReset")}
            onClick={() => {
              setZoom(1);
            }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="uml-btn uml-btn--icon uml-btn--sm"
            aria-label={t("seq.zoomIn")}
            title={t("seq.zoomIn")}
            onClick={() => {
              setZoom((z) => Math.min(2, Math.round((z + 0.1) * 10) / 10));
            }}
          >
            <ZoomInIcon size={14} />
          </button>
        </div>
      </div>

      <div className="uml-seq-scroll" data-canvas-surface="light">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          className="uml-seq-svg"
          width={Math.round(geom.width * zoom)}
          height={Math.round(geom.height * zoom)}
          viewBox={`0 0 ${geom.width} ${geom.height}`}
          role="img"
          aria-label={t("seq.ariaLabel", { title: view.title })}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onSelect(null);
            }
          }}
        >
          <defs>
            <marker
              id="seq-arrow-filled"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#1e293b" />
            </marker>
            <marker
              id="seq-arrow-open"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path
                d="M 1 1.5 L 9 5 L 1 8.5"
                fill="none"
                stroke="#1e293b"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </marker>
            <marker
              id="seq-arrow-reply"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path
                d="M 1 1.5 L 9 5 L 1 8.5"
                fill="none"
                stroke="#475569"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </marker>
          </defs>

          {/* Background click capture rect */}
          <rect
            x={0}
            y={0}
            width={geom.width}
            height={geom.height}
            fill="#ffffff"
            data-uml-background="true"
            onClick={() => {
              onSelect(null);
            }}
          />

          {/* 1. Fragments */}
          {geom.fragments.map((frag) => {
            const selected =
              selection?.elementKind === "fragment" &&
              selection.elementId === frag.id;
            const tabW = Math.max(56, frag.kind.length * 9 + 26);
            const tabH = 22;
            const tabPoints = `${frag.x},${frag.y} ${frag.x + tabW},${frag.y} ${frag.x + tabW},${frag.y + tabH - 6} ${frag.x + tabW - 8},${frag.y + tabH} ${frag.x},${frag.y + tabH}`;
            return (
              <g
                key={frag.id}
                className="uml-seq-clickable"
                data-uml-id={frag.id}
                data-uml-kind="fragment"
                data-selected={selected ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect({
                    elementKind: "fragment",
                    elementId: frag.id,
                    label: `${frag.kind}: ${frag.label}`,
                  });
                }}
              >
                <rect
                  x={frag.x}
                  y={frag.y}
                  width={frag.width}
                  height={frag.height}
                  rx={4}
                  fill="rgba(248, 250, 252, 0.55)"
                  stroke={selected ? "#2563eb" : "#64748b"}
                  strokeWidth={selected ? 2 : 1.25}
                />
                <polygon
                  points={tabPoints}
                  fill={selected ? "#dbeafe" : "#e2e8f0"}
                  stroke={selected ? "#2563eb" : "#64748b"}
                  strokeWidth={1.25}
                />
                <text
                  x={frag.x + 8}
                  y={frag.y + 15}
                  fontSize={12}
                  fontWeight={600}
                  fill="#0f172a"
                >
                  {frag.kind}
                </text>
                {(frag.firstOperandGuard || frag.label) && (
                  <text
                    x={frag.x + tabW + 8}
                    y={frag.y + 15}
                    fontSize={11}
                    fill="#475569"
                  >
                    {frag.firstOperandGuard
                      ? `[${frag.firstOperandGuard}]`
                      : frag.label}
                  </text>
                )}
                {frag.dividers.map((div) => (
                  <g key={div.operandId}>
                    <line
                      x1={frag.x}
                      y1={div.y}
                      x2={frag.x + frag.width}
                      y2={div.y}
                      stroke="#64748b"
                      strokeWidth={1}
                      strokeDasharray="5 4"
                    />
                    {div.guard && (
                      <text
                        x={frag.x + 10}
                        y={div.y + 15}
                        fontSize={11}
                        fill="#475569"
                      >
                        [{div.guard}]
                      </text>
                    )}
                  </g>
                ))}
              </g>
            );
          })}

          {/* 2. Participants & lifelines */}
          {geom.participants.map((p) => {
            const selected =
              selection?.elementKind === "participant" &&
              selection.elementId === p.id;
            return (
              <g
                key={p.id}
                className="uml-seq-clickable"
                data-uml-id={p.id}
                data-uml-kind="participant"
                data-selected={selected ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect({
                    elementKind: "participant",
                    elementId: p.id,
                    label: p.label,
                  });
                }}
              >
                <line
                  x1={p.centerX}
                  y1={p.lifelineStartY}
                  x2={p.centerX}
                  y2={p.lifelineEndY}
                  stroke={selected ? "#2563eb" : "#94a3b8"}
                  strokeWidth={selected ? 1.75 : 1.25}
                  strokeDasharray="5 4"
                />
                {p.entityKind === "actor" ? (
                  <>
                    <circle
                      cx={p.centerX}
                      cy={p.headerY + 10}
                      r={7}
                      fill="#ffffff"
                      stroke={selected ? "#2563eb" : "#1e293b"}
                      strokeWidth={1.6}
                    />
                    <line
                      x1={p.centerX}
                      y1={p.headerY + 17}
                      x2={p.centerX}
                      y2={p.headerY + 33}
                      stroke={selected ? "#2563eb" : "#1e293b"}
                      strokeWidth={1.6}
                    />
                    <line
                      x1={p.centerX - 12}
                      y1={p.headerY + 23}
                      x2={p.centerX + 12}
                      y2={p.headerY + 23}
                      stroke={selected ? "#2563eb" : "#1e293b"}
                      strokeWidth={1.6}
                    />
                    <line
                      x1={p.centerX}
                      y1={p.headerY + 33}
                      x2={p.centerX - 10}
                      y2={p.headerY + 44}
                      stroke={selected ? "#2563eb" : "#1e293b"}
                      strokeWidth={1.6}
                    />
                    <line
                      x1={p.centerX}
                      y1={p.headerY + 33}
                      x2={p.centerX + 10}
                      y2={p.headerY + 44}
                      stroke={selected ? "#2563eb" : "#1e293b"}
                      strokeWidth={1.6}
                    />
                    <text
                      x={p.centerX}
                      y={p.headerY + 57}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill="#0f172a"
                    >
                      {p.label}
                    </text>
                  </>
                ) : (
                  <>
                    <rect
                      x={p.headerX}
                      y={p.headerY}
                      width={p.headerWidth}
                      height={p.headerHeight}
                      rx={6}
                      fill={selected ? "#eff6ff" : "#ffffff"}
                      stroke={selected ? "#2563eb" : "#334155"}
                      strokeWidth={selected ? 2 : 1.5}
                    />
                    {p.stereotype ? (
                      <>
                        <text
                          x={p.centerX}
                          y={p.headerY + 17}
                          textAnchor="middle"
                          fontSize={10}
                          fill="#475569"
                        >
                          {`<<${p.stereotype}>>`}
                        </text>
                        <text
                          x={p.centerX}
                          y={p.headerY + 35}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={600}
                          fill="#0f172a"
                        >
                          {p.label}
                        </text>
                      </>
                    ) : (
                      <text
                        x={p.centerX}
                        y={p.headerY + p.headerHeight / 2 + 4}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={600}
                        fill="#0f172a"
                      >
                        {p.label}
                      </text>
                    )}
                  </>
                )}
                {p.destroyedAtY !== undefined && (
                  <>
                    <line
                      x1={p.centerX - 8}
                      y1={p.destroyedAtY - 8}
                      x2={p.centerX + 8}
                      y2={p.destroyedAtY + 8}
                      stroke="#dc2626"
                      strokeWidth={2}
                    />
                    <line
                      x1={p.centerX + 8}
                      y1={p.destroyedAtY - 8}
                      x2={p.centerX - 8}
                      y2={p.destroyedAtY + 8}
                      stroke="#dc2626"
                      strokeWidth={2}
                    />
                  </>
                )}
              </g>
            );
          })}

          {/* 3. Activation bars */}
          {geom.activations.map((act) => (
            <rect
              key={act.id}
              data-uml-kind="activation"
              x={act.x}
              y={act.y}
              width={act.width}
              height={act.height}
              rx={2}
              fill="#e0f2fe"
              stroke="#0284c7"
              strokeWidth={1.25}
            />
          ))}

          {/* 4. Messages */}
          {geom.messages.map((msg) => {
            const selected =
              selection?.elementKind === "message" &&
              selection.elementId === msg.id;
            const marker =
              msg.kind === "async"
                ? "url(#seq-arrow-open)"
                : msg.kind === "reply"
                  ? "url(#seq-arrow-reply)"
                  : "url(#seq-arrow-filled)";
            const stroke = selected
              ? "#2563eb"
              : msg.kind === "reply"
                ? "#475569"
                : "#1e293b";
            const dash = msg.kind === "reply" ? "5 4" : undefined;
            const hasCrossLink = Boolean(msg.triggersTransition);

            return (
              <g
                key={msg.id}
                className="uml-seq-clickable"
                data-uml-id={msg.id}
                data-uml-kind="message"
                data-selected={selected ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect({
                    elementKind: "message",
                    elementId: msg.id,
                    label: msg.label,
                  });
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (hasCrossLink) triggerFirstCrossLink("message", msg.id);
                }}
              >
                {msg.isSelf ? (
                  <>
                    <path
                      d={`M ${msg.fromX} ${msg.y} L ${msg.fromX + msg.selfLoopWidth} ${msg.y} L ${msg.fromX + msg.selfLoopWidth} ${msg.y + msg.selfLoopHeight} L ${msg.fromX} ${msg.y + msg.selfLoopHeight}`}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={selected ? 2.2 : 1.5}
                      strokeDasharray={dash}
                      markerEnd={marker}
                    />
                    <text
                      x={msg.fromX + msg.selfLoopWidth + 6}
                      y={msg.y + msg.selfLoopHeight / 2 + 4}
                      fontSize={11}
                      fill={selected ? "#2563eb" : "#334155"}
                      fontWeight={selected ? 600 : 400}
                    >
                      {msg.label}
                      {hasCrossLink ? " ⇄" : ""}
                    </text>
                  </>
                ) : (
                  <>
                    <line
                      x1={msg.fromX}
                      y1={msg.y}
                      x2={msg.toX}
                      y2={msg.y}
                      stroke={stroke}
                      strokeWidth={selected ? 2.2 : 1.5}
                      strokeDasharray={dash}
                      markerEnd={marker}
                    />
                    <text
                      x={(msg.fromX + msg.toX) / 2}
                      y={msg.y - 7}
                      textAnchor="middle"
                      fontSize={11}
                      fill={selected ? "#2563eb" : "#334155"}
                      fontWeight={selected ? 600 : 400}
                    >
                      {msg.label}
                      {hasCrossLink ? " ⇄" : ""}
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {/* 5. State Invariants */}
          {geom.invariants.map((inv) => {
            const selected =
              selection?.elementKind === "stateInvariant" &&
              selection.elementId === inv.id;
            const left = inv.centerX - inv.width / 2;
            const right = inv.centerX + inv.width / 2;
            const top = inv.y;
            const bottom = inv.y + inv.height;
            const midY = inv.y + inv.height / 2;
            const notch = 12;
            const pts = `${left + notch},${top} ${right - notch},${top} ${right},${midY} ${right - notch},${bottom} ${left + notch},${bottom} ${left},${midY}`;
            const hasRef = Boolean(inv.stateRef);

            return (
              <g
                key={inv.id}
                className="uml-seq-clickable"
                data-uml-id={inv.id}
                data-uml-kind="stateInvariant"
                data-selected={selected ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect({
                    elementKind: "stateInvariant",
                    elementId: inv.id,
                    label: inv.label,
                  });
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (hasRef) triggerFirstCrossLink("stateInvariant", inv.id);
                }}
              >
                <polygon
                  points={pts}
                  fill={selected ? "#dcfce7" : "#f0fdf4"}
                  stroke={selected ? "#2563eb" : "#15803d"}
                  strokeWidth={selected ? 2 : 1.4}
                />
                <text
                  x={inv.centerX}
                  y={midY + 4}
                  textAnchor="middle"
                  fontSize={11}
                  fill="#14532d"
                  fontWeight={600}
                >
                  {inv.label}
                  {hasRef ? " ⇄" : ""}
                </text>
              </g>
            );
          })}

          {/* 6. Notes */}
          {geom.notes.map((note) => {
            const selected =
              selection?.elementKind === "note" &&
              selection.elementId === note.id;
            const right = note.x + note.width;
            const bottom = note.y + note.height;
            const fold = 10;
            const poly = `${note.x},${note.y} ${right - fold},${note.y} ${right},${note.y + fold} ${right},${bottom} ${note.x},${bottom}`;
            return (
              <g
                key={note.id}
                className="uml-seq-clickable"
                data-uml-id={note.id}
                data-uml-kind="note"
                data-selected={selected ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect({
                    elementKind: "note",
                    elementId: note.id,
                    label: note.text,
                  });
                }}
              >
                <polygon
                  points={poly}
                  fill="#fffbeb"
                  stroke={selected ? "#2563eb" : "#d97706"}
                  strokeWidth={selected ? 2 : 1.25}
                />
                <path
                  d={`M ${right - fold} ${note.y} L ${right - fold} ${note.y + fold} L ${right} ${note.y + fold}`}
                  fill="none"
                  stroke="#d97706"
                  strokeWidth={1}
                />
                <text
                  x={note.x + note.width / 2}
                  y={note.y + note.height / 2 + 4}
                  textAnchor="middle"
                  fontSize={11}
                  fill="#78350f"
                >
                  {note.text}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
