/**
 * PRO-754. The monthly Crustdata enrichment of a tracked market company. A step claims at most five
 * companies and, for each, asks the database for admission before every Crustdata call:
 *
 * 1. identify, free, for a company that has no Crustdata id: the candidates are judged here
 *    (`decideMarketCompanyIdentity`) and only a confident match is recorded;
 * 2. enrich, paid once a month: the database writes the fetch row and holds its price under the talent
 *    intelligence cap before the call, so a call a crash left behind is never sent again that month. The
 *    answer is bounded here (`selectStorableEnrichment`) and settled with the credits Crustdata reported.
 *
 * Provider answers are classified by the adapter and settled here; nothing the provider said is stored
 * except the bounded rows and a closed code. A step result carries identifiers, codes and counts only: no
 * company name, domain, investor, team or figure.
 */

import {
  selectStorableEnrichment,
  type MarketCompanyEnrichmentAnswer,
  type MarketCompanyEnrichmentBeginOutcome,
  type MarketCompanyEnrichmentClaimOutcome,
  type MarketCompanyEnrichmentIdentityOutcome,
  type MarketCompanyEnrichmentIdentityState,
  type MarketCompanyEnrichmentReadOutcome,
  type MarketCompanyEnrichmentRecordOutcome,
  type MarketCompanyEnrichmentRecordPayload,
  type MarketCompanyEnrichmentStage,
  type MarketCompanyEnrichmentStopReason,
  type MarketCompanyEnrichmentWorkBand,
  type MarketHeadcountProviderErrorCode,
} from "@provena/domain";

import {
  decideMarketCompanyIdentity,
  type MarketHeadcountIdentifyCandidate,
  type MarketHeadcountIdentifyOutcome,
} from "../market-headcount-backfill.ts";

// ---------------------------------------------------------------------------
// The provider port
// ---------------------------------------------------------------------------

export type MarketCompanyEnrichmentCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type MarketCompanyEnrichmentIdentifyCandidate =
  MarketHeadcountIdentifyCandidate;
export type MarketCompanyEnrichmentIdentifyOutcome =
  MarketHeadcountIdentifyOutcome;

/**
 * How one paid call ended. `accepted` with `matched: false` is an answer for an id Crustdata does not know,
 * `refused` an answer before any charge, `failed` an error that reported one, and `ambiguous` a call that
 * may have been charged and whose answer nobody could read. `not_sent` never left the process.
 */
export type MarketCompanyEnrichmentFetchOutcome =
  | Readonly<{
      outcome: "accepted";
      matched: true;
      answer: MarketCompanyEnrichmentAnswer;
      /** Null when Crustdata reported none. */
      creditsUsedMilli: number | null;
    }>
  | Readonly<{
      outcome: "accepted";
      matched: false;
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

export interface MarketCompanyEnrichmentProviderPort {
  readonly identify: (
    name: string,
    context: MarketCompanyEnrichmentCallContext,
  ) => Promise<MarketCompanyEnrichmentIdentifyOutcome>;
  /** One company per call. */
  readonly fetchEnrichment: (
    crustCompanyId: string,
    context: MarketCompanyEnrichmentCallContext,
  ) => Promise<MarketCompanyEnrichmentFetchOutcome>;
}

// ---------------------------------------------------------------------------
// The doors' answers
// ---------------------------------------------------------------------------

export type ClaimedMarketCompanyEnrichment = Readonly<{
  marketCompanyId: string;
  band: MarketCompanyEnrichmentWorkBand;
  identity: MarketCompanyEnrichmentIdentityState;
  /** Set exactly when the identity is known. */
  crustCompanyId: string | null;
}>;

export type ClaimMarketCompanyEnrichmentsPortResult =
  | Readonly<{
      outcome: Extract<MarketCompanyEnrichmentClaimOutcome, "claimed">;
      interruptedCount: number;
      companies: readonly ClaimedMarketCompanyEnrichment[];
    }>
  | Readonly<{
      outcome: Extract<MarketCompanyEnrichmentClaimOutcome, "empty">;
      interruptedCount: number;
      companies: readonly [];
    }>
  | Readonly<{
      outcome: Extract<MarketCompanyEnrichmentClaimOutcome, "invalid_request">;
    }>;

export type BeginMarketCompanyEnrichmentCommand = Readonly<{
  marketCompanyId: string;
  stage: MarketCompanyEnrichmentStage;
  /** Null for an identify. */
  crustCompanyId: string | null;
}>;

export type BeginMarketCompanyEnrichmentPortResult = Readonly<{
  outcome: MarketCompanyEnrichmentBeginOutcome;
  /** Set for an admitted paid call. */
  fetchId: string | null;
  /** Set for an admitted identify: what to send. */
  companyName: string | null;
  companyDomain: string | null;
  /** Set for an admitted paid call. */
  crustCompanyId: string | null;
  /** Set when the account's Crustdata pacing makes the caller wait. */
  nextEligibleAt: string | null;
}>;

export type RecordMarketCompanyEnrichmentIdentityCommand = Readonly<{
  marketCompanyId: string;
}> &
  (
    | Readonly<{
        outcome: "resolved";
        crustCompanyId: string;
        confidence: number;
        industries: readonly string[];
      }>
    | Readonly<{
        outcome: "not_found";
        reasonCode: "no_confident_match" | "name_refused";
      }>
    | Readonly<{
        outcome: "unresolved";
        reasonCode: "ambiguous_match" | "identity_conflict";
      }>
  );

export type RecordMarketCompanyEnrichmentCommand = Readonly<{
  fetchId: string;
}> &
  (
    | Readonly<{
        outcome: "completed";
        creditsUsedMilli: number | null;
        observations: MarketCompanyEnrichmentRecordPayload;
      }>
    | Readonly<{ outcome: "not_found"; creditsUsedMilli: number | null }>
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
        errorCode: MarketHeadcountProviderErrorCode | null;
      }>
  );

export type RecordMarketCompanyEnrichmentPortResult = Readonly<{
  outcome: MarketCompanyEnrichmentRecordOutcome;
  /** How many rows a completed call added; null for any other outcome. */
  rowsAdded: number | null;
}>;

export type MarketCompanyEnrichmentFundingRoundView = Readonly<{
  roundKey: string;
  announcedOn: string;
  roundType: string;
  amountUsd: number | null;
  /** Null means unknown: the answer did not prove that every name is a firm. */
  leadInvestors: readonly string[] | null;
  observedAt: Date;
}>;

export type MarketCompanyEnrichmentFunctionHeadcountView = Readonly<{
  functionKey: string;
  providerLabel: string;
  periodMonth: string;
  observedOn: string;
  headcount: number;
  observedAt: Date;
}>;

export type MarketCompanyEnrichmentOpenJobsView = Readonly<{
  periodMonth: string;
  observedOn: string;
  openJobs: number;
  observedAt: Date;
}>;

export type MarketCompanyEnrichmentView = Readonly<{
  lastFetch: Readonly<{
    periodMonth: string;
    stage: MarketCompanyEnrichmentStage;
    status: string;
    resultCode: string | null;
    settledAt: Date | null;
  }> | null;
  /** When the newest fetch that stored an answer settled; null when none did. */
  lastCompletedAt: Date | null;
  fundingRounds: readonly MarketCompanyEnrichmentFundingRoundView[];
  functionHeadcount: readonly MarketCompanyEnrichmentFunctionHeadcountView[];
  openJobs: readonly MarketCompanyEnrichmentOpenJobsView[];
}>;

export type ReadMarketCompanyEnrichmentPortResult =
  | Readonly<{
      outcome: Extract<MarketCompanyEnrichmentReadOutcome, "loaded">;
      enrichment: MarketCompanyEnrichmentView;
    }>
  | Readonly<{
      outcome: Extract<MarketCompanyEnrichmentReadOutcome, "not_found">;
    }>;

/** What the worker runtime calls. */
export interface MarketCompanyEnrichmentWorkerPort {
  claimMarketCompanyEnrichments: (
    command: Readonly<{
      limit: number;
      excludedMarketCompanyIds: readonly string[];
    }>,
  ) => Promise<ClaimMarketCompanyEnrichmentsPortResult>;
  beginMarketCompanyEnrichment: (
    command: BeginMarketCompanyEnrichmentCommand,
  ) => Promise<BeginMarketCompanyEnrichmentPortResult>;
  recordMarketCompanyEnrichmentIdentity: (
    command: RecordMarketCompanyEnrichmentIdentityCommand,
  ) => Promise<Readonly<{ outcome: MarketCompanyEnrichmentIdentityOutcome }>>;
  recordMarketCompanyEnrichment: (
    command: RecordMarketCompanyEnrichmentCommand,
  ) => Promise<RecordMarketCompanyEnrichmentPortResult>;
  readMarketCompanyEnrichment: (
    marketCompanyId: string,
  ) => Promise<ReadMarketCompanyEnrichmentPortResult>;
}

// ---------------------------------------------------------------------------
// One step
// ---------------------------------------------------------------------------

export type MarketCompanyEnrichmentStepDependencies = Readonly<{
  doors: Pick<
    MarketCompanyEnrichmentWorkerPort,
    | "beginMarketCompanyEnrichment"
    | "claimMarketCompanyEnrichments"
    | "recordMarketCompanyEnrichment"
    | "recordMarketCompanyEnrichmentIdentity"
  >;
  provider: MarketCompanyEnrichmentProviderPort;
  now?: () => Date;
}>;

export type MarketCompanyEnrichmentStepCounts = Readonly<{
  claimed: number;
  identified: number;
  notFound: number;
  unresolved: number;
  fetched: number;
  rowsAdded: number;
  refused: number;
  failed: number;
  ambiguous: number;
  interrupted: number;
}>;

export type MarketCompanyEnrichmentStepResult = Readonly<{
  /**
   * `continue`: more companies may remain, claim again with `excluded`. `sleep`: the account's pacing, or
   * a provider that asked to be left alone for a while, wants a wait until `sleepUntil`, then a claim
   * again. `stopped`: the run ends for today with `stopReason`. `done`: nothing is left to work.
   */
  outcome: "continue" | "sleep" | "stopped" | "done";
  /** The companies this run has finished with, to leave out of the next claim: ids only. */
  excluded: readonly string[];
  sleepUntil: string | null;
  stopReason: MarketCompanyEnrichmentStopReason | null;
  counts: MarketCompanyEnrichmentStepCounts;
}>;

const emptyCounts: MarketCompanyEnrichmentStepCounts = Object.freeze({
  ambiguous: 0,
  claimed: 0,
  failed: 0,
  fetched: 0,
  identified: 0,
  interrupted: 0,
  notFound: 0,
  refused: 0,
  rowsAdded: 0,
  unresolved: 0,
});

export const marketCompanyEnrichmentStepBatchSize = 5;
const identifyDeadlineMilliseconds = 15_000;
const fetchDeadlineMilliseconds = 30_000;
/** A provider that asks to be left alone for longer than this ends the day's run. */
const maximumSleepMilliseconds = 60 * 60 * 1000;
/** Consecutive failures that say the provider is down, not that one answer was odd. */
const providerTroubleLimit = 3;
const excludedMaximum = 1000;

/** A refusal that says the provider is struggling, not that this company or this account is wrong. */
const transientCodes: ReadonlySet<string> = new Set<string>([
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
] satisfies MarketHeadcountProviderErrorCode[]);

/** The codes that end the whole run: no later company would fare differently. */
const accountStopReasons: ReadonlySet<string> = new Set<string>([
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_endpoint_unavailable",
] satisfies MarketCompanyEnrichmentStopReason[]);

function accountStopReason(
  errorCode: MarketHeadcountProviderErrorCode | null,
): MarketCompanyEnrichmentStopReason | null {
  return errorCode !== null && accountStopReasons.has(errorCode)
    ? (errorCode as MarketCompanyEnrichmentStopReason)
    : null;
}

type CompanyResult =
  | Readonly<{ kind: "handled" }>
  | Readonly<{ kind: "stop"; reason: MarketCompanyEnrichmentStopReason }>
  | Readonly<{ kind: "wait"; until: Date }>;

/** An identity is known, so the company goes on to the paid call. */
type IdentifyResult =
  CompanyResult | Readonly<{ kind: "proceed"; crustCompanyId: string }>;

const handled: CompanyResult = Object.freeze({ kind: "handled" });

/**
 * Runs one claim of at most five companies, one at a time because the account's pacing admits one call
 * after another. A company is finished with whatever became of it and is left out of the rest of the run,
 * so a company refused without a charge is tried again tomorrow, not in a loop.
 *
 * A stop is one of: the talent intelligence cap, the enrichment's daily share, an account-level provider
 * failure, or a provider that asked for more than an hour of quiet. A paid answer already received is
 * settled first. A call whose settlement never ran stays dispatching, and the next claim after 15 minutes
 * settles it as interrupted, so a company is never paid for twice in a month.
 *
 * A door that answers what it should never answer, or a database failure, throws, so the workflow retries
 * the step: the begin door then finds the company already fetched and does not send it again.
 */
export async function runMarketCompanyEnrichmentStep(
  dependencies: MarketCompanyEnrichmentStepDependencies,
  command: Readonly<{
    excludedMarketCompanyIds: readonly string[];
    correlationId: string;
  }>,
): Promise<MarketCompanyEnrichmentStepResult> {
  const { doors, provider } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  const counts = { ...emptyCounts };
  const excluded = new Set(command.excludedMarketCompanyIds);

  const result = (
    outcome: MarketCompanyEnrichmentStepResult["outcome"],
    fields: Partial<Omit<MarketCompanyEnrichmentStepResult, "outcome">> = {},
  ): MarketCompanyEnrichmentStepResult =>
    Object.freeze({
      excluded: Object.freeze([...excluded].slice(-excludedMaximum)),
      sleepUntil: null,
      stopReason: null,
      counts: Object.freeze({ ...counts }),
      ...fields,
      outcome,
    });

  const claim = await doors.claimMarketCompanyEnrichments({
    excludedMarketCompanyIds: [...excluded].slice(-excludedMaximum),
    limit: marketCompanyEnrichmentStepBatchSize,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("market_company_enrichment_claim_refused");
  }
  counts.interrupted += claim.interruptedCount;
  if (claim.outcome === "empty") {
    return result("done", { stopReason: "nothing_left" });
  }

  let identifyTrouble = 0;
  let fetchTrouble = 0;
  const context = (milliseconds: number): MarketCompanyEnrichmentCallContext =>
    Object.freeze({
      correlationId: command.correlationId,
      deadline: new Date(now().getTime() + milliseconds),
    });

  const refusal = (
    admission: BeginMarketCompanyEnrichmentPortResult,
  ): CompanyResult | null => {
    switch (admission.outcome) {
      case "waiting":
        if (admission.nextEligibleAt === null) {
          throw new Error("market_company_enrichment_admission_invalid");
        }
        {
          const until = new Date(admission.nextEligibleAt);
          // The account's pacing is held by another caller for longer than a run should sleep, so the
          // run ends for today and tomorrow's picks up.
          return until.getTime() - now().getTime() > maximumSleepMilliseconds
            ? Object.freeze({ kind: "stop", reason: "provider_rate_limited" })
            : Object.freeze({ kind: "wait", until });
        }
      case "cap_reached":
      case "daily_limit_reached":
        return Object.freeze({ kind: "stop", reason: admission.outcome });
      case "not_eligible":
      case "identity_changed":
      case "not_found":
        return handled;
      case "invalid_request":
        throw new Error("market_company_enrichment_admission_invalid");
      case "admitted":
        return null;
    }
  };

  const identify = async (marketCompanyId: string): Promise<IdentifyResult> => {
    const admission = await doors.beginMarketCompanyEnrichment({
      crustCompanyId: null,
      marketCompanyId,
      stage: "identify",
    });
    const refused = refusal(admission);
    if (refused !== null) return refused;
    if (admission.companyName === null) {
      throw new Error("market_company_enrichment_admission_invalid");
    }
    let identified: MarketCompanyEnrichmentIdentifyOutcome;
    try {
      identified = await provider.identify(
        admission.companyName,
        context(identifyDeadlineMilliseconds),
      );
    } catch {
      identified = { outcome: "failed", errorCode: "provider_unavailable" };
    }
    if (identified.outcome === "failed") {
      const stop = accountStopReason(identified.errorCode);
      if (stop !== null) return Object.freeze({ kind: "stop", reason: stop });
      identifyTrouble += 1;
      return handled;
    }
    identifyTrouble = 0;
    let recorded: Readonly<{
      outcome: MarketCompanyEnrichmentIdentityOutcome;
    }>;
    let found: "resolved" | "not_found" | "unresolved";
    let resolvedId: string | null = null;
    if (identified.outcome === "name_refused") {
      found = "not_found";
      recorded = await doors.recordMarketCompanyEnrichmentIdentity({
        marketCompanyId,
        outcome: "not_found",
        reasonCode: "name_refused",
      });
    } else {
      const decision = decideMarketCompanyIdentity(
        identified.candidates,
        admission.companyDomain,
      );
      if (decision.outcome === "resolved") {
        found = "resolved";
        resolvedId = decision.candidate.crustCompanyId;
        recorded = await doors.recordMarketCompanyEnrichmentIdentity({
          confidence: decision.candidate.confidence,
          crustCompanyId: decision.candidate.crustCompanyId,
          industries: decision.candidate.industries,
          marketCompanyId,
          outcome: "resolved",
        });
      } else if (decision.reasonCode === "no_confident_match") {
        found = "not_found";
        recorded = await doors.recordMarketCompanyEnrichmentIdentity({
          marketCompanyId,
          outcome: "not_found",
          reasonCode: "no_confident_match",
        });
      } else {
        found = "unresolved";
        recorded = await doors.recordMarketCompanyEnrichmentIdentity({
          marketCompanyId,
          outcome: "unresolved",
          reasonCode: "ambiguous_match",
        });
      }
    }
    switch (recorded.outcome) {
      case "identified":
        counts.identified += 1;
        if (resolvedId === null) {
          throw new Error("market_company_enrichment_identity_invalid");
        }
        return Object.freeze({ kind: "proceed", crustCompanyId: resolvedId });
      case "recorded":
        if (found === "not_found") counts.notFound += 1;
        else counts.unresolved += 1;
        return handled;
      case "conflict":
      case "duplicate":
        counts.unresolved += 1;
        return handled;
      case "not_eligible":
      case "not_found":
        return handled;
      case "invalid_request":
        throw new Error("market_company_enrichment_identity_refused");
    }
  };

  const settle = async (
    fetchId: string,
    fetched: MarketCompanyEnrichmentFetchOutcome,
  ): Promise<CompanyResult> => {
    let settlement: RecordMarketCompanyEnrichmentCommand;
    switch (fetched.outcome) {
      case "accepted":
        settlement = fetched.matched
          ? {
              creditsUsedMilli: fetched.creditsUsedMilli,
              fetchId,
              observations: selectStorableEnrichment(fetched.answer, now()),
              outcome: "completed",
            }
          : {
              creditsUsedMilli: fetched.creditsUsedMilli,
              fetchId,
              outcome: "not_found",
            };
        break;
      case "refused":
        settlement = {
          errorCode: fetched.errorCode,
          fetchId,
          outcome: "refused",
          retryAfterMs:
            fetched.retryAfterMs === null
              ? null
              : Math.min(
                  Math.max(Math.trunc(fetched.retryAfterMs), 0),
                  86_400_250,
                ),
        };
        break;
      case "failed":
        settlement = {
          creditsUsedMilli: fetched.creditsUsedMilli,
          errorCode: fetched.errorCode,
          fetchId,
          outcome: "failed",
        };
        break;
      case "ambiguous":
        settlement = {
          creditsUsedMilli: fetched.creditsUsedMilli,
          errorCode: fetched.errorCode,
          fetchId,
          outcome: "ambiguous",
        };
        break;
      case "not_sent":
        settlement = {
          errorCode: fetched.errorCode,
          fetchId,
          outcome: "not_sent",
        };
        break;
    }
    let settled = await doors.recordMarketCompanyEnrichment(settlement);
    if (
      settled.outcome === "invalid_request" &&
      (settlement.outcome === "completed" || settlement.outcome === "not_found")
    ) {
      // The answer was paid for but cannot be recorded as it is: the call ends uncertain at the reserve
      // price instead of staying dispatching.
      settlement = {
        creditsUsedMilli: null,
        errorCode: "provider_response_malformed",
        fetchId,
        outcome: "ambiguous",
      };
      settled = await doors.recordMarketCompanyEnrichment(settlement);
    }
    if (settled.outcome === "invalid_request") {
      throw new Error("market_company_enrichment_settlement_refused");
    }
    if (settled.outcome === "not_found") {
      throw new Error("market_company_enrichment_fetch_missing");
    }
    switch (settlement.outcome) {
      case "completed":
        counts.fetched += 1;
        counts.rowsAdded += settled.rowsAdded ?? 0;
        fetchTrouble = 0;
        return handled;
      case "not_found":
        counts.fetched += 1;
        counts.notFound += 1;
        fetchTrouble = 0;
        return handled;
      case "refused": {
        counts.refused += 1;
        const stop = accountStopReason(settlement.errorCode);
        if (stop !== null) return Object.freeze({ kind: "stop", reason: stop });
        if (settlement.errorCode === "provider_rate_limited") {
          if (
            settlement.retryAfterMs !== null &&
            settlement.retryAfterMs > maximumSleepMilliseconds
          ) {
            return Object.freeze({
              kind: "stop",
              reason: "provider_rate_limited",
            });
          }
          if (settlement.retryAfterMs !== null) {
            return Object.freeze({
              kind: "wait",
              until: new Date(now().getTime() + settlement.retryAfterMs),
            });
          }
        }
        if (transientCodes.has(settlement.errorCode)) fetchTrouble += 1;
        return handled;
      }
      case "failed":
        counts.failed += 1;
        return stopOf(settlement.errorCode);
      case "ambiguous":
        counts.ambiguous += 1;
        fetchTrouble += 1;
        return stopOf(settlement.errorCode);
      case "not_sent":
        return stopOf(settlement.errorCode);
    }
  };

  const stopOf = (
    errorCode: MarketHeadcountProviderErrorCode | null,
  ): CompanyResult => {
    const stop = accountStopReason(errorCode);
    return stop === null
      ? handled
      : Object.freeze({ kind: "stop", reason: stop });
  };

  const fetchPaid = async (
    marketCompanyId: string,
    crustCompanyId: string,
  ): Promise<CompanyResult> => {
    const admission = await doors.beginMarketCompanyEnrichment({
      crustCompanyId,
      marketCompanyId,
      stage: "enrich",
    });
    const refused = refusal(admission);
    if (refused !== null) return refused;
    if (admission.fetchId === null || admission.crustCompanyId === null) {
      throw new Error("market_company_enrichment_admission_invalid");
    }
    let fetched: MarketCompanyEnrichmentFetchOutcome;
    try {
      fetched = await provider.fetchEnrichment(
        admission.crustCompanyId,
        context(fetchDeadlineMilliseconds),
      );
    } catch {
      // The call may have left the process, so it is settled as unreadable.
      fetched = {
        creditsUsedMilli: null,
        errorCode: "provider_unavailable",
        outcome: "ambiguous",
      };
    }
    return settle(admission.fetchId, fetched);
  };

  const handleCompany = async (
    company: ClaimedMarketCompanyEnrichment,
  ): Promise<CompanyResult> => {
    counts.claimed += 1;
    switch (company.identity) {
      case "conflict": {
        const recorded = await doors.recordMarketCompanyEnrichmentIdentity({
          marketCompanyId: company.marketCompanyId,
          outcome: "unresolved",
          reasonCode: "identity_conflict",
        });
        if (recorded.outcome === "recorded") counts.unresolved += 1;
        else if (recorded.outcome === "invalid_request") {
          throw new Error("market_company_enrichment_identity_refused");
        }
        return handled;
      }
      case "identify": {
        const identified = await identify(company.marketCompanyId);
        return identified.kind === "proceed"
          ? fetchPaid(company.marketCompanyId, identified.crustCompanyId)
          : identified;
      }
      case "known":
        if (company.crustCompanyId === null) {
          throw new Error("market_company_enrichment_claim_invalid");
        }
        return fetchPaid(company.marketCompanyId, company.crustCompanyId);
    }
  };

  for (const company of claim.companies) {
    const outcome = await handleCompany(company);
    if (outcome.kind === "stop") {
      excluded.add(company.marketCompanyId);
      return result("stopped", { stopReason: outcome.reason });
    }
    if (outcome.kind === "wait") {
      return result("sleep", { sleepUntil: outcome.until.toISOString() });
    }
    excluded.add(company.marketCompanyId);
    if (
      identifyTrouble >= providerTroubleLimit ||
      fetchTrouble >= providerTroubleLimit
    ) {
      throw new Error("market_company_enrichment_provider_degraded");
    }
  }
  return result("continue");
}
