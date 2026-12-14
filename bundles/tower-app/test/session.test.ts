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
import { describe, expect, it } from "vitest";
import {
  TOWER_VIEW_URI,
  supportedTypes,
  towerEditor,
} from "../src/server/app.js";
import { towerCodec } from "../src/server/format.js";
import { createSlidesTowerDemo } from "../src/shared/samples.js";

function toStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function createMemoryStorage() {
  const typeCid = (await encodeSchema(towerCodec.type)).cid.toString();
  const initialCid = (
    await encodeSchema({
      contentType: "application/json",
      schema: { const: "tower-initial" },
    })
  ).cid.toString();
  const demo = createSlidesTowerDemo();
  const encoder = new TextEncoder();
  const initialFiles = new Map<string, Uint8Array>([
    [
      "tower.json",
      encoder.encode(`${JSON.stringify(demo.project, null, 2)}\n`),
    ],
    [
      "blueprint/blueprint.json",
      encoder.encode(`${JSON.stringify(demo.blueprint, null, 2)}\n`),
    ],
    ...Object.entries(demo.deliverables).map(
      ([layerId, deliverable]) =>
        [
          `deliverables/${layerId}/deliverable.json`,
          encoder.encode(`${JSON.stringify(deliverable, null, 2)}\n`),
        ] as const,
    ),
  ]);

  const snapshots = new Map<string, Map<string, Uint8Array>>([
    [initialCid, initialFiles],
  ]);
  let submitted: string | undefined;

  const storage: OpenStorage = {
    open(bundleCid): Promise<OpenBundleReader> {
      const files = snapshots.get(bundleCid);
      if (!files) throw new Error(`Unknown bundle: ${bundleCid}`);
      return Promise.resolve({
        cid: bundleCid,
        typeCid,
        type: towerCodec.type,
        manifest: {
          title: demo.project.title,
          description: demo.project.description ?? "",
          entry: "tower.json",
          type: ".bundle-type.yaml",
        },
        files: [...files.keys()],
        readFile(path) {
          const bytes = files.get(path);
          if (!bytes) throw new Error(`Missing file: ${path}`);
          return Promise.resolve(toStream(bytes));
        },
      });
    },
    async save({ baseCid, files }: { baseCid: string; files: OpenFilePatch }) {
      const base = snapshots.get(baseCid);
      if (!base) throw new Error(`Unknown base: ${baseCid}`);
      const next = new Map(base);
      for (const [path, bytes] of Object.entries(files)) {
        next.set(path, bytes);
      }
      const nextCid = (
        await encodeSchema({
          contentType: "application/json",
          schema: { const: snapshots.size },
        })
      ).cid.toString();
      snapshots.set(nextCid, next);
      return nextCid;
    },
    submit(bundleCid) {
      submitted = bundleCid;
      return Promise.resolve();
    },
  };

  return {
    initialCid,
    storage,
    snapshots,
    getSubmitted: () => submitted,
  };
}

describe("Tower OpenSession and MCP App Server", { tags: ["mock"] }, () => {
  it("runs Director + Supervisor workflow over MCP, persists orthogonal files on save, and reopens cleanly", async () => {
    const env = await createMemoryStorage();
    expect(await supportedTypes(towerEditor)).toHaveLength(1);

    const session = await createOpenSession({
      editor: towerEditor,
      bundleCid: env.initialCid,
      storage: env.storage,
    });

    const initialRes = await session.query("read_tower", {});
    const initial = initialRes.structuredContent as {
      hash: string;
      reduced: { consensusCount: number; layers: Array<{ status: string }> };
    };
    expect(initial.reduced.consensusCount).toBe(2);

    // Reject stale hash
    await expect(
      session.apply("confirm_consensus", {
        expectedModelHash: "sha256:stale",
        layerId: "deck-slides",
        resolveOpenFeedback: true,
      }),
    ).rejects.toThrow(/conflict/i);

    // Add Director feedback on slide 2 -> triggers needs_reevaluation on L3
    const withFeedbackRes = await session.apply("add_feedback", {
      expectedModelHash: initial.hash,
      layerId: "deck-slides",
      message: "第 3 页双栏文字稍微压缩",
      slideIndex: 2,
    });
    const withFeedback = withFeedbackRes.result.structuredContent as {
      hash: string;
      reduced: { layers: Array<{ status: string }> };
    };
    expect(withFeedback.reduced.layers[2]?.status).toBe("needs_reevaluation");

    // Supervisor submits re-evaluation assessment
    const withEvalRes = await session.apply("submit_reevaluation", {
      expectedModelHash: withFeedback.hash,
      layerId: "deck-slides",
      recommendation: "revise",
      summary: "同意压缩第 3 页要点并已准备修订。",
    });
    expect(withEvalRes.result.structuredContent).toBeTruthy();

    // Focus sync to Slide 2
    await session.apply("set_focus", {
      focus: {
        layerId: "deck-slides",
        pane: "deliverable",
        focusMode: true,
        slideIndex: 2,
      },
    });

    // Connect official MCP Client via createEditorMcpServer
    const mcp = createEditorMcpServer(towerEditor, session, {
      readAppAsset: () =>
        Promise.resolve(
          new TextEncoder().encode("<html><body>tower</body></html>"),
        ),
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await mcp.connect(serverTransport);
    const mcpClient = new Client({ name: "tower-test", version: "1.0.0" });
    await mcpClient.connect(clientTransport);

    const tools = await mcpClient.listTools();
    expect(tools.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "read_tower",
        "read_layer",
        "get_focus_context",
        "put_deliverable",
        "record_supervisor_acceptance",
        "submit_reevaluation",
        "update_blueprint",
        "confirm_consensus",
        "save",
        "close",
      ]),
    );
    const focusToolRes = await mcpClient.callTool({
      name: "get_focus_context",
      arguments: {},
    });
    expect(JSON.stringify(focusToolRes)).toContain("s3-roles");

    const viewRes = await mcpClient.readResource({ uri: TOWER_VIEW_URI });
    expect(JSON.stringify(viewRes)).toContain("tower");

    await mcpClient.close();
    await mcp.close();

    // Confirm consensus on L3 -> all 3 layers reach consensus
    const latestBeforeConfirm = (await session.query("read_tower", {}))
      .structuredContent as { hash: string };
    const confirmed = (
      await session.apply("confirm_consensus", {
        expectedModelHash: latestBeforeConfirm.hash,
        layerId: "deck-slides",
        resolveOpenFeedback: true,
      })
    ).result.structuredContent as {
      hash: string;
      reduced: { consensusCount: number; nextAction: { status: string } };
    };
    expect(confirmed.reduced.consensusCount).toBe(3);
    expect(confirmed.reduced.nextAction.status).toBe("complete");

    // Authorized blueprint update (remove L2) preserves deliverable file in orthogonal storage
    const updatedBp = (
      await session.apply("update_blueprint", {
        expectedModelHash: confirmed.hash,
        layers: [
          session.model.blueprint.layers[0]!,
          session.model.blueprint.layers[2]!,
        ],
        actor: "supervisor_authorized",
        changeSummary: "经授权精简为两层塔",
      })
    ).result.structuredContent as {
      reduced: { orphanedDeliverables: Array<{ layerId: string }> };
    };
    expect(updatedBp.reduced.orphanedDeliverables[0]?.layerId).toBe(
      "story-outline",
    );

    const orphanRead = (
      await session.query("read_layer", { layerId: "story-outline" })
    ).structuredContent as { orphaned: boolean };
    expect(orphanRead.orphaned).toBe(true);

    // Save & reopen saved CID to confirm orthogonal multi-file persistence
    const saved = await session.save();
    expect(saved.status).toBe("saved");
    if (saved.status !== "saved") throw new Error("Expected saved status");
    const savedFiles = env.snapshots.get(saved.bundleCid)!;
    expect(savedFiles.has("tower.json")).toBe(true);
    expect(savedFiles.has("blueprint/blueprint.json")).toBe(true);
    expect(savedFiles.has("deliverables/story-outline/deliverable.json")).toBe(
      true,
    );

    const reopened = await createOpenSession({
      editor: towerEditor,
      bundleCid: saved.bundleCid,
      storage: env.storage,
    });
    expect(reopened.model.blueprint.layers).toHaveLength(2);
    expect(reopened.model.deliverables["story-outline"]).toBeDefined();
    await reopened.close();

    const outcome = await session.close();
    expect(outcome.status).toBe("closed");
    expect(env.getSubmitted()).toBe(saved.bundleCid);
  });

  it("supports Supervisor deliverable write and acceptance operators", async () => {
    const env = await createMemoryStorage();
    const session = await createOpenSession({
      editor: towerEditor,
      bundleCid: env.initialCid,
      storage: env.storage,
    });
    const current = (await session.query("read_tower", {}))
      .structuredContent as { hash: string };
    const afterPut = (
      await session.apply("put_deliverable", {
        expectedModelHash: current.hash,
        layerId: "idea-brief",
        deliverableType: "markdown",
        title: "更新后的定位",
        content: "# 新定位\n聚焦个人自用 Director MVP。",
        updatedBy: "supervisor",
      })
    ).result.structuredContent as {
      hash: string;
      reduced: { layers: Array<{ status: string }> };
    };
    expect(afterPut.reduced.layers[0]?.status).toBe("awaiting_consensus");
    expect(afterPut.reduced.layers[1]?.status).toBe("needs_reevaluation");

    const afterAccept = (
      await session.apply("record_supervisor_acceptance", {
        expectedModelHash: afterPut.hash,
        layerId: "idea-brief",
        note: "已按新定位核对结构。",
      })
    ).result.structuredContent as {
      reduced: { layers: Array<{ achievedLevel?: string }> };
    };
    expect(afterAccept.reduced.layers[0]?.achievedLevel).toBe("supervisor");

    const layerDetail = (
      await session.query("read_layer", { layerId: "idea-brief" })
    ).structuredContent as { orphaned: boolean; layer: { id: string } };
    expect(layerDetail.orphaned).toBe(false);
    expect(layerDetail.layer.id).toBe("idea-brief");

    await session.close();
  });
});
