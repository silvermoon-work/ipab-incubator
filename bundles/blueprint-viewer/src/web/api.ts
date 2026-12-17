import type { ViewerRuntime, ViewerSessionState } from "@ipab/viewer-sdk/view";
import type { TowerBlueprint } from "../shared/model.js";

export interface BlueprintClient {
  readonly initial: ViewerSessionState<TowerBlueprint>;
  subscribe(
    listener: (state: ViewerSessionState<TowerBlueprint>) => void,
  ): () => void;
}

export function createRuntimeBlueprintClient(
  runtime: ViewerRuntime<TowerBlueprint>,
): BlueprintClient {
  return {
    get initial() {
      return runtime.current;
    },
    subscribe: (listener) => runtime.subscribe(listener),
  };
}
