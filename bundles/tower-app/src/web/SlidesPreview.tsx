import { useEffect, useState } from "react";
import type { SlideItem, SlidesDeck } from "../shared/model.js";

export interface SlidesPreviewProps {
  readonly deck: SlidesDeck;
  readonly slideIndex: number;
  readonly onSlideChange: (index: number) => void;
  readonly focusMode: boolean;
}

function SlideStage({
  slide,
  index,
  total,
  theme,
}: {
  readonly slide: SlideItem;
  readonly index: number;
  readonly total: number;
  readonly theme: NonNullable<SlidesDeck["theme"]>;
}) {
  return (
    <article
      className={`slide-stage slide-theme-${theme} slide-layout-${slide.layout}`}
      aria-label={`第 ${index + 1} 页：${slide.title}`}
    >
      <div className="slide-inner">
        {slide.kicker ? <p className="slide-kicker">{slide.kicker}</p> : null}
        <h2 className="slide-title">{slide.title}</h2>
        {slide.subtitle ? (
          <p className="slide-subtitle">{slide.subtitle}</p>
        ) : null}

        {slide.layout === "bullets" &&
        slide.bullets &&
        slide.bullets.length > 0 ? (
          <ul className="slide-bullets">
            {slide.bullets.map((point, idx) => (
              <li key={idx}>{point}</li>
            ))}
          </ul>
        ) : null}

        {slide.layout === "two-column" &&
        slide.columns &&
        slide.columns.length > 0 ? (
          <div className="slide-columns">
            {slide.columns.map((column, idx) => (
              <section key={idx} className="slide-column">
                <h3>{column.heading}</h3>
                <ul>
                  {column.points.map((point, pIdx) => (
                    <li key={pIdx}>{point}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : null}

        {slide.layout === "metrics" &&
        slide.metrics &&
        slide.metrics.length > 0 ? (
          <div className="slide-metrics">
            {slide.metrics.map((metric, idx) => (
              <div key={idx} className="slide-metric-card">
                <span className="slide-metric-label">{metric.label}</span>
                <strong className="slide-metric-value">{metric.value}</strong>
                {metric.note ? (
                  <p className="slide-metric-note">{metric.note}</p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {slide.layout === "quote" && slide.quote ? (
          <blockquote className="slide-quote">
            <p>“{slide.quote.text}”</p>
            {slide.quote.attribution ? (
              <footer>— {slide.quote.attribution}</footer>
            ) : null}
          </blockquote>
        ) : null}
      </div>
      <footer className="slide-footer">
        <span>{slide.id}</span>
        <span>
          {index + 1} / {total}
        </span>
      </footer>
    </article>
  );
}

export function SlidesPreview({
  deck,
  slideIndex,
  onSlideChange,
  focusMode,
}: SlidesPreviewProps) {
  const [showNotes, setShowNotes] = useState(true);
  const total = deck.slides.length;
  const safeIndex = Math.max(0, Math.min(slideIndex, total - 1));
  const current = deck.slides[safeIndex]!;
  const theme = deck.theme ?? "ivory";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowRight" || event.key === "PageDown") {
        if (safeIndex < total - 1) {
          event.preventDefault();
          onSlideChange(safeIndex + 1);
        }
      } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
        if (safeIndex > 0) {
          event.preventDefault();
          onSlideChange(safeIndex - 1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onSlideChange, safeIndex, total]);

  return (
    <div className={`slides-viewer${focusMode ? " is-focused" : ""}`}>
      <div className="slides-toolbar">
        <div className="slides-meta">
          <strong>{deck.title}</strong>
          <span className="muted">
            第 {safeIndex + 1} / {total} 页 · {current.layout}
          </span>
        </div>
        <div className="slides-nav">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={safeIndex <= 0}
            onClick={() => {
              onSlideChange(safeIndex - 1);
            }}
          >
            上一页
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={safeIndex >= total - 1}
            onClick={() => {
              onSlideChange(safeIndex + 1);
            }}
          >
            下一页
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setShowNotes((value) => !value);
            }}
          >
            {showNotes ? "隐藏演讲备注" : "显示演讲备注"}
          </button>
        </div>
      </div>

      <div className="slide-stage-wrap">
        <SlideStage
          slide={current}
          index={safeIndex}
          total={total}
          theme={theme}
        />
      </div>

      {showNotes && current.notes ? (
        <div className="slide-notes">
          <span className="slide-notes-label">
            演讲备注（Slide {safeIndex + 1}）
          </span>
          <p>{current.notes}</p>
        </div>
      ) : null}

      <div
        className="slides-filmstrip"
        role="tablist"
        aria-label="幻灯片页码导航"
      >
        {deck.slides.map((slide, idx) => (
          <button
            key={slide.id}
            type="button"
            role="tab"
            aria-selected={idx === safeIndex}
            className={`slide-thumb${idx === safeIndex ? " is-active" : ""}`}
            onClick={() => {
              onSlideChange(idx);
            }}
          >
            <span className="slide-thumb-num">
              {String(idx + 1).padStart(2, "0")}
            </span>
            <span className="slide-thumb-title">{slide.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
