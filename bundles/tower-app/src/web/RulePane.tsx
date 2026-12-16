import { useEffect, useState } from "react";
import {
  CONSENSUS_LEVEL_LABEL,
  type BlueprintChange,
  type BlueprintLayer,
  type ConsensusLevel,
} from "../shared/model.js";

export interface RulePaneProps {
  readonly layer: BlueprintLayer;
  readonly layerIndex: number;
  readonly totalLayers: number;
  readonly inlineAppCid?: string;
  readonly lastBlueprintChange?: BlueprintChange;
  readonly disabled: boolean;
  readonly onSaveLayer: (
    next: BlueprintLayer,
    summary: string,
  ) => Promise<void>;
}

const CONSENSUS_LEVELS: readonly ConsensusLevel[] = [
  "supervisor",
  "director",
  "stakeholder",
];

export function RulePane({
  layer,
  layerIndex,
  totalLayers,
  inlineAppCid,
  lastBlueprintChange,
  disabled,
  onSaveLayer,
}: RulePaneProps) {
  const [name, setName] = useState(layer.name);
  const [typeLabel, setTypeLabel] = useState(layer.typeLabel);
  const [expectedSchemaCid, setExpectedSchemaCid] = useState(
    layer.expectedSchemaCid ?? "",
  );
  const [consensusLevel, setConsensusLevel] = useState<ConsensusLevel>(
    layer.consensusLevel,
  );
  const [prompt, setPrompt] = useState(layer.prompt);
  const [embedAppCid, setEmbedAppCid] = useState(layer.embed?.appCid ?? "");
  const [embedViewUri, setEmbedViewUri] = useState(layer.embed?.viewUri ?? "");
  const [embedDefaultReadOnly, setEmbedDefaultReadOnly] = useState(
    layer.embed?.defaultReadOnly ?? false,
  );

  useEffect(() => {
    setName(layer.name);
    setTypeLabel(layer.typeLabel);
    setExpectedSchemaCid(layer.expectedSchemaCid ?? "");
    setConsensusLevel(layer.consensusLevel);
    setPrompt(layer.prompt);
    setEmbedAppCid(layer.embed?.appCid ?? "");
    setEmbedViewUri(layer.embed?.viewUri ?? "");
    setEmbedDefaultReadOnly(layer.embed?.defaultReadOnly ?? false);
  }, [layer]);

  const normalizedSchemaCid = expectedSchemaCid.trim() || null;
  const normalizedAppCid = embedAppCid.trim() || undefined;
  const normalizedViewUri = embedViewUri.trim() || undefined;

  const dirty =
    name.trim() !== layer.name ||
    typeLabel.trim() !== layer.typeLabel ||
    normalizedSchemaCid !== layer.expectedSchemaCid ||
    consensusLevel !== layer.consensusLevel ||
    prompt !== layer.prompt ||
    normalizedAppCid !== layer.embed?.appCid ||
    normalizedViewUri !== layer.embed?.viewUri ||
    embedDefaultReadOnly !== (layer.embed?.defaultReadOnly ?? false);

  return (
    <form
      className="rule-pane"
      onSubmit={(event) => {
        event.preventDefault();
        const changes: string[] = [];
        if (name.trim() !== layer.name) changes.push("层名");
        if (typeLabel.trim() !== layer.typeLabel) changes.push("类型标签");
        if (normalizedSchemaCid !== layer.expectedSchemaCid)
          changes.push("期望 Schema CID");
        if (consensusLevel !== layer.consensusLevel) changes.push("共识水位");
        if (prompt !== layer.prompt) changes.push("Prompt");
        if (
          normalizedAppCid !== layer.embed?.appCid ||
          normalizedViewUri !== layer.embed?.viewUri ||
          embedDefaultReadOnly !== (layer.embed?.defaultReadOnly ?? false)
        ) {
          changes.push("嵌入提示");
        }
        const summary =
          changes.length > 0
            ? `更新 L${String(layerIndex + 1)} (${layer.id})：${changes.join("、")}`
            : `保存 L${String(layerIndex + 1)} 规则`;
        const hasEmbed =
          normalizedAppCid !== undefined ||
          normalizedViewUri !== undefined ||
          embedDefaultReadOnly;
        void onSaveLayer(
          {
            id: layer.id,
            name: name.trim() || layer.name,
            typeLabel: typeLabel.trim() || layer.typeLabel,
            expectedSchemaCid: normalizedSchemaCid,
            consensusLevel,
            prompt,
            ...(hasEmbed
              ? {
                  embed: {
                    ...(normalizedAppCid ? { appCid: normalizedAppCid } : {}),
                    ...(normalizedViewUri
                      ? { viewUri: normalizedViewUri }
                      : {}),
                    ...(embedDefaultReadOnly ? { defaultReadOnly: true } : {}),
                  },
                }
              : {}),
          },
          summary,
        );
      }}
    >
      <div className="rule-intro">
        <div>
          <p className="eyebrow">
            L{layerIndex + 1} / {totalLayers} · 规则面（Blueprint v2）
          </p>
          <h2>{layer.name}</h2>
          <p className="muted">
            修改 Prompt 或期望 Schema CID 会触发共识重估；修改层名、展示标签或
            embed 提示绝不破坏既有共识；期望 Schema CID 留空表示开放探索层。
          </p>
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={disabled || !dirty}
        >
          保存规则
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
          <span>期望精确 Schema CID（留空 = 开放探索层）</span>
          <input
            value={expectedSchemaCid}
            disabled={disabled}
            placeholder="bafyrei...（留空允许任意合法 Content Bundle）"
            onChange={(event) => {
              setExpectedSchemaCid(event.target.value);
            }}
          />
        </label>

        <label className="field">
          <span>类型展示标签（typeLabel，仅用于展示）</span>
          <input
            value={typeLabel}
            disabled={disabled}
            required
            onChange={(event) => {
              setTypeLabel(event.target.value);
            }}
          />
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

        <label className="field">
          <span>
            外部 App CID 覆盖（
            {inlineAppCid
              ? `当前已内联 blueprint/apps/${layer.id}`
              : "未内联时生效"}
            ）
          </span>
          <input
            value={embedAppCid}
            disabled={disabled}
            placeholder="可选 bafy...（留空走内联或 Swarm 默认绑定）"
            onChange={(event) => {
              setEmbedAppCid(event.target.value);
            }}
          />
        </label>

        <label className="field">
          <span>默认子视图 URI（embed.viewUri）</span>
          <input
            value={embedViewUri}
            disabled={disabled}
            placeholder="可选 ui://..."
            onChange={(event) => {
              setEmbedViewUri(event.target.value);
            }}
          />
        </label>

        <label className="field field-checkbox">
          <span>嵌入读写偏好</span>
          <div className="checkbox-row">
            <input
              type="checkbox"
              checked={embedDefaultReadOnly}
              disabled={disabled}
              onChange={(event) => {
                setEmbedDefaultReadOnly(event.target.checked);
              }}
            />
            <span>默认以只读模式打开嵌入式 App</span>
          </div>
        </label>
      </div>

      <label className="field">
        <span>本层 Prompt / Instructions（Supervisor 守塔执行依据）</span>
        <textarea
          rows={10}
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
