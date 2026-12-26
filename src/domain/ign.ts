export const IGN_MAX_LENGTH = 32;

const DISCORD_MENTION = /<(?:@[!&]?|#)\d+>|@everyone|@here/;

/** Returns the trimmed IGN, or null when it breaks the length or mention rules. */
export function normalizeIgn(input: string): string | null {
  const ign = input.trim();
  const length = [...ign].length;
  if (length === 0 || length > IGN_MAX_LENGTH || DISCORD_MENTION.test(ign)) {
    return null;
  }
  return ign;
}
