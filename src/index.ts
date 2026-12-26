import { setTimeout as delay } from "node:timers/promises";
import pino from "pino";
import {
  advanceMapRotation,
  advanceMatchmaking,
  advanceSessions,
  approveResults,
  checkDispute,
  checkRoomIdEntry,
  confirmReady,
  decayPenalties,
  declareRank,
  declineHost,
  ErrorReporter,
  fileDispute,
  findSessionHistory,
  finishRace,
  GracefulShutdown,
  getPlayerStatus,
  initializeDatabase,
  joinQueue,
  leaveQueue,
  listCourseChoices,
  Outbox,
  PanelPublisher,
  PollingWorker,
  proposeDnf,
  registerPlayer,
  requestHostChange,
  resolveDispute,
  reviewReport,
  reviewTimeAttack,
  revokeTimeAttack,
  runRotationAction,
  setPenaltyLevel,
  setupPanels,
  submitProof,
  submitReport,
  submitRoomId,
  submitTimeAttack,
  turnHistoryPage,
  updatePlayerIgn,
  volunteerAsHost,
  voteForCancellation,
  voteForCourse,
} from "./app/index.js";
import { loadMapConfig, parseEnv } from "./config/index.js";
import { openDatabase } from "./db/index.js";
import {
  createAdminPenaltyHandler,
  createAdminRotationHandler,
  createAdminSetupHandler,
  createAdminTaRevokeHandler,
  createApproveHandler,
  createCancelVoteHandler,
  createCourseAutocompleteHandler,
  createCourseVoteHandler,
  createDiscordClient,
  createDiscordGateway,
  createDisputeButtonHandler,
  createDisputeModalHandler,
  createDnfHandler,
  createFinishRaceHandler,
  createHistoryPageHandler,
  createHostChangeHandler,
  createHostDeclineHandler,
  createHostVolunteerHandler,
  createProfileIgnHandler,
  createQueueJoinHandler,
  createQueueLeaveHandler,
  createRankHandler,
  createRegisterHandler,
  createReportReviewHandler,
  createReportSubmitHandler,
  createRoomIdButtonHandler,
  createRoomIdModalHandler,
  createSessionHistoryHandler,
  createSessionProofHandler,
  createSessionReadyHandler,
  createSessionResolveHandler,
  createStatusHandler,
  createTaApproveHandler,
  createTaRejectHandler,
  createTaRejectModalHandler,
  createTaSubmitHandler,
  InteractionRouter,
  registerCommands,
} from "./discord/index.js";

// Together these must stay below stop_grace_period in compose.yml.
const FATAL_REPORT_TIMEOUT_MS = 5_000;
const SHUTDOWN_STEP_TIMEOUT_MS = 5_000;

export async function bootstrap(): Promise<void> {
  const env = parseEnv(process.env);
  const logger = pino({ level: env.LOG_LEVEL });
  const mapConfig = loadMapConfig(env.MAP_CONFIG_PATH);

  const dbHandle = openDatabase(env.DATABASE_PATH);
  initializeDatabase(dbHandle, mapConfig);
  logger.info({ courseCount: mapConfig.courses.length }, "Database initialized");

  const client = createDiscordClient();
  const gateway = createDiscordGateway(client, env);
  const errors = new ErrorReporter({
    log: (error, message) => logger.error({ err: error }, message),
    notify: (content) => gateway.notifyAdminLog(content),
  });

  const panels = new PanelPublisher({
    dbHandle,
    gateway,
    channelIds: {
      queue: env.QUEUE_CHANNEL_ID,
      rotation: env.ROTATION_CHANNEL_ID,
      ta_ranking: env.TA_RANKING_CHANNEL_ID,
    },
    sessionPlayerCount: env.SESSION_PLAYER_COUNT,
    taRankingLimit: env.TA_RANKING_LIMIT,
  });
  const outbox = new Outbox({
    dbHandle,
    gateway,
    panels,
    onEffectFailure: ({ effectId, effect, attempts, needsAttention }, error) => {
      if (needsAttention) {
        void errors.report(`Discord side effect keeps failing: ${effect.type} #${effectId}`, error);
      } else {
        logger.warn({ err: error, effectId, type: effect.type, attempts }, "Side effect failed");
      }
    },
  });

  let commandsRegistered = false;
  const worker = new PollingWorker({
    intervalMs: env.POLL_INTERVAL_SECONDS * 1000,
    // Tasks that change state go before the outbox, so their side effects run in the same tick.
    tasks: [
      {
        name: "command registration",
        run: async () => {
          if (!commandsRegistered) {
            await registerCommands(client.rest, env);
            commandsRegistered = true;
          }
        },
      },
      { name: "penalty decay", run: () => decayPenalties(dbHandle) },
      { name: "map rotation", run: () => advanceMapRotation(dbHandle) },
      {
        name: "matchmaking",
        run: () => advanceMatchmaking(dbHandle, env.SESSION_PLAYER_COUNT),
      },
      { name: "session progress", run: () => advanceSessions(dbHandle) },
      { name: "outbox", run: (stopSignal) => outbox.processDue(stopSignal) },
    ],
    onTaskError: (name, error) => void errors.report(`Polling worker: ${name}`, error),
  });

  /**
   * Starts a tick now, so side effects follow without delaying the reply. Going through the worker
   * lets the shutdown wait for them.
   */
  const withEffects = <T>(result: T): T => {
    worker.runSoon();
    return result;
  };
  const router = new InteractionRouter({
    staffRoleId: env.STAFF_ROLE_ID,
    onError: (context, error) => errors.report(`Interaction ${context}`, error),
  })
    .command(
      "admin setup",
      createAdminSetupHandler(() => setupPanels({ dbHandle, outbox })),
    )
    .command(
      "admin penalty",
      createAdminPenaltyHandler((override) => setPenaltyLevel(dbHandle, override)),
    )
    .command(
      "admin rotation",
      createAdminRotationHandler((action) => runRotationAction({ dbHandle, outbox }, action)),
    )
    .command(
      "register",
      createRegisterHandler((userId, ign) => registerPlayer(dbHandle, userId, ign)),
    )
    .command(
      "profile ign",
      createProfileIgnHandler((userId, ign) => updatePlayerIgn(dbHandle, userId, ign)),
    )
    .command(
      "status",
      createStatusHandler((userId) => getPlayerStatus(dbHandle, userId)),
    )
    .button(
      "queue:join",
      "everyone",
      createQueueJoinHandler((userId) =>
        withEffects(joinQueue(dbHandle, env.SESSION_PLAYER_COUNT, userId)),
      ),
    )
    .button(
      "queue:leave",
      "everyone",
      createQueueLeaveHandler((userId) => withEffects(leaveQueue(dbHandle, userId))),
    )
    .button(
      "session:ready",
      "everyone",
      createSessionReadyHandler((sessionId, userId) =>
        withEffects(confirmReady(dbHandle, sessionId, userId)),
      ),
    )
    .selectMenu(
      "session:vote",
      "everyone",
      createCourseVoteHandler((sessionId, userId, courseId) =>
        withEffects(voteForCourse(dbHandle, sessionId, userId, courseId)),
      ),
    )
    .button(
      "session:host_decline",
      "everyone",
      createHostDeclineHandler((sessionId, userId) =>
        withEffects(declineHost(dbHandle, sessionId, userId)),
      ),
    )
    .button(
      "session:host_volunteer",
      "everyone",
      createHostVolunteerHandler((sessionId, userId) =>
        withEffects(volunteerAsHost(dbHandle, sessionId, userId)),
      ),
    )
    .button(
      "session:host_change",
      "everyone",
      createHostChangeHandler((sessionId, userId) =>
        withEffects(requestHostChange(dbHandle, sessionId, userId)),
      ),
    )
    .button(
      "session:cancel_vote",
      "everyone",
      createCancelVoteHandler((sessionId, userId) =>
        withEffects(voteForCancellation(dbHandle, sessionId, userId)),
      ),
    )
    .button(
      "session:room_modal",
      "everyone",
      createRoomIdButtonHandler((sessionId, userId) =>
        withEffects(checkRoomIdEntry(dbHandle, sessionId, userId)),
      ),
    )
    .modal(
      "session:room_modal",
      "everyone",
      createRoomIdModalHandler((sessionId, userId, roomId) =>
        withEffects(submitRoomId(dbHandle, sessionId, userId, roomId)),
      ),
    )
    .button(
      "session:finish_race",
      "everyone",
      createFinishRaceHandler((sessionId, userId) =>
        withEffects(finishRace(dbHandle, sessionId, userId)),
      ),
    )
    .selectMenu(
      "session:rank",
      "everyone",
      createRankHandler((sessionId, userId, rank) =>
        withEffects(declareRank(dbHandle, sessionId, userId, rank)),
      ),
    )
    .selectMenu(
      "session:dnf_proxy",
      "everyone",
      createDnfHandler((sessionId, userId, targetPlayerId) =>
        withEffects(proposeDnf(dbHandle, sessionId, userId, targetPlayerId)),
      ),
    )
    .button(
      "session:approve",
      "everyone",
      createApproveHandler((sessionId, userId) =>
        withEffects(approveResults(dbHandle, sessionId, userId)),
      ),
    )
    .button(
      "session:dispute",
      "everyone",
      createDisputeButtonHandler((sessionId, userId) =>
        withEffects(checkDispute(dbHandle, sessionId, userId)),
      ),
    )
    .modal(
      "session:dispute",
      "everyone",
      createDisputeModalHandler((sessionId, userId, reason) =>
        withEffects(fileDispute(dbHandle, sessionId, userId, reason)),
      ),
    )
    .command(
      "admin session-resolve",
      createSessionResolveHandler((resolution) =>
        withEffects(resolveDispute(dbHandle, resolution)),
      ),
    )
    .command(
      "session history",
      createSessionHistoryHandler((userId) => findSessionHistory(dbHandle, userId)),
    )
    .button(
      "history:page",
      "everyone",
      createHistoryPageHandler((playerId, index) => turnHistoryPage(dbHandle, playerId, index)),
    )
    .command(
      "session proof",
      createSessionProofHandler((threadId, userId, image) =>
        withEffects(submitProof(dbHandle, threadId, userId, image)),
      ),
    )
    .command(
      "ta submit",
      createTaSubmitHandler((entry) => withEffects(submitTimeAttack(dbHandle, entry))),
    )
    .autocomplete(
      "ta submit",
      createCourseAutocompleteHandler((text) => listCourseChoices(dbHandle, text)),
    )
    .button(
      "ta:approve",
      "staff",
      createTaApproveHandler((review) => withEffects(reviewTimeAttack(dbHandle, review))),
    )
    .button("ta:reject", "staff", createTaRejectHandler())
    .modal(
      "ta:reject_modal",
      "staff",
      createTaRejectModalHandler((review) => withEffects(reviewTimeAttack(dbHandle, review))),
    )
    .command(
      "report submit",
      createReportSubmitHandler((entry) => withEffects(submitReport(dbHandle, entry))),
    )
    .button(
      "report:approve",
      "staff",
      createReportReviewHandler("APPROVED", (review) =>
        withEffects(reviewReport(dbHandle, review)),
      ),
    )
    .button(
      "report:reject",
      "staff",
      createReportReviewHandler("REJECTED", (review) =>
        withEffects(reviewReport(dbHandle, review)),
      ),
    )
    .command(
      "admin ta-revoke",
      createAdminTaRevokeHandler((revocation) =>
        withEffects(revokeTimeAttack(dbHandle, revocation)),
      ),
    );
  client.on("interactionCreate", (interaction) => void router.handle(interaction));

  const shutdown = new GracefulShutdown({
    worker,
    stopInteractions: () => router.stop(),
    disconnectDiscord: () => client.destroy(),
    dbHandle,
    stepTimeoutMs: SHUTDOWN_STEP_TIMEOUT_MS,
    onStepError: (step, error) => logger.error({ err: error, step }, "Shutdown step failed"),
  });
  const exitOnSignal = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, "Shutting down");
    await shutdown.run();
    logger.info("Shutdown complete");
    process.exit(0);
  };
  process.on("SIGTERM", (signal) => void exitOnSignal(signal));
  process.on("SIGINT", (signal) => void exitOnSignal(signal));

  // The bot cannot continue after these, so exit and let the supervisor restart it.
  const exitAfterReport = async (context: string, error: unknown): Promise<void> => {
    // Report first: Staff can only be notified while the client is still logged in.
    await Promise.race([errors.report(context, error), delay(FATAL_REPORT_TIMEOUT_MS)]);
    await shutdown.run();
    process.exit(1);
  };
  process.on("unhandledRejection", (reason) => void errors.report("Unhandled rejection", reason));
  process.on("uncaughtException", (error) => void exitAfterReport("Uncaught exception", error));
  client.on("error", (error) => void errors.report("Discord client", error));
  client.on("shardError", (error) => void errors.report("Discord connection", error));
  // Emitted only for closes that discord.js does not reconnect from, including our own shutdown.
  client.on("shardDisconnect", ({ code }) => {
    if (!shutdown.started) {
      void exitAfterReport("Discord connection closed", new Error(`Close code ${code}`));
    }
  });

  client.once("clientReady", async (readyClient) => {
    if (shutdown.started) {
      return;
    }
    logger.info({ user: readyClient.user.tag }, "Paddock Discord bot ready");
    outbox.recover();
    await worker.runOnce();
    worker.start();
  });

  try {
    await client.login(env.DISCORD_TOKEN);
  } catch (error) {
    // A signal during login aborts it; the shutdown exits the process itself.
    if (!shutdown.started) {
      throw error;
    }
  }
}

const isDirectExecution =
  process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js");
if (isDirectExecution) {
  bootstrap().catch((error: unknown) => {
    console.error("Fatal startup error:", error);
    process.exit(1);
  });
}
