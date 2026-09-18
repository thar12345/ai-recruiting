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

/** The widest admission budget `admit_triage_reply_history_read` accepts. */
const maximumAdmissionBudgetMilliseconds = 600_000;

/**
 * Why a pass ended before visiting every listed row. `budget_spent` is this
 * lane spending its own reserved slice of the shared connection window;
 * `window_held` is the window being full or cooled down while this lane still
 * had slice left, which is the shape starvation by the Sending lane takes.
 */
export type SettleAmbiguousTriageReplySendsStopReason =
  | "budget_spent"
  | "deadline"
  | "provider_cooldown"
  | "row_failure"
  | "window_held";

export type SettleAmbiguousTriageReplySendsOptions = Readonly<{
  limit?: number;
  /**
   * Slice of the shared connection window this pass may reserve. Sending's
   * three history resources run first in the same reconcile run against the
   * same durable ledger; without a slice held back for Triage they spend the
   * whole window and every ambiguous send defers, run after run.
   */
  endpointBudget: number;
  /** Absolute run budget for this worker's own loop. */
  deadlineAt: Date;
  now: () => Date;
  /** Keys the counted pass, so a retried step does not count it twice. */
  reconcileRunId: string;
  shouldContinue?: () => boolean;
}>;

/** Counts only: no send, thread or email identifier leaves the hook. */
export type SettleAmbiguousTriageReplySendsResult = Readonly<{
  /** Admissions refused for one send alone; the pass skipped it and went on. */
  admissionRefused: number;
  /** Rows left for the next run because the pass stopped before them. */
  deferred: number;
  /** Pages this pass reserved against the shared connection window. */
  endpointCalls: number;
  /** Why the pass stopped early, or null when it visited every listed row. */
  stopReason: SettleAmbiguousTriageReplySendsStopReason | null;
  /** Provider or shared-window guidance carried by that stop, if any. */
  retryAt: Date | null;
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
      reason: SettleAmbiguousTriageReplySendsStopReason;
      historyUnavailable: boolean;
      failed: boolean;
      retryAt: Date | null;
    }>
  | Readonly<{ item: SentReplyObservation; outcome: "matched" }>
  | Readonly<{
      outcome:
        "duplicate" | "inconclusive" | "none" | "refused" | "unavailable";
    }>;

/** Shared spend across the rows of one pass. */
type EndpointSpend = { calls: number };

/**
 * What the database may still wait on the shared budget row. It judges that
 * wait against its own clock, so it is given a duration rather than this
 * worker's wall-clock deadline.
 */
function admissionBudgetMilliseconds(
  options: SettleAmbiguousTriageReplySendsOptions,
): number {
  const remaining = Math.ceil(
    options.deadlineAt.valueOf() - options.now().valueOf(),
  );
  return Math.max(
    1,
    Math.min(maximumAdmissionBudgetMilliseconds, remaining || 1),
  );
}

async function searchHistory(
  ports: SettleAmbiguousTriageReplySendsPorts,
  options: SettleAmbiguousTriageReplySendsOptions,
  spend: EndpointSpend,
  due: AmbiguousTriageReplySendDue,
  threadId: string,
  now: Date,
): Promise<Search> {
  const stopped = (
    reason: SettleAmbiguousTriageReplySendsStopReason,
    extra: Readonly<{
      historyUnavailable?: boolean;
      failed?: boolean;
      retryAt?: Date;
    }> = {},
  ): Search => ({
    outcome: "stopped",
    reason,
    historyUnavailable: extra.historyUnavailable ?? false,
    failed: extra.failed ?? false,
    retryAt: extra.retryAt ?? null,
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
    if (!canContinue()) return stopped("deadline");
    // Checked before the reservation, so a refusal below can only be the shared
    // window held by the other lane, never this lane's own allowance.
    if (spend.calls >= options.endpointBudget) return stopped("budget_spent");
    let admission: Awaited<
      ReturnType<TriageReplySendStorePort["admitTriageReplyHistoryRead"]>
    >;
    try {
      admission = await ports.store.admitTriageReplyHistoryRead({
        sendId: due.sendId,
        mailboxAddress: due.mailboxAddress,
        threadId,
        budgetMs: admissionBudgetMilliseconds(options),
      });
    } catch {
      return stopped("row_failure", { failed: true });
    }
    // Scoped to this send: settled elsewhere, too fresh, or bound to another
    // mailbox, thread or connection. The rows behind it are unaffected.
    if (admission.outcome === "unavailable") return { outcome: "refused" };
    if (admission.outcome === "expired") return stopped("deadline");
    if (admission.outcome === "deferred")
      return stopped("window_held", { retryAt: admission.retryAt });
    spend.calls += 1;
    // The durable reservation remains spent if the run deadline elapsed while waiting.
    if (!canContinue()) return stopped("deadline");
    const listed = await ports.reply.listSentReplies({
      createdFrom: new Date(expected.from),
      createdThrough: new Date(expected.through),
      cursor,
      mailboxAddress: due.mailboxAddress,
      threadId,
    });
    if (listed.outcome === "rate_limited") {
      const retryAt = rateLimitRetryAt(options.now(), listed.retryAfterMs);
      try {
        await ports.store.recordTriageReplyHistoryCooldown({
          sendId: due.sendId,
          retryAt,
        });
      } catch {
        // A failed cooldown write cannot permit the next row to hit the provider.
        return stopped("row_failure", {
          historyUnavailable: true,
          failed: true,
        });
      }
      return stopped("provider_cooldown", {
        historyUnavailable: true,
        retryAt,
      });
    }
    if (!canContinue()) return stopped("deadline");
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
 *
 * Every page is reserved against the connection-wide window Sending's history
 * consumers share, from a slice `endpointBudget` bounds, and the pass reports
 * why it stopped: spending that slice, the window being held elsewhere, a
 * provider cooldown, the run budget, or a storage failure. An admission
 * refused for one send skips that send alone, so a row the listing offers but
 * the admission never accepts cannot block the rows behind it.
 */
export async function settleAmbiguousTriageReplySends(
  ports: SettleAmbiguousTriageReplySendsPorts,
  options: SettleAmbiguousTriageReplySendsOptions,
): Promise<SettleAmbiguousTriageReplySendsResult> {
  if (!Number.isFinite(options.deadlineAt.valueOf()))
    throw new Error("invalid_history_deadline");
  if (!Number.isInteger(options.endpointBudget) || options.endpointBudget < 1)
    throw new Error("invalid_history_endpoint_budget");
  const limit = Math.min(
    options.limit ?? ambiguousTriageReplySendBatchLimit,
    ambiguousTriageReplySendBatchLimit,
  );
  const spend: EndpointSpend = { calls: 0 };
  let stopReason: SettleAmbiguousTriageReplySendsStopReason | null = null;
  let retryAt: Date | null = null;
  const counts = {
    admissionRefused: 0,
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
      stopReason = "deadline";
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
        spend,
        send,
        send.expectedProviderThreadId,
        now,
      );
      if (search.outcome === "stopped") {
        if (search.historyUnavailable) counts.historyUnavailable += 1;
        if (search.failed) counts.rowFailures += 1;
        // A row this pass attempted is reported by its own outcome; counting it
        // here as well would over-report the rows left for the next run.
        counts.deferred =
          due.length -
          index -
          (search.historyUnavailable || search.failed ? 1 : 0);
        stopReason = search.reason;
        retryAt = search.retryAt;
        break;
      }
      switch (search.outcome) {
        case "refused":
          counts.admissionRefused += 1;
          break;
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
  return Object.freeze({
    ...counts,
    endpointCalls: spend.calls,
    retryAt,
    stopReason,
  });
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
