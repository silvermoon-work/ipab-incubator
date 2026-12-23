import {
  IPAB_EMBED_CAPABILITY,
  IPAB_EMBED_CHANNEL_NAME,
  type EmbedDetachRequest,
  type EmbedDetachResult,
  type EmbedEventsRequest,
  type EmbedEventsResponse,
  type EmbedRpcRequest,
  type EmbedRpcResponse,
  type EmbedSessionHandle,
  type EmbedSessionOpenRequest,
} from "@ipab/mcp-apps-sdk/view";

export type EmbedJsonRpcMessage = Readonly<Record<string, unknown>>;

export interface EmbedChannel {
  readonly channelId: string;
  readonly sessionId: string;
  readonly name: string;
  readonly closed: boolean;
  send(message: EmbedJsonRpcMessage): Promise<void>;
  onMessage(listener: (message: EmbedJsonRpcMessage) => void): () => void;
  onClose(listener: (reason?: string) => void): () => void;
  close(reason?: string): Promise<void>;
}

export interface EmbedChannelContext {
  readonly appCid: string;
  readonly capabilities: ReadonlySet<string>;
  openChannel(
    name: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<EmbedChannel>;
}

export class EmbedAbiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EmbedAbiError";
    this.code = code;
  }
}

export type EmbedOpenResult =
  | {
      readonly available: true;
      readonly ok: true;
      readonly handle: EmbedSessionHandle;
    }
  | {
      readonly available: true;
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly available: false;
      readonly reason: "capability_not_granted";
      readonly appCid: string | null;
      readonly message: string;
    };

export interface EmbedRpcErrorResult {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

export interface EmbedBridge {
  isAvailable(): boolean;
  getAppCid(): string | null;
  getActiveEmbedIds(): readonly string[];
  open(
    request: EmbedSessionOpenRequest,
    signal?: AbortSignal,
  ): Promise<EmbedOpenResult>;
  rpc(
    request: EmbedRpcRequest,
    signal?: AbortSignal,
  ): Promise<EmbedRpcResponse>;
  events(
    request: EmbedEventsRequest,
    signal?: AbortSignal,
  ): Promise<EmbedEventsResponse>;
  detach(
    request: EmbedDetachRequest,
    signal?: AbortSignal,
  ): Promise<EmbedDetachResult>;
  shutdownAll(graceMs: number): Promise<void>;
}

export class EmbedBridgeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EmbedBridgeError";
    this.code = code;
  }
}

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function extractRpcErrorCode(errorObj: Record<string, unknown>): string {
  const data = errorObj["data"];
  if (isRecord(data)) {
    if (typeof data["errorCode"] === "string" && data["errorCode"]) {
      return data["errorCode"];
    }
    if (typeof data["code"] === "string" && data["code"]) {
      return data["code"];
    }
  }
  if (typeof errorObj["code"] === "string" && errorObj["code"]) {
    return errorObj["code"];
  }
  return "OPERATION_FAILED";
}

export function buildCapabilityNotGrantedMessage(
  appCid: string | null,
): string {
  const cidPlaceholder = appCid ?? "<TOWER_VIEWER_CID>";
  return `当前 Daemon 未向本 Tower Viewer 授予 session.embed 嵌入能力。如需启用原生嵌入式 App 渲染，请配置环境变量 IPAB_SESSION_EMBED_ALLOWLIST=${cidPlaceholder} 后重启 IPAB Daemon。`;
}

export function createTowerShutdownHandler(
  embedBridge: Pick<EmbedBridge, "shutdownAll">,
): (request: { readonly graceMs: number }) => Promise<void> {
  return async (request) => {
    await embedBridge.shutdownAll(request.graceMs);
  };
}

export function createEmbedChannelBridge(
  contextProvider: () => EmbedChannelContext | undefined,
): EmbedBridge {
  const activeEmbedIds = new Set<string>();
  const pending = new Map<number, PendingRpc>();
  let channel: EmbedChannel | null = null;
  let channelOpening: Promise<EmbedChannel> | null = null;
  let nextRpcId = 1;

  const isAvailable = (): boolean => {
    const ctx = contextProvider();
    return Boolean(ctx && ctx.capabilities.has(IPAB_EMBED_CAPABILITY));
  };

  const getAppCid = (): string | null => {
    const ctx = contextProvider();
    return ctx?.appCid ?? null;
  };

  const rejectAllPending = (reason: string): void => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(new EmbedBridgeError("CHANNEL_CLOSED", reason));
    }
  };

  const ensureChannel = async (signal?: AbortSignal): Promise<EmbedChannel> => {
    if (channel && !channel.closed) {
      return channel;
    }
    if (channelOpening) {
      return channelOpening;
    }
    const ctx = contextProvider();
    if (!ctx || !ctx.capabilities.has(IPAB_EMBED_CAPABILITY)) {
      throw new EmbedAbiError(
        "CHANNEL_FORBIDDEN",
        buildCapabilityNotGrantedMessage(ctx?.appCid ?? null),
      );
    }

    const opening = ctx
      .openChannel(IPAB_EMBED_CHANNEL_NAME, signal ? { signal } : {})
      .then((opened) => {
        channel = opened;
        opened.onMessage((raw: EmbedJsonRpcMessage) => {
          if (!isRecord(raw)) return;
          const id = raw["id"];
          if (typeof id !== "number") return;
          const entry = pending.get(id);
          if (!entry) return;
          pending.delete(id);

          const err = raw["error"];
          if (isRecord(err)) {
            const code = extractRpcErrorCode(err);
            const msg =
              typeof err["message"] === "string" && err["message"]
                ? err["message"]
                : `Embed channel error (${code})`;
            entry.reject(new EmbedBridgeError(code, msg));
            return;
          }
          entry.resolve(raw["result"]);
        });
        opened.onClose((reason) => {
          if (channel === opened) {
            channel = null;
          }
          activeEmbedIds.clear();
          rejectAllPending(reason ?? "Embed channel closed.");
        });
        return opened;
      })
      .finally(() => {
        channelOpening = null;
      });

    channelOpening = opening;
    return opening;
  };

  const callChannel = async <T>(
    method: "open" | "rpc" | "events" | "detach",
    params: unknown,
    signal?: AbortSignal,
  ): Promise<T> => {
    signal?.throwIfAborted();
    const ch = await ensureChannel(signal);
    const id = nextRpcId++;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        pending.delete(id);
        reject(
          new EmbedBridgeError("OPERATION_ABORTED", "Embed call aborted."),
        );
      };
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      pending.set(id, {
        resolve: (value) => {
          if (signal) signal.removeEventListener("abort", onAbort);
          resolve(value as T);
        },
        reject: (error) => {
          if (signal) signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      });
      void ch
        .send({
          jsonrpc: "2.0",
          id,
          method,
          params,
        })
        .catch((error: unknown) => {
          if (signal) signal.removeEventListener("abort", onAbort);
          const entry = pending.get(id);
          if (entry) {
            pending.delete(id);
            reject(
              error instanceof Error
                ? error
                : new EmbedBridgeError("OPERATION_FAILED", String(error)),
            );
          }
        });
    });
  };

  const assertOwnedEmbedId = (embedId: string): void => {
    if (!activeEmbedIds.has(embedId)) {
      throw new EmbedBridgeError(
        "EMBED_FORBIDDEN",
        `Embed session ${embedId} is not owned by this Tower session.`,
      );
    }
  };

  const open = async (
    request: EmbedSessionOpenRequest,
    signal?: AbortSignal,
  ): Promise<EmbedOpenResult> => {
    const appCid = getAppCid();
    if (!isAvailable()) {
      return {
        available: false,
        reason: "capability_not_granted",
        appCid,
        message: buildCapabilityNotGrantedMessage(appCid),
      };
    }

    try {
      const handle = await callChannel<EmbedSessionHandle>(
        "open",
        request,
        signal,
      );
      activeEmbedIds.add(handle.embedId);
      return {
        available: true,
        ok: true,
        handle,
      };
    } catch (error) {
      if (
        error instanceof EmbedAbiError &&
        error.code === "CHANNEL_FORBIDDEN"
      ) {
        return {
          available: false,
          reason: "capability_not_granted",
          appCid,
          message: buildCapabilityNotGrantedMessage(appCid),
        };
      }
      if (error instanceof EmbedBridgeError) {
        return {
          available: true,
          ok: false,
          code: error.code,
          message: error.message,
        };
      }
      return {
        available: true,
        ok: false,
        code: "OPERATION_FAILED",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const rpc = async (
    request: EmbedRpcRequest,
    signal?: AbortSignal,
  ): Promise<EmbedRpcResponse> => {
    assertOwnedEmbedId(request.embedId);
    return callChannel<EmbedRpcResponse>("rpc", request, signal);
  };

  const events = async (
    request: EmbedEventsRequest,
    signal?: AbortSignal,
  ): Promise<EmbedEventsResponse> => {
    assertOwnedEmbedId(request.embedId);
    return callChannel<EmbedEventsResponse>("events", request, signal);
  };

  const detach = async (
    request: EmbedDetachRequest,
    signal?: AbortSignal,
  ): Promise<EmbedDetachResult> => {
    assertOwnedEmbedId(request.embedId);
    try {
      return await callChannel<EmbedDetachResult>("detach", request, signal);
    } finally {
      activeEmbedIds.delete(request.embedId);
    }
  };

  const closeChannel = async (): Promise<void> => {
    const ch = channel;
    channel = null;
    channelOpening = null;
    if (ch && !ch.closed) {
      try {
        await ch.close("parent_shutdown");
      } catch {
        // Ignore close errors during shutdown.
      }
    }
    rejectAllPending("Embed channel closed during shutdown.");
  };

  const shutdownAll = async (graceMs: number): Promise<void> => {
    const ids = [...activeEmbedIds];
    if (ids.length > 0) {
      const effectiveGrace = Math.max(100, graceMs);
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, effectiveGrace);

      try {
        const detachPromises = ids.map((embedId) =>
          callChannel<EmbedDetachResult>(
            "detach",
            {
              embedId,
              dirtyPolicy: "negotiate-close",
              graceMs: effectiveGrace,
            },
            controller.signal,
          ).catch(() => undefined),
        );
        await Promise.allSettled(detachPromises);
      } finally {
        clearTimeout(timer);
        for (const id of ids) {
          activeEmbedIds.delete(id);
        }
      }
    }
    await closeChannel();
  };

  return {
    isAvailable,
    getAppCid,
    getActiveEmbedIds: () => [...activeEmbedIds],
    open,
    rpc,
    events,
    detach,
    shutdownAll,
  };
}
