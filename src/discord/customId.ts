export interface ParsedCustomId {
  domain: string;
  action: string;
  id?: string;
  arg?: string;
}

const SEGMENT_PATTERN = /^[a-z0-9_-]+$/i;

export function encodeCustomId(parts: ParsedCustomId): string {
  const segments = [parts.domain, parts.action];
  if (parts.id !== undefined) {
    segments.push(parts.id);
    if (parts.arg !== undefined) {
      segments.push(parts.arg);
    }
  }
  for (const segment of segments) {
    if (!SEGMENT_PATTERN.test(segment)) {
      throw new Error(`Invalid customId segment: ${segment}`);
    }
  }
  const encoded = segments.join(":");
  if (encoded.length > 100) {
    throw new Error(`customId exceeds Discord 100-char limit: ${encoded.length}`);
  }
  return encoded;
}

export function decodeCustomId(raw: string): ParsedCustomId | null {
  const segments = raw.split(":");
  if (segments.length < 2 || segments.length > 4) {
    return null;
  }
  if (!segments.every((segment) => SEGMENT_PATTERN.test(segment))) {
    return null;
  }
  const [domain, action, id, arg] = segments;
  if (domain === undefined || action === undefined) {
    return null;
  }
  return {
    domain,
    action,
    ...(id !== undefined ? { id } : {}),
    ...(arg !== undefined ? { arg } : {}),
  };
}

/** The database ID of the record that the component is about. */
export function readRecordId({ id }: ParsedCustomId): number {
  const recordId = Number(id);
  if (!Number.isSafeInteger(recordId)) {
    throw new Error(`Invalid ID in customId: ${id}`);
  }
  return recordId;
}
