import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, join } from "node:path";
import type { DoctorCommandRunner } from "../../src/doctor.js";
import type { DockerCommandExecutor } from "../../src/run/docker.js";
import { encodeTarArchive } from "../../src/run/tar.js";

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
    if (args.includes("--limit")) {
      return {
        status: 125,
        stdout: "",
        stderr: "unknown flag: --limit",
      };
    }
    if (args.includes("-n") && args.includes("1")) {
      return { status: 0, stdout: "", stderr: "" };
    }
    return { status: 125, stdout: "", stderr: "unexpected docker ps args" };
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

function collectTarEntries(
  absPath: string,
  tarPrefix: string,
  out: Map<string, Uint8Array>,
): void {
  const st = lstatSync(absPath);
  if (st.isSymbolicLink()) return;
  if (st.isFile()) {
    out.set(tarPrefix, new Uint8Array(readFileSync(absPath)));
    return;
  }
  if (st.isDirectory()) {
    for (const name of readdirSync(absPath).sort()) {
      collectTarEntries(
        join(absPath, name),
        tarPrefix ? `${tarPrefix}/${name}` : name,
        out,
      );
    }
  }
}

/**
 * In-process DockerCommandExecutor double that faithfully executes
 * `image inspect`, `build`, `create`, `start`, `cp` (both text and tar stdout
 * stream via `execBytes`), `exec`, `pause`, `kill`, `stop`, `rm -f`,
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
  const builtImages = new Map<string, { digest: string; imageCid: string }>();

  const executor: DockerCommandExecutor = {
    execBytes(args) {
      calls.push([...args]);
      const [sub, src, dest] = args;
      if (sub === "cp" && src && dest === "-") {
        const [cName, cPath] = src.split(":");
        const cRoot = containers.get(cName ?? "");
        if (!cRoot || !cPath) {
          return {
            status: 1,
            stdout: new Uint8Array(0),
            stderr: `No such container: ${cName ?? ""}`,
            timedOut: false,
          };
        }
        const cleanCPath = cPath.endsWith("/.") ? cPath.slice(0, -2) : cPath;
        const mappedSrc = mapContainerPath(cRoot, cleanCPath);
        if (!existsSync(mappedSrc)) {
          return {
            status: 1,
            stdout: new Uint8Array(0),
            stderr: `Could not find the file ${cleanCPath} in container ${cName ?? ""}`,
            timedOut: false,
          };
        }
        const entries = new Map<string, Uint8Array>();
        if (cPath.endsWith("/.") && statSync(mappedSrc).isDirectory()) {
          for (const name of readdirSync(mappedSrc).sort()) {
            collectTarEntries(join(mappedSrc, name), name, entries);
          }
        } else {
          const rootName = basename(mappedSrc) || "root";
          collectTarEntries(mappedSrc, rootName, entries);
        }
        return {
          status: 0,
          stdout: encodeTarArchive(entries),
          stderr: "",
          timedOut: false,
        };
      }
      return {
        status: 1,
        stdout: new Uint8Array(0),
        stderr: `Unsupported simulated docker execBytes args: ${args.join(" ")}`,
        timedOut: false,
      };
    },
    exec(args, options) {
      calls.push([...args]);
      const [sub] = args;

      if (sub === "image" && args[1] === "inspect") {
        const tag = args[args.length - 1] ?? "";
        const recorded = builtImages.get(tag);
        if (!recorded) {
          return {
            status: 1,
            stdout: "",
            stderr: `Error: No such image: ${tag}`,
            timedOut: false,
          };
        }
        const fmtIdx = args.indexOf("--format");
        const fmt = fmtIdx >= 0 ? (args[fmtIdx + 1] ?? "") : "";
        if (fmt.includes("ipab-eval.image_cid")) {
          return {
            status: 0,
            stdout: `${recorded.digest}|${recorded.imageCid}\n`,
            stderr: "",
            timedOut: false,
          };
        }
        return {
          status: 0,
          stdout: `${recorded.digest}\n`,
          stderr: "",
          timedOut: false,
        };
      }

      if (sub === "build") {
        const tIdx = args.indexOf("-t");
        const tag = tIdx >= 0 ? (args[tIdx + 1] ?? "") : "";
        let imageCid = "";
        for (let i = 0; i < args.length - 1; i += 1) {
          if (args[i] === "--label") {
            const lbl = args[i + 1] ?? "";
            if (lbl.startsWith("ipab-eval.image_cid=")) {
              imageCid = lbl.slice("ipab-eval.image_cid=".length);
            }
          }
        }
        if (tag) {
          builtImages.set(tag, { digest: imageDigest, imageCid });
        }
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

      if (
        sub === "start" ||
        sub === "pause" ||
        sub === "stop" ||
        sub === "kill"
      ) {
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
        let idx = 1;
        const extraEnv: Record<string, string> = {};
        let workDir: string | undefined;
        while (idx < args.length) {
          const tok = args[idx] ?? "";
          if (tok === "-i" || tok === "-t") {
            idx += 1;
          } else if (tok === "-e") {
            const pair = args[idx + 1] ?? "";
            const eq = pair.indexOf("=");
            if (eq > 0) {
              extraEnv[pair.slice(0, eq)] = pair.slice(eq + 1);
            } else if (pair && options?.env?.[pair] !== undefined) {
              extraEnv[pair] = options.env[pair] ?? "";
            }
            idx += 2;
          } else if (tok === "-w") {
            workDir = args[idx + 1];
            idx += 2;
          } else {
            break;
          }
        }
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
              cwd: mapContainerPath(cRoot, workDir ?? "/work/repo"),
              encoding: "utf8",
              shell: false,
              input: options?.input,
              timeout: options?.timeoutMs,
              env: {
                ...process.env,
                ...extraEnv,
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
