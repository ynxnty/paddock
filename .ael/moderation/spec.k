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

impl.Bind(ref.invariant("inv_mod_01")) {
    unverified = [impl.Gap { reason = "Pending Report eligibility validation implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_mod_02")) {
    unverified = [impl.Gap { reason = "Pending Queue Restriction stacking implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_mod_03")) {
    unverified = [impl.Gap { reason = "Pending Penalty Level decay implementation and Vitest verifier" }]
}
