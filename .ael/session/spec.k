import ael
import ael.impl as impl
import ael.ref as ref

ael.Requirement("req_session_01") {
    title = "FIFO Match Queue and concurrent Sessions"
    statement = "Pop the first N eligible Players from the Match Queue into READY_CHECK while allowing concurrent Sessions."
}

ael.Requirement("req_session_02") {
    title = "Conflict-tolerant rank self-reporting"
    statement = "Allow Players to declare and revise ranks freely during SUBMITTING while surfacing duplicate or missing ranks."
}

ael.Requirement("req_session_03") {
    title = "Proxy DNF assignment and override"
    statement = "Allow the Host immediately or a majority vote to mark unresponsive Players DNF unless overridden by the Player."
}

ael.Requirement("req_session_04") {
    title = "Result Proof submission and archival"
    statement = "Accept result screenshots in session threads and archive them to the proof archive channel before thread deletion."
}

ael.Invariant("inv_session_01") {
    title = "Single active participation and eligibility"
    statement = "Unregistered, restricted, cooling-down, or already active-Session Players cannot join the Match Queue."
    category = "safety"
    scope = [ref.component("app"), ref.component("domain")]
}

ael.Invariant("inv_session_02") {
    title = "Strict completion validation before approval"
    statement = "Submission Approval and completion succeed only when all ranks form valid 1..K plus DNFs with at least one proof."
    category = "safety"
    scope = [ref.component("domain")]
}

ael.Invariant("inv_session_03") {
    title = "Reset all approvals on table mutation"
    statement = "Any change to declared ranks or DNF flags immediately clears all existing Submission Approvals to zero."
    category = "safety"
    scope = [ref.component("domain"), ref.component("app")]
}

ael.Invariant("inv_session_04") {
    title = "DNF approval ban and mass-DNF dispute"
    statement = "DNF Players cannot approve results, and sessions with fewer valid finishers than quorum escalate to DISPUTED."
    category = "safety"
    scope = [ref.component("domain")]
}

ael.Operation(ref.component("app"), "enqueue_and_pop_session") {
    title = "Enqueue Player and pop Session"
    statement = "Enforces queue eligibility and atomically pops N queued Players into a new READY_CHECK Session."
    satisfies = [ref.requirement("req_session_01")]
    preserves = [ref.invariant("inv_session_01")]
}

ael.Operation(ref.component("domain"), "transition_ready_check") {
    title = "Advance or timeout READY_CHECK"
    statement = "Moves confirmed Sessions to HOST_VOTE or cancels on 3-minute timeout with priority requeue and 1-minute cooldown."
    preserves = [ref.invariant("inv_session_01")]
}

ael.Operation(ref.component("app"), "advance_ready_check") {
    title = "Confirm or expire READY_CHECK"
    statement = "Records confirmations, requeues confirmed Players after a timeout, and schedules thread deletion."
    satisfies = [ref.requirement("req_session_01")]
    preserves = [ref.invariant("inv_session_01")]
}

ael.Operation(ref.component("app"), "sync_session_thread") {
    title = "Sync Session thread"
    statement = "Opens the Session's private thread once, invites its Players, and keeps its message current."
    satisfies = [ref.requirement("req_session_01")]
}

ael.Operation(ref.component("domain"), "transition_host_vote") {
    title = "Resolve HOST_VOTE and host handoff"
    statement = "Completes course voting into ROOM_SETUP or cancels when all decline hosting or a majority votes to cancel."
}

ael.Operation(ref.component("domain"), "transition_room_setup") {
    title = "Submit room ID or timeout ROOM_SETUP"
    statement = "Transitions to RACING when the Host submits a 16-digit room ID or cancels on timeout and majority cancel."
}

ael.Operation(ref.component("domain"), "transition_racing") {
    title = "Advance RACING to SUBMITTING or DISPUTED"
    statement = "Moves to SUBMITTING on Host or eligible majority trigger, or escalates to DISPUTED on 60-minute timeout or dispute."
}

ael.Operation(ref.component("domain"), "mutate_submission_table") {
    title = "Declare rank or proxy DNF"
    statement = "Updates a Player's declared rank or DNF status while clearing all existing Submission Approvals."
    satisfies = [
        ref.requirement("req_session_02"),
        ref.requirement("req_session_03"),
    ]
    preserves = [ref.invariant("inv_session_03")]
}

ael.Operation(ref.component("app"), "submit_result_proof") {
    title = "Record and archive Result Proof"
    statement = "Records a participant's result screenshot and queues archival to the permanent proof archive channel."
    satisfies = [ref.requirement("req_session_04")]
}

ael.Operation(ref.component("domain"), "approve_or_dispute_submission") {
    title = "Approve or dispute submitted results"
    statement = "Completes the Session at approval quorum or transitions to DISPUTED on participant dispute, timeout, or mass DNF."
    preserves = [
        ref.invariant("inv_session_02"),
        ref.invariant("inv_session_04"),
    ]
}

ael.Operation(ref.component("app"), "resolve_disputed_session") {
    title = "Staff resolve DISPUTED Session"
    statement = "Allows Staff to finalize corrected standings into COMPLETED, reopen SUBMITTING, or void into CANCELLED."
    preserves = [
        ref.invariant("inv_session_02"),
        ref.invariant("inv_session_03"),
    ]
}

ael.State(ref.component("domain"), "session_lifecycle") {
    title = "Session lifecycle state machine"
    statement = "Tracks the eight legal Session States from READY_CHECK through terminal COMPLETED or CANCELLED outcomes."
    form = "model"
    persistence = "disk"
    access = "owner_only"
    phases = [
        "READY_CHECK",
        "HOST_VOTE",
        "ROOM_SETUP",
        "RACING",
        "SUBMITTING",
        "DISPUTED",
        "COMPLETED",
        "CANCELLED",
    ]
    transitions = [
        ael.Transition {
            from = "READY_CHECK"
            to = "HOST_VOTE"
            via = [ref.component("domain").operation("transition_ready_check")]
            condition = "All N participants confirm readiness within 3 minutes"
        },
        ael.Transition {
            from = "READY_CHECK"
            to = "CANCELLED"
            via = [ref.component("domain").operation("transition_ready_check")]
            condition = "3-minute timer expires with at least one unconfirmed Player"
        },
        ael.Transition {
            from = "HOST_VOTE"
            to = "ROOM_SETUP"
            via = [ref.component("domain").operation("transition_host_vote")]
            condition = "All Players vote or 2-minute vote timer expires"
        },
        ael.Transition {
            from = "HOST_VOTE"
            to = "CANCELLED"
            via = [ref.component("domain").operation("transition_host_vote")]
            condition = "Majority cancel vote passes or every Player declines hosting"
        },
        ael.Transition {
            from = "ROOM_SETUP"
            to = "RACING"
            via = [ref.component("domain").operation("transition_room_setup")]
            condition = "Host submits a valid 16-digit GT7 room ID within 10 minutes"
        },
        ael.Transition {
            from = "ROOM_SETUP"
            to = "CANCELLED"
            via = [ref.component("domain").operation("transition_room_setup")]
            condition = "10-minute timeout expires or majority cancel vote passes"
        },
        ael.Transition {
            from = "RACING"
            to = "SUBMITTING"
            via = [ref.component("domain").operation("transition_racing")]
            condition = "Host ends race or majority triggers after 10 minutes"
        },
        ael.Transition {
            from = "RACING"
            to = "DISPUTED"
            via = [ref.component("domain").operation("transition_racing")]
            condition = "60-minute safety timeout expires or a participant files a dispute"
        },
        ael.Transition {
            from = "SUBMITTING"
            to = "COMPLETED"
            via = [ref.component("domain").operation("approve_or_dispute_submission")]
            condition = "Table is valid, proof exists, and non-DNF approvals reach quorum"
        },
        ael.Transition {
            from = "SUBMITTING"
            to = "DISPUTED"
            via = [ref.component("domain").operation("approve_or_dispute_submission")]
            condition = "Participant files dispute, 30-minute timeout expires, or finishers fall below quorum"
        },
        ael.Transition {
            from = "DISPUTED"
            to = "COMPLETED"
            via = [ref.component("app").operation("resolve_disputed_session")]
            condition = "Staff executes finalize with valid standings"
        },
        ael.Transition {
            from = "DISPUTED"
            to = "SUBMITTING"
            via = [ref.component("app").operation("resolve_disputed_session")]
            condition = "Staff executes reopen resetting approvals to zero"
        },
        ael.Transition {
            from = "DISPUTED"
            to = "CANCELLED"
            via = [ref.component("app").operation("resolve_disputed_session")]
            condition = "Staff executes void with no rating or penalty changes"
        },
    ]
    preserves = [
        ref.invariant("inv_session_02"),
        ref.invariant("inv_session_03"),
        ref.invariant("inv_session_04"),
    ]
}

impl.Bind(ref.component("app").operation("enqueue_and_pop_session")) {
    code = [
        impl.symbol("joinQueue", "src/app/matchmaking.ts"),
        impl.symbol("leaveQueue", "src/app/matchmaking.ts"),
    ]
    verified_by = [
        impl.symbol("matchmaking::turns_away_unregistered_restricted_cooling_down_and_already_active_players"),
        impl.symbol("matchmaking::keeps_a_player_in_a_confirmed_session_out_of_the_queue"),
        impl.symbol("matchmaking::queues_a_player_once_and_lets_them_leave"),
        impl.symbol("matchmaking::starts_concurrent_sessions_in_joining_order_and_keeps_recruiting"),
        impl.symbol("matchmaking::removes_a_player_restricted_while_waiting_instead_of_matching_them"),
        impl.symbol("matchmaking::uses_the_new_week_from_midnight_even_before_the_next_polling_tick"),
        impl.symbol("match_queue_buttons::explains_every_join_result_only_to_the_caller"),
        impl.symbol("match_queue_buttons::answers_a_leave_request"),
    ]
}

impl.Bind(ref.component("domain").operation("transition_ready_check")) {
    code = [impl.symbol("resolveReadyCheck", "src/domain/matchmaking.ts")]
    verified_by = [impl.symbol("matchmaking_rules::resolves_a_ready_check_by_unanimity_or_deadline")]
}

impl.Bind(ref.component("app").operation("advance_ready_check")) {
    code = [
        impl.symbol("confirmReady", "src/app/matchmaking.ts"),
        impl.symbol("advanceMatchmaking", "src/app/matchmaking.ts"),
    ]
    verified_by = [
        impl.symbol("matchmaking::moves_to_host_vote_only_when_every_participant_confirms"),
        impl.symbol("matchmaking::does_not_accept_a_confirmation_after_three_minutes"),
        impl.symbol("matchmaking::returns_confirmed_players_to_the_front_after_a_timeout_and_matches_them_at_once"),
        impl.symbol("matchmaking::does_not_raise_the_penalty_level_of_a_player_who_missed_the_ready_check"),
        impl.symbol("matchmaking::deletes_the_thread_of_a_cancelled_session_five_minutes_later"),
        impl.symbol("matchmaking::puts_everyone_back_without_a_cooldown_when_the_ready_check_never_reached_them"),
        impl.symbol("match_queue_buttons::confirms_the_session_named_by_the_button"),
    ]
}

impl.Bind(ref.component("app").operation("sync_session_thread")) {
    code = [impl.symbol("syncSessionThread", "src/app/sessionThread.ts")]
    verified_by = [
        impl.symbol("matchmaking::opens_the_thread_once_discord_recovers"),
        impl.symbol("matchmaking::deletes_a_thread_whose_players_could_never_be_invited"),
        impl.symbol("matchmaking::opens_the_thread_of_one_session_while_another_one_hangs"),
        impl.symbol("session_thread::gives_up_on_a_deleted_thread_but_retries_other_errors"),
        impl.symbol("session_thread::mentions_everyone_and_offers_the_ready_button_only_during_the_ready_check"),
        impl.symbol("session_thread::reuses_the_thread_that_an_earlier_attempt_created"),
        impl.symbol("session_thread::invites_the_others_when_a_player_has_left_the_server"),
    ]
}

impl.Bind(ref.invariant("inv_session_01")) {
    verified_by = [
        impl.symbol("matchmaking_rules::blocks_a_player_for_each_disqualifying_condition"),
        impl.symbol("matchmaking_rules::lets_a_player_back_in_the_moment_a_time_limit_ends"),
        impl.symbol("matchmaking::turns_away_unregistered_restricted_cooling_down_and_already_active_players"),
        impl.symbol("matchmaking::keeps_a_player_in_a_confirmed_session_out_of_the_queue"),
        impl.symbol("matchmaking::removes_a_player_restricted_while_waiting_instead_of_matching_them"),
    ]
}

impl.Bind(ref.invariant("inv_session_02")) {
    unverified = [impl.Gap { reason = "Pending SUBMITTING validation implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_session_03")) {
    unverified = [impl.Gap { reason = "Pending approval reset implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_session_04")) {
    unverified = [impl.Gap { reason = "Pending DNF approval restriction implementation and Vitest verifier" }]
}
