import type { LoadedBundle } from "../../bundle.js";
import type {
  AppliedOverlayRecord,
  ImageManifest,
  OverlayManifest,
  RunTelemetry,
  ScenarioManifest,
  TranscriptEvent,
} from "../../types.js";

export interface AdapterRunInput {
  runId: string;
  image: LoadedBundle<ImageManifest>;
  overlays: readonly LoadedBundle<OverlayManifest>[];
  scenario: LoadedBundle<ScenarioManifest>;
  workDir: string;
  secrets: readonly string[];
}

export interface AdapterRunResult {
  status: "completed" | "failed" | "timeout";
  exitCode: number;
  completedTurns: number;
  imageDigest: string;
  digestKind: "local-image-id" | "repo-digest";
  captureComplete: boolean;
  cleanupVerified: boolean;
  failureReason?: string;
  appliedOverlays: AppliedOverlayRecord[];
  transcript: TranscriptEvent[];
  snapshotFiles: Map<string, Uint8Array>;
  telemetry: RunTelemetry;
  redactionCount: number;
}

export interface RunAdapter {
  readonly name: "copilot" | "mock";
  execute(input: AdapterRunInput): Promise<AdapterRunResult>;
}
