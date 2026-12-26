CREATE TABLE `courses` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`laps` integer NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`record_holder_role_id` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `map_rotations` (
	`week_start_jst` text PRIMARY KEY NOT NULL,
	`slot` text NOT NULL,
	`course_ids_json` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `penalty_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`player_id` integer NOT NULL,
	`source` text NOT NULL,
	`delta` integer NOT NULL,
	`level_after` integer NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `pending_effects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`payload_json` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_retry_at` integer NOT NULL,
	`completed_at` integer
);
--> statement-breakpoint
CREATE TABLE `persistent_messages` (
	`key` text PRIMARY KEY NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `player_season_ratings` (
	`player_id` integer NOT NULL,
	`season_id` integer NOT NULL,
	`mu` real NOT NULL,
	`sigma` real NOT NULL,
	`mmr` integer NOT NULL,
	`peak_mmr` integer NOT NULL,
	`wins` integer DEFAULT 0 NOT NULL,
	`last_raced_at` integer,
	PRIMARY KEY(`player_id`, `season_id`),
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`season_id`) REFERENCES `seasons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `players` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`discord_user_id` text NOT NULL,
	`ign` text NOT NULL,
	`penalty_level` integer DEFAULT 0 NOT NULL,
	`restricted_until` integer,
	`queue_cooldown_until` integer,
	`last_penalty_event_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `players_discord_user_id_unique` ON `players` (`discord_user_id`);--> statement-breakpoint
CREATE TABLE `queue_entries` (
	`player_id` integer PRIMARY KEY NOT NULL,
	`priority` integer DEFAULT false NOT NULL,
	`enqueued_at` integer NOT NULL,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` integer NOT NULL,
	`reporter_player_id` integer NOT NULL,
	`target_player_id` integer NOT NULL,
	`category` text NOT NULL,
	`video_url` text NOT NULL,
	`status` text NOT NULL,
	`reviewed_by_discord_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reporter_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `seasons` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer
);
--> statement-breakpoint
CREATE TABLE `session_participants` (
	`session_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`ready_at` integer,
	`voted_course_id` text,
	`host_declined` integer DEFAULT false NOT NULL,
	`cancel_voted` integer DEFAULT false NOT NULL,
	`declared_rank` integer,
	`is_dnf` integer DEFAULT false NOT NULL,
	`approved_at` integer,
	`final_rank` integer,
	`mmr_before` integer,
	`mmr_after` integer,
	PRIMARY KEY(`session_id`, `player_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`voted_course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `session_proofs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` integer NOT NULL,
	`submitted_by_player_id` integer NOT NULL,
	`attachment_url` text NOT NULL,
	`archive_message_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submitted_by_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`state` text NOT NULL,
	`thread_id` text,
	`host_player_id` integer,
	`rotation_course_ids_json` text NOT NULL,
	`selected_course_id` text,
	`room_id` text,
	`expires_at` integer,
	`thread_deleted_at` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`season_id`) REFERENCES `seasons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`host_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`selected_course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ta_submissions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`player_id` integer NOT NULL,
	`course_id` text NOT NULL,
	`time_ms` integer NOT NULL,
	`video_url` text NOT NULL,
	`status` text NOT NULL,
	`reviewed_by_discord_id` text,
	`reason` text,
	`submitted_at` integer NOT NULL,
	`reviewed_at` integer,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
