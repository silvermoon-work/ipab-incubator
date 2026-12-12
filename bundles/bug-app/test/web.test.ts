import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CHUNK_SIZE } from "../src/model.js";
import { bugMethods, bugMcpApp, escapeHtml, renderBug } from "../src/web.js";
import { sessionFixture } from "./fixtures.js";

describe("Bug browser methods", { tags: ["unit"] }, () => {
  it("uploads chunked video, reads only referenced media and saves a final Bundle", async () => {
    const { session, submitted } = await sessionFixture();
    const methods = bugMethods(session);
    const call = async (name: keyof typeof methods, input: unknown) => {
      const result = await methods[name](input);
      const parsed = z
        .object({
          ok: z.boolean(),
          value: z.unknown().optional(),
          error: z.string().optional(),
        })
        .parse(result);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    };
    expect(renderBug(session.model.bug.title, session.bundle.cid)).toContain(
      "Example: a draft",
    );
    expect(await call("read_bug", null)).toMatchObject({ revision: 0 });
    const previous = session.model.bug;
    const begin = {
      previous,
      section: 0,
      media: { contentType: "video/mp4", alt: "Recording" },
      size: CHUNK_SIZE + 1,
    };
    const { id } = z
      .object({ id: z.string() })
      .parse(await call("upload_start", begin));
    await expect(call("upload_start", begin)).rejects.toThrow("progress");
    await expect(call("upload_finish", id)).rejects.toThrow("incomplete");
    await expect(
      call("upload_chunk", { id, offset: 1, data: "eA==" }),
    ).rejects.toThrow("out of order");
    await expect(
      call("upload_chunk", { id, offset: 0, data: "" }),
    ).rejects.toThrow("empty");
    await call("upload_chunk", {
      id,
      offset: 0,
      data: Buffer.alloc(CHUNK_SIZE, 1).toString("base64"),
    });
    await call("upload_chunk", { id, offset: CHUNK_SIZE, data: "Ag==" });
    await expect(
      call("upload_chunk", { id, offset: CHUNK_SIZE + 1, data: "eA==" }),
    ).rejects.toThrow("exceeds");
    await call("upload_finish", id);
    const path = session.model.bug.reproSteps[0]!.media[0]!.path;
    expect(await call("read_media", { path, offset: CHUNK_SIZE })).toEqual({
      data: "Ag==",
      size: CHUNK_SIZE + 1,
    });
    await expect(call("read_media", { path, offset: 1 })).rejects.toThrow(
      "offset",
    );
    await expect(
      call("read_media", { path, offset: CHUNK_SIZE * 2 }),
    ).rejects.toThrow("offset");
    await expect(
      call("read_media", { path: "media/other.mp4", offset: 0 }),
    ).rejects.toThrow("not referenced");
    const current = session.model.bug;
    await call("update_bug", {
      previous: current,
      bug: { ...current, title: "Updated" },
    });
    expect(await call("checkpoint", null)).toMatchObject({ revision: 2 });
    await call("finish", null);
    expect(submitted).toHaveLength(1);
  });
  it("bounds and cancels staged uploads and rejects expired or invalid requests with explicit errors", async () => {
    const { session } = await sessionFixture();
    const methods = bugMethods(session);
    const call = (name: keyof typeof methods, input: unknown) =>
      methods[name](input);
    const begin = {
      previous: session.model.bug,
      section: 0,
      media: { contentType: "image/png", alt: "Screenshot" },
      size: 1,
    };
    const start = z
      .object({ value: z.object({ id: z.string() }) })
      .parse(await call("upload_start", begin));
    expect(await call("upload_cancel", start.value.id)).toMatchObject({
      ok: true,
    });
    expect(await call("upload_finish", start.value.id)).toMatchObject({
      ok: false,
      error: expect.stringContaining("expired") as unknown,
    });
    const second = z
      .object({ value: z.object({ id: z.string() }) })
      .parse(await call("upload_start", begin));
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_001);
    expect(
      await call("upload_chunk", {
        id: second.value.id,
        offset: 0,
        data: "eA==",
      }),
    ).toMatchObject({ ok: false });
    now.mockRestore();
    expect(await call("upload_start", { ...begin, size: 0 })).toMatchObject({
      ok: false,
    });
    expect(await call("update_bug", { broken: true })).toMatchObject({
      ok: false,
    });
    expect(await call("cancel", null)).toMatchObject({ ok: true });
    const failure = vi
      .spyOn(session, "checkpoint")
      .mockRejectedValueOnce("non-Error");
    await expect(call("checkpoint", null)).rejects.toBe("non-Error");
    failure.mockRestore();
  });
  it("escapes report-controlled HTML without losing layout and accessibility landmarks", () => {
    expect(escapeHtml(`<"'&>`)).toBe("&lt;&quot;&#39;&amp;&gt;");
    const html = renderBug("<script>bad</script>", "<cid>");
    expect(html).not.toContain("<script>bad");
    expect(html).toContain('role="status"');
    expect(html).toContain('id="expected"');
    expect(html).toContain('id="actual"');
    expect(html).toContain("&lt;cid&gt;");
  });
  it("embeds offline assets and binds editor tools to the MCP view", async () => {
    const { session } = await sessionFixture();
    const definition = bugMcpApp(session);
    const view = definition.views[0]!;
    await expect(view.renderHtml(session, {})).rejects.toThrow("asset reader");
    const html = await view.renderHtml(session, {
      readAppAsset: (path) =>
        Promise.resolve(
          new TextEncoder().encode(
            path.endsWith(".js")
              ? 'console.log("</script>")'
              : 'body{content:"</style>"}',
          ),
        ),
    });
    expect(html).not.toContain('src="bug.js"');
    expect(html).not.toContain('href="bug.css"');
    expect(html).toContain("<\\/script>");
    expect(html).toContain("<\\/style>");
    const show = definition.tools.find((tool) => tool.name === "show_bug")!;
    expect(show.viewUri).toBe(view.resourceUri);
    expect(JSON.stringify(await show.handler({}, { session }))).toContain(
      "Example: a draft",
    );
    const state = definition.tools.find(
      (tool) => tool.name === "session_state",
    )!;
    const snapshot = await state.handler({}, { session });
    expect(snapshot.structuredContent).toMatchObject({
      bundleCid: session.bundle.cid,
      revision: 0,
      status: "open",
    });
    expect(snapshot.structuredContent).not.toHaveProperty("media");
    expect(snapshot.structuredContent).not.toHaveProperty("model");
    const read = definition.tools.find((tool) => tool.name === "read_bug")!;
    expect(await read.handler({ value: null }, { session })).toMatchObject({
      structuredContent: { ok: true, value: { revision: 0 } },
    });
    const update = definition.tools.find((tool) => tool.name === "update_bug")!;
    expect(
      await update.handler(
        { value: {} },
        {
          session,
          signal: new AbortController().signal,
        },
      ),
    ).toMatchObject({ isError: true });
    await session.close();
  });
});
