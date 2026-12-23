import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  type KernelAppContext,
} from "@ipab/app-sdk";
import type { KernelClient } from "@ipab/kernel-client";
import { describe, expect, it } from "vitest";
import { memoryDagReader } from "../src/shared/dag.js";
import { buildSampleSuite } from "../src/shared/samples.js";
import {
  createCraftMethods,
  createKernelCraftHostContext,
  createViewerResourceReader,
  loadCraftInspection,
  readTextStream,
  serializeCraftState,
  type CraftHostContext,
} from "../src/server/craft-server.js";
import { createCraftKernelApp, runCraftServerApp } from "../src/server/main.js";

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
      let assetHtml = "";
      await runCraftServerApp(
        htmlContext,
        ["--no-open", "craft-ref"],
        async (opts) => {
          renderedHtml =
            (await opts.renderFrontend?.({
              signal: new AbortController().signal,
            })) ?? "";
          const assetStream = await opts.readAsset?.(
            "resources/web/index.html",
            {
              signal: new AbortController().signal,
            },
          );
          assetHtml = assetStream ? await text(assetStream) : "";
        },
      );
      expect(renderedHtml).toContain("craft-state");
      expect(renderedHtml).toContain("Craft 示例（全部同步 + Overrides）");
      expect(assetHtml).toContain("<!--ipab:craft-->");
    });

    it("createKernelCraftHostContext and createCraftKernelApp adapt KernelClient and ABI 1.0.0 requests", async () => {
      const suite = await buildSampleSuite();
      const htmlTemplate =
        "<html><body><div id='craft-root'><!--ipab:craft--></div><!--ipab:state--></body></html>";
      const fakeClient = {
        content: {
          inspect: ({
            target,
          }: {
            target: { root: string | null; path: string };
          }) => {
            if (target.root === suite.crafts.synced.cid) {
              return Promise.resolve({
                rootCid: suite.crafts.synced.cid,
                cid: suite.crafts.synced.cid,
                node: {
                  kind: "bundle" as const,
                  entries: "1",
                  tid: "bafkrei-test",
                  manifestCid: "bafkrei-manifest",
                  manifest: {
                    title: "Synced",
                    description: "Synced",
                    entry: "craft.yaml",
                    type: "application/yaml",
                    preview: null,
                  },
                },
              });
            }
            return Promise.resolve({
              rootCid: suite.crafts.synced.cid,
              cid: suite.crafts.synced.cid,
              node: { kind: "file" as const, size: "1" },
            });
          },
        },
        downloadCar: () =>
          Promise.resolve({
            rootCid: suite.crafts.synced.cid,
            nodeCid: suite.crafts.synced.cid,
            stream: Readable.from([suite.crafts.synced.carBytes]),
          }),
        downloadFile: () =>
          Promise.resolve({
            status: 200 as const,
            rootCid: suite.crafts.synced.cid,
            nodeCid: suite.crafts.synced.cid,
            etag: '"e"',
            acceptRanges: "bytes",
            contentLength: htmlTemplate.length,
            contentRange: null,
            stream: Readable.from([Buffer.from(htmlTemplate, "utf8")]),
          }),
      } as unknown as KernelClient;

      const hostCtx = createKernelCraftHostContext(
        fakeClient,
        suite.crafts.synced.cid,
      );
      const bundleMeta = await hostCtx.inspectBundle(suite.crafts.synced.cid);
      expect(bundleMeta.cid).toBe(suite.crafts.synced.cid);
      expect(bundleMeta.title).toBe("Synced");
      const pathMeta = await hostCtx.inspectBundle("crafts/synced");
      expect(pathMeta.cid).toBe(suite.crafts.synced.cid);
      const loaded = await loadCraftInspection(
        hostCtx,
        suite.crafts.synced.cid,
      );
      expect(loaded.overallStatus).toBe("all-synced");
      const html = await readTextStream(
        await hostCtx.readFile(
          suite.crafts.synced.cid,
          "resources/web/index.html",
        ),
      );
      expect(html).toContain("<!--ipab:craft-->");

      const makeCtx = (argv: string[]): KernelAppContext => ({
        client: fakeClient,
        argv,
        signal: new AbortController().signal,
        emit: () => Promise.resolve(),
      });

      const app = createCraftKernelApp({
        createWebApp: () => ({
          request: () =>
            Promise.resolve(
              encodePayloadBytes(
                new TextEncoder().encode(
                  JSON.stringify({ ok: true, url: "http://127.0.0.1:9999/" }),
                ),
              ),
            ),
          stop: () => Promise.resolve(),
        }),
      });
      const reqPayload = encodePayloadBytes(
        new TextEncoder().encode(JSON.stringify({ op: "web.start" })),
      );
      const missingRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(await app.request(makeCtx([]), reqPayload)),
        ),
      ) as { ok: boolean; error?: { code: string } };
      expect(missingRes.ok).toBe(false);
      expect(missingRes.error?.code).toBe("START_FAILED");

      const okCtx = makeCtx([
        "--app-cid",
        suite.crafts.synced.cid,
        "--no-open",
        suite.crafts.synced.cid,
      ]);
      const okRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(await app.request(okCtx, reqPayload)),
        ),
      ) as { ok: boolean; url?: string };
      expect(okRes.ok).toBe(true);
      expect(okRes.url).toBe("http://127.0.0.1:9999/");
      // Second request reuses the initialized webApp instance
      const secondRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(await app.request(okCtx, reqPayload)),
        ),
      ) as { ok: boolean; url?: string };
      expect(secondRes.ok).toBe(true);
      await app.stop?.(okCtx);

      // Non-Error initialization failure returns fallback START_FAILED message
      const failingApp = createCraftKernelApp({
        createContext: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw "boom";
        },
      });
      const failRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(await failingApp.request(okCtx, reqPayload)),
        ),
      ) as { ok: boolean; error?: { code: string; message: string } };
      expect(failRes.ok).toBe(false);
      expect(failRes.error?.message).toBe("Failed to initialize Craft app");
    });
  },
);
