/**
 * PRO-654. The daily Exa snapshot of a tracked market company. A daily door queues
 * one job for each tracked company the rest of the day's cap pays for, oldest
 * snapshot first, and a worker step runs one job:
 *
 * 1. claim the job, which reads the company's Exa id and the text to send;
 * 2. refuse a text that mentions a protected attribute, and fail closed when the
 *    refresh is not configured;
 * 3. pass the shared Exa gate;
 * 4. begin, which writes the dispatching snapshot and holds the lookup's price under
 *    the day's cap in one transaction, so the paid call is fenced;
 * 5. send one lookup, accept only the entity whose Exa id is the company's, and
 *    record the answer and its cost.
 *
 * Exa has no lookup by id and no idempotency key, so a company with a similar name
 * and another id is a miss, and a crash after the call leaves the snapshot
 * dispatching for the next claim to settle as interrupted instead of sending the
 * company again. Nothing here retries a lookup. A step result carries identifiers,
 * codes and counts only: no company name, domain, Exa id or figure.
 */

import {
  marketCompanyRefreshRequestedEnvelopeSchema,
  textMentionsProtectedAttribute,
} from "@provena/contracts";
import {
  marketCompanyRefreshProviderRefusalCodes,
  type MarketCompanyRefreshBeginOutcome,
  type MarketCompanyRefreshCompleteOutcome,
  type MarketCompanyRefreshDeadLetterOutcome,
  type MarketCompanyRefreshFailOutcome,
  type MarketCompanyRefreshFailResultCode,
  type MarketCompanyRefreshProviderRefusalCode,
  type MarketCompanyRefreshResultCode,
  type MarketCompanySnapshotResult,
} from "@provena/domain";

import {
  admitThroughGate,
  chargedCost,
} from "./autonomous-sourcing-company-confirmation.ts";
import { snapshotFromEntity } from "./sourcing-company-facts-exa.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import type { SourcingCompanyLookupPort } from "./sourcing-company-lookup-port.ts";
import type { SourcingRunSearchErrorCode } from "./sourcing-run-search-port.ts";

// ---------------------------------------------------------------------------
// The daily door
// ---------------------------------------------------------------------------

export type EnqueueMarketDataRefreshCommand = Readonly<{
  /** 1 to 250. */
  batchSize: number;
  correlationId: string;
}>;

export type EnqueueMarketDataRefreshPortResult =
  | Readonly<{
      outcome: "queued";
      /** The UTC day, as `YYYY-MM-DD`. */
      runDate: string;
      queuedCount: number;
      capDeferredCount: number;
      /** The call queued fewer companies than were left and the cap could pay for more. */
      hasMore: boolean;
      trackingOutcome: "settled" | "already_settled";
      revivedCount: number;
      dormantedCount: number;
    }>
  | Readonly<{ outcome: "already_enqueued"; runDate: string }>
  | Readonly<{ outcome: "invalid_request" }>;

export interface MarketDataRefreshPort {
  enqueueMarketDataRefresh: (
    command: EnqueueMarketDataRefreshCommand,
  ) => Promise<EnqueueMarketDataRefreshPortResult>;
}

export const marketDataRefreshMaximumBatchSize = 250;

/**
 * Asks the database to settle the dormancy pass once for the day and queue the next
 * batch of the day's lookups. A batch the door would refuse is refused here.
 */
export async function enqueueMarketDataRefresh(
  port: MarketDataRefreshPort,
  command: EnqueueMarketDataRefreshCommand,
): Promise<EnqueueMarketDataRefreshPortResult> {
  if (
    !Number.isInteger(command.batchSize) ||
    command.batchSize < 1 ||
    command.batchSize > marketDataRefreshMaximumBatchSize ||
    command.correlationId === ""
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return port.enqueueMarketDataRefresh(command);
}

// ---------------------------------------------------------------------------
// The worker doors
// ---------------------------------------------------------------------------

export type ClaimMarketCompanyRefreshPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      marketCompanyId: string;
      /** Exa's id for the company. Never leaves the step. */
      exaCompanyId: string;
      /** The company text sent to Exa, at most 200 characters. Never leaves the step. */
      queryText: string;
      /** The UTC day the job is for, as `YYYY-MM-DD`. */
      refreshBucket: string;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" | "interrupted" }>;

export type BeginMarketCompanyRefreshCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
}>;

export type BeginMarketCompanyRefreshPortResult =
  | Readonly<{ outcome: "admitted"; snapshotId: string }>
  | Readonly<{
      outcome: Exclude<MarketCompanyRefreshBeginOutcome, "admitted">;
    }>;

/** What one lookup answered, as the complete door keeps it. */
export type MarketCompanySnapshotRecord = Readonly<{
  status: MarketCompanySnapshotResult;
  /** Set for `observed` only: whether Exa returned the company with its Exa id. */
  matched: boolean | null;
  /** At least 1: a headcount Exa reported as 0 is no figure. */
  headcount: number | null;
  fundingTotalUsd: number | null;
  lastRoundToken: string | null;
  /** The latest round's day, as `YYYY-MM-DD`. */
  lastRoundOn: string | null;
  costMicroUsd: number;
  /** False when `costMicroUsd` is the reserve or zero, not what Exa reported. */
  costReported: boolean;
  errorCode: SourcingRunSearchErrorCode | null;
}>;

export type CompleteMarketCompanyRefreshCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  snapshotId: string;
  record: MarketCompanySnapshotRecord;
  /** Hands the job back for another round: only for a lookup that never reached Exa. */
  release: boolean;
}>;

export type FailMarketCompanyRefreshCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  /** Null exactly when `release` is true. */
  resultCode: MarketCompanyRefreshFailResultCode | null;
  release: boolean;
}>;

export type DeadLetterMarketCompanyRefreshPortResult =
  | Readonly<{
      outcome: Exclude<MarketCompanyRefreshDeadLetterOutcome, "busy">;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

export interface MarketCompanyRefreshWorkerPort {
  claimMarketCompanyRefresh: (
    jobRunId: string,
  ) => Promise<ClaimMarketCompanyRefreshPortResult>;
  beginMarketCompanyRefresh: (
    command: BeginMarketCompanyRefreshCommand,
  ) => Promise<BeginMarketCompanyRefreshPortResult>;
  /** The record is not fenced by the claim: the provider was paid either way. */
  completeMarketCompanyRefresh: (
    command: CompleteMarketCompanyRefreshCommand,
  ) => Promise<Readonly<{ outcome: MarketCompanyRefreshCompleteOutcome }>>;
  failMarketCompanyRefresh: (
    command: FailMarketCompanyRefreshCommand,
  ) => Promise<Readonly<{ outcome: MarketCompanyRefreshFailOutcome }>>;
  deadLetterMarketCompanyRefresh: (
    jobRunId: string,
  ) => Promise<DeadLetterMarketCompanyRefreshPortResult>;
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

export type MarketCompanyRefreshStepDependencies = Readonly<{
  doors: MarketCompanyRefreshWorkerPort;
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  /** False when the gate or the key is missing: the job ends configuration_unavailable. */
  available: boolean;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}>;

export type MarketCompanyRefreshStepResult = Readonly<{
  /**
   * `settled`: the job ended. `released`: the provider or the gate asked to wait and
   * the job is pending again, to be claimed after `retryAfterMs`. `busy`: another
   * claim holds the lease until `retryAt`. `interrupted`: the claim found a lookup a
   * crash left behind, settled it, and ended the job.
   */
  outcome:
    "settled" | "released" | "busy" | "stale" | "not_found" | "interrupted";
  /** How the job ended, when this step knows it. */
  resultCode: MarketCompanyRefreshResultCode | null;
  /** Whether this step sent one provider lookup. */
  lookupSent: boolean;
  retryAfterMs: number | null;
  /** When a busy lease ends. */
  retryAt: string | null;
  /** The market company the claimed job is for, an identifier, null before a claim. */
  marketCompanyId: string | null;
}>;

/** The most numResults Exa charges the same for: 7,000 micro-dollars for up to ten. */
const lookupResultCount = 10;
/** The provider's own deadline for one lookup. */
const lookupDeadlineMilliseconds = 30_000;
/** The step's own wait on the shared gate. */
const gateBudgetMilliseconds = 10_000;
const defaultCooldownMilliseconds = 5_000;
const maximumCooldownMilliseconds = 3_600_000;
const minimumRetryMilliseconds = 5_000;
const maximumRetryMilliseconds = 900_000;

function step(
  outcome: MarketCompanyRefreshStepResult["outcome"],
  fields: Partial<Omit<MarketCompanyRefreshStepResult, "outcome">> = {},
): MarketCompanyRefreshStepResult {
  return Object.freeze({
    lookupSent: false,
    marketCompanyId: null,
    resultCode: null,
    retryAfterMs: null,
    retryAt: null,
    ...fields,
    outcome,
  });
}

/** How long the function sleeps before the next round: what Exa asked, from 5 s to 15 min. */
function boundedRetry(milliseconds: number | null): number {
  return Math.min(
    Math.max(
      milliseconds ?? defaultCooldownMilliseconds,
      minimumRetryMilliseconds,
    ),
    maximumRetryMilliseconds,
  );
}

const refusalCodes: ReadonlySet<SourcingRunSearchErrorCode> = new Set(
  marketCompanyRefreshProviderRefusalCodes,
);

function isProviderRefusalCode(
  code: SourcingRunSearchErrorCode,
): code is MarketCompanyRefreshProviderRefusalCode {
  return refusalCodes.has(code);
}

/**
 * The result code a snapshot implies for its job, as the database derives it: the two
 * answers Exa gave, an unknown answer, an error after the call was sent, or, for a call
 * that never reached Exa, the code that stopped it.
 */
export function marketCompanyRefreshResultCodeOf(
  record: Pick<MarketCompanySnapshotRecord, "status" | "matched" | "errorCode">,
): MarketCompanyRefreshResultCode {
  switch (record.status) {
    case "observed":
      return record.matched === true ? "observed" : "not_matched";
    case "uncertain":
      return "uncertain";
    case "failed":
      return "provider_failed";
    case "not_sent":
      break;
  }
  switch (record.errorCode) {
    case "provider_rate_limited":
    case "provider_not_configured":
    case "provider_authentication_failed":
    case "provider_credits_exhausted":
    case "provider_not_entitled":
      return record.errorCode;
    default:
      return "provider_unavailable";
  }
}

type LookedUp = Readonly<{
  record: MarketCompanySnapshotRecord;
  rateLimited: boolean;
  retryAfterMs: number | null;
  /** Whether handing the job back for another round could change the answer. */
  retryable: boolean;
}>;

const emptyFigures = Object.freeze({
  fundingTotalUsd: null,
  headcount: null,
  lastRoundOn: null,
  lastRoundToken: null,
});

/**
 * Sends the one lookup and classifies the answer. A 429 records the shared cooldown
 * before this returns.
 */
async function lookUp(
  dependencies: MarketCompanyRefreshStepDependencies,
  claim: Extract<ClaimMarketCompanyRefreshPortResult, { outcome: "claimed" }>,
  correlationId: string,
  now: () => Date,
  admissionId: string,
): Promise<LookedUp> {
  const outcome = await dependencies.lookup.lookup(
    { numResults: lookupResultCount, query: claim.queryText },
    {
      correlationId,
      deadline: new Date(now().getTime() + lookupDeadlineMilliseconds),
    },
  );

  if (outcome.outcome === "accepted") {
    const cost = chargedCost(outcome.metadata.costMicroUsd, true);
    const entity = outcome.value.find(
      (candidate) => candidate.providerCompanyId === claim.exaCompanyId,
    );
    if (entity === undefined) {
      return {
        rateLimited: false,
        record: {
          ...emptyFigures,
          ...cost,
          errorCode: null,
          matched: false,
          status: "observed",
        },
        retryAfterMs: null,
        retryable: false,
      };
    }
    const snapshot = snapshotFromEntity(claim.exaCompanyId, entity, null);
    return {
      rateLimited: false,
      record: {
        ...cost,
        errorCode: null,
        fundingTotalUsd: snapshot.totalInvestmentUsd,
        // A headcount of 0 is no figure: it would read as a company that shrank to nothing.
        headcount:
          snapshot.headcountTotal !== null && snapshot.headcountTotal > 0
            ? snapshot.headcountTotal
            : null,
        lastRoundOn: snapshot.lastFundraiseOn,
        lastRoundToken: snapshot.lastRoundType,
        matched: true,
        status: "observed",
      },
      retryAfterMs: null,
      retryable: false,
    };
  }

  if (outcome.outcome === "ambiguous") {
    return {
      rateLimited: false,
      record: {
        ...emptyFigures,
        ...chargedCost(outcome.metadata.costMicroUsd, true),
        errorCode: outcome.errorCode,
        matched: null,
        status: "uncertain",
      },
      retryAfterMs: null,
      retryable: false,
    };
  }

  const code = outcome.errorCode;
  const rateLimited = code === "provider_rate_limited";
  const neverSent =
    !outcome.dispatched ||
    outcome.retryable ||
    rateLimited ||
    code === "provider_not_configured" ||
    isProviderRefusalCode(code);
  let retryAfterMs: number | null = null;
  if (rateLimited) {
    retryAfterMs = Math.min(
      Math.max(
        0,
        Math.round(
          outcome.metadata.retryAfterMs ?? defaultCooldownMilliseconds,
        ),
      ),
      maximumCooldownMilliseconds,
    );
    await dependencies.admission.recordExaCompanyLookupCooldown({
      admissionId,
      retryAfterMs,
    });
  }
  return {
    rateLimited,
    record: {
      ...emptyFigures,
      ...(neverSent
        ? { costMicroUsd: 0, costReported: false }
        : chargedCost(outcome.metadata.costMicroUsd, false)),
      errorCode: code,
      matched: null,
      status: neverSent ? "not_sent" : "failed",
    },
    retryAfterMs,
    retryable: rateLimited || outcome.retryable,
  };
}

/**
 * One round of one company's job. A job the refresh is not configured for ends
 * `configuration_unavailable` before anything is read or sent, and the claim token
 * never leaves this step. A text that mentions a protected attribute is never sent.
 * A busy shared gate hands the job back, or ends it on the final round. A 429 or a
 * retryable failure records what it cost (nothing) and hands the job back for
 * another round, unless this is the final round. Nothing here retries a lookup: a
 * record the database refuses throws, and the dispatching snapshot it leaves is
 * settled as interrupted by the next claim instead of being sent again.
 */
export async function runMarketCompanyRefreshStep(
  dependencies: MarketCompanyRefreshStepDependencies,
  command: Readonly<{
    jobRunId: string;
    correlationId: string;
    finalRound: boolean;
  }>,
): Promise<MarketCompanyRefreshStepResult> {
  const { doors } = dependencies;
  const now = dependencies.now ?? (() => new Date());

  const claim = await doors.claimMarketCompanyRefresh(command.jobRunId);
  if (claim.outcome === "busy") {
    return step("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome === "interrupted") {
    return step("interrupted", { resultCode: "lookup_interrupted" });
  }
  if (claim.outcome !== "claimed") return step(claim.outcome);
  const done = (
    outcome: MarketCompanyRefreshStepResult["outcome"],
    fields: Partial<Omit<MarketCompanyRefreshStepResult, "outcome">> = {},
  ) => step(outcome, { marketCompanyId: claim.marketCompanyId, ...fields });

  const fail = async (
    failing: Readonly<{
      resultCode: MarketCompanyRefreshFailResultCode | null;
      release: boolean;
    }>,
    fields: Partial<Omit<MarketCompanyRefreshStepResult, "outcome">> = {},
  ): Promise<MarketCompanyRefreshStepResult> => {
    const failed = await doors.failMarketCompanyRefresh({
      ...failing,
      claimToken: claim.claimToken,
      jobRunId: command.jobRunId,
    });
    if (
      failed.outcome === "invalid_request" ||
      failed.outcome === "not_found"
    ) {
      throw new Error("market_company_refresh_fail_refused");
    }
    if (failed.outcome === "stale") return done("stale");
    return done(failed.outcome === "released" ? "released" : "settled", {
      ...fields,
      resultCode: failing.resultCode,
    });
  };

  if (!dependencies.available) {
    return fail({ release: false, resultCode: "configuration_unavailable" });
  }
  // Age and gender are checked in code and never sent to the provider.
  if (textMentionsProtectedAttribute(claim.queryText)) {
    return fail({ release: false, resultCode: "query_refused" });
  }

  const admission = await admitThroughGate(
    {
      admission: dependencies.admission,
      lookup: dependencies.lookup,
      ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      ...(dependencies.sleep === undefined
        ? {}
        : { sleep: dependencies.sleep }),
    },
    now,
    new Date(now().getTime() + gateBudgetMilliseconds),
  );
  if (admission.outcome === "busy") {
    return command.finalRound
      ? fail({ release: false, resultCode: "provider_rate_limited" })
      : fail(
          { release: true, resultCode: null },
          { retryAfterMs: boundedRetry(admission.retryAfterMs) },
        );
  }
  if (admission.outcome === "unavailable") {
    return fail({ release: false, resultCode: "gate_unavailable" });
  }

  const begun = await doors.beginMarketCompanyRefresh({
    claimToken: claim.claimToken,
    jobRunId: command.jobRunId,
  });
  if (begun.outcome !== "admitted") {
    switch (begun.outcome) {
      case "cap_reached":
      case "expired":
      case "provider_refused_today":
        return done("settled", { resultCode: begun.outcome });
      case "already_dispatched":
        return done("settled");
      case "stale":
      case "invalid_request":
        return done("stale");
    }
  }

  const looked = await lookUp(
    dependencies,
    claim,
    command.correlationId,
    now,
    admission.admissionId,
  );
  const completed = await doors.completeMarketCompanyRefresh({
    claimToken: claim.claimToken,
    jobRunId: command.jobRunId,
    record: looked.record,
    release:
      looked.record.status === "not_sent" &&
      looked.retryable &&
      !command.finalRound,
    snapshotId: begun.snapshotId,
  });
  if (
    completed.outcome === "invalid_request" ||
    completed.outcome === "not_found"
  ) {
    // The provider may have been paid and the answer cannot be kept, so a retry must
    // not look the company up again: the snapshot stays dispatching.
    throw new Error("market_company_refresh_complete_refused");
  }
  if (completed.outcome === "stale") return done("stale", { lookupSent: true });
  if (completed.outcome === "unchanged") {
    return done("settled", { lookupSent: true });
  }
  if (completed.outcome === "released") {
    return done("released", {
      lookupSent: true,
      retryAfterMs: boundedRetry(looked.retryAfterMs),
    });
  }
  return done("settled", {
    lookupSent: true,
    resultCode: marketCompanyRefreshResultCodeOf(looked.record),
  });
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`:
 * guessing at a record id would dead-letter somebody else's job.
 */
export async function deadLetterMarketCompanyRefresh(
  doors: Pick<MarketCompanyRefreshWorkerPort, "deadLetterMarketCompanyRefresh">,
  eventData: unknown,
): Promise<DeadLetterMarketCompanyRefreshPortResult> {
  const original =
    marketCompanyRefreshRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterMarketCompanyRefresh(original.data.recordId);
}
