import type {
  CancellationReason,
  Report,
  ResultProof,
  SessionState,
  TaSubmission,
  VoteTally,
} from "../domain/index.js";

export interface PanelCourse {
  id: string;
  name: string;
  laps: number;
}

export interface RankedCourse extends PanelCourse {
  /** Personal bests, fastest first. */
  ranking: { ign: string; timeMs: number }[];
}

/** Everything a persistent embed displays, independent of how Discord renders it. */
export type PanelView =
  | { key: "queue"; waitingCount: number; sessionPlayerCount: number }
  | { key: "rotation"; current: PanelCourse[] | null; next: PanelCourse[] | null }
  | { key: "ta_ranking"; courses: RankedCourse[] | null };

/** Everything the message in a Session's thread displays. */
export interface SessionView {
  sessionId: number;
  state: SessionState;
  expiresAt: number | null;
  /** The Courses to vote on. */
  courses: PanelCourse[];
  selectedCourse: PanelCourse | null;
  hostDiscordId: string | null;
  roomId: string | null;
  participants: SessionViewParticipant[];
  support: { hostChange: VoteTally; cancel: VoteTally; finish: VoteTally };
  submission: SubmissionView;
  /** Null unless the Session is cancelled. */
  cancellation: CancellationReason | null;
}

/** How far the result table is from being approved. */
export interface SubmissionView {
  proofCount: number;
  latestProofUrl: string | null;
  undeclaredPlayerIds: number[];
  duplicateRanks: number[];
  missingRanks: number[];
  /** The table is complete and has a Result Proof. */
  isApprovable: boolean;
  approval: VoteTally;
}

/** The MMR of a Player before and after one Session. */
export interface MmrChange {
  before: number;
  after: number;
}

export interface SessionViewParticipant {
  playerId: number;
  discordUserId: string;
  ign: string;
  ready: boolean;
  votedCourseId: string | null;
  hostDeclined: boolean;
  hostVolunteered: boolean;
  declaredRank: number | null;
  isDnf: boolean;
  /** Votes by other Players to mark this one as DNF. */
  dnfVotes: VoteTally;
  approved: boolean;
  /** Null until the Session is completed. */
  mmr: MmrChange | null;
}

/**
 * Every method must be safe to repeat: the outbox retries a call whenever it cannot tell that the
 * previous attempt succeeded. A target that no longer exists counts as success.
 */
export interface DiscordGateway {
  /** Opens the Session's private thread, or finds the one already open. Returns its ID. */
  openSessionThread(sessionId: number): Promise<string>;
  inviteToThread(threadId: string, memberDiscordIds: string[]): Promise<void>;
  /** Like `publishPanel`, but resolves to null when the thread no longer exists. */
  publishSessionMessage(
    threadId: string,
    existingMessageId: string | null,
    view: SessionView,
  ): Promise<string | null>;
  deleteMessage(channelId: string, messageId: string): Promise<void>;
  deleteThread(threadId: string): Promise<void>;
  /** Leaves the role on the given member only, or on nobody when null. */
  syncRecordHolderRole(roleId: string, holderDiscordId: string | null): Promise<void>;
  notifyUserOrFallback(discordUserId: string, content: string): Promise<void>;
  /** Uploads a copy of the image to the proof archive channel. Returns the message ID. */
  archiveProof(proof: ResultProof): Promise<string>;
  /** Posts the submission with approve and reject buttons for Staff. */
  requestTaReview(submission: TaSubmission): Promise<void>;
  /** Posts the Report with approve and reject buttons for Staff. */
  requestReportReview(report: Report): Promise<void>;
  notifyAdminLog(content: string): Promise<void>;
  /** Like `notifyAdminLog`, but mentions the Staff role. */
  notifyStaff(content: string): Promise<void>;
  /** Edits the existing message, or posts a new one if it is null or deleted. Returns its ID. */
  publishPanel(
    channelId: string,
    existingMessageId: string | null,
    view: PanelView,
  ): Promise<string>;
}
