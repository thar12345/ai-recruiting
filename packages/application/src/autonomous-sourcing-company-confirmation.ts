/**
 * PRO-632, PRO-642. Confirming a company with Exa before the engine searches it,
 * for the two kinds of company that need it: one a Role Brain names in free text,
 * and one a Member adds by name and website. Exa has no exact company lookup, only
 * a search by meaning, so confirmation is a code rule over the provider's best
 * matches (the domain's `matchConfirmedCompany`), and the provider has no
 * idempotency key, so the order around the one paid call is fixed: the protected
 * attribute check, the shared Exa gate, the begin door that persists the intent,
 * one call, and then the caller persists what it cost and returned. A crash
 * between the call and the record leaves the intent behind, and the next claim
 * settles it as interrupted instead of sending the company again. Nothing here
 * retries a lookup.
 */

import {
  autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema,
  isCanonicalWireLiteral,
  sourcingProviderCompanyIdMaximumLength,
  textMentionsProtectedAttribute,
} from "@provena/contracts";
import {
  matchConfirmedCompany,
  type AutonomousSourcingCompanyToConfirm,
} from "@provena/domain";

import { providerCompanyDomainOf } from "./agent-company-lookup.ts";
import {
  exaCompanyLookupPriceMicroUsd,
  snapshotFromEntity,
} from "./sourcing-company-facts-exa.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import type {
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupPort,
} from "./sourcing-company-lookup-port.ts";
import type { SourcingRunSearchErrorCode } from "./sourcing-run-search-port.ts";

// ---------------------------------------------------------------------------
// The shared step: one company, one lookup
// ---------------------------------------------------------------------------

/** Provider refusals of the engine itself, which no later lookup can fix. */
export type AutonomousSourcingProviderRefusalCode =
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled";

export type AutonomousSourcingLookupRecordedOutcome =
  "resolved" | "unresolved" | "failed" | "ambiguous" | "not_sent";

/**
 * What the matched company's Exa answer says about its size and funding, as the
 * company stage rule reads it: kept instead of discarded, so the lookup a target
 * passes is not paid for again. Every field is null when Exa gave none.
 */
export type AutonomousSourcingStageFacts = Readonly<{
  headcount: number | null;
  fundingTotalUsd: number | null;
  /** A round token such as `series_b`. */
  latestRound: string | null;
  /** `YYYY-MM-DD`. */
  latestRoundOn: string | null;
}>;

/** What one lookup cost and returned, as a record door keeps it. */
export type AutonomousSourcingLookupRecord = Readonly<{
  outcome: AutonomousSourcingLookupRecordedOutcome;
  /** Set for `resolved` only. */
  providerCompanyId: string | null;
  name: string | null;
  domain: string | null;
  /** Set for `resolved` only. */
  facts: AutonomousSourcingStageFacts | null;
  costMicroUsd: number;
  /** False when `costMicroUsd` is the standard price or zero, not the provider's. */
  costReported: boolean;
  errorCode: SourcingRunSearchErrorCode | null;
}>;

export type RecordAutonomousSourcingStageFactsCommand = Readonly<{
  providerCompanyId: string;
}> &
  AutonomousSourcingStageFacts;

export type RecordAutonomousSourcingStageFactsPortResult = Readonly<{
  outcome: "recorded" | "not_found" | "invalid_request";
}>;

/**
 * What the record doors of a target lookup keep. The figures go to the stage door
 * instead, so the lookup's own record keeps the shape the doors were written for.
 */
export function targetLookupFields<T extends AutonomousSourcingLookupRecord>(
  record: T,
): Omit<T, "facts"> {
  const { facts, ...fields } = record;
  void facts;
  return fields;
}

export interface AutonomousSourcingStageFactsPort {
  recordAutonomousSourcingStageFacts: (
    command: RecordAutonomousSourcingStageFactsCommand,
  ) => Promise<RecordAutonomousSourcingStageFactsPortResult>;
}

// ---------------------------------------------------------------------------
// Keeping what a confirmation answer says
// ---------------------------------------------------------------------------

/**
 * Keeps the figures a confirmed company's Exa answer carried. A confirmation that
 * resolved nothing carries none. The record door has already settled the lookup, so a
 * refusal or a thrown error here costs one later lookup at most: it is answered as
 * `failed`, a closed code, and never raised, so it cannot fail or skip the step that
 * confirmed.
 */
export async function keepConfirmedCompanyFacts(
  port: AutonomousSourcingStageFactsPort,
  record: Pick<AutonomousSourcingLookupRecord, "facts" | "providerCompanyId">,
): Promise<"kept" | "nothing_to_keep" | "failed"> {
  if (record.facts === null || record.providerCompanyId === null) {
    return "nothing_to_keep";
  }
  try {
    const kept = await port.recordAutonomousSourcingStageFacts({
      ...record.facts,
      providerCompanyId: record.providerCompanyId,
    });
    return kept.outcome === "recorded" ? "kept" : "failed";
  } catch {
    return "failed";
  }
}

export type AutonomousSourcingConfirmationDependencies = Readonly<{
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}>;

/**
 * What a caller's begin door answered: the fence is written (`admitted`), or the
 * door refused with an outcome only the caller can word.
 */
export type AutonomousSourcingConfirmationBegin<Refusal> =
  | Readonly<{
      admitted: true;
      lookupId: string;
      /**
       * The company text and the company to confirm, when only the begin door
       * knows them (the client's own Company reads its name from the database).
       * Text that mentions a protected attribute is then never sent, and the
       * lookup is recorded as not sent.
       */
      queryText?: string;
      company?: AutonomousSourcingCompanyToConfirm;
    }>
  | Readonly<{ admitted: false; refusal: Refusal }>;

export type AutonomousSourcingConfirmationResult<Refusal> =
  /** The text mentions a protected attribute; the begin door skipped the company. */
  | Readonly<{ kind: "query_refused"; refusal: Refusal }>
  /** The shared gate was busy for the whole wait; nothing was sent. */
  | Readonly<{ kind: "gate_busy"; retryAfterMs: number }>
  | Readonly<{ kind: "gate_unavailable" }>
  /** The begin door refused; nothing was sent. */
  | Readonly<{ kind: "not_begun"; refusal: Refusal }>
  /**
   * One lookup was sent. The caller must persist `record` against `lookupId`; an
   * answer it cannot persist stays dispatching and is never sent again.
   */
  | Readonly<{
      kind: "looked_up";
      lookupId: string;
      record: AutonomousSourcingLookupRecord;
      /** The provider rate-limited the call and the shared cooldown was recorded. */
      rateLimited: boolean;
      /** How long the provider asked to wait, when it did. */
      retryAfterMs: number | null;
      /** The provider refused the engine itself, which no later lookup can fix. */
      providerRefusal: AutonomousSourcingProviderRefusalCode | null;
      /** The provider was not configured, unavailable or timed out. */
      providerUnavailable: boolean;
    }>;

const lookupResultCount = 5;
/** The provider's own deadline for one lookup. */
const lookupDeadlineMilliseconds = 30_000;
const maximumGateAttempts = 5;
const maximumGateWaitMilliseconds = 2_000;
const defaultCooldownMilliseconds = 5_000;
const maximumCooldownMilliseconds = 3_600_000;
const maximumCostMicroUsd = 1_000_000_000;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Waits for the shared gate for a few short intervals, or says it could not. */
export async function admitThroughGate(
  dependencies: AutonomousSourcingConfirmationDependencies,
  now: () => Date,
  latestWaitEnd: Date,
): Promise<
  | Readonly<{ outcome: "admitted"; admissionId: string }>
  | Readonly<{ outcome: "busy"; retryAfterMs: number }>
  | Readonly<{ outcome: "unavailable" }>
> {
  const sleep = dependencies.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt += 1) {
    const admission = await dependencies.admission.admitExaCompanyLookup();
    if (admission.outcome === "admitted") return admission;
    if (admission.outcome === "unavailable") {
      return Object.freeze({ outcome: "unavailable" as const });
    }
    if (
      attempt >= maximumGateAttempts ||
      admission.retryAfterMs > maximumGateWaitMilliseconds ||
      now().getTime() + admission.retryAfterMs > latestWaitEnd.getTime()
    ) {
      return Object.freeze({
        outcome: "busy" as const,
        retryAfterMs: admission.retryAfterMs,
      });
    }
    await sleep(admission.retryAfterMs);
  }
}

/** The cost to record: the provider's, else the standard price when it may have charged. */
export function chargedCost(
  reported: number | null,
  mayHaveCharged: boolean,
): Readonly<{ costMicroUsd: number; costReported: boolean }> {
  if (reported !== null && Number.isFinite(reported) && reported >= 0) {
    return Object.freeze({
      costMicroUsd: Math.min(Math.round(reported), maximumCostMicroUsd),
      costReported: true,
    });
  }
  return Object.freeze({
    costMicroUsd: mayHaveCharged ? exaCompanyLookupPriceMicroUsd : 0,
    costReported: false,
  });
}

type LookupCandidate = Readonly<{
  providerCompanyId: string;
  name: string;
  domain: string | null;
  facts: AutonomousSourcingStageFacts;
}>;

/** Only rows with a usable provider id and name can become a target. */
function lookupCandidates(
  rows: readonly SourcingCompanyLookupCompany[],
): readonly LookupCandidate[] {
  const candidates: LookupCandidate[] = [];
  for (const row of rows) {
    if (
      row.providerCompanyId !== null &&
      row.providerCompanyId.length > 0 &&
      row.providerCompanyId.length <= sourcingProviderCompanyIdMaximumLength &&
      row.name !== null &&
      isCanonicalWireLiteral(row.name)
    ) {
      const snapshot = snapshotFromEntity(row.providerCompanyId, row, row.name);
      candidates.push({
        domain: providerCompanyDomainOf(row.website),
        facts: Object.freeze({
          fundingTotalUsd: snapshot.totalInvestmentUsd,
          headcount: snapshot.headcountTotal,
          latestRound: snapshot.lastRoundType,
          latestRoundOn: snapshot.lastFundraiseOn,
        }),
        name: row.name,
        providerCompanyId: row.providerCompanyId,
      });
    }
  }
  return candidates;
}

const refusalCodes: ReadonlySet<SourcingRunSearchErrorCode> = new Set([
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
]);

function isProviderRefusalCode(
  code: SourcingRunSearchErrorCode,
): code is AutonomousSourcingProviderRefusalCode {
  return refusalCodes.has(code);
}

/**
 * Confirms one company with at most one lookup. The caller's `begin` door is
 * asked once to skip a company whose text mentions a protected attribute, which is
 * never sent to the provider, or once to write the dispatching row that fences the
 * call. A 429 records the shared cooldown before this returns. The answer to
 * persist is returned, not persisted: the cycle records it through its own door
 * and a Member's check settles its job with it in the same transaction.
 *
 * `company` says how the match is decided. A candidate the rule does not accept
 * is `unresolved`: a result the engine never searches.
 */
export async function confirmAutonomousSourcingTargetCompany<Refusal>(
  dependencies: AutonomousSourcingConfirmationDependencies,
  input: Readonly<{
    company: AutonomousSourcingCompanyToConfirm;
    /**
     * When set, only the returned company with this Exa id is accepted, as the stage
     * lookup of a company the engine already identified does, and `company` only
     * words the request.
     */
    acceptedProviderCompanyId?: string | null;
    /** The company text sent to the provider, at most 200 characters. */
    queryText: string;
    correlationId: string;
    /** The latest moment this step may still wait on the shared gate. */
    latestWaitEnd: Date;
    begin: (
      skipReason: "query_refused" | null,
    ) => Promise<AutonomousSourcingConfirmationBegin<Refusal>>;
  }>,
): Promise<AutonomousSourcingConfirmationResult<Refusal>> {
  const now = dependencies.now ?? (() => new Date());

  // Age and gender are checked in code and never sent to the provider.
  if (textMentionsProtectedAttribute(input.queryText)) {
    const skipped = await input.begin("query_refused");
    if (skipped.admitted) {
      throw new Error("autonomous_sourcing_confirmation_skip_admitted");
    }
    return Object.freeze({
      kind: "query_refused" as const,
      refusal: skipped.refusal,
    });
  }

  const admission = await admitThroughGate(
    dependencies,
    now,
    input.latestWaitEnd,
  );
  if (admission.outcome === "busy") {
    return Object.freeze({
      kind: "gate_busy" as const,
      retryAfterMs: admission.retryAfterMs,
    });
  }
  if (admission.outcome === "unavailable") {
    return Object.freeze({ kind: "gate_unavailable" as const });
  }

  const begun = await input.begin(null);
  if (!begun.admitted) {
    return Object.freeze({
      kind: "not_begun" as const,
      refusal: begun.refusal,
    });
  }
  const queryText = begun.queryText ?? input.queryText;
  const company = begun.company ?? input.company;
  if (
    begun.queryText !== undefined &&
    textMentionsProtectedAttribute(queryText)
  ) {
    return Object.freeze({
      kind: "looked_up" as const,
      lookupId: begun.lookupId,
      providerRefusal: null,
      providerUnavailable: false,
      rateLimited: false,
      record: Object.freeze({
        costMicroUsd: 0,
        costReported: false,
        domain: null,
        errorCode: null,
        facts: null,
        name: null,
        outcome: "not_sent" as const,
        providerCompanyId: null,
      }),
      retryAfterMs: null,
    });
  }

  const outcome = await dependencies.lookup.lookup(
    { numResults: lookupResultCount, query: queryText },
    {
      correlationId: input.correlationId,
      deadline: new Date(now().getTime() + lookupDeadlineMilliseconds),
    },
  );

  let record: AutonomousSourcingLookupRecord;
  let rateLimited = false;
  let retryAfterMs: number | null = null;
  let providerRefusal: AutonomousSourcingProviderRefusalCode | null = null;
  let providerUnavailable = false;
  if (outcome.outcome === "accepted") {
    const cost = chargedCost(outcome.metadata.costMicroUsd, true);
    const candidates = lookupCandidates(outcome.value);
    const accepted = input.acceptedProviderCompanyId ?? null;
    const matched =
      accepted === null
        ? matchConfirmedCompany(company, candidates)
        : candidates.findIndex(
            (candidate) => candidate.providerCompanyId === accepted,
          );
    const matchedCompany =
      matched === null || matched < 0 ? undefined : candidates[matched];
    record =
      matchedCompany === undefined
        ? {
            ...cost,
            domain: null,
            errorCode: null,
            facts: null,
            name: null,
            outcome: "unresolved",
            providerCompanyId: null,
          }
        : {
            ...cost,
            domain: matchedCompany.domain,
            errorCode: null,
            facts: matchedCompany.facts,
            name: matchedCompany.name,
            outcome: "resolved",
            providerCompanyId: matchedCompany.providerCompanyId,
          };
  } else if (outcome.outcome === "ambiguous") {
    record = {
      ...chargedCost(outcome.metadata.costMicroUsd, true),
      domain: null,
      errorCode: outcome.errorCode,
      facts: null,
      name: null,
      outcome: "ambiguous",
      providerCompanyId: null,
    };
  } else {
    const code = outcome.errorCode;
    const neverSent =
      !outcome.dispatched ||
      outcome.retryable ||
      code === "provider_rate_limited" ||
      code === "provider_not_configured" ||
      isProviderRefusalCode(code);
    record = {
      ...chargedCost(outcome.metadata.costMicroUsd, false),
      domain: null,
      errorCode: code,
      facts: null,
      name: null,
      outcome: neverSent ? "not_sent" : "failed",
      providerCompanyId: null,
    };
    if (code === "provider_rate_limited") {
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
        admissionId: admission.admissionId,
        retryAfterMs,
      });
      rateLimited = true;
    } else if (isProviderRefusalCode(code)) {
      providerRefusal = code;
    } else if (
      code === "provider_not_configured" ||
      code === "provider_unavailable" ||
      code === "provider_timeout"
    ) {
      providerUnavailable = true;
    }
  }

  return Object.freeze({
    kind: "looked_up" as const,
    lookupId: begun.lookupId,
    providerRefusal,
    providerUnavailable,
    rateLimited,
    record,
    retryAfterMs,
  });
}

// ---------------------------------------------------------------------------
// A Member's company: the check that confirms it in the background
// ---------------------------------------------------------------------------

export type AutonomousSourcingTargetConfirmationResultCode =
  /** A candidate was accepted; the company can now be searched. */
  | "confirmed"
  /** The provider returned no company the rule accepts. */
  | "not_confirmed"
  /** The answer is unknown, or the lookup was interrupted and is never repeated. */
  | "uncertain"
  /** The company's text mentions a protected attribute and was never sent. */
  | "refused"
  /** The company was already settled when the check found it. */
  | "already_settled"
  | "target_removed"
  | "company_excluded"
  | "provider_not_configured"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "monthly_cap_reached"
  | "role_inactive";

export type ClaimAutonomousSourcingTargetConfirmationPortResult =
  | Readonly<{
      outcome: "claimed";
      roleId: string;
      targetCompanyId: string;
      claimToken: string;
      leaseExpiresAt: string;
      targetStatus:
        | "pending_lookup"
        | "not_found"
        | "queued"
        | "searching"
        | "exhausted"
        | "dropped";
      targetStatusReason: string | null;
      /** The name the Member typed. */
      name: string;
      /** The website the Member typed, as a bare host. */
      requestedDomain: string | null;
      /** The company text sent to the provider, at most 200 characters. */
      queryText: string;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" }>
  | Readonly<{ outcome: "not_found" }>;

export type BeginAutonomousSourcingTargetConfirmationCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  /** `query_refused` marks the company not found without a lookup. */
  skipReason: "query_refused" | null;
}>;

export type BeginAutonomousSourcingTargetConfirmationPortResult =
  | Readonly<{ outcome: "admitted"; lookupId: string }>
  | Readonly<{
      outcome:
        | "skipped"
        | "already_dispatched"
        | "stale"
        | "invalid_request"
        | "target_removed"
        | "company_excluded"
        | "role_inactive"
        | "monthly_cap_reached";
    }>;

/**
 * Records the paid lookup when there is one (`lookup` set) and then, fenced by
 * the claim, hands the job back for another round (`release`) or ends it with a
 * result code.
 */
export type SettleAutonomousSourcingTargetConfirmationCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  lookup:
    | (Omit<AutonomousSourcingLookupRecord, "facts"> &
        Readonly<{ lookupId: string }>)
    | null;
  /** Null exactly when `release` is true. */
  resultCode: AutonomousSourcingTargetConfirmationResultCode | null;
  release: boolean;
}>;

export type SettleAutonomousSourcingTargetConfirmationPortResult = Readonly<{
  outcome: "settled" | "released" | "stale" | "invalid_request" | "not_found";
}>;

export type DeadLetterAutonomousSourcingTargetConfirmationPortResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

export interface AutonomousSourcingTargetConfirmationWorkerPort {
  claimAutonomousSourcingTargetConfirmation: (
    jobRunId: string,
  ) => Promise<ClaimAutonomousSourcingTargetConfirmationPortResult>;
  beginAutonomousSourcingTargetConfirmation: (
    command: BeginAutonomousSourcingTargetConfirmationCommand,
  ) => Promise<BeginAutonomousSourcingTargetConfirmationPortResult>;
  /** The record is not fenced by the claim: the provider was paid either way. */
  settleAutonomousSourcingTargetConfirmation: (
    command: SettleAutonomousSourcingTargetConfirmationCommand,
  ) => Promise<SettleAutonomousSourcingTargetConfirmationPortResult>;
  deadLetterAutonomousSourcingTargetConfirmation: (
    jobRunId: string,
  ) => Promise<DeadLetterAutonomousSourcingTargetConfirmationPortResult>;
}

export type AutonomousSourcingTargetConfirmationStepDependencies = Readonly<{
  doors: AutonomousSourcingTargetConfirmationWorkerPort;
  /** Keeps the size and funding the confirmed company's Exa answer carried. */
  stage: AutonomousSourcingStageFactsPort;
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}>;

export type AutonomousSourcingTargetConfirmationStepResult = Readonly<{
  /**
   * `settled`: the job ended with `resultCode`. `released`: the provider or the
   * gate asked to wait and the job is pending again, to be claimed after
   * `retryAfterMs`. `busy`: another claim holds the lease until `retryAt`.
   */
  outcome: "settled" | "released" | "busy" | "stale" | "not_found";
  resultCode: AutonomousSourcingTargetConfirmationResultCode | null;
  /** Whether one provider lookup was sent by this step. */
  lookupSent: boolean;
  retryAfterMs: number | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

/** The most a step waits on one gate or one 429 before the job is claimed again. */
export const autonomousSourcingTargetConfirmationMaximumRetryMilliseconds = 60_000;
/** The step's own wait on the shared gate. */
const confirmationGateBudgetMilliseconds = 10_000;

function confirmationStep(
  outcome: AutonomousSourcingTargetConfirmationStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingTargetConfirmationStepResult, "outcome">
  > = {},
): AutonomousSourcingTargetConfirmationStepResult {
  return Object.freeze({
    lookupSent: false,
    resultCode: null,
    retryAfterMs: null,
    retryAt: null,
    ...fields,
    outcome,
  });
}

function boundedRetry(milliseconds: number | null): number {
  return Math.min(
    Math.max(milliseconds ?? defaultCooldownMilliseconds, 0),
    autonomousSourcingTargetConfirmationMaximumRetryMilliseconds,
  );
}

/** Which result code ends a job whose lookup was recorded, or null to wait. */
function lookedUpResultCode(
  result: Extract<
    AutonomousSourcingConfirmationResult<unknown>,
    { kind: "looked_up" }
  >,
  finalRound: boolean,
): AutonomousSourcingTargetConfirmationResultCode | null {
  switch (result.record.outcome) {
    case "resolved":
      return "confirmed";
    case "unresolved":
      return "not_confirmed";
    case "ambiguous":
      return "uncertain";
    case "failed":
      return "provider_unavailable";
    case "not_sent":
      break;
  }
  if (result.rateLimited) {
    return finalRound ? "provider_rate_limited" : null;
  }
  if (result.providerRefusal !== null) return result.providerRefusal;
  return result.record.errorCode === "provider_not_configured"
    ? "provider_not_configured"
    : "provider_unavailable";
}

/** The code of a begin door's refusal, or null when the check must stop as stale. */
function refusalResultCode(
  outcome: Exclude<
    BeginAutonomousSourcingTargetConfirmationPortResult["outcome"],
    "admitted"
  >,
): AutonomousSourcingTargetConfirmationResultCode | null {
  switch (outcome) {
    case "skipped":
      return "refused";
    case "already_dispatched":
      return "already_settled";
    case "target_removed":
    case "company_excluded":
    case "role_inactive":
    case "monthly_cap_reached":
      return outcome;
    case "stale":
    case "invalid_request":
      return null;
  }
}

/**
 * One round of the background check that confirms a company a Member added. It
 * claims the job and calls the shared step once, with the company's name and
 * website, then ends the job with what it found. The claim token stays inside this
 * step. A company the claim finds no longer pending (a lookup a crashed attempt
 * left behind was settled as interrupted, or the work was already done) is settled
 * without a provider call. A 429 records the shared cooldown and hands the job
 * back for another round, unless this is the final round. Nothing here retries a
 * lookup: a settle the database refuses throws, and the dispatching row it leaves
 * is settled as interrupted by the next claim instead of being sent again.
 */
export async function runAutonomousSourcingTargetConfirmationStep(
  dependencies: AutonomousSourcingTargetConfirmationStepDependencies,
  command: Readonly<{
    jobRunId: string;
    correlationId: string;
    finalRound: boolean;
  }>,
): Promise<AutonomousSourcingTargetConfirmationStepResult> {
  const { doors } = dependencies;
  const now = dependencies.now ?? (() => new Date());

  const claim = await doors.claimAutonomousSourcingTargetConfirmation(
    command.jobRunId,
  );
  if (claim.outcome === "busy") {
    return confirmationStep("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return confirmationStep(claim.outcome);

  const settle = async (
    settling: Omit<
      SettleAutonomousSourcingTargetConfirmationCommand,
      "claimToken" | "jobRunId"
    >,
    fields: Partial<
      Omit<AutonomousSourcingTargetConfirmationStepResult, "outcome">
    >,
  ): Promise<AutonomousSourcingTargetConfirmationStepResult> => {
    const settled = await doors.settleAutonomousSourcingTargetConfirmation({
      ...settling,
      claimToken: claim.claimToken,
      jobRunId: command.jobRunId,
    });
    if (
      settled.outcome === "invalid_request" ||
      settled.outcome === "not_found"
    ) {
      // The provider may have been paid and the answer cannot be kept, so a retry
      // must not look the company up again: the lookup stays dispatching.
      throw new Error("autonomous_sourcing_target_confirmation_settle_refused");
    }
    if (settled.outcome === "stale") {
      return confirmationStep("stale", {
        lookupSent: fields.lookupSent ?? false,
      });
    }
    return confirmationStep(settled.outcome, {
      ...fields,
      resultCode: settling.resultCode,
    });
  };

  if (claim.targetStatus !== "pending_lookup") {
    return settle(
      {
        lookup: null,
        release: false,
        resultCode:
          claim.targetStatusReason === "lookup_interrupted"
            ? "uncertain"
            : "already_settled",
      },
      {},
    );
  }

  const confirmation = await confirmAutonomousSourcingTargetCompany(
    dependencies,
    {
      begin: async (skipReason) => {
        const begun = await doors.beginAutonomousSourcingTargetConfirmation({
          claimToken: claim.claimToken,
          jobRunId: command.jobRunId,
          skipReason,
        });
        return begun.outcome === "admitted"
          ? { admitted: true as const, lookupId: begun.lookupId }
          : { admitted: false as const, refusal: begun.outcome };
      },
      company: {
        domain: claim.requestedDomain,
        kind: "member",
        name: claim.name,
      },
      correlationId: command.correlationId,
      latestWaitEnd: new Date(
        now().getTime() + confirmationGateBudgetMilliseconds,
      ),
      queryText: claim.queryText,
    },
  );

  switch (confirmation.kind) {
    case "query_refused":
    case "not_begun": {
      const resultCode = refusalResultCode(confirmation.refusal);
      if (resultCode === null) return confirmationStep("stale");
      return settle({ lookup: null, release: false, resultCode }, {});
    }
    case "gate_busy":
      return command.finalRound
        ? settle(
            {
              lookup: null,
              release: false,
              resultCode: "provider_rate_limited",
            },
            {},
          )
        : settle(
            { lookup: null, release: true, resultCode: null },
            { retryAfterMs: boundedRetry(confirmation.retryAfterMs) },
          );
    case "gate_unavailable":
      return settle(
        { lookup: null, release: false, resultCode: "provider_unavailable" },
        {},
      );
    case "looked_up": {
      const resultCode = lookedUpResultCode(confirmation, command.finalRound);
      const record = {
        ...confirmation.record,
        // A company confirmed by name alone keeps the website the Member typed
        // when the provider reported none.
        domain:
          confirmation.record.outcome === "resolved"
            ? (confirmation.record.domain ?? claim.requestedDomain)
            : null,
        lookupId: confirmation.lookupId,
      };
      const settled = await settle(
        {
          lookup: targetLookupFields(record),
          release: resultCode === null,
          resultCode,
        },
        {
          lookupSent: true,
          retryAfterMs:
            resultCode === null
              ? boundedRetry(confirmation.retryAfterMs)
              : null,
        },
      );
      // The company is a target now, so its figures can be kept; a stale claim
      // wrote nothing, and a refused settle already threw.
      if (settled.outcome === "settled") {
        await keepConfirmedCompanyFacts(dependencies.stage, record);
      }
      return settled;
    }
  }
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`:
 * guessing at a record id would dead-letter somebody else's job.
 */
export async function deadLetterAutonomousSourcingTargetConfirmation(
  doors: Pick<
    AutonomousSourcingTargetConfirmationWorkerPort,
    "deadLetterAutonomousSourcingTargetConfirmation"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousSourcingTargetConfirmationPortResult> {
  const original =
    autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema.safeParse(
      eventData,
    );
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousSourcingTargetConfirmation(
    original.data.recordId,
  );
}
