import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { bugSchema } from "../src/model.js";
import { BUG_VIEW_URI } from "../src/web.js";

describe("real Bug App CAR", { tags: ["release-e2e"] }, () => {
  it(
    "hosts the editor through Daemon MCP and persists chunked evidence through real IPC",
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
        const forbidden = await work.client.callTool({
          name: "session_call",
          arguments: {
            sessionId: session.sessionId,
            tool: "update_bug",
            arguments: { value: {} },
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
            contents: z.array(z.object({ text: z.string() })),
          })
          .parse(view.structuredContent);
        const html = resource.contents[0]!.text;
        expect(html).toContain("Example: a draft");
        expect(html).toContain("tools/call");
        expect(html).toContain("<style>");
        expect(html).not.toContain('src="bug.js"');
        expect(html).not.toContain('href="bug.css"');
        const call = async (tool: string, value: unknown) => {
          const result = await work.client.callTool({
            name: "session_ui_call",
            arguments: {
              sessionId: session.sessionId,
              tool,
              arguments: { value },
            },
          });
          expect(result.isError, JSON.stringify(result)).not.toBe(true);
          return z
            .object({ ok: z.literal(true), value: z.unknown() })
            .parse(result.structuredContent).value;
        };
        const initial = z
          .object({ bug: bugSchema })
          .parse(await call("read_bug", null)).bug;
        const upload = z.object({ id: z.string() }).parse(
          await call("upload_start", {
            previous: initial,
            section: initial.reproSteps.length + 1,
            media: {
              contentType: "image/png",
              alt: "Screenshot of the actual result",
            },
            size: 3,
          }),
        );
        await call("upload_chunk", { id: upload.id, offset: 0, data: "AQID" });
        await call("upload_finish", upload.id);
        const current = z
          .object({ bug: bugSchema })
          .parse(await call("read_bug", null)).bug;
        const path = current.actual.media[0]!.path;
        expect(await call("read_media", { path, offset: 0 })).toEqual({
          data: "AQID",
          size: 3,
        });
        const saved = z
          .object({ bundleCid: z.string() })
          .parse(await call("checkpoint", null));
        const finished = z
          .object({ bundleCid: z.string(), status: z.literal("finished") })
          .parse(await call("finish", null));
        expect(finished.bundleCid).toBe(saved.bundleCid);
        const directory = join(work.root, "saved");
        await work.command([
          "fs",
          "get",
          finished.bundleCid,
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

        const abandoned = await work.client.callTool({
          name: "session_exec",
          arguments: { app: car("app"), argv: [input.cid], openBrowser: false },
        });
        expect(abandoned.isError, JSON.stringify(abandoned)).not.toBe(true);
        const second = z
          .object({ sessionId: z.string() })
          .parse(abandoned.structuredContent);
        const cancelled = await work.client.callTool({
          name: "session_ui_call",
          arguments: {
            sessionId: second.sessionId,
            tool: "cancel",
            arguments: { value: null },
          },
        });
        expect(cancelled.isError, JSON.stringify(cancelled)).not.toBe(true);
        expect(cancelled.structuredContent).toMatchObject({
          ok: true,
          value: { status: "cancelled" },
        });
        await vi.waitFor(
          async () => {
            const detail = await work.client.callTool({
              name: "session_inspect",
              arguments: { sessionId: second.sessionId },
            });
            const inspected = z
              .object({
                session: z.object({
                  outputCid: z.string().nullable().optional(),
                  status: z.string(),
                }),
              })
              .parse(detail.structuredContent);
            expect(inspected.session.status).not.toBe("active");
            expect(inspected.session.status).not.toBe("detached");
            expect(inspected.session.outputCid ?? null).toBeNull();
          },
          { timeout: 10_000 },
        );
      } finally {
        await work.close();
      }
    },
  );
});
