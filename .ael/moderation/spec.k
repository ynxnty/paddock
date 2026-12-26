import ael
import ael.impl as impl
import ael.ref as ref

ael.Requirement("req_mod_01") {
    title = "Automatic DNF and host timeout penalty"
    statement = "Increment Penalty Level by one for unresponsive ROOM_SETUP Hosts and DNF Players on Session completion."
}

ael.Requirement("req_mod_02") {
    title = "Session conduct reporting and adjudication"
    statement = "Allow Session participants to report malicious or unclean driving with video proof for Staff adjudication."
}

ael.Requirement("req_mod_03") {
    title = "Graduated Penalty Level restrictions"
    statement = "Map Penalty Levels 1 through 5 to warning, 24h, 3d, 7d, and indefinite Queue Restrictions."
}

ael.Requirement("req_mod_04") {
    title = "Thirty-day Penalty Level decay"
    statement = "Automatically decrement Penalty Levels 1 through 4 by one after each 30-day violation-free interval."
}

ael.Requirement("req_mod_05") {
    title = "Staff manual Penalty Level override"
    statement = "Allow Staff to set any Penalty Level 0 through 5 while recalculating restriction expiry and decay timestamp."
}

ael.Requirement("req_mod_06") {
    title = "DM notification with channel fallback"
    statement = "Deliver disciplinary and TA notices via DM and fall back to mentioning the Player in the notification channel."
}

ael.Invariant("inv_mod_01") {
    title = "Report participant, window, and uniqueness guards"
    statement = "Reject Reports from non-participants, self-reports, submissions past 48 hours, and duplicate reporter-target-session entries."
    category = "safety"
    scope = [ref.component("domain"), ref.component("app")]
}

ael.Invariant("inv_mod_02") {
    title = "Additive Queue Restriction extension"
    statement = "Stack additional Queue Restrictions from max(now, existing_expiry) plus the new level duration, or indefinite at level 5."
    category = "safety"
    scope = [ref.component("domain")]
}

ael.Invariant("inv_mod_03") {
    title = "Exclude level 5 BAN from decay"
    statement = "Penalty Level 5 indefinite Queue Restrictions never auto-decay and require explicit Staff intervention to lift."
    category = "safety"
    scope = [ref.component("domain")]
}

ael.Operation(ref.component("domain"), "apply_penalty_and_decay") {
    title = "Apply Penalty Level and decay rules"
    statement = "Computes updated Penalty Levels, stacked Queue Restriction timestamps, and 30-day decay for levels 1 through 4."
    satisfies = [
        ref.requirement("req_mod_01"),
        ref.requirement("req_mod_03"),
        ref.requirement("req_mod_04"),
        ref.requirement("req_mod_05"),
    ]
    preserves = [
        ref.invariant("inv_mod_02"),
        ref.invariant("inv_mod_03"),
    ]
}

ael.Operation(ref.component("app"), "submit_and_adjudicate_report") {
    title = "Submit and adjudicate conduct Report"
    statement = "Validates Report eligibility, records Staff verdicts, applies malicious penalties or warnings, and notifies Players."
    satisfies = [
        ref.requirement("req_mod_02"),
        ref.requirement("req_mod_06"),
    ]
    preserves = [ref.invariant("inv_mod_01")]
}

ael.Operation(ref.component("app"), "record_violation") {
    title = "Record a Player violation"
    statement = "Raises the Penalty Level inside the caller's transaction, records the event, and queues the Player's notice."
    satisfies = [
        ref.requirement("req_mod_03"),
        ref.requirement("req_mod_06"),
    ]
    preserves = [ref.invariant("inv_mod_02")]
}

ael.Operation(ref.component("app"), "set_penalty_level") {
    title = "Set Penalty Level manually"
    statement = "Replaces a Player's Penalty Level for Staff, notifies the Player, and queues an audit log entry."
    satisfies = [ref.requirement("req_mod_05")]
}

ael.Operation(ref.component("app"), "decay_penalties") {
    title = "Decay due Penalty Levels"
    statement = "Lowers every Penalty Level from 1 through 4 that completed a 30-day violation-free interval."
    satisfies = [ref.requirement("req_mod_04")]
    preserves = [ref.invariant("inv_mod_03")]
}

ael.Operation(ref.component("discord"), "deliver_player_notice") {
    title = "Deliver Player notice"
    statement = "Sends a notice by DM and mentions the Player in the notification channel when the DM fails."
    satisfies = [ref.requirement("req_mod_06")]
}

impl.Bind(ref.component("domain").operation("apply_penalty_and_decay")) {
    code = [
        impl.symbol("addPenalty", "src/domain/penalty.ts"),
        impl.symbol("overridePenalty", "src/domain/penalty.ts"),
        impl.symbol("decayPenalty", "src/domain/penalty.ts"),
        impl.symbol("isQueueRestricted", "src/domain/penalty.ts"),
    ]
    verified_by = [
        impl.symbol("penalty_rules::raises_one_level_per_violation_with_the_restriction_of_the_new_level"),
        impl.symbol("penalty_rules::restricts_until_the_expiry_and_not_at_levels_zero_and_one"),
        impl.symbol("penalty_rules::restarts_the_restriction_and_the_decay_interval_on_a_staff_override"),
        impl.symbol("penalty_rules::accepts_only_levels_zero_to_five"),
    ]
}

impl.Bind(ref.component("app").operation("submit_and_adjudicate_report")) {
    code = [
        impl.symbol("submitReport", "src/app/reports.ts"),
        impl.symbol("reviewReport", "src/app/reports.ts"),
        impl.symbol("recordWarning", "src/app/penalties.ts"),
        impl.symbol("renderReportReview", "src/discord/report.ts"),
    ]
    verified_by = [
        impl.symbol("report_video_url::accepts_web_links_of_any_site_and_rejects_anything_else"),
        impl.symbol("report_video_url::rejects_a_link_too_long_to_show_to_staff"),
        impl.symbol("session_reports::sends_an_accepted_report_to_staff_and_tells_nobody_else"),
        impl.symbol("session_reports::raises_the_penalty_level_for_malicious_driving_without_touching_mmr"),
        impl.symbol("session_reports::only_warns_about_unclean_driving_and_keeps_the_decay_interval"),
        impl.symbol("session_reports::settles_overdue_decay_before_recording_a_warning"),
        impl.symbol("session_reports::keeps_a_rejected_report_without_any_penalty_or_notice"),
        impl.symbol("session_reports::applies_only_the_first_of_two_verdicts"),
        impl.symbol("discord_gateway::posts_a_report_to_the_report_channel"),
        impl.symbol("report_submit_command::passes_the_input_on_and_confirms_only_to_the_reporter"),
        impl.symbol("report_submit_command::explains_each_refusal"),
        impl.symbol("report_review::shows_staff_the_evidence_with_buttons_only_while_pending"),
        impl.symbol("report_review::says_what_an_approval_does_for_each_category"),
        impl.symbol("report_review::passes_the_verdict_on_and_replaces_the_buttons_with_the_result"),
        impl.symbol("report_review::refreshes_the_message_and_tells_staff_when_someone_else_reviewed_first"),
    ]
}

impl.Bind(ref.component("app").operation("record_violation")) {
    code = [impl.symbol("recordViolation", "src/app/penalties.ts")]
    verified_by = [
        impl.symbol("player_penalties::escalates_repeated_violations_and_notifies_the_player_each_time"),
        impl.symbol("player_penalties::leaves_no_penalty_or_notice_when_the_surrounding_transaction_fails"),
        impl.symbol("player_penalties::settles_overdue_decay_before_counting_a_new_violation"),
    ]
}

impl.Bind(ref.component("app").operation("set_penalty_level")) {
    code = [impl.symbol("setPenaltyLevel", "src/app/penalties.ts")]
    verified_by = [
        impl.symbol("player_penalties::lets_staff_set_any_level_and_records_who_did_it"),
        impl.symbol("player_penalties::words_a_reduction_to_level_one_as_a_change_and_not_as_a_warning"),
        impl.symbol("penalty_rules::reads_player_ids_as_staff_type_them"),
        impl.symbol("player_penalties::changes_nothing_when_the_target_does_not_exist"),
        impl.symbol("admin_penalty_command::passes_the_input_on_and_shows_the_new_restriction_only_to_staff"),
        impl.symbol("admin_penalty_command::explains_the_player_id_format_when_the_target_is_not_found"),
    ]
}

impl.Bind(ref.component("app").operation("decay_penalties")) {
    code = [impl.symbol("decayPenalties", "src/app/penalties.ts")]
    verified_by = [impl.symbol("player_penalties::decays_every_due_player_once_and_never_a_banned_one")]
}

impl.Bind(ref.component("discord").operation("deliver_player_notice")) {
    code = [impl.symbol("createDiscordGateway", "src/discord/bot.ts")]
    verified_by = [
        impl.symbol("discord_gateway::sends_a_notice_by_dm_and_mentions_the_player_in_the_channel_only_when_the_dm_fails"),
        impl.symbol("discord_gateway::surfaces_a_notice_that_neither_dm_nor_channel_accepts_so_it_is_retried"),
    ]
}

impl.Bind(ref.invariant("inv_mod_01")) {
    verified_by = [
        impl.symbol("report_eligibility::accepts_a_report_until_exactly_48_hours_after_completion"),
        impl.symbol("report_eligibility::accepts_only_two_different_participants_and_no_duplicate"),
        impl.symbol("session_reports::rejects_outsiders_self_reports_and_targets_outside_the_session"),
        impl.symbol("session_reports::rejects_reports_later_than_48_hours_after_completion"),
        impl.symbol("session_reports::accepts_reports_only_about_completed_sessions"),
        impl.symbol("session_reports::rejects_a_repeated_report_of_the_same_target_in_the_same_session"),
    ]
}

impl.Bind(ref.invariant("inv_mod_02")) {
    verified_by = [
        impl.symbol("penalty_rules::stacks_a_new_restriction_on_the_one_still_running"),
        impl.symbol("penalty_rules::makes_the_restriction_indefinite_at_level_five_even_while_restricted"),
    ]
}

impl.Bind(ref.invariant("inv_mod_03")) {
    verified_by = [
        impl.symbol("penalty_rules::decays_levels_one_to_four_once_per_thirty_days"),
        impl.symbol("penalty_rules::never_decays_level_five"),
        impl.symbol("player_penalties::decays_every_due_player_once_and_never_a_banned_one"),
    ]
}
