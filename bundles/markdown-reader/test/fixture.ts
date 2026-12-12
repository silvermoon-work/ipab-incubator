import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { record, string } from "../src/shared/model.js";

export async function readerFixture() {
  const cli = join(
    dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
    "dist",
    "main.js",
  );
  const fixture = await mcpFixture(cli);
  try {
    async function bundle(
      name: string,
      entry: string,
      contentType: string,
      files: Record<string, string>,
    ) {
      const folder = join(fixture.root, name);
      await mkdir(folder);
      for (const [path, text] of Object.entries({
        ".bundle.yaml": JSON.stringify({
          title: name,
          entry,
          type: ".bundle-type.yaml",
        }),
        ".bundle-type.yaml": JSON.stringify({ contentType }),
        ...files,
      })) {
        const target = join(folder, ...path.split("/"));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, text);
      }
      return string(
        record(
          await fixture.command([
            "bundle",
            "build",
            folder,
            "--output",
            join(fixture.root, `${name}.car`),
          ]),
        ).cid,
        256,
      );
    }
    const other = await bundle("other", "entry.json", "application/json", {
      "entry.json": "{}",
      "README.md": "# Other Bundle\n\nThe other Markdown resource.",
    });
    const content = await bundle("first", "index.md", "text/markdown", {
      "index.md": `# First Bundle\n\n[Relative detail](notes/detail.md)\n\n[Other Bundle](ipfs://${other})\n\n[Other Markdown](ipfs://${other}/README.md)\n\n[Missing](missing.md)\n\n| Check | Value |\n|---|---|\n| render | yes |`,
      "notes/detail.md": "# Relative Detail\n\n[Return to entry](../index.md)",
    });
    const launched = await fixture.client.callTool({
      name: "session_exec",
      arguments: {
        app: fileURLToPath(new URL("../dist/app.car", import.meta.url)),
        argv: [content],
        openBrowser: false,
      },
    });
    if (launched.isError) throw new Error(JSON.stringify(launched));
    const sessionId = string(record(launched.structuredContent).sessionId, 256);
    return {
      ...fixture,
      content,
      other,
      sessionId,
      async request(method: string, value: unknown): Promise<unknown> {
        const response = await fixture.client.callTool({
          name: "session_ui_call",
          arguments: {
            sessionId,
            tool: "reader_request",
            arguments: { method, value },
          },
        });
        if (response.isError) throw new Error(JSON.stringify(response));
        return record(response.structuredContent).value;
      },
    };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}
