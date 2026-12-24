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

impl.Bind(ref.invariant("inv_ta_01")) {
    unverified = [impl.Gap { reason = "Pending TA submission validation implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_ta_02")) {
    unverified = [impl.Gap { reason = "Pending TA BAN eligibility implementation and Vitest verifier" }]
}
