import { spawnSync } from "node:child_process";
import { EvalError, EXIT_EXECUTION, EXIT_TIMEOUT } from "../errors.js";
import { redactText } from "../redact.js";

export interface DockerExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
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
}

export const defaultDockerExecutor: DockerCommandExecutor = {
  exec(args, options) {
    const res = spawnSync("docker", args, {
      cwd: options?.cwd,
      env: options?.env ?? process.env,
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
};

export interface ContainerStartSpec {
  containerName: string;
  imageTag: string;
  workspaceDir: string;
  network: "default" | "none";
  overlayDirs: readonly { hostDir: string; containerPath: string }[];
  envVars: Readonly<Record<string, string>>;
}

export function buildDockerRunArgs(spec: ContainerStartSpec): string[] {
  const args: string[] = [
    "run",
    "-d",
    "--init",
    "--name",
    spec.containerName,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--pids-limit=256",
    "--memory=2g",
    "--cpus=2",
    "--workdir",
    spec.workspaceDir,
  ];
  if (spec.network === "none") {
    args.push("--network=none");
  }
  for (const mount of spec.overlayDirs) {
    args.push("-v", `${mount.hostDir}:${mount.containerPath}:ro`);
  }
  for (const [key, value] of Object.entries(spec.envVars)) {
    args.push("-e", `${key}=${value}`);
  }
  args.push(spec.imageTag, "sleep", "infinity");
  return args;
}

export function buildImageTag(imageCid: string): string {
  const safeSuffix = imageCid
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 24);
  return `ipab-eval-img:${safeSuffix}`;
}

export function ensureDockerImage(
  executor: DockerCommandExecutor,
  options: {
    imageCid: string;
    dockerfilePath: string;
    contextDir: string;
    buildArgs?: Readonly<Record<string, string>>;
    secrets: readonly string[];
  },
): string {
  const tag = buildImageTag(options.imageCid);
  const inspect = executor.exec(["image", "inspect", tag], {
    timeoutMs: 15_000,
  });
  if (inspect.status === 0) {
    return tag;
  }

  const buildArgs: string[] = [
    "build",
    "-t",
    tag,
    "-f",
    options.dockerfilePath,
  ];
  if (options.buildArgs) {
    for (const [k, v] of Object.entries(options.buildArgs)) {
      buildArgs.push("--build-arg", `${k}=${v}`);
    }
  }
  buildArgs.push(options.contextDir);

  const built = executor.exec(buildArgs, { timeoutMs: 600_000 });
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
  return tag;
}
