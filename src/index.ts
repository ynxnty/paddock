import pino from "pino";
import {
  advanceMapRotation,
  advanceMatchmaking,
  confirmReady,
  decayPenalties,
  ErrorReporter,
  getPlayerStatus,
  initializeDatabase,
  joinQueue,
  leaveQueue,
  Outbox,
  PanelPublisher,
  PollingWorker,
  registerPlayer,
  runRotationAction,
  setPenaltyLevel,
  setupPanels,
  updatePlayerIgn,
} from "./app/index.js";
import { loadMapConfig, parseEnv } from "./config/index.js";
import { openDatabase } from "./db/index.js";
import {
  createAdminPenaltyHandler,
  createAdminRotationHandler,
  createAdminSetupHandler,
  createDiscordClient,
  createDiscordGateway,
  createProfileIgnHandler,
  createQueueJoinHandler,
  createQueueLeaveHandler,
  createRegisterHandler,
  createSessionReadyHandler,
  createStatusHandler,
  InteractionRouter,
  registerCommands,
} from "./discord/index.js";

const FATAL_REPORT_TIMEOUT_MS = 5_000;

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

  process.on("unhandledRejection", (reason) => void errors.report("Unhandled rejection", reason));
  // The bot cannot continue after these, so exit and let the supervisor restart it.
  const exitAfterReport = (context: string, error: unknown): void => {
    setTimeout(() => process.exit(1), FATAL_REPORT_TIMEOUT_MS);
    void errors.report(context, error).finally(() => process.exit(1));
  };
  process.on("uncaughtException", (error) => exitAfterReport("Uncaught exception", error));
  client.on("error", (error) => void errors.report("Discord client", error));
  client.on("shardError", (error) => void errors.report("Discord connection", error));
  // Emitted only for closes that discord.js does not reconnect from.
  client.on("shardDisconnect", ({ code }) =>
    exitAfterReport("Discord connection closed", new Error(`Close code ${code}`)),
  );

  const panels = new PanelPublisher({
    dbHandle,
    gateway,
    channelIds: {
      queue: env.QUEUE_CHANNEL_ID,
      rotation: env.ROTATION_CHANNEL_ID,
      ta_ranking: env.TA_RANKING_CHANNEL_ID,
    },
    sessionPlayerCount: env.SESSION_PLAYER_COUNT,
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
      { name: "outbox", run: () => outbox.processDue() },
    ],
    onTaskError: (name, error) => void errors.report(`Polling worker: ${name}`, error),
  });

  /** Carries out the side effects of a state change now instead of at the next polling tick. */
  const deliver = <T>(result: T): T => {
    outbox.processDue().catch((error: unknown) => void errors.report("Outbox", error));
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
        deliver(joinQueue(dbHandle, env.SESSION_PLAYER_COUNT, userId)),
      ),
    )
    .button(
      "queue:leave",
      "everyone",
      createQueueLeaveHandler((userId) => deliver(leaveQueue(dbHandle, userId))),
    )
    .button(
      "session:ready",
      "everyone",
      createSessionReadyHandler((sessionId, userId) =>
        deliver(confirmReady(dbHandle, sessionId, userId)),
      ),
    );
  client.on("interactionCreate", (interaction) => void router.handle(interaction));

  client.once("clientReady", async (readyClient) => {
    logger.info({ user: readyClient.user.tag }, "Paddock Discord bot ready");
    outbox.recover();
    await worker.runOnce();
    worker.start();
  });

  await client.login(env.DISCORD_TOKEN);
}

const isDirectExecution =
  process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js");
if (isDirectExecution) {
  bootstrap().catch((error: unknown) => {
    console.error("Fatal startup error:", error);
    process.exit(1);
  });
}
