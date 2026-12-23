import type { BundleType } from "@ipab/bundle";
import {
  defineViewer,
  type CallToolResult,
  type SchemaParser,
  type ViewerCodec,
  type ViewerQuery,
} from "@ipab/viewer-sdk";
import { z } from "zod";
import arenaSchema from "../../schemas/design-arena.json" with { type: "json" };
import {
  findRound,
  getJudgeLabel,
  isArenaModel,
  sortCandidates,
  type ArenaModel,
  type ArenaRound,
} from "../shared/model.js";
import { getProposalDocument, loadArenaBundle } from "./load.js";

export { supportedTypes } from "@ipab/viewer-sdk";

const IPAB_HOST_MARKER_PATTERN = /^--ipab-[a-z0-9][a-z0-9-]*(?:=.*)?$/;

export function stripIpabHostMarkers(argv: readonly string[]): string[] {
  return argv.filter((arg) => !IPAB_HOST_MARKER_PATTERN.test(arg));
}

export const ARENA_VIEWER_URI = "ui://ipab-design-arena-viewer/viewer" as const;
export const ARENA_VIEWER_ENTRY = "resources/mcp/index.html" as const;

export const arenaBundleType: BundleType = arenaSchema;

export const arenaModelParser: SchemaParser<ArenaModel> = {
  parse(value) {
    if (!isArenaModel(value)) {
      throw new Error("Invalid design arena viewer payload.");
    }
    return value;
  },
};

export const arenaCodec: ViewerCodec<ArenaModel> = {
  type: arenaBundleType,
  load: (bundle, ctx) => loadArenaBundle(bundle, ctx),
};

const emptyInputSchema = z.object({}).strict();

const roundInputSchema = z
  .object({
    roundId: z.string().min(1).max(64),
  })
  .strict();

const readProposalInputSchema = z
  .object({
    docPath: z.string().min(1).max(512),
  })
  .strict();

const compareProposalsInputSchema = z
  .object({
    roundId: z.string().min(1).max(64),
    blindIds: z.array(z.string().min(1).max(32)).min(2).max(5),
  })
  .strict();

function requireRound(model: ArenaModel, roundId: string): ArenaRound {
  const round = findRound(model.data, roundId);
  if (!round) {
    throw new Error(`Arena round not found: ${roundId}`);
  }
  return round;
}

export const getArenaOverviewQuery: ViewerQuery<
  ArenaModel,
  Record<string, never>
> = {
  description:
    "Return arena metadata, evaluation dimensions, judges, requirements path, and summary leaderboards across all rounds.",
  input: emptyInputSchema,
  viewUri: ARENA_VIEWER_URI,
  execute(model): CallToolResult {
    const { data } = model;
    const roundSummaries = data.rounds.map((round) => {
      const sorted = sortCandidates(round.candidates);
      const winner = sorted[0];
      return {
        id: round.id,
        title: round.title,
        description: round.description,
        candidateCount: round.candidates.length,
        rankingCount: round.rankings.length,
        scoreCount: round.scores.length,
        winner: winner
          ? {
              blindId: winner.blindId,
              id: winner.id,
              label: winner.label,
              avgRank: winner.avgRank,
              bordaScore: winner.bordaScore,
              maxBorda: winner.maxBorda,
              overallScore: winner.overallScore,
            }
          : null,
        leaderboard: sorted.map((c, index) => ({
          position: index + 1,
          blindId: c.blindId,
          id: c.id,
          label: c.label,
          ...(c.isAnchor !== undefined ? { isAnchor: c.isAnchor } : {}),
          avgRank: c.avgRank,
          bordaScore: c.bordaScore,
          maxBorda: c.maxBorda,
          overallScore: c.overallScore,
          docPath: c.docPath,
        })),
      };
    });

    const lines = [
      `Design Arena: ${data.title}`,
      ...(data.description ? [`Description: ${data.description}`] : []),
      `Requirements: ${data.requirementsPath}`,
      `Judges (${String(data.judges.length)}): ${data.judges.map((j) => j.label).join(", ")}`,
      `Dimensions (${String(data.dimensions.length)}): ${data.dimensions.map((d) => `${d.label} (/${String(d.maxScore)})`).join(", ")}`,
      ...roundSummaries.map((r) => {
        const leader = r.winner
          ? `${r.winner.blindId} ${r.winner.label} (avgRank ${r.winner.avgRank.toFixed(2)}, overall ${r.winner.overallScore.toFixed(2)})`
          : "N/A";
        return `- ${r.id} [${r.title}]: #1 ${leader}`;
      }),
    ];

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        title: data.title,
        description: data.description,
        createdAt: data.createdAt,
        requirementsPath: data.requirementsPath,
        dimensions: data.dimensions,
        judges: data.judges,
        availableDocs: model.availableDocs,
        rounds: roundSummaries,
      },
    };
  },
};

export const getRoundDetailsQuery: ViewerQuery<
  ArenaModel,
  { readonly roundId: string }
> = {
  description:
    "Return full leaderboard, per-judge rankings, isolated scores, and critiques for a specific evaluation round.",
  input: roundInputSchema,
  viewUri: ARENA_VIEWER_URI,
  execute(model, input): CallToolResult {
    const round = requireRound(model, input.roundId);
    const sorted = sortCandidates(round.candidates);

    const lines = [
      `Round: ${round.title} (${round.id})`,
      round.description,
      "",
      "Leaderboard:",
      ...sorted.map(
        (c, idx) =>
          `${String(idx + 1)}. [${c.blindId}] ${c.label}${c.isAnchor ? " (Anchor)" : ""} — Avg Rank ${c.avgRank.toFixed(2)}, Borda ${String(c.bordaScore)}/${String(c.maxBorda)}, Overall ${c.overallScore.toFixed(2)}`,
      ),
    ];

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        id: round.id,
        title: round.title,
        description: round.description,
        dimensions: model.data.dimensions,
        judges: model.data.judges,
        candidates: sorted,
        rankings: round.rankings,
        scores: round.scores,
      },
    };
  },
};

export const readProposalQuery: ViewerQuery<
  ArenaModel,
  { readonly docPath: string }
> = {
  description:
    "Read a bundle-local Markdown document (requirements spec or a candidate's full technical proposal) by its docPath.",
  input: readProposalInputSchema,
  execute(model, input): CallToolResult {
    const doc = getProposalDocument(model, input.docPath);
    const header = [
      `# ${doc.title}`,
      `Path: ${doc.docPath}`,
      `Kind: ${doc.kind} | Size: ${String(doc.bytes)} bytes`,
    ].join("\n");

    return {
      content: [{ type: "text", text: `${header}\n\n${doc.content}` }],
      structuredContent: {
        docPath: doc.docPath,
        title: doc.title,
        kind: doc.kind,
        bytes: doc.bytes,
        content: doc.content,
        candidates: doc.candidates,
      },
    };
  },
};

export const compareProposalsQuery: ViewerQuery<
  ArenaModel,
  { readonly roundId: string; readonly blindIds: readonly string[] }
> = {
  description:
    "Compare 2 to 5 candidate proposals side-by-side within a round across ranks, Borda scores, dimension averages, and per-judge critiques.",
  input: compareProposalsInputSchema,
  execute(model, input): CallToolResult {
    const round = requireRound(model, input.roundId);
    const uniqueIds = [...new Set(input.blindIds)];
    if (uniqueIds.length < 2) {
      throw new Error("Provide at least 2 distinct blindIds to compare.");
    }

    const comparisons = uniqueIds.map((blindId) => {
      const candidate = round.candidates.find((c) => c.blindId === blindId);
      if (!candidate) {
        throw new Error(`Candidate ${blindId} not found in round ${round.id}.`);
      }
      const judgeReviews = round.rankings.map((r) => {
        const review = r.perDesign[blindId];
        const scoreEntry = round.scores.find(
          (s) => s.judge === r.judge && s.blindId === blindId,
        );
        return {
          judge: r.judge,
          judgeLabel: getJudgeLabel(model.data, r.judge),
          rank: review?.rank ?? null,
          strengths: review?.strengths ?? "",
          weaknesses: review?.weaknesses ?? "",
          overall: scoreEntry?.overall ?? null,
          scores: scoreEntry?.scores ?? {},
          comment: scoreEntry?.comment ?? "",
        };
      });
      return {
        candidate,
        judgeReviews,
      };
    });

    const lines = [
      `Comparison in ${round.title} (${round.id}):`,
      ...comparisons.map(
        ({ candidate }) =>
          `- [${candidate.blindId}] ${candidate.label}: Avg Rank ${candidate.avgRank.toFixed(2)}, Borda ${String(candidate.bordaScore)}/${String(candidate.maxBorda)}, Overall ${candidate.overallScore.toFixed(2)}`,
      ),
    ];

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        roundId: round.id,
        roundTitle: round.title,
        dimensions: model.data.dimensions,
        comparisons,
      },
    };
  },
};

export const arenaViewStateSchema = z
  .object({
    activeRoundId: z.string().min(1).max(64),
    activeTab: z.enum(["leaderboard", "judges", "docs"]),
    activeDocPath: z.string().min(1).max(512).nullable(),
  })
  .strict();

export type ArenaViewState = z.infer<typeof arenaViewStateSchema>;

export const designArenaViewer = defineViewer<ArenaModel>({
  name: "ipab-design-arena-viewer",
  version: "0.1.0",
  model: arenaModelParser,
  codecs: [arenaCodec],
  queries: {
    get_arena_overview: getArenaOverviewQuery,
    get_round_details: getRoundDetailsQuery,
    read_proposal: readProposalQuery,
    compare_proposals: compareProposalsQuery,
  },
  viewState: {
    schema: arenaViewStateSchema,
    initial: (model: Readonly<ArenaModel>) => ({
      activeRoundId: model.data.rounds[0]?.id ?? "round-1",
      activeTab: "leaderboard" as const,
      activeDocPath: model.data.requirementsPath,
    }),
    description:
      "Active round ID, active tab (leaderboard, judges, docs), and currently selected Markdown document path.",
  },
  views: [
    {
      resourceUri: ARENA_VIEWER_URI,
      name: "design-arena-viewer",
      description:
        "Read-only Design Arena viewer for multi-model architecture blind evaluation bundles.",
      entry: ARENA_VIEWER_ENTRY,
    },
  ],
});
