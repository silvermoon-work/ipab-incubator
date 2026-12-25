import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Liquid } from "liquidjs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { BUG_VIEW_URI } from "../src/app.js";
import { bugSchema } from "../src/model.js";

describe("real Bug Viewer CAR", { tags: ["release-e2e"] }, () => {
  it(
    "hosts the read-only Viewer through ipab-kernel and persists Agent edits through real IPC",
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
        const inputCid = await work.importCar(car("bug-example"));
        const templateCid = await work.importCar(car("bug-template"));
        const rendered = join(work.root, "new-bug");
        await mkdir(rendered);
        const engine = new Liquid({
          strictFilters: true,
          strictVariables: true,
        });
        const title = 'Report with "quotes"';
        const render = async (file: string): Promise<string> =>
          z
            .string()
            .parse(
              await engine.parseAndRender(
                (
                  await work.readBundleFile(
                    templateCid,
                    `project/${file}.liquid`,
                  )
                ).toString("utf8"),
                { name: title, description: "" },
              ),
            );
        const bugJson = await render("bug.json");
        expect(bugSchema.parse(JSON.parse(bugJson)).title).toBe(title);
        await writeFile(join(rendered, "bug.json"), bugJson);
        await writeFile(
          join(rendered, ".bundle.yaml"),
          await render(".bundle.yaml"),
        );
        await writeFile(
          join(rendered, "bug-type.json"),
          await work.readBundleFile(templateCid, "project/bug-type.json"),
        );
        const built = z
          .object({ schemaCid: z.string() })
          .parse(
            await work.command([
              "bundle",
              "build",
              rendered,
              "--output",
              join(work.root, "new-bug.car"),
            ]),
          );
        const inspected = await work.inspectBundle(inputCid);
        expect(built.schemaCid).toBe(inspected.schemaCid);

        const session = await work.startMcpSession(car("app"), [inputCid]);

        // App-only built-in tools like close must not be callable by model
        const forbidden = await session.callTool(
          "close",
          {},
          { caller: "model" },
        );
        expect(forbidden.isError).toBe(true);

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
          .parse(await session.readResource(BUG_VIEW_URI));
        const entry = resource.contents[0]!;
        expect(entry.mimeType).toBe("text/html;profile=mcp-app");
        expect(entry._meta?.ui.assetEntry).toBe("resources/mcp/index.html");
        expect(Buffer.byteLength(entry.text, "utf8")).toBeLessThan(60_000);
        expect(entry.text).not.toContain('href="bug.css"');
        expect(entry.text).not.toContain('src="bug.js"');
        expect(entry.text).toContain("ui_asset_chunk");

        const forbiddenChunk = await session.callTool(
          "ui_asset_chunk",
          { part: 0 },
          { caller: "model" },
        );
        expect(forbiddenChunk.isError).toBe(true);

        const chunkSchema = z.object({
          part: z.number().int().nonnegative(),
          count: z.number().int().positive(),
          totalBytes: z.number().int().positive(),
          dataBase64: z.string().min(1),
        });
        const firstChunk = chunkSchema.parse(
          (
            await session.callTool(
              "ui_asset_chunk",
              { part: 0 },
              { caller: "app" },
            )
          ).structuredContent,
        );
        const chunkBuffers = [Buffer.from(firstChunk.dataBase64, "base64")];
        for (let part = 1; part < firstChunk.count; part += 1) {
          const next = chunkSchema.parse(
            (
              await session.callTool(
                "ui_asset_chunk",
                { part },
                { caller: "app" },
              )
            ).structuredContent,
          );
          chunkBuffers.push(Buffer.from(next.dataBase64, "base64"));
        }
        const assembledHtml = Buffer.concat(chunkBuffers).toString("utf8");
        expect(Buffer.byteLength(assembledHtml, "utf8")).toBe(
          firstChunk.totalBytes,
        );
        expect(assembledHtml).toContain('<div id="app">');
        expect(assembledHtml).toContain("<style>");
        expect(assembledHtml).toContain("<script>");
        expect(assembledHtml).not.toContain('href="bug.css"');
        expect(assembledHtml).not.toContain('src="bug.js"');

        const uiCall = async (
          tool: string,
          args: Record<string, unknown> = {},
          agent = false,
        ) => {
          const result = await session.callTool(tool, args, {
            caller: agent ? "model" : "app",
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
          ["load_bundle", { bundleCid: inputCid, force: true }],
          [
            "set_citations",
            { citations: [{ locator: "bug.title" }], panelOpen: true },
          ],
        ];
        for (const [tool, args] of forbiddenCalls) {
          const denied = await session.callTool(tool, args, { caller: "app" });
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
        await session.stop();
        const firstExit = await session.waitForExit();
        expect(firstExit.process.state).toMatchObject({
          kind: "exited",
          exit: { kind: "code", code: 0 },
        });

        expect(await work.readBundleFile(closed.bundleCid, path)).toEqual(
          Buffer.from([1, 2, 3]),
        );
        expect(
          bugSchema.parse(
            JSON.parse(
              (
                await work.readBundleFile(closed.bundleCid, "bug.json")
              ).toString("utf8"),
            ),
          ),
        ).toEqual(current);
        expect(
          (
            await work.readBundleFile(closed.bundleCid, "bug-type.json")
          ).toString("utf8"),
        ).toContain("IPAB Bug v1");

        // Second session closed without saving submits original inputCid
        const second = await work.startMcpSession(car("app"), [inputCid]);
        const secondClose = await second.callTool(
          "close",
          {},
          { caller: "app" },
        );
        expect(secondClose.isError, JSON.stringify(secondClose)).not.toBe(true);
        expect(secondClose.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: inputCid,
        });
        await second.stop();
        const exited = await second.waitForExit();
        expect(exited.process.state).toMatchObject({
          kind: "exited",
          exit: { kind: "code", code: 0 },
        });
        // Third session opens raw-leaf bug-example.car directly (kernel reports directory + invalidManifest)
        const rawBugCid = await work.importCar(car("bug-example"), {
          normalize: false,
        });
        const rawInspection = await work.client.content.inspect({
          target: { root: rawBugCid, path: "/" },
        });
        expect(rawInspection.node).toMatchObject({
          kind: "directory",
          invalidManifest: true,
        });
        const third = await work.startMcpSession(car("app"), [rawBugCid]);
        const rawRead = await third.callTool("read_bug", {}, { caller: "app" });
        expect(rawRead.isError, JSON.stringify(rawRead)).not.toBe(true);
        const rawBug = z
          .object({ bug: bugSchema })
          .parse(rawRead.structuredContent).bug;
        expect(rawBug.title).toBe(initial.title);
        const thirdClose = await third.callTool("close", {}, { caller: "app" });
        expect(thirdClose.isError, JSON.stringify(thirdClose)).not.toBe(true);
        expect(thirdClose.structuredContent).toMatchObject({
          status: "closed",
          bundleCid: rawBugCid,
        });
        await third.stop();
        const thirdExit = await third.waitForExit();
        expect(thirdExit.process.state).toMatchObject({
          kind: "exited",
          exit: { kind: "code", code: 0 },
        });
      } finally {
        await work.close();
      }
    },
  );
});
