import ael
import ael.impl as impl
import ael.ref as ref

ael.Requirement("req_player_01") {
    title = "Player registration and Player ID"
    statement = "Register a Discord user 1:1 with an immutable sequential Player ID, mutable IGN, and 1500 initial MMR."
}

ael.Requirement("req_player_02") {
    title = "Player IGN updates"
    statement = "Allow registered Players to update their GT7 display IGN via slash command while permitting duplicate IGNs."
}

ael.Requirement("req_player_03") {
    title = "Public Player status embed"
    statement = "Display public status embeds showing Discord name, IGN, Player ID, current MMR, peak MMR, last race, and wins."
}

ael.Requirement("req_player_04") {
    title = "Paginated Player session history"
    statement = "Display up to five recent completed Sessions per Player with stateless pagination and final standings."
}

ael.Invariant("inv_player_01") {
    title = "Persistent Player identity across rejoins"
    statement = "A Player's Player ID, MMR, Penalty Level, and Queue Restriction persist permanently by Discord user ID."
    category = "safety"
    scope = [ref.component("app"), ref.component("db")]
}

ael.Invariant("inv_player_02") {
    title = "Public status hides disciplinary state"
    statement = "Public status embeds never expose Penalty Level, Queue Restriction, or Queue Cooldown details."
    category = "security"
    scope = [ref.component("discord")]
}

ael.Operation(ref.component("app"), "register_player") {
    title = "Register new Player"
    statement = "Creates a Player linked 1:1 to a Discord ID with initial Season rating and rejects duplicate registration."
    satisfies = [ref.requirement("req_player_01")]
    preserves = [ref.invariant("inv_player_01")]
}

ael.Operation(ref.component("app"), "update_player_ign") {
    title = "Update Player IGN"
    statement = "Updates the validated IGN of an existing Player without altering their Player ID or rating state."
    satisfies = [ref.requirement("req_player_02")]
    preserves = [ref.invariant("inv_player_01")]
}

ael.Operation(ref.component("discord"), "render_player_status") {
    title = "Render public Player status"
    statement = "Formats the seven public Player statistics into an embed while excluding all disciplinary fields."
    satisfies = [ref.requirement("req_player_03")]
    preserves = [ref.invariant("inv_player_02")]
}

ael.Operation(ref.component("app"), "read_session_history") {
    title = "Read Player session history"
    statement = "Reads one page of a Player's five latest completed Sessions with final standings, clamping the page index."
    satisfies = [ref.requirement("req_player_04")]
}

ael.Operation(ref.component("discord"), "render_session_history") {
    title = "Render Player session history"
    statement = "Displays up to five completed Sessions with stateless pagination buttons and MMR deltas."
    satisfies = [ref.requirement("req_player_04")]
}

impl.Bind(ref.component("app").operation("register_player")) {
    code = [impl.symbol("registerPlayer", "src/app/players.ts")]
    verified_by = [
        impl.symbol("player_registration::issues_sequential_player_ids_and_the_initial_season_rating"),
        impl.symbol("player_registration::rejects_igns_that_are_empty_too_long_or_contain_mentions"),
        impl.symbol("player_commands::answers_registration_and_ign_changes_only_to_the_caller"),
    ]
}

impl.Bind(ref.component("app").operation("update_player_ign")) {
    code = [impl.symbol("updatePlayerIgn", "src/app/players.ts")]
    verified_by = [
        impl.symbol("player_registration::updates_only_the_ign_and_allows_duplicates"),
        impl.symbol("player_commands::answers_registration_and_ign_changes_only_to_the_caller"),
    ]
}

impl.Bind(ref.component("discord").operation("render_player_status")) {
    code = [impl.symbol("renderPlayerStatus", "src/discord/players.ts")]
    verified_by = [
        impl.symbol("player_commands::shows_exactly_the_seven_public_fields_and_no_disciplinary_state"),
        impl.symbol("player_commands::shows_another_player_even_after_they_left_the_server"),
        impl.symbol("player_commands::tells_only_the_caller_when_the_target_is_not_registered"),
    ]
}

impl.Bind(ref.component("app").operation("read_session_history")) {
    code = [
        impl.symbol("findSessionHistory", "src/app/sessionHistory.ts"),
        impl.symbol("turnHistoryPage", "src/app/sessionHistory.ts"),
    ]
    verified_by = [
        impl.symbol("session_history::lists_the_five_latest_completed_sessions_newest_first"),
        impl.symbol("session_history::leaves_out_sessions_that_are_not_completed_or_belong_to_others"),
        impl.symbol("session_history::shows_the_final_standings_with_dnfs_last_and_the_mmr_of_that_session"),
        impl.symbol("session_history::clamps_pages_outside_the_history"),
        impl.symbol("session_history::tells_unregistered_users_from_players_without_sessions"),
    ]
}

impl.Bind(ref.component("discord").operation("render_session_history")) {
    code = [impl.symbol("renderHistoryPage", "src/discord/sessionHistory.ts")]
    verified_by = [
        impl.symbol("session_history_command::shows_the_session_with_its_course_date_and_final_standings"),
        impl.symbol("session_history_command::turns_pages_from_the_custom_id_alone_and_stops_at_both_ends"),
        impl.symbol("session_history_command::fits_the_largest_session_with_the_longest_igns_into_one_embed"),
        impl.symbol("session_history_command::tells_only_the_caller_when_there_is_nothing_to_show"),
    ]
}

impl.Bind(ref.invariant("inv_player_01")) {
    verified_by = [
        impl.symbol("player_registration::keeps_player_id_rating_and_discipline_when_a_rejoining_user_registers_again"),
        impl.symbol("player_registration::updates_only_the_ign_and_allows_duplicates"),
    ]
}

impl.Bind(ref.invariant("inv_player_02")) {
    verified_by = [
        impl.symbol("player_commands::shows_exactly_the_seven_public_fields_and_no_disciplinary_state"),
    ]
}
