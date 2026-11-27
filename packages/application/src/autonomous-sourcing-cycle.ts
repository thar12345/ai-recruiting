/**
 * PRO-632. One autonomous sourcing cycle, as far as its target list: the web side
 * asks for a cycle and reads the Role's page, and the worker side turns the
 * target companies of the Role's approved Role Brain into an identified list.
 * Each company is looked up once in Exa, through the one confirmation step a
 * Member's added company shares (`confirmAutonomousSourcingTargetCompany`). The
 * provider has no idempotency key, so the order around the one paid call is
 * fixed: persist the intent (the begin door), call, persist what it cost and
 * returned (the record door). A crash between the two leaves the intent behind,
 * and the next claim settles it as interrupted instead of sending the company
 * again.
 */

import { autonomousSourcingCycleRequestedEnvelopeSchema } from "@provena/contracts";
import type { AutonomousSourcingTargetStatusReason as DomainAutonomousSourcingTargetStatusReason } from "@provena/domain";

import {
  confirmAutonomousSourcingTargetCompany,
  keepConfirmedCompanyFacts,
  targetLookupFields,
  type AutonomousSourcingLookupRecordedOutcome,
  type AutonomousSourcingProviderRefusalCode,
  type AutonomousSourcingStageFactsPort,
} from "./autonomous-sourcing-company-confirmation.ts";
import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import type { SourcingCompanyLookupPort } from "./sourcing-company-lookup-port.ts";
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
  | "client_stage_unknown"
  | "seniority_band_missing"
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
  DomainAutonomousSourcingTargetStatusReason;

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
  /** What the Role's cycles and Member company checks cost this UTC month. */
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
  | "too_few_decisions"
  | "waiting_for_learning"
  | AutonomousSourcingStartBlocker;

export type RequestAutonomousSourcingCycleResult = Readonly<{
  outcome: RequestAutonomousSourcingCycleOutcome;
  /** Set for `requested` and `replayed` only. */
  cycleId: string | null;
  cycleNumber: number | null;
  outboxEventId: string | null;
  wasReplayed: boolean;
  /**
   * The current decisions made since the Role's newest cycle began, when the
   * request got far enough to count them; null before the first cycle since the
   * switch, and for a repeat of a finished request.
   */
  decisionsSinceCycle: number | null;
  /** The decisions a Member needs to start a cycle sooner. Null when the request never read it. */
  decisionBatchMin: number | null;
}>;

export interface AutonomousSourcingCyclePort {
  loadAutonomousSourcingRole: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingRolePortResult>;
  /**
   * Starts one manual cycle for a Role. Refused, with nothing written, when the
   * switch is off or paused, the Role or its Role Brain is not ready, a cycle or
   * a search run is active, the monthly cap would be passed, the Role Brain
   * names no target company, fewer decisions were made since the last cycle than
   * a batch (not before the first cycle since the switch), or a learning run is
   * in flight. An accepted request writes the cycle, its job run, the outbox
   * event, an audit row and an idempotency record in one transaction.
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
  AutonomousSourcingProviderRefusalCode;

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
  /** Keeps the size and funding the matched company's Exa answer carried. */
  stage: AutonomousSourcingStageFactsPort;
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

/** A step that cannot finish another lookup and its settlement stops here. */
const yieldMarginMilliseconds = 35_000;
const defaultBudgetMilliseconds = 200_000;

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

    const confirmed = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      {
        begin: async (skipReason) => {
          const begun = await doors.beginAutonomousSourcingTargetLookup({
            claimToken: claim.claimToken,
            cycleId: command.cycleId,
            skipReason,
            targetCompanyId: pending.targetCompanyId,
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
      const skipped = confirmed.refusal;
      if (skipped.outcome === "stale") return stepResult("stale");
      handled += 1;
      if (skipped.outcome === "skipped") unresolved += 1;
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
      const begun = confirmed.refusal;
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
      handled += 1;
      continue;
    }

    lookupsSent += 1;
    handled += 1;
    if (confirmed.record.outcome === "resolved") resolved += 1;
    else if (confirmed.record.outcome !== "not_sent") unresolved += 1;
    const failureCode: AutonomousSourcingCycleFailureCode | null =
      confirmed.providerRefusal;
    if (confirmed.rateLimited) stopReason = "provider_rate_limited";
    else if (confirmed.providerUnavailable) stopReason = "provider_unavailable";

    const recorded = await doors.recordAutonomousSourcingTargetLookup({
      ...targetLookupFields(confirmed.record),
      lookupId: confirmed.lookupId,
    });
    if (
      recorded.outcome === "invalid_request" ||
      recorded.outcome === "not_found"
    ) {
      // The provider was paid and the answer cannot be kept, so retrying the
      // step must not look the company up again: the lookup stays dispatching.
      throw new Error("autonomous_sourcing_lookup_record_refused");
    }
    await keepConfirmedCompanyFacts(dependencies.stage, confirmed.record);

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
