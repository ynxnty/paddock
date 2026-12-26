import ael
import ael.impl as impl
import ael.ref as ref

ael.Requirement("req_rotation_01") {
    title = "Weekly two-slot Map Rotation"
    statement = "Promote next week's three Courses to current every Monday 00:00 JST and draw three new next-week Courses."
}

ael.Requirement("req_rotation_02") {
    title = "Auto-updated rotation channel embed"
    statement = "Keep the rotation channel persistent embed synchronized with both current and next week's three Courses."
}

ael.Requirement("req_rotation_03") {
    title = "Staff manual rotation control"
    statement = "Allow Staff to inspect or manually reroll the active Map Rotation in emergencies."
}

ael.Invariant("inv_rotation_01") {
    title = "No consecutive weekly Course repeats"
    statement = "Drawing next week's three Courses excludes the three Courses in the newly promoted current week when possible."
    category = "safety"
    scope = [ref.component("domain")]
}

ael.Invariant("inv_rotation_02") {
    title = "Session rotation snapshot immutability"
    statement = "Each Session freezes the current week's three Courses at creation so weekly rollovers never alter active votes."
    category = "safety"
    scope = [ref.component("app")]
}

ael.Operation(ref.component("domain"), "draw_next_rotation") {
    title = "Draw next week's Courses"
    statement = "Selects three active Courses for next week while excluding the current week's Courses when at least six exist."
    satisfies = [ref.requirement("req_rotation_01")]
    preserves = [ref.invariant("inv_rotation_01")]
}

ael.Operation(ref.component("app"), "advance_map_rotation") {
    title = "Advance or reroll Map Rotation"
    statement = "Promotes or rerolls weekly Course slots atomically and schedules an update to the persistent rotation embed."
    satisfies = [
        ref.requirement("req_rotation_01"),
        ref.requirement("req_rotation_02"),
        ref.requirement("req_rotation_03"),
    ]
    preserves = [ref.invariant("inv_rotation_02")]
}

impl.Bind(ref.component("domain").operation("draw_next_rotation")) {
    code = [impl.symbol("drawRotationCourses", "src/domain/rotation.ts")]
    verified_by = [
        impl.symbol("rotation_draw::never_repeats_the_previous_week_when_six_or_more_courses_are_active"),
        impl.symbol("rotation_draw::repeats_only_as_many_courses_as_necessary_when_fewer_than_six_are_active"),
        impl.symbol("rotation_draw::can_draw_every_eligible_course"),
        impl.symbol("rotation_draw::gives_up_the_least_important_group_first_when_courses_run_out"),
        impl.symbol("rotation_draw::rejects_a_draw_with_fewer_than_three_active_courses"),
    ]
}

impl.Bind(ref.component("app").operation("advance_map_rotation")) {
    code = [
        impl.symbol("advanceMapRotation", "src/app/rotation.ts"),
        impl.symbol("runRotationAction", "src/app/rotation.ts"),
    ]
    verified_by = [
        impl.symbol("map_rotation::creates_both_weeks_on_first_start_and_publishes_them_with_laps"),
        impl.symbol("map_rotation::promotes_next_week_once_at_monday_midnight_in_japan"),
        impl.symbol("map_rotation::catches_up_after_being_offline_for_several_weeks"),
        impl.symbol("map_rotation::draws_only_active_courses"),
        impl.symbol("map_rotation::moves_the_ta_ranking_to_the_promoted_courses"),
        impl.symbol("map_rotation::publishes_a_rollover_after_discord_recovers"),
        impl.symbol("map_rotation::view_refreshes_the_panel_without_changing_the_courses"),
        impl.symbol("map_rotation::reroll_replaces_both_weeks_without_repeating_any_consecutive_week"),
        impl.symbol("map_rotation::reroll_changes_the_current_week_even_with_only_six_active_courses"),
        impl.symbol("rotation_week::starts_every_monday_at_midnight_in_japan"),
        impl.symbol("map_rotation::reroll_keeps_the_new_courses_when_the_panel_update_fails"),
    ]
}

impl.Bind(ref.invariant("inv_rotation_01")) {
    verified_by = [
        impl.symbol("rotation_draw::never_repeats_the_previous_week_when_six_or_more_courses_are_active"),
        impl.symbol("rotation_draw::repeats_only_as_many_courses_as_necessary_when_fewer_than_six_are_active"),
        impl.symbol("map_rotation::promotes_next_week_once_at_monday_midnight_in_japan"),
        impl.symbol("map_rotation::reroll_replaces_both_weeks_without_repeating_any_consecutive_week"),
    ]
}

impl.Bind(ref.invariant("inv_rotation_02")) {
    verified_by = [
        impl.symbol("matchmaking::keeps_the_courses_of_a_session_across_a_weekly_rollover_and_a_reroll"),
        impl.symbol("matchmaking::uses_the_new_week_from_midnight_even_before_the_next_polling_tick"),
    ]
}
