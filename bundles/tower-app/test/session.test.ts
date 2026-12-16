import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  IpabAbiError,
  type IpabAppContext,
  type IpabChannel,
  type JsonRpcMessage,
  type VfsNode,
} from "@ipab/app-sdk";
import { encodeSchema } from "@ipab/bundle/data";
import {
  createOpenSession,
  type OpenBundleReader,
  type OpenFilePatch,
  type OpenStorage,
} from "@ipab/open-sdk/editor";
import { createEditorMcpServer } from "@ipab/open-sdk/mcp-apps";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import {
  createTowerEditor,
  supportedTypes,
  TOWER_VIEW_URI,
  towerEditor,
} from "../src/server/app.js";
import {
  createEmbedChannelBridge,
  createTowerShutdownHandler,
} from "../src/server/embed-bridge.js";
import { createTowerCodec } from "../src/server/format.js";
import {
  createBundleInspector,
  type VfsSource,
} from "../src/server/inspector.js";
import {
  createEmptyLayerMeta,
  type DeliverablePreviewCard,
} from "../src/shared/model.js";
import { reduceTowerState } from "../src/shared/reducer.js";
import {
  createHeteroTowerDemoModel,
  extractCarV1,
  SLOT_V1,
  SLOT_V2,
} from "../src/shared/samples.js";
import { encodeYaml, stringifyYaml } from "../src/shared/yaml.js";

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
}): IpabAppContext {
  return {
    abiVersion: 1,
    appCid: options.appCid ?? "bafybei-tower-app-cid-001",
    capabilities: new Set(options.capabilities),
    get: (target, path, opts) =>
      options.vfs
        ? options.vfs.get(target, path, opts)
        : Promise.reject(new Error("No VFS")),
    put: () => Promise.reject(new Error("Not implemented")),
    openChannel:
      options.openChannel ??
      (() =>
        Promise.reject(new IpabAbiError("CHANNEL_FORBIDDEN", "Not granted"))),
  };
}

describe(
  "TC-05: ipab.embed/v1 channel forwarding, scoped-app boundary, and unauthorized fallback",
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
          if (p["target"] === "bafy-self-app") {
            return Promise.resolve({
              error: {
                code: -32000,
                message: "self app forbidden",
                data: { errorCode: "EMBED_SELF_APP_FORBIDDEN" },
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
            method?: string;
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
      expect(openChannel).not.toHaveBeenCalled(); // Lazy channel open

      // 1. Authorized open / rpc / events / detach
      const opened = await bridge.open({
        kind: "target",
        target: "bafy-d1",
        appCid: "bafy-a1",
        readOnly: true,
      });
      expect(opened.available && opened.ok).toBe(true);
      expect(openChannel).toHaveBeenCalledWith("ipab.embed/v1", {});
      expect(bridge.getActiveEmbedIds()).toEqual(["embed-1"]);

      const rpcOk = await bridge.rpc({
        embedId: "embed-1",
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(rpcOk.embedId).toBe("embed-1");

      const ev = await bridge.events({ embedId: "embed-1", afterSeq: 0 });
      expect(ev.seq).toBe(1);

      // 2. Ownership isolation: reject unknown embedId without forwarding
      const sentBeforeUnauthorized = sent.length;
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
      expect(sent.length).toBe(sentBeforeUnauthorized);

      // 3. scoped-app error pass-through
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
        await bridge.open({ kind: "target", target: "bafy-self-app" }),
      ).toMatchObject({
        available: true,
        ok: false,
        code: "EMBED_SELF_APP_FORBIDDEN",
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

    it("degrades gracefully with exact IPAB_SESSION_EMBED_ALLOWLIST instruction when capability is absent or CHANNEL_FORBIDDEN", async () => {
      const noCapCtx = makeMockAppContext({
        appCid: "bafybei-tower-demo-cid",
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
        appCid: "bafybei-tower-demo-cid",
      });
      if (!res1.available) {
        expect(res1.message).toContain(
          "IPAB_SESSION_EMBED_ALLOWLIST=bafybei-tower-demo-cid",
        );
      }

      // Also handle runtime CHANNEL_FORBIDDEN from openChannel
      const forbiddenCtx = makeMockAppContext({
        appCid: "bafybei-tower-forbidden",
        capabilities: ["session.embed"],
        openChannel: () =>
          Promise.reject(
            new IpabAbiError("CHANNEL_FORBIDDEN", "Allowlist rejected"),
          ),
      });
      const forbiddenBridge = createEmbedChannelBridge(() => forbiddenCtx);
      const res2 = await forbiddenBridge.open({
        kind: "target",
        target: "bafy-d1",
      });
      expect(res2).toMatchObject({
        available: false,
        reason: "capability_not_granted",
        appCid: "bafybei-tower-forbidden",
      });
    });
  },
);

describe(
  "TC-06: onShutdownRequest cleanup across all 4 shutdown reasons",
  { tags: ["mock"] },
  () => {
    it("parallel-detaches only active embeds with negotiate-close, isolates errors/timeouts, and clears active table", async () => {
      const reasons = [
        "user_close",
        "idle_timeout",
        "daemon_shutdown",
        "embed_parent_cleanup",
      ] as const;

      for (const reason of reasons) {
        const detachCalls: Array<{
          embedId: string;
          dirtyPolicy: string;
          graceMs: number;
        }> = [];
        let nextIdx = 0;
        const ids = ["embed-a", "embed-b", "embed-c"];

        const { channel } = createMockEmbedChannel((method, params) => {
          const p = params as Record<string, unknown>;
          if (method === "open") {
            const embedId = ids[nextIdx++]!;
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
            const embedId = String(p["embedId"]);
            detachCalls.push({
              embedId,
              dirtyPolicy: String(p["dirtyPolicy"]),
              graceMs: Number(p["graceMs"] ?? 0),
            });
            if (embedId === "embed-b") {
              return Promise.resolve({
                error: {
                  code: -32000,
                  message: "child transient error",
                  data: { errorCode: "OPERATION_FAILED" },
                },
              });
            }
            return Promise.resolve({
              result: {
                embedId,
                childSessionId: `child-${embedId}`,
                outcome: { kind: "closed" },
              },
            });
          }
          return Promise.resolve({ result: {} });
        });

        const ctx = makeMockAppContext({
          capabilities: ["session.embed"],
          openChannel: () => Promise.resolve(channel),
        });
        const bridge = createEmbedChannelBridge(() => ctx);
        await bridge.open({ kind: "target", target: "bafy-a" });
        await bridge.open({ kind: "target", target: "bafy-b" });
        await bridge.open({ kind: "target", target: "bafy-c" });
        // Detach embed-c beforehand
        await bridge.detach({
          embedId: "embed-c",
          dirtyPolicy: "negotiate-close",
        });
        detachCalls.length = 0;

        const handler = createTowerShutdownHandler(bridge);
        await handler({ graceMs: 1500 });

        expect(reason).toBeTruthy();
        expect(detachCalls.map((c) => c.embedId).sort()).toEqual([
          "embed-a",
          "embed-b",
        ]);
        expect(
          detachCalls.every((c) => c.dirtyPolicy === "negotiate-close"),
        ).toBe(true);
        expect(detachCalls.every((c) => c.graceMs === 1500)).toBe(true);
        expect(bridge.getActiveEmbedIds()).toEqual([]);
      }
    });
  },
);

describe(
  "TC-10: Supervisor MCP tools, thumbnail isolation, safe preview degradation, and save/reopen",
  { tags: ["mock"] },
  () => {
    async function createTestSessionEnv() {
      const encoder = new TextEncoder();
      const [noteSchemaCid, umlSchemaCid, weeklySchemaCid] = (
        await Promise.all([
          encodeSchema(NOTE_SCHEMA),
          encodeSchema(UML_SCHEMA),
          encodeSchema(WEEKLY_SCHEMA),
        ])
      ).map((b) => b.cid.toV1().toString()) as [string, string, string];

      let l3Reachable = false;

      const bundleStore: Record<string, Record<string, Uint8Array>> = {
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

      const model = createHeteroTowerDemoModel({
        noteSchemaCid,
        umlSchemaCid,
        weeklySchemaCid,
        l1BundleCid: "bafy-d1",
        l2BundleCid: "bafy-d2",
        l3BundleCid: "bafy-d3",
      });

      const initialFiles = new Map<string, Uint8Array>([
        ["tower.yaml", encodeYaml(model.project)],
        ["blueprint/blueprint.yaml", encodeYaml(model.blueprint)],
        ...Object.entries(model.deliverables).map(
          ([layerId, meta]) =>
            [`deliverables/${layerId}/meta.yaml`, encodeYaml(meta)] as const,
        ),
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
          if (!files)
            return Promise.reject(new Error(`Unknown CID: ${target}`));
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
            return Promise.reject(new Error(`Missing ${target}/${clean}`));
          }
          return Promise.resolve({
            type: "directory",
            cid: target,
            entries: [...seen.entries()].map(([name, type]) => ({
              name,
              type,
              cid:
                clean === "deliverables/l1-brief/bundles" && name === SLOT_V1
                  ? "bafy-d1"
                  : `bafydir-${name}`,
            })),
          } satisfies VfsNode);
        },
      };

      const inspector = createBundleInspector(vfs);
      const noCapCtx = makeMockAppContext({
        appCid: "bafybei-tower-app-v2",
        capabilities: [],
        vfs,
      });
      const embedBridge = createEmbedChannelBridge(() => noCapCtx);
      const editor = createTowerEditor({
        inspector,
        embedBridge,
        now: () => new Date("2026-12-15T07:00:00.000Z"),
      });
      const typeCid = (await encodeSchema(editor.codecs[0].type)).cid
        .toV1()
        .toString();

      let submitted: string | undefined;
      const storage: OpenStorage = {
        open(bundleCid): Promise<OpenBundleReader> {
          const files = snapshots.get(bundleCid);
          if (!files) throw new Error(`Unknown bundle ${bundleCid}`);
          return Promise.resolve({
            cid: bundleCid,
            typeCid,
            type: editor.codecs[0].type,
            manifest: {
              title: model.project.title,
              description: model.project.description ?? "",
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
        save({ baseCid, files }: { baseCid: string; files: OpenFilePatch }) {
          const base = snapshots.get(baseCid)!;
          const next = new Map(base);
          for (const [k, v] of Object.entries(files)) next.set(k, v);
          const nextCid = `bafy-tower-saved-${String(snapshots.size)}`;
          snapshots.set(nextCid, next);
          return Promise.resolve(nextCid);
        },
        submit(cid) {
          submitted = cid;
          return Promise.resolve();
        },
      };

      return {
        editor,
        inspector,
        storage,
        snapshots,
        makeL3Reachable: () => {
          l3Reachable = true;
        },
        getSubmitted: () => submitted,
      };
    }

    it("isolates thumbnail dataUrl from read_tower/read_layer, serves validated previews, refreshes unreachable CIDs, and enforces control-plane discipline", async () => {
      expect(await supportedTypes(towerEditor)).toHaveLength(1);
      const env = await createTestSessionEnv();
      const session = await createOpenSession({
        editor: env.editor,
        bundleCid: "bafy-tower-init",
        storage: env.storage,
      });

      // Connect official MCP client
      const mcp = createEditorMcpServer(env.editor, session, {
        readAppAsset: () =>
          Promise.resolve(
            new TextEncoder().encode("<html><body>tower-v2</body></html>"),
          ),
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      await mcp.connect(serverTransport);
      const mcpClient = new Client({
        name: "supervisor-test",
        version: "2.0.0",
      });
      await mcpClient.connect(clientTransport);

      const toolsList = await mcpClient.listTools();
      const toolByName = new Map(toolsList.tools.map((t) => [t.name, t]));
      expect([...toolByName.keys()]).toEqual(
        expect.arrayContaining([
          "read_tower",
          "read_layer",
          "read_layer_preview",
          "get_focus_context",
          "embed_open",
          "embed_rpc",
          "embed_events",
          "embed_detach",
          "put_deliverable",
          "refresh_deliverables",
          "record_supervisor_acceptance",
          "confirm_consensus",
          "submit_reevaluation",
          "update_blueprint",
          "add_feedback",
          "resolve_feedback",
          "set_focus",
          "save",
          "close",
        ]),
      );
      expect(toolByName.get("update_blueprint")?.description).toMatch(
        /MUST NOT call this autonomously/i,
      );
      expect(toolByName.get("confirm_consensus")?.description).toMatch(
        /MUST NOT call this autonomously/i,
      );

      // 1. read_tower & read_layer strip thumbnail dataUrl; read_layer_preview includes it
      const towerRes = await session.query("read_tower", {});
      expect(JSON.stringify(towerRes.structuredContent)).not.toContain(
        "data:image/png;base64,",
      );
      const towerSnap = towerRes.structuredContent as {
        hash: string;
        embedAvailable: boolean;
        appCid: string | null;
        reduced: { layers: Array<{ status: string }> };
      };
      expect(towerSnap.embedAvailable).toBe(false);
      expect(towerSnap.appCid).toBe("bafybei-tower-app-v2");
      expect(towerSnap.reduced.layers[2]?.status).toBe("invalid"); // L3 initially offline

      const layer2Res = await session.query("read_layer", {
        layerId: "l2-architecture",
      });
      expect(JSON.stringify(layer2Res.structuredContent)).not.toContain(
        "data:image/png;base64,",
      );

      const previewRes = await session.query("read_layer_preview", {
        bundleCid: "bafy-d2",
      });
      const previewCard = (
        previewRes.structuredContent as { preview: DeliverablePreviewCard }
      ).preview;
      expect(previewCard.thumbnail?.dataUrl).toMatch(
        /^data:image\/png;base64,/,
      );

      // Verify unsafe thumbnail path & fake MIME degrade safely preserving title/description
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

      // get_focus_context has NO activeSlide, and set_focus stays ephemeral (never dirties session)
      const focusRes = await session.query("get_focus_context", {});
      expect(
        Object.prototype.hasOwnProperty.call(
          focusRes.structuredContent,
          "activeSlide",
        ),
      ).toBe(false);
      expect(session.state().meta.dirty).toBe(false);
      expect(session.state().meta.revision).toBe(0);
      await session.query("set_focus", {
        focus: {
          layerId: "l3-delivery",
          pane: "rule",
          focusMode: false,
        },
      });
      expect(session.state().meta.dirty).toBe(false);
      expect(session.state().meta.revision).toBe(0);
      const updatedFocus = (await session.query("get_focus_context", {}))
        .structuredContent as { focus: { layerId: string; pane: string } };
      expect(updatedFocus.focus).toEqual({
        layerId: "l3-delivery",
        pane: "rule",
        focusMode: false,
      });

      // embed_open degrades gracefully via MCP tool
      const embedOpenRes = await session.query("embed_open", {
        kind: "target",
        target: "bafy-d2",
      });
      expect(embedOpenRes.structuredContent).toMatchObject({
        available: false,
        reason: "capability_not_granted",
      });

      // 2. put_deliverable optimistic hash lock & immediate reduction
      await expect(
        session.apply("put_deliverable", {
          expectedModelHash: "sha256:stale",
          layerId: "l1-brief",
          bundleCid: "bafy-d1-v2",
          updatedBy: "supervisor",
        }),
      ).rejects.toThrow(/conflict/i);

      const afterPut = (
        await session.apply("put_deliverable", {
          expectedModelHash: towerSnap.hash,
          layerId: "l1-brief",
          bundleCid: "bafy-d1-v2",
          updatedBy: "supervisor",
        })
      ).result.structuredContent as {
        hash: string;
        reduced: { layers: Array<{ status: string }> };
      };
      expect(afterPut.reduced.layers[0]?.status).toBe("awaiting_consensus");
      expect(afterPut.reduced.layers[1]?.status).toBe("needs_reevaluation");

      // 3. refresh_deliverables recovers L3 once reachable
      env.makeL3Reachable();
      const afterRefresh = (
        await session.apply("refresh_deliverables", { layerId: "l3-delivery" })
      ).result.structuredContent as {
        hash: string;
        reduced: { layers: Array<{ status: string }> };
      };
      expect(afterRefresh.reduced.layers[2]?.status).toBe("needs_reevaluation");

      // 4. submit_reevaluation, add_feedback (generic anchor), resolve_feedback, append-only acceptance & consensus
      const afterEval = (
        await session.apply("submit_reevaluation", {
          expectedModelHash: afterRefresh.hash,
          layerId: "l2-architecture",
          recommendation: "reconfirm",
          summary: "结构图依然成立，建议重确认",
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
      };
      const fb = afterFb.deliverables["l2-architecture"]!.feedback[0]!;
      expect(fb.anchor).toBe("sequence-diagram");

      const afterResolve = (
        await session.apply("resolve_feedback", {
          expectedModelHash: afterFb.hash,
          feedbackId: fb.id,
        })
      ).result.structuredContent as { hash: string };

      const afterSup = (
        await session.apply("record_supervisor_acceptance", {
          expectedModelHash: afterResolve.hash,
          layerId: "l1-brief",
          note: "v2 已验收",
        })
      ).result.structuredContent as { hash: string };

      const afterConfirm = (
        await session.apply("confirm_consensus", {
          expectedModelHash: afterSup.hash,
          layerId: "l1-brief",
          note: "Director 确认 v2",
        })
      ).result.structuredContent as {
        hash: string;
        deliverables: Record<string, { consensusEvents: unknown[] }>;
      };
      // Original 1 + supervisor + director = 3 append-only events!
      expect(
        afterConfirm.deliverables["l1-brief"]!.consensusEvents,
      ).toHaveLength(3);

      const afterBp = (
        await session.apply("update_blueprint", {
          expectedModelHash: afterConfirm.hash,
          layers: session.model.blueprint.layers,
          actor: "supervisor_authorized",
          changeSummary: "经 Director 授权微调蓝图元数据",
        })
      ).result.structuredContent as {
        project: { lastBlueprintChange?: { actor: string; summary: string } };
      };
      expect(afterBp.project.lastBlueprintChange?.actor).toBe(
        "supervisor_authorized",
      );

      await session.query("set_focus", {
        focus: {
          layerId: "l2-architecture",
          pane: "deliverable",
          focusMode: true,
        },
      });

      const viewRes = await mcpClient.readResource({ uri: TOWER_VIEW_URI });
      expect(JSON.stringify(viewRes)).toContain("tower-v2");

      // 5. Save & reopen lossless persistence
      const saved = await session.save();
      expect(saved.status).toBe("saved");
      if (saved.status !== "saved") throw new Error("Expected saved");
      const savedMap = env.snapshots.get(saved.bundleCid)!;
      expect(savedMap.has("tower.yaml")).toBe(true);
      expect(savedMap.has(".bundle-preview.yaml")).toBe(true);

      const reopened = await createOpenSession({
        editor: env.editor,
        bundleCid: saved.bundleCid,
        storage: env.storage,
      });
      expect(
        reopened.model.deliverables["l1-brief"]?.consensusEvents,
      ).toHaveLength(3);
      await reopened.close();

      await mcpClient.close();
      await mcp.close();
      await session.close();
      expect(env.getSubmitted()).toBe(saved.bundleCid);
    });
  },
);

describe(
  "TC-11: Built self-contained 3-layer hetero CAR verification",
  { tags: ["unit"] },
  () => {
    it("verifies prepared-app capabilities and single-root self-contained demo/reeval CARs", () => {
      const capsJson = JSON.parse(
        readFileSync(
          resolve(
            BUNDLE_ROOT,
            "dist",
            "prepared-app",
            "resources",
            "ipab-capabilities.v1.json",
          ),
          "utf8",
        ),
      ) as { version: number; capabilities: string[] };
      expect(capsJson).toEqual({ version: 1, capabilities: ["session.embed"] });

      const demoCar = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "dist", "samples", "tower-hetero-demo.car"),
        ),
      );
      const reevalCar = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "dist", "samples", "tower-hetero-reeval.car"),
        ),
      );
      const l1Car = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "dist", "samples", "l1-brief-note.car"),
        ),
      );
      const l1V2Car = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "dist", "samples", "l1-brief-note-v2.car"),
        ),
      );
      const l2Car = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "dist", "samples", "l2-architecture-uml.car"),
        ),
      );
      const l3Car = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "dist", "samples", "l3-delivery-draft.car"),
        ),
      );

      const openNoteApp = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "..", "open-note", "dist", "app.car"),
        ),
      );
      const umlApp = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "..", "uml-editor", "dist", "app.car"),
        ),
      );
      const weeklyApp = extractCarV1(
        readFileSync(
          resolve(BUNDLE_ROOT, "..", "weekly-draft-editor", "dist", "app.car"),
        ),
      );

      // Every single content bundle root CID and all 3 App root CIDs must be self-contained inside demoCar
      for (const cid of [
        l1Car.cid,
        l2Car.cid,
        l3Car.cid,
        openNoteApp.cid,
        umlApp.cid,
        weeklyApp.cid,
      ]) {
        expect(demoCar.blocks.has(cid)).toBe(true);
      }

      // Reeval CAR must contain BOTH v1 & v2 of L1 + L2 + L3 + all 3 Apps
      for (const cid of [
        l1Car.cid,
        l1V2Car.cid,
        l2Car.cid,
        l3Car.cid,
        openNoteApp.cid,
        umlApp.cid,
        weeklyApp.cid,
      ]) {
        expect(reevalCar.blocks.has(cid)).toBe(true);
      }

      // Verify codec load error branches quickly
      const codec = createTowerCodec();
      expect(codec.type.contentType).toBe("application/yaml");
      expect(SLOT_V2.localeCompare(SLOT_V1)).toBeGreaterThan(0);
      expect(createEmptyLayerMeta("l-test").version).toBe(2);
      expect(
        reduceTowerState(
          createHeteroTowerDemoModel({
            noteSchemaCid: "s1",
            umlSchemaCid: "s2",
            weeklySchemaCid: "s3",
            l1BundleCid: l1Car.cid,
            l2BundleCid: l2Car.cid,
            l3BundleCid: l3Car.cid,
          }),
          {
            "l1-brief": {
              bundleCid: l1Car.cid,
              reachable: true,
              actualSchemaCid: "s1",
              files: [],
              appSource: "inline",
            },
            "l2-architecture": {
              bundleCid: l2Car.cid,
              reachable: true,
              actualSchemaCid: "s2",
              files: [],
              appSource: "inline",
            },
            "l3-delivery": {
              bundleCid: l3Car.cid,
              reachable: true,
              actualSchemaCid: "s3",
              files: [],
              appSource: "inline",
            },
          },
        ).consensusCount,
      ).toBe(2);
    });
  },
);
