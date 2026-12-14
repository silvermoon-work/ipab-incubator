import type { ReactElement, ReactNode } from "react";

export interface GlyphIconProps {
  size?: number;
  className?: string;
}

function SvgGlyph({
  size = 15,
  className,
  children,
}: GlyphIconProps & { children: ReactNode }): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className ? `uml-icon ${className}` : "uml-icon"}
    >
      {children}
    </svg>
  );
}

export function PanelLeftIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <rect x={2} y={2.5} width={12} height={11} rx={1.5} />
      <line x1={6} y1={2.5} x2={6} y2={13.5} />
    </SvgGlyph>
  );
}

export function PanelRightIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <rect x={2} y={2.5} width={12} height={11} rx={1.5} />
      <line x1={10} y1={2.5} x2={10} y2={13.5} />
    </SvgGlyph>
  );
}

export function AutoLayoutIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <rect x={2} y={2.5} width={4.5} height={4} rx={1} />
      <rect x={9.5} y={2.5} width={4.5} height={4} rx={1} />
      <rect x={5.75} y={9.5} width={4.5} height={4} rx={1} />
      <path d="M4.25 6.5v1.5h7.5V6.5M8 8v1.5" />
    </SvgGlyph>
  );
}

export function AlignLeftIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={2.5} y1={2} x2={2.5} y2={14} />
      <rect x={5} y={3.5} width={8.5} height={3.5} rx={0.8} />
      <rect x={5} y={9} width={5.5} height={3.5} rx={0.8} />
    </SvgGlyph>
  );
}

export function AlignTopIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={2} y1={2.5} x2={14} y2={2.5} />
      <rect x={3.5} y={5} width={3.5} height={8.5} rx={0.8} />
      <rect x={9} y={5} width={3.5} height={5.5} rx={0.8} />
    </SvgGlyph>
  );
}

export function DistributeHIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={2} y1={2.5} x2={2} y2={13.5} />
      <line x1={14} y1={2.5} x2={14} y2={13.5} />
      <rect x={6} y={4} width={4} height={8} rx={0.8} />
    </SvgGlyph>
  );
}

export function ExportSvgIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M8 2.5v7" />
      <path d="M5.25 6.75L8 9.5l2.75-2.75" />
      <path d="M2.5 11.5v1.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.5" />
    </SvgGlyph>
  );
}

export function MermaidExportIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M5.5 5L2.5 8l3 3" />
      <path d="M10.5 5l3 3-3 3" />
      <line x1={8.8} y1={3.5} x2={7.2} y2={12.5} />
    </SvgGlyph>
  );
}

export function MermaidImportIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M8 10.5v-7" />
      <path d="M5.25 6.25L8 3.5l2.75 2.75" />
      <path d="M2.5 11.5v1.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.5" />
    </SvgGlyph>
  );
}

export function SaveIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M3 2.5h8l2 2v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z" />
      <path d="M5 2.5v3.5h5V2.5" />
      <rect x={5} y={9.5} width={6} height={4} rx={0.5} />
    </SvgGlyph>
  );
}

export function CloseIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={4} y1={4} x2={12} y2={12} />
      <line x1={12} y1={4} x2={4} y2={12} />
    </SvgGlyph>
  );
}

export function PlusIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={8} y1={3} x2={8} y2={13} />
      <line x1={3} y1={8} x2={13} y2={8} />
    </SvgGlyph>
  );
}

export function TrashIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M3 4.5h10" />
      <path d="M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5" />
      <path d="M4.5 4.5l.6 8.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.5" />
    </SvgGlyph>
  );
}

export function CheckIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M3 8.5l3.2 3.2L13 4.5" />
    </SvgGlyph>
  );
}

export function CopyIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <rect x={5.5} y={5.5} width={8} height={8} rx={1.2} />
      <path d="M10.5 5.5V3.7a1.2 1.2 0 0 0-1.2-1.2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8" />
    </SvgGlyph>
  );
}

export function ArrowLeftIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={12.5} y1={8} x2={3.5} y2={8} />
      <path d="M7 4.5L3.5 8 7 11.5" />
    </SvgGlyph>
  );
}

export function ArrowRightIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={3.5} y1={8} x2={12.5} y2={8} />
      <path d="M9 4.5L12.5 8 9 11.5" />
    </SvgGlyph>
  );
}

export function ArrowUpIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={8} y1={12.5} x2={8} y2={3.5} />
      <path d="M4.5 7L8 3.5 11.5 7" />
    </SvgGlyph>
  );
}

export function ArrowDownIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={8} y1={3.5} x2={8} y2={12.5} />
      <path d="M4.5 9L8 12.5 11.5 9" />
    </SvgGlyph>
  );
}

export function ZoomInIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <circle cx={7} cy={7} r={4.5} />
      <line x1={10.5} y1={10.5} x2={13.5} y2={13.5} />
      <line x1={7} y1={5} x2={7} y2={9} />
      <line x1={5} y1={7} x2={9} y2={7} />
    </SvgGlyph>
  );
}

export function ZoomOutIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <circle cx={7} cy={7} r={4.5} />
      <line x1={10.5} y1={10.5} x2={13.5} y2={13.5} />
      <line x1={5} y1={7} x2={9} y2={7} />
    </SvgGlyph>
  );
}

export function GlobeIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <circle cx={8} cy={8} r={5.5} />
      <ellipse cx={8} cy={8} rx={2.5} ry={5.5} />
      <line x1={2.5} y1={8} x2={13.5} y2={8} />
    </SvgGlyph>
  );
}

export function JumpLinkIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <path d="M6.5 3.5h6v6" />
      <line x1={12.5} y1={3.5} x2={4.5} y2={11.5} />
    </SvgGlyph>
  );
}

export function StateViewIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <circle cx={8} cy={8} r={5.2} />
      <circle cx={8} cy={8} r={2} fill="currentColor" stroke="none" />
    </SvgGlyph>
  );
}

export function SequenceViewIcon(props: GlyphIconProps): ReactElement {
  return (
    <SvgGlyph {...props}>
      <line x1={4.5} y1={2.5} x2={4.5} y2={13.5} />
      <line x1={11.5} y1={2.5} x2={11.5} y2={13.5} />
      <path d="M4.5 6h6.5M9 4.5L11 6 9 7.5" />
      <path d="M11.5 10H5M7 8.5L5 10l2 1.5" />
    </SvgGlyph>
  );
}
