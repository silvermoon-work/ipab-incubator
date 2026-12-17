import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { DRAFT_VIEW_URI } from "../src/app.js";
import { draftSchema } from "../src/model.js";

describe("Weekly Draft Viewer CAR", { tags: ["release-e2e"] }, () => {
  it("hosts a multi-file offline MCP Apps view in Daemon, shares edits and saves a reusable exact-type Bundle", async () => {
    const work = await mcpFixture(
      join(
        dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
        "dist",
        "main.js",
      ),
    );
    try {
      const imported = z
        .object({ cid: z.string() })
        .parse(
          await work.command([
            "bundle",
            "import",
            fileURLToPath(new URL("../dist/draft.car", import.meta.url)),
          ]),
        ).cid;
      const started = await work.client.callTool({
        name: "session_exec",
        arguments: {
          app: fileURLToPath(new URL("../dist/app.car", import.meta.url)),
          argv: [imported],
          openBrowser: false,
        },
      });
      expect(started.isError, JSON.stringify(started)).not.toBe(true);
      expect(
        z.object({ webUrl: z.null() }).parse(started.structuredContent).webUrl,
      ).toBeNull();
      const { sessionId } = z
        .object({ sessionId: z.string() })
        .parse(started.structuredContent);
      const call = async (
        tool: string,
        args: Record<string, unknown> = {},
        ui = false,
      ) => {
        const result = await work.client.callTool({
          name: ui ? "session_ui_call" : "session_call",
          arguments: { sessionId, tool, arguments: args },
        });
        expect(result.isError, JSON.stringify(result)).not.toBe(true);
        return result.structuredContent;
      };
      const viewed = await work.client.callTool({
        name: "session_view",
        arguments: { sessionId, viewUri: DRAFT_VIEW_URI },
      });
      expect(viewed.isError, JSON.stringify(viewed)).not.toBe(true);
      const { webUrl } = z
        .object({ webUrl: z.string() })
        .parse(await work.command(["session", "view", sessionId, "--no-open"]));
      const browser = await fetch(webUrl);
      expect(browser.status).toBe(200);
      expect(await browser.text()).toContain("ipab");
      const resource = await work.client.callTool({
        name: "session_ui_read_resource",
        arguments: { sessionId, uri: DRAFT_VIEW_URI },
      });
      expect(resource.isError, JSON.stringify(resource)).not.toBe(true);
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
        .parse(resource.structuredContent).contents[0]!;
      expect(view.mimeType).toBe("text/html;profile=mcp-app");
      expect(view._meta?.ui.assetEntry).toBe("resources/mcp/index.html");
      expect(view.text).toContain("Weekly Draft Viewer");
      expect(view.text).toContain('<script src="draft.js" defer></script>');
      const read = z
        .object({ hash: z.string(), draft: draftSchema })
        .parse(await call("read_draft"));
      const changed = {
        ...read.draft,
        title: "Shared progress",
        body: "Edited through the real zero-port MCP channel.",
        authors: ["Confirmed author"],
      };
      for (const [tool, args] of [
        ["update_draft", { expectedModelHash: read.hash, draft: changed }],
        ["save", {}],
        ["load_bundle", { bundleCid: imported, force: true }],
        ["set_citations", { citations: [{ locator: "draft.title" }] }],
      ] as const) {
        const denied = await work.client.callTool({
          name: "session_ui_call",
          arguments: { sessionId, tool, arguments: args },
        });
        expect(denied.isError, JSON.stringify(denied)).toBe(true);
      }
      await call("update_draft", {
        expectedModelHash: read.hash,
        draft: changed,
      });
      expect(
        z.object({ draft: draftSchema }).parse(await call("read_draft")).draft,
      ).toEqual(changed);
      const stale = await work.client.callTool({
        name: "session_call",
        arguments: {
          sessionId,
          tool: "update_draft",
          arguments: { expectedModelHash: read.hash, draft: read.draft },
        },
      });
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
      await work.command([
        "--swarm",
        "local",
        "fs",
        "set",
        "snapshots/draft",
        saved.bundleCid,
      ]);
      const exported = join(work.root, "exported");
      await work.command(["fs", "get", saved.bundleCid, "--output", exported]);
      expect(
        JSON.parse(await readFile(join(exported, "draft.json"), "utf8")),
      ).toEqual(changed);
      const before = z
        .object({ schemaCid: z.string() })
        .parse(await work.command(["bundle", "inspect", imported]));
      expect(
        z
          .object({ schemaCid: z.string() })
          .parse(await work.command(["bundle", "inspect", saved.bundleCid]))
          .schemaCid,
      ).toBe(before.schemaCid);
      await call("validate_submission");
      await call("prepare_contribution");
      expect(
        z
          .object({ status: z.literal("closed"), bundleCid: z.string() })
          .parse(await call("close", {}, true)),
      ).toMatchObject({ status: "closed", bundleCid: saved.bundleCid });

      const reopened = await work.client.callTool({
        name: "session_exec",
        arguments: {
          app: fileURLToPath(new URL("../dist/app.car", import.meta.url)),
          argv: [saved.bundleCid],
          openBrowser: false,
        },
      });
      expect(reopened.isError, JSON.stringify(reopened)).not.toBe(true);
      const reopenedId = z
        .object({ sessionId: z.string() })
        .parse(reopened.structuredContent).sessionId;
      const loaded = await work.client.callTool({
        name: "session_ui_call",
        arguments: { sessionId: reopenedId, tool: "read_draft", arguments: {} },
      });
      expect(
        z.object({ draft: draftSchema }).parse(loaded.structuredContent).draft,
      ).toEqual(changed);
      const closed = await work.client.callTool({
        name: "session_ui_call",
        arguments: { sessionId: reopenedId, tool: "close", arguments: {} },
      });
      expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
      expect(
        z
          .object({ status: z.literal("closed"), bundleCid: z.string() })
          .parse(closed.structuredContent),
      ).toMatchObject({ status: "closed", bundleCid: saved.bundleCid });
    } finally {
      await work.close();
    }
  }, 90000);
});
