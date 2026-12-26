import { hasMajority, tallyVotes, type VoteTally } from "./sessionProgress.js";
import { approvalQuorum, parsePlayerId } from "./types.js";

/** What one Player has as their result during SUBMITTING. A DNF never has a rank. */
export interface SubmissionEntry {
  playerId: number;
  declaredRank: number | null;
  isDnf: boolean;
  approvedAt: number | null;
}

export type DeclaredResult = Pick<SubmissionEntry, "declaredRank" | "isDnf">;

/** What still keeps the table from being approved. */
export interface TableIssues {
  undeclaredPlayerIds: number[];
  duplicateRanks: number[];
  /** Ranks from 1 to the number of finishers that nobody has declared. */
  missingRanks: number[];
}

export type SubmissionStatus =
  | "incomplete"
  /** Valid and backed by a Result Proof: Players may approve it. */
  | "approvable"
  | "approved"
  /** Fewer finishers than the approval quorum: only Staff can settle this. */
  | "too_many_dnfs";

/** Replaces one Player's result, which voids every approval. Null when nothing would change. */
export function reviseResult(
  table: readonly SubmissionEntry[],
  playerId: number,
  { declaredRank, isDnf }: DeclaredResult,
): SubmissionEntry[] | null {
  const current = table.find((entry) => entry.playerId === playerId);
  if (current === undefined || (current.declaredRank === declaredRank && current.isDnf === isDnf)) {
    return null;
  }
  return table.map((entry) => ({
    playerId: entry.playerId,
    declaredRank: entry === current ? declaredRank : entry.declaredRank,
    isDnf: entry === current ? isDnf : entry.isDnf,
    approvedAt: null,
  }));
}

export function findTableIssues(table: readonly SubmissionEntry[]): TableIssues {
  const finishers = table.filter((entry) => !entry.isDnf);
  const ranks = finishers.flatMap(({ declaredRank }) =>
    declaredRank === null ? [] : [declaredRank],
  );
  const duplicates = ranks.filter((rank, index) => ranks.indexOf(rank) !== index);
  return {
    undeclaredPlayerIds: finishers
      .filter((entry) => entry.declaredRank === null)
      .map((entry) => entry.playerId),
    duplicateRanks: [...new Set(duplicates)].sort((a, b) => a - b),
    missingRanks: finishers.map((_, index) => index + 1).filter((rank) => !ranks.includes(rank)),
  };
}

/** Whether the ranks and DNFs form a final result: every finisher has their own rank in 1 to K. */
export function isTableValid(table: readonly SubmissionEntry[]): boolean {
  // K finishers can only cover all K ranks if each of them declared a different one.
  return findTableIssues(table).missingRanks.length === 0;
}

export function tallyApprovals(table: readonly SubmissionEntry[]): VoteTally {
  const approvals = table.filter((entry) => !entry.isDnf && entry.approvedAt !== null);
  return tallyVotes(approvals.length, table.length);
}

export function assessSubmission(
  table: readonly SubmissionEntry[],
  proofCount: number,
): SubmissionStatus {
  if (table.filter((entry) => !entry.isDnf).length < approvalQuorum(table.length)) {
    return "too_many_dnfs";
  }
  if (!isTableValid(table) || proofCount === 0) {
    return "incomplete";
  }
  return hasMajority(tallyApprovals(table)) ? "approved" : "approvable";
}

/** Ranks to rate and record. All DNFs share the place after the last finisher. */
export function rankFinalStandings(
  table: readonly SubmissionEntry[],
): { playerId: number; rank: number; isDnf: boolean }[] {
  if (!isTableValid(table)) {
    throw new Error("Only a valid table of ranks and DNFs can be final");
  }
  const lastPlace = table.filter((entry) => !entry.isDnf).length + 1;
  return table.map(({ playerId, declaredRank, isDnf }) => ({
    playerId,
    rank: declaredRank ?? lastPlace,
    isDnf,
  }));
}

/** Why a typed table cannot be final. Each list is empty unless it has something to correct. */
export interface StandingsProblems {
  unreadable: string[];
  strangerPlayerIds: number[];
  repeatedPlayerIds: number[];
  missingPlayerIds: number[];
  hasFinishers: boolean;
}

/**
 * Reads a final table as Staff type it: Player IDs in finishing order, then `DNF` and the Player
 * IDs of those who did not finish, such as `P0003 P0001 DNF P0002`.
 */
export function parseStandings(
  input: string,
  participantIds: readonly number[],
): { table: SubmissionEntry[] } | { problems: StandingsProblems } {
  const words = input
    .normalize("NFKC")
    .split(/[\s,、:]+/)
    .filter((word) => word !== "");
  const table: SubmissionEntry[] = [];
  const unreadable: string[] = [];
  let isDnf = false;
  for (const word of words) {
    const playerId = parsePlayerId(word);
    if (playerId !== null) {
      const declaredRank = isDnf ? null : table.length + 1;
      table.push({ playerId, declaredRank, isDnf, approvedAt: null });
    } else if (word.toUpperCase() === "DNF" && !isDnf) {
      isDnf = true;
    } else {
      unreadable.push(word);
    }
  }
  const ids = table.map((entry) => entry.playerId);
  const problems = {
    unreadable,
    strangerPlayerIds: ids.filter((id) => !participantIds.includes(id)),
    repeatedPlayerIds: [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))],
    missingPlayerIds: participantIds.filter((id) => !ids.includes(id)),
    // Without any, everyone would share first place.
    hasFinishers: table.some((entry) => !entry.isDnf),
  };
  const { hasFinishers, ...lists } = problems;
  const isFinal = hasFinishers && Object.values(lists).every((list) => list.length === 0);
  return isFinal ? { table } : { problems };
}

export interface ResultProof {
  id: number;
  sessionId: number;
  submittedByDiscordId: string;
  /** Discord stops serving this after a while. The archive keeps its own copy. */
  attachmentUrl: string;
  archiveMessageId: string | null;
}

/** Formats that Discord shows inline, by MIME type with their file extensions. */
const PROOF_IMAGE_EXTENSIONS: Partial<Record<string, readonly string[]>> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
};

/** What a bot may upload to a server without boosts. The archive could not keep anything larger. */
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;

export interface ProofImage {
  url: string;
  fileName: string;
  contentType: string | null;
  bytes: number;
}

export function findImageProblem(image: ProofImage): "invalid_image" | "image_too_large" | null {
  if (!hasImageFormat(image)) {
    return "invalid_image";
  }
  return image.bytes > PROOF_MAX_BYTES ? "image_too_large" : null;
}

function hasImageFormat({ fileName, contentType }: ProofImage): boolean {
  const mimeType = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? "";
  return PROOF_IMAGE_EXTENSIONS[mimeType]?.includes(extension) ?? false;
}
