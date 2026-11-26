/**
 * PRO-672. The size and growth of the companies autonomous sourcing compares with the
 * client. The rule that does the comparing is in the domain package
 * (`autonomousSourcingStageVerdict`); this module fetches what the rule reads, in three
 * places that share one lookup order:
 *
 * - the facts a confirmation answer already carries are kept (`keepConfirmedCompanyFacts`)
 *   instead of discarded, so the Exa lookup a target passes is not paid for twice;
 * - a cycle looks up the target companies it will plan and the employers of the people it
 *   will judge that the database still has no facts for (`runAutonomousSourcingStageStep`):
 *   an Exa company lookup by name that accepts only the company's own Exa id, then, for a
 *   company larger than the client whose growth would change the verdict, a Crustdata
 *   identify and company search by id;
 * - a Company Brain job captures the client Company's own figures the same way
 *   (`captureClientCompanyStage`), unless a Member entered them.
 *
 * The provider has no idempotency key, so the order around each paid call is fixed: the
 * database writes a `dispatching` intent row (the begin door, which also holds the Role's
 * caps), the call is made, and the answer is recorded. A crash between the two leaves the
 * intent behind, and the next claim settles it as interrupted instead of sending it again.
 * Nothing here retries a lookup, and nothing a provider said is kept except the figures
 * and a closed error code. A step result carries counts and codes only.
 */

import {
  matchMemberAddedCompany,
  type MentionedCompanyCandidate,
} from "@provena/domain";

import {
  confirmAutonomousSourcingTargetCompany,
  type AutonomousSourcingConfirmationDependencies,
  type AutonomousSourcingLookupRecord,
  type AutonomousSourcingStageFacts,
  type AutonomousSourcingStageFactsPort,
} from "./autonomous-sourcing-company-confirmation.ts";
import type {
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingStopReason,
} from "./autonomous-sourcing-cycle.ts";
import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";
import type { SourcingRunSearchErrorCode } from "./sourcing-run-search-port.ts";

// ---------------------------------------------------------------------------
// The growth port: Crustdata identify and company search by id
// ---------------------------------------------------------------------------

export type CompanyGrowthCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type CompanyGrowthIdentifyOutcome =
  | Readonly<{ outcome: "matched"; crustCompanyId: number }>
  /** The provider named no company the match rule accepts. */
  | Readonly<{ outcome: "no_match" }>
  | Readonly<{
      outcome: "failed";
      errorCode: SourcingRunSearchErrorCode;
      /** False when the request never left the process. */
      dispatched: boolean;
    }>;

export type CompanyGrowthReadOutcome =
  | Readonly<{
      outcome: "found";
      /** The 12-month headcount growth, 180% as 18000. */
      growthBasisPoints: number;
      creditsUsedMilli: number | null;
    }>
  /** The call was answered and carried no growth for the company. */
  | Readonly<{ outcome: "not_returned"; creditsUsedMilli: number | null }>
  | Readonly<{
      outcome: "failed";
      errorCode: SourcingRunSearchErrorCode;
      creditsUsedMilli: number | null;
    }>;

export interface CompanyGrowthPort {
  /** Free. Names the Crustdata company that is the one asked for, or none. */
  readonly identify: (
    request: Readonly<{ name: string; domain: string | null }>,
    context: CompanyGrowthCallContext,
  ) => Promise<CompanyGrowthIdentifyOutcome>;
  /** Paid, once. The 12-month growth of one Crustdata company. */
  readonly read: (
    crustCompanyId: number,
    context: CompanyGrowthCallContext,
  ) => Promise<CompanyGrowthReadOutcome>;
}

export const unavailableCompanyGrowth: CompanyGrowthPort = Object.freeze({
  identify: async (): Promise<CompanyGrowthIdentifyOutcome> => ({
    dispatched: false,
    errorCode: "provider_not_configured",
    outcome: "failed",
  }),
  read: async (): Promise<CompanyGrowthReadOutcome> => ({
    creditsUsedMilli: null,
    errorCode: "provider_not_configured",
    outcome: "failed",
  }),
});

// ---------------------------------------------------------------------------
// The worker doors
// ---------------------------------------------------------------------------

export type AutonomousSourcingStageLookupKind = "exa_company" | "crust_growth";

/** The companies a cycle looks up for its plan, and for the people it judges. */
export type AutonomousSourcingStageScope = "targets" | "employers";

export type AutonomousSourcingStagePendingLookup = Readonly<{
  kind: AutonomousSourcingStageLookupKind;
  providerCompanyId: string;
  /** The company name sent to the provider, at most 200 characters. */
  queryText: string;
  domain: string | null;
}>;

export type ClaimAutonomousSourcingStageLookupsPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      pending: readonly AutonomousSourcingStagePendingLookup[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" }>
  | Readonly<{ outcome: "not_found" }>;

export type BeginAutonomousSourcingStageLookupCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  kind: AutonomousSourcingStageLookupKind;
  providerCompanyId: string;
}>;

/** Outcomes that end the cycle's lookups with a stop reason. */
type AutonomousSourcingStageStopOutcome =
  "not_enabled" | "role_inactive" | "cycle_cap_reached" | "monthly_cap_reached";

export type BeginAutonomousSourcingStageLookupPortResult =
  | Readonly<{
      outcome: "admitted";
      lookupId: string;
      queryText: string;
      domain: string | null;
      /** The policy's price of a credit, set for a growth read. */
      creditPriceMicroUsd: number | null;
    }>
  | Readonly<{
      outcome:
        | "already_resolved"
        | "stale"
        | "not_found"
        | "invalid_request"
        | AutonomousSourcingStageStopOutcome;
    }>;

export type BeginClientCompanyStageLookupCommand = Readonly<{
  jobRunId: string;
  kind: AutonomousSourcingStageLookupKind;
}>;

export type BeginClientCompanyStageLookupPortResult =
  | Readonly<{
      outcome: "admitted";
      lookupId: string;
      queryText: string;
      domain: string | null;
      creditPriceMicroUsd: number | null;
    }>
  | Readonly<{
      outcome:
        | "already_dispatched"
        | "member_entered"
        | "not_needed"
        | "company_inactive"
        | "not_found"
        | "invalid_request";
    }>;

export type AutonomousSourcingStageCrustEndpoint =
  "identify" | "company_search";

export type AdmitAutonomousSourcingStageCrustCallPortResult =
  | Readonly<{ outcome: "admitted" }>
  | Readonly<{ outcome: "waiting"; nextEligibleAt: string }>
  | Readonly<{
      outcome: "not_dispatching" | "not_found" | "invalid_request";
    }>;

export type AutonomousSourcingStageLookupRecordedOutcome =
  "found" | "not_returned" | "failed" | "ambiguous" | "not_sent";

export type RecordAutonomousSourcingStageLookupCommand = Readonly<{
  lookupId: string;
  outcome: AutonomousSourcingStageLookupRecordedOutcome;
  /** Set for a `found` Exa lookup only. */
  providerCompanyId: string | null;
  facts: AutonomousSourcingStageFacts | null;
  /** Set for a `found` growth read only. */
  growthBasisPoints: number | null;
  crustCompanyId: number | null;
  costMicroUsd: number;
  /** False when `costMicroUsd` is the reserve or zero, not the provider's. */
  costReported: boolean;
  errorCode: SourcingRunSearchErrorCode | null;
}>;

export type RecordAutonomousSourcingStageLookupPortResult = Readonly<{
  outcome:
    | "recorded"
    | "late_cost_recorded"
    | "unchanged"
    | "invalid_request"
    | "not_found";
}>;

export interface AutonomousSourcingStageWorkerPort extends AutonomousSourcingStageFactsPort {
  claimAutonomousSourcingStageLookups: (
    cycleId: string,
    scope: AutonomousSourcingStageScope,
  ) => Promise<ClaimAutonomousSourcingStageLookupsPortResult>;
  beginAutonomousSourcingStageLookup: (
    command: BeginAutonomousSourcingStageLookupCommand,
  ) => Promise<BeginAutonomousSourcingStageLookupPortResult>;
  beginClientCompanyStageLookup: (
    command: BeginClientCompanyStageLookupCommand,
  ) => Promise<BeginClientCompanyStageLookupPortResult>;
  admitAutonomousSourcingStageCrustCall: (
    command: Readonly<{
      lookupId: string;
      endpoint: AutonomousSourcingStageCrustEndpoint;
    }>,
  ) => Promise<AdmitAutonomousSourcingStageCrustCallPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordAutonomousSourcingStageLookup: (
    command: RecordAutonomousSourcingStageLookupCommand,
  ) => Promise<RecordAutonomousSourcingStageLookupPortResult>;
}

// ---------------------------------------------------------------------------
// A growth read: identify, then the paid search by id
// ---------------------------------------------------------------------------

type GrowthDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingStageWorkerPort,
    "admitAutonomousSourcingStageCrustCall"
  >;
  growth: CompanyGrowthPort;
  now?: (() => Date) | undefined;
  sleep?: ((milliseconds: number) => Promise<void>) | undefined;
}>;

const growthCallDeadlineMilliseconds = 30_000;
const maximumCrustWaits = 2;
const maximumCrustWaitMilliseconds = 5_000;
/** Milli-credits a growth read holds before the provider reports what it used. */
const growthReserveMilliCredits = 50;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function growthCostMicroUsd(
  creditsUsedMilli: number | null,
  creditPriceMicroUsd: number,
  mayHaveCharged: boolean,
): Readonly<{ costMicroUsd: number; costReported: boolean }> {
  if (
    creditsUsedMilli !== null &&
    Number.isSafeInteger(creditsUsedMilli) &&
    creditsUsedMilli >= 0
  ) {
    return Object.freeze({
      costMicroUsd: Math.min(
        Math.ceil((creditsUsedMilli * creditPriceMicroUsd) / 1_000),
        1_000_000_000,
      ),
      costReported: true,
    });
  }
  return Object.freeze({
    costMicroUsd: mayHaveCharged
      ? Math.ceil((growthReserveMilliCredits * creditPriceMicroUsd) / 1_000)
      : 0,
    costReported: false,
  });
}

type GrowthRecord = Omit<
  RecordAutonomousSourcingStageLookupCommand,
  "lookupId"
>;

/**
 * Waits for the account's Crustdata pacing for a few short intervals, or says it could
 * not. A refused admission means the call was never made.
 */
async function admitCrustCall(
  dependencies: GrowthDependencies,
  lookupId: string,
  endpoint: AutonomousSourcingStageCrustEndpoint,
): Promise<"admitted" | "unavailable"> {
  const now = dependencies.now ?? (() => new Date());
  const sleep = dependencies.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt += 1) {
    const admission =
      await dependencies.doors.admitAutonomousSourcingStageCrustCall({
        endpoint,
        lookupId,
      });
    if (admission.outcome === "admitted") return "admitted";
    if (admission.outcome !== "waiting") return "unavailable";
    const wait = Math.max(
      0,
      new Date(admission.nextEligibleAt).getTime() - now().getTime(),
    );
    if (attempt >= maximumCrustWaits || wait > maximumCrustWaitMilliseconds) {
      return "unavailable";
    }
    await sleep(wait);
  }
}

const notSentGrowth: GrowthRecord = Object.freeze({
  costMicroUsd: 0,
  costReported: false,
  crustCompanyId: null,
  errorCode: null,
  facts: null,
  growthBasisPoints: null,
  outcome: "not_sent" as const,
  providerCompanyId: null,
});

/**
 * One growth read for an admitted intent. A call that was refused its turn, or never
 * left the process, is `not_sent` and costs nothing, so a later cycle tries it again;
 * a company the provider cannot name, or names with no growth, is a miss that is kept.
 * An answer with no receipt and no company is a failed call, not a miss.
 */
export async function readCompanyGrowth(
  dependencies: GrowthDependencies,
  input: Readonly<{
    lookupId: string;
    queryText: string;
    domain: string | null;
    creditPriceMicroUsd: number;
    correlationId: string;
  }>,
): Promise<GrowthRecord> {
  const now = dependencies.now ?? (() => new Date());
  const context = (): CompanyGrowthCallContext =>
    Object.freeze({
      correlationId: input.correlationId,
      deadline: new Date(now().getTime() + growthCallDeadlineMilliseconds),
    });

  if (
    (await admitCrustCall(dependencies, input.lookupId, "identify")) !==
    "admitted"
  ) {
    return notSentGrowth;
  }
  const identified = await dependencies.growth.identify(
    { domain: input.domain, name: input.queryText },
    context(),
  );
  if (identified.outcome === "failed") {
    return Object.freeze({
      ...notSentGrowth,
      errorCode: identified.errorCode,
      outcome: identified.dispatched
        ? ("failed" as const)
        : ("not_sent" as const),
    });
  }
  if (identified.outcome === "no_match") {
    return Object.freeze({
      ...notSentGrowth,
      outcome: "not_returned" as const,
    });
  }

  if (
    (await admitCrustCall(dependencies, input.lookupId, "company_search")) !==
    "admitted"
  ) {
    return notSentGrowth;
  }
  const read = await dependencies.growth.read(
    identified.crustCompanyId,
    context(),
  );
  if (read.outcome === "found") {
    return Object.freeze({
      ...growthCostMicroUsd(
        read.creditsUsedMilli,
        input.creditPriceMicroUsd,
        true,
      ),
      crustCompanyId: identified.crustCompanyId,
      errorCode: null,
      facts: null,
      growthBasisPoints: read.growthBasisPoints,
      outcome: "found" as const,
      providerCompanyId: null,
    });
  }
  // The search was dispatched, so an answer or a failure that reports no receipt may still have
  // been charged: the reserve stands for it, as the Exa lookup's does for an ambiguous call.
  // Only a call that never left the process, which the adapter says by its code, costs nothing.
  const neverDispatched =
    read.outcome === "failed" &&
    (read.errorCode === "provider_not_configured" ||
      read.errorCode === "provider_invalid_request");
  const cost = growthCostMicroUsd(
    read.creditsUsedMilli,
    input.creditPriceMicroUsd,
    !neverDispatched,
  );
  return Object.freeze({
    ...cost,
    crustCompanyId: null,
    errorCode: read.outcome === "failed" ? read.errorCode : null,
    facts: null,
    growthBasisPoints: null,
    outcome:
      read.outcome === "failed"
        ? ("failed" as const)
        : ("not_returned" as const),
    providerCompanyId: null,
  });
}

/** The Crustdata candidates an adapter names, judged with the rule a Member's company uses. */
export function matchCrustCompanyCandidate(
  requested: Readonly<{ name: string; domain: string | null }>,
  candidates: readonly Readonly<{
    companyId: number;
    name: string;
    domain: string | null;
  }>[],
): number | null {
  const mentioned: readonly MentionedCompanyCandidate[] = candidates.map(
    (candidate) => ({
      domain: candidate.domain,
      name: candidate.name,
      providerCompanyId: String(candidate.companyId),
    }),
  );
  const matched = matchMemberAddedCompany(requested, mentioned);
  return matched === null ? null : (candidates[matched]?.companyId ?? null);
}

// ---------------------------------------------------------------------------
// The Exa lookup of one company, recorded
// ---------------------------------------------------------------------------

function exaRecord(
  record: AutonomousSourcingLookupRecord,
): Omit<RecordAutonomousSourcingStageLookupCommand, "lookupId"> {
  const outcome =
    record.outcome === "resolved"
      ? "found"
      : record.outcome === "unresolved"
        ? "not_returned"
        : record.outcome;
  return {
    costMicroUsd: record.costMicroUsd,
    costReported: record.costReported,
    crustCompanyId: null,
    errorCode: record.errorCode,
    facts: record.outcome === "resolved" ? record.facts : null,
    growthBasisPoints: null,
    outcome,
    providerCompanyId:
      record.outcome === "resolved" ? record.providerCompanyId : null,
  };
}

// ---------------------------------------------------------------------------
// A cycle's lookups
// ---------------------------------------------------------------------------

export type AutonomousSourcingStageStepDependencies =
  AutonomousSourcingConfirmationDependencies &
    Readonly<{
      doors: Pick<
        AutonomousSourcingStageWorkerPort,
        | "admitAutonomousSourcingStageCrustCall"
        | "beginAutonomousSourcingStageLookup"
        | "claimAutonomousSourcingStageLookups"
        | "recordAutonomousSourcingStageLookup"
      > &
        Pick<
          AutonomousSourcingCycleWorkerPort,
          "releaseAutonomousSourcingCycle"
        >;
      growth: CompanyGrowthPort;
      /** How long one step may spend before it yields. Defaults to 200 seconds. */
      budgetMilliseconds?: number;
    }>;

export type AutonomousSourcingStageStepResult = Readonly<{
  /**
   * `stage_done`: every company the claim listed was handled, or a stop reason ended the
   * lookups. `stage_yielded`: the step ran out of time with companies left, so the next
   * step continues.
   */
  outcome: "stage_done" | "stage_yielded" | "busy" | "stale" | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  lookupsSent: number;
  found: number;
  /** Companies this step left for a later step or cycle. */
  pending: number;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

const yieldMarginMilliseconds = 35_000;
const defaultBudgetMilliseconds = 200_000;

function stageStepResult(
  outcome: AutonomousSourcingStageStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingStageStepResult, "outcome">> = {},
): AutonomousSourcingStageStepResult {
  return Object.freeze({
    found: 0,
    lookupsSent: 0,
    pending: 0,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

type StageBeginRefusal =
  | Readonly<{ outcome: "query_refused" }>
  | Exclude<
      BeginAutonomousSourcingStageLookupPortResult,
      Readonly<{ outcome: "admitted" }>
    >;

/**
 * Looks up the companies one claim lists for a cycle, one intent each, and ends with the
 * claim released so the next step claims cleanly. It never finalizes the cycle. A stop
 * outcome (the switch off, the Role inactive, a cap, the provider rate-limiting or
 * unavailable) ends the lookups and leaves the remaining companies for a later cycle. A
 * throw from the record door propagates: the lookup stays dispatching, and the next
 * claim after the lease settles it as interrupted.
 */
export async function runAutonomousSourcingStageStep(
  dependencies: AutonomousSourcingStageStepDependencies,
  command: Readonly<{
    cycleId: string;
    scope: AutonomousSourcingStageScope;
    correlationId: string;
  }>,
): Promise<AutonomousSourcingStageStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const { doors } = dependencies;

  const claim = await doors.claimAutonomousSourcingStageLookups(
    command.cycleId,
    command.scope,
  );
  if (claim.outcome === "busy") {
    return stageStepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stageStepResult(claim.outcome);

  let lookupsSent = 0;
  let found = 0;
  let handled = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let yielded = false;

  const record = async (
    lookupId: string,
    body: Omit<RecordAutonomousSourcingStageLookupCommand, "lookupId">,
  ): Promise<void> => {
    const recorded = await doors.recordAutonomousSourcingStageLookup({
      ...body,
      lookupId,
    });
    if (
      recorded.outcome === "invalid_request" ||
      recorded.outcome === "not_found"
    ) {
      // The provider was paid and the answer cannot be kept, so retrying the step
      // must not look the company up again: the lookup stays dispatching.
      throw new Error("autonomous_sourcing_stage_record_refused");
    }
  };

  for (const pending of claim.pending) {
    if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
      yielded = true;
      break;
    }

    if (pending.kind === "crust_growth") {
      const begun = await doors.beginAutonomousSourcingStageLookup({
        claimToken: claim.claimToken,
        cycleId: command.cycleId,
        kind: "crust_growth",
        providerCompanyId: pending.providerCompanyId,
      });
      if (begun.outcome !== "admitted") {
        const refusal = stageRefusal(begun);
        if (refusal === "stale") return stageStepResult("stale");
        if (refusal !== null) {
          stopReason = refusal;
          break;
        }
        handled += 1;
        continue;
      }
      const growth = await readCompanyGrowth(
        { doors, growth: dependencies.growth, now, sleep: dependencies.sleep },
        {
          correlationId: command.correlationId,
          creditPriceMicroUsd: begun.creditPriceMicroUsd ?? 0,
          domain: begun.domain,
          lookupId: begun.lookupId,
          queryText: begun.queryText,
        },
      );
      lookupsSent += 1;
      handled += 1;
      if (growth.outcome === "found") found += 1;
      await record(begun.lookupId, growth);
      if (growth.outcome === "failed" || growth.outcome === "not_sent") {
        if (growth.errorCode === "provider_rate_limited") {
          stopReason = "provider_rate_limited";
        } else if (
          growth.errorCode === "provider_not_configured" ||
          growth.errorCode === "provider_unavailable" ||
          growth.errorCode === "provider_timeout" ||
          growth.errorCode === "provider_authentication_failed" ||
          growth.errorCode === "provider_credits_exhausted" ||
          growth.errorCode === "provider_not_entitled"
        ) {
          stopReason = "provider_unavailable";
        }
      }
      if (stopReason !== null) break;
      continue;
    }

    const confirmed =
      await confirmAutonomousSourcingTargetCompany<StageBeginRefusal>(
        dependencies,
        {
          acceptedProviderCompanyId: pending.providerCompanyId,
          begin: async (skipReason) => {
            // A name that mentions a protected attribute is never sent. It is settled as a
            // miss at no cost, so the company is held by the rule and not asked about again
            // by every cycle after.
            if (skipReason !== null) {
              const skipped = await doors.beginAutonomousSourcingStageLookup({
                claimToken: claim.claimToken,
                cycleId: command.cycleId,
                kind: "exa_company",
                providerCompanyId: pending.providerCompanyId,
              });
              if (skipped.outcome !== "admitted") {
                return { admitted: false as const, refusal: skipped };
              }
              await record(skipped.lookupId, {
                costMicroUsd: 0,
                costReported: false,
                crustCompanyId: null,
                errorCode: null,
                facts: null,
                growthBasisPoints: null,
                outcome: "not_returned",
                providerCompanyId: null,
              });
              return {
                admitted: false as const,
                refusal: { outcome: "query_refused" as const },
              };
            }
            const begun = await doors.beginAutonomousSourcingStageLookup({
              claimToken: claim.claimToken,
              cycleId: command.cycleId,
              kind: "exa_company",
              providerCompanyId: pending.providerCompanyId,
            });
            return begun.outcome === "admitted"
              ? { admitted: true as const, lookupId: begun.lookupId }
              : { admitted: false as const, refusal: begun };
          },
          company: { kind: "mentioned", sourceText: pending.queryText },
          correlationId: command.correlationId,
          latestWaitEnd: new Date(startedAt + budget - yieldMarginMilliseconds),
          queryText: pending.queryText,
        },
      );

    if (confirmed.kind === "query_refused") {
      handled += 1;
      continue;
    }
    if (confirmed.kind === "gate_busy") {
      yielded = true;
      break;
    }
    if (confirmed.kind === "gate_unavailable") {
      stopReason = "provider_unavailable";
      break;
    }
    if (confirmed.kind === "not_begun") {
      const refusal = stageRefusal(confirmed.refusal);
      if (refusal === "stale") return stageStepResult("stale");
      if (refusal !== null) {
        stopReason = refusal;
        break;
      }
      handled += 1;
      continue;
    }

    lookupsSent += 1;
    handled += 1;
    if (confirmed.record.outcome === "resolved") found += 1;
    if (confirmed.rateLimited) stopReason = "provider_rate_limited";
    else if (
      confirmed.providerUnavailable ||
      confirmed.providerRefusal !== null
    ) {
      stopReason = "provider_unavailable";
    }
    await record(confirmed.lookupId, exaRecord(confirmed.record));
    if (stopReason !== null) break;
  }

  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (released.outcome !== "released") return stageStepResult("stale");

  const remaining = claim.pending.length - handled;
  return stageStepResult(
    yielded && remaining > 0 && stopReason === null
      ? "stage_yielded"
      : "stage_done",
    { found, lookupsSent, pending: remaining, stopReason },
  );
}

/**
 * What a refused begin means for the step: `stale` when the claim or the request is no
 * longer good, a stop reason when the Role cannot spend, and null when the company is
 * simply handled (a lookup of its kind was already written).
 */
function stageRefusal(
  refusal: StageBeginRefusal,
): "stale" | AutonomousSourcingStopReason | null {
  switch (refusal.outcome) {
    case "stale":
    case "invalid_request":
    case "not_found":
      return "stale";
    case "not_enabled":
    case "role_inactive":
    case "cycle_cap_reached":
    case "monthly_cap_reached":
      return refusal.outcome;
    case "already_resolved":
    case "query_refused":
      return null;
  }
}

// ---------------------------------------------------------------------------
// The client's own capture
// ---------------------------------------------------------------------------

export type AutonomousSourcingClientCaptureDependencies =
  AutonomousSourcingConfirmationDependencies &
    Readonly<{
      doors: Pick<
        AutonomousSourcingStageWorkerPort,
        | "admitAutonomousSourcingStageCrustCall"
        | "beginClientCompanyStageLookup"
        | "recordAutonomousSourcingStageLookup"
      >;
      growth: CompanyGrowthPort;
    }>;

export type AutonomousSourcingClientCaptureResult = Readonly<{
  /**
   * `captured`: the client's headcount, round or funding was read. `not_found`: Exa named
   * no company the match rule accepts. `skipped`: a Member's own figures stand, the
   * Company is inactive, or this job already captured. `unavailable`: the provider
   * answered nothing usable and the next Company Brain job tries again.
   */
  outcome: "captured" | "not_found" | "skipped" | "unavailable";
  growthRead: boolean;
}>;

const clientGateBudgetMilliseconds = 10_000;

/**
 * Captures the client Company's size, funding and growth after a Company Brain job: an
 * Exa lookup of the Company by its name and website, and for a company with a headcount a
 * growth read. Each paid call is written as an intent before it is made, once per job. A
 * failure is recorded and returned, never thrown: a capture that fails must not undo or
 * fail the Company Brain the job just wrote.
 */
export async function captureClientCompanyStage(
  dependencies: AutonomousSourcingClientCaptureDependencies,
  command: Readonly<{ jobRunId: string; correlationId: string }>,
): Promise<AutonomousSourcingClientCaptureResult> {
  const { doors } = dependencies;
  const now = dependencies.now ?? (() => new Date());

  let skipped = false;
  const confirmed = await confirmAutonomousSourcingTargetCompany<
    Exclude<
      BeginClientCompanyStageLookupPortResult,
      Readonly<{ outcome: "admitted" }>
    >
  >(dependencies, {
    begin: async () => {
      const begun = await doors.beginClientCompanyStageLookup({
        jobRunId: command.jobRunId,
        kind: "exa_company",
      });
      return begun.outcome === "admitted"
        ? {
            admitted: true as const,
            company: {
              domain: begun.domain,
              kind: "member" as const,
              name: begun.queryText,
            },
            lookupId: begun.lookupId,
            queryText: begun.queryText,
          }
        : { admitted: false as const, refusal: begun };
    },
    // Replaced by the name and website the begin door reads from the Company.
    company: { domain: null, kind: "member", name: "" },
    correlationId: command.correlationId,
    latestWaitEnd: new Date(now().getTime() + clientGateBudgetMilliseconds),
    queryText: "",
  });

  if (confirmed.kind !== "looked_up") {
    skipped = confirmed.kind === "not_begun";
    return Object.freeze({
      growthRead: false,
      outcome: skipped ? ("skipped" as const) : ("unavailable" as const),
    });
  }
  const recorded = await doors.recordAutonomousSourcingStageLookup({
    ...exaRecord(confirmed.record),
    lookupId: confirmed.lookupId,
  });
  if (
    recorded.outcome === "invalid_request" ||
    recorded.outcome === "not_found"
  ) {
    throw new Error("autonomous_sourcing_stage_record_refused");
  }
  const record = confirmed.record;
  if (record.outcome === "unresolved") {
    return Object.freeze({ growthRead: false, outcome: "not_found" as const });
  }
  if (record.outcome !== "resolved") {
    return Object.freeze({
      growthRead: false,
      outcome: "unavailable" as const,
    });
  }
  const facts = record.facts;
  if (facts === null || facts.headcount === null) {
    return Object.freeze({ growthRead: false, outcome: "captured" as const });
  }

  const begun = await doors.beginClientCompanyStageLookup({
    jobRunId: command.jobRunId,
    kind: "crust_growth",
  });
  if (begun.outcome !== "admitted") {
    return Object.freeze({ growthRead: false, outcome: "captured" as const });
  }
  const growth = await readCompanyGrowth(
    {
      doors,
      growth: dependencies.growth,
      now: dependencies.now,
      sleep: dependencies.sleep,
    },
    {
      correlationId: command.correlationId,
      creditPriceMicroUsd: begun.creditPriceMicroUsd ?? 0,
      domain: begun.domain,
      lookupId: begun.lookupId,
      queryText: begun.queryText,
    },
  );
  const growthRecorded = await doors.recordAutonomousSourcingStageLookup({
    ...growth,
    lookupId: begun.lookupId,
  });
  if (
    growthRecorded.outcome === "invalid_request" ||
    growthRecorded.outcome === "not_found"
  ) {
    throw new Error("autonomous_sourcing_stage_record_refused");
  }
  return Object.freeze({
    growthRead: growth.outcome === "found",
    outcome: "captured" as const,
  });
}

// ---------------------------------------------------------------------------
// The Company page
// ---------------------------------------------------------------------------

export type ClientCompanyStageFigures = Readonly<{
  headcount: number | null;
  /** 12-month growth in basis points, 180% as 18000. */
  growthBasisPoints: number | null;
  latestRound: string | null;
  latestRoundOn: string | null;
  fundingTotalUsd: number | null;
  source: "provider" | "member";
  observedAt: Date | null;
}>;

export type ClientCompanyStageView = Readonly<{
  /** The lock version the next edit compares: 0 while the Company has no stage. */
  lockVersion: number;
  stage: ClientCompanyStageFigures | null;
  /** How the newest capture of the Company went, or null when none was made. */
  capture: Readonly<{
    status:
      | "dispatching"
      | "found"
      | "not_returned"
      | "failed"
      | "ambiguous"
      | "interrupted"
      | "not_sent";
    settledAt: Date | null;
  }> | null;
}>;

export type LoadClientCompanyStagePortResult =
  | Readonly<{ outcome: "loaded"; view: ClientCompanyStageView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "company_not_found" }>;

export type SetClientCompanyStageCommand = AutonomousSourcingActor &
  Readonly<{
    companyId: string;
    expectedLockVersion: number;
    idempotencyKey: string;
    correlationId: string;
    headcount: number | null;
    growthBasisPoints: number | null;
    latestRound: string | null;
    fundingTotalUsd: number | null;
  }>;

export type SetClientCompanyStageOutcome =
  | "saved"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "company_not_found"
  | "state_conflict"
  | "idempotency_conflict";

export type SetClientCompanyStageResult = Readonly<{
  outcome: SetClientCompanyStageOutcome;
  lockVersion: number | null;
  wasReplayed: boolean;
}>;

export interface ClientCompanyStagePort {
  loadClientCompanyStage: (
    actor: AutonomousSourcingActor,
    companyId: string,
  ) => Promise<LoadClientCompanyStagePortResult>;
  setClientCompanyStage: (
    command: SetClientCompanyStageCommand,
  ) => Promise<SetClientCompanyStageResult>;
}

export async function loadClientCompanyStage(
  port: Pick<ClientCompanyStagePort, "loadClientCompanyStage">,
  actor: AutonomousSourcingActor,
  companyId: string,
) {
  return port.loadClientCompanyStage(actor, companyId);
}

export async function setClientCompanyStage(
  port: Pick<ClientCompanyStagePort, "setClientCompanyStage">,
  command: SetClientCompanyStageCommand,
) {
  return port.setClientCompanyStage(command);
}
