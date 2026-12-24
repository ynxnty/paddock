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

impl.Bind(ref.invariant("inv_rotation_01")) {
    unverified = [impl.Gap { reason = "Pending rotation draw implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_rotation_02")) {
    unverified = [impl.Gap { reason = "Pending session snapshot implementation and Vitest verifier" }]
}
