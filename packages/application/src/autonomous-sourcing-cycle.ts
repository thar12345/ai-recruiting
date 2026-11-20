/**
 * PRO-632. One autonomous sourcing cycle, as far as its target list: the web side
 * asks for a cycle and reads the Role's page, and the worker side turns the
 * target companies of the Role's approved Role Brain into an identified list.
 * Each company is looked up once in Exa. The provider has no idempotency key, so
 * the order around the one paid call is fixed: persist the intent (the begin
 * door), call, persist what it cost and returned (the record door). A crash
 * between the two leaves the intent behind, and the next claim settles it as
 * interrupted instead of sending the company again.
 */

import {
  autonomousSourcingCycleRequestedEnvelopeSchema,
  isCanonicalWireLiteral,
  sourcingProviderCompanyIdMaximumLength,
  textMentionsProtectedAttribute,
} from "@provena/contracts";
import { matchMentionedCompany } from "@provena/domain";

import { providerCompanyDomainOf } from "./agent-company-lookup.ts";
import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";
import { exaCompanyLookupPriceMicroUsd } from "./sourcing-company-facts-exa.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import type {
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupPort,
} from "./sourcing-company-lookup-port.ts";
import type { SourcingRunSearchErrorCode } from "./sourcing-run-search-port.ts";

// ---------------------------------------------------------------------------
// Web: start a cycle and read the Role page
// ---------------------------------------------------------------------------

/** Why a Role cannot start a cycle. The first that applies is reported. */
export type AutonomousSourcingStartBlocker =
  | "not_enabled"
  | "paused"
  | "role_inactive"
  | "role_brain_not_approved"
  | "company_brain_missing"
  | "cycle_active"
  | "sourcing_search_active"
  | "monthly_cap_reached"
  | "no_target_companies";

/** Why a completed cycle ended before it did all its work. */
export type AutonomousSourcingStopReason =
  | "not_enabled"
  | "role_inactive"
  | "cycle_cap_reached"
  | "monthly_cap_reached"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "lookup_budget_exhausted"
  | "persona_prompt_unavailable"
  | "persona_agent_unavailable"
  | "persona_budget_exhausted"
  | "sourcing_search_active"
  | "search_budget_exhausted"
  | "judge_prompt_unavailable"
  | "judge_unavailable"
  | "judge_budget_exhausted";

export type AutonomousSourcingCycleStatus =
  | "queued"
  | "planning"
  | "searching"
  | "judging"
  | "reviewing"
  | "completed"
  | "failed";

export type AutonomousSourcingTargetStatus =
  | "pending_lookup"
  | "not_found"
  | "queued"
  | "searching"
  | "exhausted"
  | "dropped";

export type AutonomousSourcingTargetStatusReason =
  | "no_match"
  | "lookup_failed"
  | "lookup_ambiguous"
  | "lookup_interrupted"
  | "query_refused"
  | "duplicate_company";

export type AutonomousSourcingRoleSummary = Readonly<{
  roleId: string;
  roleTitle: string;
  companyId: string;
  companyName: string;
  enabled: boolean;
  pauseReason:
    | "queue_full"
    | "targets_exhausted"
    | "low_approval"
    | "monthly_cap_reached"
    | "role_inactive"
    | "role_brain_not_approved"
    | null;
  /** Null when a cycle can start. */
  startBlocker: AutonomousSourcingStartBlocker | null;
}>;

export type AutonomousSourcingCycleSummary = Readonly<{
  cycleId: string;
  cycleNumber: number;
  status: AutonomousSourcingCycleStatus;
  trigger: "switch_on" | "threshold" | "manual";
  stopReason: AutonomousSourcingStopReason | null;
  failureReason: string | null;
  costMicroUsd: number;
  startedAt: Date | null;
  completedAt: Date | null;
  roleBrainVersionId: string;
}>;

export type AutonomousSourcingSpend = Readonly<{
  /** What the Role's cycles cost this UTC month. */
  monthSpendMicroUsd: number;
  monthlyCapMicroUsd: number;
  cycleCapMicroUsd: number;
  policyVersionId: string;
}>;

export type AutonomousSourcingTargetCompanyView = Readonly<{
  targetCompanyId: string;
  /** The Role Brain item the company came from. */
  sourceText: string;
  name: string;
  domain: string | null;
  status: AutonomousSourcingTargetStatus;
  statusReason: AutonomousSourcingTargetStatusReason | null;
  /** What looking the company up cost; null when it was not looked up. */
  lookupCostMicroUsd: number | null;
}>;

export type AutonomousSourcingRoleView = Readonly<{
  role: AutonomousSourcingRoleSummary;
  /** The Role's latest cycle, or null when it has never run one. */
  cycle: AutonomousSourcingCycleSummary | null;
  spend: AutonomousSourcingSpend;
  /** The mentioned companies of the latest cycle's Role Brain version. */
  targets: readonly AutonomousSourcingTargetCompanyView[];
  /** True when more companies qualified than the list holds. */
  targetsTruncated: boolean;
}>;

export type LoadAutonomousSourcingRolePortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingRoleView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export type RequestAutonomousSourcingCycleCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type RequestAutonomousSourcingCycleOutcome =
  | "requested"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "idempotency_conflict"
  | AutonomousSourcingStartBlocker;

export type RequestAutonomousSourcingCycleResult = Readonly<{
  outcome: RequestAutonomousSourcingCycleOutcome;
  /** Set for `requested` and `replayed` only. */
  cycleId: string | null;
  cycleNumber: number | null;
  outboxEventId: string | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingCyclePort {
  loadAutonomousSourcingRole: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingRolePortResult>;
  /**
   * Starts one manual cycle for a Role. Refused, with nothing written, when the
   * switch is off or paused, the Role or its Role Brain is not ready, a cycle or
   * a search run is active, the monthly cap would be passed, or the Role Brain
   * names no target company. An accepted request writes the cycle, its job run,
   * the outbox event, an audit row and an idempotency record in one transaction.
   */
  requestAutonomousSourcingCycle: (
    command: RequestAutonomousSourcingCycleCommand,
  ) => Promise<RequestAutonomousSourcingCycleResult>;
}

export async function loadAutonomousSourcingRole(
  port: Pick<AutonomousSourcingCyclePort, "loadAutonomousSourcingRole">,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingRole(actor, roleId);
}

export async function requestAutonomousSourcingCycle(
  port: Pick<AutonomousSourcingCyclePort, "requestAutonomousSourcingCycle">,
  command: RequestAutonomousSourcingCycleCommand,
) {
  return port.requestAutonomousSourcingCycle(command);
}

// ---------------------------------------------------------------------------
// Worker: the doors around the claim, the paid lookup and the cycle's end
// ---------------------------------------------------------------------------

export type AutonomousSourcingPendingLookup = Readonly<{
  targetCompanyId: string;
  /** The company text sent to the provider, at most 200 characters. */
  queryText: string;
}>;

export type ClaimAutonomousSourcingCyclePortResult =
  | Readonly<{
      outcome: "claimed";
      cycleId: string;
      roleId: string;
      companyId: string;
      claimToken: string;
      leaseExpiresAt: string;
      /** The companies of the pinned Role Brain version still to look up. */
      pendingLookups: readonly AutonomousSourcingPendingLookup[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" }>
  | Readonly<{ outcome: "not_found" }>;

export type BeginAutonomousSourcingTargetLookupCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  targetCompanyId: string;
  /** `query_refused` marks the company not found without a lookup. */
  skipReason: "query_refused" | null;
}>;

/** Outcomes that end the cycle's lookups with a stop reason. */
export type AutonomousSourcingLookupStopOutcome =
  "not_enabled" | "role_inactive" | "cycle_cap_reached" | "monthly_cap_reached";

export type BeginAutonomousSourcingTargetLookupPortResult =
  | Readonly<{ outcome: "admitted"; lookupId: string }>
  | Readonly<{
      outcome:
        | "skipped"
        | "already_dispatched"
        | "stale"
        | "not_found"
        | "invalid_request"
        | AutonomousSourcingLookupStopOutcome;
    }>;

export type AutonomousSourcingLookupRecordedOutcome =
  "resolved" | "unresolved" | "failed" | "ambiguous" | "not_sent";

export type RecordAutonomousSourcingTargetLookupCommand = Readonly<{
  lookupId: string;
  outcome: AutonomousSourcingLookupRecordedOutcome;
  /** Set for `resolved` only. */
  providerCompanyId: string | null;
  name: string | null;
  domain: string | null;
  costMicroUsd: number;
  /** False when `costMicroUsd` is the standard price or zero, not the provider's. */
  costReported: boolean;
  errorCode: SourcingRunSearchErrorCode | null;
}>;

export type RecordAutonomousSourcingTargetLookupPortResult = Readonly<{
  outcome:
    | "recorded"
    | "late_cost_recorded"
    | "unchanged"
    | "invalid_request"
    | "not_found";
}>;

export type ReleaseAutonomousSourcingCyclePortResult = Readonly<{
  outcome: "released" | "stale" | "invalid_state";
}>;

export type FinalizeAutonomousSourcingCyclePortResult =
  | Readonly<{
      outcome: "completed" | "replayed";
      targetsCount: number;
      resolvedCount: number;
      unresolvedCount: number;
      pendingCount: number;
    }>
  | Readonly<{ outcome: "stale" | "invalid_state" | "invalid_request" }>;

/** Provider refusals of the engine itself, which no later lookup can fix. */
export type AutonomousSourcingCycleFailureCode =
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled";

export type FailAutonomousSourcingCyclePortResult = Readonly<{
  outcome: "failed" | "stale" | "invalid_request";
}>;

export type DeadLetterAutonomousSourcingCyclePortResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

export interface AutonomousSourcingCycleWorkerPort {
  claimAutonomousSourcingCycle: (
    cycleId: string,
  ) => Promise<ClaimAutonomousSourcingCyclePortResult>;
  beginAutonomousSourcingTargetLookup: (
    command: BeginAutonomousSourcingTargetLookupCommand,
  ) => Promise<BeginAutonomousSourcingTargetLookupPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordAutonomousSourcingTargetLookup: (
    command: RecordAutonomousSourcingTargetLookupCommand,
  ) => Promise<RecordAutonomousSourcingTargetLookupPortResult>;
  releaseAutonomousSourcingCycle: (
    command: Readonly<{ cycleId: string; claimToken: string }>,
  ) => Promise<ReleaseAutonomousSourcingCyclePortResult>;
  finalizeAutonomousSourcingCycle: (
    command: Readonly<{
      cycleId: string;
      claimToken: string;
      stopReason: AutonomousSourcingStopReason | null;
    }>,
  ) => Promise<FinalizeAutonomousSourcingCyclePortResult>;
  failAutonomousSourcingCycle: (
    command: Readonly<{
      cycleId: string;
      claimToken: string;
      errorCode: AutonomousSourcingCycleFailureCode;
    }>,
  ) => Promise<FailAutonomousSourcingCyclePortResult>;
  deadLetterAutonomousSourcingCycle: (
    cycleId: string,
  ) => Promise<DeadLetterAutonomousSourcingCyclePortResult>;
}

// ---------------------------------------------------------------------------
// Worker: build the target list
// ---------------------------------------------------------------------------

export type AutonomousSourcingTargetStepDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingCycleWorkerPort,
    | "beginAutonomousSourcingTargetLookup"
    | "claimAutonomousSourcingCycle"
    | "failAutonomousSourcingCycle"
    | "recordAutonomousSourcingTargetLookup"
    | "releaseAutonomousSourcingCycle"
  >;
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

export type AutonomousSourcingTargetStepResult = Readonly<{
  /**
   * `targets_done`: every company the claim listed was handled, or a stop reason
   * ended the lookups. `targets_yielded`: the step ran out of time with
   * companies left, so the next step continues. `cycle_failed`: the provider
   * refused the engine itself and the cycle ended failed.
   */
  outcome:
    | "targets_done"
    | "targets_yielded"
    | "cycle_failed"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  failureCode: AutonomousSourcingCycleFailureCode | null;
  lookupsSent: number;
  resolved: number;
  unresolved: number;
  /** Companies this step left for a later step or cycle. */
  pending: number;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

const lookupResultCount = 5;
/** The provider's own deadline for one lookup. */
const lookupDeadlineMilliseconds = 30_000;
/** A step that cannot finish another lookup and its settlement stops here. */
const yieldMarginMilliseconds = 35_000;
const defaultBudgetMilliseconds = 200_000;
const maximumGateAttempts = 5;
const maximumGateWaitMilliseconds = 2_000;
const defaultCooldownMilliseconds = 5_000;
const maximumCooldownMilliseconds = 3_600_000;
const maximumCostMicroUsd = 1_000_000_000;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function stepResult(
  outcome: AutonomousSourcingTargetStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingTargetStepResult, "outcome">> = {},
): AutonomousSourcingTargetStepResult {
  return Object.freeze({
    failureCode: null,
    lookupsSent: 0,
    pending: 0,
    resolved: 0,
    retryAt: null,
    stopReason: null,
    unresolved: 0,
    ...fields,
    outcome,
  });
}

/** Waits for the shared gate for a few short intervals, or says it could not. */
async function admitThroughGate(
  dependencies: AutonomousSourcingTargetStepDependencies,
  now: () => Date,
  latestWaitEnd: Date,
): Promise<
  | Readonly<{ outcome: "admitted"; admissionId: string }>
  | Readonly<{ outcome: "busy" }>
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
      return Object.freeze({ outcome: "busy" as const });
    }
    await sleep(admission.retryAfterMs);
  }
}

/** The cost to record: the provider's, else the standard price when it may have charged. */
function chargedCost(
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
      candidates.push({
        domain: providerCompanyDomainOf(row.website),
        name: row.name,
        providerCompanyId: row.providerCompanyId,
      });
    }
  }
  return candidates;
}

const authenticationFailureCodes: ReadonlySet<SourcingRunSearchErrorCode> =
  new Set([
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
  ]);

function isCycleFailureCode(
  code: SourcingRunSearchErrorCode,
): code is AutonomousSourcingCycleFailureCode {
  return authenticationFailureCodes.has(code);
}

/**
 * Looks up the companies one claim lists, one provider call each, and ends with
 * the claim released so the next step claims cleanly. It never finalizes the
 * cycle. The claim token stays inside this step.
 *
 * A stop outcome (switch off, Role inactive, a cap, the provider rate-limiting
 * or unavailable) ends the lookups and leaves the remaining companies waiting
 * for a later cycle. A throw from the record door propagates: the lookup stays
 * dispatching, and the next claim after the lease settles it as interrupted.
 */
export async function runAutonomousSourcingTargetStep(
  dependencies: AutonomousSourcingTargetStepDependencies,
  command: Readonly<{ cycleId: string; correlationId: string }>,
): Promise<AutonomousSourcingTargetStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const { doors } = dependencies;

  const claim = await doors.claimAutonomousSourcingCycle(command.cycleId);
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  let lookupsSent = 0;
  let resolved = 0;
  let unresolved = 0;
  let handled = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let yielded = false;

  for (const pending of claim.pendingLookups) {
    if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
      yielded = true;
      break;
    }

    // Age and gender are checked in code and never sent to the provider.
    if (textMentionsProtectedAttribute(pending.queryText)) {
      const skipped = await doors.beginAutonomousSourcingTargetLookup({
        claimToken: claim.claimToken,
        cycleId: command.cycleId,
        skipReason: "query_refused",
        targetCompanyId: pending.targetCompanyId,
      });
      if (skipped.outcome === "stale") return stepResult("stale");
      handled += 1;
      if (skipped.outcome === "skipped") unresolved += 1;
      continue;
    }

    const admission = await admitThroughGate(
      dependencies,
      now,
      new Date(startedAt + budget - yieldMarginMilliseconds),
    );
    if (admission.outcome === "busy") {
      yielded = true;
      break;
    }
    if (admission.outcome === "unavailable") {
      stopReason = "provider_unavailable";
      break;
    }

    const begun = await doors.beginAutonomousSourcingTargetLookup({
      claimToken: claim.claimToken,
      cycleId: command.cycleId,
      skipReason: null,
      targetCompanyId: pending.targetCompanyId,
    });
    if (begun.outcome === "stale" || begun.outcome === "invalid_request") {
      return stepResult("stale");
    }
    if (
      begun.outcome === "not_enabled" ||
      begun.outcome === "role_inactive" ||
      begun.outcome === "cycle_cap_reached" ||
      begun.outcome === "monthly_cap_reached"
    ) {
      stopReason = begun.outcome;
      break;
    }
    if (begun.outcome !== "admitted") {
      handled += 1;
      continue;
    }

    const outcome = await dependencies.lookup.lookup(
      { numResults: lookupResultCount, query: pending.queryText },
      {
        correlationId: command.correlationId,
        deadline: new Date(now().getTime() + lookupDeadlineMilliseconds),
      },
    );
    lookupsSent += 1;
    handled += 1;

    let record: RecordAutonomousSourcingTargetLookupCommand;
    let failureCode: AutonomousSourcingCycleFailureCode | null = null;
    if (outcome.outcome === "accepted") {
      const cost = chargedCost(outcome.metadata.costMicroUsd, true);
      const candidates = lookupCandidates(outcome.value);
      const matched = matchMentionedCompany(pending.queryText, candidates);
      const company = matched === null ? undefined : candidates[matched];
      if (company === undefined) {
        unresolved += 1;
        record = {
          ...cost,
          domain: null,
          errorCode: null,
          lookupId: begun.lookupId,
          name: null,
          outcome: "unresolved",
          providerCompanyId: null,
        };
      } else {
        resolved += 1;
        record = {
          ...cost,
          domain: company.domain,
          errorCode: null,
          lookupId: begun.lookupId,
          name: company.name,
          outcome: "resolved",
          providerCompanyId: company.providerCompanyId,
        };
      }
    } else if (outcome.outcome === "ambiguous") {
      unresolved += 1;
      record = {
        ...chargedCost(outcome.metadata.costMicroUsd, true),
        domain: null,
        errorCode: outcome.errorCode,
        lookupId: begun.lookupId,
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
        isCycleFailureCode(code);
      if (!neverSent) unresolved += 1;
      record = {
        ...chargedCost(outcome.metadata.costMicroUsd, false),
        domain: null,
        errorCode: code,
        lookupId: begun.lookupId,
        name: null,
        outcome: neverSent ? "not_sent" : "failed",
        providerCompanyId: null,
      };
      if (code === "provider_rate_limited") {
        await dependencies.admission.recordExaCompanyLookupCooldown({
          admissionId: admission.admissionId,
          retryAfterMs: Math.min(
            Math.max(
              0,
              Math.round(
                outcome.metadata.retryAfterMs ?? defaultCooldownMilliseconds,
              ),
            ),
            maximumCooldownMilliseconds,
          ),
        });
        stopReason = "provider_rate_limited";
      } else if (isCycleFailureCode(code)) {
        failureCode = code;
      } else if (
        code === "provider_not_configured" ||
        code === "provider_unavailable" ||
        code === "provider_timeout"
      ) {
        stopReason = "provider_unavailable";
      }
    }

    const recorded = await doors.recordAutonomousSourcingTargetLookup(record);
    if (
      recorded.outcome === "invalid_request" ||
      recorded.outcome === "not_found"
    ) {
      // The provider was paid and the answer cannot be kept, so retrying the
      // step must not look the company up again: the lookup stays dispatching.
      throw new Error("autonomous_sourcing_lookup_record_refused");
    }

    if (failureCode !== null) {
      const failed = await doors.failAutonomousSourcingCycle({
        claimToken: claim.claimToken,
        cycleId: command.cycleId,
        errorCode: failureCode,
      });
      if (failed.outcome !== "failed") return stepResult("stale");
      return stepResult("cycle_failed", {
        failureCode,
        lookupsSent,
        pending: claim.pendingLookups.length - handled,
        resolved,
        unresolved,
      });
    }
    if (stopReason !== null) break;
  }

  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (released.outcome !== "released") return stepResult("stale");

  const remaining = claim.pendingLookups.length - handled;
  return stepResult(
    yielded && remaining > 0 && stopReason === null
      ? "targets_yielded"
      : "targets_done",
    { lookupsSent, pending: remaining, resolved, stopReason, unresolved },
  );
}

export type FinalizeAutonomousSourcingCycleStepResult =
  | Readonly<{
      outcome: "completed" | "replayed";
      targetsCount: number;
      resolvedCount: number;
      unresolvedCount: number;
      pendingCount: number;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Ends the cycle after its target list is built: claim, then finalize inside one
 * step so the claim token never leaves it. A claim that finds the cycle already
 * ended is `stale`, which is how a retry of a step whose result was lost ends.
 */
export async function finalizeAutonomousSourcingCycleStep(
  doors: Pick<
    AutonomousSourcingCycleWorkerPort,
    "claimAutonomousSourcingCycle" | "finalizeAutonomousSourcingCycle"
  >,
  command: Readonly<{
    cycleId: string;
    stopReason: AutonomousSourcingStopReason | null;
  }>,
): Promise<FinalizeAutonomousSourcingCycleStepResult> {
  const claim = await doors.claimAutonomousSourcingCycle(command.cycleId);
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ outcome: claim.outcome });
  }
  const finalized = await doors.finalizeAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
    stopReason: command.stopReason,
  });
  if (finalized.outcome === "completed" || finalized.outcome === "replayed") {
    return finalized;
  }
  if (finalized.outcome === "stale") {
    return Object.freeze({ outcome: "stale" as const });
  }
  // The claim settled every unfinished lookup, so no state or request can refuse.
  throw new Error("autonomous_sourcing_cycle_finalize_refused");
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`:
 * guessing at a record id would dead-letter somebody else's cycle.
 */
export async function deadLetterAutonomousSourcingCycle(
  doors: Pick<
    AutonomousSourcingCycleWorkerPort,
    "deadLetterAutonomousSourcingCycle"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousSourcingCyclePortResult> {
  const original =
    autonomousSourcingCycleRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousSourcingCycle(original.data.recordId);
}
