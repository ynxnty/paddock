import ael
import ael.impl as impl
import ael.ref as ref

# --- External dependencies (for mechanical import boundary checks) ---

ael.Component("discord_js") {
    title = "Discord.js SDK"
    statement = "External Discord API client library used exclusively by the Discord adapter layer."
    external = True
}

ael.Component("better_sqlite3") {
    title = "Better SQLite3 driver"
    statement = "External synchronous SQLite driver used exclusively by the persistence layer."
    external = True
}

ael.Component("drizzle_orm") {
    title = "Drizzle ORM"
    statement = "External typed SQLite ORM used exclusively by the persistence layer."
    external = True
}

impl.Bind(ref.component("discord_js")) {
    packages = ["discord.js"]
}

impl.Bind(ref.component("better_sqlite3")) {
    packages = ["better-sqlite3"]
}

impl.Bind(ref.component("drizzle_orm")) {
    packages = ["drizzle-orm", "drizzle-orm/better-sqlite3", "drizzle-orm/better-sqlite3/migrator", "drizzle-orm/sqlite-core"]
}

# --- Core 5-layer architecture + thin bootstrap composition root ---

ael.Component("config") {
    title = "Configuration loader"
    statement = "Validates environment variables and map YAML at startup before the application boots."
    forbids = [
        ael.Forbid(ref.component("domain")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("db")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("app")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("bootstrap")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord_js")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("better_sqlite3")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
    ]
    satisfies = [ref.requirement("fail_fast_config_validation")]
    preserves = [ref.invariant("unique_course_ids_in_map_config")]
}

ael.Component("domain") {
    title = "Pure domain logic"
    statement = "Implements pure GT7 matchmaking, session state, OpenSkill MMR, rotation, TA, and penalty rules."
    uses = [
        ael.Use(ref.component("config")) { purpose = "Read typed configuration constants" },
    ]
    forbids = [
        ael.Forbid(ref.component("db")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("app")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("bootstrap")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord_js")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("better_sqlite3")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("drizzle_orm")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
    ]
}

ael.Component("db") {
    title = "SQLite persistence layer"
    statement = "Manages Drizzle schemas, WAL SQLite connections, and atomic immediate transactions."
    uses = [
        ael.Use(ref.component("config")) { purpose = "Read database configuration types" },
        ael.Use(ref.component("domain")) { purpose = "Share canonical domain types" },
        ael.Use(ref.component("better_sqlite3")) { purpose = "Execute synchronous SQLite connections and transactions" },
        ael.Use(ref.component("drizzle_orm")) { purpose = "Define typed SQLite tables and queries" },
    ]
    forbids = [
        ael.Forbid(ref.component("app")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("bootstrap")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord_js")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
    ]
    satisfies = [ref.requirement("sqlite_wal_and_immediate_tx")]
    preserves = [ref.invariant("sqlite_wal_fk_and_rollback_safety")]
}

ael.Component("app") {
    title = "Application orchestrator"
    statement = "Coordinates atomic use cases, periodic polling workers, startup recovery, and Discord port calls."
    uses = [
        ael.Use(ref.component("config")) { purpose = "Read runtime tuning parameters" },
        ael.Use(ref.component("domain")) { purpose = "Evaluate pure domain transition and calculation rules" },
        ael.Use(ref.component("db")) { purpose = "Persist state changes inside immediate SQLite transactions" },
    ]
    forbids = [
        ael.Forbid(ref.component("discord")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("bootstrap")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("discord_js")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
    ]
}

ael.Component("discord") {
    title = "Discord adapter layer"
    statement = "Handles Discord slash commands, stateless component routing, embeds, modals, and gateway calls."
    uses = [
        ael.Use(ref.component("config")) { purpose = "Read channel and role snowflake IDs" },
        ael.Use(ref.component("domain")) { purpose = "Format domain identifiers and types for embeds" },
        ael.Use(ref.component("app")) { purpose = "Delegate all state mutations to application use cases" },
        ael.Use(ref.component("discord_js")) { purpose = "Communicate with the Discord API" },
    ]
    forbids = [
        ael.Forbid(ref.component("db")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("bootstrap")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("better_sqlite3")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
        ael.Forbid(ref.component("drizzle_orm")) { per = [ref.decision("layered_architecture_and_sqlite_outbox")] },
    ]
    satisfies = [ref.requirement("stateless_custom_id_routing")]
    preserves = [ref.invariant("stateless_custom_id_bounds")]
}

ael.Component("bootstrap") {
    title = "Application composition root"
    statement = "Wires configuration, SQLite persistence, polling workers, and the Discord client at startup."
    uses = [
        ael.Use(ref.component("config")) { purpose = "Load validated environment and map configuration" },
        ael.Use(ref.component("db")) { purpose = "Open the SQLite database handle" },
        ael.Use(ref.component("app")) { purpose = "Start the periodic recovery and polling worker" },
        ael.Use(ref.component("discord")) { purpose = "Create and connect the Discord bot client" },
    ]
}

impl.Bind(ref.component("config")) {
    owns = [impl.glob("src/config/**")]
}

impl.Bind(ref.component("domain")) {
    owns = [impl.glob("src/domain/**")]
}

impl.Bind(ref.component("db")) {
    owns = [impl.glob("src/db/**")]
}

impl.Bind(ref.component("app")) {
    owns = [impl.glob("src/app/**")]
}

impl.Bind(ref.component("discord")) {
    owns = [impl.glob("src/discord/**")]
}

impl.Bind(ref.component("bootstrap")) {
    owns = [impl.glob("src/index.ts")]
}

# --- Architectural decisions (matching docs/adr/0001..0003) ---

ael.Decision("ael_ci_verification") {
    title = "AEL plus test-bound CI verification"
    statement = "Enforce design conformance in CI by combining AEL static checks, Vitest execution, and CODEOWNERS."
    rationale = "AEL validates boundaries, anchors, and pins without running tests, so pairing it with Vitest and CODEOWNERS guarantees deterministic compliance."
    governs = [
        ref.component("config"),
        ref.component("domain"),
        ref.component("db"),
        ref.component("app"),
        ref.component("discord"),
    ]
    rejected_alternatives = {
        "ael_only": "ael check does not execute dynamic test assertions or judge prose claims.",
        "llm_ci_review": "Non-deterministic verdicts are too flaky and expensive for merge gates.",
    }
}

ael.Decision("openskill_linear_mmr") {
    title = "OpenSkill mu-linear MMR formula"
    statement = "Compute visible MMR linearly from OpenSkill mu starting at 1500 with scale 40 and floor 0."
    rationale = "Linear mu mapping delivers intuitive 1500-centered progression instead of the low-starting climb of conservative ordinal scores."
    governs = [
        ref.component("domain"),
        ref.requirement("req_rating_01"),
    ]
    rejected_alternatives = {
        "openskill_ordinal": "mu - 3*sigma starts far below 1500 and rises mainly as sigma shrinks, clashing with MKCentral lounge expectations.",
    }
}

ael.Decision("layered_architecture_and_sqlite_outbox") {
    title = "Layered architecture and SQLite outbox"
    statement = "Separate pure domain logic from SQLite immediate transactions and retry Discord side effects outside transactions."
    rationale = "Enforced layers enable deterministic domain tests while isolating Discord network I/O from SQLite write locks prevents SQLITE_BUSY and partial failures."
    governs = [
        ref.component("config"),
        ref.component("domain"),
        ref.component("db"),
        ref.component("app"),
        ref.component("discord"),
    ]
    rejected_alternatives = {
        "flat_discord_handlers": "Direct Drizzle queries inside handlers weaken boundary checks and allow concurrent race conditions.",
        "inline_discord_in_tx": "Holding SQLite write locks across Discord HTTP calls risks lock timeouts and state drift.",
    }
}

# --- Foundational implemented requirements & invariants ---

ael.Requirement("fail_fast_config_validation") {
    title = "Fail-fast configuration validation"
    statement = "Validate environment variables and map.yml with Zod at startup and abort immediately on errors."
}

ael.Invariant("unique_course_ids_in_map_config") {
    title = "Unique course IDs in map.yml"
    statement = "Every course entry in map.yml declares a unique slug and a per-course Record Holder role ID."
    category = "safety"
    scope = [ref.component("config")]
}

ael.Operation(ref.component("config"), "parse_env") {
    title = "Parse environment variables"
    statement = "Validates required Discord IDs and runtime settings and throws a Zod error on invalid input."
    satisfies = [ref.requirement("fail_fast_config_validation")]
}

ael.Operation(ref.component("config"), "parse_map_config") {
    title = "Parse map YAML configuration"
    statement = "Validates course entries, enforces unique course slugs, and requires per-course Record Holder role IDs."
    satisfies = [ref.requirement("fail_fast_config_validation")]
    preserves = [ref.invariant("unique_course_ids_in_map_config")]
}

impl.Bind(ref.component("config").operation("parse_env")) {
    code = [impl.symbol("parseEnv", "src/config/env.ts")]
    verified_by = [
        impl.symbol("config_validation::parses_valid_env_with_defaults"),
        impl.symbol("config_validation::rejects_missing_required_env_fields"),
    ]
}

impl.Bind(ref.component("config").operation("parse_map_config")) {
    code = [impl.symbol("parseMapConfig", "src/config/map.ts")]
    verified_by = [
        impl.symbol("config_validation::rejects_duplicate_course_ids_in_map_yaml"),
        impl.symbol("config_validation::parses_valid_map_yaml_with_per_course_record_holder_roles"),
    ]
}

impl.Bind(ref.invariant("unique_course_ids_in_map_config")) {
    verified_by = [
        impl.symbol("config_validation::rejects_duplicate_course_ids_in_map_yaml"),
        impl.symbol("config_validation::parses_valid_map_yaml_with_per_course_record_holder_roles"),
    ]
}

ael.Requirement("sqlite_wal_and_immediate_tx") {
    title = "SQLite WAL and immediate transactions"
    statement = "Configure SQLite with WAL, 5000ms busy timeout, foreign keys, and atomic BEGIN IMMEDIATE transactions."
}

ael.Invariant("sqlite_wal_fk_and_rollback_safety") {
    title = "SQLite WAL and rollback safety"
    statement = "Every database handle enforces WAL mode, busy_timeout 5000, foreign_keys ON, and full rollback on error."
    category = "safety"
    scope = [ref.component("db")]
}

ael.Operation(ref.component("db"), "open_database") {
    title = "Open SQLite database"
    statement = "Opens SQLite with WAL mode, 5000ms busy timeout, foreign key enforcement, and Drizzle schema bindings."
    satisfies = [ref.requirement("sqlite_wal_and_immediate_tx")]
    preserves = [ref.invariant("sqlite_wal_fk_and_rollback_safety")]
}

ael.Operation(ref.component("db"), "run_immediate_tx") {
    title = "Run immediate SQLite transaction"
    statement = "Executes a synchronous mutation callback inside BEGIN IMMEDIATE and rolls back completely on failure."
    satisfies = [ref.requirement("sqlite_wal_and_immediate_tx")]
    preserves = [ref.invariant("sqlite_wal_fk_and_rollback_safety")]
}

impl.Bind(ref.component("db").operation("open_database")) {
    code = [impl.symbol("openDatabase", "src/db/connection.ts")]
    verified_by = [impl.symbol("sqlite_connection::enables_wal_busy_timeout_and_foreign_keys")]
}

impl.Bind(ref.component("db").operation("run_immediate_tx")) {
    code = [impl.symbol("runImmediateTransaction", "src/db/connection.ts")]
    verified_by = [impl.symbol("sqlite_connection::rolls_back_immediate_transaction_on_error")]
}

impl.Bind(ref.invariant("sqlite_wal_fk_and_rollback_safety")) {
    verified_by = [
        impl.symbol("sqlite_connection::enables_wal_busy_timeout_and_foreign_keys"),
        impl.symbol("sqlite_connection::rolls_back_immediate_transaction_on_error"),
    ]
}

ael.Requirement("stateless_custom_id_routing") {
    title = "Stateless Discord customId routing"
    statement = "Encode and decode component customIds without in-memory collectors so interactions survive restarts."
}

ael.Invariant("stateless_custom_id_bounds") {
    title = "Stateless customId length and format"
    statement = "Every encoded customId uses valid colon-delimited segments and never exceeds Discord's 100-character limit."
    category = "safety"
    scope = [ref.component("discord")]
}

ael.Operation(ref.component("discord"), "codec_custom_id") {
    title = "Encode and decode customId"
    statement = "Serializes and parses colon-delimited customId tokens while rejecting malformed inputs and oversized strings."
    satisfies = [ref.requirement("stateless_custom_id_routing")]
    preserves = [ref.invariant("stateless_custom_id_bounds")]
}

impl.Bind(ref.component("discord").operation("codec_custom_id")) {
    code = [
        impl.symbol("encodeCustomId", "src/discord/customId.ts"),
        impl.symbol("decodeCustomId", "src/discord/customId.ts"),
    ]
    verified_by = [
        impl.symbol("stateless_custom_id::round_trips_domain_action_id_and_arg"),
        impl.symbol("stateless_custom_id::rejects_malformed_custom_ids"),
    ]
}

impl.Bind(ref.invariant("stateless_custom_id_bounds")) {
    verified_by = [
        impl.symbol("stateless_custom_id::round_trips_domain_action_id_and_arg"),
        impl.symbol("stateless_custom_id::rejects_malformed_custom_ids"),
    ]
}

# --- Startup, side-effect recovery, interaction routing, and persistent panels ---

ael.Requirement("startup_database_initialization") {
    title = "Startup database initialization"
    statement = "Apply migrations, seed one active Season, and sync Courses from map.yml before connecting to Discord."
}

ael.Requirement("discord_side_effect_recovery") {
    title = "Discord side-effect recovery"
    statement = "Retry incomplete Discord side effects from SQLite on every polling tick and at startup until they succeed."
}

ael.Requirement("admin_log_error_notification") {
    title = "Admin log error notification"
    statement = "Forward uncaught errors to the admin log channel without flooding it with repeats."
}

ael.Requirement("slash_command_registration") {
    title = "Slash command registration"
    statement = "Register all twelve slash commands of the specification on the configured server."
}

ael.Requirement("staff_only_operations") {
    title = "Staff-only operations"
    statement = "Allow admin commands and Staff components only for members holding the configured Staff role."
}

ael.Requirement("persistent_panel_setup") {
    title = "Persistent panel setup"
    statement = "Let Staff install, refresh, or recreate the queue, rotation, and TA ranking panels with /admin setup."
}

ael.Requirement("graceful_shutdown") {
    title = "Graceful shutdown"
    statement = "On SIGTERM or SIGINT, stop the polling worker and interactions, disconnect Discord, and close SQLite in that order."
}

ael.Operation(ref.component("app"), "initialize_database") {
    title = "Initialize database at startup"
    statement = "Idempotently migrates the schema, seeds the default Season, and upserts Courses from map.yml."
    satisfies = [ref.requirement("startup_database_initialization")]
}

ael.Operation(ref.component("app"), "process_outbox") {
    title = "Process Discord outbox"
    statement = "Executes due Discord side effects outside transactions and reschedules failures with capped backoff."
    satisfies = [ref.requirement("discord_side_effect_recovery")]
}

ael.Operation(ref.component("app"), "run_polling_tick") {
    title = "Run polling tick"
    statement = "Runs every registered periodic task once, isolating failures and skipping overlapping ticks."
    satisfies = [ref.requirement("discord_side_effect_recovery")]
}

ael.Operation(ref.component("app"), "report_error") {
    title = "Report unexpected error"
    statement = "Logs an unexpected error and forwards it to the admin log channel without ever throwing."
    satisfies = [ref.requirement("admin_log_error_notification")]
}

ael.Operation(ref.component("app"), "setup_panels") {
    title = "Set up persistent panels"
    statement = "Queues and publishes the three persistent embeds, editing stored messages or recreating deleted ones."
    satisfies = [ref.requirement("persistent_panel_setup")]
}

ael.Operation(ref.component("app"), "shut_down") {
    title = "Shut down gracefully"
    statement = "Lets running work finish, then disconnects Discord and closes SQLite, abandoning steps that hang."
    satisfies = [ref.requirement("graceful_shutdown")]
}

ael.Operation(ref.component("discord"), "build_commands") {
    title = "Build slash command definitions"
    statement = "Builds the registration payload for all twelve slash commands."
    satisfies = [ref.requirement("slash_command_registration")]
}

ael.Operation(ref.component("discord"), "route_interaction") {
    title = "Route Discord interaction"
    statement = "Dispatches commands, buttons, select menus, and modals statelessly after checking Staff access."
    satisfies = [
        ref.requirement("stateless_custom_id_routing"),
        ref.requirement("staff_only_operations"),
    ]
}

impl.Bind(ref.component("app").operation("initialize_database")) {
    code = [impl.symbol("initializeDatabase", "src/app/startup.ts")]
    verified_by = [
        impl.symbol("startup_initialization::migrates_and_seeds_one_active_season_across_restarts"),
        impl.symbol("startup_initialization::syncs_course_changes_from_map_config_and_deactivates_removed_courses"),
    ]
}

impl.Bind(ref.component("app").operation("process_outbox")) {
    code = [impl.symbol("Outbox", "src/app/outbox.ts")]
    verified_by = [
        impl.symbol("discord_outbox::retries_failed_effects_with_backoff_until_success_after_restart"),
        impl.symbol("discord_outbox::executes_each_completed_effect_only_once"),
        impl.symbol("discord_outbox::continues_with_other_effects_when_one_fails"),
        impl.symbol("discord_outbox::reports_every_failure_and_flags_every_fifth_for_staff"),
        impl.symbol("discord_outbox::retries_effects_still_in_backoff_when_recovering_at_startup"),
        impl.symbol("discord_outbox::syncs_the_current_record_holder_even_when_retries_run_out_of_order"),
        impl.symbol("discord_outbox::leaves_the_remaining_effects_for_the_next_start_when_stopped"),
    ]
}

impl.Bind(ref.component("app").operation("run_polling_tick")) {
    code = [impl.symbol("PollingWorker", "src/app/worker.ts")]
    verified_by = [
        impl.symbol("polling_worker::runs_remaining_tasks_and_reports_when_one_fails"),
        impl.symbol("polling_worker::skips_a_tick_while_the_previous_one_is_still_running"),
        impl.symbol("polling_worker::runs_once_more_for_work_requested_during_a_tick"),
        impl.symbol("polling_worker::stops_after_the_running_task_and_never_starts_another"),
    ]
}

impl.Bind(ref.component("app").operation("shut_down")) {
    code = [impl.symbol("GracefulShutdown", "src/app/shutdown.ts")]
    verified_by = [
        impl.symbol("graceful_shutdown::finishes_running_work_then_disconnects_discord_then_closes_sqlite"),
        impl.symbol("graceful_shutdown::runs_once_when_signalled_repeatedly"),
        impl.symbol("graceful_shutdown::still_closes_sqlite_when_a_step_hangs_or_fails"),
    ]
}

impl.Bind(ref.component("app").operation("report_error")) {
    code = [impl.symbol("ErrorReporter", "src/app/errorReporter.ts")]
    verified_by = [
        impl.symbol("error_reporter::sends_context_and_message_to_the_admin_log_within_discord_length_limit"),
        impl.symbol("error_reporter::logs_every_error_but_notifies_a_repeating_one_once_per_ten_minutes"),
        impl.symbol("error_reporter::does_not_throw_when_the_admin_log_is_unreachable"),
        impl.symbol("error_reporter::notifies_a_repeated_error_again_if_the_first_notification_failed"),
    ]
}

impl.Bind(ref.component("app").operation("setup_panels")) {
    code = [impl.symbol("setupPanels", "src/app/panels.ts")]
    verified_by = [
        impl.symbol("persistent_panels::posts_one_panel_per_channel_and_edits_them_on_rerun"),
        impl.symbol("persistent_panels::recreates_a_deleted_panel_and_keeps_using_the_new_message"),
        impl.symbol("persistent_panels::does_not_post_duplicates_when_setup_runs_concurrently"),
        impl.symbol("persistent_panels::reports_a_failed_panel_and_recovers_it_from_the_outbox"),
    ]
}

impl.Bind(ref.component("discord").operation("build_commands")) {
    code = [impl.symbol("buildCommandPayloads", "src/discord/commands.ts")]
    verified_by = [impl.symbol("slash_command_definitions::registers_all_twelve_commands_from_the_spec")]
}

impl.Bind(ref.component("discord").operation("route_interaction")) {
    code = [impl.symbol("InteractionRouter", "src/discord/router.ts")]
    verified_by = [
        impl.symbol("interaction_router::dispatches_each_interaction_kind_by_command_or_custom_id"),
        impl.symbol("interaction_router::rejects_non_staff_from_admin_commands_and_staff_components"),
        impl.symbol("interaction_router::answers_interactions_without_a_handler"),
        impl.symbol("interaction_router::reports_handler_errors_and_tells_the_user_even_after_a_deferred_reply"),
        impl.symbol("interaction_router::finishes_running_interactions_and_ignores_new_ones_when_stopped"),
    ]
}
