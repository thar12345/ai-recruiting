/**
 * PRO-653. The one-time Crustdata headcount backfill of a market company. A step
 * claims the request's job, takes the next companies of its scope and, for each,
 * asks the database for admission before every Crustdata call:
 *
 * 1. identify, free: the candidates are judged here (`decideMarketCompanyIdentity`)
 *    and only a confident match is recorded. A company with no confident match
 *    ends not found and is never paid for.
 * 2. fetch, paid once: the database writes the fetch row and holds its price under
 *    the day's cap before the call, so a fetch a crash left behind is never sent
 *    again. The answer is settled with the credits Crustdata reported.
 *
 * Provider answers are classified by the adapter and settled here; nothing the
 * provider said is stored except the points and a closed error code. A step result
 * carries identifiers, codes and counts only: no company name, domain, industry or
 * point.
 */

import {
  marketHeadcountBackfillRequestedEnvelopeSchema,
  type MarketHeadcountBackfillRequestedEnvelope,
} from "@provena/contracts";
import {
  normalizeCompanyWebsiteDomain,
  type MarketCompanyIdentityReasonCode,
  type MarketHeadcountAdmitOutcome,
  type MarketHeadcountBackfillStopReason,
  type MarketHeadcountClaimOutcome,
  type MarketHeadcountCompleteOutcome,
  type MarketHeadcountDeadLetterOutcome,
  type MarketHeadcountEndpoint,
  type MarketHeadcountFetchResult,
  type MarketHeadcountIdentityOutcome,
  type MarketHeadcountProviderErrorCode,
  type MarketHeadcountQueueOutcome,
  type MarketHeadcountReleaseOutcome,
  type MarketHeadcountSettleOutcome,
} from "@provena/domain";

// ---------------------------------------------------------------------------
// The provider port
// ---------------------------------------------------------------------------

export type MarketHeadcountCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

/** A candidate Crustdata named for a company. It never carries the candidate's name. */
export type MarketHeadcountIdentifyCandidate = Readonly<{
  /** Crustdata's id as canonical digits. */
  crustCompanyId: string;
  confidence: number;
  /** `primary_domain` as reported. */
  domain: string | null;
  /** Trimmed, at most ten, each 1 to 100 characters. */
  industries: readonly string[];
}>;

export type MarketHeadcountIdentifyOutcome =
  | Readonly<{
      outcome: "accepted";
      candidates: readonly MarketHeadcountIdentifyCandidate[];
    }>
  /** The company's own name cannot be sent, so nothing was asked. */
  | Readonly<{ outcome: "name_refused" }>
  | Readonly<{
      outcome: "failed";
      errorCode: MarketHeadcountProviderErrorCode;
    }>;

export type MarketHeadcountPoint = Readonly<{
  observedOn: string;
  headcount: number;
}>;

/**
 * How one paid call ended. `refused` is an answer before any charge, `failed` an
 * error that reported one, and `ambiguous` a call that may have been charged and
 * whose answer nobody could read. `not_sent` never left the process.
 */
export type MarketHeadcountFetchOutcome =
  | Readonly<{
      outcome: "accepted";
      points: readonly MarketHeadcountPoint[];
      /** Null when Crustdata reported none. */
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "refused";
      errorCode: MarketHeadcountProviderErrorCode;
      retryAfterMs: number | null;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: MarketHeadcountProviderErrorCode;
      creditsUsedMilli: number;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: MarketHeadcountProviderErrorCode;
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "not_sent";
      errorCode: MarketHeadcountProviderErrorCode;
    }>;

export interface MarketHeadcountHistoryPort {
  readonly identify: (
    name: string,
    context: MarketHeadcountCallContext,
  ) => Promise<MarketHeadcountIdentifyOutcome>;
  /** One company per call. */
  readonly fetchHistory: (
    crustCompanyId: string,
    context: MarketHeadcountCallContext,
  ) => Promise<MarketHeadcountFetchOutcome>;
}

// ---------------------------------------------------------------------------
// The doors' answers
// ---------------------------------------------------------------------------

export type ClaimMarketHeadcountBackfillPortResult =
  | Readonly<{
      outcome: Extract<MarketHeadcountClaimOutcome, "claimed">;
      claimToken: string;
      leaseExpiresAt: string;
      /** The next companies of the request's scope after the cursor, at most ten. */
      batchCompanyIds: readonly string[];
    }>
  | Readonly<{
      outcome: Extract<MarketHeadcountClaimOutcome, "busy">;
      retryAt: string;
    }>
  | Readonly<{
      outcome: Extract<MarketHeadcountClaimOutcome, "stale" | "not_found">;
    }>;

export type AdmitMarketBackfillFetchPortResult = Readonly<{
  outcome: MarketHeadcountAdmitOutcome;
  /** Set for an admitted paid fetch. */
  fetchId: string | null;
  /** Set for an admitted identify: what to send. */
  companyName: string | null;
  companyDomain: string | null;
  /** Set for an admitted paid fetch. */
  crustCompanyId: string | null;
  /** Set when the account's Crustdata pacing makes the caller wait. */
  nextEligibleAt: string | null;
}>;

export type RecordMarketCompanyIdentityCommand = Readonly<{
  jobId: string;
  claimToken: string;
  marketCompanyId: string;
}> &
  (
    | Readonly<{
        outcome: "resolved";
        crustCompanyId: string;
        industries: readonly string[];
        confidence: number;
      }>
    | Readonly<{
        outcome: "unresolved";
        reasonCode: Extract<
          MarketCompanyIdentityReasonCode,
          "no_confident_match" | "ambiguous_match" | "name_refused"
        >;
      }>
  );

export type SettleMarketHeadcountFetchCommand = Readonly<{
  jobId: string;
  claimToken: string;
  fetchId: string;
}> &
  (
    | Readonly<{
        outcome: Extract<MarketHeadcountFetchResult, "completed">;
        creditsUsedMilli: number | null;
        points: readonly MarketHeadcountPoint[];
      }>
    | Readonly<{
        outcome: Extract<MarketHeadcountFetchResult, "refused">;
        errorCode: MarketHeadcountProviderErrorCode;
        retryAfterMs: number | null;
      }>
    | Readonly<{
        outcome: Extract<MarketHeadcountFetchResult, "failed">;
        errorCode: MarketHeadcountProviderErrorCode;
        creditsUsedMilli: number;
      }>
    | Readonly<{
        outcome: Extract<MarketHeadcountFetchResult, "ambiguous">;
        errorCode: MarketHeadcountProviderErrorCode;
        creditsUsedMilli: number | null;
      }>
    | Readonly<{
        outcome: Extract<MarketHeadcountFetchResult, "not_sent">;
        errorCode: MarketHeadcountProviderErrorCode | null;
      }>
  );

export type DeadLetterMarketHeadcountBackfillPortResult =
  | Readonly<{
      outcome: Exclude<MarketHeadcountDeadLetterOutcome, "busy">;
    }>
  | Readonly<{
      outcome: Extract<MarketHeadcountDeadLetterOutcome, "busy">;
      retryAt: string;
    }>;

export interface MarketHeadcountBackfillWorkerPort {
  claimMarketHeadcountBackfill: (
    command: Readonly<{
      jobId: string;
      outboxEventId: string;
      afterMarketCompanyId: string | null;
    }>,
  ) => Promise<ClaimMarketHeadcountBackfillPortResult>;
  admitMarketBackfillFetch: (
    command: Readonly<{
      jobId: string;
      claimToken: string;
      marketCompanyId: string;
      endpoint: MarketHeadcountEndpoint;
    }>,
  ) => Promise<AdmitMarketBackfillFetchPortResult>;
  recordMarketCompanyIdentity: (
    command: RecordMarketCompanyIdentityCommand,
  ) => Promise<Readonly<{ outcome: MarketHeadcountIdentityOutcome }>>;
  settleMarketHeadcountFetch: (
    command: SettleMarketHeadcountFetchCommand,
  ) => Promise<
    Readonly<{
      outcome: MarketHeadcountSettleOutcome;
      pointCount: number | null;
    }>
  >;
  releaseMarketHeadcountBackfill: (
    command: Readonly<{ jobId: string; claimToken: string }>,
  ) => Promise<Readonly<{ outcome: MarketHeadcountReleaseOutcome }>>;
  completeMarketHeadcountBackfill: (
    command: Readonly<{
      jobId: string;
      claimToken: string;
      stopReason: MarketHeadcountBackfillStopReason | null;
    }>,
  ) => Promise<Readonly<{ outcome: MarketHeadcountCompleteOutcome }>>;
  deadLetterMarketHeadcountBackfill: (
    jobId: string,
  ) => Promise<DeadLetterMarketHeadcountBackfillPortResult>;
  queueMarketHeadcountBackfillRuns: () => Promise<
    Readonly<{
      outcome: MarketHeadcountQueueOutcome;
      continuedCount: number;
      automaticRequestId: string | null;
      automaticCompanyCount: number | null;
    }>
  >;
}

// ---------------------------------------------------------------------------
// The identify decision
// ---------------------------------------------------------------------------

/** Below this, a candidate is not offered as the company. */
export const marketHeadcountIdentifyConfidenceFloor = 0.8;

export type MarketCompanyIdentityDecision =
  | Readonly<{
      outcome: "resolved";
      candidate: MarketHeadcountIdentifyCandidate;
    }>
  | Readonly<{
      outcome: "unresolved";
      reasonCode: Extract<
        MarketCompanyIdentityReasonCode,
        "no_confident_match" | "ambiguous_match"
      >;
    }>;

/**
 * A company is identified when exactly one distinct candidate reaches the floor.
 * When several do and the market company's website is known, the one whose primary
 * domain is that website decides it, and only if there is exactly one such. A
 * domain never promotes a candidate below the floor and never overrides a lone
 * confident candidate. The caller has already dropped nameless candidates.
 */
export function decideMarketCompanyIdentity(
  candidates: readonly MarketHeadcountIdentifyCandidate[],
  marketCompanyDomain: string | null,
): MarketCompanyIdentityDecision {
  const best = new Map<string, MarketHeadcountIdentifyCandidate>();
  for (const candidate of candidates) {
    if (candidate.confidence < marketHeadcountIdentifyConfidenceFloor) continue;
    const held = best.get(candidate.crustCompanyId);
    if (held === undefined || candidate.confidence > held.confidence) {
      best.set(candidate.crustCompanyId, candidate);
    }
  }
  const confident = [...best.values()];
  const only = confident.length === 1 ? confident[0] : undefined;
  if (only !== undefined)
    return Object.freeze({ outcome: "resolved", candidate: only });
  if (confident.length === 0) {
    return Object.freeze({
      outcome: "unresolved",
      reasonCode: "no_confident_match",
    });
  }
  const domain = normalizeCompanyWebsiteDomain(marketCompanyDomain);
  if (domain !== null) {
    const sameDomain = confident.filter(
      (candidate) => normalizeCompanyWebsiteDomain(candidate.domain) === domain,
    );
    const match = sameDomain.length === 1 ? sameDomain[0] : undefined;
    if (match !== undefined) {
      return Object.freeze({ outcome: "resolved", candidate: match });
    }
  }
  return Object.freeze({
    outcome: "unresolved",
    reasonCode: "ambiguous_match",
  });
}

// ---------------------------------------------------------------------------
// The points a settlement can store
// ---------------------------------------------------------------------------

const earliestObservedOn = "1990-01-01";
const maximumHeadcount = 10_000_000;
const maximumStoredPoints = 5_000;

/**
 * The points the settle door accepts, checked whole before it writes anything: a
 * day from 1990-01-01 to tomorrow, a headcount of 0 to 10,000,000, one point a
 * day and at most 5,000, keeping the latest. What it cannot store is counted, so
 * one odd point never turns a paid answer into a refused settlement.
 */
export function selectStorableHeadcountPoints(
  points: readonly MarketHeadcountPoint[],
  today: Date,
): Readonly<{
  points: readonly MarketHeadcountPoint[];
  droppedCount: number;
}> {
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1_000)
    .toISOString()
    .slice(0, 10);
  const seen = new Set<string>();
  const kept: MarketHeadcountPoint[] = [];
  for (const point of points) {
    if (
      point.observedOn < earliestObservedOn ||
      point.observedOn > tomorrow ||
      !Number.isInteger(point.headcount) ||
      point.headcount < 0 ||
      point.headcount > maximumHeadcount ||
      seen.has(point.observedOn)
    ) {
      continue;
    }
    seen.add(point.observedOn);
    kept.push(Object.freeze({ ...point }));
  }
  const stored = kept.slice(-maximumStoredPoints);
  return Object.freeze({
    points: Object.freeze(stored),
    droppedCount: points.length - stored.length,
  });
}

// ---------------------------------------------------------------------------
// One step
// ---------------------------------------------------------------------------

export type MarketHeadcountBackfillStepDependencies = Readonly<{
  doors: Pick<
    MarketHeadcountBackfillWorkerPort,
    | "admitMarketBackfillFetch"
    | "claimMarketHeadcountBackfill"
    | "completeMarketHeadcountBackfill"
    | "recordMarketCompanyIdentity"
    | "releaseMarketHeadcountBackfill"
    | "settleMarketHeadcountFetch"
  >;
  history: MarketHeadcountHistoryPort;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

export type MarketHeadcountBackfillStepCounts = Readonly<{
  /** Companies this step finished with, whatever became of them. */
  companies: number;
  identified: number;
  unresolved: number;
  duplicates: number;
  /** Identify calls that failed and left the company pending. */
  identifyFailed: number;
  fetched: number;
  refused: number;
  failed: number;
  uncertain: number;
  points: number;
  pointsDropped: number;
}>;

export type MarketHeadcountBackfillStepResult = Readonly<{
  /**
   * `continue`: more companies may remain, claim again after the cursor.
   * `sleep`: the account's pacing asks for a wait until `sleepUntil`, then claim
   * again after the cursor. `finished`: the job ended as `finalStatus`. `busy`,
   * `stale` and `not_found` leave the request as it is.
   */
  outcome: "continue" | "sleep" | "finished" | "busy" | "stale" | "not_found";
  /** The last company this step finished with, to claim after; no name. */
  cursor: string | null;
  sleepUntil: string | null;
  retryAt: string | null;
  finalStatus: MarketHeadcountCompleteOutcome | null;
  stopReason: MarketHeadcountBackfillStopReason | null;
  counts: MarketHeadcountBackfillStepCounts;
}>;

const emptyCounts: MarketHeadcountBackfillStepCounts = Object.freeze({
  companies: 0,
  identified: 0,
  unresolved: 0,
  duplicates: 0,
  identifyFailed: 0,
  fetched: 0,
  refused: 0,
  failed: 0,
  uncertain: 0,
  points: 0,
  pointsDropped: 0,
});

const defaultBudgetMilliseconds = 200_000;
/** The longest one company can take: identify, two pacing waits and the paid call. */
const companyMarginMilliseconds = 55_000;
/** A wait for the account's pacing longer than this is slept outside the step. */
const inProcessWaitMilliseconds = 5_000;
const maximumInProcessWaits = 2;
const identifyDeadlineMilliseconds = 15_000;
const fetchDeadlineMilliseconds = 30_000;
const maximumRetryAfterMilliseconds = 86_400_250;
/** Consecutive failures that say the provider is down, not that one answer was odd. */
const providerTroubleLimit = 3;

/** The codes that end the whole request: no later company would fare differently. */
const accountStopReasons: ReadonlySet<string> = new Set<string>([
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_endpoint_unavailable",
] satisfies MarketHeadcountBackfillStopReason[]);

function accountStopReason(
  errorCode: MarketHeadcountProviderErrorCode | null,
): MarketHeadcountBackfillStopReason | null {
  return errorCode !== null && accountStopReasons.has(errorCode)
    ? (errorCode as MarketHeadcountBackfillStopReason)
    : null;
}

type CompanyResult =
  | Readonly<{ kind: "handled" }>
  | Readonly<{ kind: "stop"; reason: MarketHeadcountBackfillStopReason }>
  | Readonly<{ kind: "wait"; until: Date }>
  | Readonly<{ kind: "stale" }>;

/** An identity is known, so the company goes on to the paid fetch. */
type IdentifyResult = CompanyResult | Readonly<{ kind: "proceed" }>;

const handled: CompanyResult = Object.freeze({ kind: "handled" });
const stale: CompanyResult = Object.freeze({ kind: "stale" });
const proceed: IdentifyResult = Object.freeze({ kind: "proceed" });

/**
 * Runs one claim of a request's job: at most ten companies, one at a time because
 * the account's pacing admits one call after another. The claim is released at the
 * end so the next step claims cleanly, or the job is completed when the scope is
 * exhausted or a limit ends the day.
 *
 * A stop is one of: the request's ceiling, the backfill's daily limit, the day's
 * market cap (the request waits for the next UTC day), or an account-level
 * provider failure (the request fails). Every stop completes the job, and a paid
 * answer already received is settled first. A fetch whose settlement never ran
 * stays dispatching and the next claim after the lease settles it as interrupted,
 * so the company is never paid for twice.
 *
 * Three provider failures in a row, with no good answer between, throw after being
 * recorded: the provider is down, and the lease the step holds is the pause before
 * Inngest retries it.
 */
export async function runMarketHeadcountBackfillStep(
  dependencies: MarketHeadcountBackfillStepDependencies,
  command: Readonly<{
    jobId: string;
    outboxEventId: string;
    correlationId: string;
    afterMarketCompanyId: string | null;
  }>,
): Promise<MarketHeadcountBackfillStepResult> {
  const { doors, history } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  const sleep =
    dependencies.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const counts = { ...emptyCounts };
  let cursor = command.afterMarketCompanyId;

  const result = (
    outcome: MarketHeadcountBackfillStepResult["outcome"],
    fields: Partial<Omit<MarketHeadcountBackfillStepResult, "outcome">> = {},
  ): MarketHeadcountBackfillStepResult =>
    Object.freeze({
      cursor,
      sleepUntil: null,
      retryAt: null,
      finalStatus: null,
      stopReason: null,
      counts: Object.freeze({ ...counts }),
      ...fields,
      outcome,
    });

  const claim = await doors.claimMarketHeadcountBackfill({
    afterMarketCompanyId: command.afterMarketCompanyId,
    jobId: command.jobId,
    outboxEventId: command.outboxEventId,
  });
  if (claim.outcome === "busy")
    return result("busy", { retryAt: claim.retryAt });
  if (claim.outcome !== "claimed") return result(claim.outcome);
  const { claimToken } = claim;

  const finish = async (
    stopReason: MarketHeadcountBackfillStopReason | null,
  ): Promise<MarketHeadcountBackfillStepResult> => {
    const completed = await doors.completeMarketHeadcountBackfill({
      claimToken,
      jobId: command.jobId,
      stopReason,
    });
    if (completed.outcome === "stale" || completed.outcome === "not_found") {
      return result(completed.outcome);
    }
    if (completed.outcome === "invalid_request") {
      throw new Error("market_headcount_backfill_complete_refused");
    }
    return result("finished", { finalStatus: completed.outcome, stopReason });
  };

  if (claim.batchCompanyIds.length === 0) return finish(null);

  let identifyTrouble = 0;
  let fetchTrouble = 0;
  const context = (milliseconds: number): MarketHeadcountCallContext =>
    Object.freeze({
      correlationId: command.correlationId,
      deadline: new Date(now().getTime() + milliseconds),
    });

  const admit = async (
    marketCompanyId: string,
    endpoint: MarketHeadcountEndpoint,
  ): Promise<AdmitMarketBackfillFetchPortResult> => {
    for (let waits = 0; ; waits += 1) {
      const admission = await doors.admitMarketBackfillFetch({
        claimToken,
        endpoint,
        jobId: command.jobId,
        marketCompanyId,
      });
      if (
        admission.outcome !== "waiting" ||
        admission.nextEligibleAt === null
      ) {
        return admission;
      }
      const waitMilliseconds = Math.max(
        Date.parse(admission.nextEligibleAt) - now().getTime(),
        0,
      );
      if (
        waits >= maximumInProcessWaits ||
        waitMilliseconds > inProcessWaitMilliseconds
      ) {
        return admission;
      }
      await sleep(waitMilliseconds);
    }
  };

  const refusal = (
    admission: AdmitMarketBackfillFetchPortResult,
  ): CompanyResult | null => {
    switch (admission.outcome) {
      case "waiting":
        if (admission.nextEligibleAt === null) {
          throw new Error("market_headcount_backfill_admission_invalid");
        }
        return Object.freeze({
          kind: "wait",
          until: new Date(admission.nextEligibleAt),
        });
      case "ceiling_reached":
      case "cap_reached":
      case "daily_limit_reached":
        return Object.freeze({ kind: "stop", reason: admission.outcome });
      case "stale":
        return stale;
      case "already_identified":
      case "already_dispatched":
      case "not_eligible":
      case "not_found":
        return handled;
      case "invalid_request":
        throw new Error("market_headcount_backfill_admission_invalid");
      case "admitted":
        return null;
    }
  };

  const identify = async (marketCompanyId: string): Promise<IdentifyResult> => {
    const admission = await admit(marketCompanyId, "identify");
    if (admission.outcome === "already_identified") return proceed;
    const refused = refusal(admission);
    if (refused !== null) return refused;
    if (admission.companyName === null) {
      throw new Error("market_headcount_backfill_admission_invalid");
    }
    let identified: MarketHeadcountIdentifyOutcome;
    try {
      identified = await history.identify(
        admission.companyName,
        context(identifyDeadlineMilliseconds),
      );
    } catch {
      identified = { outcome: "failed", errorCode: "provider_unavailable" };
    }
    if (identified.outcome === "failed") {
      const stop = accountStopReason(identified.errorCode);
      if (stop !== null) return Object.freeze({ kind: "stop", reason: stop });
      counts.identifyFailed += 1;
      identifyTrouble += 1;
      return handled;
    }
    identifyTrouble = 0;
    let recorded: Readonly<{ outcome: MarketHeadcountIdentityOutcome }>;
    if (identified.outcome === "name_refused") {
      recorded = await doors.recordMarketCompanyIdentity({
        claimToken,
        jobId: command.jobId,
        marketCompanyId,
        outcome: "unresolved",
        reasonCode: "name_refused",
      });
    } else {
      const decision = decideMarketCompanyIdentity(
        identified.candidates,
        admission.companyDomain,
      );
      recorded =
        decision.outcome === "resolved"
          ? await doors.recordMarketCompanyIdentity({
              claimToken,
              confidence: decision.candidate.confidence,
              crustCompanyId: decision.candidate.crustCompanyId,
              industries: decision.candidate.industries,
              jobId: command.jobId,
              marketCompanyId,
              outcome: "resolved",
            })
          : await doors.recordMarketCompanyIdentity({
              claimToken,
              jobId: command.jobId,
              marketCompanyId,
              outcome: "unresolved",
              reasonCode: decision.reasonCode,
            });
    }
    switch (recorded.outcome) {
      case "resolved":
        counts.identified += 1;
        return proceed;
      case "unresolved":
        counts.unresolved += 1;
        return handled;
      case "duplicate":
        counts.duplicates += 1;
        return handled;
      case "stale":
        return stale;
      case "invalid_request":
        throw new Error("market_headcount_backfill_identity_refused");
      case "left_pending":
      case "unchanged":
      case "not_found":
        return handled;
    }
  };

  const settle = async (
    fetchId: string,
    fetched: MarketHeadcountFetchOutcome,
  ): Promise<CompanyResult> => {
    let settlement: SettleMarketHeadcountFetchCommand;
    switch (fetched.outcome) {
      case "accepted": {
        const storable = selectStorableHeadcountPoints(fetched.points, now());
        counts.pointsDropped += storable.droppedCount;
        settlement = {
          claimToken,
          creditsUsedMilli: fetched.creditsUsedMilli,
          fetchId,
          jobId: command.jobId,
          outcome: "completed",
          points: storable.points,
        };
        break;
      }
      case "refused":
        settlement = {
          claimToken,
          errorCode: fetched.errorCode,
          fetchId,
          jobId: command.jobId,
          outcome: "refused",
          retryAfterMs:
            fetched.retryAfterMs === null
              ? null
              : Math.min(
                  Math.max(Math.trunc(fetched.retryAfterMs), 0),
                  maximumRetryAfterMilliseconds,
                ),
        };
        break;
      case "failed":
        settlement = {
          claimToken,
          creditsUsedMilli: fetched.creditsUsedMilli,
          errorCode: fetched.errorCode,
          fetchId,
          jobId: command.jobId,
          outcome: "failed",
        };
        break;
      case "ambiguous":
        settlement = {
          claimToken,
          creditsUsedMilli: fetched.creditsUsedMilli,
          errorCode: fetched.errorCode,
          fetchId,
          jobId: command.jobId,
          outcome: "ambiguous",
        };
        break;
      case "not_sent":
        settlement = {
          claimToken,
          errorCode: fetched.errorCode,
          fetchId,
          jobId: command.jobId,
          outcome: "not_sent",
        };
        break;
    }
    let settled = await doors.settleMarketHeadcountFetch(settlement);
    if (
      settled.outcome === "invalid_request" &&
      settlement.outcome === "completed"
    ) {
      // The answer was paid for but cannot be stored as it is: the company ends
      // uncertain at the reserve price instead of staying dispatching.
      settlement = {
        claimToken,
        creditsUsedMilli: null,
        errorCode: "provider_response_malformed",
        fetchId,
        jobId: command.jobId,
        outcome: "ambiguous",
      };
      settled = await doors.settleMarketHeadcountFetch(settlement);
    }
    if (settled.outcome === "stale") return stale;
    if (settled.outcome === "invalid_request") {
      throw new Error("market_headcount_backfill_settlement_refused");
    }
    switch (settlement.outcome) {
      case "completed":
        counts.fetched += 1;
        counts.points += settled.pointCount ?? 0;
        fetchTrouble = 0;
        return handled;
      case "refused":
        counts.refused += 1;
        if (settlement.errorCode === "provider_unavailable") fetchTrouble += 1;
        break;
      case "failed":
        counts.failed += 1;
        break;
      case "ambiguous":
        counts.uncertain += 1;
        fetchTrouble += 1;
        break;
      case "not_sent":
        break;
    }
    const stop = accountStopReason(settlement.errorCode);
    return stop === null
      ? handled
      : Object.freeze({ kind: "stop", reason: stop });
  };

  const fetchPaid = async (marketCompanyId: string): Promise<CompanyResult> => {
    const admission = await admit(marketCompanyId, "company_enrich");
    const refused = refusal(admission);
    if (refused !== null) return refused;
    if (admission.fetchId === null || admission.crustCompanyId === null) {
      throw new Error("market_headcount_backfill_admission_invalid");
    }
    let fetched: MarketHeadcountFetchOutcome;
    try {
      fetched = await history.fetchHistory(
        admission.crustCompanyId,
        context(fetchDeadlineMilliseconds),
      );
    } catch {
      // The call may have left the process, so it is settled as unreadable.
      fetched = {
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        creditsUsedMilli: null,
      };
    }
    return settle(admission.fetchId, fetched);
  };

  const handleCompany = async (
    marketCompanyId: string,
  ): Promise<CompanyResult> => {
    const identified = await identify(marketCompanyId);
    return identified.kind === "proceed"
      ? fetchPaid(marketCompanyId)
      : identified;
  };

  let stopReason: MarketHeadcountBackfillStopReason | null = null;
  let waitUntil: Date | null = null;
  for (const marketCompanyId of claim.batchCompanyIds) {
    if (now().getTime() - startedAt > budget - companyMarginMilliseconds) break;
    const outcome = await handleCompany(marketCompanyId);
    if (outcome.kind === "stale") return result("stale");
    if (outcome.kind === "stop") {
      stopReason = outcome.reason;
      break;
    }
    if (outcome.kind === "wait") {
      waitUntil = outcome.until;
      break;
    }
    counts.companies += 1;
    cursor = marketCompanyId;
    if (
      identifyTrouble >= providerTroubleLimit ||
      fetchTrouble >= providerTroubleLimit
    ) {
      throw new Error("market_headcount_backfill_provider_degraded");
    }
  }

  if (stopReason !== null) return finish(stopReason);
  const released = await doors.releaseMarketHeadcountBackfill({
    claimToken,
    jobId: command.jobId,
  });
  if (released.outcome === "stale") return result("stale");
  return waitUntil === null
    ? result("continue")
    : result("sleep", { sleepUntil: waitUntil.toISOString() });
}

// ---------------------------------------------------------------------------
// Handing the rest to the next day
// ---------------------------------------------------------------------------

export type MarketHeadcountBackfillPauseResult =
  | Readonly<{ outcome: "paused"; finalStatus: MarketHeadcountCompleteOutcome }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * A function run that spent every step it may take with companies left hands the
 * request to the next UTC day: the job is completed as the daily work ending, which
 * leaves the request waiting, and the daily door queues its continuation. Without
 * this the request would stay running with no job to continue it.
 */
export async function pauseMarketHeadcountBackfillForTheDay(
  doors: Pick<
    MarketHeadcountBackfillWorkerPort,
    "claimMarketHeadcountBackfill" | "completeMarketHeadcountBackfill"
  >,
  command: Readonly<{
    jobId: string;
    outboxEventId: string;
    afterMarketCompanyId: string | null;
  }>,
): Promise<MarketHeadcountBackfillPauseResult> {
  const claim = await doors.claimMarketHeadcountBackfill(command);
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ outcome: claim.outcome });
  }
  const completed = await doors.completeMarketHeadcountBackfill({
    claimToken: claim.claimToken,
    jobId: command.jobId,
    stopReason: "daily_limit_reached",
  });
  if (completed.outcome === "stale" || completed.outcome === "not_found") {
    return Object.freeze({ outcome: completed.outcome });
  }
  if (completed.outcome === "invalid_request") {
    throw new Error("market_headcount_backfill_complete_refused");
  }
  return Object.freeze({
    outcome: "paused" as const,
    finalStatus: completed.outcome,
  });
}

// ---------------------------------------------------------------------------
// The retries-exhausted state
// ---------------------------------------------------------------------------

/**
 * An envelope that no longer parses is `not_found`: guessing at a record id would
 * dead-letter somebody else's job.
 */
export async function deadLetterMarketHeadcountBackfill(
  doors: Pick<
    MarketHeadcountBackfillWorkerPort,
    "deadLetterMarketHeadcountBackfill"
  >,
  eventData: unknown,
): Promise<DeadLetterMarketHeadcountBackfillPortResult> {
  const original =
    marketHeadcountBackfillRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  const envelope: MarketHeadcountBackfillRequestedEnvelope = original.data;
  return doors.deadLetterMarketHeadcountBackfill(envelope.recordId);
}
