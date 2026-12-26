import { and, count, desc, eq } from "drizzle-orm";
import type { ResultProof } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { players, sessionDnfVotes, sessionProofs } from "../schema.js";

export function insertProof(
  db: PaddockDatabase,
  proof: { sessionId: number; submittedByPlayerId: number; attachmentUrl: string },
  now: number,
): number {
  return db
    .insert(sessionProofs)
    .values({ ...proof, createdAt: now })
    .returning({ id: sessionProofs.id })
    .get().id;
}

export function findProof(db: PaddockDatabase, id: number): ResultProof | undefined {
  return db
    .select({
      id: sessionProofs.id,
      sessionId: sessionProofs.sessionId,
      submittedByDiscordId: players.discordUserId,
      attachmentUrl: sessionProofs.attachmentUrl,
      archiveMessageId: sessionProofs.archiveMessageId,
    })
    .from(sessionProofs)
    .innerJoin(players, eq(players.id, sessionProofs.submittedByPlayerId))
    .where(eq(sessionProofs.id, id))
    .get();
}

export function countProofs(db: PaddockDatabase, sessionId: number): number {
  const row = db
    .select({ value: count() })
    .from(sessionProofs)
    .where(eq(sessionProofs.sessionId, sessionId))
    .get();
  return row?.value ?? 0;
}

export function findLatestProofUrl(db: PaddockDatabase, sessionId: number): string | null {
  const row = db
    .select({ url: sessionProofs.attachmentUrl })
    .from(sessionProofs)
    .where(eq(sessionProofs.sessionId, sessionId))
    .orderBy(desc(sessionProofs.id))
    .get();
  return row?.url ?? null;
}

export function saveProofArchive(db: PaddockDatabase, id: number, archiveMessageId: string): void {
  db.update(sessionProofs).set({ archiveMessageId }).where(eq(sessionProofs.id, id)).run();
}

/** Records the vote, or withdraws it if it was already there. Returns whether it now stands. */
export function toggleDnfVote(
  db: PaddockDatabase,
  vote: { sessionId: number; targetPlayerId: number; voterPlayerId: number },
): boolean {
  const { changes } = db
    .delete(sessionDnfVotes)
    .where(
      and(
        isVoteAgainst(vote.sessionId, vote.targetPlayerId),
        eq(sessionDnfVotes.voterPlayerId, vote.voterPlayerId),
      ),
    )
    .run();
  if (changes > 0) {
    return false;
  }
  db.insert(sessionDnfVotes).values(vote).run();
  return true;
}

/** Votes by the Player they are cast against. Players without votes are absent. */
export function countDnfVotes(db: PaddockDatabase, sessionId: number): Map<number, number> {
  const rows = db
    .select({ targetPlayerId: sessionDnfVotes.targetPlayerId, votes: count() })
    .from(sessionDnfVotes)
    .where(eq(sessionDnfVotes.sessionId, sessionId))
    .groupBy(sessionDnfVotes.targetPlayerId)
    .all();
  return new Map(rows.map(({ targetPlayerId, votes }) => [targetPlayerId, votes]));
}

export function clearDnfVotes(
  db: PaddockDatabase,
  sessionId: number,
  targetPlayerId: number,
): void {
  db.delete(sessionDnfVotes).where(isVoteAgainst(sessionId, targetPlayerId)).run();
}

function isVoteAgainst(sessionId: number, targetPlayerId: number) {
  return and(
    eq(sessionDnfVotes.sessionId, sessionId),
    eq(sessionDnfVotes.targetPlayerId, targetPlayerId),
  );
}
