import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { encodeSchema } from "@ipab/bundle";
import { CID } from "multiformats/cid";
import { normalizeEntryPath, type AppContext } from "./context.js";
import formats from "./formats.json" with { type: "json" };

export function parseCanonicalCid(value: string): string {
  if (value.length === 0 || value.trim() !== value) {
    throw new Error("Office Opener requires one exact content Bundle CID.");
  }
  let parsed: CID;
  try {
    parsed = CID.parse(value);
  } catch {
    throw new Error("Office Opener requires one exact content Bundle CID.");
  }
  if (parsed.toString() !== value) {
    throw new Error("Office Opener requires one exact content Bundle CID.");
  }
  return value;
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error("Operation aborted.");
  error.name = "AbortError";
  return error;
}

export async function exportDocument(
  context: Pick<AppContext, "inspectBundle" | "readFile">,
  cid: string,
  options?: { directory?: string; signal?: AbortSignal },
): Promise<string> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError(signal.reason);
  }
  const canonicalCid = parseCanonicalCid(cid);
  const directory =
    options?.directory ??
    (process.env["IPAB_OFFICE_EXPORT_DIR"] ||
      join(homedir(), ".ipab", "office-documents"));
  const bundle = await context.inspectBundle(
    canonicalCid,
    signal ? { signal } : undefined,
  );
  if (bundle.rootCid !== canonicalCid || bundle.cid !== canonicalCid) {
    throw new Error("Office Opener requires one exact content Bundle CID.");
  }
  const entryPath = normalizeEntryPath(bundle.entry);
  let extension: string | undefined;
  for (const [candidate, type] of Object.entries(formats)) {
    if ((await encodeSchema(type)).cid.toString() === bundle.schemaCid) {
      extension = candidate;
      break;
    }
  }
  if (!extension) {
    throw new Error(`Unsupported Office Bundle type: ${bundle.schemaCid}`);
  }
  if (signal?.aborted) {
    throw createAbortError(signal.reason);
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const folder = await mkdtemp(join(directory, "document-"));
  const file = join(folder, `document.${extension}`);
  try {
    const stream = await context.readFile(
      bundle.cid,
      entryPath,
      signal ? { signal } : undefined,
    );
    const writeStream = createWriteStream(file, { flags: "wx", mode: 0o600 });
    if (signal) {
      await pipeline(Readable.fromWeb(stream), writeStream, { signal });
    } else {
      await pipeline(Readable.fromWeb(stream), writeStream);
    }
    return file;
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

export async function openDocument(
  file: string,
  platform: NodeJS.Platform = process.platform,
  options?: { signal?: AbortSignal },
): Promise<void> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError(signal.reason);
  }
  let command: string;
  let args: string[];
  const override = process.env["IPAB_OFFICE_OPEN_COMMAND"]?.trim();
  if (override) {
    if (override.startsWith("[")) {
      const parsed: unknown = JSON.parse(override);
      if (
        !Array.isArray(parsed) ||
        parsed.length === 0 ||
        !parsed.every(
          (item): item is string => typeof item === "string" && item.length > 0,
        )
      ) {
        throw new Error(
          "IPAB_OFFICE_OPEN_COMMAND must be a non-empty string or JSON string array.",
        );
      }
      command = parsed[0]!;
      args = [...parsed.slice(1), file];
    } else {
      command = override;
      args = [file];
    }
  } else if (platform === "win32") {
    command = "powershell.exe";
    args = [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:IPAB_OFFICE_DOCUMENT",
    ];
  } else if (platform === "darwin") {
    command = "open";
    args = ["--", file];
  } else if (platform === "linux") {
    command = "xdg-open";
    args = [file];
  } else {
    throw new Error(`Unsupported operating system: ${platform}`);
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, IPAB_OFFICE_DOCUMENT: file },
    });
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      child.kill();
      reject(createAbortError(signal?.reason));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.once("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    });
    child.once("close", (code, closeSignal) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `${command} failed (${closeSignal ?? code}); local copy retained at ${file}`,
          ),
        );
      }
    });
  });
}
