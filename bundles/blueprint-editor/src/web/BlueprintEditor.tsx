import { useEffect, useLayoutEffect, useState } from "react";
import {
  CONSENSUS_LEVEL_HINT,
  CONSENSUS_LEVEL_LABEL,
} from "../shared/model.js";
import type { BlueprintClient } from "./api.js";

export interface BlueprintEditorProps {
  readonly client: BlueprintClient;
  readonly syncDom: () => void;
}

function target(locator: string, label: string, kind: string, excerpt: string) {
  return {
    "data-ipab-target": locator,
    "data-ipab-label": label,
    "data-ipab-kind": kind,
    "data-ipab-excerpt": excerpt,
    tabIndex: -1,
  };
}

export function BlueprintEditor({ client, syncDom }: BlueprintEditorProps) {
  const [snapshot, setSnapshot] = useState(() => client.initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { model: blueprint, meta } = snapshot;

  useEffect(() => client.subscribe(setSnapshot), [client]);
  useLayoutEffect(() => {
    syncDom();
  });

  return (
    <div className="bp-shell">
      <header className="bp-topbar">
        <h1
          {...target("blueprint/title", "蓝图标题", "field", blueprint.title)}
        >
          {blueprint.title}
        </h1>
        <span>只读 · 由 Agent 编辑和保存</span>
        <div className="bp-session" role="status" aria-label="会话状态">
          <span>revision: {meta.revision}</span>
          <span>dirty: {String(meta.dirty)}</span>
          <span>confirmedCid: {meta.confirmedCid}</span>
          <span>status: {meta.status}</span>
        </div>
      </header>
      <div className="bp-body">
        <nav className="bp-navigation" aria-label="蓝图层导航">
          <h2>层级 · {blueprint.layers.length}</h2>
          {blueprint.layers.map((layer, index) => (
            <button
              key={layer.id}
              type="button"
              aria-current={selectedId === layer.id ? "true" : undefined}
              onClick={() => {
                setSelectedId(layer.id);
                const element = document.getElementById(`layer-${layer.id}`);
                element?.scrollIntoView({ block: "center" });
                element?.focus({ preventScroll: true });
              }}
            >
              {index + 1}. {layer.name}
            </button>
          ))}
        </nav>
        <main
          className="bp-canvas"
          aria-label="蓝图画布"
          {...target("blueprint", blueprint.title, "canvas", blueprint.title)}
        >
          <section
            className="bp-description"
            {...target(
              "blueprint/description",
              "蓝图说明",
              "section",
              blueprint.description ?? "",
            )}
          >
            <h2>蓝图说明</h2>
            <p>{blueprint.description || "暂无说明"}</p>
          </section>
          {blueprint.layers.map((layer, index) => {
            const locator = `blueprint/layers/${layer.id}`;
            const fields: readonly (readonly [string, string, string])[] = [
              ["id", "层 ID", layer.id],
              ["name", "名称", layer.name],
              ["typeLabel", "类型", layer.typeLabel],
              [
                "expectedSchemaCid",
                "Schema CID",
                layer.expectedSchemaCid ?? "开放类型",
              ],
              [
                "consensusLevel",
                "共识级别",
                CONSENSUS_LEVEL_LABEL[layer.consensusLevel],
              ],
              ["prompt", "Prompt", layer.prompt],
              ...(layer.embed
                ? ([
                    [
                      "embed/appCid",
                      "App CID",
                      layer.embed.appCid ?? "默认应用",
                    ],
                    [
                      "embed/viewUri",
                      "视图 URI",
                      layer.embed.viewUri ?? "默认视图",
                    ],
                    [
                      "embed/defaultReadOnly",
                      "嵌入只读",
                      String(layer.embed.defaultReadOnly ?? false),
                    ],
                  ] satisfies readonly (readonly [string, string, string])[])
                : []),
            ];
            return (
              <article
                key={layer.id}
                id={`layer-${layer.id}`}
                className="bp-layer"
                {...target(locator, layer.name, "node", layer.prompt)}
                onFocus={() => {
                  setSelectedId(layer.id);
                }}
              >
                <h2>
                  {index + 1}. {layer.name}
                </h2>
                <p className="bp-hint">
                  {CONSENSUS_LEVEL_HINT[layer.consensusLevel]}
                </p>
                <dl>
                  {fields.map(([field, label, value]) => (
                    <div
                      key={field}
                      {...target(`${locator}/${field}`, label, "field", value)}
                    >
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            );
          })}
        </main>
      </div>
    </div>
  );
}
