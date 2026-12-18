import type { ViewerBundleReader } from "@ipab/viewer-sdk";
import arenaSchema from "../schemas/design-arena.json" with { type: "json" };
import type {
  ArenaData,
  ArenaModel,
  ProposalDocument,
} from "../src/shared/model.js";

export function sampleArenaData(): ArenaData {
  return {
    version: 1,
    title: "Kernel API Design Arena",
    description: "Two-round blind evaluation of kernel API proposals.",
    createdAt: "2026-12-19T00:00:00Z",
    requirementsPath: "docs/requirements.md",
    dimensions: [
      { id: "transport", label: "Transport", maxScore: 10 },
      { id: "kernel", label: "Kernel ABI", maxScore: 10 },
    ],
    judges: [
      { id: "judge-1", label: "Judge One" },
      { id: "judge-2", label: "Judge Two" },
    ],
    rounds: [
      {
        id: "round-1",
        title: "Round 1: Independent",
        description: "First independent blind round.",
        candidates: [
          {
            blindId: "A",
            id: "alpha",
            label: "Model Alpha",
            docPath: "docs/r1-alpha.md",
            bytes: 2048,
            avgRank: 1.5,
            bordaScore: 3,
            maxBorda: 4,
            overallScore: 8.6,
            dimensionAverages: { transport: 8.8, kernel: 8.4 },
          },
          {
            blindId: "B",
            id: "beta",
            label: "Model Beta",
            docPath: "docs/r1-beta.md",
            bytes: 1536,
            avgRank: 1.5,
            bordaScore: 1,
            maxBorda: 4,
            overallScore: 7.4,
            dimensionAverages: { transport: 7.2, kernel: 7.6 },
          },
        ],
        rankings: [
          {
            judge: "judge-1",
            ranking: ["A", "B"],
            summary: "Alpha leads on transport clarity.",
            perDesign: {
              A: { rank: 1, strengths: "Clean IPC", weaknesses: "Verbose" },
              B: { rank: 2, strengths: "Compact", weaknesses: "Missing GC" },
            },
          },
          {
            judge: "judge-2",
            ranking: ["A", "B"],
            summary: "Alpha is stronger overall.",
            perDesign: {
              A: { rank: 1, strengths: "Strong types", weaknesses: "Strict" },
              B: { rank: 2, strengths: "Simple", weaknesses: "Weak CAS" },
            },
          },
        ],
        scores: [
          {
            judge: "judge-1",
            blindId: "A",
            overall: 8.8,
            scores: { transport: 9.0, kernel: 8.6 },
            comment: "Well balanced architecture.",
          },
          {
            judge: "judge-1",
            blindId: "B",
            overall: 7.2,
            scores: { transport: 7.0, kernel: 7.4 },
            comment: "Needs better GC.",
          },
          {
            judge: "judge-2",
            blindId: "A",
            overall: 8.4,
            scores: { transport: 8.6, kernel: 8.2 },
            comment: "Solid overall.",
          },
          {
            judge: "judge-2",
            blindId: "B",
            overall: 7.6,
            scores: { transport: 7.4, kernel: 7.8 },
            comment: "Reasonable baseline.",
          },
        ],
      },
      {
        id: "round-2",
        title: "Round 2: Evolution",
        description: "Second synthesis blind round.",
        candidates: [
          {
            blindId: "A",
            id: "alpha-v2",
            label: "v2: Model Alpha",
            docPath: "docs/r2-alpha.md",
            bytes: 4096,
            avgRank: 1.0,
            bordaScore: 4,
            maxBorda: 4,
            overallScore: 9.1,
            dimensionAverages: { transport: 9.2, kernel: 9.0 },
          },
          {
            blindId: "B",
            id: "anchor-alpha",
            label: "Anchor: R1 #1",
            isAnchor: true,
            docPath: "docs/r1-alpha.md",
            bytes: 2048,
            avgRank: 2.0,
            bordaScore: 2,
            maxBorda: 4,
            overallScore: 8.4,
            dimensionAverages: { transport: 8.5, kernel: 8.3 },
          },
        ],
        rankings: [
          {
            judge: "judge-1",
            ranking: ["A", "B"],
            summary: "v2 beats anchor cleanly.",
            perDesign: {
              A: { rank: 1, strengths: "Refined", weaknesses: "None major" },
              B: { rank: 2, strengths: "Proven", weaknesses: "Older" },
            },
          },
        ],
        scores: [
          {
            judge: "judge-1",
            blindId: "A",
            overall: 9.1,
            scores: { transport: 9.2, kernel: 9.0 },
            comment: "Clear evolution.",
          },
          {
            judge: "judge-1",
            blindId: "B",
            overall: 8.4,
            scores: { transport: 8.5, kernel: 8.3 },
            comment: "Still strong anchor.",
          },
        ],
      },
    ],
  };
}

export function sampleArenaModel(): ArenaModel {
  return {
    contentKey: "test-content-key",
    data: sampleArenaData(),
    availableDocs: [
      "docs/r1-alpha.md",
      "docs/r1-beta.md",
      "docs/r2-alpha.md",
      "docs/requirements.md",
    ],
  };
}

export function sampleProposalDoc(
  docPath = "docs/requirements.md",
): ProposalDocument {
  return {
    docPath,
    title:
      docPath === "docs/requirements.md"
        ? "Requirements Specification"
        : "Model Alpha",
    kind: docPath === "docs/requirements.md" ? "requirements" : "proposal",
    bytes: 64,
    content:
      "# Specification\n\n## Overview\n\nClean microkernel design.\n\n### Details\n\n#### Notes\n\nBody text.",
    candidates: [],
  };
}

export function makeMockBundleReader(
  files: Readonly<Record<string, Uint8Array | string>>,
): ViewerBundleReader {
  const encoded: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) {
    encoded[k] = typeof v === "string" ? new TextEncoder().encode(v) : v;
  }
  return {
    cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    typeCid: "bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
    manifest: {
      title: "Kernel API Design Arena",
      description: "Test arena bundle",
      entry: "arena.json",
      type: ".bundle-type.yaml",
    },
    type: arenaSchema,
    files: Object.keys(encoded),
    readFile(path: string) {
      const bytes = encoded[path];
      if (!bytes) {
        return Promise.reject(new Error(`File not found: ${path}`));
      }
      return Promise.resolve(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      );
    },
  };
}
