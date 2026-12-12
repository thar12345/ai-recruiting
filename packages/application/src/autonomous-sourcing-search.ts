/**
 * PRO-634. The search stage of an autonomous sourcing cycle: one capped Exa
 * people search for each company that has a persona. Exa has no idempotency key,
 * so the order around the one paid call is fixed: persist the intent (the stage
 * claim saves each search as planned, and the dispatch door marks it dispatched),
 * make exactly one call, then persist what it returned and settle the search in
 * one door. A crash between the dispatch and the settlement leaves the search
 * dispatched, and the next claim settles it as uncertain and charged instead of
 * sending it again. The generic provider-effect runner is not used because Exa
 * offers nothing to make a retry safe.
 *
 * A step carries counts and codes only: a company's text and a persona are
 * reloaded from PostgreSQL inside the claim, and no profile leaves the step.
 */

import type { AutonomousSourcingStoredPersona } from "@provena/domain";

import type {
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingStopReason,
} from "./autonomous-sourcing-cycle.ts";
import {
  compileAutonomousSourcingSearchQuery,
  matchAutonomousSourcingProfileToPersona,
} from "./autonomous-sourcing-search-query.ts";
import { normalizeExaSearchRows } from "./sourcing-run-normalizer.ts";
import {
  exaRequestsPerSecond,
  type SourcingExaRunScanStore,
} from "./sourcing-run-scan-exa.ts";
import type {
  ExaSourcingRunSearchPort,
  SourcingRunSearchErrorCode,
} from "./sourcing-run-search-port.ts";

// ---------------------------------------------------------------------------
// Worker doors
// ---------------------------------------------------------------------------

/** One planned search with the company and persona it runs. */
export type AutonomousSourcingPendingSearch = Readonly<{
  searchId: string;
  targetCompanyId: string;
  providerCompanyId: string;
  companyName: string;
  companyDomain: string | null;
  personaVersionId: string;
  persona: AutonomousSourcingStoredPersona;
  /** What the search asks for: the policy's profiles per company, at most 100. */
  numResults: number;
}>;

export type ClaimAutonomousSourcingSearchStagePortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      /** The planned searches still to run, in persona order. */
      pending: readonly AutonomousSourcingPendingSearch[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_state" }>;

/** Outcomes that end the cycle's searches with a stop reason. */
export type AutonomousSourcingSearchStopOutcome =
  "not_enabled" | "role_inactive" | "cycle_cap_reached" | "monthly_cap_reached";

export type ClaimAutonomousSourcingSearchCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  searchId: string;
  /** `query_refused` marks the search not sent without a check. */
  skipReason: "query_refused" | null;
}>;

export type ClaimAutonomousSourcingSearchPortResult =
  | Readonly<{
      outcome: "claimed";
      numResults: number;
      reserveMicroUsd: number;
    }>
  | Readonly<{
      outcome:
        | "skipped"
        | "waiting"
        | "already_settled"
        | "stale"
        | "not_found"
        | "invalid_request"
        | AutonomousSourcingSearchStopOutcome;
    }>;

export type MarkAutonomousSourcingSearchDispatchedCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  searchId: string;
  queryText: string;
  numResults: number;
}>;

export type MarkAutonomousSourcingSearchDispatchedPortResult = Readonly<{
  outcome:
    | "dispatched"
    | "waiting"
    | "already_settled"
    | "stale"
    | "not_found"
    | "invalid_request"
    | AutonomousSourcingSearchStopOutcome;
}>;

/** What the persona check dropped, by reason, before storage. */
export type AutonomousSourcingFilterCounts = Readonly<{
  quarantined: number;
  employer: number;
  title: number;
  location: number;
  experience: number;
  tenure: number;
}>;

export type PersistAutonomousSourcingResultsCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  searchId: string;
  providerConnectionId: string;
  /** The profiles that fit the persona, as the Exa normalizer wrote them. */
  rows: readonly Readonly<Record<string, unknown>>[];
  /** Null when the provider reported none: the door charges the reserve. */
  costMicroUsd: number | null;
  costReported: boolean;
  returnedCount: number;
  filterCounts: AutonomousSourcingFilterCounts;
}>;

export type PersistAutonomousSourcingResultsPortResult =
  | Readonly<{
      outcome: "persisted" | "replayed";
      persistedCount: number;
      suppressedCount: number;
      pipelineCount: number;
      duplicateCount: number;
      identityConflictCount: number;
      redactedProfileCount: number;
    }>
  | Readonly<{
      outcome:
        | "stale"
        | "lease_expired"
        | "connection_unavailable"
        | "invalid_request"
        | "not_found";
    }>;

export type AutonomousSourcingSearchSettleOutcome =
  "failed" | "ambiguous" | "not_sent";

/** Why a dispatched search ended without storing people. */
export type AutonomousSourcingSearchSettleReason =
  | SourcingRunSearchErrorCode
  | "search_outcome_unknown"
  | "results_not_stored"
  | "configuration_unavailable";

export type SettleAutonomousSourcingSearchCommand = Readonly<{
  searchId: string;
  outcome: AutonomousSourcingSearchSettleOutcome;
  /** Null when the provider reported none. */
  costMicroUsd: number | null;
  costReported: boolean;
  failureReason: AutonomousSourcingSearchSettleReason;
}>;

export type SettleAutonomousSourcingSearchPortResult = Readonly<{
  outcome:
    | "settled"
    | "late_cost_recorded"
    | "unchanged"
    | "invalid_request"
    | "not_found";
}>;

export interface AutonomousSourcingSearchWorkerPort {
  claimAutonomousSourcingSearchStage: (
    cycleId: string,
  ) => Promise<ClaimAutonomousSourcingSearchStagePortResult>;
  claimAutonomousSourcingSearch: (
    command: ClaimAutonomousSourcingSearchCommand,
  ) => Promise<ClaimAutonomousSourcingSearchPortResult>;
  markAutonomousSourcingSearchDispatched: (
    command: MarkAutonomousSourcingSearchDispatchedCommand,
  ) => Promise<MarkAutonomousSourcingSearchDispatchedPortResult>;
  persistAutonomousSourcingResults: (
    command: PersistAutonomousSourcingResultsCommand,
  ) => Promise<PersistAutonomousSourcingResultsPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  settleAutonomousSourcingSearch: (
    command: SettleAutonomousSourcingSearchCommand,
  ) => Promise<SettleAutonomousSourcingSearchPortResult>;
}

// ---------------------------------------------------------------------------
// Worker: run the searches
// ---------------------------------------------------------------------------

export type AutonomousSourcingSearchStepDependencies = Readonly<{
  doors: AutonomousSourcingSearchWorkerPort &
    Pick<AutonomousSourcingCycleWorkerPort, "releaseAutonomousSourcingCycle">;
  search: ExaSourcingRunSearchPort;
  gate: Pick<
    SourcingExaRunScanStore,
    | "admitExaRequest"
    | "ensureGlobalProviderConnectionId"
    | "recordExaRateCooldown"
  >;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

export type AutonomousSourcingSearchStepResult = Readonly<{
  /**
   * `searches_done`: every planned search was handled, or a stop reason ended
   * the stage. `searches_yielded`: the step ran out of time or the shared gate
   * asked for a longer wait, so a later step continues. `searches_waiting`: a
   * normal sourcing search is active on the Role, so the engine waits.
   */
  outcome:
    | "searches_done"
    | "searches_yielded"
    | "searches_waiting"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  /** Provider calls this step made. */
  searched: number;
  /** People this step stored as results. */
  stored: number;
  /** Returned people the do-not-contact list covered: a number and nothing else. */
  suppressed: number;
  /** Searches this step left for a later step or cycle. */
  pending: number;
  /** When a busy lease ends, or when the shared gate next admits a search. */
  retryAt: string | null;
}>;

const searchDeadlineMilliseconds = 30_000;
/** A step that cannot finish another search and its settlement stops here. */
const yieldMarginMilliseconds = 45_000;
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
  outcome: AutonomousSourcingSearchStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingSearchStepResult, "outcome">> = {},
): AutonomousSourcingSearchStepResult {
  return Object.freeze({
    pending: 0,
    retryAt: null,
    searched: 0,
    stopReason: null,
    stored: 0,
    suppressed: 0,
    ...fields,
    outcome,
  });
}

const stopOutcomes: ReadonlySet<string> = new Set<string>([
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
]);

function isStopOutcome(
  outcome: string,
): outcome is AutonomousSourcingSearchStopOutcome {
  return stopOutcomes.has(outcome);
}

/** Provider refusals of the engine itself: no later search this cycle can succeed. */
const unavailableCodes: ReadonlySet<SourcingRunSearchErrorCode> = new Set([
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
]);

/** The cost to record: the provider's, else none so the door charges the reserve. */
export function reportedCost(
  reported: number | null,
): Readonly<{ costMicroUsd: number | null; costReported: boolean }> {
  if (reported !== null && Number.isFinite(reported) && reported >= 0) {
    return Object.freeze({
      costMicroUsd: Math.min(Math.round(reported), maximumCostMicroUsd),
      costReported: true,
    });
  }
  return Object.freeze({ costMicroUsd: null, costReported: false });
}

export type GateAdmission =
  | Readonly<{ outcome: "admitted" }>
  | Readonly<{ outcome: "yield"; retryAt: Date }>
  | Readonly<{ outcome: "unavailable" }>;

/** Waits for the shared gate for a few short intervals, or says when to come back. */
export async function admitThroughGate(
  dependencies: Pick<
    AutonomousSourcingSearchStepDependencies,
    "gate" | "sleep"
  >,
  searchId: string,
  now: () => Date,
  latestWaitEnd: Date,
): Promise<GateAdmission> {
  const sleep = dependencies.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt += 1) {
    const admission = await dependencies.gate.admitExaRequest({
      admissionId: searchId,
      consume: true,
      endpoint: "search",
      queriesPerSecond: exaRequestsPerSecond,
    });
    if (admission.outcome === "admitted") {
      return Object.freeze({ outcome: "admitted" as const });
    }
    if (admission.outcome === "unavailable") {
      return Object.freeze({ outcome: "unavailable" as const });
    }
    const eligibleAt =
      admission.outcome === "waiting"
        ? admission.nextEligibleAt
        : new Date(now().getTime() + 1_000);
    const delay = Math.max(0, eligibleAt.getTime() - now().getTime());
    if (
      attempt >= maximumGateAttempts ||
      delay > maximumGateWaitMilliseconds ||
      now().getTime() + delay > latestWaitEnd.getTime()
    ) {
      return Object.freeze({ outcome: "yield" as const, retryAt: eligibleAt });
    }
    await sleep(delay);
  }
}

/**
 * Runs the searches one claim lists, one provider call each, and ends with the
 * claim released so the next step claims cleanly. It never finalizes the cycle.
 * The claim token stays inside this step.
 *
 * A search whose query mentions age or gender is never sent. A stop outcome
 * (switch off, Role inactive, a cap, the provider rate-limiting or refusing the
 * engine) ends the stage and leaves the rest planned; a normal search active on
 * the Role makes the step release and report waiting. A call that throws is
 * settled uncertain and charged, and the other searches go on. A throw from the
 * persist or settle door propagates: the search stays dispatched, and the next
 * claim after the lease settles it as interrupted instead of sending it again.
 */
export async function runAutonomousSourcingSearchStep(
  dependencies: AutonomousSourcingSearchStepDependencies,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingSearchStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const { doors } = dependencies;
  const { cycleId } = command;

  const claim = await doors.claimAutonomousSourcingSearchStage(cycleId);
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  // A cycle whose personas were never planned has no search to run.
  if (claim.outcome === "invalid_state") return stepResult("searches_done");
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  let searched = 0;
  let stored = 0;
  let suppressed = 0;
  let handled = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let yielded = false;
  let waiting = false;
  let retryAt: string | null = null;
  let connectionId: string | null | undefined;
  const asOf = now();

  const release = async (): Promise<boolean> => {
    const released = await doors.releaseAutonomousSourcingCycle({
      claimToken: claim.claimToken,
      cycleId,
    });
    return released.outcome === "released";
  };

  for (const pending of claim.pending) {
    if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
      yielded = true;
      break;
    }

    // Age and gender are checked in code and never sent to the provider.
    const compiled = compileAutonomousSourcingSearchQuery({
      companyDomain: pending.companyDomain,
      companyName: pending.companyName,
      persona: pending.persona,
    });
    if (compiled.outcome === "refused") {
      const skipped = await doors.claimAutonomousSourcingSearch({
        claimToken: claim.claimToken,
        cycleId,
        searchId: pending.searchId,
        skipReason: "query_refused",
      });
      if (skipped.outcome === "stale" || skipped.outcome === "not_found") {
        return stepResult("stale");
      }
      handled += 1;
      continue;
    }

    const claimed = await doors.claimAutonomousSourcingSearch({
      claimToken: claim.claimToken,
      cycleId,
      searchId: pending.searchId,
      skipReason: null,
    });
    if (claimed.outcome === "waiting") {
      waiting = true;
      break;
    }
    if (isStopOutcome(claimed.outcome)) {
      stopReason = claimed.outcome;
      break;
    }
    if (claimed.outcome === "already_settled") {
      handled += 1;
      continue;
    }
    if (claimed.outcome !== "claimed") return stepResult("stale");

    if (connectionId === undefined) {
      connectionId =
        await dependencies.gate.ensureGlobalProviderConnectionId("exa");
    }
    if (connectionId === null) {
      stopReason = "provider_unavailable";
      break;
    }

    const admission = await admitThroughGate(
      dependencies,
      pending.searchId,
      now,
      new Date(startedAt + budget - yieldMarginMilliseconds),
    );
    if (admission.outcome === "yield") {
      yielded = true;
      retryAt = admission.retryAt.toISOString();
      break;
    }
    if (admission.outcome === "unavailable") {
      stopReason = "provider_unavailable";
      break;
    }

    const marked = await doors.markAutonomousSourcingSearchDispatched({
      claimToken: claim.claimToken,
      cycleId,
      numResults: claimed.numResults,
      queryText: compiled.query,
      searchId: pending.searchId,
    });
    if (marked.outcome === "waiting") {
      waiting = true;
      break;
    }
    if (isStopOutcome(marked.outcome)) {
      stopReason = marked.outcome;
      break;
    }
    if (marked.outcome === "already_settled") {
      handled += 1;
      continue;
    }
    if (marked.outcome !== "dispatched") return stepResult("stale");

    let outcome;
    try {
      outcome = await dependencies.search.search(
        { numResults: claimed.numResults, query: compiled.query },
        {
          correlationId: cycleId,
          deadline: new Date(now().getTime() + searchDeadlineMilliseconds),
        },
      );
    } catch {
      outcome = null;
    }
    searched += 1;
    handled += 1;

    if (outcome === null || outcome.outcome === "ambiguous") {
      await doors.settleAutonomousSourcingSearch({
        ...reportedCost(
          outcome === null ? null : outcome.metadata.costMicroUsd,
        ),
        failureReason: "search_outcome_unknown",
        outcome: "ambiguous",
        searchId: pending.searchId,
      });
      continue;
    }

    if (outcome.outcome === "failed") {
      const code = outcome.errorCode;
      if (code === "provider_rate_limited") {
        await dependencies.gate.recordExaRateCooldown({
          admissionId: pending.searchId,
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
        await doors.settleAutonomousSourcingSearch({
          costMicroUsd: null,
          costReported: false,
          failureReason: code,
          outcome: "not_sent",
          searchId: pending.searchId,
        });
        stopReason = "provider_rate_limited";
        break;
      }
      const refused = unavailableCodes.has(code);
      await doors.settleAutonomousSourcingSearch({
        ...reportedCost(outcome.metadata.costMicroUsd),
        failureReason: code,
        // A refusal before any request was made costs nothing and was never sent.
        outcome: refused && !outcome.dispatched ? "not_sent" : "failed",
        searchId: pending.searchId,
      });
      if (refused) {
        stopReason = "provider_unavailable";
        break;
      }
      continue;
    }

    // Accepted: normalize, check each profile against the persona, store the rest.
    const cost = reportedCost(outcome.metadata.costMicroUsd);
    const normalized = await normalizeExaSearchRows(outcome.value);
    const counts = {
      employer: 0,
      experience: 0,
      location: 0,
      quarantined: normalized.quarantinedCount,
      tenure: 0,
      title: 0,
    };
    const survivors: (typeof normalized.accepted)[number][] = [];
    for (const row of normalized.accepted) {
      const verdict = matchAutonomousSourcingProfileToPersona(
        row.profileJson,
        pending.persona,
        asOf,
      );
      if (verdict.matched) survivors.push(row);
      else counts[verdict.reason] += 1;
    }
    const persisted = await doors.persistAutonomousSourcingResults({
      claimToken: claim.claimToken,
      costMicroUsd: cost.costMicroUsd,
      costReported: cost.costReported,
      cycleId,
      filterCounts: counts,
      providerConnectionId: connectionId,
      returnedCount: outcome.value.length,
      rows: survivors.slice(0, claimed.numResults),
      searchId: pending.searchId,
    });
    if (persisted.outcome === "persisted" || persisted.outcome === "replayed") {
      stored += persisted.persistedCount;
      suppressed += persisted.suppressedCount;
      continue;
    }

    // The call was paid and its people were not kept: settle it so the search is
    // never sent again, then end the step the way the failure asks.
    await doors.settleAutonomousSourcingSearch({
      ...cost,
      failureReason:
        persisted.outcome === "connection_unavailable"
          ? "configuration_unavailable"
          : "results_not_stored",
      outcome: "failed",
      searchId: pending.searchId,
    });
    if (persisted.outcome === "connection_unavailable") {
      stopReason = "provider_unavailable";
      break;
    }
    if (
      persisted.outcome === "stale" ||
      persisted.outcome === "lease_expired"
    ) {
      return stepResult("busy", { searched, stored, suppressed });
    }
    throw new Error("autonomous_sourcing_search_persist_refused");
  }

  if (!(await release())) return stepResult("stale");

  const remaining = claim.pending.length - handled;
  if (waiting) {
    return stepResult("searches_waiting", {
      pending: remaining,
      searched,
      stored,
      suppressed,
    });
  }
  return stepResult(
    yielded && remaining > 0 && stopReason === null
      ? "searches_yielded"
      : "searches_done",
    { pending: remaining, retryAt, searched, stopReason, stored, suppressed },
  );
}
