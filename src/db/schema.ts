import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const players = sqliteTable("players", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  discordUserId: text("discord_user_id").notNull().unique(),
  ign: text("ign").notNull(),
  penaltyLevel: integer("penalty_level").notNull().default(0),
  restrictedUntil: integer("restricted_until"),
  queueCooldownUntil: integer("queue_cooldown_until"),
  lastPenaltyEventAt: integer("last_penalty_event_at"),
  createdAt: integer("created_at").notNull(),
});

export const seasons = sqliteTable("seasons", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  startedAt: integer("started_at").notNull(),
  endedAt: integer("ended_at"),
});

export const playerSeasonRatings = sqliteTable(
  "player_season_ratings",
  {
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    seasonId: integer("season_id")
      .notNull()
      .references(() => seasons.id),
    mu: real("mu").notNull(),
    sigma: real("sigma").notNull(),
    mmr: integer("mmr").notNull(),
    peakMmr: integer("peak_mmr").notNull(),
    wins: integer("wins").notNull().default(0),
    lastRacedAt: integer("last_raced_at"),
  },
  (table) => [primaryKey({ columns: [table.playerId, table.seasonId] })],
);

export const courses = sqliteTable("courses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  laps: integer("laps").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  recordHolderRoleId: text("record_holder_role_id").notNull(),
});

export const mapRotations = sqliteTable("map_rotations", {
  weekStartJst: text("week_start_jst").primaryKey(),
  slot: text("slot").notNull(),
  courseIdsJson: text("course_ids_json").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const queueEntries = sqliteTable("queue_entries", {
  playerId: integer("player_id")
    .primaryKey()
    .references(() => players.id),
  priority: integer("priority", { mode: "boolean" }).notNull().default(false),
  enqueuedAt: integer("enqueued_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  seasonId: integer("season_id")
    .notNull()
    .references(() => seasons.id),
  state: text("state").notNull(),
  threadId: text("thread_id"),
  hostPlayerId: integer("host_player_id").references(() => players.id),
  rotationCourseIdsJson: text("rotation_course_ids_json").notNull(),
  selectedCourseId: text("selected_course_id").references(() => courses.id),
  roomId: text("room_id"),
  expiresAt: integer("expires_at"),
  threadDeletedAt: integer("thread_deleted_at"),
  createdAt: integer("created_at").notNull(),
  completedAt: integer("completed_at"),
});

export const sessionParticipants = sqliteTable(
  "session_participants",
  {
    sessionId: integer("session_id")
      .notNull()
      .references(() => sessions.id),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    readyAt: integer("ready_at"),
    votedCourseId: text("voted_course_id").references(() => courses.id),
    hostDeclined: integer("host_declined", { mode: "boolean" }).notNull().default(false),
    hostVolunteered: integer("host_volunteered", { mode: "boolean" }).notNull().default(false),
    hostChangeVoted: integer("host_change_voted", { mode: "boolean" }).notNull().default(false),
    cancelVoted: integer("cancel_voted", { mode: "boolean" }).notNull().default(false),
    finishVoted: integer("finish_voted", { mode: "boolean" }).notNull().default(false),
    declaredRank: integer("declared_rank"),
    isDnf: integer("is_dnf", { mode: "boolean" }).notNull().default(false),
    approvedAt: integer("approved_at"),
    finalRank: integer("final_rank"),
    mmrBefore: integer("mmr_before"),
    mmrAfter: integer("mmr_after"),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.playerId] })],
);

/** One row per Player who wants another participant marked as DNF. */
export const sessionDnfVotes = sqliteTable(
  "session_dnf_votes",
  {
    sessionId: integer("session_id")
      .notNull()
      .references(() => sessions.id),
    targetPlayerId: integer("target_player_id")
      .notNull()
      .references(() => players.id),
    voterPlayerId: integer("voter_player_id")
      .notNull()
      .references(() => players.id),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.targetPlayerId, table.voterPlayerId] }),
  ],
);

export const sessionProofs = sqliteTable("session_proofs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: integer("session_id")
    .notNull()
    .references(() => sessions.id),
  submittedByPlayerId: integer("submitted_by_player_id")
    .notNull()
    .references(() => players.id),
  attachmentUrl: text("attachment_url").notNull(),
  archiveMessageId: text("archive_message_id"),
  createdAt: integer("created_at").notNull(),
});

export const taSubmissions = sqliteTable("ta_submissions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  playerId: integer("player_id")
    .notNull()
    .references(() => players.id),
  courseId: text("course_id")
    .notNull()
    .references(() => courses.id),
  timeMs: integer("time_ms").notNull(),
  videoUrl: text("video_url").notNull(),
  status: text("status").notNull(),
  reviewedByDiscordId: text("reviewed_by_discord_id"),
  reason: text("reason"),
  submittedAt: integer("submitted_at").notNull(),
  reviewedAt: integer("reviewed_at"),
});

export const reports = sqliteTable("reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: integer("session_id")
    .notNull()
    .references(() => sessions.id),
  reporterPlayerId: integer("reporter_player_id")
    .notNull()
    .references(() => players.id),
  targetPlayerId: integer("target_player_id")
    .notNull()
    .references(() => players.id),
  category: text("category").notNull(),
  videoUrl: text("video_url").notNull(),
  status: text("status").notNull(),
  reviewedByDiscordId: text("reviewed_by_discord_id"),
  createdAt: integer("created_at").notNull(),
});

export const penaltyEvents = sqliteTable("penalty_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  playerId: integer("player_id")
    .notNull()
    .references(() => players.id),
  source: text("source").notNull(),
  delta: integer("delta").notNull(),
  levelAfter: integer("level_after").notNull(),
  reason: text("reason"),
  createdAt: integer("created_at").notNull(),
});

export const persistentMessages = sqliteTable("persistent_messages", {
  key: text("key").primaryKey(),
  channelId: text("channel_id").notNull(),
  messageId: text("message_id").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const pendingEffects = sqliteTable("pending_effects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  type: text("type").notNull(),
  payloadJson: text("payload_json").notNull(),
  attempts: integer("attempts").notNull().default(0),
  nextRetryAt: integer("next_retry_at").notNull(),
  completedAt: integer("completed_at"),
});
