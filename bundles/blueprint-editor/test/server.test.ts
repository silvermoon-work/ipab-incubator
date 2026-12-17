import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeSchema, parseBundlePreview } from "@ipab/bundle/data";
import {
  createOpenSession,
  type OpenBundleReader,
  type OpenFilePatch,
  type OpenStorage,
} from "@ipab/open-sdk/editor";
import { createEditorMcpServer } from "@ipab/open-sdk/mcp-apps";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import blueprintSchemaJson from "../schemas/blueprint.json" with { type: "json" };
import {
  BLUEPRINT_EDITOR_APP_NAME,
  BLUEPRINT_EDITOR_APP_VERSION,
  BLUEPRINT_EDITOR_VIEW_URI,
  blueprintEditor,
  createBlueprintEditor,
  supportedTypes,
} from "../src/server/app.js";
import {
  DEFAULT_BLUEPRINT_PREVIEW_PATH,
  hashBlueprintModel,
  towerBlueprintSchema,
  type TowerBlueprint,
} from "../src/shared/model.js";
import { encodeYaml, parseYaml } from "../src/shared/yaml.js";

const BUNDLE_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));

function toStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

const INITIAL_2_LAYER_BLUEPRINT: TowerBlueprint = {
  kind: "tower-blueprint",
  version: 1,
  title: "初始两层蓝图",
  description: "用于验证 MCP 工具契约的两层蓝图。",
  layers: [
    {
      id: "l1-brief",
      name: "需求定位",
      expectedSchemaCid: "bafyreib-note-01",
      typeLabel: "Open Note",
      prompt: "明确目标与范围。",
      consensusLevel: "director",
    },
    {
      id: "l2-arch",
      name: "系统架构",
      expectedSchemaCid: "bafyreib-uml-02",
      typeLabel: "UML Studio",
      prompt: "给出组件与时序图。",
      consensusLevel: "director",
    },
  ],
};

async function createMcpTestEnv(options: { readonly readOnly?: boolean } = {}) {
  const editor = createBlueprintEditor();
  const typeCid = (await encodeSchema(blueprintSchemaJson)).cid
    .toV1()
    .toString();

  const initialFiles = new Map<string, Uint8Array>([
    ["blueprint.yaml", encodeYaml(INITIAL_2_LAYER_BLUEPRINT)],
  ]);
  const snapshots = new Map<
    string,
    { files: Map<string, Uint8Array>; preview?: string }
  >([["bafy-bp-cid-1", { files: initialFiles }]]);

  const storage: OpenStorage = {
    open(bundleCid): Promise<OpenBundleReader> {
      const entry = snapshots.get(bundleCid);
      if (!entry) throw new Error(`Unknown bundle ${bundleCid}`);
      return Promise.resolve({
        cid: bundleCid,
        typeCid,
        type: blueprintSchemaJson,
        manifest: {
          title: INITIAL_2_LAYER_BLUEPRINT.title,
          description: INITIAL_2_LAYER_BLUEPRINT.description ?? "",
          entry: "blueprint.yaml",
          type: ".bundle-type.yaml",
          ...(entry.preview !== undefined ? { preview: entry.preview } : {}),
        },
        files: [...entry.files.keys()],
        readFile(path) {
          const bytes = entry.files.get(path);
          if (!bytes) throw new Error(`Missing file ${path}`);
          return Promise.resolve(toStream(bytes));
        },
      });
    },
    save({
      baseCid,
      files,
      previewPath,
    }: {
      baseCid: string;
      files: OpenFilePatch;
      previewPath?: string;
    }) {
      const base = snapshots.get(baseCid)!;
      const nextFiles = new Map(base.files);
      for (const [k, v] of Object.entries(files)) {
        nextFiles.set(k, v);
      }
      const nextCid = `bafy-bp-cid-${String(snapshots.size + 1)}`;
      const nextPreview = previewPath ?? base.preview;
      snapshots.set(nextCid, {
        files: nextFiles,
        ...(nextPreview !== undefined ? { preview: nextPreview } : {}),
      });
      return Promise.resolve(nextCid);
    },
    submit() {
      return Promise.resolve();
    },
  };

  const session = await createOpenSession({
    editor,
    bundleCid: "bafy-bp-cid-1",
    storage,
    ...(options.readOnly ? { readOnly: true } : {}),
  });

  const mcpServer = createEditorMcpServer(editor, session, {
    readAppAsset: () =>
      Promise.resolve(
        new TextEncoder().encode("<html><body>blueprint-editor</body></html>"),
      ),
  });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);
  const client = new Client({
    name: "blueprint-test-client",
    version: "1.0.0",
  });
  await client.connect(clientTransport);

  return { editor, session, storage, snapshots, client };
}

describe(
  "TC-02: Blueprint Editor MCP tool contract (read_blueprint / update_blueprint CAS / save)",
  { tags: ["mock"] },
  () => {
    it("declares compliant App identity, viewUri, and ipab.yaml without session.embed", async () => {
      expect(blueprintEditor.name).toBe(BLUEPRINT_EDITOR_APP_NAME);
      expect(blueprintEditor.version).toBe(BLUEPRINT_EDITOR_APP_VERSION);
      expect(blueprintEditor.views).toEqual([
        expect.objectContaining({
          resourceUri: BLUEPRINT_EDITOR_VIEW_URI,
          name: "editor",
          entry: "resources/mcp/index.html",
        }),
      ]);

      const types = await supportedTypes(blueprintEditor);
      expect(types).toHaveLength(1);

      const ipabYaml = readFileSync(resolve(BUNDLE_ROOT, "ipab.yaml"), "utf8");
      expect(ipabYaml).toContain("resources:");
      expect(ipabYaml).toContain("- mcp");
      expect(ipabYaml).toContain("schemas/blueprint.json");
      expect(ipabYaml).not.toContain("session.embed");
    });

    it("enforces read_blueprint metadata, expectedModelHash CAS, strict input validation, and save persistence", async () => {
      const env = await createMcpTestEnv({ readOnly: false });

      // Tool metadata check
      const list = await env.client.listTools();
      const toolByName = new Map(list.tools.map((tool) => [tool.name, tool]));
      expect(toolByName.has("read_blueprint")).toBe(true);
      expect(toolByName.has("update_blueprint")).toBe(true);
      expect(toolByName.has("save")).toBe(true);

      const readToolMeta = toolByName.get("read_blueprint")?._meta as
        { ui?: { resourceUri?: string } } | undefined;
      expect(readToolMeta?.ui?.resourceUri).toBe(BLUEPRINT_EDITOR_VIEW_URI);

      // 1. read_blueprint returns { hash: H1, blueprint }
      const readRes1 = await env.client.callTool({
        name: "read_blueprint",
        arguments: {},
      });
      expect(readRes1.isError).not.toBe(true);
      const sc1 = readRes1.structuredContent as {
        hash: string;
        blueprint: TowerBlueprint;
      };
      expect(sc1.blueprint).toEqual(INITIAL_2_LAYER_BLUEPRINT);
      expect(sc1.hash).toBe(hashBlueprintModel(sc1.blueprint));
      const h1 = sc1.hash;

      // 2. Stale expectedModelHash rejected without mutating model
      const staleRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash:
            "sha256:0000000000000000000000000000000000000000000000000000000000000000",
          layers: INITIAL_2_LAYER_BLUEPRINT.layers,
        },
      });
      expect(staleRes.isError).toBe(true);
      expect(env.session.state().meta.dirty).toBe(false);

      const afterStale = await env.client.callTool({
        name: "read_blueprint",
        arguments: {},
      });
      expect((afterStale.structuredContent as { hash: string }).hash).toBe(h1);

      // 3. Strict input validation: empty layers, duplicate layer ids, extra field
      const emptyLayersRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: h1,
          layers: [],
        },
      });
      expect(emptyLayersRes.isError).toBe(true);

      const dupIdRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: h1,
          layers: [
            INITIAL_2_LAYER_BLUEPRINT.layers[0]!,
            {
              ...INITIAL_2_LAYER_BLUEPRINT.layers[1]!,
              id: INITIAL_2_LAYER_BLUEPRINT.layers[0]!.id,
            },
          ],
        },
      });
      expect(dupIdRes.isError).toBe(true);

      const extraFieldRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: h1,
          layers: INITIAL_2_LAYER_BLUEPRINT.layers,
          unauthorizedFlag: true,
        },
      });
      expect(extraFieldRes.isError).toBe(true);
      expect(env.session.state().meta.dirty).toBe(false);

      // 4. Valid update_blueprint with H1: updates title, description, adds 3rd open layer
      const threeLayers = [
        ...INITIAL_2_LAYER_BLUEPRINT.layers,
        {
          id: "l3-open",
          name: "开放探索",
          expectedSchemaCid: null,
          typeLabel: "Open Bundle",
          prompt: "探索原型与验证记录。\n支持任意 Schema。",
          consensusLevel: "stakeholder" as const,
        },
      ];
      const updateRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: h1,
          title: "升级版三层蓝图",
          description: "新增开放探索层。",
          layers: threeLayers,
        },
      });
      expect(updateRes.isError).not.toBe(true);
      const sc2 = updateRes.structuredContent as {
        hash: string;
        blueprint: TowerBlueprint;
      };
      expect(sc2.hash).not.toBe(h1);
      expect(sc2.hash).toBe(hashBlueprintModel(sc2.blueprint));
      expect(sc2.blueprint.title).toBe("升级版三层蓝图");
      expect(sc2.blueprint.layers).toHaveLength(3);
      expect(sc2.blueprint.layers[2]!.expectedSchemaCid).toBeNull();
      expect(env.session.state().meta.dirty).toBe(true);

      // Clearing description via empty string removes optional description field
      const clearDescRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: sc2.hash,
          description: "",
          layers: threeLayers,
        },
      });
      expect(clearDescRes.isError).not.toBe(true);
      const scCleared = clearDescRes.structuredContent as {
        hash: string;
        blueprint: TowerBlueprint;
      };
      expect(scCleared.blueprint.description).toBeUndefined();

      // Restore description before save
      const restoreDescRes = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: scCleared.hash,
          description: "新增开放探索层。",
          layers: threeLayers,
        },
      });
      expect(restoreDescRes.isError).not.toBe(true);

      // 5. Built-in save persists new immutable Blueprint Content Bundle CID
      const saveRes = await env.client.callTool({
        name: "save",
        arguments: {},
      });
      expect(saveRes.isError).not.toBe(true);
      const saveSc = saveRes.structuredContent as {
        status: string;
        bundleCid: string;
        revision: number;
      };
      expect(saveSc.status).toBe("saved");
      expect(saveSc.bundleCid).not.toBe("bafy-bp-cid-1");
      expect(saveSc.revision).toBeGreaterThan(0);

      // Reload persisted Bundle CID and verify YAML + preview + zero App binaries
      const persisted = env.snapshots.get(saveSc.bundleCid);
      expect(persisted).toBeDefined();
      expect([...persisted!.files.keys()].sort()).toEqual([
        DEFAULT_BLUEPRINT_PREVIEW_PATH,
        "blueprint.yaml",
      ]);

      const reloadedBlueprint = towerBlueprintSchema.parse(
        parseYaml(persisted!.files.get("blueprint.yaml")!),
      );
      expect(reloadedBlueprint.title).toBe("升级版三层蓝图");
      expect(reloadedBlueprint.layers).toHaveLength(3);

      const reloadedPreview = parseBundlePreview(
        persisted!.files.get(DEFAULT_BLUEPRINT_PREVIEW_PATH)!,
      );
      expect(reloadedPreview.title).toBe("升级版三层蓝图");
      expect(reloadedPreview.layout).toBe("compact");
      expect(reloadedPreview.description).toContain("共 3 层");
      expect(reloadedPreview.description).toContain("L3 开放探索(Stk)");
    });

    it("blocks update_blueprint in readOnly sessions", async () => {
      const env = await createMcpTestEnv({ readOnly: true });
      const list = await env.client.listTools();
      const toolNames = list.tools.map((tool) => tool.name);
      expect(toolNames).toContain("read_blueprint");
      expect(toolNames).not.toContain("update_blueprint");

      const blocked = await env.client.callTool({
        name: "update_blueprint",
        arguments: {
          expectedModelHash: hashBlueprintModel(INITIAL_2_LAYER_BLUEPRINT),
          layers: INITIAL_2_LAYER_BLUEPRINT.layers,
        },
      });
      expect(blocked.isError).toBe(true);
      await expect(
        env.session.apply("update_blueprint", {
          expectedModelHash: hashBlueprintModel(INITIAL_2_LAYER_BLUEPRINT),
          layers: INITIAL_2_LAYER_BLUEPRINT.layers,
        }),
      ).rejects.toThrow();
    });
  },
);
