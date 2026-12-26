import { z } from "zod";

export const IGN_MAX_LENGTH = 32;

/** Users, roles, channels, slash commands (`</name:id>`), server guides (`<id:...>`), everyone. */
const DISCORD_MENTION = /<(?:@[!&]?|#)\d+>|<\/[^>]+:\d+>|<id:[^>]+>|@everyone|@here/;

const ignSchema = z
  .string()
  .trim()
  .min(1)
  .refine((ign) => [...ign].length <= IGN_MAX_LENGTH)
  .refine((ign) => !DISCORD_MENTION.test(ign));

/** Returns the trimmed IGN, or null when it breaks the length or mention rules. */
export function normalizeIgn(input: string): string | null {
  return ignSchema.safeParse(input).data ?? null;
}
