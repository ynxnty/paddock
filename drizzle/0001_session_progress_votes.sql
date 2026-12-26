ALTER TABLE `session_participants` ADD `host_volunteered` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `session_participants` ADD `host_change_voted` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `session_participants` ADD `finish_voted` integer DEFAULT false NOT NULL;