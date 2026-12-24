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

export type PenaltyLevel = 0 | 1 | 2 | 3 | 4 | 5;

export const REPORT_CATEGORIES = ["malicious", "unclean"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const TA_SUBMISSION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "REVOKED"] as const;
export type TaSubmissionStatus = (typeof TA_SUBMISSION_STATUSES)[number];

export function formatPlayerId(numericId: number): string {
  return `P${String(numericId).padStart(4, "0")}`;
}

export function approvalQuorum(playerCount: number): number {
  return Math.floor(playerCount / 2) + 1;
}
