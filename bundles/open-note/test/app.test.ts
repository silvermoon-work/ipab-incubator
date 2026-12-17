import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_APPS_MIME_TYPE } from "@ipab/viewer-sdk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { NOTE_VIEWER_VIEW_URI } from "../src/app.js";

const cliEntry = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);

const cidResult = z.object({ cid: z.string() });
const schemaResult = z.object({ schemaCid: z.string() });
const sessionIdResult = z.object({ sessionId: z.string() });
const sessionDetail = z.object({
  session: z.object({
    status: z.string(),
    outputCid: z.string().nullable().optional(),
  }),
  tools: z.array(z.object({ name: z.string() })),
  views: z.array(z.object({ uri: z.string() })),
});

describe(
  "real single-track Open Note App CAR over Daemon MCP and openChannel(ipab.mcp)",
  { tags: ["release-e2e"] },
  () => {
    it.each([
      { file: "note.car", version: 1 },
      { file: "note-v2.car", version: 2 },
    ])(
      "preserves format v$version and unrelated files through updates, save and close",
      { timeout: 60_000 },
      async ({ file, version }) => {
        const work = await mcpFixture(cliEntry);
        try {
          const car = (name: string) =>
            fileURLToPath(new URL(`../dist/${name}`, import.meta.url));
          const bundleCid = cidResult.parse(
            await work.command(["bundle", "import", car(file)]),
          ).cid;
          const inspected = schemaResult.parse(
            await work.command(["bundle", "inspect", bundleCid]),
          );

          const started = await work.client.callTool({
            name: "session_exec",
            arguments: {
              app: car("app.car"),
              argv: [bundleCid],
              openBrowser: false,
            },
          });
          expect(started.isError, JSON.stringify(started)).not.toBe(true);
          const { sessionId } = sessionIdResult.parse(
            started.structuredContent,
          );

          const inspect = async () => {
            const detail = await work.client.callTool({
              name: "session_inspect",
              arguments: { sessionId },
            });
            expect(detail.isError, JSON.stringify(detail)).not.toBe(true);
            return sessionDetail.parse(detail.structuredContent);
          };

          const detail = await inspect();
          expect(detail.tools.map((tool) => tool.name)).toEqual([
            "show_note",
            "read_entry",
            "update_note",
            "save",
            "load_bundle",
            "set_citations",
          ]);
          expect(detail.views.map((view) => view.uri)).toContain(
            NOTE_VIEWER_VIEW_URI,
          );

          const view = await work.client.callTool({
            name: "session_ui_read_resource",
            arguments: { sessionId, uri: NOTE_VIEWER_VIEW_URI },
          });
          expect(view.isError, JSON.stringify(view)).not.toBe(true);
          const resource = z
            .object({
              contents: z.array(
                z.object({
                  uri: z.string(),
                  mimeType: z.string(),
                  text: z.string(),
                }),
              ),
            })
            .parse(view.structuredContent);
          expect(resource.contents[0]).toMatchObject({
            uri: NOTE_VIEWER_VIEW_URI,
            mimeType: MCP_APPS_MIME_TYPE,
            text: expect.stringContaining("open-note-root") as unknown,
          });

          const uiCall = async (
            tool: string,
            args: Record<string, unknown> = {},
          ) => {
            const result = await work.client.callTool({
              name: "session_ui_call",
              arguments: { sessionId, tool, arguments: args },
            });
            expect(result.isError, JSON.stringify(result)).not.toBe(true);
            return result;
          };
          const agentCall = async (
            tool: string,
            args: Record<string, unknown> = {},
          ) => {
            const result = await work.client.callTool({
              name: "session_call",
              arguments: { sessionId, tool, arguments: args },
            });
            expect(result.isError, JSON.stringify(result)).not.toBe(true);
            return result;
          };

          for (const tool of [
            "update_note",
            "save",
            "load_bundle",
            "set_citations",
          ]) {
            const denied = await work.client.callTool({
              name: "session_ui_call",
              arguments: { sessionId, tool, arguments: {} },
            });
            expect(denied.isError).toBe(true);
          }

          expect((await uiCall("read_entry")).structuredContent).toMatchObject({
            title: expect.stringContaining("Hello, Open") as unknown,
            text: expect.any(String) as unknown,
          });

          const first = { title: "First edit", text: "Body one" };
          await agentCall("update_note", first);
          expect(
            (await uiCall("session_state")).structuredContent,
          ).toMatchObject({
            model: first,
            meta: { revision: 1, dirty: true },
          });

          const changed = {
            title: "Shared edit",
            text: "<script>not executable</script>",
          };
          await agentCall("update_note", changed);
          expect(
            (await uiCall("session_state")).structuredContent,
          ).toMatchObject({
            model: changed,
            meta: { revision: 2, dirty: true },
          });

          const saved = z
            .object({ status: z.literal("saved"), bundleCid: z.string() })
            .parse((await agentCall("save")).structuredContent);

          const closed = z
            .object({ status: z.literal("closed"), bundleCid: z.string() })
            .parse((await uiCall("close")).structuredContent);
          expect(closed.bundleCid).toBe(saved.bundleCid);
          expect(closed.bundleCid).not.toBe(bundleCid);

          await vi.waitFor(
            async () => {
              const after = await inspect();
              expect(after.session.status).toBe("finished");
              expect(after.session.outputCid).toBe(closed.bundleCid);
            },
            { timeout: 10_000 },
          );

          const exported = join(work.root, "exported");
          await work.command([
            "fs",
            "get",
            closed.bundleCid,
            "--output",
            exported,
          ]);
          expect(
            JSON.parse(await readFile(join(exported, "note.json"), "utf8")),
          ).toEqual(
            version === 1
              ? changed
              : {
                  version: 2,
                  title: changed.title,
                  body: { text: changed.text },
                },
          );
          expect(await readFile(join(exported, "companion.txt"), "utf8")).toBe(
            "This unrelated file must survive note checkpoints and finish unchanged.\n",
          );
          expect(
            schemaResult.parse(
              await work.command(["bundle", "inspect", closed.bundleCid]),
            ).schemaCid,
          ).toBe(inspected.schemaCid);
        } finally {
          await work.close();
        }
      },
    );

    it(
      "closes cleanly without save by submitting inputCid",
      { timeout: 60_000 },
      async () => {
        const work = await mcpFixture(cliEntry);
        try {
          const car = (name: string) =>
            fileURLToPath(new URL(`../dist/${name}`, import.meta.url));
          const bundleCid = cidResult.parse(
            await work.command(["bundle", "import", car("note.car")]),
          ).cid;

          const started = await work.client.callTool({
            name: "session_exec",
            arguments: {
              app: car("app.car"),
              argv: [bundleCid],
              openBrowser: false,
            },
          });
          expect(started.isError, JSON.stringify(started)).not.toBe(true);
          const { sessionId } = sessionIdResult.parse(
            started.structuredContent,
          );

          const updated = await work.client.callTool({
            name: "session_call",
            arguments: {
              sessionId,
              tool: "update_note",
              arguments: { title: "Discarded", text: "Will not be saved" },
            },
          });
          expect(updated.isError, JSON.stringify(updated)).not.toBe(true);

          const closed = await work.client.callTool({
            name: "session_ui_call",
            arguments: { sessionId, tool: "close", arguments: {} },
          });
          expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
          expect(closed.structuredContent).toMatchObject({
            status: "closed",
            bundleCid,
          });

          await vi.waitFor(
            async () => {
              const detail = await work.client.callTool({
                name: "session_inspect",
                arguments: { sessionId },
              });
              expect(detail.isError, JSON.stringify(detail)).not.toBe(true);
              const parsed = sessionDetail.parse(detail.structuredContent);
              expect(parsed.session.status).toBe("finished");
              expect(parsed.session.outputCid).toBe(bundleCid);
            },
            { timeout: 10_000 },
          );
        } finally {
          await work.close();
        }
      },
    );
  },
);
