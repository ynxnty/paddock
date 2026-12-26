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

ael.Operation(ref.component("app"), "vote_for_course") {
    title = "Draw a Host and vote for a Course"
    statement = "Draws the first Host, records one changeable Course vote per Player, and selects the Course after the last vote."
}

ael.Operation(ref.component("app"), "change_host") {
    title = "Change the Host before the race"
    statement = "Redraws the Host on a decline or majority request, volunteers first, and cancels when nobody is left."
}

ael.Operation(ref.component("app"), "cancel_before_race") {
    title = "Cancel a Session before the race"
    statement = "Cancels without penalties once a majority of the Players agrees before RACING."
}

ael.Operation(ref.component("app"), "enter_room_id") {
    title = "Enter or correct the room ID"
    statement = "Lets only the Host start RACING with a 16-digit room ID and correct it later without extending the race."
}

ael.Operation(ref.component("app"), "finish_race") {
    title = "End the race"
    statement = "Moves RACING to SUBMITTING for the Host at once, or for a majority ten minutes after the room ID."
}

ael.Operation(ref.component("app"), "time_out_sessions") {
    title = "Time out Session States"
    statement = "Selects the Course, cancels with a Host penalty, or escalates to DISPUTED with a Staff notice when a state expires."
    satisfies = [ref.requirement("req_mod_01")]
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

ael.Operation(ref.component("app"), "declare_result") {
    title = "Declare a rank or DNF"
    statement = "Saves a Player's own rank, or a DNF set by the Host or a majority, and escalates a mass DNF to Staff."
    satisfies = [
        ref.requirement("req_session_02"),
        ref.requirement("req_session_03"),
    ]
    preserves = [
        ref.invariant("inv_session_03"),
        ref.invariant("inv_session_04"),
    ]
}

ael.Operation(ref.component("app"), "approve_results") {
    title = "Approve and settle results"
    statement = "Records approvals of a valid table and completes the Session once at the quorum with ratings and DNF penalties."
    satisfies = [
        ref.requirement("req_rating_01"),
        ref.requirement("req_mod_01"),
    ]
    preserves = [
        ref.invariant("inv_session_02"),
        ref.invariant("inv_session_04"),
        ref.invariant("inv_rating_01"),
    ]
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

ael.Operation(ref.component("app"), "file_dispute") {
    title = "File a dispute"
    statement = "Lets one participant hand a RACING or SUBMITTING Session over to Staff with a reason, which locks its results."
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

impl.Bind(ref.component("domain").operation("transition_host_vote")) {
    code = [
        impl.symbol("drawHost", "src/domain/sessionProgress.ts"),
        impl.symbol("selectCourse", "src/domain/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress_rules::draws_the_host_from_volunteers_first_and_never_from_those_who_declined"),
        impl.symbol("session_progress_rules::selects_the_most_voted_course_and_draws_only_among_ties"),
        impl.symbol("session_progress_rules::tells_why_a_session_was_cancelled"),
    ]
}

impl.Bind(ref.component("domain").operation("transition_room_setup")) {
    code = [
        impl.symbol("normalizeRoomId", "src/domain/sessionProgress.ts"),
        impl.symbol("explainCancellation", "src/domain/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress_rules::accepts_exactly_sixteen_digits_however_they_are_typed"),
        impl.symbol("session_progress_rules::tells_why_a_session_was_cancelled"),
    ]
}

impl.Bind(ref.component("domain").operation("transition_racing")) {
    code = [
        impl.symbol("finishVoteOpensAt", "src/domain/sessionProgress.ts"),
        impl.symbol("tallyVotes", "src/domain/sessionProgress.ts"),
        impl.symbol("hasMajority", "src/domain/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress_rules::needs_more_than_half_of_those_who_can_vote"),
        impl.symbol("session_progress::lets_a_majority_of_the_others_end_the_race_from_ten_minutes_after_the_room_id"),
    ]
}

impl.Bind(ref.component("app").operation("vote_for_course")) {
    code = [
        impl.symbol("startHostVote", "src/app/sessionProgress.ts"),
        impl.symbol("voteForCourse", "src/app/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress::draws_a_host_and_offers_the_three_courses_when_everyone_is_ready"),
        impl.symbol("session_progress::selects_the_course_as_soon_as_everyone_has_voted_and_counts_only_the_last_vote"),
        impl.symbol("session_progress::turns_away_votes_from_outsiders_and_for_other_courses"),
        impl.symbol("session_progress::does_not_count_a_vote_that_arrives_after_the_deadline_but_before_the_polling_tick"),
        impl.symbol("session_controls::passes_on_the_session_the_player_and_the_selected_course"),
    ]
}

impl.Bind(ref.component("app").operation("change_host")) {
    code = [
        impl.symbol("declineHost", "src/app/sessionProgress.ts"),
        impl.symbol("volunteerAsHost", "src/app/sessionProgress.ts"),
        impl.symbol("requestHostChange", "src/app/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress::replaces_a_host_who_declines_with_a_volunteer"),
        impl.symbol("session_progress::cancels_without_penalties_once_everyone_has_declined_to_host"),
        impl.symbol("session_progress::draws_someone_who_declined_again_only_after_they_volunteer"),
        impl.symbol("session_progress::replaces_the_host_when_a_majority_requests_it_and_starts_the_count_over"),
        impl.symbol("session_progress::gives_a_new_host_the_full_ten_minutes_to_set_up_the_room"),
        impl.symbol("session_controls::explains_why_an_action_was_refused"),
        impl.symbol("session_controls::tells_how_many_more_votes_a_majority_needs"),
    ]
}

impl.Bind(ref.component("app").operation("cancel_before_race")) {
    code = [
        impl.symbol("voteForCancellation", "src/app/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress::cancels_without_penalties_when_a_majority_agrees_and_deletes_the_thread"),
    ]
}

impl.Bind(ref.component("app").operation("enter_room_id")) {
    code = [
        impl.symbol("checkRoomIdEntry", "src/app/sessionProgress.ts"),
        impl.symbol("submitRoomId", "src/app/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress::starts_the_race_when_the_host_enters_a_valid_room_id"),
        impl.symbol("session_progress::lets_the_host_correct_the_room_id_without_extending_the_race"),
        impl.symbol("session_controls::opens_the_room_id_modal_only_for_the_host"),
        impl.symbol("session_controls::submits_the_room_id_as_typed"),
    ]
}

impl.Bind(ref.component("app").operation("finish_race")) {
    code = [
        impl.symbol("finishRace", "src/app/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress::lets_the_host_end_the_race_at_any_time"),
        impl.symbol("session_progress::lets_a_majority_of_the_others_end_the_race_from_ten_minutes_after_the_room_id"),
    ]
}

impl.Bind(ref.component("domain").operation("mutate_submission_table")) {
    code = [
        impl.symbol("reviseResult", "src/domain/submission.ts"),
        impl.symbol("findTableIssues", "src/domain/submission.ts"),
    ]
    verified_by = [
        impl.symbol("submission_rules::voids_every_approval_when_one_result_changes"),
        impl.symbol("submission_rules::lists_undeclared_players_and_duplicate_and_missing_ranks"),
    ]
}

impl.Bind(ref.component("domain").operation("approve_or_dispute_submission")) {
    code = [
        impl.symbol("assessSubmission", "src/domain/submission.ts"),
        impl.symbol("rankFinalStandings", "src/domain/submission.ts"),
    ]
    verified_by = [
        impl.symbol("submission_rules::opens_approval_only_for_a_gapless_table_with_a_proof"),
        impl.symbol("submission_rules::needs_approvals_from_more_than_half_of_all_players"),
        impl.symbol("submission_rules::leaves_a_session_to_staff_once_half_of_the_players_are_dnf"),
        impl.symbol("submission_rules::puts_every_dnf_in_the_same_last_place"),
    ]
}

impl.Bind(ref.component("app").operation("declare_result")) {
    code = [
        impl.symbol("declareRank", "src/app/submission.ts"),
        impl.symbol("proposeDnf", "src/app/submission.ts"),
    ]
    verified_by = [
        impl.symbol("submission::lets_players_declare_any_rank_and_shows_conflicts_and_gaps"),
        impl.symbol("submission::marks_a_dnf_at_once_for_the_host_until_the_player_declares_a_rank_again"),
        impl.symbol("submission::marks_a_dnf_once_a_majority_of_the_players_votes_for_it"),
        impl.symbol("submission::lets_a_player_admit_their_own_dnf"),
        impl.symbol("submission::clears_every_approval_when_a_rank_or_a_dnf_changes"),
        impl.symbol("submission::goes_to_staff_as_soon_as_half_of_the_players_are_dnf"),
        impl.symbol("submission_controls::passes_on_the_selected_rank_and_player"),
        impl.symbol("submission_controls::explains_every_dnf_and_approval_result"),
    ]
}

impl.Bind(ref.component("app").operation("approve_results")) {
    code = [
        impl.symbol("approveResults", "src/app/submission.ts"),
        impl.symbol("completeSession", "src/app/submission.ts"),
    ]
    verified_by = [
        impl.symbol("submission::refuses_approval_until_the_table_is_valid_and_has_a_proof"),
        impl.symbol("submission::refuses_approval_without_any_proof"),
        impl.symbol("submission::does_not_let_a_dnf_player_approve"),
        impl.symbol("submission::rates_everyone_once_when_the_quorum_approves"),
        impl.symbol("submission::treats_all_dnf_players_as_tied_for_last"),
        impl.symbol("submission::carries_ratings_and_the_peak_over_to_the_next_session"),
        impl.symbol("submission::deletes_the_thread_twenty_minutes_after_completion"),
        impl.symbol("submission_controls::explains_every_dnf_and_approval_result"),
    ]
}

impl.Bind(ref.component("app").operation("submit_result_proof")) {
    code = [impl.symbol("submitProof", "src/app/submission.ts")]
    verified_by = [
        impl.symbol("submission_rules::accepts_only_images_whose_type_and_extension_agree_and_that_the_bot_can_upload"),
        impl.symbol("submission::archives_every_result_proof_with_its_session_even_after_an_outage"),
        impl.symbol("submission::accepts_a_proof_only_as_an_image_from_a_participant_in_the_session_thread"),
        impl.symbol("submission_controls::shows_an_accepted_proof_to_everyone_and_a_refusal_only_to_the_player"),
        impl.symbol("discord_gateway::uploads_its_own_copy_of_a_result_proof_and_retries_when_the_image_is_unavailable"),
    ]
}

impl.Bind(ref.component("app").operation("file_dispute")) {
    code = [
        impl.symbol("checkDispute", "src/app/dispute.ts"),
        impl.symbol("fileDispute", "src/app/dispute.ts"),
    ]
    verified_by = [
        impl.symbol("dispute::lets_one_participant_hand_the_race_over_to_staff_with_a_reason"),
        impl.symbol("dispute::locks_the_results_and_keeps_the_thread_until_staff_decide"),
        impl.symbol("dispute_controls::asks_a_participant_for_a_reason"),
        impl.symbol("dispute_controls::files_a_dispute_only_with_a_reason"),
    ]
}

impl.Bind(ref.component("app").operation("resolve_disputed_session")) {
    code = [
        impl.symbol("resolveDispute", "src/app/dispute.ts"),
        impl.symbol("parseStandings", "src/domain/submission.ts"),
    ]
    verified_by = [
        impl.symbol("submission_rules::reads_a_final_table_typed_as_player_ids_in_finishing_order"),
        impl.symbol("submission_rules::lists_everything_that_is_wrong_with_a_typed_table"),
        impl.symbol("dispute::finalizes_with_the_table_given_by_staff"),
        impl.symbol("dispute::settles_nothing_without_a_valid_table_and_a_proof"),
        impl.symbol("dispute::reopens_the_submission_without_approvals_and_with_a_new_deadline"),
        impl.symbol("dispute::lets_the_players_correct_a_reopened_table_that_has_too_many_dnfs"),
        impl.symbol("dispute::voids_the_session_without_rating_or_penalty_changes"),
        impl.symbol("dispute::resolves_only_disputed_sessions"),
        impl.symbol("dispute_controls::passes_on_the_resolution_and_explains_the_result_only_to_staff"),
    ]
}

impl.Bind(ref.component("app").operation("time_out_sessions")) {
    code = [
        impl.symbol("advanceSessions", "src/app/sessionProgress.ts"),
    ]
    verified_by = [
        impl.symbol("session_progress::selects_a_course_after_two_minutes_even_without_votes"),
        impl.symbol("session_progress::cancels_after_ten_minutes_without_a_room_and_penalizes_only_the_host"),
        impl.symbol("session_progress::does_not_penalize_a_host_whom_discord_never_told_about_the_room_setup"),
        impl.symbol("session_progress::hands_a_race_over_to_staff_after_sixty_minutes_and_keeps_the_thread"),
        impl.symbol("submission::goes_to_staff_after_thirty_minutes_even_if_only_one_approval_is_missing"),
        impl.symbol("discord_gateway::mentions_the_staff_role_in_a_staff_notice"),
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
        impl.symbol("session_thread::offers_only_the_controls_that_the_current_state_accepts"),
        impl.symbol("session_thread::shows_the_votes_the_host_and_then_the_room"),
        impl.symbol("session_thread::shows_the_result_table_with_warnings_and_opens_approval_once_they_are_gone"),
        impl.symbol("session_thread::shows_the_gap_that_is_left_once_everyone_has_declared"),
        impl.symbol("session_thread::shows_staff_the_player_ids_and_the_proof_of_a_disputed_session"),
        impl.symbol("session_thread::shows_a_reopened_table_that_still_has_too_few_finishers"),
        impl.symbol("session_thread::shows_the_mmr_changes_of_a_completed_session"),
        impl.symbol("session_thread::stays_within_the_field_limit_of_discord_with_sixteen_players"),
        impl.symbol("session_thread::reopens_an_archived_thread_before_changing_its_messages"),
        impl.symbol("session_thread::deletes_the_old_message_before_a_repost_even_if_it_is_already_gone"),
        impl.symbol("submission::notifies_the_players_only_when_there_is_a_table_to_approve_or_a_result"),
        impl.symbol("session_progress::notifies_the_players_of_every_new_state_but_not_of_single_votes"),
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
    verified_by = [
        impl.symbol("submission_rules::opens_approval_only_for_a_gapless_table_with_a_proof"),
        impl.symbol("submission_rules::puts_every_dnf_in_the_same_last_place"),
        impl.symbol("submission::refuses_approval_until_the_table_is_valid_and_has_a_proof"),
        impl.symbol("submission::refuses_approval_without_any_proof"),
        impl.symbol("dispute::settles_nothing_without_a_valid_table_and_a_proof"),
    ]
}

impl.Bind(ref.invariant("inv_session_03")) {
    verified_by = [
        impl.symbol("submission_rules::voids_every_approval_when_one_result_changes"),
        impl.symbol("submission::clears_every_approval_when_a_rank_or_a_dnf_changes"),
        impl.symbol("dispute::reopens_the_submission_without_approvals_and_with_a_new_deadline"),
    ]
}

impl.Bind(ref.invariant("inv_session_04")) {
    verified_by = [
        impl.symbol("submission_rules::leaves_a_session_to_staff_once_half_of_the_players_are_dnf"),
        impl.symbol("submission::does_not_let_a_dnf_player_approve"),
        impl.symbol("submission::goes_to_staff_as_soon_as_half_of_the_players_are_dnf"),
        impl.symbol("dispute::lets_the_players_correct_a_reopened_table_that_has_too_many_dnfs"),
    ]
}
