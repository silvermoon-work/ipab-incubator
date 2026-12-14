import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpabAppContext } from "@ipab/app-sdk";
import { startMcpApp, type RunningMcpApp } from "@ipab/mcp-apps-sdk";
import type { ReaderContext } from "../src/server/reader.js";
import { runReaderApp } from "../src/server/main.js";
import type * as McpApps from "@ipab/mcp-apps-sdk";

vi.mock("@ipab/mcp-apps-sdk", async (original) => ({
  ...(await original<typeof McpApps>()),
  startMcpApp: vi.fn(),
}));
const inspect = vi.fn<ReaderContext["inspectBundle"]>();
const read = vi.fn<ReaderContext["readFile"]>();
const get = vi.fn<IpabAppContext["get"]>();
const context: ReaderContext & IpabAppContext = {
  abiVersion: 1,
  appCid: "app",
  capabilities: new Set(["channel:ipab.mcp"]),
  inspectBundle: inspect,
  readFile: read,
  get,
  put: vi.fn(),
  openChannel: vi.fn(),
};
beforeEach(() => {
  vi.clearAllMocks();
  inspect.mockResolvedValue({
    cid: "cid",
    targetCid: "target",
    title: "<unsafe>\u2028\u2029",
    description: "",
    entry: "index.md",
    contentType: "text/markdown",
    schemaCid: "type",
    files: ["index.md"],
  });
  read.mockResolvedValue(new Response("# Markdown").body!);
  get.mockImplementation(() =>
    Promise.resolve({
      type: "file",
      cid: "html",
      content: new Response("<div><!--ipab:reader--></div><!--ipab:state-->")
        .body!,
    }),
  );
  vi.mocked(startMcpApp).mockResolvedValue({
    closed: Promise.resolve(),
    close: vi.fn(),
  } as unknown as RunningMcpApp);
});
describe("Reader MCP startup", { tags: ["mock"] }, () => {
  it("preserves SSR and escaped state with an app-only bounded navigation tool", async () => {
    await runReaderApp(context, ["pin", "--no-open"]);
    const options = vi.mocked(startMcpApp).mock.calls[0]![0];
    const html = await options.mcpApp.views[0]!.renderHtml!({});
    expect(html).toContain("<h1");
    expect(html).toContain("\\u003cunsafe>");
    expect(html).toContain("\\u2028\\u2029");
    expect(inspect.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    const tool = options.mcpApp.tools[0]!;
    expect(tool.visibility).toEqual(["app"]);
    expect(() =>
      tool.inputSchema.parse({ method: "readFile", value: "/secret" }),
    ).toThrow();
    expect(await options.mcpApp.tools[1]!.handler({}, {})).toMatchObject({
      content: [{ text: "<unsafe>\u2028\u2029" }],
    });
  });
  it.each([[], ["one", "two"]])(
    "rejects invalid arguments %j",
    async (...args) => {
      await expect(runReaderApp(context, args)).rejects.toThrow("Expected one");
      expect(startMcpApp).not.toHaveBeenCalled();
    },
  );
  it("rejects a host without Bundle inspection", async () => {
    await expect(
      runReaderApp(
        { ...context, inspectBundle: undefined } as unknown as typeof context,
        ["pin"],
      ),
    ).rejects.toThrow("inspectBundle support");
  });
  it.each(["<!--ipab:reader-->", "<!--ipab:state-->"])(
    "rejects incomplete markers %s",
    async (template) => {
      get.mockResolvedValue({
        type: "file",
        cid: "html",
        content: new Response(template).body!,
      });
      await expect(runReaderApp(context, ["pin"])).rejects.toThrow(
        "markers are missing",
      );
      expect(inspect.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    },
  );
  it("rejects a directory frontend", async () => {
    get.mockResolvedValue({ type: "directory", cid: "html", entries: [] });
    await expect(runReaderApp(context, ["pin"])).rejects.toThrow("not a file");
  });
  it("propagates channel failures and aborts only owned work", async () => {
    vi.mocked(startMcpApp).mockRejectedValue(new Error("Channel failed"));
    await expect(runReaderApp(context, ["pin"])).rejects.toThrow(
      "Channel failed",
    );
    expect(inspect.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  });
});
