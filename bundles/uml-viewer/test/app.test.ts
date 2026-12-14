import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createOrderCheckoutSampleDocument } from "@ipab/uml-core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpFixture } from "../../../test/mcp-fixture.js";
import { UML_VIEWER_URI, supportedTypes, umlViewer } from "../src/app.js";

describe("UML Viewer CAR & Daemon E2E", { tags: ["release-e2e"] }, () => {
  it("packages multi-file offline resources/mcp assets, matches exact Type CID, and opens order-checkout read-only via Daemon", async () => {
    const mcpDir = fileURLToPath(
      new URL("../dist/prepared-app/resources/mcp", import.meta.url),
    );
    const indexHtml = await readFile(join(mcpDir, "index.html"), "utf8");
    const assetFiles = await readdir(join(mcpDir, "assets"));
    const jsAssets = assetFiles.filter((f) => f.endsWith(".js"));
    const cssAssets = assetFiles.filter((f) => f.endsWith(".css"));

    expect(jsAssets.length).toBeGreaterThanOrEqual(1);
    expect(cssAssets.length).toBeGreaterThanOrEqual(1);
    expect(indexHtml).toContain("./assets/");
    expect(indexHtml).not.toMatch(/https?:\/\//i);
    expect(indexHtml).not.toMatch(/(?:src|href)="\/assets\//);

    const expectedTypeCid = (await supportedTypes(umlViewer))[0]!.typeCid;

    const cli = join(
      dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
      "dist",
      "main.js",
    );
    const work = await mcpFixture(cli);
    try {
      // Build a self-contained order-checkout content bundle inside the test workdir
      const sampleDir = join(work.root, "sample");
      await mkdir(sampleDir, { recursive: true });
      await copyFile(
        fileURLToPath(new URL("../schemas/uml-studio.json", import.meta.url)),
        join(sampleDir, ".bundle-type.yaml"),
      );
      await writeFile(
        join(sampleDir, ".bundle.yaml"),
        "title: Order Checkout System\ndescription: Test sample\nentry: diagram.json\ntype: .bundle-type.yaml\n",
      );
      await writeFile(
        join(sampleDir, "diagram.json"),
        `${JSON.stringify(createOrderCheckoutSampleDocument(), null, 2)}\n`,
      );

      const sampleCar = join(work.root, "order-checkout.car");
      const builtSample = z
        .object({ schemaCid: z.string() })
        .parse(
          await work.command([
            "bundle",
            "build",
            sampleDir,
            "--output",
            sampleCar,
            "--no-import",
          ]),
        );
      expect(builtSample.schemaCid).toBe(expectedTypeCid);

      const importedCid = z
        .object({ cid: z.string() })
        .parse(await work.command(["bundle", "import", sampleCar])).cid;

      const appCar = fileURLToPath(new URL("../dist/app.car", import.meta.url));
      const started = await work.client.callTool({
        name: "session_exec",
        arguments: {
          app: appCar,
          argv: [importedCid],
          openBrowser: false,
        },
      });
      expect(started.isError, JSON.stringify(started)).not.toBe(true);
      const { sessionId } = z
        .object({ sessionId: z.string(), webUrl: z.null() })
        .parse(started.structuredContent);

      // Verify Daemon-hosted multi-file UI is reachable
      const viewed = await work.client.callTool({
        name: "session_view",
        arguments: { sessionId, viewUri: UML_VIEWER_URI },
      });
      expect(viewed.isError, JSON.stringify(viewed)).not.toBe(true);

      const { webUrl } = z
        .object({ webUrl: z.string().url() })
        .parse(await work.command(["session", "view", sessionId, "--no-open"]));
      const hostRes = await fetch(webUrl);
      expect(hostRes.status).toBe(200);
      expect(await hostRes.text()).toContain("iframe");

      const resource = await work.client.callTool({
        name: "session_ui_read_resource",
        arguments: { sessionId, uri: UML_VIEWER_URI },
      });
      expect(resource.isError, JSON.stringify(resource)).not.toBe(true);
      const resContent = z
        .object({
          contents: z.array(
            z.object({
              text: z.string(),
              mimeType: z.string(),
              _meta: z
                .object({ ui: z.object({ assetEntry: z.string() }) })
                .optional(),
            }),
          ),
        })
        .parse(resource.structuredContent).contents[0]!;
      expect(resContent.mimeType).toBe("text/html;profile=mcp-app");
      expect(resContent._meta?.ui.assetEntry).toBe("resources/mcp/index.html");
      expect(resContent.text).toContain("./assets/");

      // Call read-only queries over real zero-port ipab.mcp
      const summary = await work.client.callTool({
        name: "session_call",
        arguments: {
          sessionId,
          tool: "get_document_summary",
          arguments: {},
        },
      });
      expect(summary.isError, JSON.stringify(summary)).not.toBe(true);
      expect(summary.structuredContent).toMatchObject({
        id: "doc-order-checkout",
        counts: { entities: 5, events: 5, views: 2 },
      });

      const mermaid = await work.client.callTool({
        name: "session_call",
        arguments: {
          sessionId,
          tool: "export_mermaid",
          arguments: { viewId: "view-order-state" },
        },
      });
      expect(mermaid.isError, JSON.stringify(mermaid)).not.toBe(true);

      // Verify standalone bundled app.cjs renders real offline PNG without node_modules
      const snapshot = await work.client.callTool({
        name: "session_call",
        arguments: {
          sessionId,
          tool: "render_view_snapshot",
          arguments: { viewId: "view-order-state", scale: 1 },
        },
      });
      expect(snapshot.isError, JSON.stringify(snapshot)).not.toBe(true);
      expect(snapshot.structuredContent).toMatchObject({
        viewId: "view-order-state",
        viewKind: "state",
      });
      const snapshotContent = snapshot.content as Array<{
        type: string;
        mimeType?: string;
        data?: string;
      }>;
      const snapshotImg = snapshotContent.find((c) => c.type === "image");
      expect(snapshotImg?.mimeType).toBe("image/png");
      expect(
        Buffer.from(snapshotImg?.data ?? "", "base64")
          .subarray(0, 8)
          .equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          ),
      ).toBe(true);

      // Confirm write tools do not exist on viewer
      const saveAttempt = await work.client.callTool({
        name: "session_ui_call",
        arguments: { sessionId, tool: "save", arguments: {} },
      });
      expect(saveAttempt.isError).toBe(true);

      // Close returns original immutable input CID
      const closed = await work.client.callTool({
        name: "session_ui_call",
        arguments: { sessionId, tool: "close", arguments: {} },
      });
      expect(closed.isError, JSON.stringify(closed)).not.toBe(true);
      expect(closed.structuredContent).toMatchObject({
        status: "closed",
        bundleCid: importedCid,
      });
    } finally {
      await work.close();
    }
  }, 90_000);
});
