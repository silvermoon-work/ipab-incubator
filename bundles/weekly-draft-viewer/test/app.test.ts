import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { DRAFT_VIEW_URI } from "../src/app.js";
import { draftSchema } from "../src/model.js";

const cli = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);

describe("Weekly Draft Viewer CAR", { tags: ["release-e2e"] }, () => {
  it("hosts a multi-file offline MCP Apps view in ipab-kernel, shares edits and saves a reusable exact-type Bundle", async () => {
    const work = await mcpFixture(cli);
    try {
      const appCar = fileURLToPath(new URL("../dist/app.car", import.meta.url));
      const imported = await work.importCar(
        fileURLToPath(new URL("../dist/draft.car", import.meta.url)),
      );
      const session = await work.startMcpSession(appCar, [imported]);
      const call = async (
        tool: string,
        args: Record<string, unknown> = {},
        ui = false,
      ) => {
        const result = await session.callTool(tool, args, {
          caller: ui ? "app" : "model",
        });
        expect(result.isError, JSON.stringify(result)).not.toBe(true);
        return result.structuredContent;
      };

      const view = z
        .object({
          contents: z.array(
            z.object({
              text: z.string(),
              mimeType: z.string(),
              _meta: z
                .object({ ui: z.object({ assetEntry: z.string() }) })
                .optional(),
            }),
          ),
        })
        .parse(await session.readResource(DRAFT_VIEW_URI)).contents[0]!;
      expect(view.mimeType).toBe("text/html;profile=mcp-app");
      expect(view._meta?.ui.assetEntry).toBe("resources/mcp/index.html");
      expect(view.text).toContain("Weekly Draft Viewer");
      expect(view.text).toContain(
        "Saving a snapshot does not publish or submit it.",
      );
      expect(view.text).not.toContain("--swarm");
      expect(view.text).toContain('<script src="draft.js" defer></script>');

      const read = z
        .object({ hash: z.string(), draft: draftSchema })
        .parse(await call("read_draft"));
      const changed = {
        ...read.draft,
        title: "Shared progress",
        body: "Edited through the real Kernel IPC MCP channel.",
        authors: ["Confirmed author"],
      };
      for (const [tool, args] of [
        ["update_draft", { expectedModelHash: read.hash, draft: changed }],
        ["save", {}],
        ["load_bundle", { bundleCid: imported, force: true }],
        ["set_citations", { citations: [{ locator: "draft.title" }] }],
      ] as const) {
        const denied = await session.callTool(tool, args, { caller: "app" });
        expect(denied.isError, JSON.stringify(denied)).toBe(true);
      }
      await call("update_draft", {
        expectedModelHash: read.hash,
        draft: changed,
      });
      expect(
        z.object({ draft: draftSchema }).parse(await call("read_draft")).draft,
      ).toEqual(changed);
      const stale = await session.callTool(
        "update_draft",
        { expectedModelHash: read.hash, draft: read.draft },
        { caller: "model" },
      );
      expect(stale.isError).toBe(true);
      expect(JSON.stringify(stale)).toContain("conflict");

      const saved = z
        .object({
          status: z.literal("saved"),
          bundleCid: z.string(),
          revision: z.number(),
        })
        .parse(await call("save"));
      expect(saved.revision).toBe(1);
      await work.bindPath("/snapshots/draft", saved.bundleCid);
      expect(
        JSON.parse(
          (await work.readBundleFile(saved.bundleCid, "draft.json")).toString(
            "utf8",
          ),
        ),
      ).toEqual(changed);

      const before = await work.inspectBundle(imported);
      expect((await work.inspectBundle(saved.bundleCid)).schemaCid).toBe(
        before.schemaCid,
      );

      await call("validate_submission");
      await call("prepare_contribution");
      expect(
        z
          .object({ status: z.literal("closed"), bundleCid: z.string() })
          .parse(await call("close", {}, true)),
      ).toMatchObject({ status: "closed", bundleCid: saved.bundleCid });
      await session.stop();
      const firstExit = await session.waitForExit();
      expect(firstExit.process.state).toMatchObject({
        kind: "exited",
        exit: { kind: "code", code: 0 },
      });

      const reopened = await work.startMcpSession(appCar, [saved.bundleCid]);
      const loaded = await reopened.callTool(
        "read_draft",
        {},
        { caller: "app" },
      );
      expect(
        z.object({ draft: draftSchema }).parse(loaded.structuredContent).draft,
      ).toEqual(changed);
      const closed = await reopened.callTool("close", {}, { caller: "app" });
      expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
      expect(
        z
          .object({ status: z.literal("closed"), bundleCid: z.string() })
          .parse(closed.structuredContent),
      ).toMatchObject({ status: "closed", bundleCid: saved.bundleCid });
      await reopened.stop();
      const secondExit = await reopened.waitForExit();
      expect(secondExit.process.state).toMatchObject({
        kind: "exited",
        exit: { kind: "code", code: 0 },
      });
    } finally {
      await work.close();
    }
  }, 90000);
});
