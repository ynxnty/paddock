import ael
import ael.impl as impl
import ael.ref as ref

ael.Requirement("req_rating_01") {
    title = "OpenSkill Plackett-Luce MMR calculation"
    statement = "Update Season mu and sigma using OpenSkill Plackett-Luce and map mu linearly to 1500-centered MMR."
}

ael.Requirement("req_rating_02") {
    title = "Tied last place for multiple DNFs"
    statement = "Pass all DNF Players in a completed Session to OpenSkill as tied for last place."
}

ael.Invariant("inv_rating_01") {
    title = "Apply rating updates once on completion"
    statement = "Apply MMR and win updates atomically once when a Session completes, never on CANCELLED or later Reports."
    category = "safety"
    scope = [ref.component("domain"), ref.component("app")]
}

ael.Operation(ref.component("domain"), "calculate_mmr_from_mu") {
    title = "Convert OpenSkill mu to MMR"
    statement = "Maps OpenSkill mu linearly to visible MMR using 1500 baseline, scale 40, and zero floor."
    satisfies = [ref.requirement("req_rating_01")]
}

ael.Operation(ref.component("domain"), "rate_completed_session") {
    title = "Rate completed Session standings"
    statement = "Computes updated Plackett-Luce skill parameters and MMR deltas with tied last place for multiple DNFs."
    satisfies = [
        ref.requirement("req_rating_01"),
        ref.requirement("req_rating_02"),
    ]
    preserves = [ref.invariant("inv_rating_01")]
}

impl.Bind(ref.component("domain").operation("calculate_mmr_from_mu")) {
    code = [impl.symbol("calculateMmrFromMu", "src/domain/rating.ts")]
    verified_by = [
        impl.symbol("rating_formula::maps_default_mu_to_1500_mmr"),
        impl.symbol("rating_formula::scales_linearly_by_40_and_clamps_at_zero"),
    ]
}

impl.Bind(ref.component("domain").operation("rate_completed_session")) {
    code = [impl.symbol("rateStandings", "src/domain/rating.ts")]
    verified_by = [
        impl.symbol("rating_formula::moves_two_new_players_apart_by_the_same_amount"),
        impl.symbol("rating_formula::rates_tied_players_alike_whatever_the_order_of_the_input"),
        impl.symbol("submission::treats_all_dnf_players_as_tied_for_last"),
    ]
}

impl.Bind(ref.invariant("inv_rating_01")) {
    verified_by = [
        impl.symbol("submission::rates_everyone_once_when_the_quorum_approves"),
        impl.symbol("submission::goes_to_staff_as_soon_as_half_of_the_players_are_dnf"),
        impl.symbol("submission::goes_to_staff_after_thirty_minutes_even_if_only_one_approval_is_missing"),
        impl.symbol("session_progress::cancels_without_penalties_when_a_majority_agrees_and_deletes_the_thread"),
    ]
}
