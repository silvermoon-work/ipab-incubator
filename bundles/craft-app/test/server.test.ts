import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  type KernelAppContext,
} from "@ipab/app-sdk";
import type { KernelClient } from "@ipab/kernel-client";
import { describe, expect, it, vi } from "vitest";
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
import {
  createCraftKernelApp,
  runCraftServerApp,
  stripIpabHostMarkers,
} from "../src/server/main.js";

describe("Craft L1 host launch marker filtering", { tags: ["unit"] }, () => {
  it("strips --ipab-* host markers while preserving business args and unknown flags", () => {
    expect(
      stripIpabHostMarkers([
        "--app-cid",
        "bafyapp",
        "bafycraft",
        "--no-open",
        "--ipab-run-id=11111111-1111-4111-8111-111111111111",
        "--ipab-activity-id=22222222-2222-4222-8222-222222222222",
        "--ipab-future",
      ]),
    ).toEqual(["--app-cid", "bafyapp", "bafycraft", "--no-open"]);

    expect(
      stripIpabHostMarkers(["bafycraft", "--unknown", "--ipab-", "--ipab-=1"]),
    ).toEqual(["bafycraft", "--unknown", "--ipab-", "--ipab-=1"]);
  });

  it("accepts L1 --ipab-* markers in runCraftServerApp and still rejects unknown flags", async () => {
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
              controller.enqueue(
                new TextEncoder().encode("<!--ipab:craft--><!--ipab:state-->"),
              );
              controller.close();
            },
          }),
        ),
    };
    const runner = vi.fn().mockResolvedValue(undefined);

    await runCraftServerApp(
      context,
      [
        "craft-ref",
        "--no-open",
        "--ipab-run-id=11111111-1111-4111-8111-111111111111",
        "--ipab-activity-id=22222222-2222-4222-8222-222222222222",
      ],
      runner,
    );
    expect(runner).toHaveBeenCalledTimes(1);

    await expect(
      runCraftServerApp(context, ["craft-ref", "--unknown"], runner),
    ).rejects.toThrow("Expected exactly one Craft Bundle reference or CID");
  });
});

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

      // AC4: Validate web.start before initializing (BAD_REQUEST / UNSUPPORTED_OP)
      const createContextSpy = vi.fn(createKernelCraftHostContext);
      const createWebAppSpy = vi.fn(() => ({
        request: vi.fn(() =>
          Promise.resolve(
            encodePayloadBytes(
              new TextEncoder().encode(
                JSON.stringify({ ok: true, url: "http://127.0.0.1:9999/" }),
              ),
            ),
          ),
        ),
        stop: vi.fn(() => Promise.resolve()),
      }));
      const validatedApp = createCraftKernelApp({
        createContext: createContextSpy,
        createWebApp: createWebAppSpy,
      });

      const badJsonRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(
            await validatedApp.request(
              okCtx,
              encodePayloadBytes(new TextEncoder().encode("{not-json")),
            ),
          ),
        ),
      ) as { ok: boolean; error?: { code: string } };
      expect(badJsonRes.ok).toBe(false);
      expect(badJsonRes.error?.code).toBe("BAD_REQUEST");

      const nonObjRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(
            await validatedApp.request(
              okCtx,
              encodePayloadBytes(new TextEncoder().encode("[]")),
            ),
          ),
        ),
      ) as { ok: boolean; error?: { code: string } };
      expect(nonObjRes.ok).toBe(false);
      expect(nonObjRes.error?.code).toBe("BAD_REQUEST");

      const unsupportedRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(
            await validatedApp.request(
              okCtx,
              encodePayloadBytes(
                new TextEncoder().encode(JSON.stringify({ op: "web.other" })),
              ),
            ),
          ),
        ),
      ) as { ok: boolean; error?: { code: string } };
      expect(unsupportedRes.ok).toBe(false);
      expect(unsupportedRes.error?.code).toBe("UNSUPPORTED_OP");
      expect(createContextSpy).not.toHaveBeenCalled();
      expect(createWebAppSpy).not.toHaveBeenCalled();

      // AC4: stop() awaits in-flight init and prevents late createWebApp / inner.request
      let releaseInit!: () => void;
      const initGate = new Promise<void>((resolve) => {
        releaseInit = resolve;
      });
      let initStarted!: () => void;
      const initStartedPromise = new Promise<void>((resolve) => {
        initStarted = resolve;
      });
      const lateCreateWebApp = vi.fn(() => ({
        request: vi.fn(() =>
          Promise.resolve(
            encodePayloadBytes(
              new TextEncoder().encode(
                JSON.stringify({ ok: true, url: "http://127.0.0.1:9999/" }),
              ),
            ),
          ),
        ),
        stop: vi.fn(() => Promise.resolve()),
      }));
      const racingApp = createCraftKernelApp({
        createContext: (client, appCid) => {
          const base = createKernelCraftHostContext(client, appCid);
          return {
            ...base,
            async inspectBundle(ref, signal) {
              initStarted();
              await initGate;
              return base.inspectBundle(ref, signal);
            },
          };
        },
        createWebApp: lateCreateWebApp,
      });

      const pendingReq = racingApp.request(okCtx, reqPayload);
      await initStartedPromise;
      let stopResolved = false;
      const stopPromise = Promise.resolve(racingApp.stop?.(okCtx)).then(() => {
        stopResolved = true;
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(stopResolved).toBe(false);

      releaseInit();
      const [racedRaw] = await Promise.all([pendingReq, stopPromise]);
      expect(stopResolved).toBe(true);
      const racedRes = JSON.parse(
        new TextDecoder().decode(decodePayloadBytes(racedRaw)),
      ) as { ok: boolean; error?: { code: string } };
      expect(racedRes.ok).toBe(false);
      expect(racedRes.error?.code).toBe("CLOSING");
      expect(lateCreateWebApp).not.toHaveBeenCalled();

      // Subsequent request after stop returns CLOSING immediately
      const afterStopRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(await racingApp.request(okCtx, reqPayload)),
        ),
      ) as { ok: boolean; error?: { code: string } };
      expect(afterStopRes.ok).toBe(false);
      expect(afterStopRes.error?.code).toBe("CLOSING");

      // AC4: stop() triggered right as createWebApp runs cleans up created app and blocks inner.request
      const createdStopSpy = vi.fn(() =>
        Promise.reject(new Error("stop boom")),
      );
      const createdRequestSpy = vi.fn(() =>
        Promise.resolve(
          encodePayloadBytes(
            new TextEncoder().encode(
              JSON.stringify({ ok: true, url: "http://127.0.0.1:9999/" }),
            ),
          ),
        ),
      );
      const stopDuringCreate = createCraftKernelApp({
        createWebApp: () => {
          void stopDuringCreate.stop?.(okCtx);
          return {
            request: createdRequestSpy,
            stop: createdStopSpy,
          };
        },
      });
      const createRaceRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(await stopDuringCreate.request(okCtx, reqPayload)),
        ),
      ) as { ok: boolean; error?: { code: string } };
      expect(createRaceRes.ok).toBe(false);
      expect(createRaceRes.error?.code).toBe("CLOSING");
      expect(createdStopSpy).toHaveBeenCalledTimes(1);
      expect(createdRequestSpy).not.toHaveBeenCalled();

      // Missing --app-cid returns START_FAILED
      const missingCidApp = createCraftKernelApp();
      const missingCidCtx: KernelAppContext = {
        ...okCtx,
        argv: [],
      };
      const missingCidRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(
            await missingCidApp.request(missingCidCtx, reqPayload),
          ),
        ),
      ) as { ok: boolean; error?: { code: string; message: string } };
      expect(missingCidRes.ok).toBe(false);
      expect(missingCidRes.error?.code).toBe("START_FAILED");
      expect(missingCidRes.error?.message).toContain("--app-cid");

      // Missing target argument returns START_FAILED
      const missingTargetApp = createCraftKernelApp();
      const missingTargetRes = JSON.parse(
        new TextDecoder().decode(
          decodePayloadBytes(
            await missingTargetApp.request(
              { ...okCtx, argv: ["--app-cid", okCtx.argv[1]!] },
              reqPayload,
            ),
          ),
        ),
      ) as { ok: boolean; error?: { code: string; message: string } };
      expect(missingTargetRes.ok).toBe(false);
      expect(missingTargetRes.error?.code).toBe("START_FAILED");
      expect(missingTargetRes.error?.message).toContain("Expected exactly one");

      // Non-CID reference path is normalized with leading slash in inspectBundle
      const inspectSpy = vi.fn(() =>
        Promise.resolve({
          cid: okCtx.argv[2]!,
          rootCid: okCtx.argv[2]!,
          node: {
            kind: "file" as const,
            size: "0",
          },
        }),
      );
      const pathContext = createKernelCraftHostContext(
        {
          content: { ...okCtx.client.content, inspect: inspectSpy },
        } as unknown as KernelClient,
        okCtx.argv[1]!,
      );
      await pathContext.inspectBundle("craft/demo");
      await pathContext.inspectBundle("/craft/demo");
      expect(inspectSpy).toHaveBeenCalledWith(
        { target: { root: null, path: "/craft/demo" } },
        undefined,
      );

      // Concurrent + sequential requests share one initialization
      const reuseCreateSpy = vi.fn(() => ({
        request: createdRequestSpy,
        stop: vi.fn(() => Promise.resolve()),
      }));
      const reuseApp = createCraftKernelApp({ createWebApp: reuseCreateSpy });
      await Promise.all([
        reuseApp.request(okCtx, reqPayload),
        reuseApp.request(okCtx, reqPayload),
      ]);
      await reuseApp.request(okCtx, reqPayload);
      expect(reuseCreateSpy).toHaveBeenCalledTimes(1);
      await reuseApp.stop?.(okCtx);
    });
  },
);
