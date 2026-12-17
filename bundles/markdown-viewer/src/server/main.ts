import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { getAppContext, type IpabAppContext } from "@ipab/app-sdk";
import { defineMcpApp, startMcpApp } from "@ipab/mcp-apps-sdk";
import { z } from "zod";
import { Viewer } from "../shared/Viewer.js";
import { targetFromReference } from "../shared/model.js";
import {
  loadPage,
  viewerMethods,
  readText,
  serializePage,
  type ViewerContext,
} from "./viewer.js";

export async function runViewerApp(
  context: ViewerContext & IpabAppContext,
  argv: readonly string[],
  runner: typeof startMcpApp = startMcpApp,
): Promise<void> {
  const args = argv.filter((arg) => arg !== "--no-open");
  if (args.length !== 1)
    throw new Error(
      "Expected one CID, packaged builtin, Swarm IPAB or IPFS Bundle reference",
    );
  if (typeof context.inspectBundle !== "function")
    throw new Error(
      "This viewer requires a CLI with App context.inspectBundle support; upgrade the CLI",
    );
  const controller = new AbortController();
  try {
    const initialPage = await loadPage(
      context,
      targetFromReference(args[0]!),
      controller.signal,
    );
    const node = await context.get(context.appCid, "resources/web/index.html", {
      signal: controller.signal,
    });
    if (node.type !== "file") throw new Error("Viewer frontend is not a file");
    const template = await readText(
      node.content,
      controller.signal,
      4 * 1024 * 1024,
    );
    if (
      !template.includes("<!--ipab:viewer-->") ||
      !template.includes("<!--ipab:state-->")
    )
      throw new Error("Viewer frontend markers are missing");
    const serialized = serializePage(initialPage)
      .replace(/</gu, "\\u003c")
      .replace(/\u2028/gu, "\\u2028")
      .replace(/\u2029/gu, "\\u2029");
    const methods = viewerMethods(context, console.error);
    const running = await runner({
      context,
      signal: controller.signal,
      mcpApp: defineMcpApp({
        serverInfo: { name: "ipab-markdown-viewer", version: "0.0.0" },
        views: [
          {
            resourceUri: "ui://ipab-markdown-viewer/viewer",
            name: "Markdown Viewer",
            renderHtml: () =>
              template
                .replace("<!--ipab:viewer-->", () =>
                  renderToString(createElement(Viewer, { initialPage })),
                )
                .replace(
                  "<!--ipab:state-->",
                  () =>
                    `<script id="viewer-state" type="application/json">${serialized}</script>`,
                ),
          },
        ],
        tools: [
          {
            name: "viewer_request",
            description:
              "Read a Markdown Bundle using bounded navigation snapshots.",
            visibility: ["app"],
            viewUri: "ui://ipab-markdown-viewer/viewer",
            inputSchema: z
              .object({
                method: z.enum(["load", "chunk", "release"]),
                value: z.unknown(),
              })
              .strict(),
            handler: async (input, call) => {
              const { method, value } = z
                .object({
                  method: z.enum(["load", "chunk", "release"]),
                  value: z.unknown(),
                })
                .parse(input);
              const result = await methods[method].invoke(value, {
                signal: call.signal ?? controller.signal,
              });
              return { content: [], structuredContent: { value: result } };
            },
          },
          {
            name: "show_viewer",
            description: "Display this read-only Markdown Bundle.",
            inputSchema: z.object({}).strict(),
            viewUri: "ui://ipab-markdown-viewer/viewer",
            handler: () => ({
              content: [{ type: "text", text: initialPage.title }],
            }),
          },
        ],
      }),
    });
    await running.closed;
  } finally {
    controller.abort();
  }
}

/* c8 ignore start */
if (typeof ipab !== "undefined") {
  void runViewerApp(
    getAppContext() as IpabAppContext & ViewerContext,
    process.argv.slice(2),
  ).catch((cause: unknown) => {
    console.error(cause);
    process.exitCode = 1;
  });
}
/* c8 ignore stop */
