import { findRound, type ArenaModel } from "../shared/model.js";

export function arenaTarget(
  locator: string,
  kind: string,
  label: string,
  excerpt = label,
) {
  return {
    "data-ipab-target": locator,
    "data-ipab-label": label,
    "data-ipab-kind": kind,
    "data-ipab-excerpt": excerpt.slice(0, 400),
  };
}

export function candidateTarget(
  roundId: string,
  blindId: string,
  label: string,
  excerpt: string,
) {
  return arenaTarget(
    `arena/round/${encodeURIComponent(roundId)}/candidate/${encodeURIComponent(blindId)}`,
    "candidate",
    label,
    excerpt,
  );
}

export function judgeTarget(
  roundId: string,
  judgeId: string,
  label: string,
  excerpt: string,
) {
  return arenaTarget(
    `arena/round/${encodeURIComponent(roundId)}/judge/${encodeURIComponent(judgeId)}`,
    "judge-ranking",
    label,
    excerpt,
  );
}

export function scoreTarget(
  roundId: string,
  judgeId: string,
  blindId: string,
  label: string,
  excerpt: string,
) {
  return arenaTarget(
    `arena/round/${encodeURIComponent(roundId)}/score/${encodeURIComponent(judgeId)}/${encodeURIComponent(blindId)}`,
    "score",
    label,
    excerpt,
  );
}

export function docTarget(
  docPath: string,
  kind: string,
  id: string,
  label: string,
  excerpt = label,
) {
  return arenaTarget(
    `arena/doc/${encodeURIComponent(docPath)}/${kind}/${encodeURIComponent(id)}`,
    kind,
    label,
    excerpt,
  );
}

export type ParsedArenaCitation =
  | {
      readonly kind: "candidate";
      readonly roundId: string;
      readonly blindId: string;
    }
  | {
      readonly kind: "judge";
      readonly roundId: string;
      readonly judgeId: string;
    }
  | {
      readonly kind: "score";
      readonly roundId: string;
      readonly judgeId: string;
      readonly blindId: string;
    }
  | { readonly kind: "doc"; readonly docPath: string };

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parseArenaCitation(
  locator: string,
): ParsedArenaCitation | null {
  const parts = locator.split("/");
  if (parts[0] !== "arena") return null;

  if (parts[1] === "doc" && parts[2]) {
    const docPath = safeDecode(parts[2]);
    return docPath ? { kind: "doc", docPath } : null;
  }

  if (parts[1] === "round" && parts[2]) {
    const roundId = safeDecode(parts[2]);
    if (!roundId) return null;
    if (parts[3] === "candidate" && parts[4]) {
      const blindId = safeDecode(parts[4]);
      return blindId ? { kind: "candidate", roundId, blindId } : null;
    }
    if (parts[3] === "judge" && parts[4]) {
      const judgeId = safeDecode(parts[4]);
      return judgeId ? { kind: "judge", roundId, judgeId } : null;
    }
    if (parts[3] === "score" && parts[4] && parts[5]) {
      const judgeId = safeDecode(parts[4]);
      const blindId = safeDecode(parts[5]);
      return judgeId && blindId
        ? { kind: "score", roundId, judgeId, blindId }
        : null;
    }
  }

  return null;
}

export function isArenaCitationValid(
  locator: string,
  model: ArenaModel | null,
): boolean {
  if (!model) return false;
  const parsed = parseArenaCitation(locator);
  if (!parsed) return false;

  if (parsed.kind === "doc") {
    return model.availableDocs.includes(parsed.docPath);
  }

  const round = findRound(model.data, parsed.roundId);
  if (!round) return false;

  if (parsed.kind === "candidate") {
    return round.candidates.some((c) => c.blindId === parsed.blindId);
  }
  if (parsed.kind === "judge") {
    return round.rankings.some((r) => r.judge === parsed.judgeId);
  }
  return round.scores.some(
    (s) => s.judge === parsed.judgeId && s.blindId === parsed.blindId,
  );
}
