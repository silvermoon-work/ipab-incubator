import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createOrderCheckoutSampleDocument,
  exportSvg,
  updateStateLayout,
} from "../src/index.js";
import {
  OPEN_SDK_MAX_TOOL_RESULT_BYTES,
  PREVIEW_THUMBNAIL_MAX_BYTES,
  renderDocumentPreviewSnapshots,
  renderDocumentPreviewThumbnail,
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

describe(
  "Bundle Preview thumbnail rasterization (renderDocumentPreviewThumbnail)",
  { tags: ["unit"] },
  () => {
    it("renders the primary view within 960x640 and 512 KiB and supports explicit sequence viewId", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const primary = await renderDocumentPreviewThumbnail(doc);
      expect(primary).not.toBeNull();
      const ihdr = readPngIhdrDimensions(Buffer.from(primary!.png));
      expect(primary!.viewId).toBe("view-order-state");
      expect(primary!.viewKind).toBe("state");
      expect(primary!.width).toBe(ihdr.width);
      expect(primary!.height).toBe(ihdr.height);
      expect(primary!.width).toBeLessThanOrEqual(960);
      expect(primary!.height).toBeLessThanOrEqual(640);
      expect(primary!.png.byteLength).toBeLessThanOrEqual(
        PREVIEW_THUMBNAIL_MAX_BYTES,
      );
      expect(primary!.alt).toContain("Order Lifecycle");
      expect(primary!.alt).toContain("+1 more view");
      expect(primary!.downscaled).toBe(false);

      const seq = await renderDocumentPreviewThumbnail(doc, {
        viewId: "view-checkout-seq",
      });
      expect(seq).not.toBeNull();
      expect(seq!.viewKind).toBe("sequence");
      expect(seq!.width).toBeLessThanOrEqual(960);
      expect(seq!.height).toBeLessThanOrEqual(640);
    });

    it("returns null for 0-view documents and falls back to the first non-empty view", async () => {
      const emptyDoc = createOrderCheckoutSampleDocument();
      emptyDoc.views = [];
      expect(await renderDocumentPreviewThumbnail(emptyDoc)).toBeNull();
      await expect(
        renderDocumentPreviewThumbnail(emptyDoc, { viewId: "missing" }),
      ).rejects.toThrow(/not found/);

      const fallbackDoc = createOrderCheckoutSampleDocument();
      fallbackDoc.backbone.stateMachines.push({
        id: "empty-sm",
        name: "Empty SM",
        states: [],
        transitions: [],
      });
      fallbackDoc.views.unshift({
        id: "view-empty",
        kind: "state",
        title: "Empty First View",
        stateMachineId: "empty-sm",
        layout: { direction: "RIGHT", nodes: {}, edges: {} },
      });
      const rendered = await renderDocumentPreviewThumbnail(fallbackDoc);
      expect(rendered).not.toBeNull();
      expect(rendered!.viewId).toBe("view-order-state");
      expect(rendered!.alt).toContain("+2 more views");
    });

    it("auto-downscales under tight maxBytes, truncates long alt text, and rejects impossible budgets", async () => {
      const doc = createOrderCheckoutSampleDocument();
      doc.views[0]!.title = "Very Long Diagram Title ".repeat(15);
      const baseline = await renderDocumentPreviewThumbnail(doc);
      expect(baseline).not.toBeNull();
      expect(baseline!.alt.length).toBeLessThanOrEqual(256);
      expect(baseline!.alt.endsWith("...")).toBe(true);

      const tight = await renderDocumentPreviewThumbnail(doc, {
        maxBytes: Math.max(4_000, Math.floor(baseline!.png.byteLength * 0.6)),
      });
      expect(tight).not.toBeNull();
      expect(tight!.downscaled).toBe(true);
      expect(tight!.width).toBeLessThan(baseline!.width);

      await expect(
        renderDocumentPreviewThumbnail(doc, { maxBytes: 100 }),
      ).rejects.toThrow(/exceeds maximum size/);
      await expect(
        renderDocumentPreviewThumbnail(doc, { viewId: "unknown-view" }),
      ).rejects.toThrow(/not found/);
    });

    it("renders ordered multi-view SVG snapshots, deduplicates IDs, handles empty docs, and falls back to PNG when SVG exceeds budget", async () => {
      const doc = createOrderCheckoutSampleDocument();
      const snapshots = await renderDocumentPreviewSnapshots(doc);
      expect(snapshots).toHaveLength(2);
      expect(snapshots[0]).toMatchObject({
        id: "view-order-state",
        viewId: "view-order-state",
        viewKind: "state",
        extension: "svg",
        mimeType: "image/svg+xml",
      });
      expect(snapshots[1]).toMatchObject({
        id: "view-checkout-seq",
        viewId: "view-checkout-seq",
        viewKind: "sequence",
        extension: "svg",
        mimeType: "image/svg+xml",
      });
      expect(new TextDecoder().decode(snapshots[0]!.bytes)).toContain("<svg");

      // Empty 0-view document returns []
      const emptyDoc = createOrderCheckoutSampleDocument();
      emptyDoc.views = [];
      expect(await renderDocumentPreviewSnapshots(emptyDoc)).toEqual([]);

      // Normalizes non-conforming and colliding view IDs
      const messyDoc = createOrderCheckoutSampleDocument();
      messyDoc.views[0]!.id = "!!!";
      messyDoc.views[1]!.id = "View-1";
      const normalized = await renderDocumentPreviewSnapshots(messyDoc);
      expect(normalized.map((s) => s.id)).toEqual(["view-1", "view-1-2"]);

      // Falls back to raster PNG when SVG exceeds tight maxSvgBytes
      const rasterFallback = await renderDocumentPreviewSnapshots(doc, {
        maxSnapshots: 1,
        maxSvgBytes: 64,
        background: "#ffffff",
      });
      expect(rasterFallback).toHaveLength(1);
      expect(rasterFallback[0]!.extension).toBe("png");
      expect(rasterFallback[0]!.mimeType).toBe("image/png");
      const ihdr = readPngIhdrDimensions(Buffer.from(rasterFallback[0]!.bytes));
      expect(rasterFallback[0]!.width).toBe(ihdr.width);
      expect(rasterFallback[0]!.height).toBe(ihdr.height);
    });
  },
);
