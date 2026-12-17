import { useEffect, useMemo, useRef, useState } from "react";
import {
  CONSENSUS_LEVEL_HINT,
  CONSENSUS_LEVEL_LABEL,
  CONSENSUS_LEVEL_SHORT,
  createEmptyLayer,
  LAYER_ID_PATTERN,
  MAX_BLUEPRINT_LAYERS,
  MIN_BLUEPRINT_LAYERS,
  type BlueprintLayer,
  type ConsensusLevel,
  type TowerBlueprint,
} from "../shared/model.js";
import type {
  BlueprintClient,
  BlueprintHostState,
  BlueprintSnapshot,
} from "./api.js";

export interface BlueprintEditorProps {
  readonly client: BlueprintClient;
}

interface DraftLayerRow {
  readonly key: string;
  readonly isExisting: boolean;
  readonly id: string;
  readonly name: string;
  readonly expectedSchemaCid: string;
  readonly typeLabel: string;
  readonly prompt: string;
  readonly consensusLevel: ConsensusLevel;
  readonly embedAppCid: string;
  readonly embedViewUri: string;
  readonly embedDefaultReadOnly: boolean;
}

interface BlueprintDraft {
  readonly title: string;
  readonly description: string;
  readonly rows: readonly DraftLayerRow[];
}

export interface LayerFieldErrors {
  readonly id?: string;
  readonly name?: string;
  readonly typeLabel?: string;
  readonly prompt?: string;
}

export interface DraftValidationResult {
  readonly titleError?: string;
  readonly descriptionError?: string;
  readonly layerErrors: Readonly<Record<string, LayerFieldErrors>>;
  readonly hasErrors: boolean;
}

function rowFromLayer(
  layer: BlueprintLayer,
  key: string,
  isExisting: boolean,
): DraftLayerRow {
  return {
    key,
    isExisting,
    id: layer.id,
    name: layer.name,
    expectedSchemaCid: layer.expectedSchemaCid ?? "",
    typeLabel: layer.typeLabel,
    prompt: layer.prompt,
    consensusLevel: layer.consensusLevel,
    embedAppCid: layer.embed?.appCid ?? "",
    embedViewUri: layer.embed?.viewUri ?? "",
    embedDefaultReadOnly: layer.embed?.defaultReadOnly ?? false,
  };
}

function draftFromBlueprint(blueprint: TowerBlueprint): BlueprintDraft {
  return {
    title: blueprint.title,
    description: blueprint.description ?? "",
    rows: blueprint.layers.map((layer) =>
      rowFromLayer(layer, `existing:${layer.id}`, true),
    ),
  };
}

function rowToLayer(row: DraftLayerRow): BlueprintLayer {
  const schemaCid = row.expectedSchemaCid.trim();
  const appCid = row.embedAppCid.trim();
  const viewUri = row.embedViewUri.trim();
  const hasEmbed =
    appCid.length > 0 || viewUri.length > 0 || row.embedDefaultReadOnly;

  return {
    id: row.id.trim(),
    name: row.name.trim(),
    expectedSchemaCid: schemaCid.length > 0 ? schemaCid : null,
    typeLabel: row.typeLabel.trim(),
    prompt: row.prompt,
    consensusLevel: row.consensusLevel,
    ...(hasEmbed
      ? {
          embed: {
            ...(appCid.length > 0 ? { appCid } : {}),
            ...(viewUri.length > 0 ? { viewUri } : {}),
            ...(row.embedDefaultReadOnly ? { defaultReadOnly: true } : {}),
          },
        }
      : {}),
  };
}

function draftToBlueprint(draft: BlueprintDraft): TowerBlueprint {
  const description = draft.description;
  return {
    kind: "tower-blueprint",
    version: 1,
    title: draft.title.trim(),
    ...(description.length > 0 ? { description } : {}),
    layers: draft.rows.map(rowToLayer),
  };
}

function comparableDraftString(draft: BlueprintDraft): string {
  return JSON.stringify({
    title: draft.title.trim(),
    description: draft.description,
    layers: draft.rows.map((row) => ({
      id: row.id.trim(),
      name: row.name.trim(),
      expectedSchemaCid: row.expectedSchemaCid.trim() || null,
      typeLabel: row.typeLabel.trim(),
      prompt: row.prompt,
      consensusLevel: row.consensusLevel,
      embedAppCid: row.embedAppCid.trim(),
      embedViewUri: row.embedViewUri.trim(),
      embedDefaultReadOnly: row.embedDefaultReadOnly,
    })),
  });
}

function validateBlueprintDraft(draft: BlueprintDraft): DraftValidationResult {
  let titleError: string | undefined;
  let descriptionError: string | undefined;
  const trimmedTitle = draft.title.trim();
  if (trimmedTitle.length === 0) {
    titleError = "蓝图标题不能为空";
  } else if (trimmedTitle.length > 200) {
    titleError = "蓝图标题不能超过 200 字符";
  }
  if (draft.description.length > 2000) {
    descriptionError = "蓝图说明不能超过 2000 字符";
  }

  const idCounts = new Map<string, number>();
  for (const row of draft.rows) {
    const cleanId = row.id.trim();
    idCounts.set(cleanId, (idCounts.get(cleanId) ?? 0) + 1);
  }

  const layerErrors: Record<string, LayerFieldErrors> = {};
  let hasErrors = Boolean(titleError || descriptionError);

  for (const row of draft.rows) {
    const cleanId = row.id.trim();
    const cleanName = row.name.trim();
    const cleanType = row.typeLabel.trim();

    let idErr: string | undefined;
    if (!LAYER_ID_PATTERN.test(cleanId)) {
      idErr = "仅允许小写字母、数字、-、_，且以字母或数字开头";
    } else if ((idCounts.get(cleanId) ?? 0) > 1) {
      idErr = "层 ID 与其他层重复";
    }

    let nameErr: string | undefined;
    if (cleanName.length === 0) {
      nameErr = "层名称不能为空";
    } else if (cleanName.length > 120) {
      nameErr = "层名称不能超过 120 字符";
    }

    let typeErr: string | undefined;
    if (cleanType.length === 0) {
      typeErr = "类型标签不能为空";
    } else if (cleanType.length > 120) {
      typeErr = "类型标签不能超过 120 字符";
    }

    let promptErr: string | undefined;
    if (row.prompt.trim().length === 0) {
      promptErr = "层 Prompt 不能为空";
    } else if (row.prompt.length > 12000) {
      promptErr = "层 Prompt 不能超过 12000 字符";
    }

    if (idErr || nameErr || typeErr || promptErr) {
      layerErrors[row.key] = {
        ...(idErr ? { id: idErr } : {}),
        ...(nameErr ? { name: nameErr } : {}),
        ...(typeErr ? { typeLabel: typeErr } : {}),
        ...(promptErr ? { prompt: promptErr } : {}),
      };
      hasErrors = true;
    }
  }

  return {
    ...(titleError ? { titleError } : {}),
    ...(descriptionError ? { descriptionError } : {}),
    layerErrors,
    hasErrors,
  };
}

export function BlueprintEditor({ client }: BlueprintEditorProps) {
  const [snapshot, setSnapshot] = useState<BlueprintSnapshot>(
    () => client.initial,
  );
  const [host, setHost] = useState<BlueprintHostState>(
    () => client.initialHost,
  );
  const [draft, setDraft] = useState<BlueprintDraft>(() =>
    draftFromBlueprint(client.initial.blueprint),
  );
  const [selectedKey, setSelectedKey] = useState<string>(
    () => `existing:${client.initial.blueprint.layers[0]!.id}`,
  );
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const nextNewKeyRef = useRef(1);
  const pendingFocusKeyRef = useRef<string | null>(null);
  const layerNameInputRef = useRef<HTMLInputElement | null>(null);
  const lastRemoteHashRef = useRef<string>(client.initial.hash);
  const isLocalDirtyRef = useRef<boolean>(false);

  const baselineComparable = useMemo(
    () => comparableDraftString(draftFromBlueprint(snapshot.blueprint)),
    [snapshot.blueprint],
  );
  const isLocalDirty = useMemo(
    () => comparableDraftString(draft) !== baselineComparable,
    [draft, baselineComparable],
  );
  isLocalDirtyRef.current = isLocalDirty;

  const isDirty = isLocalDirty || snapshot.meta.dirty;
  const effectiveReadOnly =
    snapshot.meta.readOnly || snapshot.meta.status !== "open" || host.readOnly;
  const validation = useMemo(() => validateBlueprintDraft(draft), [draft]);

  const selectedIndex = useMemo(() => {
    const found = draft.rows.findIndex((row) => row.key === selectedKey);
    return found >= 0 ? found : 0;
  }, [draft.rows, selectedKey]);
  const selectedRow = draft.rows[selectedIndex]!;
  const selectedLayerErrors = validation.layerErrors[selectedRow.key];

  useEffect(() => {
    setSnapshot(client.initial);
    setHost(client.initialHost);
    lastRemoteHashRef.current = client.initial.hash;
    const syncedInitial = draftFromBlueprint(client.initial.blueprint);
    setDraft(syncedInitial);
    setSelectedKey(syncedInitial.rows[0]!.key);

    const unsubSession = client.subscribe((next) => {
      setSnapshot(next);
      if (next.hash !== lastRemoteHashRef.current) {
        lastRemoteHashRef.current = next.hash;
        if (!isLocalDirtyRef.current) {
          const synced = draftFromBlueprint(next.blueprint);
          setDraft(synced);
          setSelectedKey((prev) =>
            synced.rows.some((row) => row.key === prev)
              ? prev
              : synced.rows[0]!.key,
          );
        }
      }
    });
    const unsubHost = client.subscribeHost((nextHost) => {
      setHost(nextHost);
    });
    return () => {
      unsubSession();
      unsubHost();
    };
  }, [client]);

  useEffect(() => {
    if (
      pendingFocusKeyRef.current &&
      selectedRow.key === pendingFocusKeyRef.current
    ) {
      pendingFocusKeyRef.current = null;
      layerNameInputRef.current?.focus();
    }
  }, [selectedRow.key]);

  useEffect(() => {
    client.publishModelContext({
      title: draft.title,
      selectedLayerId: selectedRow.id.trim() || null,
      layerCount: draft.rows.length,
      dirty: isDirty,
    });
  }, [client, draft.title, selectedRow.id, draft.rows.length, isDirty]);

  const updateSelectedRow = (patch: Partial<DraftLayerRow>) => {
    if (effectiveReadOnly) return;
    setSaveMessage(null);
    setSaveError(null);
    setDraft((prev) => ({
      ...prev,
      rows: prev.rows.map((row) =>
        row.key === selectedRow.key ? { ...row, ...patch } : row,
      ),
    }));
  };

  const handleAddLayer = () => {
    if (effectiveReadOnly || draft.rows.length >= MAX_BLUEPRINT_LAYERS) return;
    setSaveMessage(null);
    setSaveError(null);
    const existingIds = draft.rows.map((row) => row.id.trim());
    const created = createEmptyLayer(existingIds, draft.rows.length + 1);
    const newKey = `new:${String(nextNewKeyRef.current++)}`;
    const newRow = rowFromLayer(created, newKey, false);
    pendingFocusKeyRef.current = newKey;
    setDraft((prev) => ({
      ...prev,
      rows: [...prev.rows, newRow],
    }));
    setSelectedKey(newKey);
  };

  const handleMoveLayer = (index: number, delta: -1 | 1) => {
    if (effectiveReadOnly) return;
    const target = index + delta;
    if (target < 0 || target >= draft.rows.length) return;
    setSaveMessage(null);
    setSaveError(null);
    setDraft((prev) => {
      const nextRows = [...prev.rows];
      const current = nextRows[index]!;
      nextRows[index] = nextRows[target]!;
      nextRows[target] = current;
      return { ...prev, rows: nextRows };
    });
  };

  const handleDeleteLayer = (index: number) => {
    if (effectiveReadOnly || draft.rows.length <= MIN_BLUEPRINT_LAYERS) return;
    setSaveMessage(null);
    setSaveError(null);
    const removed = draft.rows[index]!;
    const remaining = draft.rows.filter((_, idx) => idx !== index);
    setDraft((prev) => ({
      ...prev,
      rows: remaining,
    }));
    if (removed.key === selectedRow.key) {
      const fallback = remaining[Math.min(index, remaining.length - 1)]!;
      setSelectedKey(fallback.key);
    }
  };

  const handleSave = async () => {
    if (effectiveReadOnly || saving || !isDirty || validation.hasErrors) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    const activeLayerId = selectedRow.id.trim();
    try {
      let latest = snapshot;
      if (isLocalDirty) {
        const nextBlueprint = draftToBlueprint(draft);
        latest = await client.updateBlueprint({
          expectedModelHash: snapshot.hash,
          title: nextBlueprint.title,
          description: nextBlueprint.description ?? "",
          layers: nextBlueprint.layers,
        });
        lastRemoteHashRef.current = latest.hash;
        setSnapshot(latest);
      }
      const saveResult = await client.save();
      if (saveResult.status === "conflict") {
        setSaveError(
          `保存冲突：远端版本已更新（${saveResult.remoteCid ?? "未知"}）`,
        );
        return;
      }
      const synced = draftFromBlueprint(latest.blueprint);
      setDraft(synced);
      const nextSelected =
        synced.rows.find((row) => row.id === activeLayerId) ?? synced.rows[0]!;
      setSelectedKey(nextSelected.key);
      setSaveMessage("已保存");
    } catch (error: unknown) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    void client.closeSession();
  };

  const canSave =
    !effectiveReadOnly && !saving && isDirty && !validation.hasErrors;
  const schemaIsOpen = selectedRow.expectedSchemaCid.trim().length === 0;

  return (
    <div
      className="bp-shell"
      data-readonly={effectiveReadOnly ? "true" : "false"}
    >
      <header className="bp-topbar">
        <div className="bp-topbar-left">
          <input
            type="text"
            className={`bp-title-input${validation.titleError ? " is-invalid" : ""}`}
            aria-label="蓝图标题"
            placeholder="蓝图标题"
            value={draft.title}
            disabled={effectiveReadOnly}
            onChange={(event) => {
              setSaveMessage(null);
              setSaveError(null);
              setDraft((prev) => ({ ...prev, title: event.target.value }));
            }}
          />
          <span className="bp-badge bp-badge-count" data-testid="layer-count">
            {draft.rows.length} 层
          </span>
          {effectiveReadOnly && (
            <span
              className="bp-badge bp-badge-readonly"
              data-testid="readonly-badge"
            >
              只读
            </span>
          )}
          {validation.titleError && (
            <span className="bp-inline-error" role="alert">
              {validation.titleError}
            </span>
          )}
        </div>
        <div className="bp-topbar-right">
          {saveMessage && (
            <span className="bp-save-status bp-save-ok" role="status">
              {saveMessage}
            </span>
          )}
          {saveError && (
            <span className="bp-save-status bp-save-error" role="alert">
              {saveError}
            </span>
          )}
          <button
            type="button"
            className={`bp-btn bp-btn-ghost${descriptionOpen ? " is-active" : ""}`}
            aria-expanded={descriptionOpen}
            onClick={() => {
              setDescriptionOpen((prev) => !prev);
            }}
          >
            说明
          </button>
          <button
            type="button"
            className={`bp-btn bp-btn-save${canSave ? " is-dirty" : ""}`}
            disabled={!canSave}
            onClick={() => {
              void handleSave();
            }}
          >
            {saving ? "保存中…" : "保存"}
          </button>
          {!host.embedded && (
            <button
              type="button"
              className="bp-btn bp-btn-ghost"
              onClick={handleClose}
            >
              关闭
            </button>
          )}
        </div>
      </header>

      {descriptionOpen && (
        <section className="bp-description-drawer" aria-label="蓝图说明">
          <label className="bp-field-label" htmlFor="bp-description-input">
            蓝图说明
          </label>
          <textarea
            id="bp-description-input"
            className={`bp-textarea bp-description-textarea${validation.descriptionError ? " is-invalid" : ""}`}
            rows={2}
            placeholder="补充该蓝图适用的项目场景与协作说明（选填）"
            value={draft.description}
            disabled={effectiveReadOnly}
            onChange={(event) => {
              setSaveMessage(null);
              setSaveError(null);
              setDraft((prev) => ({
                ...prev,
                description: event.target.value,
              }));
            }}
          />
          {validation.descriptionError && (
            <span className="bp-field-error" role="alert">
              {validation.descriptionError}
            </span>
          )}
        </section>
      )}

      <div className="bp-workspace">
        <aside className="bp-sidebar" aria-label="层序列表">
          <div className="bp-sidebar-header">
            <h2 className="bp-sidebar-title">层序</h2>
            <button
              type="button"
              className="bp-btn bp-btn-add"
              disabled={
                effectiveReadOnly || draft.rows.length >= MAX_BLUEPRINT_LAYERS
              }
              onClick={handleAddLayer}
            >
              + 新增层
            </button>
          </div>
          <ol className="bp-layer-list">
            {draft.rows.map((row, index) => {
              const isSelected = row.key === selectedRow.key;
              const rowHasError = Boolean(validation.layerErrors[row.key]);
              return (
                <li
                  key={row.key}
                  className={`bp-layer-item${isSelected ? " is-selected" : ""}${rowHasError ? " has-error" : ""}`}
                >
                  <button
                    type="button"
                    className="bp-layer-select"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => {
                      setSelectedKey(row.key);
                    }}
                  >
                    <span className="bp-layer-index">L{index + 1}</span>
                    <span className="bp-layer-main">
                      <span className="bp-layer-name">
                        {row.name.trim() || "(未命名)"}
                      </span>
                      <span className="bp-layer-meta">
                        <span className="bp-layer-type">
                          {row.typeLabel.trim() || "未填类型"}
                        </span>
                        <span className="bp-layer-level">
                          {CONSENSUS_LEVEL_SHORT[row.consensusLevel]}
                        </span>
                      </span>
                    </span>
                  </button>
                  <div className="bp-layer-actions">
                    <button
                      type="button"
                      className="bp-icon-btn"
                      aria-label={`上移 L${String(index + 1)}`}
                      title="上移"
                      disabled={effectiveReadOnly || index === 0}
                      onClick={() => {
                        handleMoveLayer(index, -1);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="bp-icon-btn"
                      aria-label={`下移 L${String(index + 1)}`}
                      title="下移"
                      disabled={
                        effectiveReadOnly || index === draft.rows.length - 1
                      }
                      onClick={() => {
                        handleMoveLayer(index, 1);
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="bp-icon-btn bp-icon-btn-danger"
                      aria-label={`删除 L${String(index + 1)}`}
                      title="删除层"
                      disabled={
                        effectiveReadOnly ||
                        draft.rows.length <= MIN_BLUEPRINT_LAYERS
                      }
                      onClick={() => {
                        handleDeleteLayer(index);
                      }}
                    >
                      ×
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </aside>

        <main className="bp-editor-pane" aria-label="层规则编辑区">
          <div className="bp-editor-card">
            <div className="bp-editor-heading">
              <span className="bp-layer-index bp-layer-index-lg">
                L{selectedIndex + 1}
              </span>
              <h1 className="bp-editor-title">
                {selectedRow.name.trim() || "层规则配置"}
              </h1>
            </div>

            <div className="bp-form-grid">
              <div className="bp-field">
                <label className="bp-field-label" htmlFor="bp-layer-name">
                  层名称
                </label>
                <input
                  ref={layerNameInputRef}
                  id="bp-layer-name"
                  type="text"
                  className={`bp-input${selectedLayerErrors?.name ? " is-invalid" : ""}`}
                  value={selectedRow.name}
                  disabled={effectiveReadOnly}
                  onChange={(event) => {
                    updateSelectedRow({ name: event.target.value });
                  }}
                />
                {selectedLayerErrors?.name && (
                  <span className="bp-field-error" role="alert">
                    {selectedLayerErrors.name}
                  </span>
                )}
              </div>

              <div className="bp-field">
                <label className="bp-field-label" htmlFor="bp-layer-id">
                  层 ID
                </label>
                <input
                  id="bp-layer-id"
                  type="text"
                  className={`bp-input bp-mono${selectedLayerErrors?.id ? " is-invalid" : ""}`}
                  value={selectedRow.id}
                  disabled={effectiveReadOnly || selectedRow.isExisting}
                  readOnly={selectedRow.isExisting}
                  onChange={(event) => {
                    updateSelectedRow({ id: event.target.value });
                  }}
                />
                {selectedLayerErrors?.id ? (
                  <span className="bp-field-error" role="alert">
                    {selectedLayerErrors.id}
                  </span>
                ) : (
                  <span className="bp-field-hint">
                    {selectedRow.isExisting
                      ? "已有层 ID 已锁定，保护交付物档案血缘"
                      : "仅允许小写字母、数字、-、_，保存后锁定"}
                  </span>
                )}
              </div>

              <div className="bp-field">
                <label className="bp-field-label" htmlFor="bp-layer-type">
                  类型标签
                </label>
                <input
                  id="bp-layer-type"
                  type="text"
                  className={`bp-input${selectedLayerErrors?.typeLabel ? " is-invalid" : ""}`}
                  value={selectedRow.typeLabel}
                  disabled={effectiveReadOnly}
                  onChange={(event) => {
                    updateSelectedRow({ typeLabel: event.target.value });
                  }}
                />
                {selectedLayerErrors?.typeLabel ? (
                  <span className="bp-field-error" role="alert">
                    {selectedLayerErrors.typeLabel}
                  </span>
                ) : (
                  <span className="bp-field-hint">
                    仅作展示，修改不破坏既有共识
                  </span>
                )}
              </div>

              <div className="bp-field">
                <label className="bp-field-label" htmlFor="bp-layer-consensus">
                  共识水位
                </label>
                <select
                  id="bp-layer-consensus"
                  className="bp-select"
                  value={selectedRow.consensusLevel}
                  disabled={effectiveReadOnly}
                  onChange={(event) => {
                    updateSelectedRow({
                      consensusLevel: event.target.value as ConsensusLevel,
                    });
                  }}
                >
                  {(["supervisor", "director", "stakeholder"] as const).map(
                    (level) => (
                      <option key={level} value={level}>
                        {CONSENSUS_LEVEL_LABEL[level]}
                      </option>
                    ),
                  )}
                </select>
                <span className="bp-field-hint">
                  {CONSENSUS_LEVEL_HINT[selectedRow.consensusLevel]}
                </span>
              </div>
            </div>

            <div className="bp-field bp-field-full">
              <div className="bp-field-label-row">
                <label className="bp-field-label" htmlFor="bp-layer-schema">
                  期望 Schema CID
                </label>
                <span
                  className={`bp-pill ${schemaIsOpen ? "bp-pill-open" : "bp-pill-exact"}`}
                  data-testid="schema-mode-badge"
                >
                  {schemaIsOpen ? "开放层" : "精确匹配"}
                </span>
              </div>
              <input
                id="bp-layer-schema"
                type="text"
                className="bp-input bp-mono"
                placeholder="留空表示开放层（不限交付物 Schema CID）"
                value={selectedRow.expectedSchemaCid}
                disabled={effectiveReadOnly}
                onChange={(event) => {
                  updateSelectedRow({ expectedSchemaCid: event.target.value });
                }}
              />
              <span className="bp-field-hint">
                修改期望 Schema CID 将触发本层共识重估
              </span>
            </div>

            <div className="bp-embed-group">
              <button
                type="button"
                className="bp-embed-toggle"
                aria-expanded={embedOpen}
                onClick={() => {
                  setEmbedOpen((prev) => !prev);
                }}
              >
                <span>嵌入配置（可选）</span>
                <span className="bp-embed-chevron">
                  {embedOpen ? "收起" : "展开"}
                </span>
              </button>
              {embedOpen && (
                <div className="bp-embed-body">
                  <div className="bp-form-grid">
                    <div className="bp-field">
                      <label
                        className="bp-field-label"
                        htmlFor="bp-embed-app-cid"
                      >
                        外部 App CID 覆盖
                      </label>
                      <input
                        id="bp-embed-app-cid"
                        type="text"
                        className="bp-input bp-mono"
                        placeholder="留空优先使用内联 App 或 Swarm 默认"
                        value={selectedRow.embedAppCid}
                        disabled={effectiveReadOnly}
                        onChange={(event) => {
                          updateSelectedRow({
                            embedAppCid: event.target.value,
                          });
                        }}
                      />
                    </div>
                    <div className="bp-field">
                      <label
                        className="bp-field-label"
                        htmlFor="bp-embed-view-uri"
                      >
                        默认子视图 URI
                      </label>
                      <input
                        id="bp-embed-view-uri"
                        type="text"
                        className="bp-input bp-mono"
                        placeholder="例如 ui://ipab-open-note/editor"
                        value={selectedRow.embedViewUri}
                        disabled={effectiveReadOnly}
                        onChange={(event) => {
                          updateSelectedRow({
                            embedViewUri: event.target.value,
                          });
                        }}
                      />
                    </div>
                  </div>
                  <label className="bp-checkbox-row">
                    <input
                      id="bp-embed-readonly"
                      type="checkbox"
                      checked={selectedRow.embedDefaultReadOnly}
                      disabled={effectiveReadOnly}
                      onChange={(event) => {
                        updateSelectedRow({
                          embedDefaultReadOnly: event.target.checked,
                        });
                      }}
                    />
                    <span>嵌入时默认以只读模式打开</span>
                  </label>
                </div>
              )}
            </div>

            <div className="bp-field bp-field-full bp-field-prompt">
              <label className="bp-field-label" htmlFor="bp-layer-prompt">
                层 Prompt
              </label>
              <textarea
                id="bp-layer-prompt"
                className={`bp-textarea bp-prompt-textarea${selectedLayerErrors?.prompt ? " is-invalid" : ""}`}
                rows={10}
                value={selectedRow.prompt}
                disabled={effectiveReadOnly}
                onChange={(event) => {
                  updateSelectedRow({ prompt: event.target.value });
                }}
              />
              {selectedLayerErrors?.prompt ? (
                <span className="bp-field-error" role="alert">
                  {selectedLayerErrors.prompt}
                </span>
              ) : (
                <span className="bp-field-hint">
                  修改 Prompt 或期望 Schema 将触发本层共识重估
                </span>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
