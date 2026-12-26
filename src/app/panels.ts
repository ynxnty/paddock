import {
  countQueueEntries,
  type DatabaseHandle,
  enqueueEffect,
  findPersistentMessage,
  findRotationCourses,
  listCourseRanking,
  runImmediateTransaction,
  savePersistentMessage,
} from "../db/index.js";
import { PANEL_KEYS, type PanelKey } from "../domain/index.js";
import type { Outbox } from "./outbox.js";
import type { DiscordGateway, PanelView } from "./ports.js";

export interface PanelPublisherOptions {
  dbHandle: DatabaseHandle;
  gateway: DiscordGateway;
  channelIds: Record<PanelKey, string>;
  sessionPlayerCount: number;
  /** How many Players the TA ranking lists per Course. */
  taRankingLimit: number;
}

export class PanelPublisher {
  constructor(private readonly options: PanelPublisherOptions) {}

  /** Call through the Outbox, which keeps publishes of the same panel from overlapping. */
  async publish(key: PanelKey): Promise<void> {
    const { dbHandle, gateway } = this.options;
    const channelId = this.options.channelIds[key];
    const stored = findPersistentMessage(dbHandle.db, key);
    const existingMessageId = stored?.channelId === channelId ? stored.messageId : null;
    const messageId = await gateway.publishPanel(channelId, existingMessageId, this.readView(key));
    savePersistentMessage(dbHandle.db, { key, channelId, messageId }, Date.now());
  }

  private readView(key: PanelKey): PanelView {
    const { db } = this.options.dbHandle;
    switch (key) {
      case "queue":
        return {
          key,
          waitingCount: countQueueEntries(db),
          sessionPlayerCount: this.options.sessionPlayerCount,
        };
      case "rotation":
        return {
          key,
          current: findRotationCourses(db, "current"),
          next: findRotationCourses(db, "next"),
        };
      case "ta_ranking":
        return {
          key,
          courses:
            findRotationCourses(db, "current")?.map((course) => ({
              ...course,
              ranking: listCourseRanking(db, course.id, this.options.taRankingLimit).map(
                ({ ign, timeMs }) => ({ ign, timeMs }),
              ),
            })) ?? null,
        };
    }
  }
}

/** Installs or refreshes every panel. A `false` entry failed and stays queued for retry. */
export async function setupPanels(
  { dbHandle, outbox }: { dbHandle: DatabaseHandle; outbox: Outbox },
  now: number = Date.now(),
): Promise<Record<PanelKey, boolean>> {
  const queued = runImmediateTransaction(dbHandle.sqlite, () =>
    PANEL_KEYS.map(
      (panelKey) =>
        [panelKey, enqueueEffect(dbHandle.db, { type: "update_embed", panelKey }, now)] as const,
    ),
  );
  const results = await Promise.all(
    queued.map(async ([panelKey, effectId]) => [panelKey, await outbox.run(effectId)] as const),
  );
  return Object.fromEntries(results) as Record<PanelKey, boolean>;
}
