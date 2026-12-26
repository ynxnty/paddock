import {
  completeEffect,
  type DatabaseHandle,
  findIncompleteEffect,
  findProof,
  findRecordHolder,
  findReport,
  findTaSubmission,
  listDueEffectIds,
  makeIncompleteEffectsDue,
  rescheduleEffect,
  saveProofArchive,
} from "../db/index.js";
import type { DiscordEffect } from "../domain/index.js";
import type { PanelPublisher } from "./panels.js";
import type { DiscordGateway } from "./ports.js";
import { syncSessionThread } from "./sessionThread.js";

const BASE_RETRY_DELAY_MS = 15_000;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;
const ATTENTION_EVERY_ATTEMPTS = 5;

export interface EffectFailure {
  effectId: number;
  effect: DiscordEffect;
  attempts: number;
  /** True on every fifth failure: often enough that Staff should look at it. */
  needsAttention: boolean;
}

export interface OutboxOptions {
  dbHandle: DatabaseHandle;
  gateway: DiscordGateway;
  panels: PanelPublisher;
  onEffectFailure: (failure: EffectFailure, error: unknown) => void;
  clock?: () => number;
}

/** Executes the Discord side effects recorded in SQLite, outside any transaction. */
export class Outbox {
  private readonly inFlight = new Map<number, Promise<boolean>>();
  private readonly lastByTarget = new Map<string, Promise<unknown>>();
  private readonly clock: () => number;

  constructor(private readonly options: OutboxOptions) {
    this.clock = options.clock ?? Date.now;
  }

  /** Call once at startup: a restart retries everything incomplete without waiting out backoff. */
  recover(): void {
    makeIncompleteEffectsDue(this.options.dbHandle.db, this.clock());
  }

  /** Effects not yet started when `stopSignal` is aborted stay recorded for the next start. */
  async processDue(stopSignal?: AbortSignal): Promise<void> {
    const { db } = this.options.dbHandle;
    const lanes = new Map<string, number[]>();
    for (const id of listDueEffectIds(db, this.clock())) {
      const effect = findIncompleteEffect(db, id)?.effect;
      const lane = (effect && syncTarget(effect)) ?? "others";
      lanes.set(lane, [...(lanes.get(lane) ?? []), id]);
    }
    // Side by side, so that a slow call for one Session does not hold up the others.
    await Promise.all([...lanes.values()].map((ids) => this.runInOrder(ids, stopSignal)));
  }

  private async runInOrder(effectIds: number[], stopSignal?: AbortSignal): Promise<void> {
    for (const id of effectIds) {
      if (stopSignal?.aborted) {
        return;
      }
      await this.run(id);
    }
  }

  /** Runs one recorded effect now. Resolves to false if it failed and was scheduled for retry. */
  run(effectId: number): Promise<boolean> {
    const running = this.inFlight.get(effectId);
    if (running !== undefined) {
      return running;
    }
    const attempt = this.attemptInOrder(effectId).finally(() => this.inFlight.delete(effectId));
    this.inFlight.set(effectId, attempt);
    return attempt;
  }

  /** Effects that sync the same target must not overlap, or the older one could finish last. */
  private attemptInOrder(effectId: number): Promise<boolean> {
    const effect = findIncompleteEffect(this.options.dbHandle.db, effectId)?.effect;
    const target = effect && syncTarget(effect);
    if (target === undefined) {
      return this.attempt(effectId);
    }
    const previous = this.lastByTarget.get(target) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(() => this.attempt(effectId));
    this.lastByTarget.set(target, current);
    return current;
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
      const needsAttention = attempts % ATTENTION_EVERY_ATTEMPTS === 0;
      this.options.onEffectFailure(
        { effectId, effect: pending.effect, attempts, needsAttention },
        error,
      );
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
      case "sync_session_thread":
        return syncSessionThread(this.options.dbHandle, gateway, effect, this.clock());
      case "archive_proof": {
        const { db } = this.options.dbHandle;
        const proof = findProof(db, effect.proofId);
        if (proof?.archiveMessageId === null) {
          saveProofArchive(db, proof.id, await gateway.archiveProof(proof));
        }
        return;
      }
      case "request_ta_review": {
        const submission = findTaSubmission(this.options.dbHandle.db, effect.submissionId);
        if (submission?.status === "PENDING") {
          await gateway.requestTaReview(submission);
        }
        return;
      }
      case "request_report_review": {
        const report = findReport(this.options.dbHandle.db, effect.reportId);
        if (report?.status === "PENDING") {
          await gateway.requestReportReview(report);
        }
        return;
      }
      case "sync_record_holder_role": {
        const holder = findRecordHolder(this.options.dbHandle.db, effect.courseId);
        return gateway.syncRecordHolderRole(holder.roleId, holder.discordUserId);
      }
      case "update_embed":
        return panels.publish(effect.panelKey);
      case "notify_user":
        return gateway.notifyUserOrFallback(effect.discordUserId, effect.content);
      case "notify_admin_log":
        return gateway.notifyAdminLog(effect.content);
      case "notify_staff":
        return gateway.notifyStaff(effect.content);
      default:
        // Written by another version of the bot: keep it pending instead of dropping it.
        throw new Error(`Unsupported effect type: ${(effect as { type: string }).type}`);
    }
  }
}

function syncTarget(effect: DiscordEffect): string | undefined {
  switch (effect.type) {
    case "update_embed":
      return `panel:${effect.panelKey}`;
    case "sync_session_thread":
      return `session:${effect.sessionId}`;
    case "archive_proof":
      // Downloads can be slow, and must not hold up the notices to Players and Staff.
      return `proof:${effect.proofId}`;
    case "sync_record_holder_role":
      return `role:${effect.courseId}`;
    default:
      return undefined;
  }
}
