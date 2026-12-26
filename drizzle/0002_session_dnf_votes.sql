CREATE TABLE `session_dnf_votes` (
	`session_id` integer NOT NULL,
	`target_player_id` integer NOT NULL,
	`voter_player_id` integer NOT NULL,
	PRIMARY KEY(`session_id`, `target_player_id`, `voter_player_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`voter_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
