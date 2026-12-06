import { describe, expect, it } from "vitest";
import { memoryDagReader } from "../src/shared/dag.js";
import { buildSampleSuite } from "../src/shared/samples.js";
import {
  createCraftMethods,
  createViewerResourceReader,
  loadCraftInspection,
  readTextStream,
  serializeCraftState,
  type CraftHostContext,
} from "../src/server/craft-server.js";
import { runCraftServerApp } from "../src/server/main.js";

describe(
  "Craft server resource allowlist & RPC",
  { tags: ["unit", "mock"] },
  () => {
    it("TC-014: serves allowlisted viewer modules with JS MIME and rejects unauthorized or invalid paths", async () => {
      const suite = await buildSampleSuite();
      const reader = memoryDagReader(suite.crafts.synced.blocks);
      const context: CraftHostContext = {
        appCid: suite.crafts.synced.cid,
        readBlock: (cid, options) => reader.readBlock(cid, options),
        inspectBundle: () =>
          Promise.resolve({
            cid: suite.crafts.synced.cid,
            targetCid: suite.crafts.synced.cid,
            title: "Synced",
            description: "Synced",
            entry: "craft.yaml",
            contentType: "application/yaml",
            schemaCid: "bafkrei-test",
            files: ["craft.yaml"],
          }),
        readFile: () =>
          Promise.resolve(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("ok"));
                controller.close();
              },
            }),
          ),
      };

      const inspection = await loadCraftInspection(context, "craft-ref");
      const readResource = createViewerResourceReader(reader, inspection);
      const controller = new AbortController();

      const visionViewer = inspection.blueprint.levels[0]!.viewer;
      const okRes = await readResource(
        `viewer/${visionViewer.cid}/${visionViewer.entry}`,
        { signal: controller.signal },
      );
      expect(okRes).not.toBeNull();
      expect(okRes?.contentType).toBe("text/javascript; charset=utf-8");
      expect(okRes?.cacheControl).toContain("immutable");
      const source = await readTextStream(
        okRes!.body as ReadableStream<Uint8Array>,
        controller.signal,
      );
      expect(source).toContain("createViewer");

      // Unauthorized CID, wrong filename, traversal, wrong prefix
      expect(
        await readResource(`viewer/${suite.crafts.synced.cid}/viewer.mjs`, {
          signal: controller.signal,
        }),
      ).toBeNull();
      expect(
        await readResource(`viewer/${visionViewer.cid}/other.mjs`, {
          signal: controller.signal,
        }),
      ).toBeNull();
      expect(
        await readResource(`viewer/${visionViewer.cid}/../secret.mjs`, {
          signal: controller.signal,
        }),
      ).toBeNull();
      expect(
        await readResource("other/file.js", { signal: controller.signal }),
      ).toBeNull();

      // State serialization & RPC method
      const serialized = serializeCraftState(inspection);
      expect(serialized).not.toContain("<");
      const methods = createCraftMethods(inspection);
      const rpcResult = await methods.getState.invoke(null, {
        signal: controller.signal,
        emit() {},
      });
      expect((rpcResult as { cid: string }).cid).toBe(inspection.cid);
      await expect(
        methods.getState.invoke(
          { bad: true },
          {
            signal: controller.signal,
            emit() {},
          },
        ),
      ).rejects.toThrow(/takes no arguments/);

      // Text stream limit check
      const bigStream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(new Uint8Array(16));
          ctrl.close();
        },
      });
      await expect(
        readTextStream(bigStream, controller.signal, 8),
      ).rejects.toThrow(/exceeds 8 bytes/);

      // runCraftServerApp SSR + marker validation
      await expect(runCraftServerApp(context, [])).rejects.toThrow(
        /Expected exactly one Craft Bundle/,
      );
      await expect(runCraftServerApp(context, ["craft-ref"])).rejects.toThrow(
        /markers are missing/,
      );

      const htmlContext: CraftHostContext = {
        ...context,
        readFile: () =>
          Promise.resolve(
            new ReadableStream<Uint8Array>({
              start(ctrl) {
                ctrl.enqueue(
                  new TextEncoder().encode(
                    "<html><body><div id='craft-root'><!--ipab:craft--></div><!--ipab:state--></body></html>",
                  ),
                );
                ctrl.close();
              },
            }),
          ),
      };
      let renderedHtml = "";
      await runCraftServerApp(
        htmlContext,
        ["--no-open", "craft-ref"],
        async (opts) => {
          renderedHtml =
            (await opts.renderFrontend?.({
              signal: new AbortController().signal,
            })) ?? "";
        },
      );
      expect(renderedHtml).toContain("craft-state");
      expect(renderedHtml).toContain("Craft 示例（全部同步 + Overrides）");
    });
  },
);
