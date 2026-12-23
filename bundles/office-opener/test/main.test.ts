import { Readable } from "node:stream";
import {
  decodePayloadBytes,
  encodePayloadBytes,
  type KernelAppContext,
} from "@ipab/app-sdk";
import type { KernelClient } from "@ipab/kernel-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKernelAppContext, type AppContext } from "../src/context.js";
import { createOfficeOpenerApp, LOCAL_COPY_NOTICE } from "../src/main.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function encodeReq(value: unknown) {
  return encodePayloadBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeRes(payload: ReturnType<typeof encodePayloadBytes>): {
  ok: boolean;
  file?: string;
  notice?: string;
  error?: { code: string; message: string };
} {
  return JSON.parse(new TextDecoder().decode(decodePayloadBytes(payload))) as {
    ok: boolean;
    file?: string;
    notice?: string;
    error?: { code: string; message: string };
  };
}

function makeCtx(
  argv: string[],
  client = {} as KernelClient,
): KernelAppContext {
  return {
    client,
    argv,
    signal: new AbortController().signal,
    emit: () => Promise.resolve(),
  };
}

describe("Office App Kernel ABI 1.0.0 entry", { tags: ["mock"] }, () => {
  it("exports, logs notice, and launches the local copy via argv", async () => {
    const fakeContext = {} as AppContext;
    const exportDocument = vi.fn().mockResolvedValue("local-document.docx");
    const openDocument = vi.fn().mockResolvedValue(undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const app = createOfficeOpenerApp({
      createContext: () => fakeContext,
      exportDocument,
      openDocument,
    });
    const res = decodeRes(
      await app.request(
        makeCtx(["content-cid"]),
        encodeReq({ op: "office.open" }),
      ),
    );

    expect(res).toEqual({
      ok: true,
      file: "local-document.docx",
      notice: LOCAL_COPY_NOTICE,
    });
    expect(exportDocument).toHaveBeenCalledWith(fakeContext, "content-cid");
    expect(error).toHaveBeenCalledWith(LOCAL_COPY_NOTICE);
    expect(openDocument).toHaveBeenCalledWith("local-document.docx");
  });

  it("accepts explicit cid in request payload or empty payload", async () => {
    const exportDocument = vi.fn().mockResolvedValue("doc.xlsx");
    const openDocument = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const app = createOfficeOpenerApp({ exportDocument, openDocument });
    const res = decodeRes(
      await app.request(
        makeCtx([]),
        encodeReq({ op: "office.open", cid: "bafy-explicit" }),
      ),
    );
    expect(res.ok).toBe(true);
    expect(exportDocument).toHaveBeenCalledWith(
      expect.anything(),
      "bafy-explicit",
    );

    const whitespaceRes = decodeRes(
      await app.request(
        makeCtx(["bafy-argv"]),
        encodePayloadBytes(new TextEncoder().encode("   ")),
      ),
    );
    expect(whitespaceRes.ok).toBe(true);

    const arrayPayloadRes = decodeRes(
      await app.request(
        makeCtx(["bafy-argv"]),
        encodePayloadBytes(new TextEncoder().encode("[]")),
      ),
    );
    expect(arrayPayloadRes.ok).toBe(true);
  });

  it.each([[], [""], ["one", "two"]])(
    "rejects invalid arguments %j",
    async (...args) => {
      const exportDocument = vi.fn();
      const openDocument = vi.fn();
      const app = createOfficeOpenerApp({ exportDocument, openDocument });
      const res = decodeRes(
        await app.request(makeCtx(args), encodeReq({ op: "office.open" })),
      );
      expect(res.ok).toBe(false);
      expect(res.error).toEqual({
        code: "OPEN_FAILED",
        message: "Office Opener requires one exact content Bundle CID.",
      });
      expect(exportDocument).not.toHaveBeenCalled();
    },
  );

  it("rejects empty cid in payload and unsupported ops", async () => {
    const app = createOfficeOpenerApp({
      exportDocument: vi.fn(),
      openDocument: vi.fn(),
    });
    const emptyCid = decodeRes(
      await app.request(makeCtx([]), encodeReq({ op: "office.open", cid: "" })),
    );
    expect(emptyCid.ok).toBe(false);
    expect(emptyCid.error?.code).toBe("OPEN_FAILED");

    const badOp = decodeRes(
      await app.request(makeCtx(["cid"]), encodeReq({ op: "unknown.op" })),
    );
    expect(badOp.ok).toBe(false);
    expect(badOp.error?.code).toBe("UNSUPPORTED_OP");

    const nonStringOp = decodeRes(
      await app.request(makeCtx(["cid"]), encodeReq({ op: 42 })),
    );
    expect(nonStringOp.ok).toBe(false);
    expect(nonStringOp.error?.code).toBe("UNSUPPORTED_OP");
  });

  it("returns failure when exporting or launching fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const openDocument = vi.fn();
    const app = createOfficeOpenerApp({
      exportDocument: vi
        .fn()
        .mockRejectedValue(new Error("Content unavailable")),
      openDocument,
    });
    const res = decodeRes(
      await app.request(
        makeCtx(["content-cid"]),
        encodeReq({ op: "office.open" }),
      ),
    );
    expect(res.ok).toBe(false);
    expect(res.error?.message).toBe("Content unavailable");
    expect(openDocument).not.toHaveBeenCalled();

    const app2 = createOfficeOpenerApp({
      exportDocument: vi.fn().mockResolvedValue("local-document.docx"),
      openDocument: vi.fn().mockRejectedValue("Launch failed"),
    });
    const res2 = decodeRes(
      await app2.request(
        makeCtx(["content-cid"]),
        encodeReq({ op: "office.open" }),
      ),
    );
    expect(res2.ok).toBe(false);
    expect(res2.error?.message).toBe("Launch failed");
  });

  it("createKernelAppContext adapts KernelClient content.inspect and downloadFile", async () => {
    const fakeClient = {
      content: {
        inspect: vi.fn(
          ({ target }: { target: { root: string | null; path: string } }) => {
            if (target.root === "bafy-file") {
              return Promise.resolve({
                rootCid: "bafy-file",
                cid: "bafy-file",
                node: { kind: "file", size: "4" },
              });
            }
            return Promise.resolve({
              rootCid: "bafy-doc",
              cid: "bafy-doc",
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
          rootCid: "bafy-doc",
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
    const inspected = await ctx.inspectBundle("bafy-doc");
    expect(inspected.cid).toBe("bafy-doc");
    expect(inspected.entry).toBe("report.docx");
    expect(inspected.schemaCid).toBe("bafkrei-schema");

    const fromSwarm = await ctx.inspectBundle("ipab://local/docs/report");
    expect(fromSwarm.cid).toBe("bafy-doc");

    const controller = new AbortController();
    const fromRootPath = await ctx.inspectBundle("/", {
      signal: controller.signal,
    });
    expect(fromRootPath.cid).toBe("bafy-doc");

    await expect(ctx.inspectBundle("bafy-file")).rejects.toThrow(
      "Expected a Bundle at bafy-file, got file.",
    );

    const stream = await ctx.readFile("bafy-doc", "/report.docx", {
      signal: controller.signal,
    });
    const chunks: Uint8Array[] = [];
    for await (const chunk of Readable.fromWeb(stream)) {
      chunks.push(chunk as Uint8Array);
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe("docx");
  });
});
