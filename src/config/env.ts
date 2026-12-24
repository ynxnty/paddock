import { z } from "zod";

const snowflakeSchema = z.string().regex(/^\d{17,20}$/, "Must be a valid Discord snowflake ID");

export const envSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: snowflakeSchema,
  DISCORD_GUILD_ID: snowflakeSchema,

  QUEUE_CHANNEL_ID: snowflakeSchema,
  ROTATION_CHANNEL_ID: snowflakeSchema,
  TA_RANKING_CHANNEL_ID: snowflakeSchema,
  TA_APPROVAL_CHANNEL_ID: snowflakeSchema,
  REPORT_CHANNEL_ID: snowflakeSchema,
  PROOF_ARCHIVE_CHANNEL_ID: snowflakeSchema,
  ADMIN_LOG_CHANNEL_ID: snowflakeSchema,
  NOTIFICATION_CHANNEL_ID: snowflakeSchema,

  STAFF_ROLE_ID: snowflakeSchema,

  DATABASE_PATH: z.string().min(1).default("./paddock.db"),
  MAP_CONFIG_PATH: z.string().min(1).default("./map.yml"),

  SESSION_PLAYER_COUNT: z.coerce.number().int().min(2).max(16).default(12),
  TA_RANKING_LIMIT: z.coerce.number().int().min(1).max(25).default(10),
  POLL_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(300).default(15),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function parseEnv(raw: Record<string, string | undefined>): EnvConfig {
  return envSchema.parse(raw);
}
