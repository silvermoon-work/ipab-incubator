import { spawn, spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { normalizeSafeRelPath } from "../archive.js";
import type { LoadedBundle } from "../bundle.js";
import {
  EvalError,
  EXIT_EXECUTION,
  EXIT_TIMEOUT,
  EXIT_USAGE,
} from "../errors.js";
import { redactBytes, redactPath, redactText } from "../redact.js";
import type {
  AppliedOverlayRecord,
  OverlayManifest,
  ScenarioManifest,
} from "../types.js";
import { parseTarArchive } from "./tar.js";

export interface DockerExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface DockerExecBytesResult {
  status: number | null;
  stdout: Uint8Array;
  stderr: string;
  timedOut: boolean;
}

export interface DockerStreamResult {
  status: number | null;
  stderr: string;
  timedOut: boolean;
  stoppedEarly: boolean;
}

export interface DockerCommandExecutor {
  exec(
    args: readonly string[],
    options?: {
      cwd?: string;
      timeoutMs?: number;
      env?: NodeJS.ProcessEnv;
      input?: string;
    },
  ): DockerExecResult;
  execBytes?(
    args: readonly string[],
    options?: {
      cwd?: string;
      timeoutMs?: number;
      env?: NodeJS.ProcessEnv;
      input?: Uint8Array;
    },
  ): DockerExecBytesResult;
  execStream?(
    args: readonly string[],
    options: {
      cwd?: string;
      timeoutMs: number;
      env?: NodeJS.ProcessEnv;
      input?: string;
      /** Return true to stop reading and terminate the exec process immediately (e.g. final event boundary). */
      onLine: (line: string) => boolean;
    },
  ): Promise<DockerStreamResult>;
}

export function buildCleanDockerEnv(
  baseEnv: Readonly<Record<string, string | undefined>> = process.env,
  extra: Readonly<Record<string, string>> = {},
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  const allow = [
    "PATH",
    "Path",
    "SYSTEMROOT",
    "SystemRoot",
    "COMSPEC",
    "ComSpec",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOME",
  ];
  for (const key of allow) {
    const val = baseEnv[key];
    if (val !== undefined) clean[key] = val;
  }
  for (const [k, v] of Object.entries(extra)) {
    clean[k] = v;
  }
  return clean;
}

export const defaultDockerExecutor: DockerCommandExecutor = {
  exec(args, options) {
    const res = spawnSync("docker", args, {
      cwd: options?.cwd,
      env: options?.env ?? buildCleanDockerEnv(process.env),
      input: options?.input,
      encoding: "utf8",
      shell: false,
      timeout: options?.timeoutMs ?? 600_000,
    });
    const timedOut =
      Boolean(res.error) &&
      (res.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
    return {
      status: res.status,
      stdout: res.stdout,
      stderr: res.stderr,
      timedOut,
    };
  },
  execBytes(args, options) {
    const res = spawnSync("docker", args, {
      cwd: options?.cwd,
      env: options?.env ?? buildCleanDockerEnv(process.env),
      input: options?.input,
      encoding: "buffer",
      shell: false,
      timeout: options?.timeoutMs ?? 600_000,
      maxBuffer: 128 * 1024 * 1024,
    });
    const timedOut =
      Boolean(res.error) &&
      (res.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
    return {
      status: res.status,
      stdout: Buffer.isBuffer(res.stdout)
        ? new Uint8Array(res.stdout)
        : new Uint8Array(),
      stderr: Buffer.isBuffer(res.stderr) ? res.stderr.toString("utf8") : "",
      timedOut,
    };
  },
  execStream(args, options) {
    return new Promise((resolve) => {
      const child = spawn("docker", args, {
        cwd: options.cwd,
        env: options.env ?? buildCleanDockerEnv(process.env),
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
      if (options.input !== undefined) {
        child.stdin.end(options.input, "utf8");
      } else {
        child.stdin.end();
      }
      let stderr = "";
      let buffer = "";
      let timedOut = false;
      let stoppedEarly = false;
      let settled = false;

      const finish = (status: number | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ status, stderr, timedOut, stoppedEarly });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
        finish(null);
      }, options.timeoutMs);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (settled || stoppedEarly) return;
        buffer += chunk;
        let nl = buffer.indexOf("\n");
        while (nl >= 0) {
          const line = buffer.slice(0, nl).replace(/\r$/, "");
          buffer = buffer.slice(nl + 1);
          if (options.onLine(line)) {
            stoppedEarly = true;
            child.kill("SIGKILL");
            finish(0);
            return;
          }
          nl = buffer.indexOf("\n");
        }
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (stderr.length < 1_048_576) {
          stderr += chunk;
        }
      });

      child.on("error", (err) => {
        stderr += err.message;
        finish(1);
      });

      child.on("close", (code) => {
        if (!settled && !stoppedEarly && buffer.length > 0) {
          const tail = buffer.replace(/\r$/, "");
          if (options.onLine(tail)) {
            stoppedEarly = true;
          }
        }
        finish(code);
      });
    });
  },
};

export interface ContainerCreateSpec {
  containerName: string;
  imageRef: string;
  workspaceDir: string;
  network: "bridge" | "none";
  runId: string;
}

export function buildDockerCreateArgs(spec: ContainerCreateSpec): string[] {
  return [
    "create",
    "--init",
    "--name",
    spec.containerName,
    "--label",
    "ipab-eval.owner=ipab-eval",
    "--label",
    `ipab-eval.run=${spec.runId}`,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--pids-limit=256",
    "--memory=2g",
    "--cpus=2",
    `--network=${spec.network}`,
    "--workdir",
    spec.workspaceDir,
    "-e",
    "HOME=/home/eval",
    "-e",
    `IPAB_EVAL_RUN_ID=${spec.runId}`,
    "-e",
    `IPAB_EVAL_WORKSPACE=${spec.workspaceDir}`,
    spec.imageRef,
    "sleep",
    "infinity",
  ];
}

export function buildImageTag(imageCid: string): string {
  const safeSuffix = imageCid
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 24);
  return `ipab-eval-img:${safeSuffix}`;
}

export interface EnsuredDockerImage {
  tag: string;
  imageDigest: string;
  digestKind: "local-image-id" | "repo-digest";
}

export function ensureDockerImage(
  executor: DockerCommandExecutor,
  options: {
    imageCid: string;
    dockerfilePath: string;
    contextDir: string;
    buildArgs?: Readonly<Record<string, string>>;
    secrets: readonly string[];
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
  },
): EnsuredDockerImage {
  const tag = buildImageTag(options.imageCid);
  const env = options.env ?? buildCleanDockerEnv(process.env);
  const inspect = executor.exec(
    [
      "image",
      "inspect",
      "--format",
      '{{.Id}}\t{{index .Config.Labels "ipab-eval.image_cid"}}',
      tag,
    ],
    { timeoutMs: 15_000, env },
  );
  if (inspect.status === 0 && inspect.stdout.trim().length > 0) {
    const [rawId, rawLabel] = inspect.stdout.trim().split("\t");
    if (
      rawId &&
      rawId.trim().length > 0 &&
      rawLabel?.trim() === options.imageCid
    ) {
      return {
        tag,
        imageDigest: rawId.trim(),
        digestKind: "local-image-id",
      };
    }
  }

  const buildArgs: string[] = [
    "build",
    "-t",
    tag,
    "--label",
    `ipab-eval.image_cid=${options.imageCid}`,
    "-f",
    options.dockerfilePath,
  ];
  if (options.buildArgs) {
    for (const [k, v] of Object.entries(options.buildArgs)) {
      buildArgs.push("--build-arg", `${k}=${v}`);
    }
  }
  buildArgs.push(options.contextDir);

  const built = executor.exec(buildArgs, {
    timeoutMs: options.timeoutMs ?? 600_000,
    env,
  });
  if (built.timedOut) {
    throw new EvalError(
      "DOCKER_BUILD_TIMEOUT",
      `Docker image build timed out for ${tag}.`,
      EXIT_TIMEOUT,
    );
  }
  if (built.status !== 0) {
    const safeErr = redactText(
      built.stderr || built.stdout || "docker build failed",
      options.secrets,
    ).text;
    throw new EvalError(
      "DOCKER_BUILD_FAILED",
      `Docker image build failed (${String(built.status)}): ${safeErr}`,
      EXIT_EXECUTION,
    );
  }

  const postInspect = executor.exec(
    ["image", "inspect", "--format", "{{.Id}}", tag],
    { timeoutMs: 15_000, env },
  );
  if (postInspect.status !== 0 || !postInspect.stdout.trim()) {
    throw new EvalError(
      "DOCKER_INSPECT_FAILED",
      `Built image ${tag} could not be inspected for immutable digest.`,
      EXIT_EXECUTION,
    );
  }
  return {
    tag,
    imageDigest: postInspect.stdout.trim(),
    digestKind: "local-image-id",
  };
}

const LOGICAL_ROOTS: Readonly<Record<string, string>> = {
  home: "/home/eval",
  workspace: "/work/repo",
  harness: "/opt/eval/harness",
};

function resolveLogicalOverlayTarget(rawTo: string): {
  rootKey: "home" | "workspace" | "harness";
  relPath: string;
  containerPath: string;
} {
  const safe = normalizeSafeRelPath(rawTo);
  const slash = safe.indexOf("/");
  const rootKey = slash === -1 ? safe : safe.slice(0, slash);
  const relPath = slash === -1 ? "" : safe.slice(slash + 1);
  if (rootKey !== "home" && rootKey !== "workspace" && rootKey !== "harness") {
    throw new EvalError(
      "INVALID_OVERLAY_TARGET",
      `Overlay target "${rawTo}" must start with home/, workspace/, or harness/.`,
      EXIT_USAGE,
    );
  }
  const base = LOGICAL_ROOTS[rootKey] ?? "/opt/eval/harness";
  return {
    rootKey,
    relPath,
    containerPath: relPath ? `${base}/${relPath}` : base,
  };
}

function assertNoFileDirConflict(
  existingPaths: ReadonlySet<string>,
  newPath: string,
): void {
  const parts = newPath.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    const prefix = parts.slice(0, i).join("/");
    if (existingPaths.has(prefix)) {
      throw new EvalError(
        "OVERLAY_PATH_CONFLICT",
        `Overlay path "${newPath}" conflicts with existing file "${prefix}".`,
        EXIT_USAGE,
      );
    }
  }
  for (const existing of existingPaths) {
    if (existing.startsWith(`${newPath}/`)) {
      throw new EvalError(
        "OVERLAY_PATH_CONFLICT",
        `Overlay file "${newPath}" conflicts with existing directory "${existing}".`,
        EXIT_USAGE,
      );
    }
  }
}

export async function stageAndCopyInputsToContainer(
  executor: DockerCommandExecutor,
  options: {
    containerName: string;
    workDir: string;
    scenario: LoadedBundle<ScenarioManifest>;
    overlays: readonly LoadedBundle<OverlayManifest>[];
    includeMock: boolean;
    secrets: readonly string[];
    env: NodeJS.ProcessEnv;
  },
): Promise<AppliedOverlayRecord[]> {
  const stageRoot = join(options.workDir, "container-stage");
  const roots: Record<
    "home" | "workspace" | "harness",
    Map<string, Uint8Array>
  > = {
    home: new Map(),
    workspace: new Map(),
    harness: new Map(),
  };
  const trackedPaths: Record<"home" | "workspace" | "harness", Set<string>> = {
    home: new Set(),
    workspace: new Set(),
    harness: new Set(),
  };

  // 1. Stage scenario fixture into workspace (/work/repo), and all scenario harness files into /opt/eval/harness.
  for (const [relPath, bytes] of options.scenario.files.entries()) {
    if (
      relPath === ".bundle.yaml" ||
      relPath === ".bundle-type.yaml" ||
      relPath === "scenario.json" ||
      relPath.toLowerCase() === "readme.md"
    ) {
      continue;
    }
    if (relPath.startsWith("fixture/")) {
      const sub = normalizeSafeRelPath(relPath.slice("fixture/".length));
      roots.workspace.set(sub, bytes);
      trackedPaths.workspace.add(sub);
      continue;
    }
    if (
      !options.includeMock &&
      options.scenario.data.mockScript &&
      relPath === normalizeSafeRelPath(options.scenario.data.mockScript)
    ) {
      continue;
    }
    const safeRel = normalizeSafeRelPath(relPath);
    roots.harness.set(safeRel, bytes);
    trackedPaths.harness.add(safeRel);
    if (
      options.scenario.data.setupScript &&
      safeRel === normalizeSafeRelPath(options.scenario.data.setupScript) &&
      safeRel !== "setup.mjs"
    ) {
      roots.harness.set("setup.mjs", bytes);
      trackedPaths.harness.add("setup.mjs");
    } else if (
      options.includeMock &&
      options.scenario.data.mockScript &&
      safeRel === normalizeSafeRelPath(options.scenario.data.mockScript) &&
      safeRel !== "mock.mjs"
    ) {
      roots.harness.set("mock.mjs", bytes);
      trackedPaths.harness.add("mock.mjs");
    }
  }

  // 2. Apply overlays in exact CLI order (later overlays deterministically overwrite earlier ones).
  const appliedOverlays: AppliedOverlayRecord[] = [];
  for (const overlay of options.overlays) {
    const appliedPaths: string[] = [];
    if (overlay.data.copies && overlay.data.copies.length > 0) {
      for (const copy of overlay.data.copies) {
        const safeFrom = normalizeSafeRelPath(copy.from);
        const target = resolveLogicalOverlayTarget(copy.to);
        const matchedEntries: [string, Uint8Array][] = [];
        const direct = overlay.files.get(safeFrom);
        if (direct) {
          if (!target.relPath) {
            throw new EvalError(
              "INVALID_OVERLAY_TARGET",
              `Overlay file copy target "${copy.to}" must specify a file path.`,
              EXIT_USAGE,
            );
          }
          matchedEntries.push([target.relPath, direct]);
        } else {
          const prefix = `${safeFrom}/`;
          for (const [fPath, bytes] of overlay.files.entries()) {
            if (fPath.startsWith(prefix)) {
              const tail = fPath.slice(prefix.length);
              const destRel = target.relPath
                ? `${target.relPath}/${tail}`
                : tail;
              matchedEntries.push([destRel, bytes]);
            }
          }
        }
        for (const [destRel, bytes] of matchedEntries) {
          assertNoFileDirConflict(trackedPaths[target.rootKey], destRel);
          roots[target.rootKey].set(destRel, bytes);
          trackedPaths[target.rootKey].add(destRel);
          appliedPaths.push(`${target.rootKey}/${destRel}`);
        }
      }
    } else {
      for (const [relPath, bytes] of overlay.files.entries()) {
        if (
          relPath === ".bundle.yaml" ||
          relPath === ".bundle-type.yaml" ||
          relPath === "overlay.json"
        ) {
          continue;
        }
        const safeRel = normalizeSafeRelPath(
          relPath.startsWith("files/")
            ? relPath.slice("files/".length)
            : relPath,
        );
        const target =
          safeRel.startsWith("home/") ||
          safeRel.startsWith("workspace/") ||
          safeRel.startsWith("harness/")
            ? resolveLogicalOverlayTarget(safeRel)
            : {
                rootKey: "harness" as const,
                relPath: safeRel,
                containerPath: `/opt/eval/harness/${safeRel}`,
              };
        if (target.relPath) {
          assertNoFileDirConflict(trackedPaths[target.rootKey], target.relPath);
          roots[target.rootKey].set(target.relPath, bytes);
          trackedPaths[target.rootKey].add(target.relPath);
          appliedPaths.push(`${target.rootKey}/${target.relPath}`);
        }
      }
    }
    appliedOverlays.push({
      name: overlay.data.name,
      cid: overlay.cid,
      appliedPaths: appliedPaths.sort(),
    });
  }

  // 3. Materialize staged roots and copy into container via docker cp.
  for (const rootKey of ["home", "workspace", "harness"] as const) {
    const fileMap = roots[rootKey];
    if (fileMap.size === 0) continue;
    const hostStageDir = join(stageRoot, rootKey);
    await mkdir(hostStageDir, { recursive: true });
    for (const [relPath, bytes] of fileMap.entries()) {
      const full = join(hostStageDir, ...relPath.split("/"));
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, bytes);
    }
    const containerDest = LOGICAL_ROOTS[rootKey] ?? "/opt/eval/harness";
    const mkRes = executor.exec(
      ["exec", options.containerName, "mkdir", "-p", containerDest],
      { timeoutMs: 15_000, env: options.env },
    );
    if (mkRes.status !== 0) {
      throw new EvalError(
        "DOCKER_STAGE_FAILED",
        `Failed to prepare ${containerDest} in container: ${redactText(mkRes.stderr || mkRes.stdout, options.secrets).text}`,
        EXIT_EXECUTION,
      );
    }
    const cpRes = executor.exec(
      ["cp", `${hostStageDir}/.`, `${options.containerName}:${containerDest}/`],
      { timeoutMs: 60_000, env: options.env },
    );
    if (cpRes.status !== 0) {
      throw new EvalError(
        "DOCKER_COPY_FAILED",
        `Failed to copy ${rootKey} inputs into container: ${redactText(cpRes.stderr || cpRes.stdout, options.secrets).text}`,
        EXIT_EXECUTION,
      );
    }
  }

  return appliedOverlays;
}

export function resolveSnapshotContainerPath(
  snapPath: string,
  workspaceDir: string,
): { alias: string; containerPath: string } {
  const safe = normalizeSafeRelPath(snapPath);
  if (safe === "repo") {
    return { alias: "repo", containerPath: workspaceDir };
  }
  if (safe === "trial") {
    return { alias: "trial", containerPath: "/work/trial" };
  }
  if (safe === "ledger") {
    return {
      alias: "ledger",
      containerPath: "/home/eval/.pmo/projects/acceptance",
    };
  }
  if (safe.startsWith("home/")) {
    return { alias: safe, containerPath: `/home/eval/${safe.slice(5)}` };
  }
  return { alias: safe, containerPath: `${workspaceDir}/${safe}` };
}

export interface FreezeCaptureResult {
  snapshotFiles: Map<string, Uint8Array>;
  redactionCount: number;
  captureComplete: boolean;
  errors: string[];
}

export function freezeAndCaptureContainer(
  executor: DockerCommandExecutor,
  options: {
    containerName: string;
    workDir: string;
    workspaceDir: string;
    snapshotPaths: readonly string[];
    secrets: readonly string[];
    env: NodeJS.ProcessEnv;
  },
): Promise<FreezeCaptureResult> {
  return Promise.resolve(freezeAndCaptureContainerSync(executor, options));
}

function freezeAndCaptureContainerSync(
  executor: DockerCommandExecutor,
  options: {
    containerName: string;
    workDir: string;
    workspaceDir: string;
    snapshotPaths: readonly string[];
    secrets: readonly string[];
    env: NodeJS.ProcessEnv;
  },
): FreezeCaptureResult {
  const errors: string[] = [];
  let captureComplete = true;
  let redactionCount = 0;

  // Immediate hard freeze: kill container processes with zero grace window before copying any state.
  const killRes = executor.exec(["kill", options.containerName], {
    timeoutMs: 10_000,
    env: options.env,
  });
  if (killRes.status !== 0) {
    const inspectRunning = executor.exec(
      ["inspect", "--format", "{{.State.Running}}", options.containerName],
      { timeoutMs: 10_000, env: options.env },
    );
    const alreadyStopped =
      !inspectRunning.timedOut &&
      inspectRunning.status === 0 &&
      inspectRunning.stdout.trim() === "false";
    if (!alreadyStopped) {
      captureComplete = false;
      errors.push(
        `Container freeze failed: ${redactText(killRes.stderr || killRes.stdout, options.secrets).text}`,
      );
    }
  }

  // Stream tar archive into memory and redact contents & filenames before anything touches host disk.
  const snapshotFiles = new Map<string, Uint8Array>();

  for (const rawSnapPath of options.snapshotPaths) {
    const { alias, containerPath } = resolveSnapshotContainerPath(
      rawSnapPath,
      options.workspaceDir,
    );
    if (!executor.execBytes) {
      captureComplete = false;
      errors.push(
        `Failed to capture "${alias}" from ${containerPath}: DockerCommandExecutor does not implement execBytes.`,
      );
      continue;
    }
    const cpOut = executor.execBytes(
      ["cp", `${options.containerName}:${containerPath}/.`, "-"],
      { timeoutMs: 60_000, env: options.env },
    );
    if (cpOut.timedOut || cpOut.status !== 0) {
      captureComplete = false;
      errors.push(
        `Failed to capture "${alias}" from ${containerPath}: ${redactText(cpOut.stderr || "docker cp failed", options.secrets).text}`,
      );
      continue;
    }

    let files: Map<string, Uint8Array>;
    try {
      files = parseTarArchive(cpOut.stdout);
    } catch (err) {
      captureComplete = false;
      errors.push(
        `Failed to parse captured archive for "${alias}": ${redactText(err instanceof Error ? err.message : String(err), options.secrets).text}`,
      );
      continue;
    }

    for (const [childRel, rawBytes] of files.entries()) {
      if (childRel === ".git" || childRel.startsWith(".git/")) continue;
      const redactedRel = redactPath(childRel, options.secrets);
      redactionCount += redactedRel.count;
      const redacted = redactBytes(rawBytes, options.secrets);
      redactionCount += redacted.count;
      if (redacted.rejectedBinarySecret) {
        captureComplete = false;
        errors.push(
          `Rejected binary snapshot file containing secret: ${alias}/${redactedRel.path}`,
        );
        continue;
      }
      snapshotFiles.set(`${alias}/${redactedRel.path}`, redacted.bytes);
    }
  }

  return { snapshotFiles, redactionCount, captureComplete, errors };
}

export function cleanupContainer(
  executor: DockerCommandExecutor,
  containerName: string,
  env: NodeJS.ProcessEnv,
): boolean {
  const rmRes = executor.exec(["rm", "-f", "-v", containerName], {
    timeoutMs: 20_000,
    env,
  });
  if (rmRes.timedOut || rmRes.status !== 0) return false;
  const verify = executor.exec(["inspect", containerName], {
    timeoutMs: 10_000,
    env,
  });
  if (verify.timedOut) return false;
  return verify.status !== 0;
}
