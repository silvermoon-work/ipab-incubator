import { execFile } from "node:child_process";
import {
  createHash,
  generateKeyPairSync,
  sign as cryptoSign,
  type KeyObject,
} from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { spawnKernel } from "@ipab/kernel";
import {
  KernelClient,
  type Manifest,
  type PublicJwk,
  type Snapshot,
} from "@ipab/kernel-client";

interface Ed25519Identity {
  readonly publicJwk: PublicJwk;
  readonly privateKey: KeyObject;
  readonly keyId: string;
}

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: unknown;
  _meta?: {
    ui?: {
      visibility?: string[];
      resourceUri?: string;
      assetEntry?: string;
    };
  };
}

export interface McpToolResult {
  content?: Array<{
    type: string;
    text?: string;
    mimeType?: string;
    data?: string;
  }>;
  structuredContent?: unknown;
  isError?: boolean;
}

export interface McpResourceResult {
  contents: Array<{
    uri: string;
    text?: string;
    mimeType?: string;
    _meta?: {
      ui?: {
        assetEntry?: string;
      };
    };
  }>;
}

export interface KernelRawSession {
  readonly sessionId: string;
  readonly appCid: string;
  requestJson(message: unknown, timeoutMilliseconds?: number): Promise<unknown>;
  requestRaw(
    bytes: Uint8Array,
    timeoutMilliseconds?: number,
  ): Promise<Uint8Array>;
  inspect(): Promise<Snapshot>;
  stop(): Promise<Snapshot>;
  waitForExit(timeoutMs?: number): Promise<Snapshot>;
}

export interface KernelMcpSession {
  readonly sessionId: string;
  readonly appCid: string;
  listTools(): Promise<McpToolDefinition[]>;
  callTool(
    tool: string,
    args?: Record<string, unknown>,
    options?: { caller?: "model" | "app" },
  ): Promise<McpToolResult>;
  readResource(uri: string): Promise<McpResourceResult>;
  inspect(): Promise<Snapshot>;
  stop(): Promise<Snapshot>;
  waitForExit(timeoutMs?: number): Promise<Snapshot>;
}

function generateEd25519Identity(): Ed25519Identity {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as {
    kty: string;
    crv: string;
    x: string;
  };
  const publicJwk: PublicJwk = { kty: "OKP", crv: "Ed25519", x: jwk.x };
  const canonical = JSON.stringify({
    crv: "Ed25519",
    kty: "OKP",
    x: publicJwk.x,
  });
  const keyId = createHash("sha256").update(canonical).digest("base64url");
  return { publicJwk, privateKey, keyId };
}

function signJws(
  signer: Ed25519Identity,
  typ: "ipab-roster-v1+jws" | "ipab-decision-v1+jws",
  payload: Record<string, unknown>,
): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: "EdDSA", kid: signer.keyId, typ }),
    "utf8",
  ).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "ascii");
  const sigB64 = cryptoSign(null, signingInput, signer.privateKey).toString(
    "base64url",
  );
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

function signRoster(
  root: Ed25519Identity,
  generation: string,
  epoch: string,
  members: readonly { deviceId: string; key: PublicJwk }[],
): string {
  const sorted = [...members].sort((a, b) =>
    a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0,
  );
  return signJws(root, "ipab-roster-v1+jws", {
    root: root.keyId,
    generation,
    epoch,
    members: sorted,
  });
}

function signApprove(
  issuer: Ed25519Identity,
  rootKeyId: string,
  epoch: string,
  appCid: string,
  deviceId: string | null,
  counter: string,
  barrier: string,
): string {
  return signJws(issuer, "ipab-decision-v1+jws", {
    root: rootKeyId,
    epoch,
    appCid,
    deviceId,
    action: "approve",
    counter,
    barrier,
  });
}

function encodeJsonRpcPayload(message: Record<string, unknown>): {
  data: string;
} {
  return {
    data: Buffer.from(JSON.stringify(message), "utf8").toString("base64url"),
  };
}

function decodeJsonRpcPayload(payload: { data: string }): unknown {
  return JSON.parse(Buffer.from(payload.data, "base64url").toString("utf8"));
}

async function readStreamToBuffer(
  stream: AsyncIterable<Buffer | Uint8Array>,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function readVarint(
  bytes: Uint8Array,
  offset: number,
): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos]!;
    pos += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
  }
  throw new Error("Unexpected EOF while reading CAR varint");
}

function stripNonUnixFsCarBlocks(carBytes: Uint8Array): Uint8Array {
  const header = readVarint(carBytes, 0);
  let pos = header.next + header.value;
  const chunks: Uint8Array[] = [carBytes.subarray(0, pos)];

  while (pos < carBytes.length) {
    const sectionStart = pos;
    const section = readVarint(carBytes, pos);
    const sectionEnd = section.next + section.value;
    const cidStart = section.next;
    let keep = true;
    if (carBytes[cidStart] === 0x01) {
      const codec = readVarint(carBytes, cidStart + 1).value;
      if (codec !== 0x70 && codec !== 0x55) {
        keep = false;
      }
    }
    if (keep) {
      chunks.push(carBytes.subarray(sectionStart, sectionEnd));
    }
    pos = sectionEnd;
  }

  return Buffer.concat(chunks);
}

export async function mcpFixture(
  cli?: string,
  options?: { env?: NodeJS.ProcessEnv },
) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "ipab-kernel-test-")),
  );
  const stateDir = join(root, "state");
  const trustDir = join(root, "trust");
  await mkdir(stateDir, { recursive: true });
  await mkdir(trustDir, { recursive: true });

  const rootIdentity = generateEd25519Identity();
  const deviceIdentity = generateEd25519Identity();
  const rootJwkPath = join(trustDir, "root.jwk.json");
  await writeFile(rootJwkPath, JSON.stringify(rootIdentity.publicJwk), "utf8");
  await chmod(rootJwkPath, 0o400);

  const kernel = spawnKernel(
    [
      "--state-dir",
      stateDir,
      "--trust-root",
      rootJwkPath,
      "--init-trust",
      "--node-bin",
      process.execPath,
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      ...(options?.env ? { env: options.env } : {}),
    },
  );

  let diagnostic = "";
  kernel.stdout?.on("data", (chunk: Buffer) => {
    diagnostic += chunk.toString();
  });
  kernel.stderr?.on("data", (chunk: Buffer) => {
    diagnostic += chunk.toString();
  });
  const exited = new Promise<void>((resolve, reject) => {
    kernel.once("error", reject);
    kernel.once("close", () => {
      resolve();
    });
  });

  const client = new KernelClient({ stateDir });
  const approvedApps = new Set<string>();
  const activeSessions = new Set<string>();
  let decisionCounter = 0;

  const close = async () => {
    const errors: unknown[] = [];
    for (const cleanup of [
      async () => {
        for (const sessionId of activeSessions) {
          try {
            const snap = await client.session.inspect({ sessionId });
            if (snap.process.state.kind !== "exited") {
              await client.session.stop({ sessionId });
            }
          } catch {
            // Best-effort cleanup of already-exited sessions.
          }
        }
        activeSessions.clear();
      },
      async () => {
        if (kernel.exitCode === null && kernel.signalCode === null) {
          kernel.kill();
        }
        await exited;
      },
      async () => {
        await chmod(rootJwkPath, 0o600).catch(() => undefined);
        await rm(root, { recursive: true, force: true, maxRetries: 5 });
      },
    ]) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, "Test Kernel cleanup failed");
    }
  };

  try {
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (kernel.exitCode !== null || Date.now() >= deadline) {
        throw new Error(`Test Kernel failed to start: ${diagnostic}`);
      }
      try {
        await client.kernel.ping();
        break;
      } catch {
        await delay(50);
      }
    }

    const kernelInfo = await client.kernel.inspect();
    await client.trust.install({
      roster: signRoster(rootIdentity, "1", "1", [
        { deviceId: kernelInfo.deviceId, key: deviceIdentity.publicJwk },
      ]),
    });

    const cliStateDir = join(root, "cli-state");

    const runCli = async (args: string[]): Promise<unknown> => {
      if (!cli) {
        throw new Error("CLI path was not provided to mcpFixture");
      }
      const result = await promisify(execFile)(
        process.execPath,
        [cli, "--state-dir", cliStateDir, ...args, "--json"],
        { timeout: 30_000 },
      );
      return JSON.parse(result.stdout) as unknown;
    };

    let commitCounter = 0;
    const collectTreeFiles = async (
      rootCid: string,
      dirPath: string,
      into: Map<string, Uint8Array>,
    ): Promise<void> => {
      let after: string | null = null;
      for (;;) {
        const page = await client.content.list({
          target: { root: rootCid, path: dirPath },
          after,
          limit: 256,
        });
        for (const entry of page.entries) {
          const fullPath =
            dirPath === "/" ? `/${entry.name}` : `${dirPath}/${entry.name}`;
          if (entry.kind === "file" || entry.kind === "block") {
            into.set(
              fullPath.slice(1),
              await readBundleFile(rootCid, fullPath),
            );
          } else {
            await collectTreeFiles(rootCid, fullPath, into);
          }
        }
        if (page.next === null) break;
        after = page.next;
      }
    };

    const commitFilesAsDir = async (
      category: string,
      files: Map<string, Uint8Array>,
    ): Promise<{
      cid: string;
      inspected: Awaited<ReturnType<typeof client.content.inspect>>;
    }> => {
      commitCounter += 1;
      const prefix = `/_${category}/item-${commitCounter}`;
      const changes: Array<{
        kind: "bind";
        path: string;
        cid: string;
        expect: { kind: "any" };
      }> = [];
      for (const [relPath, bytes] of files) {
        const uploaded = await client.uploadFile(bytes);
        changes.push({
          kind: "bind",
          path: `${prefix}/${relPath}`,
          cid: uploaded.cid,
          expect: { kind: "any" },
        });
      }
      const committed = await client.content.commit({
        expectedHead: null,
        changes,
      });
      const inspected = await client.content.inspect({
        target: { root: committed.headCid, path: prefix },
      });
      return { cid: inspected.cid, inspected };
    };

    const importCar = async (carPath: string): Promise<string> => {
      const raw = await readFile(carPath);
      const filtered = stripNonUnixFsCarBlocks(raw);
      const receipt = await client.uploadCar(filtered);
      const inspected = await client.content.inspect({
        target: { root: receipt.cid, path: "/" },
      });
      if (
        inspected.node.kind === "directory" &&
        inspected.node.invalidManifest
      ) {
        const files = new Map<string, Uint8Array>();
        await collectTreeFiles(receipt.cid, "/", files);
        if (files.has(".bundle.yaml")) {
          const normalized = await commitFilesAsDir("imports", files);
          return normalized.cid;
        }
      }
      return receipt.cid;
    };

    const appCarCache = new Map<string, string>();
    const importAppCar = async (
      carPath: string,
      importOptions?: { env?: Record<string, string> },
    ): Promise<string> => {
      const envEntries = importOptions?.env
        ? Object.entries(importOptions.env).sort(([a], [b]) =>
            a.localeCompare(b),
          )
        : [];
      const cacheKey =
        envEntries.length > 0
          ? `${carPath}\0${JSON.stringify(envEntries)}`
          : carPath;
      const cached = appCarCache.get(cacheKey);
      if (cached) return cached;
      const rawCid = await importCar(carPath);
      const inspected = await client.content.inspect({
        target: { root: rawCid, path: "/" },
      });
      if (
        envEntries.length === 0 &&
        inspected.node.kind === "bundle" &&
        inspected.node.manifest.entry.endsWith(".mjs")
      ) {
        appCarCache.set(cacheKey, rawCid);
        return rawCid;
      }

      const appJsonBytes = await readBundleFile(rawCid, "app.json");
      const appJson = JSON.parse(appJsonBytes.toString("utf8")) as {
        name?: string;
        description?: string;
        entry?: string;
      };
      const entryPath = appJson.entry ?? "resources/app.cjs";
      const envBootstrap =
        envEntries.length > 0
          ? `Object.assign(process.env, ${JSON.stringify(Object.fromEntries(envEntries))});\n`
          : "";
      const files = new Map<string, Uint8Array>([
        [
          ".bundle.yaml",
          Buffer.from(
            [
              `title: ${JSON.stringify(appJson.name ?? "IPAB App")}`,
              `description: ${JSON.stringify(appJson.description ?? "Kernel executable app bundle")}`,
              "entry: index.mjs",
              "type: type.yaml",
              "",
            ].join("\n"),
            "utf8",
          ),
        ],
        ["type.yaml", Buffer.from("contentType: text/javascript\n", "utf8")],
        [
          "index.mjs",
          Buffer.from(
            `${envBootstrap}import { createRequire } from "node:module";\ncreateRequire(import.meta.url)(${JSON.stringify(`./${entryPath}`)});\n`,
            "utf8",
          ),
        ],
      ]);

      await collectTreeFiles(rawCid, "/resources", files);

      const { cid, inspected: bundleNode } = await commitFilesAsDir(
        "apps",
        files,
      );
      if (bundleNode.node.kind !== "bundle") {
        throw new Error(
          `Expected wrapped app bundle, got ${bundleNode.node.kind}`,
        );
      }
      appCarCache.set(cacheKey, cid);
      return cid;
    };

    const approveApp = async (appCid: string): Promise<void> => {
      if (approvedApps.has(appCid)) return;
      const verdict = await client.trust.evaluate({
        appCid,
        deviceId: kernelInfo.deviceId,
      });
      decisionCounter += 1;
      await client.trust.apply({
        decision: signApprove(
          deviceIdentity,
          rootIdentity.keyId,
          verdict.epoch,
          appCid,
          null,
          String(decisionCounter),
          verdict.barrier,
        ),
      });
      approvedApps.add(appCid);
    };

    const inspectBundle = async (
      cid: string,
    ): Promise<{ schemaCid: string; manifest: Manifest }> => {
      const inspected = await client.content.inspect({
        target: { root: cid, path: "/" },
      });
      if (inspected.node.kind !== "bundle") {
        throw new Error(
          `Expected bundle at ${cid}, got ${inspected.node.kind}`,
        );
      }
      return {
        schemaCid: inspected.node.tid,
        manifest: inspected.node.manifest,
      };
    };

    const readBundleFile = async (
      cid: string,
      filePath: string,
    ): Promise<Buffer> => {
      const normalized = filePath.startsWith("/") ? filePath : `/${filePath}`;
      const result = await client.downloadFile({
        target: { root: cid, path: normalized },
      });
      return readStreamToBuffer(result.stream);
    };

    const bindPath = async (
      bindTargetPath: string,
      cid: string,
    ): Promise<void> => {
      const normalized = bindTargetPath.startsWith("/")
        ? bindTargetPath
        : `/${bindTargetPath}`;
      await client.content.commit({
        expectedHead: null,
        changes: [
          {
            kind: "bind",
            path: normalized,
            cid,
            expect: { kind: "any" },
          },
        ],
      });
    };

    const startMcpSession = async (
      appCarOrCid: string,
      argv: string[] = [],
    ): Promise<KernelMcpSession> => {
      const appCid = appCarOrCid.endsWith(".car")
        ? await importAppCar(appCarOrCid)
        : appCarOrCid;
      await approveApp(appCid);
      const effectiveArgv = argv.some(
        (arg) => arg === "--app-cid" || arg.startsWith("--app-cid="),
      )
        ? argv
        : ["--app-cid", appCid, ...argv];
      const started = await client.session.start({
        appCid,
        argv: effectiveArgv,
      });
      const { sessionId } = started.process;
      activeSessions.add(sessionId);

      let rpcId = 0;
      const sendRpc = async (
        method: string,
        params: Record<string, unknown> = {},
        timeoutMilliseconds = 30_000,
      ): Promise<unknown> => {
        rpcId += 1;
        const response = await client.session.request({
          sessionId,
          payload: encodeJsonRpcPayload({
            jsonrpc: "2.0",
            id: rpcId,
            method,
            params,
          }),
          timeoutMilliseconds,
        });
        const decoded = decodeJsonRpcPayload(response) as {
          result?: unknown;
          error?: { code?: number; message?: string; data?: unknown };
        };
        if (decoded.error) {
          throw new Error(
            `MCP ${method} failed (${String(decoded.error.code ?? "unknown")}): ${decoded.error.message ?? JSON.stringify(decoded.error)}`,
          );
        }
        return decoded.result;
      };

      await sendRpc("initialize", {
        protocolVersion: "2025-03-26",
        clientInfo: { name: "incubator-kernel-test", version: "1.0.0" },
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": {
              mimeTypes: ["text/html;profile=mcp-app"],
            },
          },
        },
      });
      await client.session.notify({
        sessionId,
        payload: encodeJsonRpcPayload({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }),
      });

      const toolsResult = (await sendRpc("tools/list")) as {
        tools: McpToolDefinition[];
      };
      const toolMap = new Map<string, McpToolDefinition>(
        toolsResult.tools.map((tool) => [tool.name, tool]),
      );

      return {
        sessionId,
        appCid,
        async listTools() {
          const result = (await sendRpc("tools/list")) as {
            tools: McpToolDefinition[];
          };
          toolMap.clear();
          for (const tool of result.tools) {
            toolMap.set(tool.name, tool);
          }
          return result.tools;
        },
        async callTool(
          tool: string,
          args: Record<string, unknown> = {},
          options?: { caller?: "model" | "app" },
        ) {
          if (options?.caller) {
            const def = toolMap.get(tool);
            const visibility = def?._meta?.ui?.visibility ?? ["model", "app"];
            if (!visibility.includes(options.caller)) {
              return {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: `Tool ${tool} is not visible to ${options.caller}`,
                  },
                ],
              };
            }
          }
          return (await sendRpc("tools/call", {
            name: tool,
            arguments: args,
          })) as McpToolResult;
        },
        async readResource(uri: string) {
          return (await sendRpc("resources/read", {
            uri,
          })) as McpResourceResult;
        },
        async inspect() {
          return client.session.inspect({ sessionId });
        },
        async stop() {
          return client.session.stop({ sessionId });
        },
        async waitForExit(timeoutMs = 10_000) {
          const waitDeadline = Date.now() + timeoutMs;
          for (;;) {
            const snap = await client.session.inspect({ sessionId });
            if (snap.process.state.kind === "exited") {
              activeSessions.delete(sessionId);
              return snap;
            }
            if (Date.now() >= waitDeadline) {
              throw new Error(
                `Session ${sessionId} did not exit within ${String(timeoutMs)}ms`,
              );
            }
            await delay(50);
          }
        },
      };
    };

    const startRawSession = async (
      appCarOrCid: string,
      argv: string[] = [],
      sessionOptions?: { injectAppCid?: boolean },
    ): Promise<KernelRawSession> => {
      const appCid = appCarOrCid.endsWith(".car")
        ? await importAppCar(appCarOrCid)
        : appCarOrCid;
      await approveApp(appCid);
      const effectiveArgv =
        sessionOptions?.injectAppCid &&
        !argv.some((arg) => arg === "--app-cid" || arg.startsWith("--app-cid="))
          ? ["--app-cid", appCid, ...argv]
          : [...argv];
      const started = await client.session.start({
        appCid,
        argv: effectiveArgv,
      });
      const { sessionId } = started.process;
      activeSessions.add(sessionId);

      return {
        sessionId,
        appCid,
        async requestJson(message: unknown, timeoutMilliseconds = 30_000) {
          const response = await client.session.request({
            sessionId,
            payload: {
              data: Buffer.from(JSON.stringify(message), "utf8").toString(
                "base64url",
              ),
            },
            timeoutMilliseconds,
          });
          return decodeJsonRpcPayload(response);
        },
        async requestRaw(bytes: Uint8Array, timeoutMilliseconds = 30_000) {
          const response = await client.session.request({
            sessionId,
            payload: {
              data: Buffer.from(bytes).toString("base64url"),
            },
            timeoutMilliseconds,
          });
          return Buffer.from(response.data, "base64url");
        },
        async inspect() {
          return client.session.inspect({ sessionId });
        },
        async stop() {
          return client.session.stop({ sessionId });
        },
        async waitForExit(timeoutMs = 10_000) {
          const waitDeadline = Date.now() + timeoutMs;
          for (;;) {
            const snap = await client.session.inspect({ sessionId });
            if (snap.process.state.kind === "exited") {
              activeSessions.delete(sessionId);
              return snap;
            }
            if (Date.now() >= waitDeadline) {
              throw new Error(
                `Session ${sessionId} did not exit within ${String(timeoutMs)}ms`,
              );
            }
            await delay(50);
          }
        },
      };
    };

    return {
      root,
      stateDir,
      client,
      importCar,
      importAppCar,
      approveApp,
      inspectBundle,
      readBundleFile,
      bindPath,
      startMcpSession,
      startRawSession,
      close,
      command: runCli,
    };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Test Kernel setup and cleanup failed",
        { cause: cleanupError },
      );
    }
    throw error;
  }
}
