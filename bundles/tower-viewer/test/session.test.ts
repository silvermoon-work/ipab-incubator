import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { encodeSchema } from "@ipab/bundle";
import {
  KernelApiError,
  KernelProtocolError,
  type KernelClient,
} from "@ipab/kernel-client";
import type { ViewerBundleReader } from "@ipab/viewer-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import {
  createTowerViewer,
  supportedTypes,
  TOWER_VIEW_URI,
  towerViewer,
} from "../src/server/app.js";
import {
  createEditableViewerMcpServer as createViewerMcpServer,
  createEditableViewerSession as createViewerSession,
  type EditableFilePatch as ViewerFilePatch,
  type EditableViewerStorage as ViewerStorage,
} from "../src/server/editable-runtime.js";
import {
  createEmbedChannelBridge,
  createTowerShutdownHandler,
  EmbedAbiError as IpabAbiError,
  type EmbedChannel as IpabChannel,
  type EmbedChannelContext as IpabAppContext,
  type EmbedJsonRpcMessage as JsonRpcMessage,
} from "../src/server/embed-bridge.js";
import { createTowerCodec } from "../src/server/format.js";
import {
  createBundleInspector,
  createKernelVfsSource,
  normalizeVfsPath,
  type VfsNode,
  type VfsSource,
} from "../src/server/inspector.js";
import {
  DEFAULT_BLUEPRINT_BUNDLE_TYPE,
  materializeBlueprintBundle,
} from "../src/shared/blueprint-bundle.js";
import {
  createEmptyLayerMeta,
  hashTowerModel,
  type BlueprintInspection,
  type BlueprintLayer,
  type BlueprintSlotMeta,
  type DeliverablePreviewCard,
  type FocusState,
  type LayerDeliverableMeta,
  type TowerBlueprint,
} from "../src/shared/model.js";
import {
  createHeteroDemoBlueprint,
  createHeteroTowerDemoModel,
  SLOT_V1,
} from "../src/shared/samples.js";
import { encodeYaml, parseYaml, stringifyYaml } from "../src/shared/yaml.js";
import {
  buildFocusModelContext,
  createRuntimeTowerClient,
  snapshotFromViewState,
  type TowerSnapshot,
} from "../src/web/api.js";

const BUNDLE_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));

const NOTE_SCHEMA = {
  contentType: "application/json",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "text"],
    properties: {
      title: { type: "string" },
      text: { type: "string" },
    },
  },
} as const;

const UML_SCHEMA = {
  contentType: "application/json",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["kind"],
    properties: { kind: { const: "uml" } },
  },
} as const;

const WEEKLY_SCHEMA = {
  contentType: "application/json",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "title"],
    properties: { kind: { const: "weekly" }, title: { type: "string" } },
  },
} as const;

// Minimal valid 1x1 PNG bytes
const VALID_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);

function toStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function createMockEmbedChannel(
  handler: (
    method: string,
    params: unknown,
  ) => Promise<{
    result?: unknown;
    error?: { code: number; message: string; data?: Record<string, unknown> };
  }>,
) {
  const listeners = new Set<(msg: JsonRpcMessage) => void>();
  const closeListeners = new Set<(reason?: string) => void>();
  const sent: JsonRpcMessage[] = [];
  let closed = false;

  const channel: IpabChannel = {
    channelId: "ch-embed-1",
    sessionId: "sess-tower-1",
    name: "ipab.embed/v1",
    get closed() {
      return closed;
    },
    async send(msg) {
      sent.push(msg);
      const id = msg["id"] as number;
      const method = msg["method"] as string;
      const params = msg["params"];
      const response = await handler(method, params);
      const frame: JsonRpcMessage = response.error
        ? { jsonrpc: "2.0", id, error: response.error }
        : { jsonrpc: "2.0", id, result: response.result };
      for (const listener of listeners) {
        listener(frame);
      }
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onClose(listener) {
      closeListeners.add(listener);
      return () => {
        closeListeners.delete(listener);
      };
    },
    close(reason) {
      closed = true;
      for (const listener of closeListeners) listener(reason);
      return Promise.resolve();
    },
  };

  return { channel, sent };
}

function makeMockAppContext(options: {
  readonly appCid?: string;
  readonly capabilities: readonly string[];
  readonly openChannel?: IpabAppContext["openChannel"];
  readonly vfs?: VfsSource;
}): IpabAppContext & VfsSource {
  return {
    appCid: options.appCid ?? "bafybei-tower-viewer-cid-001",
    capabilities: new Set(options.capabilities),
    get: (target, path, opts) =>
      options.vfs
        ? options.vfs.get(target, path, opts)
        : Promise.reject(new Error("No VFS")),
    openChannel:
      options.openChannel ??
      (() =>
        Promise.reject(new IpabAbiError("CHANNEL_FORBIDDEN", "Not granted"))),
  };
}

describe(
  "ipab.embed/v1 channel forwarding, scoped-app boundary, and shutdown cleanup",
  { tags: ["mock"] },
  () => {
    it("declares session.embed in ipab.yaml and forwards open/rpc/events/detach with strict ownership checks", async () => {
      const ipabYaml = readFileSync(resolve(BUNDLE_ROOT, "ipab.yaml"), "utf8");
      expect(ipabYaml).toContain("session.embed");

      const { channel, sent } = createMockEmbedChannel((method, params) => {
        const p = params as Record<string, unknown>;
        if (method === "open") {
          if (p["kind"] === "session" || p["target"] === "builtin://console") {
            return Promise.resolve({
              error: {
                code: -32000,
                message: "scoped-app cannot attach session",
                data: { errorCode: "EMBED_FORBIDDEN" },
              },
            });
          }
          if (p["target"] === "bafy-no-app") {
            return Promise.resolve({
              error: {
                code: -32000,
                message: "no app bound",
                data: { errorCode: "EMBED_NO_APP_BOUND" },
              },
            });
          }
          if (p["target"] === "bafy-quota") {
            return Promise.resolve({
              error: {
                code: -32000,
                message: "quota exceeded",
                data: { errorCode: "EMBED_QUOTA_EXCEEDED" },
              },
            });
          }
          return Promise.resolve({
            result: {
              embedId: "embed-1",
              childSessionId: "child-1",
              attachMode: "ephemeral_spawn",
              status: "active",
              readOnly: Boolean(p["readOnly"]),
              uiKind: "mcp-app",
              viewUri: "ui://note/editor",
              frameUrl: "http://127.0.0.1:4123/ui/r/cidA1/?viewGrant=g1",
              embedShellUrl: "http://127.0.0.1:4123/embed/embed-1",
              webUrl: "http://127.0.0.1:4123/s/child-1",
              prefersBorder: true,
            },
          });
        }
        if (method === "rpc") {
          const payload = p["payload"] as {
            params?: { name?: string };
          };
          if (payload.params?.name === "save") {
            return Promise.resolve({
              error: {
                code: -32000,
                message: "read-only embed",
                data: { errorCode: "EMBED_READ_ONLY" },
              },
            });
          }
          return Promise.resolve({
            result: {
              embedId: p["embedId"],
              payload: { jsonrpc: "2.0", id: 1, result: { ok: true } },
            },
          });
        }
        if (method === "events") {
          return Promise.resolve({
            result: {
              embedId: p["embedId"],
              seq: 1,
              snapshot: {
                sessionId: "child-1",
                mode: "open",
                status: "active",
                target: "bafy-d1",
                bundleCid: "bafy-d1",
                appCid: "bafy-a1",
                readOnly: true,
                confirmedCid: "bafy-d1",
                dirty: false,
                pendingDraft: null,
                webUrl: null,
                viewUri: "ui://note/editor",
                preferredViewUri: "ui://note/editor",
                views: [],
                updatedAt: "2026-12-15T06:00:00.000Z",
              },
              events: [],
            },
          });
        }
        return Promise.resolve({
          result: {
            embedId: p["embedId"],
            childSessionId: "child-1",
            outcome: { kind: "detached" },
          },
        });
      });

      const openChannel = vi.fn(() => Promise.resolve(channel));
      const ctx = makeMockAppContext({
        capabilities: ["session.embed"],
        openChannel,
      });
      const bridge = createEmbedChannelBridge(() => ctx);
      expect(bridge.isAvailable()).toBe(true);
      expect(openChannel).not.toHaveBeenCalled();

      const opened = await bridge.open({
        kind: "target",
        target: "bafy-d1",
        appCid: "bafy-a1",
        readOnly: true,
      });
      expect(opened.available && opened.ok).toBe(true);
      expect(bridge.getActiveEmbedIds()).toEqual(["embed-1"]);

      const rpcOk = await bridge.rpc({
        embedId: "embed-1",
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(rpcOk.embedId).toBe("embed-1");

      const ev = await bridge.events({ embedId: "embed-1", afterSeq: 0 });
      expect(ev.seq).toBe(1);

      const sentBefore = sent.length;
      await expect(
        bridge.rpc({
          embedId: "embed-unknown",
          payload: { jsonrpc: "2.0", id: 2, method: "tools/list" },
        }),
      ).rejects.toThrow(/not owned/);
      await expect(bridge.events({ embedId: "embed-unknown" })).rejects.toThrow(
        /not owned/,
      );
      await expect(bridge.detach({ embedId: "embed-unknown" })).rejects.toThrow(
        /not owned/,
      );
      expect(sent.length).toBe(sentBefore);

      await expect(
        bridge.rpc({
          embedId: "embed-1",
          payload: {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "save" },
          },
        }),
      ).rejects.toMatchObject({ code: "EMBED_READ_ONLY" });

      expect(
        await bridge.open({ kind: "session", sessionId: "s-other" }),
      ).toMatchObject({ available: true, ok: false, code: "EMBED_FORBIDDEN" });
      expect(
        await bridge.open({ kind: "target", target: "bafy-no-app" }),
      ).toMatchObject({
        available: true,
        ok: false,
        code: "EMBED_NO_APP_BOUND",
      });
      expect(
        await bridge.open({ kind: "target", target: "bafy-quota" }),
      ).toMatchObject({
        available: true,
        ok: false,
        code: "EMBED_QUOTA_EXCEEDED",
      });

      const detached = await bridge.detach({
        embedId: "embed-1",
        dirtyPolicy: "negotiate-close",
      });
      expect(detached.outcome.kind).toBe("detached");
      expect(bridge.getActiveEmbedIds()).toEqual([]);
    });

    it("degrades with host-unsupported message when capability is absent or CHANNEL_FORBIDDEN, and cleans up active embeds on shutdown", async () => {
      const noCapCtx = makeMockAppContext({
        appCid: "bafybei-tower-v3-cid",
        capabilities: [],
      });
      const noCapBridge = createEmbedChannelBridge(() => noCapCtx);
      expect(noCapBridge.isAvailable()).toBe(false);
      const res1 = await noCapBridge.open({
        kind: "target",
        target: "bafy-d1",
      });
      expect(res1).toMatchObject({
        available: false,
        reason: "capability_not_granted",
        appCid: "bafybei-tower-v3-cid",
      });
      if (!res1.available) {
        expect(res1.message).toContain("当前宿主不支持 session.embed");
        expect(res1.message).not.toContain("IPAB_SESSION_EMBED_ALLOWLIST");
      }

      const forbiddenCtx = makeMockAppContext({
        appCid: "bafybei-tower-forbidden",
        capabilities: ["session.embed"],
        openChannel: () =>
          Promise.reject(
            new IpabAbiError("CHANNEL_FORBIDDEN", "Allowlist rejected"),
          ),
      });
      const forbiddenBridge = createEmbedChannelBridge(() => forbiddenCtx);
      expect(
        await forbiddenBridge.open({ kind: "target", target: "bafy-d1" }),
      ).toMatchObject({ available: false, reason: "capability_not_granted" });

      // Shutdown cleanup
      const detachCalls: string[] = [];
      let idx = 0;
      const ids = ["embed-a", "embed-b"];
      const { channel } = createMockEmbedChannel((method, params) => {
        const p = params as Record<string, unknown>;
        if (method === "open") {
          const embedId = ids[idx++]!;
          return Promise.resolve({
            result: {
              embedId,
              childSessionId: `child-${embedId}`,
              attachMode: "ephemeral_spawn",
              status: "active",
              readOnly: false,
              uiKind: "mcp-app",
              viewUri: "ui://test",
              frameUrl: "http://127.0.0.1:4123/ui/r/x/?viewGrant=1",
              embedShellUrl: "http://127.0.0.1:4123/embed/x",
              webUrl: "http://127.0.0.1:4123/s/x",
              prefersBorder: true,
            },
          });
        }
        if (method === "detach") {
          detachCalls.push(String(p["embedId"]));
          return Promise.resolve({
            result: {
              embedId: String(p["embedId"]),
              childSessionId: "child",
              outcome: { kind: "closed" },
            },
          });
        }
        return Promise.resolve({ result: {} });
      });

      const activeCtx = makeMockAppContext({
        capabilities: ["session.embed"],
        openChannel: () => Promise.resolve(channel),
      });
      const activeBridge = createEmbedChannelBridge(() => activeCtx);
      await activeBridge.open({ kind: "target", target: "bafy-a" });
      await activeBridge.open({ kind: "target", target: "bafy-b" });
      await createTowerShutdownHandler(activeBridge)({ graceMs: 1200 });
      expect(detachCalls.sort()).toEqual(["embed-a", "embed-b"]);
      expect(activeBridge.getActiveEmbedIds()).toEqual([]);
    });

    it("normalizes VFS paths with leading slash and rejects non-progress pagination in createKernelVfsSource", async () => {
      expect(normalizeVfsPath(undefined)).toBe("/");
      expect(normalizeVfsPath("")).toBe("/");
      expect(normalizeVfsPath("/")).toBe("/");
      expect(normalizeVfsPath("///")).toBe("/");
      expect(normalizeVfsPath("a/b")).toBe("/a/b");
      expect(normalizeVfsPath("/a/b/")).toBe("/a/b");
      expect(() => normalizeVfsPath("../escape")).toThrow("Invalid VFS path");
      expect(() => normalizeVfsPath("a/./b")).toThrow("Invalid VFS path");
      expect(() => normalizeVfsPath("a//b")).toThrow("Invalid VFS path");
      expect(() => normalizeVfsPath("a\\b")).toThrow("Invalid VFS path");
      expect(() => normalizeVfsPath("a\0b")).toThrow("Invalid VFS path");

      const inspect = vi.fn(
        ({ target }: { target: { root: string | null; path: string } }) => {
          if (target.path === "/doc.yaml") {
            return Promise.resolve({
              rootCid: "bafy-root",
              cid: "bafy-file",
              node: { kind: "file", size: "5" },
            });
          }
          return Promise.resolve({
            rootCid: "bafy-root",
            cid: "bafy-dir",
            node: { kind: "directory", entries: "2" },
          });
        },
      );
      const list = vi
        .fn()
        .mockResolvedValueOnce({
          entries: [{ name: "a.yaml", cid: "bafy-a", kind: "file" }],
          next: "cursor-1",
        })
        .mockResolvedValueOnce({
          entries: [{ name: "sub", cid: "bafy-sub", kind: "bundle" }],
          next: null,
        });
      const downloadFile = vi.fn(() =>
        Promise.resolve({
          status: 200,
          rootCid: "bafy-root",
          nodeCid: "bafy-file",
          etag: '"1"',
          acceptRanges: "bytes",
          contentLength: 5,
          contentRange: null,
          stream: Readable.from([Buffer.from("hello")]),
        }),
      );
      const client = {
        content: { inspect, list },
        downloadFile,
      } as unknown as KernelClient;
      const source = createKernelVfsSource(client);

      const dirNode = await source.get("bafy-root");
      expect(inspect).toHaveBeenCalledWith(
        { target: { root: "bafy-root", path: "/" } },
        undefined,
      );
      expect(list).toHaveBeenNthCalledWith(
        1,
        { target: { root: "bafy-root", path: "/" }, after: null, limit: 256 },
        undefined,
      );
      expect(dirNode).toEqual({
        type: "directory",
        cid: "bafy-dir",
        entries: [
          { name: "a.yaml", cid: "bafy-a", type: "file" },
          { name: "sub", cid: "bafy-sub", type: "directory" },
        ],
      });

      const controller = new AbortController();
      const fileNode = await source.get("bafy-root", "doc.yaml", {
        signal: controller.signal,
      });
      expect(downloadFile).toHaveBeenCalledWith({
        target: { root: "bafy-root", path: "/doc.yaml" },
        signal: controller.signal,
      });
      expect(fileNode.type).toBe("file");

      // Repeating cursor must reject instead of looping forever
      list
        .mockResolvedValueOnce({
          entries: [{ name: "a.yaml", cid: "bafy-a", kind: "file" }],
          next: "same-cursor",
        })
        .mockResolvedValueOnce({
          entries: [{ name: "b.yaml", cid: "bafy-b", kind: "file" }],
          next: "same-cursor",
        });
      await expect(source.get("bafy-root", "/")).rejects.toThrow(
        "made no pagination progress",
      );

      // Empty page with non-null cursor must reject
      list.mockResolvedValueOnce({
        entries: [],
        next: "empty-cursor",
      });
      await expect(source.get("bafy-root", "/")).rejects.toThrow(
        "made no pagination progress",
      );
    });

    it("cancels the underlying stream on byte-limit overrun and pending-read abort via readViewerFile", async () => {
      // 1. Byte-limit overrun cancels the underlying Kernel download stream
      let overLimitDestroyed = false;
      let overLimitCancelled = false;
      const overLimitNodeStream = new Readable({
        read() {
          this.push(new Uint8Array(64 * 1024));
        },
        destroy(err, cb) {
          overLimitDestroyed = true;
          cb(err);
        },
      });
      const overLimitClient = {
        content: {
          inspect: vi.fn().mockResolvedValue({
            cid: "bafy-bp",
            node: { kind: "file", size: 2 * 1024 * 1024 },
          }),
          list: vi.fn(),
        },
        downloadFile: vi.fn().mockResolvedValue({
          cid: "bafy-bp",
          size: 2 * 1024 * 1024,
          stream: overLimitNodeStream,
        }),
      } as unknown as KernelClient;

      const kernelInspector = createBundleInspector(
        createKernelVfsSource(overLimitClient),
      );
      await expect(
        kernelInspector.loadBlueprintFromBundle("bafy-bp-root"),
      ).rejects.toThrow(/exceeded byte limit/i);
      expect(overLimitDestroyed).toBe(true);

      // Also verify direct Web ReadableStream cancel on over-limit read
      const directOverLimitVfs: VfsSource = {
        get() {
          return Promise.resolve({
            type: "file",
            cid: "bafy-big",
            size: 1024 * 1024,
            content: new ReadableStream<Uint8Array>({
              pull(controller) {
                controller.enqueue(new Uint8Array(64 * 1024));
              },
              cancel() {
                overLimitCancelled = true;
              },
            }),
          });
        },
      };
      await expect(
        createBundleInspector(directOverLimitVfs).loadBlueprintFromBundle(
          "bafy-bp-root",
        ),
      ).rejects.toThrow(/exceeded byte limit/i);
      expect(overLimitCancelled).toBe(true);

      // 2. Aborting while reader.read() is pending cancels the underlying stream promptly
      let pendingCancelReason: unknown;
      let pendingCancelled = false;
      let startedRead!: () => void;
      const readStarted = new Promise<void>((resolve) => {
        startedRead = resolve;
      });
      const hangingVfs: VfsSource = {
        get() {
          return Promise.resolve({
            type: "file",
            cid: "bafy-hang",
            size: 128,
            content: new ReadableStream<Uint8Array>({
              pull() {
                startedRead();
                return new Promise(() => {
                  // Intentionally never resolves until cancelled.
                });
              },
              cancel(reason) {
                pendingCancelled = true;
                pendingCancelReason = reason;
              },
            }),
          });
        },
      };

      const abortController = new AbortController();
      const abortReason = new Error("caller aborted download");
      const pendingPromise = createBundleInspector(
        hangingVfs,
      ).loadBlueprintFromBundle("bafy-bp-root", abortController.signal);
      await readStarted;
      abortController.abort(abortReason);
      await expect(pendingPromise).rejects.toBe(abortReason);
      expect(pendingCancelled).toBe(true);
      expect(pendingCancelReason).toBe(abortReason);
    });

    it("degrades listDirEntries only on explicit missing optional paths and propagates pagination/abort errors through public inspector entry points", async () => {
      const staleDeliverableMeta: LayerDeliverableMeta = {
        ...createEmptyLayerMeta("l1-brief"),
        bundleCid: "bafy-stale-deliverable",
        activeBundlePath: "deliverables/l1-brief/bundles/v0002-new",
        inlined: true,
        updatedAt: "2026-04-01T00:00:00Z",
        updatedBy: "worker",
      };
      const staleBlueprintMeta: BlueprintSlotMeta = {
        kind: "tower-blueprint-meta",
        version: 3,
        bundleCid: "bafy-stale-blueprint",
        activeBundlePath: "blueprint/bundles/v0002-new",
        inlined: true,
        updatedAt: "2026-04-01T00:00:00Z",
        updatedBy: "supervisor",
      };
      const layer: BlueprintLayer = {
        id: "l1-brief",
        name: "需求层",
        expectedSchemaCid: null,
        typeLabel: "Brief",
        prompt: "Write brief",
        consensusLevel: "supervisor",
      };

      // 1. Explicit content.notFound on optional paths degrades cleanly
      const notFoundClient = {
        content: {
          inspect: vi.fn().mockRejectedValue(
            new KernelApiError({
              code: "content.notFound",
              message: "Path not found",
              httpStatus: 404,
              detail: null,
            }),
          ),
          list: vi.fn(),
        },
        downloadFile: vi.fn(),
      } as unknown as KernelClient;
      const notFoundInspector = createBundleInspector(
        createKernelVfsSource(notFoundClient),
      );
      expect(
        await notFoundInspector.listDirEntries("bafy-tower", "apps"),
      ).toEqual([]);
      expect(await notFoundInspector.resolveInlineApps("bafy-tower")).toEqual({
        layerAppCids: {},
      });
      expect(
        await notFoundInspector.resolveActiveDeliverableCid(
          "bafy-tower",
          staleDeliverableMeta,
        ),
      ).toBe("bafy-stale-deliverable");
      expect(
        await notFoundInspector.resolveActiveBlueprintCid(
          "bafy-tower",
          staleBlueprintMeta,
        ),
      ).toBe("bafy-stale-blueprint");

      // 2. Repeating pagination cursor must propagate (never fall back to stale meta.bundleCid)
      const repeatingCursorClient = {
        content: {
          inspect: vi.fn().mockResolvedValue({
            cid: "bafy-dir",
            node: { kind: "directory" },
          }),
          list: vi.fn().mockResolvedValue({
            entries: [
              { name: "v0001-old", cid: "bafy-old", kind: "directory" },
            ],
            next: "stuck-cursor",
          }),
        },
        downloadFile: vi.fn(),
      } as unknown as KernelClient;
      const repeatingInspector = createBundleInspector(
        createKernelVfsSource(repeatingCursorClient),
      );
      await expect(
        repeatingInspector.listDirEntries(
          "bafy-tower",
          "deliverables/l1-brief/bundles",
        ),
      ).rejects.toThrow("made no pagination progress");
      await expect(
        repeatingInspector.resolveActiveDeliverableCid(
          "bafy-tower",
          staleDeliverableMeta,
        ),
      ).rejects.toThrow("made no pagination progress");
      await expect(
        repeatingInspector.resolveActiveBlueprintCid(
          "bafy-tower",
          staleBlueprintMeta,
        ),
      ).rejects.toThrow("made no pagination progress");
      await expect(
        repeatingInspector.resolveInlineApps("bafy-tower"),
      ).rejects.toThrow("made no pagination progress");
      await expect(
        repeatingInspector.inspectLayer(layer, staleDeliverableMeta, {
          towerCid: "bafy-tower",
        }),
      ).rejects.toThrow("made no pagination progress");
      await expect(
        repeatingInspector.inspectBlueprint(staleBlueprintMeta, {
          towerCid: "bafy-tower",
        }),
      ).rejects.toThrow("made no pagination progress");

      // 3. Cancellation (pre-aborted and in-flight abort) must propagate, never fall back
      const preAborted = new AbortController();
      preAborted.abort(new Error("pre-aborted"));
      await expect(
        notFoundInspector.resolveActiveDeliverableCid(
          "bafy-tower",
          staleDeliverableMeta,
          preAborted.signal,
        ),
      ).rejects.toThrow("pre-aborted");

      let listStarted!: () => void;
      const listInFlight = new Promise<void>((resolve) => {
        listStarted = resolve;
      });
      const abortingListClient = {
        content: {
          inspect: vi.fn().mockResolvedValue({
            cid: "bafy-dir",
            node: { kind: "directory" },
          }),
          list: vi.fn((_req: unknown, opts?: { signal?: AbortSignal }) => {
            listStarted();
            return new Promise((_resolve, reject) => {
              opts?.signal?.addEventListener(
                "abort",
                () => {
                  const reason: unknown = opts.signal?.reason;
                  reject(
                    reason instanceof Error ? reason : new Error("aborted"),
                  );
                },
                { once: true },
              );
            });
          }),
        },
        downloadFile: vi.fn(),
      } as unknown as KernelClient;
      const abortInspector = createBundleInspector(
        createKernelVfsSource(abortingListClient),
      );
      const inFlightAc = new AbortController();
      const abortPromise = abortInspector.resolveActiveBlueprintCid(
        "bafy-tower",
        staleBlueprintMeta,
        inFlightAc.signal,
      );
      await listInFlight;
      inFlightAc.abort(new Error("in-flight cancel"));
      await expect(abortPromise).rejects.toThrow("in-flight cancel");

      // 4. Non-notFound KernelApiError and KernelProtocolError must also propagate
      const storageFailureClient = {
        content: {
          inspect: vi.fn().mockRejectedValue(
            new KernelApiError({
              code: "storage.failure",
              message: "disk I/O error",
              httpStatus: 500,
              detail: null,
            }),
          ),
          list: vi.fn(),
        },
        downloadFile: vi.fn(),
      } as unknown as KernelClient;
      await expect(
        createBundleInspector(
          createKernelVfsSource(storageFailureClient),
        ).resolveActiveDeliverableCid("bafy-tower", staleDeliverableMeta),
      ).rejects.toThrow("disk I/O error");

      const protocolErrorClient = {
        content: {
          inspect: vi
            .fn()
            .mockRejectedValue(new KernelProtocolError("malformed frame", 502)),
          list: vi.fn(),
        },
        downloadFile: vi.fn(),
      } as unknown as KernelClient;
      await expect(
        createBundleInspector(
          createKernelVfsSource(protocolErrorClient),
        ).resolveInlineApps("bafy-tower"),
      ).rejects.toThrow("malformed frame");
    });
  },
);

describe(
  "TC-07: Supervisor MCP Server tools, authorization discipline, put_blueprint, and dual-focus model",
  { tags: ["mock"] },
  () => {
    async function createV3TestSessionEnv() {
      const encoder = new TextEncoder();
      const [noteSchemaCid, umlSchemaCid, weeklySchemaCid] = (
        await Promise.all([
          encodeSchema(NOTE_SCHEMA),
          encodeSchema(UML_SCHEMA),
          encodeSchema(WEEKLY_SCHEMA),
        ])
      ).map((b) => b.cid.toV1().toString()) as [string, string, string];

      const initialBp = createHeteroDemoBlueprint({
        wikiSchemaCid: noteSchemaCid,
        umlSchemaCid,
        weeklySchemaCid,
      });
      const matInitBp = await materializeBlueprintBundle(
        initialBp,
        DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      );

      const newBp: TowerBlueprint = {
        ...initialBp,
        title: "独立绑定 Blueprint v2",
        description: "通过 put_blueprint 绑定",
      };
      const matNewBp = await materializeBlueprintBundle(
        newBp,
        DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      );

      let l3Reachable = false;

      const bundleStore: Record<string, Record<string, Uint8Array>> = {
        [matInitBp.cid]: { ...matInitBp.files },
        [matNewBp.cid]: { ...matNewBp.files },
        "bafy-bp-invalid": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Invalid BP",
              description: "Broken YAML",
              entry: "blueprint.yaml",
              type: ".bundle-type.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify(DEFAULT_BLUEPRINT_BUNDLE_TYPE),
          ),
          "blueprint.yaml": encoder.encode(
            stringifyYaml({
              kind: "tower-blueprint",
              version: 2, // Invalid version (must be 1)
              title: "Bad",
              layers: [],
            }),
          ),
        },
        "bafy-d1": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "L1 Brief v1",
              description: "Brief v1",
              entry: "note.json",
              type: ".bundle-type.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
          "note.json": encoder.encode(
            JSON.stringify({ title: "L1", text: "v1" }),
          ),
        },
        "bafy-d1-v2": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "L1 Brief v2",
              description: "Brief v2",
              entry: "note.json",
              type: ".bundle-type.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
          "note.json": encoder.encode(
            JSON.stringify({ title: "L1", text: "v2" }),
          ),
        },
        "bafy-d2": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "L2 UML",
              description: "UML Architecture",
              entry: "doc.json",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(UML_SCHEMA)),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "L2 UML Card",
              description: "Architecture diagram with PNG thumbnail",
              layout: "large",
              thumbnail: {
                path: "preview/thumbnail.png",
                alt: "UML Diagram",
                width: 1,
                height: 1,
              },
            }),
          ),
          "preview/thumbnail.png": VALID_PNG_BYTES,
          "doc.json": encoder.encode(JSON.stringify({ kind: "uml" })),
        },
        "bafy-orphan-old": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Orphan Archive",
              description: "Historical deliverable",
              entry: "note.json",
              type: ".bundle-type.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
          "note.json": encoder.encode(
            JSON.stringify({ title: "Orphan", text: "Archived" }),
          ),
        },
        "bafy-bad-thumb": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Bad Thumb Bundle",
              description: "Bad thumb desc",
              entry: "note.json",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "Safe Title Preserved",
              description: "Safe Desc Preserved",
              layout: "large",
              thumbnail: {
                path: "../escape.png",
                alt: "bad",
                width: 10,
                height: 10,
              },
            }),
          ),
          "note.json": encoder.encode(
            JSON.stringify({ title: "x", text: "y" }),
          ),
        },
        "bafy-bad-mime": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Bad Mime",
              description: "Bad mime desc",
              entry: "note.json",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "Mime Title Preserved",
              description: "Mime Desc Preserved",
              layout: "large",
              thumbnail: {
                path: "preview/fake.png",
                alt: "fake",
                width: 10,
                height: 10,
              },
            }),
          ),
          "preview/fake.png": encoder.encode(
            "<svg><script>alert(1)</script></svg>",
          ),
          "note.json": encoder.encode(
            JSON.stringify({ title: "x", text: "y" }),
          ),
        },
      };

      const d3Files: Record<string, Uint8Array> = {
        ".bundle.yaml": encoder.encode(
          stringifyYaml({
            title: "L3 Weekly",
            description: "Weekly Draft",
            entry: "draft.json",
            type: ".bundle-type.yaml",
          }),
        ),
        ".bundle-type.yaml": encoder.encode(JSON.stringify(WEEKLY_SCHEMA)),
        "draft.json": encoder.encode(
          JSON.stringify({ kind: "weekly", title: "Weekly v1" }),
        ),
      };

      const baseModel = createHeteroTowerDemoModel({
        wikiSchemaCid: noteSchemaCid,
        umlSchemaCid,
        weeklySchemaCid,
        blueprintBundleCid: matInitBp.cid,
        l1BundleCid: "bafy-d1",
        l2BundleCid: "bafy-d2",
        l3BundleCid: "bafy-d3",
      });

      // Add an orphaned deliverable `orphan-old`
      baseModel.deliverables["orphan-old"] = {
        ...createEmptyLayerMeta("orphan-old"),
        bundleCid: "bafy-orphan-old",
        inlined: false,
        title: "历史废弃层产物",
      };

      const bpSlotPath = `blueprint/bundles/${SLOT_V1}`;
      const initialFiles = new Map<string, Uint8Array>([
        ["tower.yaml", encodeYaml(baseModel.project)],
        ["blueprint/meta.yaml", encodeYaml(baseModel.blueprintMeta)],
        ...Object.entries(matInitBp.files).map(
          ([rel, bytes]) => [`${bpSlotPath}/${rel}`, bytes] as const,
        ),
        ...Object.entries(baseModel.deliverables).map(
          ([layerId, meta]) =>
            [`deliverables/${layerId}/meta.yaml`, encodeYaml(meta)] as const,
        ),
        ["apps/blueprint/.bundle.yaml", encodeYaml({ title: "bp-viewer" })],
        [
          "apps/layers/l1-brief/.bundle.yaml",
          encodeYaml({ title: "wiki-viewer" }),
        ],
      ]);

      const snapshots = new Map<string, Map<string, Uint8Array>>([
        ["bafy-tower-init", initialFiles],
      ]);

      const vfs: VfsSource = {
        get(target, relPath) {
          if (target === "bafy-d3" && !l3Reachable) {
            return Promise.reject(new Error("L3 offline"));
          }
          const files =
            target === "bafy-d3"
              ? d3Files
              : (bundleStore[target] ??
                (snapshots.has(target)
                  ? Object.fromEntries(snapshots.get(target)!)
                  : undefined));
          if (!files) {
            return Promise.reject(
              Object.assign(new Error(`Unknown CID: ${target}`), {
                code: "ENOENT",
              }),
            );
          }
          const clean = (relPath ?? "").replace(/^\/+|\/+$/g, "");
          if (clean && files[clean]) {
            const bytes = files[clean];
            return Promise.resolve({
              type: "file",
              cid: `bafyfile-${clean}`,
              size: bytes.byteLength,
              content: toStream(bytes),
            } satisfies VfsNode);
          }
          const prefix = clean ? `${clean}/` : "";
          const seen = new Map<string, "file" | "directory">();
          for (const p of Object.keys(files)) {
            if (!p.startsWith(prefix)) continue;
            const rest = p.slice(prefix.length);
            if (!rest) continue;
            const slash = rest.indexOf("/");
            if (slash >= 0) seen.set(rest.slice(0, slash), "directory");
            else seen.set(rest, "file");
          }
          if (seen.size === 0 && clean) {
            return Promise.reject(
              Object.assign(new Error(`Missing ${target}/${clean}`), {
                code: "ENOENT",
              }),
            );
          }
          return Promise.resolve({
            type: "directory",
            cid: target,
            entries: [...seen.entries()].map(([name, type]) => {
              const full = clean ? `${clean}/${name}` : name;
              let entryCid = `bafydir-${name}`;
              if (full === `blueprint/bundles/${SLOT_V1}`) {
                entryCid = matInitBp.cid;
              } else if (full === `deliverables/l1-brief/bundles/${SLOT_V1}`) {
                entryCid = "bafy-d1";
              } else if (full === "apps/blueprint") {
                entryCid = "APP_BP_INLINE";
              } else if (full === "apps/layers/l1-brief") {
                entryCid = "APP_L1_INLINE";
              }
              return { name, type, cid: entryCid };
            }),
          } satisfies VfsNode);
        },
      };

      const inspector = createBundleInspector(vfs);
      const noCapCtx = makeMockAppContext({
        appCid: "bafybei-tower-viewer-v3",
        capabilities: [],
        vfs,
      });
      const embedBridge = createEmbedChannelBridge(() => noCapCtx);
      const editor = createTowerViewer({
        inspector,
        embedBridge,
        now: () => new Date("2026-12-15T07:00:00.000Z"),
      });
      const typeCid = (await encodeSchema(editor.codecs[0].type)).cid
        .toV1()
        .toString();

      const storage: ViewerStorage = {
        open(bundleCid): Promise<ViewerBundleReader> {
          const files = snapshots.get(bundleCid);
          if (!files) throw new Error(`Unknown bundle ${bundleCid}`);
          return Promise.resolve({
            cid: bundleCid,
            typeCid,
            type: editor.codecs[0].type,
            manifest: {
              title: baseModel.project.title,
              description: baseModel.project.description ?? "",
              entry: "tower.yaml",
              type: ".bundle-type.yaml",
            },
            files: [...files.keys()],
            readFile(path) {
              const bytes = files.get(path);
              if (!bytes) throw new Error(`Missing ${path}`);
              return Promise.resolve(toStream(bytes));
            },
          });
        },
        save({ baseCid, files }: { baseCid: string; files: ViewerFilePatch }) {
          const base = snapshots.get(baseCid)!;
          const next = new Map(base);
          for (const [k, v] of Object.entries(files)) {
            if (v === null) next.delete(k);
            else next.set(k, v);
          }
          const nextCid = `bafy-tower-saved-${String(snapshots.size)}`;
          snapshots.set(nextCid, next);
          return Promise.resolve(nextCid);
        },
      };

      return {
        editor,
        inspector,
        vfs,
        storage,
        snapshots,
        bpNewCid: matNewBp.cid,
        makeL3Reachable: () => {
          l3Reachable = true;
        },
      };
    }

    it("rejects retired URI targets before reads or saves but retains unreachable deliverable CIDs", async () => {
      const env = await createV3TestSessionEnv();
      const session = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });
      const readTarget = vi.spyOn(env.vfs, "get");
      const persist = vi.spyOn(env.storage, "save");
      const before = structuredClone(session.model);
      const expectedModelHash = hashTowerModel(before);
      const legacyCid = "ipab://local/d1";

      await expect(
        session.apply("put_deliverable", {
          expectedModelHash,
          layerId: "l1-brief",
          bundleCid: legacyCid,
        }),
      ).rejects.toThrow(/Unsupported target URI scheme/);
      await expect(
        session.apply("put_blueprint", {
          expectedModelHash,
          bundleCid: " IPAB://local/blueprint",
        }),
      ).rejects.toThrow(/Unsupported target URI scheme/);
      await expect(
        session.query("read_layer_preview", { bundleCid: legacyCid }),
      ).rejects.toThrow(/Unsupported target URI scheme/);
      expect(session.model).toEqual(before);
      expect(await session.save()).toEqual({
        status: "unchanged",
        bundleCid: "bafy-tower-init",
        revision: 0,
      });
      expect(readTarget).not.toHaveBeenCalled();
      expect(persist).not.toHaveBeenCalled();

      const missingCid = (await encodeSchema(NOTE_SCHEMA)).cid.toString();
      await session.apply("put_deliverable", {
        expectedModelHash,
        layerId: "l1-brief",
        bundleCid: missingCid,
      });
      const saved = await session.save();
      if (saved.status !== "saved") {
        throw new Error(`Expected saved, received ${saved.status}`);
      }
      const reopened = await createViewerSession({
        viewer: env.editor,
        bundleCid: saved.bundleCid,
        storage: env.storage,
      });
      expect(reopened.model.deliverables["l1-brief"]).toMatchObject({
        bundleCid: missingCid,
        inlined: false,
      });
      await reopened.close();
      await session.close();
    });

    it("exposes streamlined v3 toolset without record_supervisor_acceptance, supports dual focus, put_blueprint, update_blueprint materialization, unified confirm_consensus, and lossless save/reopen", async () => {
      expect(await supportedTypes(towerViewer)).toHaveLength(1);
      const env = await createV3TestSessionEnv();
      const session = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });

      const mcp = createViewerMcpServer(env.editor, session, {
        readAppAsset: () =>
          Promise.resolve(
            new TextEncoder().encode("<html><body>tower-v3</body></html>"),
          ),
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      await mcp.connect(serverTransport);
      const mcpClient = new Client({
        name: "supervisor-v3-test",
        version: "3.0.0",
      });
      await mcpClient.connect(clientTransport);

      // 1. Verify streamlined toolset (record_supervisor_acceptance removed, put_blueprint added)
      const toolsList = await mcpClient.listTools();
      const toolByName = new Map(toolsList.tools.map((t) => [t.name, t]));
      expect(toolByName.has("record_supervisor_acceptance")).toBe(false);
      expect([...toolByName.keys()]).toEqual(
        expect.arrayContaining([
          "read_tower",
          "read_layer",
          "read_layer_preview",
          "get_focus_context",
          "set_focus",
          "embed_open",
          "embed_rpc",
          "embed_events",
          "embed_detach",
          "put_deliverable",
          "put_blueprint",
          "refresh_deliverables",
          "confirm_consensus",
          "submit_reevaluation",
          "update_blueprint",
          "add_feedback",
          "resolve_feedback",
          "save",
          "load_bundle",
          "set_citations",
          "session_state",
          "session_close",
        ]),
      );
      for (const name of Object.keys(env.editor.queries ?? {})) {
        expect(toolByName.get(name)?._meta?.["ui"]).toMatchObject({
          visibility: ["model", "app"],
        });
        expect(toolByName.get(name)?.annotations?.readOnlyHint).toBe(true);
      }
      for (const name of [
        ...Object.keys(env.editor.operators ?? {}),
        "save",
        "load_bundle",
        "set_citations",
      ]) {
        expect(toolByName.get(name)?._meta?.["ui"]).toMatchObject({
          visibility: ["model"],
        });
      }
      expect(toolByName.get("update_blueprint")?.description).toMatch(
        /MUST NOT call this autonomously/i,
      );
      expect(toolByName.get("put_blueprint")?.description).toMatch(
        /MUST NOT call this autonomously/i,
      );
      expect(toolByName.get("confirm_consensus")?.description).toMatch(
        /MUST NOT call this autonomously/i,
      );

      // 2. read_tower, read_layer (active & orphan), and read_layer_preview (thumbnail isolation)
      const towerRes = await session.query("read_tower", {});
      expect(JSON.stringify(towerRes.structuredContent)).not.toContain(
        "data:image/png;base64,",
      );
      const towerSnap = towerRes.structuredContent as unknown as Omit<
        TowerSnapshot,
        "meta"
      >;
      expect(towerSnap.blueprintMeta.version).toBe(3);
      expect(towerSnap.blueprint.version).toBe(1);
      expect(towerSnap.blueprintInspection.reachable).toBe(true);
      expect(towerSnap.blueprintInspection.resolvedAppCid).toBe(
        "APP_BP_INLINE",
      );
      expect(towerSnap.blueprintInspection.appSource).toBe("inline");
      expect(towerSnap.embedAvailable).toBe(false);
      expect(towerSnap.appCid).toBe("bafybei-tower-viewer-v3");
      expect(towerSnap.reduced.layers[2]?.status).toBe("invalid"); // L3 initially offline

      const layer2Res = await session.query("read_layer", {
        layerId: "l2-architecture",
      });
      expect(JSON.stringify(layer2Res.structuredContent)).not.toContain(
        "data:image/png;base64,",
      );
      expect(
        (layer2Res.structuredContent as { orphaned: boolean }).orphaned,
      ).toBe(false);

      const orphanRes = await session.query("read_layer", {
        layerId: "orphan-old",
      });
      expect(
        (orphanRes.structuredContent as { orphaned: boolean }).orphaned,
      ).toBe(true);

      const previewRes = await session.query("read_layer_preview", {
        bundleCid: "bafy-d2",
      });
      const previewCard = (
        previewRes.structuredContent as { preview: DeliverablePreviewCard }
      ).preview;
      expect(previewCard.thumbnail?.dataUrl).toMatch(
        /^data:image\/png;base64,/,
      );

      // Safe thumbnail degradation
      const badPathPreview = (
        (
          await session.query("read_layer_preview", {
            bundleCid: "bafy-bad-thumb",
          })
        ).structuredContent as { preview: DeliverablePreviewCard }
      ).preview;
      expect(badPathPreview.title).toBe("Safe Title Preserved");
      expect(badPathPreview.thumbnail).toBeNull();
      expect(badPathPreview.degradedReason).toBe("THUMBNAIL_PATH_INVALID");

      const badMimePreview = (
        (
          await session.query("read_layer_preview", {
            bundleCid: "bafy-bad-mime",
          })
        ).structuredContent as { preview: DeliverablePreviewCard }
      ).preview;
      expect(badMimePreview.title).toBe("Mime Title Preserved");
      expect(badMimePreview.thumbnail).toBeNull();
      expect(badMimePreview.degradedReason).toBe("THUMBNAIL_MIME_UNSUPPORTED");

      // 3. Dual-focus query & ephemeral set_focus (never dirties session!)
      const defaultFocusRes = (await session.query("get_focus_context", {}))
        .structuredContent as {
        focus: FocusState;
        activeLayer: { layerId: string } | null;
        activeInspection: { bundleCid: string } | null;
        blueprintContext: {
          bundleCid: string;
          activeBundlePath: string | null;
          inlined: boolean;
          layerCount: number;
          resolvedAppCid: string | null;
          appSource: string;
        };
      };
      expect(defaultFocusRes.focus).toEqual({
        target: "layer",
        layerId: "l3-delivery",
      });
      expect(defaultFocusRes.activeLayer?.layerId).toBe("l3-delivery");
      expect(defaultFocusRes.activeInspection?.bundleCid).toBe("bafy-d3");
      expect(defaultFocusRes.blueprintContext.layerCount).toBe(3);
      expect(defaultFocusRes.blueprintContext.resolvedAppCid).toBe(
        "APP_BP_INLINE",
      );
      expect(defaultFocusRes.blueprintContext.appSource).toBe("inline");

      await session.query("set_focus", {
        focus: {
          target: "blueprint",
          layerId: null,
          menuOpen: false,
          menuTab: "nav",
        },
      });
      expect(session.dirty).toBe(false);
      expect(session.state().meta.revision).toBe(0);

      const bpFocusRes = (await session.query("get_focus_context", {}))
        .structuredContent as {
        focus: FocusState;
        activeLayer: unknown;
        activeInspection: unknown;
        blueprintContext: { bundleCid: string; layerCount: number };
      };
      expect(bpFocusRes.focus.target).toBe("blueprint");
      expect(bpFocusRes.activeLayer).toBeNull();
      expect(bpFocusRes.activeInspection).toBeNull();
      expect(bpFocusRes.blueprintContext.bundleCid).toBe(
        towerSnap.blueprintMeta.bundleCid,
      );

      // Invalid focus payloads must be rejected
      await expect(
        session.query("set_focus", {
          focus: { target: "layer", layerId: null },
        }),
      ).rejects.toThrow();
      await expect(
        session.query("set_focus", {
          focus: { target: "layer", layerId: "non-existent" },
        }),
      ).rejects.toThrow(/Layer not found/i);

      // Verify buildFocusModelContext for BOTH layer and blueprint focus
      const fullSnap: TowerSnapshot = {
        ...towerSnap,
        meta: session.state().meta,
      };
      const layerCtx = buildFocusModelContext(fullSnap, {
        target: "layer",
        layerId: "l2-architecture",
      });
      const layerText =
        layerCtx.content?.[0]?.type === "text" ? layerCtx.content[0].text : "";
      expect(layerText).toContain("L2 系统架构与交互设计｜已共识");
      expect(layerText).toContain("期望 Schema CID");
      expect(layerText).toContain("实际 Schema CID");
      expect(layerText).toContain("bafy-d2");
      expect(layerText).toContain("Director 明确授权");

      const bpCtx = buildFocusModelContext(fullSnap, {
        target: "blueprint",
        layerId: null,
      });
      const bpText =
        bpCtx.content?.[0]?.type === "text" ? bpCtx.content[0].text : "";
      expect(bpText).toContain("Blueprint · 塔结构（3 层）");
      expect(bpText).toContain(towerSnap.blueprintMeta.bundleCid);
      expect(bpText).toContain("Director 明确授权");

      // Also verify snapshotFromViewState helper
      const viewSnap = snapshotFromViewState(session.state());
      expect(viewSnap.blueprintMeta.bundleCid).toBe(
        towerSnap.blueprintMeta.bundleCid,
      );

      // 4. put_blueprint strong validation + CAS inlining
      await expect(
        session.apply("put_blueprint", {
          expectedModelHash: towerSnap.hash,
          bundleCid: "bafy-bp-invalid",
        }),
      ).rejects.toThrow();
      await expect(
        session.apply("put_blueprint", {
          expectedModelHash: towerSnap.hash,
          bundleCid: "bafy-bp-missing",
        }),
      ).rejects.toThrow();
      await expect(
        session.apply("put_blueprint", {
          expectedModelHash: "sha256:stale",
          bundleCid: env.bpNewCid,
        }),
      ).rejects.toThrow(/conflict/i);

      const afterPutBp = (
        await session.apply("put_blueprint", {
          expectedModelHash: towerSnap.hash,
          bundleCid: env.bpNewCid,
          updatedBy: "embedded_app",
          changeSummary: "由嵌入式 Blueprint Viewer 保存回流",
        })
      ).result.structuredContent as {
        hash: string;
        blueprintMeta: BlueprintSlotMeta;
        blueprint: TowerBlueprint;
        blueprintInspection: BlueprintInspection;
      };
      expect(afterPutBp.blueprint.title).toBe("独立绑定 Blueprint v2");
      expect(afterPutBp.blueprintMeta.bundleCid).toBe(env.bpNewCid);
      expect(afterPutBp.blueprintMeta.inlined).toBe(true);
      expect(afterPutBp.blueprintMeta.activeBundlePath).toMatch(
        /^blueprint\/bundles\/v0002-/,
      );
      expect(afterPutBp.blueprintInspection.reachable).toBe(true);

      // 5. update_blueprint materialization (creates real Blueprint slot v0003) + put_deliverable
      const updatedLayers = session.model.blueprint.layers.map((layer) =>
        layer.id === "l3-delivery"
          ? { ...layer, prompt: `${layer.prompt}\n4. 补充上线检查项。` }
          : layer,
      );
      const afterUpdateBp = (
        await session.apply("update_blueprint", {
          expectedModelHash: afterPutBp.hash,
          layers: updatedLayers,
          actor: "supervisor_authorized",
          changeSummary: "经 Director 授权在 L3 补充上线检查项",
        })
      ).result.structuredContent as {
        hash: string;
        project: { lastBlueprintChange?: { actor: string; summary: string } };
        blueprintMeta: BlueprintSlotMeta;
        blueprintInspection: BlueprintInspection;
      };
      expect(afterUpdateBp.project.lastBlueprintChange?.actor).toBe(
        "supervisor_authorized",
      );
      expect(afterUpdateBp.blueprintMeta.activeBundlePath).toMatch(
        /^blueprint\/bundles\/v0003-/,
      );
      expect(afterUpdateBp.blueprintMeta.inlined).toBe(true);
      expect(afterUpdateBp.blueprintInspection.reachable).toBe(true);

      const afterPutD1 = (
        await session.apply("put_deliverable", {
          expectedModelHash: afterUpdateBp.hash,
          layerId: "l1-brief",
          bundleCid: "bafy-d1-v2",
          updatedBy: "supervisor",
        })
      ).result.structuredContent as {
        hash: string;
        reduced: { layers: Array<{ status: string }> };
      };
      expect(afterPutD1.reduced.layers[0]?.status).toBe("awaiting_consensus");
      expect(afterPutD1.reduced.layers[1]?.status).toBe("needs_reevaluation");

      // 6. Append-only unified confirm_consensus (supervisor -> director), submit_reevaluation, feedback, refresh
      const afterSupConfirm = (
        await session.apply("confirm_consensus", {
          expectedModelHash: afterPutD1.hash,
          layerId: "l1-brief",
          level: "supervisor",
          note: "初检通过",
        })
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<
          string,
          { consensusEvents: Array<{ achievedLevel: string }> }
        >;
      };
      expect(
        afterSupConfirm.deliverables["l1-brief"]!.consensusEvents,
      ).toHaveLength(2);
      expect(
        afterSupConfirm.deliverables["l1-brief"]!.consensusEvents[1]
          ?.achievedLevel,
      ).toBe("supervisor");

      const afterDirConfirm = (
        await session.apply("confirm_consensus", {
          expectedModelHash: afterSupConfirm.hash,
          layerId: "l1-brief",
          level: "director",
          note: "同意发布",
          resolveOpenFeedback: true,
        })
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<
          string,
          { consensusEvents: Array<{ achievedLevel: string }> }
        >;
      };
      expect(
        afterDirConfirm.deliverables["l1-brief"]!.consensusEvents,
      ).toHaveLength(3);
      expect(
        afterDirConfirm.deliverables["l1-brief"]!.consensusEvents[2]
          ?.achievedLevel,
      ).toBe("director");

      const afterEval = (
        await session.apply("submit_reevaluation", {
          expectedModelHash: afterDirConfirm.hash,
          layerId: "l2-architecture",
          recommendation: "reconfirm",
          summary: "下游接口兼容",
        })
      ).result.structuredContent as { hash: string };

      const afterFb = (
        await session.apply("add_feedback", {
          expectedModelHash: afterEval.hash,
          layerId: "l2-architecture",
          message: "补齐异常时序分支",
          anchor: "sequence-diagram",
        })
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<
          string,
          { feedback: Array<{ id: string; anchor?: string }> }
        >;
        reduced: {
          layers: Array<{ signals: Array<{ code: string }> }>;
        };
      };
      expect(afterFb.reduced.layers[1]?.signals.map((s) => s.code)).toContain(
        "revision_requested",
      );
      const fb = afterFb.deliverables["l2-architecture"]!.feedback[0]!;
      expect(fb.anchor).toBe("sequence-diagram");

      const afterResolve = (
        await session.apply("resolve_feedback", {
          expectedModelHash: afterFb.hash,
          feedbackId: fb.id,
        })
      ).result.structuredContent as {
        hash: string;
        reduced: {
          layers: Array<{ signals: Array<{ code: string }> }>;
        };
      };
      expect(
        afterResolve.reduced.layers[1]?.signals.map((s) => s.code),
      ).not.toContain("revision_requested");

      // Recover L3 and refresh both layer & blueprint
      env.makeL3Reachable();
      const afterRefresh = (
        await session.apply("refresh_deliverables", {
          layerId: "l3-delivery",
          includeBlueprint: true,
        })
      ).result.structuredContent as {
        reduced: { layers: Array<{ status: string }> };
      };
      expect(afterRefresh.reduced.layers[2]?.status).toBe("needs_reevaluation");

      const viewRes = await mcpClient.readResource({ uri: TOWER_VIEW_URI });
      expect(JSON.stringify(viewRes)).toContain("tower-v3");

      // 7. Save & verify tower.yaml has NO focus field, materialized blueprint slot persisted, and lossless reopen
      const saved = await session.save();
      expect(saved.status).toBe("saved");
      if (saved.status !== "saved") throw new Error("Expected saved");

      const savedMap = env.snapshots.get(saved.bundleCid)!;
      expect(savedMap.has("tower.yaml")).toBe(true);
      expect(savedMap.has("blueprint/meta.yaml")).toBe(true);
      expect(savedMap.has(".bundle-preview.yaml")).toBe(true);
      const savedTowerYaml = parseYaml(savedMap.get("tower.yaml")!) as Record<
        string,
        unknown
      >;
      expect(savedTowerYaml["version"]).toBe(3);
      expect(savedTowerYaml["focus"]).toBeUndefined();
      expect(savedTowerYaml["blueprintPath"]).toBeUndefined();

      const savedBpMeta = parseYaml(
        savedMap.get("blueprint/meta.yaml")!,
      ) as Record<string, unknown>;
      const savedSlotPath = String(savedBpMeta["activeBundlePath"]);
      expect(savedSlotPath).toMatch(/^blueprint\/bundles\/v0003-/);
      expect(savedMap.has(`${savedSlotPath}/blueprint.yaml`)).toBe(true);
      expect(savedMap.has(`${savedSlotPath}/.bundle.yaml`)).toBe(true);
      expect(savedMap.has(`${savedSlotPath}/.bundle-type.yaml`)).toBe(true);
      expect(savedMap.has(`${savedSlotPath}/.bundle-preview.yaml`)).toBe(true);

      const reopened = await createViewerSession({
        viewer: env.editor,
        bundleCid: saved.bundleCid,
        storage: env.storage,
      });
      expect(reopened.model.blueprint.version).toBe(1);
      expect(reopened.model.blueprint.layers[2]?.prompt).toContain(
        "补充上线检查项",
      );
      expect(
        reopened.model.deliverables["l1-brief"]?.consensusEvents,
      ).toHaveLength(3);
      await reopened.close();

      await mcpClient.close();
      await mcp.close();
      await session.close();
      expect(session.bundleCid).toBe(saved.bundleCid);
    });

    it("keeps a read-only offline Viewer session browseable without exposing Agent writes or save", async () => {
      const env = await createV3TestSessionEnv();
      const session = await createViewerSession({
        viewer: towerViewer,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
        readOnly: true,
      });
      const mcp = createViewerMcpServer(towerViewer, session);
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      await mcp.connect(serverTransport);
      const client = new Client({ name: "tower-read-only", version: "1.0.0" });
      await client.connect(clientTransport);
      try {
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        for (const name of [
          ...Object.keys(towerViewer.operators ?? {}),
          "save",
        ])
          expect(names).not.toContain(name);
        expect(names).toContain("load_bundle");
        expect(names).toContain("set_citations");
        const tower = await session.query("read_tower", {});
        expect(tower.structuredContent).toMatchObject({
          embedAvailable: false,
          appCid: null,
        });
        const layer = await session.query("read_layer", {
          layerId: "l1-brief",
        });
        expect(layer.structuredContent?.["inspection"]).toMatchObject({
          reachable: false,
        });
        const focus = await session.query("get_focus_context", {});
        expect(focus.structuredContent?.["activeLayer"]).not.toBeNull();
        await expect(
          session.apply("add_feedback", {
            expectedModelHash: tower.structuredContent?.["hash"],
            layerId: "l1-brief",
            message: "blocked",
          }),
        ).rejects.toThrow(/read.only/i);
        expect(session.dirty).toBe(false);
      } finally {
        await client.close();
        await mcp.close();
        await session.close();
      }
    });

    it("supports Agent-only citations and load_bundle with explicit dirty-state force, without dirtying citation updates", async () => {
      const env = await createV3TestSessionEnv();
      const session = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });
      const reloadCid = (await encodeSchema(env.editor.codecs[0].type)).cid
        .toV1()
        .toString();
      env.snapshots.set(reloadCid, env.snapshots.get("bafy-tower-init")!);
      const mcp = createViewerMcpServer(env.editor, session);
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      await mcp.connect(serverTransport);
      const client = new Client({ name: "tower-agent", version: "1.0.0" });
      await client.connect(clientTransport);
      try {
        const before = session.state().meta;
        const result = await client.callTool({
          name: "set_citations",
          arguments: {
            citations: [
              { locator: "layer:l1-brief", ref: 1 },
              { locator: "blueprint", ref: 2 },
            ],
            panelOpen: true,
            picking: true,
            focus: 2,
          },
        });
        expect(result.isError).not.toBe(true);
        expect(session.dirty).toBe(false);
        expect(session.state().meta).toMatchObject({
          revision: before.revision,
          citations: {
            seq: 1,
            panelOpen: true,
            picking: true,
            focus: 2,
            citations: [
              { locator: "layer:l1-brief", ref: 1 },
              { locator: "blueprint", ref: 2 },
            ],
          },
        });
        const hash = (await session.query("read_tower", {})).structuredContent![
          "hash"
        ];
        const edit = await client.callTool({
          name: "add_feedback",
          arguments: {
            expectedModelHash: hash,
            layerId: "l1-brief",
            message: "Agent feedback",
          },
        });
        expect(edit.isError).not.toBe(true);
        expect(session.dirty).toBe(true);
        const blocked = await client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: reloadCid },
        });
        expect(blocked.isError).toBe(true);
        expect(session.dirty).toBe(true);
        const forced = await client.callTool({
          name: "load_bundle",
          arguments: { bundleCid: reloadCid, force: true },
        });
        expect(forced.isError).not.toBe(true);
        expect(session.dirty).toBe(false);
        expect(session.confirmedCid).toBe(reloadCid);
        expect(session.revision).toBeGreaterThan(before.revision);
        expect(
          session.model.deliverables["l1-brief"]!.feedback.some(
            (feedback) => feedback.message === "Agent feedback",
          ),
        ).toBe(false);
        await client.callTool({
          name: "set_citations",
          arguments: { citations: [], panelOpen: false, picking: false },
        });
        expect(session.state().meta.citations).toMatchObject({
          citations: [],
          panelOpen: false,
          picking: false,
        });
        const saved = await client.callTool({ name: "save", arguments: {} });
        expect(saved.isError).not.toBe(true);
        expect(session.dirty).toBe(false);
      } finally {
        await client.close();
        await mcp.close();
        await session.close();
      }
    });

    it("exercises createRuntimeTowerClient, refresh_deliverables all, offline read_tower, and MCP error guards", async () => {
      const env = await createV3TestSessionEnv();
      const session = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });

      // Verify unknown layer / unknown feedback / invalid consensus guards
      await expect(
        session.query("read_layer", { layerId: "unknown-layer" }),
      ).rejects.toThrow(/Unknown layerId/i);
      const snap0 = (await session.query("read_tower", {}))
        .structuredContent as { hash: string };
      await expect(
        session.apply("confirm_consensus", {
          expectedModelHash: snap0.hash,
          layerId: "l3-delivery",
        }),
      ).rejects.toThrow(/unreachable/i);
      await expect(
        session.apply("resolve_feedback", {
          expectedModelHash: snap0.hash,
          feedbackId: "missing-fb-id",
        }),
      ).rejects.toThrow(/Feedback not found/i);

      // refresh_deliverables({}) clears all caches
      env.makeL3Reachable();
      const refreshedAll = (await session.apply("refresh_deliverables", {}))
        .result.structuredContent as {
        reduced: { layers: Array<{ status: string }> };
      };
      expect(refreshedAll.reduced.layers[2]?.status).toBe("awaiting_consensus");

      // Test createRuntimeTowerClient against a lightweight ViewerRuntime wrapper over session
      const listeners = new Set<
        (state: ReturnType<typeof session.state>) => void
      >();
      const scheduledContexts: unknown[] = [];
      const mockRuntime = {
        get current() {
          return session.state();
        },
        subscribe(cb: (state: ReturnType<typeof session.state>) => void) {
          listeners.add(cb);
          return () => {
            listeners.delete(cb);
          };
        },
        query: (name: string, args: Record<string, unknown>) =>
          session.query(name, args),
        setViewState: () => Promise.resolve(session.state()),
        hostContext: {},
        subscribeHostContext: () => () => undefined,
        sendMessage: () => Promise.resolve(),
        close: async () => {
          await session.close();
        },
        scheduleModelContext: (ctx: unknown) => {
          scheduledContexts.push(ctx);
          return Promise.resolve();
        },
        createEmbeddedSessionHostBridge: () => {
          throw new Error("not used in mock");
        },
      };

      const client = createRuntimeTowerClient(mockRuntime);
      expect(client.initial.blueprint.version).toBe(1);

      const received: TowerSnapshot[] = [];
      const unsub = client.subscribe((s) => {
        received.push(s);
      });
      for (const l of listeners) l(session.state());
      await new Promise((r) => setTimeout(r, 10));
      expect(received.length).toBeGreaterThanOrEqual(1);
      unsub();

      const fresh = await client.refreshSnapshot();
      expect(fresh.blueprintMeta.version).toBe(3);

      const preview = await client.readLayerPreview("bafy-d2");
      expect(preview?.thumbnail?.dataUrl).toMatch(/^data:image\/png;base64,/);

      const embedRes = await client.embedOpen({
        kind: "target",
        target: "bafy-d2",
      });
      expect(embedRes.available).toBe(false);

      await client.setFocus({
        focus: { target: "blueprint", layerId: null },
      });
      client.publishFocusContext(fresh, { target: "blueprint", layerId: null });
      expect(scheduledContexts).toHaveLength(1);

      for (const name of [
        "putBlueprint",
        "putDeliverable",
        "confirmConsensus",
        "addFeedback",
        "resolveFeedback",
        "updateBlueprint",
        "refreshDeliverables",
        "save",
      ]) {
        expect(client).not.toHaveProperty(name);
      }
      await client.closeSession();
    });

    it("covers embed-bridge channel errors, concurrent open deduplication, aborts, and undefined context", async () => {
      // Undefined context
      const noCtxBridge = createEmbedChannelBridge(() => undefined);
      expect(noCtxBridge.isAvailable()).toBe(false);
      expect(noCtxBridge.getAppCid()).toBeNull();
      const unavail = await noCtxBridge.open({
        kind: "target",
        target: "bafy-x",
      });
      expect(unavail.available).toBe(false);
      await noCtxBridge.shutdownAll(500);

      // Concurrent openChannel deduplication + error code extraction + abort + channel close
      const listeners = new Set<(msg: JsonRpcMessage) => void>();
      const closeListeners = new Set<(reason?: string) => void>();
      let closed = false;
      let sendCount = 0;
      const customChannel: IpabChannel = {
        channelId: "ch-2",
        sessionId: "s-2",
        name: "ipab.embed/v1",
        get closed() {
          return closed;
        },
        send(msg) {
          sendCount++;
          const id = msg["id"] as number;
          const params = msg["params"] as Record<string, unknown>;
          // Non-record / non-number / unknown id noise ignored
          for (const l of listeners) {
            l("noise" as unknown as JsonRpcMessage);
            l({ jsonrpc: "2.0", id: "str" });
            l({ jsonrpc: "2.0", id: 99999, result: {} });
          }
          if (params["target"] === "err-data-code") {
            for (const l of listeners) {
              l({
                jsonrpc: "2.0",
                id,
                error: { code: -1, message: "", data: { code: "DATA_CODE" } },
              });
            }
            return Promise.resolve();
          }
          if (params["target"] === "err-str-code") {
            for (const l of listeners) {
              l({
                jsonrpc: "2.0",
                id,
                error: {
                  code: "STR_CODE" as unknown as number,
                  message: "str err",
                },
              });
            }
            return Promise.resolve();
          }
          if (params["target"] === "err-fallback") {
            for (const l of listeners) {
              l({ jsonrpc: "2.0", id, error: { code: -32000, message: "" } });
            }
            return Promise.resolve();
          }
          if (params["target"] === "err-send-reject") {
            return Promise.reject(new Error("send failed"));
          }
          if (params["target"] === "err-send-raw") {
            return Promise.reject(new Error("raw send failure"));
          }
          if (params["target"] === "hang-for-close") {
            return Promise.resolve();
          }
          for (const l of listeners) {
            l({
              jsonrpc: "2.0",
              id,
              result: {
                embedId: `emb-${String(sendCount)}`,
                childSessionId: "c",
                attachMode: "ephemeral_spawn",
                status: "active",
                readOnly: false,
                uiKind: "none",
                prefersBorder: false,
              },
            });
          }
          return Promise.resolve();
        },
        onMessage(l) {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        onClose(l) {
          closeListeners.add(l);
          return () => closeListeners.delete(l);
        },
        close() {
          closed = true;
          for (const l of closeListeners) l();
          return Promise.reject(new Error("close error ignored"));
        },
      };

      let resolveOpen!: (ch: IpabChannel) => void;
      const openChannel = vi.fn(
        () =>
          new Promise<IpabChannel>((r) => {
            resolveOpen = r;
          }),
      );
      const ctx = makeMockAppContext({
        capabilities: ["session.embed"],
        openChannel,
      });
      const bridge = createEmbedChannelBridge(() => ctx);

      // Concurrent opens deduplicate ensureChannel
      const p1 = bridge.open({ kind: "target", target: "ok-1" });
      const p2 = bridge.open({ kind: "target", target: "ok-2" });
      resolveOpen(customChannel);
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(openChannel).toHaveBeenCalledTimes(1);
      expect(r1.available && r1.ok).toBe(true);
      expect(r2.available && r2.ok).toBe(true);

      // Error code branches
      expect(
        await bridge.open({ kind: "target", target: "err-data-code" }),
      ).toMatchObject({ available: true, ok: false, code: "DATA_CODE" });
      expect(
        await bridge.open({ kind: "target", target: "err-str-code" }),
      ).toMatchObject({ available: true, ok: false, code: "STR_CODE" });
      expect(
        await bridge.open({ kind: "target", target: "err-fallback" }),
      ).toMatchObject({ available: true, ok: false, code: "OPERATION_FAILED" });
      expect(
        await bridge.open({ kind: "target", target: "err-send-reject" }),
      ).toMatchObject({ available: true, ok: false, code: "OPERATION_FAILED" });
      expect(
        await bridge.open({ kind: "target", target: "err-send-raw" }),
      ).toMatchObject({ available: true, ok: false, code: "OPERATION_FAILED" });

      // AbortSignal during pending call
      const ac = new AbortController();
      const abortPromise = bridge.open(
        { kind: "target", target: "hang-for-close" },
        ac.signal,
      );
      await Promise.resolve();
      ac.abort();
      expect(await abortPromise).toMatchObject({
        available: true,
        ok: false,
        code: "OPERATION_ABORTED",
      });

      // Channel close rejects pending calls and clears activeEmbedIds
      const hangPromise = bridge.open({
        kind: "target",
        target: "hang-for-close",
      });
      await Promise.resolve();
      await bridge.shutdownAll(200);
      expect(await hangPromise).toMatchObject({
        available: true,
        ok: false,
        code: "CHANNEL_CLOSED",
      });
    });

    it("covers inspector, format, and app.ts edge branches (no-VFS, quota fallback, embed proxies, preview degradation, malformed bundles)", async () => {
      const encoder = new TextEncoder();

      // 1. Inspector without VFS source
      const emptyInspector = createBundleInspector(undefined);
      expect(emptyInspector.hasSource).toBe(false);
      expect(await emptyInspector.resolveInlineApps("bafy-any")).toEqual({
        layerAppCids: {},
      });
      expect(await emptyInspector.inspectBundle("bafy-any")).toMatchObject({
        reachable: false,
      });
      expect(
        await emptyInspector.inspectBlueprintBundle("bafy-any"),
      ).toMatchObject({ reachable: false });
      expect(
        await emptyInspector.collectBundleFilesForInlining("bafy-any"),
      ).toEqual({
        ok: false,
        reason: "No VFS source available to inline bundle files.",
      });
      expect(
        await emptyInspector.inspectLayer(undefined, undefined),
      ).toBeUndefined();
      expect(
        await emptyInspector.inspectLayer(
          undefined,
          createEmptyLayerMeta("l1"),
        ),
      ).toBeUndefined();
      expect(await emptyInspector.getPreviewCard("bafy-any")).toBeNull();

      // 2. Inspector with malformed preview, oversized preview, 0-byte & oversized thumbnail, nested dir & quota limits
      const bigBytes = new Uint8Array(70 * 1024);
      const hugeThumb = new Uint8Array(600 * 1024);
      const store: Record<string, Record<string, Uint8Array>> = {
        "bafy-file-root": {},
        "bafy-big-preview": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Big Preview",
              description: "Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          ".bundle-preview.yaml": bigBytes,
          "a.txt": encoder.encode("hi"),
        },
        "bafy-loose-preview": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Manifest Title",
              description: "Manifest Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "Loose Title",
              description: "Loose Desc",
              layout: "compact",
              thumbnail: "not-an-object",
            }),
          ),
          "a.txt": encoder.encode("hi"),
        },
        "bafy-empty-thumb": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Empty Thumb",
              description: "Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "Empty Thumb Card",
              description: "Desc",
              layout: "compact",
              thumbnail: { path: "t.png", alt: "x" },
            }),
          ),
          "t.png": new Uint8Array(0),
          "a.txt": encoder.encode("hi"),
        },
        "bafy-huge-thumb": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Huge Thumb",
              description: "Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "Huge Thumb Card",
              description: "Desc",
              layout: "compact",
              thumbnail: { path: "t.png", alt: "x" },
            }),
          ),
          "t.png": hugeThumb,
          "a.txt": encoder.encode("hi"),
        },
        "bafy-nested": {
          "sub/a.txt": encoder.encode("hello"),
          "sub/b.txt": encoder.encode("world"),
          "root.txt": encoder.encode("1234567890"),
        },
      };

      const vfs: VfsSource = {
        get(target, path) {
          if (target === "bafy-file-root") {
            return Promise.resolve({
              type: "file",
              cid: "cid-file-root",
              size: 1,
              content: toStream(new Uint8Array([1])),
            } satisfies VfsNode);
          }
          const files = store[target];
          if (!files) return Promise.reject(new Error(`Missing ${target}`));
          const clean = (path ?? "").replace(/^\/+|\/+$/g, "");
          const bytes = clean ? files[clean] : undefined;
          if (bytes) {
            return Promise.resolve({
              type: "file",
              cid: `cid-${target}-${clean}`,
              size: bytes.byteLength,
              content: toStream(bytes),
            } satisfies VfsNode);
          }
          const prefix = clean ? `${clean}/` : "";
          const entries = new Map<string, "file" | "directory">();
          for (const key of Object.keys(files)) {
            if (!key.startsWith(prefix)) continue;
            const rest = key.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash >= 0) entries.set(rest.slice(0, slash), "directory");
            else if (rest) entries.set(rest, "file");
          }
          if (entries.size === 0 && clean) {
            return Promise.reject(
              Object.assign(new Error(`Missing path ${clean}`), {
                code: "ENOENT",
              }),
            );
          }
          return Promise.resolve({
            type: "directory",
            cid: `cid-dir-${target}-${clean || "root"}`,
            entries: [...entries.entries()].map(([name, type]) => ({
              name,
              type,
              cid: `cid-${target}-${name}`,
            })),
          } satisfies VfsNode);
        },
      };

      const insp = createBundleInspector(() => vfs);
      expect(await insp.resolveDirEntryCid("bafy-nested", "")).toBe(
        "bafy-nested",
      );
      expect(await insp.inspectBundle("bafy-file-root")).toMatchObject({
        reachable: false,
      });
      const bigPrev = await insp.getPreviewCard("bafy-big-preview");
      expect(bigPrev?.degradedReason).toBe("PREVIEW_MANIFEST_TOO_LARGE");

      const loosePrev = await insp.getPreviewCard("bafy-loose-preview");
      expect(loosePrev?.title).toBe("Loose Title");

      const emptyThumb = await insp.getPreviewCard("bafy-empty-thumb");
      expect(emptyThumb?.degradedReason).toBe("THUMBNAIL_EMPTY");

      const hugeThumbCard = await insp.getPreviewCard("bafy-huge-thumb");
      expect(hugeThumbCard?.degradedReason).toBe("THUMBNAIL_TOO_LARGE");

      // collectBundleFilesForInlining: nested success, maxFiles limit, maxTotalBytes limit, non-dir root
      const nestedOk = await insp.collectBundleFilesForInlining("bafy-nested");
      expect(nestedOk.ok).toBe(true);
      const tooManyFiles = await insp.collectBundleFilesForInlining(
        "bafy-nested",
        { maxFiles: 1 },
      );
      expect(tooManyFiles.ok).toBe(false);
      const tooManyBytes = await insp.collectBundleFilesForInlining(
        "bafy-nested",
        { maxTotalBytes: 4 },
      );
      expect(tooManyBytes.ok).toBe(false);
      const nonDirCollect =
        await insp.collectBundleFilesForInlining("bafy-file-root");
      expect(nonDirCollect.ok).toBe(false);

      // 3. Session with offline editor (no VFS) + embed proxy tools + quota fallback + stakeholder proxy confirm
      const env = await createV3TestSessionEnv();
      const { channel, sent } = createMockEmbedChannel((method, params) => {
        const p = params as Record<string, unknown>;
        if (method === "open") {
          return Promise.resolve({
            result: {
              embedId: "e-proxy-1",
              childSessionId: "c-proxy-1",
              attachMode: "ephemeral_spawn",
              status: "active",
              readOnly: Boolean(p["readOnly"]),
              uiKind: "none",
              prefersBorder: false,
            },
          });
        }
        if (method === "rpc") {
          return Promise.resolve({
            result: {
              embedId: p["embedId"],
              payload: { jsonrpc: "2.0", id: 1, result: { ok: true } },
            },
          });
        }
        if (method === "events") {
          return Promise.resolve({
            result: {
              embedId: p["embedId"],
              seq: 2,
              snapshot: {
                sessionId: "c-proxy-1",
                mode: "open",
                status: "active",
                target: null,
                bundleCid: null,
                appCid: null,
                readOnly: false,
                confirmedCid: null,
                dirty: false,
                pendingDraft: null,
                webUrl: null,
                viewUri: null,
                preferredViewUri: null,
                views: [],
                updatedAt: "2026-12-15T06:00:00.000Z",
              },
              events: [],
            },
          });
        }
        return Promise.resolve({
          result: {
            embedId: p["embedId"],
            childSessionId: "c-proxy-1",
            outcome: { kind: "detached" },
          },
        });
      });

      const activeEmbedBridge = createEmbedChannelBridge(() =>
        makeMockAppContext({
          capabilities: ["session.embed"],
          openChannel: () => Promise.resolve(channel),
        }),
      );

      // Tiny quota editor (maxInlineFiles: 1) forces external-ref fallback on put_deliverable / put_blueprint
      const quotaEditor = createTowerViewer({
        inspector: env.inspector,
        embedBridge: activeEmbedBridge,
        maxInlineFiles: 1,
        maxInlineBytes: 1024,
        now: () => new Date("2026-12-15T08:00:00.000Z"),
        blueprintTypeDef: DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      });
      const quotaSession = await createViewerSession({
        viewer: quotaEditor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });

      const cid = env.bpNewCid;
      await quotaSession.query("embed_open", {
        kind: "target",
        target: cid,
        appCid: "bafy-a1",
        newSession: true,
        viewUri: "ui://test",
        readOnly: true,
      });
      await quotaSession.query("embed_open", {
        kind: "target",
        target: "/deliverables/d1",
        readOnly: false,
      });
      await quotaSession.query("embed_open", {
        kind: "session",
        sessionId: "s-existing",
        viewUri: "ui://test",
        readOnly: false,
      });
      await expect(
        quotaSession.query("embed_open", {
          kind: "target",
          target: " ipab://local/deliverables/d1",
        }),
      ).rejects.toThrow(/Unsupported target URI scheme/);
      await expect(
        quotaSession.query("embed_open", {
          kind: "target",
          target: cid,
          appCid: "ipab://local/apps/editor",
        }),
      ).rejects.toThrow(/Unsupported target URI scheme/);
      await expect(
        quotaSession.query("embed_open", {
          kind: "target",
          target: "/deliverables/d1",
          swarm: "local",
        }),
      ).rejects.toThrow(/swarm/);
      expect(sent.map((message) => message["params"])).toEqual([
        {
          kind: "target",
          target: cid,
          appCid: "bafy-a1",
          newSession: true,
          viewUri: "ui://test",
          readOnly: true,
        },
        { kind: "target", target: "/deliverables/d1", readOnly: true },
        {
          kind: "session",
          sessionId: "s-existing",
          viewUri: "ui://test",
          readOnly: true,
        },
      ]);
      await quotaSession.query("embed_rpc", {
        embedId: "e-proxy-1",
        payload: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: { cursor: "0" },
        },
      });
      await quotaSession.query("embed_events", {
        embedId: "e-proxy-1",
        afterSeq: 0,
        timeoutMs: 1000,
      });
      await quotaSession.query("embed_detach", {
        embedId: "e-proxy-1",
        dirtyPolicy: "negotiate-close",
        graceMs: 1000,
      });

      // Set focus to valid layer & read get_focus_context
      await quotaSession.query("set_focus", {
        focus: { target: "layer", layerId: "l1-brief" },
      });
      const focusL1 = (await quotaSession.query("get_focus_context", {}))
        .structuredContent as { focus: FocusState };
      expect(focusL1.focus.layerId).toBe("l1-brief");

      // Same CID update, followed by quota fallback for a new CID.
      const snapQ0 = (await quotaSession.query("read_tower", {}))
        .structuredContent as { hash: string };
      const before = structuredClone(quotaSession.model);
      const deliverableInput = {
        expectedModelHash: snapQ0.hash,
        layerId: "l1-brief",
        bundleCid: "bafy-d1",
      };
      await expect(
        quotaSession.apply("put_deliverable", {
          ...deliverableInput,
          targetUri: "ipab://local/deliverables/d1",
        }),
      ).rejects.toThrow(/Unsupported target URI scheme/);
      await expect(
        quotaSession.apply("put_deliverable", {
          ...deliverableInput,
          swarm: "local",
        }),
      ).rejects.toThrow(/swarm/);
      expect(quotaSession.model).toEqual(before);
      const afterSameD1 = (
        await quotaSession.apply("put_deliverable", {
          ...deliverableInput,
          targetUri: "/deliverables/d1",
          title: "Custom Title",
          updatedBy: "director",
        })
      ).result.structuredContent as { hash: string };
      const afterExtD1 = (
        await quotaSession.apply("put_deliverable", {
          expectedModelHash: afterSameD1.hash,
          layerId: "l1-brief",
          bundleCid: "bafy-d1-v2",
          updatedBy: "worker",
        })
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<string, { inlined: boolean }>;
      };
      expect(afterExtD1.deliverables["l1-brief"]?.inlined).toBe(false);

      // put_blueprint hitting maxInlineFiles quota fallback + updatedBy supervisor
      const afterExtBp = (
        await quotaSession.apply("put_blueprint", {
          expectedModelHash: afterExtD1.hash,
          bundleCid: env.bpNewCid,
          updatedBy: "supervisor",
        })
      ).result.structuredContent as {
        hash: string;
        blueprintMeta: BlueprintSlotMeta;
      };
      expect(afterExtBp.blueprintMeta.inlined).toBe(false);

      // Stakeholder proxy confirmation + update_blueprint with title & description
      const nextLayers = quotaSession.model.blueprint.layers.map((l) =>
        l.id === "l1-brief"
          ? { ...l, consensusLevel: "stakeholder" as const }
          : l,
      );
      const afterStakeholderBp = (
        await quotaSession.apply("update_blueprint", {
          expectedModelHash: afterExtBp.hash,
          title: "新蓝图标题",
          description: "新蓝图说明",
          layers: nextLayers,
          actor: "director",
          changeSummary: "提升 L1 至 Stakeholder",
        })
      ).result.structuredContent as { hash: string };

      const afterProxyConfirm = (
        await quotaSession.apply("confirm_consensus", {
          expectedModelHash: afterStakeholderBp.hash,
          layerId: "l1-brief",
        })
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<
          string,
          { consensusEvents: Array<{ confirmedBy: string }> }
        >;
      };
      expect(
        afterProxyConfirm.deliverables["l1-brief"]?.consensusEvents.at(-1)
          ?.confirmedBy,
      ).toBe("director_proxy_stakeholder");

      // Refresh specific layer without blueprint
      await quotaSession.apply("refresh_deliverables", {
        layerId: "l1-brief",
        includeBlueprint: false,
      });

      const savedQuota = await quotaSession.save();
      if (savedQuota.status !== "saved") {
        throw new Error(`Expected saved, received ${savedQuota.status}`);
      }
      const reopened = await createViewerSession({
        viewer: quotaEditor,
        bundleCid: savedQuota.bundleCid,
        storage: env.storage,
      });
      expect(reopened.model.deliverables["l1-brief"]?.targetUri).toBe(
        "/deliverables/d1",
      );
      await reopened.close();
      await quotaSession.close();

      // Offline editor (no VFS source at all) can still read_tower, update_blueprint, and save cleanly
      const offlineEditor = createTowerViewer({
        inspector: createBundleInspector(undefined),
        embedBridge: createEmbedChannelBridge(() => undefined),
      });
      const offlineSession = await createViewerSession({
        viewer: offlineEditor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });
      const offlineRead = (await offlineSession.query("read_tower", {}))
        .structuredContent as { hash: string };
      expect(offlineRead.hash).toBeTruthy();

      // submit_reevaluation on layer without deliverableCid throws
      const withoutL3 = offlineSession.model.blueprint.layers.concat({
        id: "l4-empty",
        name: "空层",
        expectedSchemaCid: null,
        typeLabel: "Open",
        prompt: "Empty",
        consensusLevel: "director",
      });
      const afterAddEmpty = (
        await offlineSession.apply("update_blueprint", {
          expectedModelHash: offlineRead.hash,
          layers: withoutL3,
          changeSummary: "添加空层",
        })
      ).result.structuredContent as { hash: string };
      await expect(
        offlineSession.apply("submit_reevaluation", {
          expectedModelHash: afterAddEmpty.hash,
          layerId: "l4-empty",
          recommendation: "revise",
          summary: "missing",
        }),
      ).rejects.toThrow();
      await expect(
        offlineSession.apply("confirm_consensus", {
          expectedModelHash: afterAddEmpty.hash,
          layerId: "l4-empty",
        }),
      ).rejects.toThrow();

      await offlineSession.save();
      await offlineSession.close();
    });

    it("covers createTowerCodec load/save inlining branches and app.ts minimal-optional tool paths", async () => {
      const env = await createV3TestSessionEnv();
      const encoder = new TextEncoder();

      const [noteSchemaCid, umlSchemaCid, weeklySchemaCid] = (
        await Promise.all([
          encodeSchema(NOTE_SCHEMA),
          encodeSchema(UML_SCHEMA),
          encodeSchema(WEEKLY_SCHEMA),
        ])
      ).map((b) => b.cid.toV1().toString()) as [string, string, string];
      const towerType = env.editor.codecs[0].type;
      const towerTypeCid = (await encodeSchema(towerType)).cid
        .toV1()
        .toString();

      // Build a minimal ViewerBundleReader helper
      const makeReader = (
        filesMap: Record<string, Uint8Array>,
        previewPath?: string,
      ): ViewerBundleReader => ({
        cid: "bafy-test-bundle",
        typeCid: towerTypeCid,
        type: towerType,
        manifest: {
          title: "Test Tower",
          description: "Desc",
          entry: "tower.yaml",
          type: ".bundle-type.yaml",
          ...(previewPath ? { preview: previewPath } : {}),
        },
        files: Object.keys(filesMap),
        readFile(path) {
          const b = filesMap[path];
          if (!b) return Promise.reject(new Error(`Missing ${path}`));
          return Promise.resolve(toStream(b));
        },
      });

      const baseBp = createHeteroDemoBlueprint({
        wikiSchemaCid: noteSchemaCid,
        umlSchemaCid,
        weeklySchemaCid,
      });
      const matBp = await materializeBlueprintBundle(
        baseBp,
        DEFAULT_BLUEPRINT_BUNDLE_TYPE,
      );
      const demoModel = createHeteroTowerDemoModel({
        wikiSchemaCid: noteSchemaCid,
        umlSchemaCid,
        weeklySchemaCid,
        blueprintBundleCid: matBp.cid,
        l1BundleCid: "bafy-d1",
        l2BundleCid: "bafy-d2",
        l3BundleCid: "bafy-d2",
      });

      // 1. Codec load error: missing tower.yaml & oversized file > 2MiB
      const codecNoInsp = createTowerCodec();
      await expect(codecNoInsp.load(makeReader({}), {})).rejects.toThrow(
        /Missing/,
      );
      await expect(
        codecNoInsp.load(
          makeReader({ "tower.yaml": new Uint8Array(2 * 1024 * 1024 + 8) }),
          {},
        ),
      ).rejects.toThrow(/exceeded/i);

      // 2. Codec save: inspector present, no staged files -> collects from inspector for blueprint + deliverable
      const codecWithInsp = createTowerCodec({
        inspector: env.inspector,
        now: () => new Date("2026-12-15T09:00:00.000Z"),
      });
      const baseFiles: Record<string, Uint8Array> = {
        "tower.yaml": encodeYaml(demoModel.project),
        "blueprint/meta.yaml": encoder.encode("not-valid-meta"),
        "deliverables/l1-brief/meta.yaml": encoder.encode("not-valid-meta"),
      };
      const patch1 = await codecWithInsp.save!(demoModel, {
        bundle: makeReader(baseFiles),
      });
      expect(patch1.files["blueprint/meta.yaml"]).toBeDefined();
      expect(patch1.previewPath).toBe(".bundle-preview.yaml");

      // 3. Codec save: inspector fails (unreachable cid) + materialized cid matches vs doesn't match
      const modelMismatchBp = structuredClone(demoModel);
      modelMismatchBp.blueprintMeta.bundleCid = "bafy-nonexistent-bp";
      modelMismatchBp.blueprintMeta.activeBundlePath =
        "blueprint/bundles/v0009-20261215-090000z";
      modelMismatchBp.deliverables["l1-brief"]!.bundleCid =
        "bafy-nonexistent-d1";
      modelMismatchBp.deliverables["l1-brief"]!.activeBundlePath =
        "deliverables/l1-brief/bundles/v0009-20261215-090000z";
      const patch2 = await codecWithInsp.save!(modelMismatchBp, {
        bundle: makeReader({
          "tower.yaml": encodeYaml(modelMismatchBp.project),
        }),
      });
      expect(
        (
          parseYaml(patch2.files["blueprint/meta.yaml"]!) as Record<
            string,
            unknown
          >
        )["inlined"],
      ).toBe(false);
      expect(
        (
          parseYaml(patch2.files["deliverables/l1-brief/meta.yaml"]!) as Record<
            string,
            unknown
          >
        )["inlined"],
      ).toBe(false);

      // 4. Codec save with NO inspector: materialized cid matches vs mismatches
      const patch3 = await codecNoInsp.save!(demoModel, {
        bundle: makeReader({ "tower.yaml": encodeYaml(demoModel.project) }),
      });
      expect(
        Object.keys(patch3.files).some((k) => k.includes("blueprint/bundles/")),
      ).toBe(true);
      const patch4 = await codecNoInsp.save!(modelMismatchBp, {
        bundle: makeReader({
          "tower.yaml": encodeYaml(modelMismatchBp.project),
        }),
      });
      expect(
        (
          parseYaml(patch4.files["blueprint/meta.yaml"]!) as Record<
            string,
            unknown
          >
        )["inlined"],
      ).toBe(false);

      // 5. Codec save: needsBpInline branch (activeBundlePath omitted) with inspector OK, materialized fallback, and mismatch
      const modelNoSlot = structuredClone(demoModel);
      delete modelNoSlot.blueprintMeta.activeBundlePath;
      const patch5 = await codecWithInsp.save!(modelNoSlot, {
        bundle: makeReader({ "tower.yaml": encodeYaml(modelNoSlot.project) }),
      });
      expect(
        (
          parseYaml(patch5.files["blueprint/meta.yaml"]!) as Record<
            string,
            unknown
          >
        )["inlined"],
      ).toBe(true);

      const patch6 = await codecNoInsp.save!(modelNoSlot, {
        bundle: makeReader({ "tower.yaml": encodeYaml(modelNoSlot.project) }),
      });
      expect(
        (
          parseYaml(patch6.files["blueprint/meta.yaml"]!) as Record<
            string,
            unknown
          >
        )["inlined"],
      ).toBe(true);

      const modelNoSlotMismatch = structuredClone(modelNoSlot);
      modelNoSlotMismatch.blueprintMeta.bundleCid = "bafy-mismatch-noslot";
      const patch7 = await codecNoInsp.save!(modelNoSlotMismatch, {
        bundle: makeReader(
          { "tower.yaml": encodeYaml(modelNoSlotMismatch.project) },
          ".bundle-preview.yaml",
        ),
      });
      expect(
        (
          parseYaml(patch7.files["blueprint/meta.yaml"]!) as Record<
            string,
            unknown
          >
        )["inlined"],
      ).toBe(false);

      // 6. app.ts minimal optional args on embed_* + put_blueprint sameCid + confirm_consensus type mismatch + delete active focused layer
      const { channel } = createMockEmbedChannel((method, params) => {
        const p = params as Record<string, unknown>;
        if (method === "open") {
          return Promise.resolve({
            result: {
              embedId: "e-min",
              childSessionId: "c-min",
              attachMode: "ephemeral_spawn",
              status: "active",
              readOnly: false,
              uiKind: "none",
              prefersBorder: false,
            },
          });
        }
        return Promise.resolve({
          result:
            method === "rpc"
              ? {
                  embedId: p["embedId"],
                  payload: { jsonrpc: "2.0", result: {} },
                }
              : method === "events"
                ? {
                    embedId: p["embedId"],
                    seq: 1,
                    snapshot: {
                      sessionId: "c-min",
                      mode: "open",
                      status: "active",
                      target: null,
                      bundleCid: null,
                      appCid: null,
                      readOnly: false,
                      confirmedCid: null,
                      dirty: false,
                      pendingDraft: null,
                      webUrl: null,
                      viewUri: null,
                      preferredViewUri: null,
                      views: [],
                      updatedAt: "2026-12-15T06:00:00.000Z",
                    },
                    events: [],
                  }
                : {
                    embedId: p["embedId"],
                    childSessionId: "c-min",
                    outcome: { kind: "detached" },
                  },
        });
      });
      const minEditor = createTowerViewer({
        inspector: env.inspector,
        embedBridge: createEmbedChannelBridge(() =>
          makeMockAppContext({
            capabilities: ["session.embed"],
            openChannel: () => Promise.resolve(channel),
          }),
        ),
      });
      const minSession = await createViewerSession({
        viewer: minEditor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });

      // Minimal embed_* calls (omit optional fields)
      await minSession.query("embed_open", {
        kind: "target",
        target: "bafy-d1",
      });
      await minSession.query("embed_open", {
        kind: "session",
        sessionId: "s-min",
      });
      await minSession.query("embed_rpc", {
        embedId: "e-min",
        payload: { jsonrpc: "2.0", method: "ping" },
      });
      await minSession.query("embed_events", { embedId: "e-min" });
      await minSession.query("embed_detach", { embedId: "e-min" });

      // Set focus to l2-architecture then delete l2-architecture so get_focus_context falls back
      await minSession.query("set_focus", {
        focus: { target: "layer", layerId: "l2-architecture" },
      });
      const s0 = (await minSession.query("read_tower", {}))
        .structuredContent as {
        hash: string;
        blueprintMeta: BlueprintSlotMeta;
      };

      // put_blueprint sameCid
      const sSameBp = (
        await minSession.apply("put_blueprint", {
          expectedModelHash: s0.hash,
          bundleCid: s0.blueprintMeta.bundleCid,
          updatedBy: "director",
        })
      ).result.structuredContent as { hash: string };

      // Confirm consensus type mismatch error (bind Note bundle bafy-d1 to UML layer l2-architecture)
      const sWrongSchema = (
        await minSession.apply("put_deliverable", {
          expectedModelHash: sSameBp.hash,
          layerId: "l2-architecture",
          bundleCid: "bafy-d1",
          updatedBy: "director",
        })
      ).result.structuredContent as { hash: string };
      await expect(
        minSession.apply("confirm_consensus", {
          expectedModelHash: sWrongSchema.hash,
          layerId: "l2-architecture",
        }),
      ).rejects.toThrow(/type mismatch/i);

      // Delete focused layer l2-architecture + add brand new layer without meta, then call get_focus_context & read_layer & add_feedback on new layer
      const remaining = minSession.model.blueprint.layers
        .filter((l) => l.id !== "l2-architecture")
        .concat({
          id: "l-brand-new",
          name: "全新层",
          expectedSchemaCid: null,
          typeLabel: "Open",
          prompt: "New",
          consensusLevel: "director",
        });
      const sAfterDel = (
        await minSession.apply("update_blueprint", {
          expectedModelHash: sWrongSchema.hash,
          layers: remaining,
          changeSummary: "删 L2 增全新层",
        })
      ).result.structuredContent as { hash: string };
      const fallbackFocus = (await minSession.query("get_focus_context", {}))
        .structuredContent as { focus: FocusState };
      expect(fallbackFocus.focus.layerId).not.toBe("l2-architecture");
      await minSession.query("read_layer", { layerId: "l-brand-new" });
      await minSession.apply("add_feedback", {
        expectedModelHash: sAfterDel.hash,
        layerId: "l-brand-new",
        message: "first feedback on brand new layer",
      });
      await minSession.close();

      // 7. Inspector missing-manifest/missing-thumb/minimal-manifest/nested-dir/orphan-inline branches
      const inspExtraStore: Record<string, Record<string, Uint8Array>> = {
        "bafy-missing-preview-file": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "No Preview File",
              description: "Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          "a.txt": encoder.encode("hi"),
        },
        "bafy-missing-thumb-file": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "No Thumb File",
              description: "Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              thumbnail: { path: "missing.png", alt: "x" },
            }),
          ),
          "a.txt": encoder.encode("hi"),
        },
        "bafy-scalar-preview": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Scalar Preview",
              description: "Desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          ".bundle-preview.yaml": encoder.encode('"just-a-string"\n'),
          "a.txt": encoder.encode("hi"),
        },
        "bafy-valid-bp": { ...matBp.files },
        "bafy-minimal-bundle": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Minimal",
              description: "Minimal desc",
              entry: "a.txt",
              type: ".bundle-type.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(
            JSON.stringify({ contentType: "text/plain" }),
          ),
          "a.txt": encoder.encode("hi"),
        },
        "bafy-deep": {
          "a/b/c.txt": encoder.encode("deep"),
        },
      };
      const extraVfs: VfsSource = {
        get(target, path) {
          const files = inspExtraStore[target];
          if (!files) return Promise.reject(new Error("raw missing target"));
          const clean = (path ?? "").replace(/^\/+|\/+$/g, "");
          const bytes = clean ? files[clean] : undefined;
          if (bytes) {
            return Promise.resolve({
              type: "file",
              cid: `cid-${target}-${clean}`,
              size: bytes.byteLength,
              content: toStream(bytes),
            } satisfies VfsNode);
          }
          const prefix = clean ? `${clean}/` : "";
          const entries = new Map<string, "file" | "directory">();
          for (const key of Object.keys(files)) {
            if (!key.startsWith(prefix)) continue;
            const rest = key.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash >= 0) entries.set(rest.slice(0, slash), "directory");
            else if (rest) entries.set(rest, "file");
          }
          if (entries.size === 0 && clean) {
            return Promise.reject(
              Object.assign(new Error(`Missing ${clean}`), {
                code: "ENOENT",
              }),
            );
          }
          return Promise.resolve({
            type: "directory",
            cid: `cid-dir-${target}-${clean || "root"}`,
            entries: [...entries.entries()].map(([name, type]) => ({
              name,
              type,
              cid: `cid-${target}-${name}`,
            })),
          } satisfies VfsNode);
        },
      };
      const extraInsp = createBundleInspector(extraVfs);
      const ac = new AbortController();
      expect(
        (await extraInsp.getPreviewCard("bafy-missing-preview-file"))
          ?.degradedReason,
      ).toBe("PREVIEW_MANIFEST_MISSING");
      expect(
        (await extraInsp.getPreviewCard("bafy-missing-thumb-file"))
          ?.degradedReason,
      ).toBe("THUMBNAIL_MISSING");
      expect(
        (await extraInsp.getPreviewCard("bafy-scalar-preview"))?.title,
      ).toBe("Scalar Preview");
      const minBpInsp = await extraInsp.inspectBlueprintBundle(
        "bafy-minimal-bundle",
        { force: true, signal: ac.signal },
      );
      expect(minBpInsp.reachable).toBe(false);
      const validBpInsp = await extraInsp.inspectBlueprintBundle(
        "bafy-valid-bp",
        { force: true, signal: ac.signal },
      );
      expect(validBpInsp.reachable).toBe(true);
      const unreachBpInsp = await extraInsp.inspectBlueprintBundle(
        "bafy-missing-raw",
        { force: true, signal: ac.signal },
      );
      expect(unreachBpInsp.reachable).toBe(false);
      const orphanWithInline = await extraInsp.inspectLayer(
        undefined,
        { ...createEmptyLayerMeta("orp"), bundleCid: "bafy-valid-bp" },
        { inlineAppCid: "APP_ORP", force: true, signal: ac.signal },
      );
      expect(orphanWithInline?.appSource).toBe("inline");
      expect(await extraInsp.resolveDirEntryCid("bafy-deep", "a/b")).toBe(
        "cid-bafy-deep-b",
      );

      // 8. app.ts with AbortSignal on queries/operators + confirm_consensus resolving open feedback + unknown layerId guard
      const sigSession = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });
      const sig = ac.signal;
      const r0 = (await sigSession.query("read_tower", {}, sig))
        .structuredContent as { hash: string };
      await expect(
        sigSession.apply(
          "put_deliverable",
          {
            expectedModelHash: r0.hash,
            layerId: "no-such-layer",
            bundleCid: "bafy-d1",
            updatedBy: "director",
          },
          sig,
        ),
      ).rejects.toThrow(/Layer not found/i);

      const rFb = (
        await sigSession.apply(
          "add_feedback",
          {
            expectedModelHash: r0.hash,
            layerId: "l2-architecture",
            message: "open feedback to be resolved on confirm",
          },
          sig,
        )
      ).result.structuredContent as { hash: string };
      const rConfirm = (
        await sigSession.apply(
          "confirm_consensus",
          {
            expectedModelHash: rFb.hash,
            layerId: "l2-architecture",
            resolveOpenFeedback: true,
          },
          sig,
        )
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<
          string,
          { feedback: Array<{ resolved: boolean }> }
        >;
      };
      expect(
        rConfirm.deliverables["l2-architecture"]?.feedback.every(
          (f) => f.resolved,
        ),
      ).toBe(true);
      const rRef = (
        await sigSession.apply(
          "refresh_deliverables",
          { layerId: "l2-architecture", includeBlueprint: true },
          sig,
        )
      ).result.structuredContent as { hash: string };
      const rPutD = (
        await sigSession.apply(
          "put_deliverable",
          {
            expectedModelHash: rRef.hash,
            layerId: "l1-brief",
            bundleCid: "bafy-d1-v2",
            updatedBy: "supervisor",
          },
          sig,
        )
      ).result.structuredContent as { hash: string };
      const rEval = (
        await sigSession.apply(
          "submit_reevaluation",
          {
            expectedModelHash: rPutD.hash,
            layerId: "l2-architecture",
            recommendation: "reconfirm",
            summary: "ok with signal",
          },
          sig,
        )
      ).result.structuredContent as { hash: string };
      const rPutBp = (
        await sigSession.apply(
          "put_blueprint",
          {
            expectedModelHash: rEval.hash,
            bundleCid: env.bpNewCid,
            updatedBy: "embedded_app",
          },
          sig,
        )
      ).result.structuredContent as { hash: string };
      const rUpdBp = (
        await sigSession.apply(
          "update_blueprint",
          {
            expectedModelHash: rPutBp.hash,
            layers: sigSession.model.blueprint.layers,
            changeSummary: "signal update",
          },
          sig,
        )
      ).result.structuredContent as { hash: string };
      const rFb2 = (
        await sigSession.apply(
          "add_feedback",
          {
            expectedModelHash: rUpdBp.hash,
            layerId: "l2-architecture",
            message: "manual resolve",
          },
          sig,
        )
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<string, { feedback: Array<{ id: string }> }>;
      };
      const fbId2 = rFb2.deliverables["l2-architecture"]!.feedback.at(-1)!.id;
      await sigSession.apply(
        "resolve_feedback",
        {
          expectedModelHash: rFb2.hash,
          layerId: "l2-architecture",
          feedbackId: fbId2,
        },
        sig,
      );
      await sigSession.close();

      // 9. Inspector towerCid slot resolution (blueprint & deliverable activeBundlePath) + layer without meta / unreadable directory
      const bpWithTower = await env.inspector.inspectBlueprintBundle(
        matBp.cid,
        {
          blueprintMeta: demoModel.blueprintMeta,
          force: true,
        },
      );
      expect(bpWithTower.reachable).toBe(true);
      const l1WithTower = await env.inspector.inspectLayer(
        demoModel.blueprint.layers[0],
        demoModel.deliverables["l1-brief"],
        { towerCid: "bafy-tower-init", force: true },
      );
      expect(l1WithTower?.reachable).toBe(true);

      // 10. format.ts long summary truncation (> 1000 chars)
      const longDescModel = structuredClone(demoModel);
      longDescModel.project.description = "长描述".repeat(500);
      const longPatch = await codecNoInsp.save!(longDescModel, {
        bundle: makeReader({
          "tower.yaml": encodeYaml(longDescModel.project),
        }),
      });
      expect(longPatch.files[".bundle-preview.yaml"]).toBeDefined();

      // 11. Inspector non-file read error, preview loose fields without title/desc/layout, and app.ts put_deliverable on new layer + read_layer orphan without inspection
      const loosePreviewStore: Record<string, Record<string, Uint8Array>> = {
        "bafy-dir-as-file": {
          ".bundle.yaml/nested": encoder.encode("nested"),
        },
        "bafy-empty-loose": {
          ".bundle.yaml": encoder.encode(
            stringifyYaml({
              title: "Fallback T",
              description: "Fallback D",
              entry: "a.txt",
              type: ".bundle-type.yaml",
              preview: ".bundle-preview.yaml",
            }),
          ),
          ".bundle-type.yaml": encoder.encode(JSON.stringify(NOTE_SCHEMA)),
          ".bundle-preview.yaml": encoder.encode(
            stringifyYaml({
              title: "   ",
              description: 123,
              layout: "unknown-layout",
              extra: true,
            }),
          ),
          "a.txt": encoder.encode("hi"),
        },
      };
      const looseVfs: VfsSource = {
        get(target, path) {
          const files = loosePreviewStore[target];
          if (!files) return Promise.reject(new Error(`Missing ${target}`));
          const clean = (path ?? "").replace(/^\/+|\/+$/g, "");
          const bytes = clean ? files[clean] : undefined;
          if (bytes) {
            return Promise.resolve({
              type: "file",
              cid: `cid-${target}-${clean}`,
              size: bytes.byteLength,
              content: toStream(bytes),
            } satisfies VfsNode);
          }
          const prefix = clean ? `${clean}/` : "";
          const entries = new Map<string, "file" | "directory">();
          for (const key of Object.keys(files)) {
            if (!key.startsWith(prefix)) continue;
            const rest = key.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash >= 0) entries.set(rest.slice(0, slash), "directory");
            else if (rest) entries.set(rest, "file");
          }
          return Promise.resolve({
            type: "directory",
            cid: `cid-dir-${target}-${clean || "root"}`,
            entries: [...entries.entries()].map(([name, type]) => ({
              name,
              type,
              cid: `cid-${target}-${name}`,
            })),
          } satisfies VfsNode);
        },
      };
      const looseInsp = createBundleInspector(looseVfs);
      expect(await looseInsp.inspectBundle("bafy-dir-as-file")).toMatchObject({
        reachable: false,
      });
      const looseCard = await looseInsp.getPreviewCard("bafy-empty-loose");
      expect(looseCard?.title).toBe("Fallback T");
      expect(looseCard?.layout).toBe("compact");
      // Also resolveInlineApps when apps/ has non-directory entries
      expect(await looseInsp.resolveInlineApps("bafy-empty-loose")).toEqual({
        layerAppCids: {},
      });

      // app.ts: put_deliverable on brand-new layer without prior meta, read_layer on orphan without inspection
      const newMetaSession = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });
      const nm0 = (await newMetaSession.query("read_tower", {}))
        .structuredContent as { hash: string };
      const nmLayers = newMetaSession.model.blueprint.layers.concat({
        id: "l-fresh-meta",
        name: "全新无Meta层",
        expectedSchemaCid: null,
        typeLabel: "Open",
        prompt: "Fresh",
        consensusLevel: "director",
      });
      const nm1 = (
        await newMetaSession.apply("update_blueprint", {
          expectedModelHash: nm0.hash,
          layers: nmLayers,
          changeSummary: "加全新无Meta层",
        })
      ).result.structuredContent as { hash: string };
      await newMetaSession.apply("put_deliverable", {
        expectedModelHash: nm1.hash,
        layerId: "l-fresh-meta",
        bundleCid: "bafy-d1",
        updatedBy: "director",
      });
      // Also verify app.ts read_tower when all layers are consensus & orphan has no bundleCid & blueprint has no description
      const allDoneSession = await createViewerSession({
        viewer: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });
      env.makeL3Reachable();
      const ad0 = (await allDoneSession.query("read_tower", {}))
        .structuredContent as { hash: string };
      const adRef = (
        await allDoneSession.apply("refresh_deliverables", {
          layerId: "l3-delivery",
        })
      ).result.structuredContent as { hash: string };
      await allDoneSession.apply("confirm_consensus", {
        expectedModelHash: adRef.hash,
        layerId: "l3-delivery",
        level: "director",
      });
      const adFocus = (await allDoneSession.query("get_focus_context", {}))
        .structuredContent as { focus: FocusState };
      expect(adFocus.focus.layerId).toBe("l1-brief");
      const adRead = (await allDoneSession.query("read_tower", {}))
        .structuredContent as { reduced: { consensusCount: number } };
      expect(adRead.reduced.consensusCount).toBe(3);
      await allDoneSession.close();
      expect(ad0.hash).toBeTruthy();

      await newMetaSession.close();
    });
  },
);
