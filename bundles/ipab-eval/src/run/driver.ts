import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { assertSafeOutputDir, publishBundleAtomically } from "../archive.js";
import {
  formatBundleManifestYaml,
  formatBundleTypeYaml,
  loadBundle,
} from "../bundle.js";
import { runDoctor, type DoctorCommandRunner } from "../doctor.js";
import {
  EvalError,
  EXIT_EXECUTION,
  EXIT_PREFLIGHT,
  EXIT_TIMEOUT,
} from "../errors.js";
import { collectEnvSecrets, findSecretsInFiles } from "../redact.js";
import {
  BUNDLE_CONTENT_TYPES,
  BUNDLE_ENTRIES,
  type RunManifest,
} from "../types.js";
import { CopilotAdapter } from "./adapters/copilot.js";
import { MockAdapter } from "./adapters/mock.js";
import type { RunAdapter } from "./adapters/types.js";
import type { DockerCommandExecutor } from "./docker.js";

export interface RunCommandOptions {
  imageDir: string;
  overlayDirs: readonly string[];
  scenarioDir: string;
  adapter: "copilot" | "mock";
  outDir: string;
  customAdapter?: RunAdapter;
  doctorCommandRunner?: DoctorCommandRunner;
  doctorNodeVersion?: string;
  dockerExecutor?: DockerCommandExecutor;
  env?: Readonly<Record<string, string | undefined>>;
}

export interface RunCommandResult {
  dir: string;
  cid: string;
  manifest: RunManifest;
}

export async function executeRun(
  options: RunCommandOptions,
): Promise<RunCommandResult> {
  const inputDirs = [
    options.imageDir,
    options.scenarioDir,
    ...options.overlayDirs,
  ];
  const absOut = await assertSafeOutputDir(options.outDir, inputDirs);

  // Preflight check before running.
  if (!options.customAdapter) {
    const doctor = runDoctor({
      adapter: options.adapter,
      ...(options.env ? { env: options.env } : {}),
      ...(options.doctorCommandRunner
        ? { runCommand: options.doctorCommandRunner }
        : {}),
      ...(options.doctorNodeVersion
        ? { nodeVersion: options.doctorNodeVersion }
        : {}),
    });
    if (!doctor.ok) {
      const reasons = doctor.checks
        .filter((c) => c.blocking && c.status === "fail")
        .map((c) => `${c.id}: ${c.detail}`)
        .join("; ");
      throw new EvalError(
        "PREFLIGHT_BLOCKED",
        `Preflight failed for adapter "${options.adapter}": ${reasons}`,
        EXIT_PREFLIGHT,
      );
    }
  }

  const image = await loadBundle(options.imageDir, "image");
  const scenario = await loadBundle(options.scenarioDir, "scenario");
  const overlays = [];
  for (const overlayDir of options.overlayDirs) {
    overlays.push(await loadBundle(overlayDir, "overlay"));
  }

  const runId = `run-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}`;
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const secrets = collectEnvSecrets(options.env ?? process.env);

  const workParent = dirname(resolve(absOut));
  await mkdir(workParent, { recursive: true });
  const workDir = join(
    workParent,
    `.ipab-eval-work-${randomBytes(6).toString("hex")}`,
  );
  await mkdir(workDir, { recursive: true });

  try {
    const adapter: RunAdapter =
      options.customAdapter ??
      (options.adapter === "mock"
        ? new MockAdapter({
            ...(options.dockerExecutor
              ? { executor: options.dockerExecutor }
              : {}),
            ...(options.env ? { env: options.env } : {}),
          })
        : new CopilotAdapter({
            ...(options.dockerExecutor
              ? { executor: options.dockerExecutor }
              : {}),
            ...(options.env ? { env: options.env } : {}),
          }));

    const result = await adapter.execute({
      runId,
      image,
      overlays,
      scenario,
      workDir,
      secrets,
    });

    const finishedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.now() - startMs);

    const manifest: RunManifest = {
      schema: "ipab-eval/run@1",
      runId,
      adapter: options.adapter,
      startedAt,
      finishedAt,
      durationMs,
      status: result.status,
      exitCode: result.exitCode,
      completedTurns: result.completedTurns,
      imageDigest: result.imageDigest,
      digestKind: result.digestKind,
      captureComplete: result.captureComplete,
      cleanupVerified: result.cleanupVerified,
      ...(result.failureReason ? { failureReason: result.failureReason } : {}),
      image: { name: image.data.name, cid: image.cid },
      overlays: overlays.map((ov) => ({ name: ov.data.name, cid: ov.cid })),
      appliedOverlays: result.appliedOverlays,
      scenario: { name: scenario.data.name, cid: scenario.cid },
      snapshotPaths: [...scenario.data.snapshotPaths],
      redactionCount: result.redactionCount,
      telemetry: result.telemetry,
    };

    const files = new Map<string, Uint8Array>();
    const putText = (path: string, text: string): void => {
      files.set(path, new Uint8Array(Buffer.from(text, "utf8")));
    };
    putText(
      ".bundle.yaml",
      formatBundleManifestYaml({
        title: `Run Snapshot: ${scenario.data.name} (${runId})`,
        description: `Adapter ${options.adapter}; scenario ${scenario.cid}`,
        entry: BUNDLE_ENTRIES.run,
      }),
    );
    putText(
      ".bundle-type.yaml",
      formatBundleTypeYaml(BUNDLE_CONTENT_TYPES.run),
    );
    putText(BUNDLE_ENTRIES.run, `${JSON.stringify(manifest, null, 2)}\n`);
    putText(
      "transcript.jsonl",
      result.transcript.map((ev) => JSON.stringify(ev)).join("\n") +
        (result.transcript.length > 0 ? "\n" : ""),
    );
    for (const [relPath, bytes] of result.snapshotFiles.entries()) {
      files.set(`snapshot/${relPath}`, bytes);
    }

    // Final publication secret verification across every emitted file byte.
    const contaminated = findSecretsInFiles(files, secrets);
    if (contaminated.length > 0) {
      throw new EvalError(
        "SECRET_CONTAMINATION_DETECTED",
        `Refusing to publish Run Snapshot Bundle: unredacted secret detected in ${contaminated.join(", ")}.`,
        EXIT_EXECUTION,
      );
    }

    const published = await publishBundleAtomically(absOut, files, inputDirs);
    if (result.status === "timeout") {
      throw new EvalError(
        "RUN_TIMEOUT",
        `Run ${runId} timed out (partial Run Snapshot Bundle saved at ${published.dir}, CID ${published.cid}).`,
        EXIT_TIMEOUT,
        { dir: published.dir, cid: published.cid },
      );
    }
    return { dir: published.dir, cid: published.cid, manifest };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
