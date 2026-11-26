import type {
  AutonomousSourcingFilterCounts,
  AutonomousSourcingPendingSearch,
  AutonomousSourcingSearchSettleOutcome,
  AutonomousSourcingSearchSettleReason,
  AutonomousSourcingSearchWorkerPort,
  ClaimAutonomousSourcingSearchCommand,
  ClaimAutonomousSourcingSearchPortResult,
  ClaimAutonomousSourcingSearchStagePortResult,
  MarkAutonomousSourcingSearchDispatchedCommand,
  MarkAutonomousSourcingSearchDispatchedPortResult,
  PersistAutonomousSourcingResultsCommand,
  PersistAutonomousSourcingResultsPortResult,
  SettleAutonomousSourcingSearchCommand,
  SettleAutonomousSourcingSearchPortResult,
} from "@provena/application";

import { readStoredPersona } from "./autonomous-sourcing-persona-repository.ts";
import {
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingSearchQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row: a profile and a persona are free text. This package does not import
 * `@provena/contracts` (the dependency-cruiser package boundary), so the stored
 * persona and the rows sent to the persist door are read with strict readers of
 * their own.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing search database result.");
}

/** A cycle plans at most this many companies. */
const maximumPending = 200;
const maximumResults = 100;
const maximumQueryLength = 500;
const maximumCostMicroUsd = 1_000_000_000;
const maximumReturned = 1_000;

const stageOutcomes = [
  "claimed",
  "busy",
  "stale",
  "not_found",
  "invalid_state",
] as const;
const stageKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "pendingJson",
] as const;
const pendingKeys = [
  "searchId",
  "targetCompanyId",
  "providerCompanyId",
  "companyName",
  "companyDomain",
  "personaVersionId",
  "persona",
  "numResults",
] as const;
const claimKeys = ["outcome", "numResults", "reserveMicroUsd"] as const;
const claimRefusals = [
  "skipped",
  "waiting",
  "already_settled",
  "stale",
  "not_found",
  "invalid_request",
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const satisfies readonly Exclude<
  ClaimAutonomousSourcingSearchPortResult["outcome"],
  "claimed"
>[];
const markKeys = ["outcome"] as const;
const markOutcomes = [
  "dispatched",
  "waiting",
  "already_settled",
  "stale",
  "not_found",
  "invalid_request",
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const satisfies readonly MarkAutonomousSourcingSearchDispatchedPortResult["outcome"][];
const persistKeys = [
  "outcome",
  "persistedCount",
  "suppressedCount",
  "pipelineCount",
  "duplicateCount",
  "identityConflictCount",
  "redactedProfileCount",
] as const;
const persistOutcomes = [
  "persisted",
  "replayed",
  "stale",
  "lease_expired",
  "connection_unavailable",
  "invalid_request",
  "not_found",
] as const;
const settleKeys = ["outcome"] as const;
const settleOutcomes = [
  "settled",
  "late_cost_recorded",
  "unchanged",
  "invalid_request",
  "not_found",
] as const satisfies readonly SettleAutonomousSourcingSearchPortResult["outcome"][];

const settleOperandOutcomes = [
  "failed",
  "ambiguous",
  "not_sent",
] as const satisfies readonly AutonomousSourcingSearchSettleOutcome[];
const settleReasons = [
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
  "search_outcome_unknown",
  "results_not_stored",
  "configuration_unavailable",
] as const satisfies readonly AutonomousSourcingSearchSettleReason[];

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function readPending(value: unknown): AutonomousSourcingPendingSearch {
  const record = readRecord(value, pendingKeys);
  const persona = readStoredPersona(record.persona);
  const providerCompanyId = readNonEmptyString(record.providerCompanyId);
  const targetCompanyId = readUuid(record.targetCompanyId);
  // The persona names the company it is for; a search for another is refused.
  if (
    persona.company.providerCompanyId !== providerCompanyId ||
    persona.company.targetCompanyId !== targetCompanyId
  ) {
    fail();
  }
  const companyDomain = readNullableString(record.companyDomain);
  if (companyDomain === "") fail();
  return Object.freeze({
    companyDomain,
    companyName: readNonEmptyString(record.companyName),
    numResults: readInteger(record.numResults, 1, maximumResults),
    persona,
    personaVersionId: readUuid(record.personaVersionId),
    providerCompanyId,
    searchId: readUuid(record.searchId),
    targetCompanyId,
  });
}

function readStage(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousSourcingSearchStagePortResult {
  const outcome = readMember(row.outcome, stageOutcomes);
  if (outcome === "claimed") {
    if (
      !Array.isArray(row.pendingJson) ||
      row.pendingJson.length > maximumPending
    ) {
      fail();
    }
    const pending = (row.pendingJson as readonly unknown[]).map(readPending);
    if (
      new Set(pending.map((entry) => entry.searchId)).size !== pending.length ||
      new Set(pending.map((entry) => entry.targetCompanyId)).size !==
        pending.length
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pending: Object.freeze(pending),
    });
  }
  if (row.claimToken !== null || row.pendingJson !== null) fail();
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

function readClaim(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousSourcingSearchPortResult {
  if (row.outcome === "claimed") {
    return Object.freeze({
      numResults: readInteger(row.numResults, 1, maximumResults),
      outcome: "claimed" as const,
      reserveMicroUsd: readInteger(row.reserveMicroUsd, 0, maximumCostMicroUsd),
    });
  }
  const outcome = readMember(row.outcome, claimRefusals);
  if (row.numResults !== null || row.reserveMicroUsd !== null) fail();
  return Object.freeze({ outcome });
}

function readPersist(
  row: Readonly<Record<string, unknown>>,
): PersistAutonomousSourcingResultsPortResult {
  const outcome = readMember(row.outcome, persistOutcomes);
  const counts = persistKeys.filter((key) => key !== "outcome");
  if (outcome === "persisted" || outcome === "replayed") {
    return Object.freeze({
      duplicateCount: readInteger(row.duplicateCount, 0, maximumReturned),
      identityConflictCount: readInteger(
        row.identityConflictCount,
        0,
        maximumReturned,
      ),
      outcome,
      persistedCount: readInteger(row.persistedCount, 0, maximumResults),
      pipelineCount: readInteger(row.pipelineCount, 0, maximumReturned),
      redactedProfileCount: readInteger(
        row.redactedProfileCount,
        0,
        maximumReturned,
      ),
      suppressedCount: readInteger(row.suppressedCount, 0, maximumReturned),
    });
  }
  if (counts.some((key) => row[key] !== null)) fail();
  return Object.freeze({ outcome });
}

// ---------------------------------------------------------------------------
// Operands, checked before anything is sent
// ---------------------------------------------------------------------------

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireCount(value: number, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error();
  }
  return value;
}

function requireMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error();
  }
  return value as T;
}

function requireCost(cost: number | null, reported: boolean): number | null {
  if (cost === null) {
    // Nothing is reported without an amount.
    if (reported) throw new Error();
    return null;
  }
  return requireCount(cost, 0, maximumCostMicroUsd);
}

const filterCountKeys = [
  "quarantined",
  "employer",
  "title",
  "location",
  "experience",
  "tenure",
] as const;

function requireFilterCounts(
  counts: AutonomousSourcingFilterCounts,
): AutonomousSourcingFilterCounts {
  const record: Record<string, unknown> = { ...counts };
  const keys = Object.keys(record);
  if (
    keys.length !== filterCountKeys.length ||
    !filterCountKeys.every((key) => keys.includes(key))
  ) {
    throw new Error();
  }
  return Object.freeze({
    employer: requireCount(counts.employer, 0, maximumReturned),
    experience: requireCount(counts.experience, 0, maximumReturned),
    location: requireCount(counts.location, 0, maximumReturned),
    quarantined: requireCount(counts.quarantined, 0, maximumReturned),
    tenure: requireCount(counts.tenure, 0, maximumReturned),
    title: requireCount(counts.title, 0, maximumReturned),
  });
}

const rowKeys = [
  "contentChecksum",
  "currentCompanyName",
  "currentTitle",
  "firstName",
  "fullName",
  "headline",
  "lastName",
  "linkedinUrl",
  "photoUrl",
  "profileJson",
  "providerPersonId",
  "providerRank",
] as const;

function requireNullableText(value: unknown, maximum: number): void {
  if (value === null) return;
  if (typeof value !== "string" || value === "" || value.length > maximum) {
    throw new Error();
  }
}

/** One normalized Exa row, with the shape the persist door reads, or a throw. */
function requireRow(row: Readonly<Record<string, unknown>>): void {
  const keys = Object.keys(row);
  if (
    keys.length !== rowKeys.length ||
    !rowKeys.every((key) => keys.includes(key))
  ) {
    throw new Error();
  }
  const profile = row.profileJson;
  if (
    typeof row.contentChecksum !== "string" ||
    !/^[0-9a-f]{64}$/u.test(row.contentChecksum) ||
    typeof row.fullName !== "string" ||
    row.fullName === "" ||
    row.fullName.length > 300 ||
    typeof row.providerPersonId !== "string" ||
    row.providerPersonId === "" ||
    row.providerPersonId.length > 200 ||
    typeof row.linkedinUrl !== "string" ||
    typeof row.providerRank !== "number" ||
    !Number.isSafeInteger(row.providerRank) ||
    row.providerRank < 1 ||
    typeof profile !== "object" ||
    profile === null ||
    Array.isArray(profile) ||
    (profile as Record<string, unknown>).schemaVersion !== 5
  ) {
    throw new Error();
  }
  requireNullableText(row.currentCompanyName, 300);
  requireNullableText(row.currentTitle, 300);
  requireNullableText(row.firstName, 150);
  requireNullableText(row.lastName, 150);
  requireNullableText(row.headline, 500);
  requireNullableText(row.photoUrl, 2_048);
}

/** The worker doors of the search stage. */
export function createAutonomousSourcingSearchWorkerRepository(
  execute: AutonomousSourcingSearchQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingSearchWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimAutonomousSourcingSearchStage: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_search_stage(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readStage(readSingleRow(rows, stageKeys));
      }),
    claimAutonomousSourcingSearch: (
      command: ClaimAutonomousSourcingSearchCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const searchId = requireUuid(command.searchId);
        const skipReason =
          command.skipReason === null
            ? null
            : requireMember(command.skipReason, ["query_refused"] as const);
        const rows = await execute`
          select claimed.outcome, claimed.num_results as "numResults",
            claimed.reserve_micro_usd::pg_catalog.int4 as "reserveMicroUsd"
          from private.claim_autonomous_sourcing_search(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${searchId}::pg_catalog.uuid, ${skipReason}::pg_catalog.text) as claimed
        `;
        return readClaim(readSingleRow(rows, claimKeys));
      }),
    markAutonomousSourcingSearchDispatched: (
      command: MarkAutonomousSourcingSearchDispatchedCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const searchId = requireUuid(command.searchId);
        const numResults = requireCount(command.numResults, 1, maximumResults);
        if (
          command.queryText.length < 1 ||
          command.queryText.length > maximumQueryLength ||
          /[\r\n]/u.test(command.queryText)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select marked.outcome
          from private.mark_autonomous_sourcing_search_dispatched(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${searchId}::pg_catalog.uuid, ${command.queryText}::pg_catalog.text,
            ${numResults}::pg_catalog.int4) as marked
        `;
        const row = readSingleRow(rows, markKeys);
        return Object.freeze({
          outcome: readMember(row.outcome, markOutcomes),
        });
      }),
    persistAutonomousSourcingResults: (
      command: PersistAutonomousSourcingResultsCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const searchId = requireUuid(command.searchId);
        const connectionId = requireUuid(command.providerConnectionId);
        if (command.rows.length > maximumResults) throw new Error();
        for (const row of command.rows) requireRow(row);
        const cost = requireCost(command.costMicroUsd, command.costReported);
        const returned = requireCount(
          command.returnedCount,
          command.rows.length,
          maximumReturned,
        );
        const filters = requireFilterCounts(command.filterCounts);
        const rows = await execute`
          select persisted.outcome, persisted.persisted_count as "persistedCount",
            persisted.suppressed_count as "suppressedCount",
            persisted.pipeline_count as "pipelineCount",
            persisted.duplicate_count as "duplicateCount",
            persisted.identity_conflict_count as "identityConflictCount",
            persisted.redacted_profile_count as "redactedProfileCount"
          from private.persist_autonomous_sourcing_results(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${searchId}::pg_catalog.uuid, ${connectionId}::pg_catalog.uuid,
            ${JSON.stringify(command.rows)}::pg_catalog.jsonb,
            ${cost}::pg_catalog.int8, ${command.costReported}::pg_catalog.bool,
            ${returned}::pg_catalog.int4,
            ${JSON.stringify(filters)}::pg_catalog.jsonb) as persisted
        `;
        return readPersist(readSingleRow(rows, persistKeys));
      }),
    settleAutonomousSourcingSearch: (
      command: SettleAutonomousSourcingSearchCommand,
    ) =>
      run(async () => {
        const searchId = requireUuid(command.searchId);
        const outcome = requireMember(command.outcome, settleOperandOutcomes);
        const reason = requireMember(command.failureReason, settleReasons);
        const cost = requireCost(command.costMicroUsd, command.costReported);
        const rows = await execute`
          select settled.outcome
          from private.settle_autonomous_sourcing_search(
            ${searchId}::pg_catalog.uuid, ${outcome}::pg_catalog.text,
            ${cost}::pg_catalog.int8, ${command.costReported}::pg_catalog.bool,
            ${reason}::pg_catalog.text) as settled
        `;
        const row = readSingleRow(rows, settleKeys);
        return Object.freeze({
          outcome: readMember(row.outcome, settleOutcomes),
        });
      }),
  });
}
