import ael
import ael.impl as impl
import ael.ref as ref

ael.Requirement("req_ta_01") {
    title = "Time Attack submission with proof"
    statement = "Allow eligible Players to submit course lap times and YouTube video proof for any active Course."
}

ael.Requirement("req_ta_02") {
    title = "Staff Time Attack review flow"
    statement = "Route TA submissions to Staff approval buttons and notify submitters with reasons when rejected."
}

ael.Requirement("req_ta_03") {
    title = "Current rotation TA leaderboard embed"
    statement = "Display each Player's personal best ranking for the current week's three Courses in the TA ranking channel."
}

ael.Requirement("req_ta_04") {
    title = "Per-course Record Holder role sync"
    statement = "Grant each Course's record_holder_role_id to its fastest approved Player with earliest-submission tiebreaking."
}

ael.Requirement("req_ta_05") {
    title = "Staff TA record revocation"
    statement = "Allow Staff to revoke an approved Time Attack Record and immediately recompute rankings and Record Holder roles."
}

ael.Invariant("inv_ta_01") {
    title = "Reject duplicate pending or slower TA"
    statement = "Reject TA submissions when the Player already has a PENDING entry or fails to beat their approved PB."
    category = "safety"
    scope = [ref.component("domain"), ref.component("app")]
}

ael.Invariant("inv_ta_02") {
    title = "Block new TA while keeping history on BAN"
    statement = "Block new TA submissions for Penalty Level 5 Players while preserving existing records unless Staff revokes them."
    category = "safety"
    scope = [ref.component("domain"), ref.component("app")]
}

ael.Operation(ref.component("app"), "submit_time_attack") {
    title = "Submit Time Attack entry"
    statement = "Validates course, time, YouTube URL, PB improvement, and BAN status before queuing Staff review."
    satisfies = [ref.requirement("req_ta_01")]
    preserves = [
        ref.invariant("inv_ta_01"),
        ref.invariant("inv_ta_02"),
    ]
}

ael.Operation(ref.component("app"), "review_or_revoke_time_attack") {
    title = "Approve, reject, or revoke TA record"
    statement = "Updates submission status, notifies rejected submitters, and synchronizes leaderboards and per-course Record Holder roles."
    satisfies = [
        ref.requirement("req_ta_02"),
        ref.requirement("req_ta_03"),
        ref.requirement("req_ta_04"),
        ref.requirement("req_ta_05"),
    ]
}

impl.Bind(ref.component("app").operation("submit_time_attack")) {
    code = [
        impl.symbol("submitTimeAttack", "src/app/timeAttack.ts"),
        impl.symbol("listCourseChoices", "src/app/timeAttack.ts"),
    ]
    verified_by = [
        impl.symbol("time_attack_input::normalizes_lap_times_to_milliseconds"),
        impl.symbol("time_attack_input::rejects_lap_times_in_any_other_format"),
        impl.symbol("time_attack_input::accepts_every_kind_of_youtube_video_link"),
        impl.symbol("time_attack_input::rejects_links_that_are_not_youtube_videos"),
        impl.symbol("time_attack::sends_an_accepted_submission_to_staff_review"),
        impl.symbol("time_attack::rejects_invalid_input_and_unregistered_players_without_saving"),
        impl.symbol("time_attack::accepts_any_active_course_but_no_inactive_one"),
        impl.symbol("time_attack::finds_course_choices_by_id_or_name"),
        impl.symbol("ta_submit_command::passes_the_input_on_and_confirms_only_to_the_player"),
        impl.symbol("ta_submit_command::explains_each_refusal"),
        impl.symbol("ta_submit_command::suggests_at_most_25_courses"),
    ]
}

impl.Bind(ref.component("app").operation("review_or_revoke_time_attack")) {
    code = [
        impl.symbol("reviewTimeAttack", "src/app/timeAttack.ts"),
        impl.symbol("revokeTimeAttack", "src/app/timeAttack.ts"),
        impl.symbol("listCourseRanking", "src/db/repositories/timeAttacks.ts"),
        impl.symbol("findRecordHolder", "src/db/repositories/timeAttacks.ts"),
        impl.symbol("renderTaReview", "src/discord/timeAttack.ts"),
    ]
    verified_by = [
        impl.symbol("time_attack::ranks_each_players_personal_best_and_keeps_the_full_history"),
        impl.symbol("time_attack::limits_the_ranking_and_follows_the_current_rotation"),
        impl.symbol("time_attack::shows_a_changed_ign_in_the_ranking"),
        impl.symbol("time_attack::gives_the_record_holder_role_to_the_earliest_submission_of_the_fastest_time"),
        impl.symbol("time_attack::tells_the_player_the_result_and_the_rejection_reason"),
        impl.symbol("time_attack::applies_only_the_first_of_two_reviews"),
        impl.symbol("time_attack::revokes_a_record_and_recomputes_the_ranking_and_record_holder"),
        impl.symbol("time_attack::leaves_nobody_as_record_holder_when_the_only_record_is_revoked"),
        impl.symbol("time_attack::revokes_only_approved_records_and_only_once"),
        impl.symbol("discord_gateway::posts_a_time_attack_submission_to_the_approval_channel"),
        impl.symbol("discord_gateway::moves_the_record_holder_role_from_every_other_member_to_the_holder"),
        impl.symbol("discord_gateway::takes_the_role_from_the_previous_holder_before_discord_js_has_cached_it"),
        impl.symbol("ta_review::shows_staff_the_evidence_with_buttons_only_while_pending"),
        impl.symbol("ta_review::approves_and_replaces_the_buttons_with_the_result"),
        impl.symbol("ta_review::refreshes_the_message_and_tells_staff_when_someone_else_reviewed_first"),
        impl.symbol("ta_review::asks_for_a_reason_before_rejecting"),
        impl.symbol("admin_ta_revoke_command::revokes_the_given_record_and_answers_only_staff"),
        impl.symbol("admin_ta_revoke_command::explains_why_a_record_cannot_be_revoked"),
        impl.symbol("panel_rendering::renders_the_ta_ranking_panel_for_current_courses_and_without_rotation"),
        impl.symbol("panel_rendering::splits_a_ranking_that_exceeds_the_field_length_of_discord"),
    ]
}

impl.Bind(ref.invariant("inv_ta_01")) {
    verified_by = [
        impl.symbol("time_attack_eligibility::requires_a_time_strictly_faster_than_the_approved_best"),
        impl.symbol("time_attack::rejects_a_second_pending_submission_only_for_the_same_player_and_course"),
        impl.symbol("time_attack::rejects_a_time_that_does_not_beat_the_approved_personal_best"),
    ]
}

impl.Bind(ref.invariant("inv_ta_02")) {
    verified_by = [
        impl.symbol("time_attack_eligibility::blocks_a_second_pending_submission_and_only_penalty_level_5"),
        impl.symbol("time_attack::blocks_banned_players_but_keeps_their_approved_records"),
    ]
}
