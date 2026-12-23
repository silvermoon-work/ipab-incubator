import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { normalizeSafeRelPath } from "../../archive.js";
import { readSafeDirectoryFiles } from "../../bundle.js";
import { EvalError, EXIT_EXECUTION, EXIT_TIMEOUT } from "../../errors.js";
import { redactText } from "../../redact.js";
import {
  TranscriptEventSchema,
  type RunTelemetry,
  type TranscriptEvent,
} from "../../types.js";
import type { AdapterRunInput, AdapterRunResult, RunAdapter } from "./types.js";

async function writeMapToDir(
  files: ReadonlyMap<string, Uint8Array>,
  targetDir: string,
): Promise<void> {
  await mkdir(targetDir, { recursive: true });
  for (const [relPath, bytes] of files.entries()) {
    if (relPath === ".bundle.yaml" || relPath === ".bundle-type.yaml") continue;
    const safeRel = normalizeSafeRelPath(relPath);
    const full = join(targetDir, ...safeRel.split("/"));
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, bytes);
  }
}

export class MockAdapter implements RunAdapter {
  readonly name = "mock" as const;

  async execute(input: AdapterRunInput): Promise<AdapterRunResult> {
    const startMs = Date.now();
    const workspaceDir = join(input.workDir, "workspace");
    const overlayMergedDir = join(input.workDir, "overlay-merged");
    const transcriptFile = join(input.workDir, "mock-transcript.jsonl");
    const telemetryFile = join(input.workDir, "mock-telemetry.json");

    await mkdir(workspaceDir, { recursive: true });
    await mkdir(overlayMergedDir, { recursive: true });

    // Layer overlays in exact CLI order (later overlays win deterministically).
    for (const overlay of input.overlays) {
      await writeMapToDir(overlay.files, overlayMergedDir);
    }

    // Materialize scenario files into workspace.
    await writeMapToDir(input.scenario.files, workspaceDir);

    const baseEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? "",
      NODE_ENV: "test",
      IPAB_EVAL_WORKSPACE: workspaceDir,
      IPAB_EVAL_OVERLAY_DIR: overlayMergedDir,
      IPAB_EVAL_SCENARIO_DIR: input.scenario.dir,
      IPAB_EVAL_TURNS_JSON: JSON.stringify(input.scenario.data.turns),
      IPAB_EVAL_TRANSCRIPT_OUT: transcriptFile,
      IPAB_EVAL_TELEMETRY_OUT: telemetryFile,
      IPAB_EVAL_RUN_ID: input.runId,
    };

    const timeoutMs = input.scenario.data.timeoutSec * 1000;

    if (input.scenario.data.setupScript) {
      const setupPath = join(
        workspaceDir,
        ...normalizeSafeRelPath(input.scenario.data.setupScript).split("/"),
      );
      const setupRes = spawnSync(process.execPath, [setupPath], {
        cwd: workspaceDir,
        env: baseEnv,
        encoding: "utf8",
        shell: false,
        timeout: timeoutMs,
      });
      if (setupRes.error && "code" in setupRes.error) {
        if ((setupRes.error as NodeJS.ErrnoException).code === "ETIMEDOUT") {
          throw new EvalError(
            "SCENARIO_SETUP_TIMEOUT",
            `Scenario setup timed out after ${String(input.scenario.data.timeoutSec)}s.`,
            EXIT_TIMEOUT,
          );
        }
      }
      if (setupRes.status !== 0) {
        const errText = redactText(
          setupRes.stderr || setupRes.stdout || "Setup failed",
          input.secrets,
        ).text;
        throw new EvalError(
          "SCENARIO_SETUP_FAILED",
          `Scenario setup failed (exit ${String(setupRes.status)}): ${errText}`,
          EXIT_EXECUTION,
        );
      }
    }

    let redactionCount = 0;
    const transcript: TranscriptEvent[] = [];
    let telemetry: RunTelemetry = {
      turns_total: input.scenario.data.turns.length,
      tool_calls_total: 0,
      tool_calls_failed: 0,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      billing_units: 0,
      wall_clock_minutes: 0,
    };

    if (input.scenario.data.mockScript) {
      const mockPath = join(
        workspaceDir,
        ...normalizeSafeRelPath(input.scenario.data.mockScript).split("/"),
      );
      const mockRes = spawnSync(process.execPath, [mockPath], {
        cwd: workspaceDir,
        env: baseEnv,
        encoding: "utf8",
        shell: false,
        timeout: timeoutMs,
      });
      if (
        mockRes.error &&
        (mockRes.error as NodeJS.ErrnoException).code === "ETIMEDOUT"
      ) {
        throw new EvalError(
          "MOCK_RUN_TIMEOUT",
          `Mock scenario timed out after ${String(input.scenario.data.timeoutSec)}s.`,
          EXIT_TIMEOUT,
        );
      }
      if (mockRes.status !== 0) {
        const errText = redactText(
          mockRes.stderr || mockRes.stdout || "Mock script failed",
          input.secrets,
        ).text;
        throw new EvalError(
          "MOCK_RUN_FAILED",
          `Mock scenario failed (exit ${String(mockRes.status)}): ${errText}`,
          EXIT_EXECUTION,
        );
      }

      const rawTranscript = await readFile(transcriptFile, "utf8");
      for (const line of rawTranscript.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parsed = TranscriptEventSchema.parse(JSON.parse(trimmed));
        const red = redactText(parsed.text, input.secrets);
        redactionCount += red.count;
        transcript.push({ ...parsed, text: red.text });
      }

      try {
        const rawTel = JSON.parse(
          await readFile(telemetryFile, "utf8"),
        ) as Partial<RunTelemetry>;
        telemetry = {
          turns_total: rawTel.turns_total ?? input.scenario.data.turns.length,
          tool_calls_total: rawTel.tool_calls_total ?? 0,
          tool_calls_failed: rawTel.tool_calls_failed ?? 0,
          input_tokens: rawTel.input_tokens ?? 0,
          output_tokens: rawTel.output_tokens ?? 0,
          cache_read_tokens: rawTel.cache_read_tokens ?? 0,
          billing_units: rawTel.billing_units ?? 0,
          wall_clock_minutes:
            rawTel.wall_clock_minutes ??
            Number(((Date.now() - startMs) / 60_000).toFixed(4)),
        };
      } catch {
        telemetry.wall_clock_minutes = Number(
          ((Date.now() - startMs) / 60_000).toFixed(4),
        );
      }
    } else {
      let seq = 1;
      for (const turn of input.scenario.data.turns) {
        const promptRed = redactText(turn.prompt, input.secrets);
        redactionCount += promptRed.count;
        transcript.push({
          seq: seq++,
          ts: new Date().toISOString(),
          turnId: turn.id,
          kind: "user_prompt",
          text: promptRed.text,
        });
        transcript.push({
          seq: seq++,
          ts: new Date().toISOString(),
          turnId: turn.id,
          kind: "assistant_message",
          text: `[mock] Completed turn ${turn.id}.`,
        });
      }
      telemetry.wall_clock_minutes = Number(
        ((Date.now() - startMs) / 60_000).toFixed(4),
      );
    }

    // Immediate post-turn freeze: snapshot only declared snapshotPaths right after final turn.
    const snapshotFiles = new Map<string, Uint8Array>();
    for (const rawSnapPath of input.scenario.data.snapshotPaths) {
      const safeRel = normalizeSafeRelPath(rawSnapPath);
      const srcDir = join(workspaceDir, ...safeRel.split("/"));
      let collected: Map<string, Uint8Array>;
      try {
        collected = await readSafeDirectoryFiles(srcDir);
      } catch {
        continue;
      }
      for (const [childRel, bytes] of collected.entries()) {
        snapshotFiles.set(`${safeRel}/${childRel}`, bytes);
      }
    }

    // Also snapshot merged overlay metadata for provenance debugging if present.
    const mergedFiles = await readSafeDirectoryFiles(overlayMergedDir);
    for (const [relPath, bytes] of mergedFiles.entries()) {
      if (!snapshotFiles.has(`overlays/${relPath}`)) {
        snapshotFiles.set(`overlays/${relPath}`, bytes);
      }
    }

    return {
      status: "completed",
      transcript,
      snapshotFiles,
      telemetry,
      redactionCount,
    };
  }
}
