import { eq } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { persistentMessages } from "../schema.js";

export interface PersistentMessage {
  key: string;
  channelId: string;
  messageId: string;
}

export function findPersistentMessage(
  db: PaddockDatabase,
  key: string,
): (PersistentMessage & { updatedAt: number }) | undefined {
  return db.select().from(persistentMessages).where(eq(persistentMessages.key, key)).get();
}

export function savePersistentMessage(
  db: PaddockDatabase,
  message: PersistentMessage,
  now: number,
): void {
  const values = { channelId: message.channelId, messageId: message.messageId, updatedAt: now };
  db.insert(persistentMessages)
    .values({ key: message.key, ...values })
    .onConflictDoUpdate({ target: persistentMessages.key, set: values })
    .run();
}
