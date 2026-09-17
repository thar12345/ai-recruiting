import type { ReplyClassificationState } from "@provena/domain";

import type { ReplyHandoffAcknowledgementOutcome } from "../sending/reply-handoff.ts";

/**
 * `private.accept_reply_handoff`. The worker passes the classifier gate from
 * its own configuration because the database cannot read it, and the gate
 * decides only whether a classification job is requested, never whether the
 * reply is accepted.
 */
export type AcceptReplyHandoffCommand = Readonly<{
  classifierEnabled: boolean;
  correlationId: string;
  /**
   * Null only from the due list, when no generation of the handoff was ever
   * published: the reply is still accepted, nothing is acknowledged, and a
   * failed handoff becomes a Triage task.
   */
  dispatchGeneration: number | null;
  messageId: string;
  now: Date;
}>;

/**
 * Acceptance and acknowledgement are separate facts. A redelivered older
 * generation is `already_accepted` for Triage and `stale_generation` for the
 * handoff, and both are recorded rather than collapsed into one outcome.
 *
 * `acknowledgement` answers exactly `dispatchGeneration`, which is echoed so
 * a caller never pairs the answer with a generation it observed elsewhere.
 * `classificationState` is null only when the reply was not found.
 */
export type AcceptReplyHandoffOutcome = Readonly<{
  acknowledgement: ReplyHandoffAcknowledgementOutcome;
  classificationState: ReplyClassificationState | null;
  dispatchGeneration: number | null;
  outcome: "accepted" | "already_accepted" | "not_found";
}>;

export interface ReplyIntakeStorePort {
  readonly acceptReplyHandoff: (
    command: AcceptReplyHandoffCommand,
  ) => Promise<AcceptReplyHandoffOutcome>;
}

/**
 * `private.list_reply_handoffs_due_for_triage`: the handoffs no delivery
 * reached. A pending handoff is due only once Sending's recovery would
 * redeliver it; a failed one always is. Least recently attempted first. The
 * worker accepts each row with `acceptReplyHandoff` in its own transaction, so
 * no transaction locks more than one reply's candidacy.
 */
export type ListReplyHandoffsDueForTriageQuery = Readonly<{
  /** Between 1 and 50. */
  limit: number;
  now: Date;
}>;

/** `dispatchGeneration` is the highest published one, or null when none was. */
export type ReplyHandoffDueForTriage = Readonly<{
  dispatchGeneration: number | null;
  messageId: string;
}>;

export interface ReplyHandoffDuePort {
  readonly listReplyHandoffsDueForTriage: (
    query: ListReplyHandoffsDueForTriageQuery,
  ) => Promise<readonly ReplyHandoffDueForTriage[]>;
}

/** `list_reply_handoffs_due_for_triage` answers at most this many rows. */
export const replyHandoffDueForTriageBatchLimit = 50;

/**
 * Accept one handoff, for a delivery or a due-list row. The database owns
 * every rule; the use case exists so the worker and the sweep reach the store
 * through the same door.
 */
export function acceptReplyHandoff(
  ports: Readonly<{ store: ReplyIntakeStorePort }>,
  command: AcceptReplyHandoffCommand,
): Promise<AcceptReplyHandoffOutcome> {
  return ports.store.acceptReplyHandoff(command);
}

/**
 * Counts only: a sweep's result is printed and must name no reply. `failed`
 * rows threw and rolled back; `deferred` rows were listed but not attempted
 * because the caller asked the pass to stop.
 */
export type AcceptDueReplyHandoffsResult = Readonly<{
  acknowledgement: Readonly<Record<ReplyHandoffAcknowledgementOutcome, number>>;
  deferred: number;
  failed: number;
  outcome: Readonly<Record<AcceptReplyHandoffOutcome["outcome"], number>>;
  scanned: number;
}>;

/**
 * One bounded pass over the due list. Each row is its own `acceptReplyHandoff`
 * call, and so its own transaction: accepting a batch in one transaction would
 * lock several candidacies at once and could deadlock with Sending's reply
 * capture. Rows are accepted one after another rather than concurrently for
 * the same reason. A row that throws is counted as failed and the pass moves
 * on: its rollback leaves it least recently attempted, so stopping there would
 * put the same row first on every later pass and accept nothing behind it.
 *
 * `shouldContinue` is asked before each row, so a caller with a time budget
 * stops between transactions; the rows it did not reach are `deferred` and
 * stay due for the next pass.
 *
 * `excludeMessageIds` lets a caller that loops over passes skip rows it has
 * already attempted, because an unpublishable handoff stays due and would
 * otherwise come back on every pass.
 */
export async function acceptDueReplyHandoffs(
  ports: Readonly<{
    due: ReplyHandoffDuePort;
    newCorrelationId: () => string;
    now: () => Date;
    store: ReplyIntakeStorePort;
  }>,
  request: Readonly<{
    classifierEnabled: boolean;
    excludeMessageIds?: ReadonlySet<string>;
    limit?: number;
    shouldContinue?: () => boolean;
  }>,
): Promise<
  AcceptDueReplyHandoffsResult &
    Readonly<{ attemptedMessageIds: readonly string[] }>
> {
  const limit = request.limit ?? replyHandoffDueForTriageBatchLimit;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > replyHandoffDueForTriageBatchLimit
  ) {
    throw new Error("reply_handoff_due_invalid_limit");
  }
  const rows = await ports.due.listReplyHandoffsDueForTriage({
    limit,
    now: ports.now(),
  });
  const acknowledgement = {
    accepted: 0,
    already_accepted: 0,
    not_found: 0,
    stale_generation: 0,
  } satisfies Record<ReplyHandoffAcknowledgementOutcome, number>;
  const outcome = {
    accepted: 0,
    already_accepted: 0,
    not_found: 0,
  } satisfies Record<AcceptReplyHandoffOutcome["outcome"], number>;
  const attemptedMessageIds: string[] = [];
  let deferred = 0;
  let failed = 0;
  let stopped = false;
  for (const row of rows) {
    if (request.excludeMessageIds?.has(row.messageId) === true) continue;
    stopped ||= request.shouldContinue?.() === false;
    if (stopped) {
      deferred += 1;
      continue;
    }
    attemptedMessageIds.push(row.messageId);
    let accepted: AcceptReplyHandoffOutcome;
    try {
      accepted = await acceptReplyHandoff(ports, {
        classifierEnabled: request.classifierEnabled,
        correlationId: ports.newCorrelationId(),
        dispatchGeneration: row.dispatchGeneration,
        messageId: row.messageId,
        now: ports.now(),
      });
    } catch {
      failed += 1;
      continue;
    }
    acknowledgement[accepted.acknowledgement] += 1;
    outcome[accepted.outcome] += 1;
  }
  return Object.freeze({
    acknowledgement: Object.freeze(acknowledgement),
    attemptedMessageIds: Object.freeze(attemptedMessageIds),
    deferred,
    failed,
    outcome: Object.freeze(outcome),
    scanned: rows.length,
  });
}
