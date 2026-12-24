import pino from "pino";
import { PollingWorker } from "./app/index.js";
import { loadMapConfig, parseEnv } from "./config/index.js";
import { openDatabase } from "./db/index.js";
import { createDiscordClient, createDiscordGateway } from "./discord/index.js";

export async function bootstrap(): Promise<void> {
  const env = parseEnv(process.env);
  const logger = pino({ level: env.LOG_LEVEL });
  const mapConfig = loadMapConfig(env.MAP_CONFIG_PATH);

  logger.info({ courseCount: mapConfig.courses.length }, "Loaded map configuration");

  const dbHandle = openDatabase(env.DATABASE_PATH);
  const client = createDiscordClient();
  const gateway = createDiscordGateway(client, env);

  const worker = new PollingWorker({
    intervalMs: env.POLL_INTERVAL_SECONDS * 1000,
    dbHandle,
    gateway,
    onTickError: (error) => {
      logger.error({ err: error }, "Polling worker tick failed");
    },
  });

  client.once("clientReady", async (readyClient) => {
    logger.info({ user: readyClient.user.tag }, "Paddock Discord bot ready");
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
