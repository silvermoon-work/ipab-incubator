import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createOrderCheckoutSampleDocument,
  exportSvg,
  updateStateLayout,
} from "../src/index.js";
import {
  OPEN_SDK_MAX_TOOL_RESULT_BYTES,
  renderSvgToPng,
  renderViewSnapshot,
} from "../src/export/png.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const snapshotMetaSchema = z.object({
  viewId: z.string(),
  viewKind: z.enum(["state", "sequence"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  appliedScale: z.number().positive(),
  downscaled: z.boolean(),
  viewBox: z.string(),
  includedElementIds: z.array(z.string()),
  pngBytes: z.number().int().positive(),
});

function readPngIhdrDimensions(png: Buffer): { width: number; height: number } {
  expect(png.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  };
}

describe(
  "Offline PNG snapshot rasterization (renderViewSnapshot)",
  { tags: ["unit"] },
  () => {
    it("identifies the rendered model without inventing unavailable host revisions", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const moved = updateStateLayout(doc, {
        viewId: "view-order-state",
        nodes: {
          "payment-decision": { x: 1500, y: 600 },
        },
      });
      const before = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
      });
      const after = await renderViewSnapshot(moved, {
        viewId: "view-order-state",
      });
      expect(before.structuredContent?.modelDigest).not.toEqual(
        after.structuredContent?.modelDigest,
      );
      expect(after.structuredContent).toMatchObject({
        documentId: doc.id,
        sessionId: null,
        revision: null,
        viewId: "view-order-state",
      });
      expect(after.structuredContent?.identitySource).toContain("unavailable");
    });
    it("renders a full State view to a valid non-blank PNG with real embedded font text", async () => {
      expect(typeof globalThis.document).toBe("undefined");

      const doc = createOrderCheckoutSampleDocument();
      const res = await renderViewSnapshot(doc, { viewId: "view-order-state" });

      expect(res.content).toHaveLength(2);
      const textBlock = res.content[0];
      const imageBlock = res.content[1];
      expect(textBlock?.type).toBe("text");
      expect(imageBlock?.type).toBe("image");
      if (imageBlock?.type !== "image") {
        throw new Error("Expected image content block");
      }
      expect(imageBlock.mimeType).toBe("image/png");

      const png = Buffer.from(imageBlock.data, "base64");
      const meta = snapshotMetaSchema.parse(res.structuredContent);
      const ihdr = readPngIhdrDimensions(png);

      expect(meta.viewId).toBe("view-order-state");
      expect(meta.viewKind).toBe("state");
      expect(meta.width).toBe(ihdr.width);
      expect(meta.height).toBe(ihdr.height);
      expect(meta.pngBytes).toBe(png.byteLength);
      expect(meta.downscaled).toBe(false);
      expect(meta.includedElementIds).toContain("pending");
      expect(png.byteLength).toBeGreaterThan(2000);
      expect(
        Buffer.byteLength(JSON.stringify(res), "utf8"),
      ).toBeLessThanOrEqual(OPEN_SDK_MAX_TOOL_RESULT_BYTES);

      // Verify embedded TTF text is actually rasterized (changing a label changes PNG bytes)
      const renamed = createOrderCheckoutSampleDocument();
      renamed.backbone.stateMachines[0]!.states.find(
        (s) => s.id === "pending",
      )!.name = "Awaiting Approval";
      const renamedRes = await renderViewSnapshot(renamed, {
        viewId: "view-order-state",
      });
      const renamedImage = renamedRes.content[1];
      if (renamedImage?.type !== "image") {
        throw new Error("Expected image content block");
      }
      expect(renamedImage.data).not.toBe(imageBlock.data);
    });

    it("renders a full Sequence view to a valid PNG", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const res = await renderViewSnapshot(doc, {
        viewId: "view-checkout-seq",
      });
      const imageBlock = res.content[1];
      if (imageBlock?.type !== "image") {
        throw new Error("Expected image content block");
      }

      const png = Buffer.from(imageBlock.data, "base64");
      const meta = snapshotMetaSchema.parse(res.structuredContent);
      const ihdr = readPngIhdrDimensions(png);

      expect(meta.viewId).toBe("view-checkout-seq");
      expect(meta.viewKind).toBe("sequence");
      expect(meta.width).toBe(ihdr.width);
      expect(meta.height).toBe(ihdr.height);
      expect(meta.includedElementIds).toContain("p-customer");
      expect(meta.includedElementIds).toContain("msg-authorize-payment");
      expect(png.byteLength).toBeGreaterThan(2000);
    });

    it("renders cropped elementIds subgraphs with tighter dimensions and semantic closure", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const fullState = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
        scale: 1,
        maxWidth: 2400,
      });
      const croppedState = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
        elementIds: ["payment-pending"],
        padding: 16,
        scale: 1,
        maxWidth: 2400,
      });

      const fullMeta = snapshotMetaSchema.parse(fullState.structuredContent);
      const cropMeta = snapshotMetaSchema.parse(croppedState.structuredContent);

      expect(cropMeta.width).toBeLessThan(fullMeta.width);
      expect(cropMeta.includedElementIds).toContain("processing");
      expect(cropMeta.includedElementIds).toContain("payment-pending");
      expect(cropMeta.includedElementIds).not.toContain("shipped");

      const cropText = croppedState.content[0];
      expect(cropText?.type === "text" && cropText.text).toContain("cropped");
    });

    it("supports low-level renderSvgToPng with original dimensions and custom background", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const svgRes = exportSvg(doc, {
        viewId: "view-order-state",
        elementIds: ["pending"],
      });
      const rendered = await renderSvgToPng(svgRes.svg, {
        background: "#f8fafc",
      });
      const ihdr = readPngIhdrDimensions(Buffer.from(rendered.png));
      expect(rendered.width).toBe(ihdr.width);
      expect(rendered.height).toBe(ihdr.height);
      expect(rendered.width).toBeGreaterThan(50);
    });

    it("enforces the 768 KiB Open SDK payload budget and auto-downscales when tight", async () => {
      const doc = createOrderCheckoutSampleDocument();

      // High scale + wide maxWidth still stays strictly under 768 KiB
      const highScale = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
        scale: 3,
        maxWidth: 2400,
      });
      expect(
        Buffer.byteLength(JSON.stringify(highScale), "utf8"),
      ).toBeLessThanOrEqual(OPEN_SDK_MAX_TOOL_RESULT_BYTES);

      const baseline = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
        scale: 1.5,
        maxWidth: 1400,
      });
      const baselineBytes = Buffer.byteLength(JSON.stringify(baseline), "utf8");
      const baselineMeta = snapshotMetaSchema.parse(baseline.structuredContent);

      // Force downscaling with a tight budget below baseline payload size
      const tightBudget = Math.max(8_000, Math.floor(baselineBytes * 0.55));
      const downscaled = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
        scale: 1.5,
        maxWidth: 1400,
        maxResultBytes: tightBudget,
      });
      const downscaledMeta = snapshotMetaSchema.parse(
        downscaled.structuredContent,
      );
      expect(downscaledMeta.downscaled).toBe(true);
      expect(downscaledMeta.width).toBeLessThan(baselineMeta.width);
      expect(downscaledMeta.appliedScale).toBeLessThan(
        baselineMeta.appliedScale,
      );
      const downscaledText = downscaled.content[0];
      expect(downscaledText?.type === "text" && downscaledText.text).toContain(
        "downscaled",
      );

      // Even if budget is impossibly small, loop terminates cleanly after max attempts
      const minimal = await renderViewSnapshot(doc, {
        viewId: "view-order-state",
        scale: 0.5,
        maxWidth: 400,
        maxResultBytes: 100,
      });
      const minimalMeta = snapshotMetaSchema.parse(minimal.structuredContent);
      expect(minimalMeta.downscaled).toBe(true);
      expect(minimalMeta.width).toBeGreaterThan(0);
    });

    it("rejects unknown viewId and unknown elementIds", async () => {
      const doc = createOrderCheckoutSampleDocument();
      await expect(
        renderViewSnapshot(doc, { viewId: "non-existent-view" }),
      ).rejects.toThrow(/not found/);
      await expect(
        renderViewSnapshot(doc, {
          viewId: "view-order-state",
          elementIds: ["no-such-element"],
        }),
      ).rejects.toThrow(/Unknown elementId/);
    });
  },
);
