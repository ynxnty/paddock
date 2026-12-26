export {
  type DatabaseHandle,
  openDatabase,
  type PaddockDatabase,
  runImmediateTransaction,
} from "./connection.js";
export { runMigrations } from "./migrate.js";
export { findCourses, listActiveCourseIds, syncCourses } from "./repositories/courses.js";
export {
  findRotationCourses,
  findRotationSlot,
  findRotationWeek,
  type RotationWeek,
  saveRotationWeek,
} from "./repositories/mapRotations.js";
export {
  findPlayerPenalty,
  listDecayCandidates,
  type PlayerPenalty,
  savePenaltyChange,
} from "./repositories/penalties.js";
export {
  completeEffect,
  enqueueEffect,
  findIncompleteEffect,
  listDueEffectIds,
  makeIncompleteEffectsDue,
  type PendingEffect,
  rescheduleEffect,
} from "./repositories/pendingEffects.js";
export {
  findPersistentMessage,
  type PersistentMessage,
  savePersistentMessage,
} from "./repositories/persistentMessages.js";
export { insertSeasonRating } from "./repositories/playerSeasonRatings.js";
export {
  findPlayer,
  findPublicPlayerProfile,
  findQueueCooldown,
  insertPlayer,
  type PlayerIdentity,
  type PublicPlayerProfile,
  saveQueueCooldown,
  updateIgn,
} from "./repositories/players.js";
export {
  countQueueEntries,
  deleteQueueEntries,
  insertQueueEntry,
  isQueued,
  listQueue,
} from "./repositories/queueEntries.js";
export { findRecordHolder } from "./repositories/recordHolders.js";
export { ensureActiveSeason, getActiveSeasonId } from "./repositories/seasons.js";
export {
  findActiveSessionId,
  findSession,
  insertSession,
  listExpiredSessions,
  listParticipants,
  listThreadsToDelete,
  markReady,
  markThreadDeletionQueued,
  type SessionParticipant,
  type SessionRecord,
  saveSessionState,
  saveSessionThread,
} from "./repositories/sessions.js";
export * as schema from "./schema.js";
