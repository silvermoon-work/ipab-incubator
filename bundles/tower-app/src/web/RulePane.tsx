import { useEffect, useState } from "react";
import {
  CONSENSUS_LEVEL_LABEL,
  DELIVERABLE_TYPE_LABEL,
  type BlueprintChange,
  type BlueprintLayer,
  type ConsensusLevel,
  type DeliverableType,
} from "../shared/model.js";

export interface RulePaneProps {
  readonly layer: BlueprintLayer;
  readonly layerIndex: number;
  readonly totalLayers: number;
  readonly lastBlueprintChange?: BlueprintChange;
  readonly disabled: boolean;
  readonly onSaveLayer: (
    next: BlueprintLayer,
    summary: string,
  ) => Promise<void>;
}

const DELIVERABLE_TYPES: readonly DeliverableType[] = [
  "markdown",
  "slides",
  "json",
  "text",
];
const CONSENSUS_LEVELS: readonly ConsensusLevel[] = [
  "supervisor",
  "director",
  "stakeholder",
];

export function RulePane({
  layer,
  layerIndex,
  totalLayers,
  lastBlueprintChange,
  disabled,
  onSaveLayer,
}: RulePaneProps) {
  const [name, setName] = useState(layer.name);
  const [deliverableType, setDeliverableType] = useState<DeliverableType>(
    layer.deliverableType,
  );
  const [consensusLevel, setConsensusLevel] = useState<ConsensusLevel>(
    layer.consensusLevel,
  );
  const [prompt, setPrompt] = useState(layer.prompt);

  useEffect(() => {
    setName(layer.name);
    setDeliverableType(layer.deliverableType);
    setConsensusLevel(layer.consensusLevel);
    setPrompt(layer.prompt);
  }, [layer]);

  const dirty =
    name.trim() !== layer.name ||
    deliverableType !== layer.deliverableType ||
    consensusLevel !== layer.consensusLevel ||
    prompt !== layer.prompt;

  return (
    <form
      className="rule-pane"
      onSubmit={(event) => {
        event.preventDefault();
        const changes: string[] = [];
        if (name.trim() !== layer.name) changes.push("层名");
        if (deliverableType !== layer.deliverableType)
          changes.push("交付物类型");
        if (consensusLevel !== layer.consensusLevel) changes.push("共识水位");
        if (prompt !== layer.prompt) changes.push("Prompt");
        const summary =
          changes.length > 0
            ? `更新 L${layerIndex + 1} (${layer.id})：${changes.join("、")}`
            : `保存 L${layerIndex + 1} 规则`;
        void onSaveLayer(
          {
            id: layer.id,
            name: name.trim() || layer.name,
            deliverableType,
            consensusLevel,
            prompt,
          },
          summary,
        );
      }}
    >
      <div className="rule-intro">
        <div>
          <p className="eyebrow">
            L{layerIndex + 1} / {totalLayers} · 规则面（Blueprint）
          </p>
          <h2>{layer.name}</h2>
          <p className="muted">
            修改 Prompt 会触发本层共识重估；修改 Type
            会重新校验类型合规；调高水位无需重做内容，仅需补确认。
          </p>
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={disabled || !dirty}
        >
          应用规则变更
        </button>
      </div>

      {lastBlueprintChange ? (
        <div className="callout callout-info">
          <strong>
            最近蓝图变更（
            {lastBlueprintChange.actor === "supervisor_authorized"
              ? "Supervisor 经授权代改"
              : "Director 修改"}
            ）
          </strong>
          <p>{lastBlueprintChange.summary}</p>
        </div>
      ) : null}

      <div className="rule-grid">
        <label className="field">
          <span>层名称</span>
          <input
            value={name}
            disabled={disabled}
            required
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>

        <label className="field">
          <span>层标识（固定）</span>
          <input value={layer.id} disabled readOnly />
        </label>

        <label className="field">
          <span>交付物类型（Type）</span>
          <select
            value={deliverableType}
            disabled={disabled}
            onChange={(event) => {
              setDeliverableType(event.target.value as DeliverableType);
            }}
          >
            {DELIVERABLE_TYPES.map((item) => (
              <option key={item} value={item}>
                {DELIVERABLE_TYPE_LABEL[item]}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>目标共识水位（向下闭合）</span>
          <select
            value={consensusLevel}
            disabled={disabled}
            onChange={(event) => {
              setConsensusLevel(event.target.value as ConsensusLevel);
            }}
          >
            {CONSENSUS_LEVELS.map((item) => (
              <option key={item} value={item}>
                {CONSENSUS_LEVEL_LABEL[item]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="field">
        <span>本层 Prompt / Instructions（Supervisor 守塔执行依据）</span>
        <textarea
          rows={12}
          value={prompt}
          disabled={disabled}
          required
          onChange={(event) => {
            setPrompt(event.target.value);
          }}
        />
      </label>
    </form>
  );
}
