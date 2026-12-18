import { z } from "zod";

export const arenaDimensionSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(120),
    maxScore: z.number().positive(),
  })
  .strict();

export const arenaJudgeSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(120),
  })
  .strict();

export const arenaCandidateSchema = z
  .object({
    blindId: z.string().min(1).max(32),
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(200),
    isAnchor: z.boolean().optional(),
    docPath: z.string().min(1).max(512),
    bytes: z.number().int().nonnegative(),
    avgRank: z.number().min(1),
    bordaScore: z.number().nonnegative(),
    maxBorda: z.number().min(1),
    overallScore: z.number().nonnegative(),
    dimensionAverages: z.record(z.string(), z.number().nonnegative()),
  })
  .strict();

export const arenaPerDesignReviewSchema = z
  .object({
    rank: z.number().int().min(1),
    strengths: z.string().max(4000),
    weaknesses: z.string().max(4000),
  })
  .strict();

export const arenaRankingSchema = z
  .object({
    judge: z.string().min(1).max(64),
    ranking: z.array(z.string().min(1).max(32)).min(1),
    summary: z.string().max(4000),
    perDesign: z.record(z.string(), arenaPerDesignReviewSchema),
  })
  .strict();

export const arenaScoreSchema = z
  .object({
    judge: z.string().min(1).max(64),
    blindId: z.string().min(1).max(32),
    overall: z.number().nonnegative(),
    scores: z.record(z.string(), z.number().nonnegative()),
    comment: z.string().max(4000),
  })
  .strict();

export const arenaRoundSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(200),
    description: z.string().max(2000),
    candidates: z.array(arenaCandidateSchema).min(2),
    rankings: z.array(arenaRankingSchema),
    scores: z.array(arenaScoreSchema),
  })
  .strict();

export const arenaDataSchema = z
  .object({
    version: z.literal(1),
    title: z.string().min(1).max(200),
    description: z.string().max(2000),
    createdAt: z.string().min(1).max(64),
    requirementsPath: z.string().min(1).max(512),
    dimensions: z.array(arenaDimensionSchema).min(1),
    judges: z.array(arenaJudgeSchema).min(1),
    rounds: z.array(arenaRoundSchema).min(1),
  })
  .strict();

export type ArenaDimension = z.infer<typeof arenaDimensionSchema>;
export type ArenaJudge = z.infer<typeof arenaJudgeSchema>;
export type ArenaCandidate = z.infer<typeof arenaCandidateSchema>;
export type ArenaPerDesignReview = z.infer<typeof arenaPerDesignReviewSchema>;
export type ArenaRanking = z.infer<typeof arenaRankingSchema>;
export type ArenaScore = z.infer<typeof arenaScoreSchema>;
export type ArenaRound = z.infer<typeof arenaRoundSchema>;
export type ArenaData = z.infer<typeof arenaDataSchema>;

export interface ArenaModel {
  readonly contentKey: string;
  readonly data: ArenaData;
  readonly availableDocs: readonly string[];
}

export interface ProposalCandidateRef {
  readonly roundId: string;
  readonly roundTitle: string;
  readonly blindId: string;
  readonly id: string;
  readonly label: string;
  readonly isAnchor?: boolean | undefined;
}

export interface ProposalDocument {
  readonly docPath: string;
  readonly title: string;
  readonly kind: "requirements" | "proposal";
  readonly bytes: number;
  readonly content: string;
  readonly candidates: readonly ProposalCandidateRef[];
}

export const arenaModelSchema = z
  .object({
    contentKey: z.string().min(1),
    data: arenaDataSchema,
    availableDocs: z.array(z.string().min(1)),
  })
  .strict();

export const proposalDocumentSchema = z
  .object({
    docPath: z.string().min(1),
    title: z.string().min(1),
    kind: z.enum(["requirements", "proposal"]),
    bytes: z.number().int().nonnegative(),
    content: z.string(),
    candidates: z.array(
      z
        .object({
          roundId: z.string().min(1),
          roundTitle: z.string().min(1),
          blindId: z.string().min(1),
          id: z.string().min(1),
          label: z.string().min(1),
          isAnchor: z.boolean().optional(),
        })
        .strict(),
    ),
  })
  .strict();

export function parseArenaData(raw: unknown): ArenaData {
  return arenaDataSchema.parse(raw);
}

export function isArenaModel(value: unknown): value is ArenaModel {
  return arenaModelSchema.safeParse(value).success;
}

export function isProposalDocument(value: unknown): value is ProposalDocument {
  return proposalDocumentSchema.safeParse(value).success;
}

export function normalizeDocPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^\.\//, "");
}

export function sortCandidates(
  candidates: readonly ArenaCandidate[],
): readonly ArenaCandidate[] {
  return [...candidates].sort((a, b) => {
    if (a.avgRank !== b.avgRank) return a.avgRank - b.avgRank;
    if (a.bordaScore !== b.bordaScore) return b.bordaScore - a.bordaScore;
    if (a.overallScore !== b.overallScore)
      return b.overallScore - a.overallScore;
    return a.blindId.localeCompare(b.blindId);
  });
}

export function findRound(
  data: ArenaData,
  roundId: string,
): ArenaRound | undefined {
  return data.rounds.find((round) => round.id === roundId);
}

export function getJudgeLabel(data: ArenaData, judgeId: string): string {
  const found = data.judges.find((judge) => judge.id === judgeId);
  return found ? found.label : judgeId;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}
