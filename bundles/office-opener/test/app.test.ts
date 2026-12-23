import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeBundleCar, memoryTree } from "@ipab/bundle-builder";
import { describe, expect, it } from "vitest";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import formats from "../src/formats.json" with { type: "json" };
import { LOCAL_COPY_NOTICE } from "../src/main.js";

const bundleRoot = dirname(dirname(fileURLToPath(import.meta.url)));

async function writeStreamToFile(
  stream: ReadableStream<Uint8Array>,
  filePath: string,
): Promise<void> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  await writeFile(filePath, Buffer.concat(chunks));
}

describe(
  "Office Opener real ipab-kernel E2E",
  { tags: ["release-e2e"] },
  () => {
    it(
      "exports a real Office bundle via Kernel VFS, runs controlled launcher once, and exits cleanly; exits 1 on failure",
      { timeout: 90_000 },
      async () => {
        const appCar = join(bundleRoot, "dist", "app.car");
        expect(existsSync(appCar)).toBe(true);

        const workDir = await mkdtemp(join(tmpdir(), "ipab-office-e2e-"));
        const exportDir = join(workDir, "exports");
        const logFile = join(workDir, "launcher-log.jsonl");
        const launcherPath = join(workDir, "launcher.mjs");
        const docCarPath = join(workDir, "sample.docx.car");
        const badCarPath = join(workDir, "unsupported.txt.car");

        const docxBytes = new Uint8Array([
          0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x4f, 0x66, 0x66,
          0x69, 0x63, 0x65,
        ]);

        try {
          await writeFile(
            launcherPath,
            [
              'import { appendFileSync } from "node:fs";',
              `const logFile = ${JSON.stringify(logFile)};`,
              "appendFileSync(logFile, JSON.stringify({ arg: process.argv[2] ?? null, envFile: process.env.IPAB_OFFICE_DOCUMENT ?? null }) + '\\n', 'utf8');",
            ].join("\n"),
            "utf8",
          );

          const docxEncoded = await encodeBundleCar(
            memoryTree(
              new Map<string, Uint8Array>([
                [
                  ".bundle-type.yaml",
                  new TextEncoder().encode(JSON.stringify(formats.docx)),
                ],
                [
                  ".bundle.yaml",
                  new TextEncoder().encode(
                    [
                      "title: Sample Office Document",
                      "description: E2E fixture",
                      "entry: nested/report.docx",
                      "type: .bundle-type.yaml",
                    ].join("\n"),
                  ),
                ],
                ["nested/report.docx", docxBytes],
              ]),
            ),
          );
          try {
            await writeStreamToFile(docxEncoded.stream, docCarPath);
          } finally {
            await docxEncoded.close();
          }

          const unsupportedEncoded = await encodeBundleCar(
            memoryTree(
              new Map<string, Uint8Array>([
                [
                  ".bundle-type.yaml",
                  new TextEncoder().encode(
                    JSON.stringify({ contentType: "text/plain" }),
                  ),
                ],
                [
                  ".bundle.yaml",
                  new TextEncoder().encode(
                    [
                      "title: Unsupported Plain Text",
                      "description: Failure path fixture",
                      "entry: note.txt",
                      "type: .bundle-type.yaml",
                    ].join("\n"),
                  ),
                ],
                [
                  "note.txt",
                  new TextEncoder().encode("not an office document"),
                ],
              ]),
            ),
          );
          try {
            await writeStreamToFile(unsupportedEncoded.stream, badCarPath);
          } finally {
            await unsupportedEncoded.close();
          }

          const fixture = await mcpFixture();

          try {
            const appCid = await fixture.importAppCar(appCar, {
              env: {
                IPAB_OFFICE_EXPORT_DIR: exportDir,
                IPAB_OFFICE_OPEN_COMMAND: JSON.stringify([
                  process.execPath,
                  launcherPath,
                ]),
              },
            });
            const docCid = await fixture.importCar(docCarPath);
            const badCid = await fixture.importCar(badCarPath);

            const session = await fixture.startRawSession(appCid, [docCid], {
              injectAppCid: false,
            });

            // Control validation: reject empty payload, extra cid override, and unknown op
            const emptyReply = JSON.parse(
              new TextDecoder().decode(
                await session.requestRaw(new Uint8Array()),
              ),
            ) as { ok: boolean; error?: { code: string } };
            expect(emptyReply.ok).toBe(false);
            expect(emptyReply.error?.code).toBe("BAD_REQUEST");

            const extraFieldReply = (await session.requestJson({
              op: "office.open",
              cid: badCid,
            })) as { ok: boolean; error?: { code: string } };
            expect(extraFieldReply.ok).toBe(false);
            expect(extraFieldReply.error?.code).toBe("BAD_REQUEST");

            const unknownOpReply = (await session.requestJson({
              op: "office.delete",
            })) as { ok: boolean; error?: { code: string } };
            expect(unknownOpReply.ok).toBe(false);
            expect(unknownOpReply.error?.code).toBe("UNSUPPORTED_OP");

            // Actual export + controlled launch
            const openReply = (await session.requestJson({
              op: "office.open",
            })) as { ok: boolean; file: string; warning: string };
            expect(openReply.ok).toBe(true);
            expect(openReply.warning).toBe(LOCAL_COPY_NOTICE);
            expect(basename(openReply.file)).toBe("document.docx");
            expect(new Uint8Array(await readFile(openReply.file))).toEqual(
              docxBytes,
            );

            // Idempotent retry reuses the same execution without re-launching
            const retryReply = (await session.requestJson({
              op: "office.open",
            })) as { ok: boolean; file: string; warning: string };
            expect(retryReply).toEqual(openReply);

            const launchLines = (await readFile(logFile, "utf8"))
              .trim()
              .split("\n")
              .map(
                (line) =>
                  JSON.parse(line) as {
                    arg: string | null;
                    envFile: string | null;
                  },
              );
            expect(launchLines).toEqual([
              { arg: openReply.file, envFile: openReply.file },
            ]);

            await session.stop();
            const exitSnap = await session.waitForExit();
            expect(exitSnap.process.state.kind).toBe("exited");
            if (exitSnap.process.state.kind === "exited") {
              expect(exitSnap.process.state.exit).toEqual({
                kind: "code",
                code: 0,
              });
            }

            // Failure path: unsupported bundle type must terminate with exit code 1
            const failSession = await fixture.startRawSession(
              appCid,
              [badCid],
              { injectAppCid: false },
            );
            await expect(
              failSession.requestJson({ op: "office.open" }),
            ).rejects.toThrow();
            const failSnap = await failSession.waitForExit(15_000);
            expect(failSnap.process.state.kind).toBe("exited");
            if (failSnap.process.state.kind === "exited") {
              expect(failSnap.process.state.exit).toEqual({
                kind: "code",
                code: 1,
              });
            }
          } finally {
            await fixture.close();
          }
        } finally {
          await rm(workDir, { recursive: true, force: true, maxRetries: 5 });
        }
      },
    );
  },
);
