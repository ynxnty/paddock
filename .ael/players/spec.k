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

ael.Operation(ref.component("discord"), "render_session_history") {
    title = "Render Player session history"
    statement = "Displays up to five completed Sessions with stateless pagination buttons and MMR deltas."
    satisfies = [ref.requirement("req_player_04")]
}

impl.Bind(ref.invariant("inv_player_01")) {
    unverified = [impl.Gap { reason = "Pending players subsystem implementation and Vitest verifier" }]
}

impl.Bind(ref.invariant("inv_player_02")) {
    unverified = [impl.Gap { reason = "Pending /status embed implementation and Vitest verifier" }]
}
