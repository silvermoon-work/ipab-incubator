import { describe, expect, it } from "vitest";
import { readerFixture } from "./fixture.js";
import { parsePage, record, string } from "../src/shared/model.js";

describe("actual Markdown Reader App CAR", { tags: ["release-e2e"] }, () => {
  it("resolves CAR content through the Daemon channel, preserves SSR and navigates Markdown without app HTTP ports", async () => {
    const fixture = await readerFixture();
    try {
      const response = await fixture.client.callTool({
        name: "session_ui_fetch",
        arguments: { sessionId: fixture.sessionId },
      });
      expect(response.isError).not.toBe(true);
      const html = string(
        record(response.structuredContent).html,
        4 * 1024 * 1024,
      );
      expect(html).toContain("First Bundle");
      expect(html).toContain('href="notes/detail.md"');
      expect(html).toContain(`ipfs://${fixture.other}`);
      expect(html).toContain("<table>");
      expect(html).toContain("reader-state");
      expect(html).not.toContain('src="/assets/');
      expect(html).toContain("<style>");
      async function navigate(reference: string, path: string) {
        const loaded = record(
          await fixture.request("load", { reference, path, fragment: "" }),
        );
        if (loaded.ok === false) return loaded;
        const token = string(loaded.token, 64);
        let text = "";
        while (text.length < Number(loaded.length))
          text += string(
            await fixture.request("chunk", { token, offset: text.length }),
            8000,
          );
        await fixture.request("release", token);
        return parsePage(JSON.parse(text));
      }
      expect(await navigate(fixture.content, "notes/detail.md")).toMatchObject({
        text: "# Relative Detail\n\n[Return to entry](../index.md)",
      });
      const other = await navigate(fixture.other, "");
      expect(other).toMatchObject({ path: "" });
      expect(record(other).files).toEqual(
        expect.arrayContaining(["entry.json", "README.md"]),
      );
      expect(await navigate(fixture.other, "README.md")).toMatchObject({
        text: "# Other Bundle\n\nThe other Markdown resource.",
      });
      expect(await navigate(fixture.content, "missing.md")).toMatchObject({
        ok: false,
        error: "Bundle file does not exist: missing.md",
      });
      const unauthorized = await fixture.client.callTool({
        name: "session_ui_call",
        arguments: {
          sessionId: fixture.sessionId,
          tool: "reader_request",
          arguments: { method: "readFile", value: "../secret" },
        },
      });
      expect(unauthorized.isError).toBe(true);
      await fixture.client.callTool({
        name: "session_close",
        arguments: { sessionId: fixture.sessionId },
      });
    } finally {
      await fixture.close();
    }
  }, 60_000);
});
