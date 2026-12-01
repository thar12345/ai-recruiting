import type {
  AutonomousSourcingPersonaSearchClaimOutcome,
  AutonomousSourcingPersonaSearchDispatchOutcome,
  AutonomousSourcingPersonaSearchFilterCountKey,
  AutonomousSourcingPersonaSearchPersistOutcome,
  AutonomousSourcingPersonaSearchScope,
  AutonomousSourcingPersonaSearchSettleOutcome,
} from "@provena/domain";

import type { AutonomousSourcingStopReason } from "../autonomous-sourcing-cycle.ts";
import {
  admitThroughGate,
  reportedCost,
} from "../autonomous-sourcing-search.ts";
import { normalizeExaSearchRows } from "../sourcing-run-normalizer.ts";
import { type SourcingExaRunScanStore } from "../sourcing-run-scan-exa.ts";
import type {
  ExaSourcingRunSearchPort,
  SourcingRunSearchErrorCode,
} from "../sourcing-run-search-port.ts";
import {
  autonomousSourcingRolePersonaMatchCounts,
  matchAutonomousSourcingProfileToRolePersona,
  type AutonomousSourcingRolePersonaMatchCriteria,
} from "./role-persona-match.ts";

/**
 * Running a role_personas cycle's planned searches. Exa has no idempotency key, so the order around
 * its one paid call is fixed: the plan saved each search before any spend, the dispatch door marks
 * one dispatched (with a claim token and a lease that only that call holds) immediately before
 * the single call, and one door then stores what came back and settles the search. A lost or thrown
 * call is settled ambiguous and charged its reserve, and a search is never sent twice. Every
 * returned profile is checked in code against the persona version that asked for it before it
 * reaches the store.
 *
 * A step carries counts and codes only: the query text, the criteria and every profile are read
 * from PostgreSQL or from the provider inside the step and never leave it, and the claim token
 * stays here.
 */

/** What a claimed search asks for and the persona criteria its profiles are checked against. */
export type AutonomousSourcingClaimedPersonaSearch = Readonly<{
  searchId: string;
  scope: AutonomousSourcingPersonaSearchScope;
  /** The source company a company search is about; null for a market search. */
  targetCompanyId: string | null;
  /** The stored text, sent exactly as it is. */
  queryText: string;
  numResults: number;
  reserveMicroUsd: number;
  criteria: Omit<
    AutonomousSourcingRolePersonaMatchCriteria,
    "scope" | "searchedTargetCompanyId"
  >;
}>;

export type ClaimAutonomousSourcingPersonaSearchResult =
  | Readonly<{
      outcome: "claimed";
      search: AutonomousSourcingClaimedPersonaSearch;
    }>
  | Readonly<{
      outcome: Exclude<AutonomousSourcingPersonaSearchClaimOutcome, "claimed">;
    }>;

export type MarkAutonomousSourcingPersonaSearchDispatchedCommand = Readonly<{
  searchId: string;
  queryText: string;
}>;

export type MarkAutonomousSourcingPersonaSearchDispatchedResult =
  | Readonly<{
      outcome: "dispatched";
      claimToken: string;
      leaseExpiresAt: string;
      numResults: number;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaSearchDispatchOutcome,
        "dispatched"
      >;
    }>;

/** The counts the code check settled before storage: unreadable rows and each failing reason. */
export type AutonomousSourcingPersonaSearchFilterCounts = Readonly<
  Record<AutonomousSourcingPersonaSearchFilterCountKey, number>
>;

export type PersistAutonomousSourcingPersonaResultsCommand = Readonly<{
  searchId: string;
  claimToken: string;
  providerConnectionId: string;
  /** The profiles that fit the persona, as the Exa normalizer wrote them, each with its target company. */
  rows: readonly Readonly<
    Record<string, unknown> & { matchedTargetCompanyId: string | null }
  >[];
  /** Null when the provider reported none: the door charges the reserve. */
  costMicroUsd: number | null;
  costReported: boolean;
  returnedCount: number;
  filterCounts: AutonomousSourcingPersonaSearchFilterCounts;
}>;

export type PersistAutonomousSourcingPersonaResultsResult =
  | Readonly<{
      outcome: Extract<
        AutonomousSourcingPersonaSearchPersistOutcome,
        "persisted" | "replayed"
      >;
      persistedCount: number;
      suppressedCount: number;
      pipelineCount: number;
      duplicateCount: number;
      identityConflictCount: number;
      redactedProfileCount: number;
      excludedEmployerCount: number;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaSearchPersistOutcome,
        "persisted" | "replayed"
      >;
    }>;

/** Why a dispatched search ended without storing people. */
export type AutonomousSourcingPersonaSearchSettleReason =
  | SourcingRunSearchErrorCode
  | "search_outcome_unknown"
  | "results_not_stored"
  | "configuration_unavailable";

export type SettleAutonomousSourcingPersonaSearchCommand = Readonly<{
  searchId: string;
  outcome: "failed" | "ambiguous";
  /** Null when the provider reported none. */
  costMicroUsd: number | null;
  costReported: boolean;
  failureReason: AutonomousSourcingPersonaSearchSettleReason;
}>;

export type SettleAutonomousSourcingPersonaSearchResult = Readonly<{
  outcome: AutonomousSourcingPersonaSearchSettleOutcome;
}>;

export interface AutonomousSourcingPersonaSearchWorkerPort {
  claimAutonomousSourcingPersonaSearch: (
    cycleId: string,
  ) => Promise<ClaimAutonomousSourcingPersonaSearchResult>;
  markAutonomousSourcingPersonaSearchDispatched: (
    command: MarkAutonomousSourcingPersonaSearchDispatchedCommand,
  ) => Promise<MarkAutonomousSourcingPersonaSearchDispatchedResult>;
  persistAutonomousSourcingPersonaResults: (
    command: PersistAutonomousSourcingPersonaResultsCommand,
  ) => Promise<PersistAutonomousSourcingPersonaResultsResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  settleAutonomousSourcingPersonaSearch: (
    command: SettleAutonomousSourcingPersonaSearchCommand,
  ) => Promise<SettleAutonomousSourcingPersonaSearchResult>;
}

export type AutonomousSourcingPersonaSearchStepDependencies = Readonly<{
  doors: AutonomousSourcingPersonaSearchWorkerPort;
  search: ExaSourcingRunSearchPort;
  gate: Pick<
    SourcingExaRunScanStore,
    | "admitExaRequest"
    | "ensureGlobalProviderConnectionId"
    | "recordExaRateCooldown"
  >;
  /** The worker's gate for the role_personas mode: off, the step stops before it asks any door. */
  rolePersonasEnabled: boolean;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

export type AutonomousSourcingPersonaSearchStepResult = Readonly<{
  /**
   * `searches_done`: every planned search was handled, or a stop reason ended the round's searches.
   * `searches_yielded`: the step ran out of time or the shared gate asked for a longer wait, so a
   * later step continues. `searches_waiting`: a normal sourcing search is active on the Role, so the
   * engine waits. `stale` and `not_found`: the cycle is not one this step can run.
   */
  outcome:
    | "searches_done"
    | "searches_yielded"
    | "searches_waiting"
    | "stale"
    | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  /** Provider calls this step made. */
  searched: number;
  /** People this step stored as results. */
  stored: number;
  /** Returned people the do-not-contact list covered: a number and nothing else. */
  suppressed: number;
  /** People already found for the Role by an earlier search. */
  duplicates: number;
  /** When the shared gate next admits a search. */
  retryAt: string | null;
}>;

const searchDeadlineMilliseconds = 30_000;
/** A step that cannot finish another search and its settlement stops here. */
const yieldMarginMilliseconds = 45_000;
const defaultBudgetMilliseconds = 200_000;
const defaultCooldownMilliseconds = 5_000;
const maximumCooldownMilliseconds = 3_600_000;
/** A plan holds at most this many searches, so a step cannot loop past them. */
const maximumSearchesPerStep = 5_000;

const stopOutcomes: ReadonlySet<string> = new Set<string>([
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
]);

type StopOutcome =
  "not_enabled" | "role_inactive" | "cycle_cap_reached" | "monthly_cap_reached";

function isStopOutcome(outcome: string): outcome is StopOutcome {
  return stopOutcomes.has(outcome);
}

/** Provider refusals of the engine itself: no later search this cycle can succeed. */
const unavailableCodes: ReadonlySet<SourcingRunSearchErrorCode> = new Set([
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
]);

function stepResult(
  outcome: AutonomousSourcingPersonaSearchStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingPersonaSearchStepResult, "outcome">
  > = {},
): AutonomousSourcingPersonaSearchStepResult {
  return Object.freeze({
    duplicates: 0,
    retryAt: null,
    searched: 0,
    stopReason: null,
    stored: 0,
    suppressed: 0,
    ...fields,
    outcome,
  });
}

/**
 * Runs the planned searches of a cycle in plan order, one provider call each, until the doors say
 * there are none left, a stop reason ends them, the Role must wait for a normal search, or the
 * budget is spent. A search whose persona or company stopped being searchable is settled by the
 * doors and passed over. A call that throws or answers ambiguous is settled and charged, and the
 * other searches go on; one failed search never fails the round. A throw from the persist or
 * settle door propagates: the search stays dispatched and the next claim after its lease settles
 * it as interrupted instead of sending it again.
 */
export async function runAutonomousSourcingPersonaSearchStep(
  dependencies: AutonomousSourcingPersonaSearchStepDependencies,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingPersonaSearchStepResult> {
  if (!dependencies.rolePersonasEnabled) {
    return stepResult("searches_done", { stopReason: "not_enabled" });
  }
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const asOf = now();
  const { doors } = dependencies;
  const { cycleId } = command;

  let searched = 0;
  let stored = 0;
  let suppressed = 0;
  let duplicates = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let yielded = false;
  let waiting = false;
  let retryAt: string | null = null;
  let connectionId: string | null | undefined;

  const counted = (
    outcome: AutonomousSourcingPersonaSearchStepResult["outcome"],
  ): AutonomousSourcingPersonaSearchStepResult =>
    stepResult(outcome, { duplicates, searched, stored, suppressed });

  for (let attempt = 0; attempt < maximumSearchesPerStep; attempt += 1) {
    if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
      yielded = true;
      break;
    }

    const claim = await doors.claimAutonomousSourcingPersonaSearch(cycleId);
    if (claim.outcome === "done") break;
    if (claim.outcome === "waiting") {
      waiting = true;
      break;
    }
    if (isStopOutcome(claim.outcome)) {
      stopReason = claim.outcome as StopOutcome;
      break;
    }
    // A cycle with no plan, or one the per-company engine runs, has no persona search to send.
    if (
      claim.outcome === "not_planned" ||
      claim.outcome === "not_role_personas"
    ) {
      break;
    }
    if (claim.outcome === "not_found") return counted("not_found");
    if (claim.outcome !== "claimed") return counted("stale");
    const search = claim.search;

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
      search.searchId,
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

    const marked = await doors.markAutonomousSourcingPersonaSearchDispatched({
      queryText: search.queryText,
      searchId: search.searchId,
    });
    if (marked.outcome === "waiting") {
      waiting = true;
      break;
    }
    if (isStopOutcome(marked.outcome)) {
      stopReason = marked.outcome as StopOutcome;
      break;
    }
    // Another caller sent it, or its persona or company stopped being searchable: the next claim
    // returns the next search.
    if (
      marked.outcome === "already_dispatched" ||
      marked.outcome === "already_settled" ||
      marked.outcome === "persona_retired" ||
      marked.outcome === "company_skipped"
    ) {
      continue;
    }
    if (marked.outcome === "not_found") return counted("not_found");
    if (marked.outcome !== "dispatched") return counted("stale");

    let outcome;
    try {
      outcome = await dependencies.search.search(
        { numResults: marked.numResults, query: search.queryText },
        {
          correlationId: cycleId,
          deadline: new Date(now().getTime() + searchDeadlineMilliseconds),
        },
      );
    } catch {
      outcome = null;
    }
    searched += 1;

    if (outcome === null || outcome.outcome === "ambiguous") {
      await doors.settleAutonomousSourcingPersonaSearch({
        ...reportedCost(
          outcome === null ? null : outcome.metadata.costMicroUsd,
        ),
        failureReason: "search_outcome_unknown",
        outcome: "ambiguous",
        searchId: search.searchId,
      });
      continue;
    }

    if (outcome.outcome === "failed") {
      const code = outcome.errorCode;
      if (code === "provider_rate_limited") {
        await dependencies.gate.recordExaRateCooldown({
          admissionId: search.searchId,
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
        await doors.settleAutonomousSourcingPersonaSearch({
          costMicroUsd: null,
          costReported: false,
          failureReason: code,
          outcome: "failed",
          searchId: search.searchId,
        });
        stopReason = "provider_rate_limited";
        break;
      }
      await doors.settleAutonomousSourcingPersonaSearch({
        ...reportedCost(outcome.metadata.costMicroUsd),
        failureReason: code,
        outcome: "failed",
        searchId: search.searchId,
      });
      if (unavailableCodes.has(code)) {
        stopReason = "provider_unavailable";
        break;
      }
      continue;
    }

    // Accepted: normalize, check each profile against the persona version, store the survivors.
    const cost = reportedCost(outcome.metadata.costMicroUsd);
    const normalized = await normalizeExaSearchRows(outcome.value);
    const counts = {
      ...autonomousSourcingRolePersonaMatchCounts(),
      quarantined: normalized.quarantinedCount,
    };
    const criteria: AutonomousSourcingRolePersonaMatchCriteria = {
      ...search.criteria,
      scope: search.scope,
      searchedTargetCompanyId: search.targetCompanyId,
    };
    const survivors: ((typeof normalized.accepted)[number] & {
      matchedTargetCompanyId: string | null;
    })[] = [];
    for (const row of normalized.accepted) {
      const verdict = matchAutonomousSourcingProfileToRolePersona(
        row.profileJson,
        criteria,
        asOf,
      );
      if (verdict.matched) {
        survivors.push({
          ...row,
          matchedTargetCompanyId: verdict.targetCompanyId,
        });
      } else {
        counts[verdict.reason] += 1;
      }
    }
    const persisted = await doors.persistAutonomousSourcingPersonaResults({
      claimToken: marked.claimToken,
      costMicroUsd: cost.costMicroUsd,
      costReported: cost.costReported,
      filterCounts: counts,
      providerConnectionId: connectionId,
      returnedCount: outcome.value.length,
      rows: survivors.slice(0, search.numResults),
      searchId: search.searchId,
    });
    if (persisted.outcome === "persisted" || persisted.outcome === "replayed") {
      stored += persisted.persistedCount;
      suppressed += persisted.suppressedCount;
      duplicates += persisted.duplicateCount;
      continue;
    }

    // The call was paid and its people were not kept: settle it so the search is never sent again,
    // then end the step the way the failure asks.
    await doors.settleAutonomousSourcingPersonaSearch({
      ...cost,
      failureReason:
        persisted.outcome === "connection_unavailable"
          ? "configuration_unavailable"
          : "results_not_stored",
      outcome: "failed",
      searchId: search.searchId,
    });
    if (persisted.outcome === "connection_unavailable") {
      stopReason = "provider_unavailable";
      break;
    }
    if (
      persisted.outcome === "stale" ||
      persisted.outcome === "lease_expired" ||
      persisted.outcome === "already_settled"
    ) {
      return counted("stale");
    }
    throw new Error("autonomous_sourcing_persona_search_persist_refused");
  }

  if (waiting) return counted("searches_waiting");
  return stepResult(
    yielded && stopReason === null ? "searches_yielded" : "searches_done",
    { duplicates, retryAt, searched, stopReason, stored, suppressed },
  );
}
