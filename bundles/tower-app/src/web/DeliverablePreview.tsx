import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  DELIVERABLE_TYPE_LABEL,
  validateDeliverableContent,
  type BlueprintLayer,
  type LayerDeliverable,
} from "../shared/model.js";
import { SlidesPreview } from "./SlidesPreview.js";

export interface DeliverablePreviewProps {
  readonly layer: BlueprintLayer;
  readonly deliverable?: LayerDeliverable;
  readonly slideIndex: number;
  readonly onSlideChange: (index: number) => void;
  readonly focusMode: boolean;
  readonly disabled: boolean;
  readonly onSaveDeliverable: (input: {
    title: string;
    content: string;
  }) => Promise<void>;
}

const SLIDES_TEMPLATE = JSON.stringify(
  {
    title: "新 Slides 演示文稿",
    theme: "ivory",
    slides: [
      {
        id: "s1",
        layout: "cover",
        kicker: "DRAFT",
        title: "在这里输入封面标题",
        subtitle: "副标题或核心主张",
        notes: "开场备注",
      },
    ],
  },
  null,
  2,
);

export function DeliverablePreview({
  layer,
  deliverable,
  slideIndex,
  onSlideChange,
  focusMode,
  disabled,
  onSaveDeliverable,
}: DeliverablePreviewProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");

  useEffect(() => {
    setEditing(false);
    setDraftTitle(deliverable?.title ?? layer.name);
    setDraftContent(
      deliverable?.content ??
        (layer.deliverableType === "slides" ? SLIDES_TEMPLATE : ""),
    );
  }, [layer.id, layer.name, layer.deliverableType, deliverable]);

  const startEditing = () => {
    setDraftTitle(deliverable?.title ?? layer.name);
    setDraftContent(
      deliverable?.content ??
        (layer.deliverableType === "slides"
          ? SLIDES_TEMPLATE
          : layer.deliverableType === "json"
            ? "{}\n"
            : ""),
    );
    setEditing(true);
  };

  if (editing) {
    return (
      <form
        className="deliverable-editor"
        onSubmit={(event) => {
          event.preventDefault();
          void onSaveDeliverable({
            title: draftTitle.trim() || layer.name,
            content: draftContent,
          }).then(() => {
            setEditing(false);
          });
        }}
      >
        <div className="editor-header">
          <strong>
            编辑本层交付物（{DELIVERABLE_TYPE_LABEL[layer.deliverableType]}）
          </strong>
          <div className="inline-actions">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={disabled}
              onClick={() => {
                setEditing(false);
              }}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={disabled}
            >
              保存交付物并归约
            </button>
          </div>
        </div>
        <label className="field">
          <span>交付物标题</span>
          <input
            value={draftTitle}
            disabled={disabled}
            onChange={(event) => {
              setDraftTitle(event.target.value);
            }}
          />
        </label>
        <label className="field">
          <span>
            交付物内容
            {layer.deliverableType === "slides" ? "（SlidesDeck JSON）" : ""}
          </span>
          <textarea
            className="code-textarea"
            rows={16}
            value={draftContent}
            disabled={disabled}
            onChange={(event) => {
              setDraftContent(event.target.value);
            }}
          />
        </label>
      </form>
    );
  }

  if (!deliverable || !deliverable.content.trim()) {
    return (
      <div className="empty-deliverable">
        <h3>本层尚未生成交付物</h3>
        <p className="muted">
          你可以让 Supervisor
          依据本层规则和下层共识生成内容，或手动填入初始输入。
        </p>
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled}
          onClick={startEditing}
        >
          手动填入内容
        </button>
      </div>
    );
  }

  const validation = validateDeliverableContent(
    deliverable,
    layer.deliverableType,
  );

  return (
    <div className="deliverable-body">
      {!focusMode ? (
        <div className="deliverable-subheader">
          <div>
            <strong>{deliverable.title}</strong>
            <span className="muted">
              {" "}
              · 类型：{DELIVERABLE_TYPE_LABEL[deliverable.deliverableType]} ·
              更新者：{deliverable.updatedBy}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={disabled}
            onClick={startEditing}
          >
            编辑内容
          </button>
        </div>
      ) : null}

      {!validation.valid ? (
        <div className="callout callout-danger">
          <strong>交付物与蓝图类型不合规</strong>
          <p>{validation.error}</p>
          <pre className="raw-preview">{deliverable.content}</pre>
        </div>
      ) : layer.deliverableType === "slides" && validation.parsedSlides ? (
        <SlidesPreview
          deck={validation.parsedSlides}
          slideIndex={slideIndex}
          onSlideChange={onSlideChange}
          focusMode={focusMode}
        />
      ) : layer.deliverableType === "markdown" ? (
        <div className={`markdown-preview${focusMode ? " is-focused" : ""}`}>
          <Markdown remarkPlugins={[remarkGfm]}>{deliverable.content}</Markdown>
        </div>
      ) : layer.deliverableType === "json" ? (
        <pre className="raw-preview">
          {JSON.stringify(JSON.parse(deliverable.content), null, 2)}
        </pre>
      ) : (
        <pre className="raw-preview">{deliverable.content}</pre>
      )}
    </div>
  );
}
