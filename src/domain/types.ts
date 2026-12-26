export const SESSION_STATES = [
  "READY_CHECK",
  "HOST_VOTE",
  "ROOM_SETUP",
  "RACING",
  "SUBMITTING",
  "DISPUTED",
  "COMPLETED",
  "CANCELLED",
] as const;

export type SessionState = (typeof SESSION_STATES)[number];

export const TERMINAL_SESSION_STATES = ["COMPLETED", "CANCELLED"] as const;

export type TerminalSessionState = (typeof TERMINAL_SESSION_STATES)[number];

export function isTerminalSessionState(state: SessionState): state is TerminalSessionState {
  return (TERMINAL_SESSION_STATES as readonly SessionState[]).includes(state);
}

export type PenaltyLevel = 0 | 1 | 2 | 3 | 4 | 5;

export const REPORT_CATEGORIES = ["malicious", "unclean"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export type ReportVerdict = "APPROVED" | "REJECTED";
export type ReportStatus = "PENDING" | ReportVerdict;

/** How Staff can settle a DISPUTED Session. */
export const DISPUTE_RESOLUTIONS = ["finalize", "reopen", "void"] as const;
export type DisputeResolution = (typeof DISPUTE_RESOLUTIONS)[number];

export const TA_SUBMISSION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "REVOKED"] as const;
export type TaSubmissionStatus = (typeof TA_SUBMISSION_STATUSES)[number];

export function formatPlayerId(numericId: number): string {
  return `P${String(numericId).padStart(4, "0")}`;
}

/** Reads a Player ID as people type it. Returns null when it is not one. */
export function parsePlayerId(input: string): number | null {
  const digits = /^P(\d{4,15})$/i.exec(input.trim())?.[1];
  return digits === undefined ? null : Number(digits);
}

export function approvalQuorum(playerCount: number): number {
  return Math.floor(playerCount / 2) + 1;
}
