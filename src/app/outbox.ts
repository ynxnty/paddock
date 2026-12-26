import {
  completeEffect,
  type DatabaseHandle,
  findIncompleteEffect,
  listDueEffectIds,
  rescheduleEffect,
} from "../db/index.js";
import type { DiscordEffect } from "../domain/index.js";
import type { PanelPublisher } from "./panels.js";
import type { DiscordGateway } from "./ports.js";

const BASE_RETRY_DELAY_MS = 15_000;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;
const STUCK_AFTER_ATTEMPTS = 5;

export interface OutboxOptions {
  dbHandle: DatabaseHandle;
  gateway: DiscordGateway;
  panels: PanelPublisher;
  /** Called once per effect, when it has failed often enough that Staff should look at it. */
  onEffectStuck: (effect: DiscordEffect, error: unknown) => void;
  clock?: () => number;
}

/** Executes the Discord side effects recorded in SQLite, outside any transaction. */
export class Outbox {
  private readonly inFlight = new Map<number, Promise<boolean>>();
  private readonly clock: () => number;

  constructor(private readonly options: OutboxOptions) {
    this.clock = options.clock ?? Date.now;
  }

  async processDue(): Promise<void> {
    for (const id of listDueEffectIds(this.options.dbHandle.db, this.clock())) {
      await this.run(id);
    }
  }

  /** Runs one recorded effect now. Resolves to false if it failed and was scheduled for retry. */
  run(effectId: number): Promise<boolean> {
    const running = this.inFlight.get(effectId);
    if (running !== undefined) {
      return running;
    }
    const attempt = this.attempt(effectId).finally(() => this.inFlight.delete(effectId));
    this.inFlight.set(effectId, attempt);
    return attempt;
  }

  private async attempt(effectId: number): Promise<boolean> {
    const { db } = this.options.dbHandle;
    const pending = findIncompleteEffect(db, effectId);
    if (pending === undefined) {
      return true;
    }
    try {
      await this.execute(pending.effect);
    } catch (error) {
      const attempts = pending.attempts + 1;
      const delay = Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempts - 1), MAX_RETRY_DELAY_MS);
      rescheduleEffect(db, effectId, attempts, this.clock() + delay);
      if (attempts === STUCK_AFTER_ATTEMPTS) {
        this.options.onEffectStuck(pending.effect, error);
      }
      return false;
    }
    completeEffect(db, effectId, this.clock());
    return true;
  }

  private async execute(effect: DiscordEffect): Promise<void> {
    const { gateway, panels } = this.options;
    switch (effect.type) {
      case "delete_thread":
        return gateway.deleteThread(effect.threadId);
      case "sync_record_holder_role":
        return gateway.syncCourseRecordHolderRole(
          effect.roleId,
          effect.newHolderDiscordId,
          effect.previousHolderDiscordId,
        );
      case "update_embed":
        return panels.publish(effect.panelKey);
      case "notify_user":
        return gateway.notifyUserOrFallback(effect.discordUserId, effect.content);
      default:
        // Written by another version of the bot: keep it pending instead of dropping it.
        throw new Error(`Unsupported effect type: ${(effect as { type: string }).type}`);
    }
  }
}
