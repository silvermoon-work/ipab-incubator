import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { mcpFixture } from "../../../test/mcp-fixture.js";

const bundleRoot = dirname(dirname(fileURLToPath(import.meta.url)));

describe(
  "Craft App real ipab-kernel web.start E2E",
  { tags: ["release-e2e"] },
  () => {
    it(
      "validates control requests, serves SSR HTML, viewer resources, and HTTP RPC API, then closes port and exits with code 0",
      { timeout: 90_000 },
      async () => {
        const appCar = join(bundleRoot, "dist", "app.car");
        const blueprintCar = join(
          bundleRoot,
          "dist",
          "samples",
          "blueprint.car",
        );
        const craftCar = join(
          bundleRoot,
          "dist",
          "samples",
          "craft-synced.car",
        );
        expect(existsSync(appCar)).toBe(true);
        expect(existsSync(blueprintCar)).toBe(true);
        expect(existsSync(craftCar)).toBe(true);

        const work = await mcpFixture();
        try {
          await work.importCar(blueprintCar);
          const craftCid = await work.importCar(craftCar);
          const session = await work.startRawSession(appCar, [craftCid], {
            injectAppCid: true,
          });

          // 1. Failure paths: BAD_REQUEST & UNSUPPORTED_OP
          const badReq = (await session.requestJson([1, 2, 3])) as {
            ok: boolean;
            error?: { code: string; message: string };
          };
          expect(badReq.ok).toBe(false);
          expect(badReq.error?.code).toBe("BAD_REQUEST");

          const unsupported = (await session.requestJson({
            op: "web.unknown",
          })) as { ok: boolean; error?: { code: string; message: string } };
          expect(unsupported.ok).toBe(false);
          expect(unsupported.error?.code).toBe("UNSUPPORTED_OP");

          // 2. Start web server via web.start
          const started = (await session.requestJson({
            op: "web.start",
          })) as { ok: boolean; url: string };
          expect(started.ok).toBe(true);
          expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
          const origin = new URL(started.url).origin;

          // 3. Host page + CSP nonce
          const hostRes = await fetch(started.url);
          expect(hostRes.status).toBe(200);
          const csp = hostRes.headers.get("content-security-policy") ?? "";
          const nonceMatch = /script-src 'nonce-([^']+)'/.exec(csp);
          expect(nonceMatch?.[1]).toBeTruthy();
          const secret = nonceMatch![1]!;

          // 4. SSR HTML at /frame/index.html
          const ssrRes = await fetch(`${origin}/frame/index.html`);
          expect(ssrRes.status).toBe(200);
          const ssrHtml = await ssrRes.text();
          expect(ssrHtml).toContain('id="craft-state"');

          // 5. HTTP RPC API: /session + /call getState
          const sessionRes = await fetch(`${origin}/session`, {
            method: "POST",
            headers: {
              origin,
              "x-ipab-web": secret,
              "content-type": "application/json",
            },
            body: JSON.stringify({}),
          });
          expect(sessionRes.status).toBe(200);
          const { session: webSessionId } = (await sessionRes.json()) as {
            session: string;
          };
          expect(typeof webSessionId).toBe("string");

          const callRes = await fetch(`${origin}/call`, {
            method: "POST",
            headers: {
              origin,
              "x-ipab-web": secret,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              session: webSessionId,
              id: "call-1",
              method: "getState",
              input: null,
            }),
          });
          expect(callRes.status).toBe(200);
          const rpcPayload = (await callRes.json()) as {
            type: string;
            id: string;
            value: {
              blueprint: {
                levels: Array<{ viewer: { cid: string; entry: string } }>;
              };
            };
          };
          expect(rpcPayload.type).toBe("result");
          expect(rpcPayload.id).toBe("call-1");
          expect(rpcPayload.value.blueprint.levels.length).toBeGreaterThan(0);

          const firstViewer = rpcPayload.value.blueprint.levels[0]!.viewer;
          const viewerRes = await fetch(
            `${origin}/resources/viewer/${firstViewer.cid}/${firstViewer.entry}`,
          );
          expect(viewerRes.status).toBe(200);
          expect(viewerRes.headers.get("content-type")).toContain(
            "text/javascript",
          );
          expect(await viewerRes.text()).toContain("createViewer");

          // 6. Stop session -> normal exit code 0 and loopback port closed
          await session.stop();
          const exitSnap = await session.waitForExit();
          expect(exitSnap.process.state).toMatchObject({
            kind: "exited",
            exit: { kind: "code", code: 0 },
          });

          await expect(fetch(started.url)).rejects.toThrow();
        } finally {
          await work.close();
        }
      },
    );
  },
);
