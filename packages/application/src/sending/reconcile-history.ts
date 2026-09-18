export const sendingHistoryResourceKinds = Object.freeze([
  "inbound",
  "outbound",
  "attribution",
] as const);

export type SendingHistoryResourceKind =
  (typeof sendingHistoryResourceKinds)[number];

export type SendingHistoryResourceClaim = Readonly<{
  cursor: string | null;
  cursorId: string;
  kind: SendingHistoryResourceKind;
  previousCursors: readonly string[];
  providerCampaignId: string;
  providerConnectionId: string;
  mailboxEmail: string;
  /** Frozen resource inception or committed-watermark overlap for this scan. */
  scanLowerBound: Date;
  /** Frozen when a scan starts and retained until every page is committed. */
  scanUpperBound: Date;
  watermarkAt: Date | null;
}>;

export type SendingHistoryPageResult =
  | Readonly<{
      observationsPersisted: number;
      outcome: "committed";
      pagination: "exhausted" | "more";
      nextCursor: string | null;
      watermarkAt: Date | null;
    }>
  | Readonly<{
      errorCode: string;
      outcome: "incomplete";
    }>
  | Readonly<{
      errorCode: "email_endpoint_rate_limited" | "email_endpoint_budget_wait";
      outcome: "rate_limited";
      /** Relative provider guidance, applied to the post-call settlement time. */
      retryAfterMs: number | null;
    }>;

export interface SendingHistoryCursorStore {
  /** One durable, connection-wide rolling-window reservation before a page read. */
  admitEmailRead(
    request: Readonly<{ claimToken: string; cursorId: string }>,
  ): Promise<
    | Readonly<{ outcome: "admitted" }>
    | Readonly<{ outcome: "deferred"; retryAt: Date }>
    | Readonly<{ outcome: "lease_lost" }>
  >;
  /** The implementation selects the least-recently-started eligible resource. */
  claimNext(
    request: Readonly<{
      claimToken: string;
      kinds: readonly SendingHistoryResourceKind[];
      leaseSeconds: number;
      now: Date;
      overlapMs: number;
      workerId: string;
    }>,
  ): Promise<SendingHistoryResourceClaim | null>;
  settle(
    request: Readonly<{
      claimToken: string;
      cursorId: string;
      errorCode: string | null;
      now: Date;
      progress: Readonly<{
        cursor: string | null;
        scanLowerBound: Date | null;
        scanUpperBound: Date | null;
        watermarkAt: Date | null;
      }> | null;
      retryAt: Date | null;
    }>,
  ): Promise<"lease_lost" | "settled">;
}

/** Runtime placeholder until SND-15's protected cursor repository lands. */
export const unavailableSendingHistoryCursorStore: SendingHistoryCursorStore =
  Object.freeze({
    admitEmailRead: async () => ({ outcome: "lease_lost" as const }),
    claimNext: async () => null,
    settle: async (): Promise<"lease_lost"> => "lease_lost",
  });

export interface SendingHistoryPageProcessor {
  processPage(
    claim: SendingHistoryResourceClaim,
    request: Readonly<{
      deadlineAt: Date;
      overlapFrom: Date;
      pageSize: number;
      now: Date;
    }>,
  ): Promise<SendingHistoryPageResult>;
}

export type ReconcileSendingHistorySummary = Readonly<{
  endpointCalls: number;
  leaseLost: number;
  observationsPersisted: number;
  pagesCommitted: number;
  pagesIncomplete: number;
  rateLimited: boolean;
  resourcesClaimed: number;
}>;

export type ReconcileSendingHistoryOptions = Readonly<{
  deadlineMs: number;
  emailEndpointBudget: number;
  leaseSeconds: number;
  now: () => Date;
  overlapMs: number;
  pageSize: number;
  token: () => string;
  workerId: string;
}>;

const emptySummary: ReconcileSendingHistorySummary = Object.freeze({
  endpointCalls: 0,
  leaseLost: 0,
  observationsPersisted: 0,
  pagesCommitted: 0,
  pagesIncomplete: 0,
  rateLimited: false,
  resourcesClaimed: 0,
});

export const sendingHistoryMaximumPageSize = 100;
const rateLimitFallbackMilliseconds = 60_000;

export function rateLimitRetryAt(settledAt: Date, delay: number | null): Date {
  const validDelay = delay !== null && Number.isSafeInteger(delay) && delay > 0;
  const retryAt =
    settledAt.valueOf() + (validDelay ? delay : rateLimitFallbackMilliseconds);
  // Accepted but unrepresentable provider guidance must never become a short
  // fallback retry. Saturate at the JS timestamp ceiling, effectively requiring
  // operator repair; SQL discovery also fails closed on an unreadable date.
  return new Date(Math.min(retryAt, 8_640_000_000_000_000));
}

function validateOptions(options: ReconcileSendingHistoryOptions): void {
  for (const [name, value] of [
    ["deadlineMs", options.deadlineMs],
    ["emailEndpointBudget", options.emailEndpointBudget],
    ["leaseSeconds", options.leaseSeconds],
    ["overlapMs", options.overlapMs],
    ["pageSize", options.pageSize],
  ] as const) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error(`sending_history_invalid_${name}`);
    }
  }
  if (options.pageSize > sendingHistoryMaximumPageSize) {
    throw new Error("sending_history_invalid_pageSize");
  }
}

/**
 * Reconcile bounded pages from the oldest durable resource first.
 *
 * A resource yields after one page. Its store settlement updates
 * last-started-at, so another unfinished resource gets the next claim instead
 * of a busy mailbox monopolizing the run. All three email consumers spend the
 * same run allowance. A failed or partially persisted page releases its lease
 * with an error and no progress, which makes the exact page replayable.
 */
export async function reconcileSendingHistory(
  ports: Readonly<{
    processors: Readonly<
      Record<SendingHistoryResourceKind, SendingHistoryPageProcessor>
    > | null;
    store: SendingHistoryCursorStore;
  }>,
  options: ReconcileSendingHistoryOptions,
): Promise<ReconcileSendingHistorySummary> {
  validateOptions(options);
  if (ports.processors === null) return emptySummary;
  const startedAt = options.now().valueOf();
  const deadlineAt = new Date(startedAt + options.deadlineMs);
  const expired = () =>
    options.now().valueOf() - startedAt >= options.deadlineMs;
  let summary = emptySummary;

  while (!expired() && summary.endpointCalls < options.emailEndpointBudget) {
    const claimToken = options.token();
    const claimedAt = options.now();
    const claim = await ports.store.claimNext({
      claimToken,
      kinds: sendingHistoryResourceKinds,
      leaseSeconds: options.leaseSeconds,
      now: claimedAt,
      overlapMs: options.overlapMs,
      workerId: options.workerId,
    });
    if (claim === null) break;

    summary = {
      ...summary,
      resourcesClaimed: summary.resourcesClaimed + 1,
    };

    let page: SendingHistoryPageResult;
    let admissionRetryAt: Date | null = null;
    let admissionCompleted = false;
    try {
      const admission = await ports.store.admitEmailRead({
        claimToken,
        cursorId: claim.cursorId,
      });
      admissionCompleted = true;
      if (admission.outcome === "lease_lost") {
        summary = { ...summary, leaseLost: summary.leaseLost + 1 };
        break;
      }
      if (admission.outcome === "deferred") {
        admissionRetryAt = admission.retryAt;
        page = {
          outcome: "rate_limited",
          errorCode: "email_endpoint_budget_wait",
          retryAfterMs: null,
        };
      } else {
        summary = { ...summary, endpointCalls: summary.endpointCalls + 1 };
        page = await ports.processors[claim.kind].processPage(claim, {
          deadlineAt,
          now: options.now(),
          overlapFrom: claim.scanLowerBound,
          pageSize: options.pageSize,
        });
      }
    } catch {
      page = { outcome: "incomplete", errorCode: "history_page_failed" };
    }

    if (
      page.outcome === "committed" &&
      page.pagination === "more" &&
      page.nextCursor === null
    ) {
      page = {
        outcome: "incomplete",
        errorCode: "history_page_missing_cursor",
      };
    }

    const settledAt = options.now();
    const settlement = await ports.store.settle({
      claimToken,
      cursorId: claim.cursorId,
      errorCode: page.outcome === "committed" ? null : page.errorCode,
      now: settledAt,
      progress:
        page.outcome === "committed"
          ? {
              cursor: page.pagination === "more" ? page.nextCursor : null,
              scanLowerBound:
                page.pagination === "more" ? claim.scanLowerBound : null,
              scanUpperBound:
                page.pagination === "more" ? claim.scanUpperBound : null,
              // A high watermark certifies complete coverage through a point.
              watermarkAt:
                page.pagination === "exhausted" ? page.watermarkAt : null,
            }
          : null,
      retryAt:
        admissionRetryAt !== null
          ? new Date(
              Math.max(admissionRetryAt.valueOf(), settledAt.valueOf() + 1_000),
            )
          : page.outcome === "rate_limited"
            ? rateLimitRetryAt(settledAt, page.retryAfterMs)
            : null,
    });

    if (settlement === "lease_lost") {
      summary = { ...summary, leaseLost: summary.leaseLost + 1 };
    } else if (page.outcome === "committed") {
      summary = {
        ...summary,
        observationsPersisted:
          summary.observationsPersisted + page.observationsPersisted,
        pagesCommitted: summary.pagesCommitted + 1,
      };
    } else {
      summary = {
        ...summary,
        pagesIncomplete: summary.pagesIncomplete + 1,
        rateLimited: page.outcome === "rate_limited",
      };
    }

    if (page.outcome === "rate_limited" || !admissionCompleted) break;
  }

  return Object.freeze(summary);
}
