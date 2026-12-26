import {
  type DatabaseHandle,
  enqueueEffect,
  findPlayerPenalty,
  listDecayCandidates,
  type PaddockDatabase,
  type PlayerPenalty,
  runImmediateTransaction,
  savePenaltyChange,
} from "../db/index.js";
import {
  addPenalty,
  BAN_LEVEL,
  decayPenalty,
  formatPlayerId,
  overridePenalty,
  PENALTY_DECAY_INTERVAL_MS,
  type PenaltyLevel,
  type PenaltyState,
  parsePlayerId,
  type ViolationSource,
} from "../domain/index.js";

const VIOLATION_LABELS: Record<ViolationSource, string> = {
  dnf: "SessionでのDNF",
  room_timeout: "Hostとしてルームを期限内に作成しなかったこと",
  report_malicious: "Reportで悪質妨害が認められたこと",
};

export interface PenaltyOverride {
  /** Player ID as typed by Staff, such as `P0001`. */
  targetId: string;
  level: PenaltyLevel;
  reason: string | null;
  staffDiscordId: string;
}

export type SetPenaltyLevelResult =
  | { outcome: "updated"; playerId: string; level: PenaltyLevel; restrictedUntil: number | null }
  | { outcome: "player_not_found" };

/**
 * Raises the Player's Penalty Level by one and notifies them. Call inside the transaction that
 * commits the violation, so that it can never be counted twice.
 */
export function recordViolation(
  db: PaddockDatabase,
  playerId: number,
  source: ViolationSource,
  now: number,
): void {
  const settled = settlePenalty(db, playerId, now);
  const after = addPenalty(settled.state, now);
  savePenaltyChange(db, settled, after, { source, reason: null }, now);
  notifyPlayer(db, settled, after, VIOLATION_LABELS[source], now);
}

/**
 * Warns the Player about unclean driving. The Penalty Level and its decay interval stay as they
 * are. Call inside the transaction that approves the Report, so that it is recorded only once.
 */
export function recordWarning(
  db: PaddockDatabase,
  playerId: number,
  sessionId: number,
  now: number,
): void {
  const settled = settlePenalty(db, playerId, now);
  savePenaltyChange(db, settled, settled.state, { source: "report_unclean", reason: null }, now);
  const content = [
    `⚠️ 警告: Session #${sessionId} でのReportで、意図しない不注意接触が認められました。`,
    "Penalty Levelは変わりません。",
  ].join("\n");
  enqueueEffect(db, { type: "notify_user", discordUserId: settled.discordUserId, content }, now);
}

/** `/admin penalty`: replaces the Penalty Level whatever it was, and leaves an audit log entry. */
export function setPenaltyLevel(
  { sqlite, db }: DatabaseHandle,
  { targetId, level, reason, staffDiscordId }: PenaltyOverride,
  now: number = Date.now(),
): SetPenaltyLevelResult {
  const numericId = parsePlayerId(targetId);
  if (numericId === null) {
    return { outcome: "player_not_found" };
  }
  return runImmediateTransaction(sqlite, () => {
    const found = findPlayerPenalty(db, numericId);
    if (found === undefined) {
      return { outcome: "player_not_found" };
    }
    const player = applyDecay(db, found, now);
    const after = overridePenalty(level, now);
    savePenaltyChange(db, player, after, { source: "admin", reason }, now);
    notifyPlayer(db, player, after, reason, now);
    const playerId = formatPlayerId(player.playerId);
    const content = [
      `[監査] <@${staffDiscordId}> が ${playerId}（<@${player.discordUserId}>）のPenalty Levelを ${player.state.level} から ${level} に変更しました。`,
      describeRestriction(after),
      `理由: ${reason ?? "なし"}`,
    ].join("\n");
    enqueueEffect(db, { type: "notify_admin_log", content }, now);
    return { outcome: "updated", playerId, level, restrictedUntil: after.restrictedUntil };
  });
}

/** Polling task: lowers every Penalty Level that has gone 30 days without a violation. */
export function decayPenalties({ sqlite, db }: DatabaseHandle, now: number = Date.now()): void {
  runImmediateTransaction(sqlite, () => {
    for (const player of listDecayCandidates(db, now - PENALTY_DECAY_INTERVAL_MS)) {
      applyDecay(db, player, now);
    }
  });
}

export function describeRestriction({
  level,
  restrictedUntil,
}: Pick<PenaltyState, "level" | "restrictedUntil">): string {
  if (level === BAN_LEVEL) {
    return "Queue Restriction: 無期限（BAN）";
  }
  return restrictedUntil === null
    ? "Queue Restriction: なし"
    : `Queue Restriction: <t:${Math.ceil(restrictedUntil / 1000)}:f> まで`;
}

/** After an outage, a violation or warning may arrive before the worker has caught up on decay. */
function settlePenalty(db: PaddockDatabase, playerId: number, now: number): PlayerPenalty {
  const player = findPlayerPenalty(db, playerId);
  if (player === undefined) {
    throw new Error(`Player ${playerId} does not exist`);
  }
  return applyDecay(db, player, now);
}

function applyDecay(db: PaddockDatabase, player: PlayerPenalty, now: number): PlayerPenalty {
  const state = decayPenalty(player.state, now);
  if (state === player.state) {
    return player;
  }
  savePenaltyChange(db, player, state, { source: "decay", reason: null }, now);
  return { ...player, state };
}

function notifyPlayer(
  db: PaddockDatabase,
  { discordUserId, state: before }: PlayerPenalty,
  after: PenaltyState,
  reason: string | null,
  now: number,
): void {
  const lines = [
    after.level === 1 && before.level < 1
      ? "⚠️ 警告: Penalty Levelが 1 になりました。次の違反からMatch Queueへの参加が制限されます。"
      : `Penalty Levelが ${after.level} になりました。`,
    describeRestriction(after),
  ];
  if (after.level === BAN_LEVEL) {
    lines.push("Match Queueへの参加とTime Attack Recordの提出はできません。");
  }
  if (reason !== null) {
    lines.push(`理由: ${reason}`);
  }
  enqueueEffect(db, { type: "notify_user", discordUserId, content: lines.join("\n") }, now);
}
