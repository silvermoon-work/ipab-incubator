import type {
  CallToolResult,
  EditorViewRuntime,
  McpAppHostContext,
  McpAppModelContextParams,
  OpenSaveResult,
  OpenSessionMeta,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import {
  hashBlueprintModel,
  type BlueprintLayer,
  type TowerBlueprint,
} from "../shared/model.js";

export interface BlueprintSnapshot {
  readonly hash: string;
  readonly blueprint: TowerBlueprint;
  readonly meta: OpenSessionMeta;
}

export interface BlueprintHostState {
  readonly embedded: boolean;
  readonly readOnly: boolean;
}

export interface BlueprintModelContextInput {
  readonly title: string;
  readonly selectedLayerId: string | null;
  readonly layerCount: number;
  readonly dirty: boolean;
}

export interface BlueprintClient {
  readonly initial: BlueprintSnapshot;
  readonly initialHost: BlueprintHostState;
  subscribe(listener: (snapshot: BlueprintSnapshot) => void): () => void;
  subscribeHost(listener: (host: BlueprintHostState) => void): () => void;
  readBlueprint(): Promise<BlueprintSnapshot>;
  updateBlueprint(input: {
    readonly expectedModelHash: string;
    readonly title?: string;
    readonly description?: string;
    readonly layers: readonly BlueprintLayer[];
  }): Promise<BlueprintSnapshot>;
  save(): Promise<OpenSaveResult>;
  closeSession(): Promise<void>;
  publishModelContext(input: BlueprintModelContextInput): void;
}

interface ServerBlueprintPayload {
  readonly hash?: unknown;
  readonly blueprint?: unknown;
}

export function extractHostState(
  context: McpAppHostContext | undefined,
): BlueprintHostState {
  const embedded =
    context?.ipab?.embedded === true || context?.["embedded"] === true;
  const readOnly =
    typeof context?.ipab?.readOnly === "boolean"
      ? context.ipab.readOnly
      : context?.["readOnly"] === true;
  return { embedded, readOnly };
}

export function snapshotFromViewState(
  state: OpenSessionViewState<TowerBlueprint>,
): BlueprintSnapshot {
  return {
    hash: hashBlueprintModel(state.model),
    blueprint: state.model,
    meta: state.meta,
  };
}

function assertToolOk(result: CallToolResult, fallback: string): void {
  if (!result.isError) return;
  const text = result.content
    .flatMap((block) =>
      block.type === "text" && block.text.trim() ? [block.text.trim()] : [],
    )
    .join(" ");
  throw new Error(text || fallback);
}

function extractBlueprintSnapshot(
  result: CallToolResult,
  meta: OpenSessionMeta,
): BlueprintSnapshot | null {
  const payload = result.structuredContent as
    ServerBlueprintPayload | undefined;
  if (
    !payload ||
    typeof payload.hash !== "string" ||
    !payload.blueprint ||
    typeof payload.blueprint !== "object"
  ) {
    return null;
  }
  return {
    hash: payload.hash,
    blueprint: payload.blueprint as TowerBlueprint,
    meta,
  };
}

export function buildBlueprintModelContext(
  input: BlueprintModelContextInput,
): McpAppModelContextParams {
  const dirtyLabel = input.dirty ? "未保存" : "已同步";
  const layerText = input.selectedLayerId
    ? `选中层：${input.selectedLayerId}`
    : "未选中层";
  const summary = [
    `Blueprint：${input.title.trim() || "(未命名蓝图)"}（共 ${String(input.layerCount)} 层 · ${dirtyLabel}）`,
    layerText,
  ].join("\n");

  return {
    content: [{ type: "text", text: summary }],
    structuredContent: {
      title: input.title,
      layerId: input.selectedLayerId,
      layerCount: input.layerCount,
      dirty: input.dirty,
    },
  };
}

export function createRuntimeBlueprintClient(
  runtime: EditorViewRuntime<TowerBlueprint>,
): BlueprintClient {
  return {
    get initial() {
      return snapshotFromViewState(runtime.current);
    },
    get initialHost() {
      return extractHostState(runtime.hostContext);
    },
    subscribe(listener) {
      return runtime.subscribe((next) => {
        listener(snapshotFromViewState(next));
      });
    },
    subscribeHost(listener) {
      return runtime.subscribeHostContext((context) => {
        listener(extractHostState(context));
      });
    },
    async readBlueprint() {
      const result = await runtime.query("read_blueprint", {});
      assertToolOk(result, "Query read_blueprint failed.");
      return (
        extractBlueprintSnapshot(result, runtime.current.meta) ??
        snapshotFromViewState(runtime.current)
      );
    },
    async updateBlueprint(input) {
      const result = await runtime.apply("update_blueprint", {
        expectedModelHash: input.expectedModelHash,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        layers: [...input.layers],
      });
      assertToolOk(result, "Operator update_blueprint failed.");
      return (
        extractBlueprintSnapshot(result, runtime.current.meta) ??
        snapshotFromViewState(runtime.current)
      );
    },
    save: () => runtime.save(),
    closeSession: async () => {
      await runtime.close();
    },
    publishModelContext(input) {
      void runtime.scheduleModelContext(buildBlueprintModelContext(input), {
        debounceMs: 120,
      });
    },
  };
}
