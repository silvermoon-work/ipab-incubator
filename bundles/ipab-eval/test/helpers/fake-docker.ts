import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DoctorCommandRunner } from "../../src/doctor.js";
import type { DockerCommandExecutor } from "../../src/run/docker.js";

export const okDoctorCommandRunner: DoctorCommandRunner = (cmd, args) => {
  if (cmd === "docker" && args[0] === "--version") {
    return { status: 0, stdout: "Docker version 27.0.0\n", stderr: "" };
  }
  if (cmd === "docker" && args[0] === "version") {
    return { status: 0, stdout: "linux|27.0.0\n", stderr: "" };
  }
  if (cmd === "docker" && args[0] === "info") {
    return { status: 0, stdout: "linux\n", stderr: "" };
  }
  if (cmd === "docker" && args[0] === "ps") {
    return { status: 0, stdout: "", stderr: "" };
  }
  if (cmd === "copilot" && args[0] === "--version") {
    return { status: 0, stdout: "copilot 1.0.0\n", stderr: "" };
  }
  return { status: 1, stdout: "", stderr: "not found" };
};

export interface SimulatedDockerHandle {
  executor: DockerCommandExecutor;
  calls: string[][];
}

function mapContainerPath(
  containerRoot: string,
  containerPath: string,
): string {
  const normalized = containerPath
    .replaceAll("\\", "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  if (!normalized) return containerRoot;
  return join(containerRoot, ...normalized.split("/"));
}

/**
 * In-process DockerCommandExecutor double that faithfully executes
 * `image inspect`, `create`, `start`, `cp`, `exec`, `pause`, `stop`, `rm -f`,
 * and `inspect` against isolated per-container directories under `rootDir`.
 * Used by unit/integration tests on hosts without a live Docker daemon while
 * still verifying the real DockerCommandExecutor boundary and container lifecycle.
 */
export function createSimulatedDockerExecutor(
  rootDir: string,
  imageDigest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
): SimulatedDockerHandle {
  const calls: string[][] = [];
  const containers = new Map<string, string>();

  const executor: DockerCommandExecutor = {
    exec(args, options) {
      calls.push([...args]);
      const [sub] = args;

      if (sub === "image" && args[1] === "inspect") {
        return {
          status: 0,
          stdout: `${imageDigest}\n`,
          stderr: "",
          timedOut: false,
        };
      }

      if (sub === "build") {
        return { status: 0, stdout: "built\n", stderr: "", timedOut: false };
      }

      if (sub === "create") {
        const nameIdx = args.indexOf("--name");
        const name = nameIdx >= 0 ? (args[nameIdx + 1] ?? "c") : "c";
        const cRoot = join(rootDir, `container-${name}`);
        mkdirSync(join(cRoot, "home", "eval"), { recursive: true });
        mkdirSync(join(cRoot, "work", "repo"), { recursive: true });
        mkdirSync(join(cRoot, "work", "trial"), { recursive: true });
        mkdirSync(join(cRoot, "opt", "eval", "harness"), { recursive: true });
        containers.set(name, cRoot);
        return { status: 0, stdout: `${name}\n`, stderr: "", timedOut: false };
      }

      if (sub === "start" || sub === "pause" || sub === "stop") {
        return { status: 0, stdout: "", stderr: "", timedOut: false };
      }

      if (sub === "rm") {
        const name = args[args.length - 1] ?? "";
        const cRoot = containers.get(name);
        if (cRoot) {
          rmSync(cRoot, { recursive: true, force: true });
          containers.delete(name);
        }
        return { status: 0, stdout: "", stderr: "", timedOut: false };
      }

      if (sub === "inspect") {
        const name = args[args.length - 1] ?? "";
        if (containers.has(name)) {
          return {
            status: 0,
            stdout: "running\n",
            stderr: "",
            timedOut: false,
          };
        }
        return {
          status: 1,
          stdout: "",
          stderr: `Error: No such object: ${name}`,
          timedOut: false,
        };
      }

      if (sub === "cp") {
        const src = args[1] ?? "";
        const dest = args[2] ?? "";
        const isContainerRef = (p: string): boolean =>
          p.includes(":") && !/^[A-Za-z]:[\\/]/.test(p);
        if (isContainerRef(dest) && !isContainerRef(src)) {
          const [cName, cPath] = dest.split(":");
          const cRoot = containers.get(cName ?? "");
          if (!cRoot || !cPath) {
            return {
              status: 1,
              stdout: "",
              stderr: `No such container: ${cName ?? ""}`,
              timedOut: false,
            };
          }
          const cleanSrc =
            src.endsWith("/.") || src.endsWith("\\.") ? src.slice(0, -2) : src;
          const mappedDest = mapContainerPath(cRoot, cPath);
          mkdirSync(mappedDest, { recursive: true });
          cpSync(cleanSrc, mappedDest, { recursive: true, force: true });
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        }
        if (isContainerRef(src)) {
          const [cName, cPath] = src.split(":");
          const cRoot = containers.get(cName ?? "");
          if (!cRoot || !cPath) {
            return {
              status: 1,
              stdout: "",
              stderr: `No such container: ${cName ?? ""}`,
              timedOut: false,
            };
          }
          const cleanCPath = cPath.endsWith("/.") ? cPath.slice(0, -2) : cPath;
          const mappedSrc = mapContainerPath(cRoot, cleanCPath);
          if (!existsSync(mappedSrc)) {
            return {
              status: 1,
              stdout: "",
              stderr: `Could not find the file ${cleanCPath} in container ${cName ?? ""}`,
              timedOut: false,
            };
          }
          mkdirSync(dest, { recursive: true });
          cpSync(mappedSrc, dest, { recursive: true, force: true });
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        }
      }

      if (sub === "exec") {
        const idx = args[1] === "-i" ? 2 : 1;
        const cName = args[idx] ?? "";
        const cRoot = containers.get(cName);
        if (!cRoot) {
          return {
            status: 1,
            stdout: "",
            stderr: `No such container: ${cName}`,
            timedOut: false,
          };
        }
        const cmd = args[idx + 1] ?? "";
        const cmdArgs = args.slice(idx + 2);

        if (cmd === "mkdir") {
          const target = cmdArgs[cmdArgs.length - 1] ?? "";
          mkdirSync(mapContainerPath(cRoot, target), { recursive: true });
          return { status: 0, stdout: "", stderr: "", timedOut: false };
        }

        if (cmd === "node") {
          const scriptPath = cmdArgs[0] ?? "";
          const mappedScript = mapContainerPath(cRoot, scriptPath);
          const res = spawnSync(
            process.execPath,
            [mappedScript, ...cmdArgs.slice(1)],
            {
              cwd: mapContainerPath(cRoot, "/work/repo"),
              encoding: "utf8",
              shell: false,
              input: options?.input,
              timeout: options?.timeoutMs,
              env: {
                ...process.env,
                HOME: mapContainerPath(cRoot, "/home/eval"),
                IPAB_EVAL_WORKSPACE: mapContainerPath(cRoot, "/work/repo"),
                IPAB_EVAL_TRIAL_DIR: mapContainerPath(cRoot, "/work/trial"),
                IPAB_EVAL_HARNESS_DIR: mapContainerPath(
                  cRoot,
                  "/opt/eval/harness",
                ),
                IPAB_EVAL_LEDGER_DIR: mapContainerPath(
                  cRoot,
                  "/home/eval/.pmo/projects/acceptance",
                ),
              },
            },
          );
          return {
            status: res.status,
            stdout: res.stdout,
            stderr: res.stderr,
            timedOut:
              (res.error as NodeJS.ErrnoException | undefined)?.code ===
              "ETIMEDOUT",
          };
        }
      }

      return {
        status: 1,
        stdout: "",
        stderr: `Unsupported simulated docker args: ${args.join(" ")}`,
        timedOut: false,
      };
    },
  };

  return { executor, calls };
}
