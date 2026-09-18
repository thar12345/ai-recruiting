import { normalizeTriageReplyBodyForMatch } from "@provena/domain";

import { rateLimitRetryAt } from "../sending/reconcile-history.ts";

import type { SendingReplyPort, SentReplyObservation } from "./ports.ts";
import {
  composeTriageReplyDeliveredText,
  sendTriageReply,
  type AmbiguousTriageReplySendDue,
  type SendTriageReplyPorts,
  type SendTriageReplyResult,
  type TriageReplySendStorePort,
} from "./reply-send.ts";

/** Architecture §3.7: at most fifty ambiguous sends per reconcile run. */
export const ambiguousTriageReplySendBatchLimit = 50;

/** Pages of one thread's sent history read for one send. */
export const ambiguousTriageReplySendPageBudget = 5;

/**
 * Clock skew allowed either side of the window. The database refuses a match
 * that predates the first claim by more than five minutes, so this stays well
 * inside that.
 */
const windowSkewMilliseconds = 2 * 60_000;

export type SettleAmbiguousTriageReplySendsPorts = Readonly<{
  reply: Pick<SendingReplyPort, "listSentReplies">;
  store: Pick<
    TriageReplySendStorePort,
    | "admitTriageReplyHistoryRead"
    | "recordTriageReplyHistoryCooldown"
    | "listAmbiguousTriageReplySendsDue"
    | "recordAmbiguousTriageReplySent"
    | "settleUnmatchedAmbiguousTriageReplySend"
  >;
}>;

export type SettleAmbiguousTriageReplySendsOptions = Readonly<{
  limit?: number;
  /** Absolute run budget, also checked by SQL after admission lock waits. */
  deadlineAt: Date;
  now: () => Date;
  /** Keys the counted pass, so a retried step does not count it twice. */
  reconcileRunId: string;
  shouldContinue?: () => boolean;
}>;

/** Counts only: no send, thread or email identifier leaves the hook. */
export type SettleAmbiguousTriageReplySendsResult = Readonly<{
  /** Rows left for the next run because the budget was spent. */
  deferred: number;
  /** More than one email matched; the operator task stays open. */
  duplicateEvidence: number;
  /**
   * The mailbox sent something into the thread in the window that is not an
   * exact match; no pass was counted and the send stays ambiguous.
   */
  inconclusiveEvidence: number;
  /**
   * A second pass that found no email from the mailbox in the thread at all
   * failed the send; its task stays open.
   */
  failedLost: number;
  /** The history could not be read to its end; no pass was counted. */
  historyUnavailable: number;
  listed: number;
  /** A pass without a match, recorded or not yet due to count. */
  pendingSecondPass: number;
  recorded: number;
  /** Row failures; admission or cooldown storage failures also stop the pass. */
  rowFailures: number;
  /** Settled by someone else between the list and the write. */
  settledElsewhere: number;
  /** The thread has no provider identifier yet; no pass was counted. */
  threadUnbound: number;
}>;

type Expectation = Readonly<{
  from: number;
  mailboxAddress: string;
  normalizedBody: string;
  subject: string;
  threadId: string;
  through: number;
}>;

/**
 * Any email this mailbox sent into the thread inside the window. An item
 * without a thread identifier is counted too: the listing was already scoped
 * to the thread, and absence of proof is not proof of absence.
 */
function isCandidate(
  item: SentReplyObservation,
  expected: Expectation,
): boolean {
  const created = Date.parse(item.createdAt);
  return (
    (item.threadId === null || item.threadId === expected.threadId) &&
    item.mailboxAddress.toLowerCase() === expected.mailboxAddress &&
    Number.isFinite(created) &&
    created >= expected.from &&
    created <= expected.through
  );
}

function matches(item: SentReplyObservation, expected: Expectation): boolean {
  return (
    isCandidate(item, expected) &&
    item.threadId === expected.threadId &&
    item.subject.trim() === expected.subject &&
    normalizeTriageReplyBodyForMatch(item.bodyText) === expected.normalizedBody
  );
}

type Search =
  | Readonly<{
      outcome: "stopped";
      historyUnavailable: boolean;
      failed: boolean;
    }>
  | Readonly<{ item: SentReplyObservation; outcome: "matched" }>
  | Readonly<{
      outcome: "duplicate" | "inconclusive" | "none" | "unavailable";
    }>;

async function searchHistory(
  ports: SettleAmbiguousTriageReplySendsPorts,
  options: SettleAmbiguousTriageReplySendsOptions,
  due: AmbiguousTriageReplySendDue,
  threadId: string,
  now: Date,
): Promise<Search> {
  const stopped = (historyUnavailable = false, failed = false): Search => ({
    outcome: "stopped",
    historyUnavailable,
    failed,
  });
  const canContinue = () =>
    options.now().valueOf() < options.deadlineAt.valueOf() &&
    (options.shouldContinue?.() ?? true);
  const expected: Expectation = Object.freeze({
    from: Date.parse(due.windowStartedAt) - windowSkewMilliseconds,
    mailboxAddress: due.mailboxAddress.toLowerCase(),
    normalizedBody: normalizeTriageReplyBodyForMatch(
      composeTriageReplyDeliveredText(due),
    ),
    subject: due.subject.trim(),
    threadId,
    through: now.getTime() + windowSkewMilliseconds,
  });
  const found: SentReplyObservation[] = [];
  let candidates = 0;
  let cursor: string | null = null;
  for (let page = 0; page < ambiguousTriageReplySendPageBudget; page += 1) {
    if (!canContinue()) return stopped();
    let admission: Awaited<
      ReturnType<TriageReplySendStorePort["admitTriageReplyHistoryRead"]>
    >;
    try {
      admission = await ports.store.admitTriageReplyHistoryRead({
        sendId: due.sendId,
        mailboxAddress: due.mailboxAddress,
        threadId,
        deadlineAt: options.deadlineAt,
      });
    } catch {
      return stopped(false, true);
    }
    // The durable reservation remains spent if the run deadline elapsed while waiting.
    if (admission.outcome !== "admitted" || !canContinue()) return stopped();
    const listed = await ports.reply.listSentReplies({
      createdFrom: new Date(expected.from),
      createdThrough: new Date(expected.through),
      cursor,
      mailboxAddress: due.mailboxAddress,
      threadId,
    });
    if (listed.outcome === "rate_limited") {
      try {
        await ports.store.recordTriageReplyHistoryCooldown({
          sendId: due.sendId,
          retryAt: rateLimitRetryAt(options.now(), listed.retryAfterMs),
        });
      } catch {
        // A failed cooldown write cannot permit the next row to hit the provider.
        return stopped(true, true);
      }
      return stopped(true);
    }
    if (!canContinue()) return stopped();
    if (listed.outcome !== "listed") return { outcome: "unavailable" };
    found.push(...listed.items.filter((item) => matches(item, expected)));
    candidates += listed.items.filter((item) =>
      isCandidate(item, expected),
    ).length;
    if (listed.nextCursor === null) {
      if (found.length > 1) return { outcome: "duplicate" };
      const [item] = found;
      if (item !== undefined) return { item, outcome: "matched" };
      // An email from this mailbox in the thread and window that differs in
      // subject or text (quoted history, a signature, an added prefix) may
      // be this reply. Failing the send would reopen Reply and risk a second
      // email, so it stays ambiguous for an operator (I12).
      return { outcome: candidates > 0 ? "inconclusive" : "none" };
    }
    cursor = listed.nextCursor;
  }
  // History read only in part cannot prove the email absent.
  return { outcome: "unavailable" };
}

/**
 * The ambiguity settlement hook Sending's reconcile runs (SND-T2b). For each
 * ambiguous send old enough for its email to have reached history, it reads
 * the mailbox's sent mail in the thread and records the one email whose
 * thread, subject, normalised text and time match. Only a pass that read the
 * whole history and found no email from the mailbox in the thread inside the
 * window is counted, and the database fails the send on the second such pass;
 * a pass that could not read history, found more than one match, or found a
 * near miss counts nothing and leaves the send ambiguous with its task open. Nothing is ever
 * sent from here.
 */
export async function settleAmbiguousTriageReplySends(
  ports: SettleAmbiguousTriageReplySendsPorts,
  options: SettleAmbiguousTriageReplySendsOptions,
): Promise<SettleAmbiguousTriageReplySendsResult> {
  if (!Number.isFinite(options.deadlineAt.valueOf()))
    throw new Error("invalid_history_deadline");
  const limit = Math.min(
    options.limit ?? ambiguousTriageReplySendBatchLimit,
    ambiguousTriageReplySendBatchLimit,
  );
  const counts = {
    deferred: 0,
    duplicateEvidence: 0,
    failedLost: 0,
    historyUnavailable: 0,
    inconclusiveEvidence: 0,
    listed: 0,
    pendingSecondPass: 0,
    recorded: 0,
    rowFailures: 0,
    settledElsewhere: 0,
    threadUnbound: 0,
  };
  const due = await ports.store.listAmbiguousTriageReplySendsDue({
    limit,
    now: options.now(),
  });
  counts.listed = due.length;

  for (const [index, send] of due.entries()) {
    if (
      options.now().valueOf() >= options.deadlineAt.valueOf() ||
      (options.shouldContinue !== undefined && !options.shouldContinue())
    ) {
      counts.deferred = due.length - index;
      break;
    }
    try {
      if (send.expectedProviderThreadId === null) {
        counts.threadUnbound += 1;
        continue;
      }
      const now = options.now();
      const search = await searchHistory(
        ports,
        options,
        send,
        send.expectedProviderThreadId,
        now,
      );
      if (search.outcome === "stopped") {
        counts.deferred = due.length - index;
        if (search.historyUnavailable) counts.historyUnavailable += 1;
        if (search.failed) counts.rowFailures += 1;
        break;
      }
      switch (search.outcome) {
        case "unavailable":
          counts.historyUnavailable += 1;
          break;
        case "duplicate":
          counts.duplicateEvidence += 1;
          break;
        case "inconclusive":
          counts.inconclusiveEvidence += 1;
          break;
        case "matched": {
          const recorded = await ports.store.recordAmbiguousTriageReplySent({
            deliveredBodyText: composeTriageReplyDeliveredText(send),
            providerEmailId: search.item.emailId,
            providerThreadId: send.expectedProviderThreadId,
            sendId: send.sendId,
            sentAt: new Date(search.item.createdAt),
          });
          if (recorded.outcome === "recorded") counts.recorded += 1;
          else counts.settledElsewhere += 1;
          break;
        }
        case "none": {
          const settled =
            await ports.store.settleUnmatchedAmbiguousTriageReplySend({
              now,
              reconcileRunId: options.reconcileRunId,
              sendId: send.sendId,
            });
          if (settled.outcome === "failed") counts.failedLost += 1;
          else if (settled.outcome === "pending_second_pass")
            counts.pendingSecondPass += 1;
          else counts.settledElsewhere += 1;
          break;
        }
      }
    } catch {
      counts.rowFailures += 1;
    }
  }
  return Object.freeze(counts);
}

/** Sends recovered per reconcile run: each may make one provider call. */
export const stuckTriageReplySendBatchLimit = 50;

export type RecoverStuckTriageReplySendsPorts = SendTriageReplyPorts &
  Readonly<{
    store: Pick<TriageReplySendStorePort, "listTriageReplySendsDue">;
  }>;

/** Counts only, by the outcome `sendTriageReply` gave each send. */
export type RecoverStuckTriageReplySendsResult = Readonly<{
  deferred: number;
  listed: number;
  outcomes: Readonly<Partial<Record<SendTriageReplyResult["outcome"], number>>>;
  rowFailures: number;
}>;

/**
 * Recovery for sends that never settled: queued with no delivery, or claimed
 * by a worker that died. Each goes through the worker's own path, so the claim
 * decides what a lapsed attempt means — a held effect row settles the send
 * ambiguous and a completed one records it sent — and the provider is called
 * only for a send no attempt ever reached. An ambiguous send is never listed
 * and never claimed.
 */
export async function recoverStuckTriageReplySends(
  ports: RecoverStuckTriageReplySendsPorts,
  options: Readonly<{ limit?: number; shouldContinue?: () => boolean }> = {},
): Promise<RecoverStuckTriageReplySendsResult> {
  const limit = Math.min(
    options.limit ?? stuckTriageReplySendBatchLimit,
    stuckTriageReplySendBatchLimit,
  );
  const due = await ports.store.listTriageReplySendsDue({
    limit,
    now: ports.now(),
  });
  const outcomes: Partial<Record<SendTriageReplyResult["outcome"], number>> =
    {};
  let deferred = 0;
  let rowFailures = 0;
  for (const [index, send] of due.entries()) {
    if (options.shouldContinue !== undefined && !options.shouldContinue()) {
      deferred = due.length - index;
      break;
    }
    try {
      const result = await sendTriageReply(ports, { sendId: send.sendId });
      outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    } catch {
      rowFailures += 1;
    }
  }
  return Object.freeze({
    deferred,
    listed: due.length,
    outcomes: Object.freeze(outcomes),
    rowFailures,
  });
}
