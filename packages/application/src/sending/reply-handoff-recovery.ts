import { replyHandoffDispatchBatchSize } from "@provena/domain";

export type ReplyHandoffRecoveryRow = Readonly<{
  dispatchGeneration: number;
  messageId: string;
  outcome: "exhausted" | "queued";
  outboxEventId: string | null;
}>;

export interface ReplyHandoffRecoveryStorePort {
  readonly recoverDue: (
    request: Readonly<{
      batchSize: number;
      now: Date;
    }>,
  ) => Promise<readonly ReplyHandoffRecoveryRow[]>;
  readonly backfill: (
    command: Readonly<{
      correlationId: string;
      messageId: string;
      now: Date;
    }>,
  ) => Promise<
    Readonly<{
      dispatchGeneration: number | null;
      outcome:
        "backfill_budget_exhausted" | "not_failed" | "not_found" | "queued";
      outboxEventId: string | null;
    }>
  >;
}

export type RecoverReplyHandoffsResult = Readonly<{
  exhausted: number;
  queued: number;
  scanned: number;
}>;

/** Appends durable retry generations only; the generic dispatcher is sole publisher. */
export async function recoverReplyHandoffs(
  store: ReplyHandoffRecoveryStorePort,
  request: Readonly<{ batchSize?: number; now: Date }>,
): Promise<RecoverReplyHandoffsResult> {
  if (
    request.batchSize !== undefined &&
    (!Number.isInteger(request.batchSize) || request.batchSize < 1)
  ) {
    throw new Error("reply_handoff_recovery_invalid_batch_size");
  }
  const batchSize = Math.min(
    request.batchSize ?? replyHandoffDispatchBatchSize,
    replyHandoffDispatchBatchSize,
  );
  const rows = await store.recoverDue({ batchSize, now: request.now });
  return Object.freeze({
    exhausted: rows.filter(({ outcome }) => outcome === "exhausted").length,
    queued: rows.filter(({ outcome }) => outcome === "queued").length,
    scanned: rows.length,
  });
}

/** Explicit operator replay; PostgreSQL enforces the two-backfill lifetime cap. */
export function backfillReplyHandoff(
  store: ReplyHandoffRecoveryStorePort,
  command: Readonly<{ correlationId: string; messageId: string; now: Date }>,
) {
  return store.backfill(command);
}
