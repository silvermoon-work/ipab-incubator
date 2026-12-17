import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { BUG_VIEW_URI } from "../src/app.js";
import { bugSchema } from "../src/model.js";

describe("real Bug Viewer CAR", { tags: ["release-e2e"] }, () => {
  it(
    "hosts the read-only Viewer through Daemon MCP and persists Agent edits through real IPC",
    {
      timeout: 60_000,
    },
    async () => {
      const cli = join(
        dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
        "dist",
        "main.js",
      );
      const work = await mcpFixture(cli);
      try {
        const car = (name: string) =>
          fileURLToPath(new URL(`../dist/${name}.car`, import.meta.url));
        const input = z
          .object({ cid: z.string() })
          .parse(await work.command(["bundle", "import", car("bug-example")]));
        const rendered = join(work.root, "new-bug");
        await work.command([
          "template",
          "render",
          car("bug-template"),
          'Report with "quotes"',
          rendered,
        ]);
        expect(
          bugSchema.parse(
            JSON.parse(await readFile(join(rendered, "bug.json"), "utf8")),
          ).title,
        ).toBe('Report with "quotes"');
        const built = z
          .object({ schemaCid: z.string() })
          .parse(
            await work.command([
              "bundle",
              "build",
              rendered,
              "--output",
              join(work.root, "new-bug.car"),
              "--no-import",
            ]),
          );
        const inspected = z
          .object({ schemaCid: z.string() })
          .parse(await work.command(["bundle", "inspect", input.cid]));
        expect(built.schemaCid).toBe(inspected.schemaCid);
        const started = await work.client.callTool({
          name: "session_exec",
          arguments: { app: car("app"), argv: [input.cid], openBrowser: false },
        });
        expect(started.isError, JSON.stringify(started)).not.toBe(true);
        const session = z
          .object({ sessionId: z.string() })
          .parse(started.structuredContent);

        // App-only built-in tools like close must not be callable via model-facing session_call
        const forbidden = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId: session.sessionId,
            tool: "close",
            arguments: {},
          },
        });
        expect(forbidden.isError).toBe(true);

        const browser = z
          .object({ webUrl: z.string().url() })
          .parse(
            await work.command([
              "session",
              "view",
              session.sessionId,
              "--no-open",
            ]),
          );
        const host = await fetch(browser.webUrl);
        expect(host.status).toBe(200);
        expect(await host.text()).toContain("iframe");

        const view = await work.client.callTool({
          name: "session_ui_read_resource",
          arguments: { sessionId: session.sessionId, uri: BUG_VIEW_URI },
        });
        const resource = z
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
          .parse(view.structuredContent);
        const entry = resource.contents[0]!;
        expect(entry.mimeType).toBe("text/html;profile=mcp-app");
        expect(entry._meta?.ui.assetEntry).toBe("resources/mcp/index.html");
        expect(entry.text).toContain('href="bug.css"');
        expect(entry.text).toContain('src="bug.js"');

        const uiCall = async (
          tool: string,
          args: Record<string, unknown> = {},
          agent = false,
        ) => {
          const result = await work.client.callTool({
            name: agent ? "session_call" : "session_ui_call",
            arguments: {
              sessionId: session.sessionId,
              tool,
              arguments: args,
            },
          });
          expect(result.isError, JSON.stringify(result)).not.toBe(true);
          return result.structuredContent;
        };

        const initial = z
          .object({ bug: bugSchema })
          .parse(await uiCall("read_bug")).bug;
        const forbiddenCalls: Array<[string, Record<string, unknown>]> = [
          [
            "update_bug",
            {
              previous: initial,
              bug: { ...initial, title: "Forbidden UI edit" },
            },
          ],
          [
            "attach_media",
            {
              previous: initial,
              section: 0,
              media: { contentType: "image/png", alt: "Forbidden UI evidence" },
              data: "AQID",
            },
          ],
          ["save", {}],
          ["load_bundle", { bundleCid: input.cid, force: true }],
          [
            "set_citations",
            { citations: [{ locator: "bug.title" }], panelOpen: true },
          ],
        ];
        for (const [tool, args] of forbiddenCalls) {
          const denied = await work.client.callTool({
            name: "session_ui_call",
            arguments: { sessionId: session.sessionId, tool, arguments: args },
          });
          expect(denied.isError, tool).toBe(true);
        }
        await uiCall(
          "attach_media",
          {
            previous: initial,
            section: initial.reproSteps.length + 1,
            media: {
              contentType: "image/png",
              alt: "Screenshot of the actual result",
            },
            data: "AQID",
          },
          true,
        );
        const current = z
          .object({ bug: bugSchema })
          .parse(await uiCall("read_bug")).bug;
        const path = current.actual.media[0]!.path;
        expect(await uiCall("read_media", { path, offset: 0 })).toEqual({
          data: "AQID",
          size: 3,
        });
        const saved = z
          .object({ status: z.literal("saved"), bundleCid: z.string() })
          .parse(await uiCall("save", {}, true));
        const closed = z
          .object({ status: z.literal("closed"), bundleCid: z.string() })
          .parse(await uiCall("close"));
        expect(closed.bundleCid).toBe(saved.bundleCid);

        const directory = join(work.root, "saved");
        await work.command([
          "fs",
          "get",
          closed.bundleCid,
          "--output",
          directory,
        ]);
        expect(await readFile(join(directory, path))).toEqual(
          Buffer.from([1, 2, 3]),
        );
        expect(
          bugSchema.parse(
            JSON.parse(await readFile(join(directory, "bug.json"), "utf8")),
          ),
        ).toEqual(current);
        expect(
          await readFile(join(directory, "bug-type.json"), "utf8"),
        ).toContain("IPAB Bug v1");

        // Second session closed without saving submits original input.cid
        const secondExec = await work.client.callTool({
          name: "session_exec",
          arguments: { app: car("app"), argv: [input.cid], openBrowser: false },
        });
        expect(secondExec.isError, JSON.stringify(secondExec)).not.toBe(true);
        const second = z
          .object({ sessionId: z.string() })
          .parse(secondExec.structuredContent);
        const secondClose = await work.client.callTool({
          name: "session_ui_call",
          arguments: {
            sessionId: second.sessionId,
            tool: "close",
            arguments: {},
          },
        });
        expect(secondClose.isError, JSON.stringify(secondClose)).not.toBe(true);
        expect(secondClose.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: input.cid,
        });
        await vi.waitFor(
          async () => {
            const detail = await work.client.callTool({
              name: "session_inspect",
              arguments: { sessionId: second.sessionId },
            });
            const status = z
              .object({
                session: z.object({
                  outputCid: z.string().nullable().optional(),
                  status: z.string(),
                }),
              })
              .parse(detail.structuredContent);
            expect(status.session.status).not.toBe("active");
            expect(status.session.status).not.toBe("detached");
            expect(status.session.outputCid).toBe(input.cid);
          },
          { timeout: 10_000 },
        );
      } finally {
        await work.close();
      }
    },
  );
});
