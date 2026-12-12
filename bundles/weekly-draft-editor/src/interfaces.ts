import { defineMcpApp } from "@ipab/open-sdk/mcp-apps";
import { z } from "zod";
import { draftSchema } from "./model.js";
import { renderEditor } from "./page.js";

export const DRAFT_VIEW_URI = "ui://ipab-weekly-draft/editor";
const empty = z.object({}).strict();
export const draftMcpApp = defineMcpApp({
  serverInfo: { name: "ipab-weekly-draft", version: "1.0.0" },
  views: [
    {
      name: "editor",
      resourceUri: DRAFT_VIEW_URI,
      description: "Weekly Draft Studio shared writing workspace",
      prefersBorder: true,
      async renderHtml(session, { readAppAsset, signal }) {
        if (!readAppAsset) throw new Error("App asset reader is required.");
        const script = new TextDecoder("utf-8", { fatal: true }).decode(
          await readAppAsset(
            "resources/mcp/draft.js",
            signal ? { signal } : {},
          ),
        );
        return renderEditor(session.bundle.cid, script);
      },
    },
  ],
  tools: [
    "read_draft",
    "validate_submission",
    "prepare_contribution",
    "update_draft",
  ].map((name) => ({
    name,
    description:
      name === "prepare_contribution"
        ? "Prepare WORKING draft fields only. For delivery, checkpoint and reopen that exact saved CID first. Does not upload or publish."
        : name === "update_draft"
          ? "Replace fields using the hash from read_draft. Attachments are read-only; stale hashes fail."
          : `Read the shared draft: ${name}.`,
    inputSchema:
      name === "update_draft"
        ? z
            .object({ expectedModelHash: z.string(), draft: draftSchema })
            .strict()
        : empty,
    visibility: ["model", "app"],
    ...(name === "read_draft" ? { viewUri: DRAFT_VIEW_URI } : {}),
    annotations: {
      readOnlyHint: name !== "update_draft",
      destructiveHint: false,
      openWorldHint: false,
    },
    async handler(input, { session, signal }) {
      const result = await session.invoke(name, input, signal);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result as Record<string, unknown>,
      };
    },
  })),
  lifecycleTools: { exposeWriteLifecycle: true },
  resources(server, session) {
    const uri = `ipab://bundle/${session.bundle.cid}/draft`;
    server.registerResource(
      "draft",
      uri,
      {
        mimeType: "application/json",
        description: "Current shared draft, not necessarily checkpointed.",
      },
      async () => ({
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(await session.invoke("read_draft", {})),
          },
        ],
      }),
    );
  },
});
