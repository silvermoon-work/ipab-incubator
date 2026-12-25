import { Readable } from "node:stream";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  type KernelAppContext,
} from "@ipab/app-sdk";
import type { KernelClient } from "@ipab/kernel-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createKernelAppContext,
  normalizeEntryPath,
  type AppContext,
} from "../src/context.js";
import {
  createOfficeOpenerApp,
  LOCAL_COPY_NOTICE,
  stripIpabHostMarkers,
} from "../src/main.js";

const VALID_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
const OTHER_CID = "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";

afterEach(() => {
  vi.restoreAllMocks();
});

function encodeReq(value: unknown) {
  return encodePayloadBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeRes(payload: ReturnType<typeof encodePayloadBytes>): {
  ok: boolean;
  file?: string;
  warning?: string;
  error?: { code: string; message: string };
} {
  return JSON.parse(new TextDecoder().decode(decodePayloadBytes(payload))) as {
    ok: boolean;
    file?: string;
    warning?: string;
    error?: { code: string; message: string };
  };
}

function makeCtx(
  argv: string[],
  options: { client?: KernelClient; signal?: AbortSignal } = {},
): KernelAppContext {
  return {
    client: options.client ?? ({} as KernelClient),
    argv,
    signal: options.signal ?? new AbortController().signal,
    emit: () => Promise.resolve(),
  };
}

describe("Office App Kernel ABI 1.0.0 entry", { tags: ["mock"] }, () => {
  it("ignores L1 --ipab-* host launch markers while preserving strict CID validation", async () => {
    const fakeContext = {} as AppContext;
    const exportDocument = vi.fn().mockResolvedValue("local-document.docx");
    const openDocument = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const app = createOfficeOpenerApp({
      createContext: () => fakeContext,
      exportDocument,
      openDocument,
      platform: "linux",
    });

    const okRes = decodeRes(
      await app.request(
        makeCtx([
          VALID_CID,
          "--ipab-run-id=11111111-1111-4111-8111-111111111111",
          "--ipab-activity-id=22222222-2222-4222-8222-222222222222",
        ]),
        encodeReq({ op: "office.open" }),
      ),
    );
    expect(okRes.ok).toBe(true);
    expect(exportDocument).toHaveBeenCalledTimes(1);
    expect(exportDocument.mock.calls[0]?.[0]).toBe(fakeContext);
    expect(exportDocument.mock.calls[0]?.[1]).toBe(VALID_CID);

    expect(
      stripIpabHostMarkers(["--ipab-future", VALID_CID, "--unknown"]),
    ).toEqual([VALID_CID, "--unknown"]);

    const badApp = createOfficeOpenerApp({
      createContext: () => fakeContext,
      exportDocument,
      openDocument,
      platform: "linux",
    });
    await expect(
      badApp.request(
        makeCtx([VALID_CID, "--unknown"]),
        encodeReq({ op: "office.open" }),
      ),
    ).rejects.toThrow("Office Opener requires one exact content Bundle CID.");
  });

  it("exports, logs notice, launches once, and reuses result on retry", async () => {
    const fakeContext = {} as AppContext;
    const exportDocument = vi.fn().mockResolvedValue("local-document.docx");
    const openDocument = vi.fn().mockResolvedValue(undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = new AbortController();

    const app = createOfficeOpenerApp({
      createContext: () => fakeContext,
      exportDocument,
      openDocument,
      platform: "linux",
    });
    const ctx = makeCtx([VALID_CID], { signal: controller.signal });
    const first = decodeRes(
      await app.request(ctx, encodeReq({ op: "office.open" })),
    );
    const second = decodeRes(
      await app.request(ctx, encodeReq({ op: "office.open" })),
    );

    expect(first).toEqual({
      ok: true,
      file: "local-document.docx",
      warning: "Opening a local copy. Edits are not saved back to IPAB.",
    });
    expect(second).toEqual(first);
    expect(exportDocument).toHaveBeenCalledTimes(1);
    expect(exportDocument).toHaveBeenCalledWith(fakeContext, VALID_CID, {
      signal: controller.signal,
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(LOCAL_COPY_NOTICE);
    expect(openDocument).toHaveBeenCalledTimes(1);
    expect(openDocument).toHaveBeenCalledWith("local-document.docx", "linux", {
      signal: controller.signal,
    });
  });

  it("rejects empty, malformed, non-object, extra-field, and unsupported payloads with structured errors", async () => {
    const exportDocument = vi.fn();
    const openDocument = vi.fn();
    const app = createOfficeOpenerApp({ exportDocument, openDocument });
    const ctx = makeCtx([VALID_CID]);

    const emptyRes = decodeRes(
      await app.request(ctx, encodePayloadBytes(new Uint8Array())),
    );
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error?.code).toBe("BAD_REQUEST");

    const whitespaceRes = decodeRes(
      await app.request(
        ctx,
        encodePayloadBytes(new TextEncoder().encode("   ")),
      ),
    );
    expect(whitespaceRes.ok).toBe(false);
    expect(whitespaceRes.error?.code).toBe("BAD_REQUEST");

    const badJsonRes = decodeRes(
      await app.request(
        ctx,
        encodePayloadBytes(new TextEncoder().encode("{bad")),
      ),
    );
    expect(badJsonRes.ok).toBe(false);
    expect(badJsonRes.error?.code).toBe("BAD_REQUEST");

    const arrayRes = decodeRes(
      await app.request(
        ctx,
        encodePayloadBytes(new TextEncoder().encode("[]")),
      ),
    );
    expect(arrayRes.ok).toBe(false);
    expect(arrayRes.error?.code).toBe("BAD_REQUEST");

    const missingOpRes = decodeRes(await app.request(ctx, encodeReq({})));
    expect(missingOpRes.ok).toBe(false);
    expect(missingOpRes.error?.code).toBe("BAD_REQUEST");

    const nonStringOpRes = decodeRes(
      await app.request(ctx, encodeReq({ op: 42 })),
    );
    expect(nonStringOpRes.ok).toBe(false);
    expect(nonStringOpRes.error?.code).toBe("BAD_REQUEST");

    const reqCidBypass = decodeRes(
      await app.request(
        makeCtx([]),
        encodeReq({ op: "office.open", cid: VALID_CID }),
      ),
    );
    expect(reqCidBypass.ok).toBe(false);
    expect(reqCidBypass.error?.code).toBe("BAD_REQUEST");

    const badOp = decodeRes(
      await app.request(ctx, encodeReq({ op: "unknown.op" })),
    );
    expect(badOp.ok).toBe(false);
    expect(badOp.error?.code).toBe("UNSUPPORTED_OP");

    expect(exportDocument).not.toHaveBeenCalled();
    expect(openDocument).not.toHaveBeenCalled();
  });

  it.each([
    [[]],
    [[""]],
    [[VALID_CID, OTHER_CID]],
    [["/docs/report.docx"]],
    [["ipab://local/docs/report"]],
    [["my-alias"]],
    [[` ${VALID_CID} `]],
  ])("writes stderr and throws (exit 1) for invalid argv %j", async (args) => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exportDocument = vi.fn();
    const openDocument = vi.fn();
    const app = createOfficeOpenerApp({ exportDocument, openDocument });

    await expect(
      app.request(makeCtx(args), encodeReq({ op: "office.open" })),
    ).rejects.toThrow("Office Opener requires one exact content Bundle CID.");

    expect(errorSpy).toHaveBeenCalledWith(
      "Office Opener requires one exact content Bundle CID.",
    );
    expect(exportDocument).not.toHaveBeenCalled();
    expect(openDocument).not.toHaveBeenCalled();
  });

  it("writes stderr and throws when exporting or launching fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const openDocument = vi.fn();
    const app = createOfficeOpenerApp({
      exportDocument: vi
        .fn()
        .mockRejectedValue(new Error("Content unavailable")),
      openDocument,
    });
    await expect(
      app.request(makeCtx([VALID_CID]), encodeReq({ op: "office.open" })),
    ).rejects.toThrow("Content unavailable");
    expect(errorSpy).toHaveBeenCalledWith("Content unavailable");
    expect(openDocument).not.toHaveBeenCalled();

    const app2 = createOfficeOpenerApp({
      exportDocument: vi.fn().mockResolvedValue("local-document.docx"),
      openDocument: vi.fn().mockRejectedValue("Launch failed"),
    });
    await expect(
      app2.request(makeCtx([VALID_CID]), encodeReq({ op: "office.open" })),
    ).rejects.toBe("Launch failed");
    expect(errorSpy).toHaveBeenCalledWith("Launch failed");
  });

  it("does not launch external app and does not log business error when aborted after export", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = new AbortController();
    const openDocument = vi.fn();
    const exportDocument = vi.fn(() => {
      controller.abort(new Error("Kernel app stopping"));
      return Promise.resolve("local-document.docx");
    });
    const app = createOfficeOpenerApp({ exportDocument, openDocument });

    await expect(
      app.request(
        makeCtx([VALID_CID], { signal: controller.signal }),
        encodeReq({ op: "office.open" }),
      ),
    ).rejects.toThrow("Kernel app stopping");

    expect(openDocument).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    const controller2 = new AbortController();
    const app2 = createOfficeOpenerApp({
      exportDocument: vi.fn(() => {
        controller2.abort("stop-reason");
        return Promise.resolve("local-document.docx");
      }),
      openDocument,
    });
    await expect(
      app2.request(
        makeCtx([VALID_CID], { signal: controller2.signal }),
        encodeReq({ op: "office.open" }),
      ),
    ).rejects.toThrow("Operation aborted.");
    expect(openDocument).not.toHaveBeenCalled();
  });

  it("createKernelAppContext verifies rootCid/cid, bundle kind, and entry path", async () => {
    const fakeClient = {
      content: {
        inspect: vi.fn(
          ({ target }: { target: { root: string | null; path: string } }) => {
            if (target.root === OTHER_CID) {
              return Promise.resolve({
                rootCid: OTHER_CID,
                cid: OTHER_CID,
                node: { kind: "file", size: "4" },
              });
            }
            if (target.root === "mismatch-root") {
              return Promise.resolve({
                rootCid: VALID_CID,
                cid: "mismatch-root",
                node: { kind: "bundle" },
              });
            }
            return Promise.resolve({
              rootCid: VALID_CID,
              cid: VALID_CID,
              node: {
                kind: "bundle",
                entries: "1",
                tid: "bafkrei-schema",
                manifestCid: "bafkrei-manifest",
                manifest: {
                  title: "Report",
                  description: "Q1",
                  entry: "report.docx",
                  type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                  preview: null,
                },
              },
            });
          },
        ),
      },
      downloadFile: vi.fn(() =>
        Promise.resolve({
          status: 200,
          rootCid: VALID_CID,
          nodeCid: "bafy-entry",
          etag: '"1"',
          acceptRanges: "bytes",
          contentLength: 4,
          contentRange: null,
          stream: Readable.from([Buffer.from("docx")]),
        }),
      ),
    } as unknown as KernelClient;

    const ctx = createKernelAppContext(fakeClient);
    const controller = new AbortController();
    const inspected = await ctx.inspectBundle(VALID_CID, {
      signal: controller.signal,
    });
    expect(inspected.rootCid).toBe(VALID_CID);
    expect(inspected.cid).toBe(VALID_CID);
    expect(inspected.entry).toBe("/report.docx");
    expect(inspected.schemaCid).toBe("bafkrei-schema");

    await expect(ctx.inspectBundle(OTHER_CID)).rejects.toThrow(
      `Expected a Bundle at ${OTHER_CID}, got file.`,
    );
    await expect(ctx.inspectBundle("mismatch-root")).rejects.toThrow(
      "Office Opener requires one exact content Bundle CID.",
    );

    const stream = await ctx.readFile(VALID_CID, "/report.docx", {
      signal: controller.signal,
    });
    const chunks: Uint8Array[] = [];
    for await (const chunk of Readable.fromWeb(stream)) {
      chunks.push(chunk as Uint8Array);
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe("docx");

    expect(() => normalizeEntryPath("")).toThrow("Invalid bundle entry path");
    expect(() => normalizeEntryPath("/")).toThrow("Invalid bundle entry path");
    expect(() => normalizeEntryPath("../escape.docx")).toThrow(
      "Invalid bundle entry path",
    );
    expect(() => normalizeEntryPath("a\\b.docx")).toThrow(
      "Invalid bundle entry path",
    );
  });
});
