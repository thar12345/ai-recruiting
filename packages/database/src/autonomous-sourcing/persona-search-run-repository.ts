import type {
  AutonomousSourcingClaimedPersonaSearch,
  AutonomousSourcingPersonaSearchSettleReason,
  AutonomousSourcingPersonaSearchWorkerPort,
  ClaimAutonomousSourcingPersonaSearchResult,
  MarkAutonomousSourcingPersonaSearchDispatchedCommand,
  MarkAutonomousSourcingPersonaSearchDispatchedResult,
  PersistAutonomousSourcingPersonaResultsCommand,
  PersistAutonomousSourcingPersonaResultsResult,
  SettleAutonomousSourcingPersonaSearchCommand,
  SettleAutonomousSourcingPersonaSearchResult,
} from "@provena/application";
import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingPersonaSearchClaimOutcomes,
  autonomousSourcingPersonaSearchDispatchOutcomes,
  autonomousSourcingPersonaSearchFilterCountKeys,
  autonomousSourcingPersonaSearchPersistOutcomes,
  autonomousSourcingPersonaSearchScopes,
  autonomousSourcingPersonaSearchSettleOutcomes,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingRolePersonaLimits,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingPersonaSearchRunQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter
 * was not written for is refused instead of half-read. Identifiers are normalized before any query,
 * and nothing here logs or echoes a row, a query text or a profile: they are free text about people.
 * The claim token returned by the dispatch door is handed to the step once and never stored here.
 */

const claimKeys = ["outcome", "searchJson"] as const;
const searchKeys = [
  "searchId",
  "scope",
  "targetCompanyId",
  "queryText",
  "numResults",
  "reserveMicroUsd",
  "criteria",
] as const;
const criteriaKeys = [
  "blockedEmployers",
  "educationLevel",
  "employment",
  "experienceYears",
  "locations",
  "minTenureMonths",
  "pastEmployerProviderIds",
  "pastEmployersNamed",
  "sourceCompanies",
  "titles",
] as const;
const sourceCompanyKeys = ["targetCompanyId", "providerCompanyId"] as const;
const blockedEmployerKeys = [
  "targetCompanyId",
  "providerCompanyId",
  "domain",
  "name",
] as const;
const experienceKeys = ["min", "max"] as const;
const markKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "numResults",
] as const;
const persistKeys = [
  "outcome",
  "persistedCount",
  "suppressedCount",
  "pipelineCount",
  "duplicateCount",
  "identityConflictCount",
  "redactedProfileCount",
  "excludedEmployerCount",
] as const;
const countKeys = persistKeys.filter((key) => key !== "outcome");
const settleKeys = ["outcome"] as const;

const limits = autonomousSourcingRolePersonaLimits;
const maximumQueryLength = 500;
const maximumResults = 100;
const maximumCostMicroUsd = 1_000_000_000;
const maximumReturned = 1_000;
const maximumProviderIdLength = 64;
const sourceCompaniesMaximum = 50;
const blockedEmployersMaximum = 1_000;
const nameMaximum = 300;
const experienceYearsMaximum = limits.experienceYearsMaximum;

const settleOperandOutcomes = ["failed", "ambiguous"] as const;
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
] as const satisfies readonly AutonomousSourcingPersonaSearchSettleReason[];

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value as readonly unknown[];
}

function readBoundedText(value: unknown, maximum: number): string {
  const text = readNonEmptyString(value);
  if (text.length > maximum) fail();
  return text;
}

function readProviderId(value: unknown): string {
  return readBoundedText(value, maximumProviderIdLength);
}

function readSourceCompany(
  value: unknown,
): AutonomousSourcingClaimedPersonaSearch["criteria"]["sourceCompanies"][number] {
  const record = readRecord(value, sourceCompanyKeys);
  return Object.freeze({
    providerCompanyId: readProviderId(record.providerCompanyId),
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readBlockedEmployer(
  value: unknown,
): AutonomousSourcingClaimedPersonaSearch["criteria"]["blockedEmployers"][number] {
  const record = readRecord(value, blockedEmployerKeys);
  const providerCompanyId = readNullableString(record.providerCompanyId);
  if (
    providerCompanyId !== null &&
    providerCompanyId.length > maximumProviderIdLength
  ) {
    fail();
  }
  const domain = readNullableString(record.domain);
  if (domain === "") fail();
  return Object.freeze({
    domain,
    name: readBoundedText(record.name, nameMaximum),
    providerCompanyId,
    targetCompanyId: readNullableUuid(record.targetCompanyId),
  });
}

function readCriteria(
  value: unknown,
): AutonomousSourcingClaimedPersonaSearch["criteria"] {
  const record = readRecord(value, criteriaKeys);
  const titles = readArray(record.titles, limits.titlesMaximum).map((title) =>
    readBoundedText(title, limits.titleLength),
  );
  if (titles.length < limits.titlesMinimum) fail();
  const experience = readRecord(record.experienceYears, experienceKeys);
  const min = readInteger(experience.min, 0, experienceYearsMaximum);
  const max =
    experience.max === null
      ? null
      : readInteger(experience.max, min, experienceYearsMaximum);
  const sourceCompanies = readArray(
    record.sourceCompanies,
    sourceCompaniesMaximum,
  ).map(readSourceCompany);
  if (
    new Set(sourceCompanies.map(({ targetCompanyId }) => targetCompanyId))
      .size !== sourceCompanies.length
  ) {
    fail();
  }
  const pastEmployerProviderIds = readArray(
    record.pastEmployerProviderIds,
    sourceCompaniesMaximum,
  ).map(readProviderId);
  const pastEmployersNamed = readBoolean(record.pastEmployersNamed);
  // A resolved past employer is a named one, so a list with entries cannot be an unnamed persona's.
  if (pastEmployerProviderIds.length > 0 && !pastEmployersNamed) fail();
  return Object.freeze({
    blockedEmployers: Object.freeze(
      readArray(record.blockedEmployers, blockedEmployersMaximum).map(
        readBlockedEmployer,
      ),
    ),
    educationLevel: readMember(
      record.educationLevel,
      autonomousSourcingRolePersonaEducationLevels,
    ),
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    experienceYears: Object.freeze({ max, min }),
    locations: Object.freeze(
      readArray(record.locations, limits.locationsMaximum).map((place) =>
        readBoundedText(place, limits.locationLength),
      ),
    ),
    minTenureMonths: readInteger(
      record.minTenureMonths,
      0,
      limits.minTenureMonthsMaximum,
    ),
    pastEmployerProviderIds: Object.freeze(pastEmployerProviderIds),
    pastEmployersNamed,
    sourceCompanies: Object.freeze(sourceCompanies),
    titles: Object.freeze(titles),
  });
}

function readSearch(value: unknown): AutonomousSourcingClaimedPersonaSearch {
  const record = readRecord(value, searchKeys);
  const scope = readMember(record.scope, autonomousSourcingPersonaSearchScopes);
  const targetCompanyId = readNullableUuid(record.targetCompanyId);
  // A company search names its company and a market search names none.
  if ((scope === "company") !== (targetCompanyId !== null)) fail();
  const queryText = readBoundedText(record.queryText, maximumQueryLength);
  if (/[\r\n]/u.test(queryText)) fail();
  return Object.freeze({
    criteria: readCriteria(record.criteria),
    numResults: readInteger(record.numResults, 1, maximumResults),
    queryText,
    reserveMicroUsd: readInteger(
      record.reserveMicroUsd,
      0,
      maximumCostMicroUsd,
    ),
    scope,
    searchId: readUuid(record.searchId),
    targetCompanyId,
  });
}

function readClaim(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousSourcingPersonaSearchResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaSearchClaimOutcomes,
  );
  if (outcome === "claimed") {
    return Object.freeze({ outcome, search: readSearch(row.searchJson) });
  }
  if (row.searchJson !== null) fail();
  return Object.freeze({ outcome });
}

function readMark(
  row: Readonly<Record<string, unknown>>,
): MarkAutonomousSourcingPersonaSearchDispatchedResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaSearchDispatchOutcomes,
  );
  if (outcome === "dispatched") {
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      numResults: readInteger(row.numResults, 1, maximumResults),
      outcome,
    });
  }
  if (
    row.claimToken !== null ||
    row.leaseExpiresAt !== null ||
    row.numResults !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readPersist(
  row: Readonly<Record<string, unknown>>,
): PersistAutonomousSourcingPersonaResultsResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingPersonaSearchPersistOutcomes,
  );
  if (outcome === "persisted" || outcome === "replayed") {
    return Object.freeze({
      duplicateCount: readInteger(row.duplicateCount, 0, maximumReturned),
      excludedEmployerCount: readInteger(
        row.excludedEmployerCount,
        0,
        maximumReturned * 2,
      ),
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
  if (countKeys.some((key) => row[key] !== null)) fail();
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

function requireFilterCounts(
  counts: PersistAutonomousSourcingPersonaResultsCommand["filterCounts"],
): Readonly<Record<string, number>> {
  const record: Record<string, unknown> = { ...counts };
  const keys = Object.keys(record);
  if (
    keys.length !== autonomousSourcingPersonaSearchFilterCountKeys.length ||
    !autonomousSourcingPersonaSearchFilterCountKeys.every((key) =>
      keys.includes(key),
    )
  ) {
    throw new Error();
  }
  return Object.freeze(
    Object.fromEntries(
      autonomousSourcingPersonaSearchFilterCountKeys.map((key) => [
        key,
        requireCount(counts[key], 0, maximumReturned),
      ]),
    ),
  );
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
  "matchedTargetCompanyId",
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

/** One normalized Exa row with its matched target company, as the persist door reads it, or a throw. */
function requireRow(
  row: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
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
  const matched = row.matchedTargetCompanyId;
  if (matched === null) return { ...row };
  if (typeof matched !== "string") throw new Error();
  return { ...row, matchedTargetCompanyId: requireUuid(matched) };
}

/** The worker doors that run a role_personas cycle's persona searches. */
export function createAutonomousSourcingPersonaSearchRunRepository(
  execute: AutonomousSourcingPersonaSearchRunQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPersonaSearchWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimAutonomousSourcingPersonaSearch: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select claimed.outcome, claimed.search_json as "searchJson"
          from private.claim_autonomous_sourcing_persona_search(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(readSingleRow(rows, claimKeys));
      }),
    markAutonomousSourcingPersonaSearchDispatched: (
      command: MarkAutonomousSourcingPersonaSearchDispatchedCommand,
    ) =>
      run(async () => {
        const searchId = requireUuid(command.searchId);
        if (
          command.queryText.length < 1 ||
          command.queryText.length > maximumQueryLength ||
          /[\r\n]/u.test(command.queryText)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select marked.outcome, marked.claim_token as "claimToken",
            marked.lease_expires_at as "leaseExpiresAt",
            marked.num_results as "numResults"
          from private.mark_autonomous_sourcing_persona_search_dispatched(
            ${searchId}::pg_catalog.uuid, ${command.queryText}::pg_catalog.text) as marked
        `;
        return readMark(readSingleRow(rows, markKeys));
      }),
    persistAutonomousSourcingPersonaResults: (
      command: PersistAutonomousSourcingPersonaResultsCommand,
    ) =>
      run(async () => {
        const searchId = requireUuid(command.searchId);
        const claimToken = requireUuid(command.claimToken);
        const connectionId = requireUuid(command.providerConnectionId);
        if (command.rows.length > maximumResults) throw new Error();
        const documents = command.rows.map(requireRow);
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
            persisted.redacted_profile_count as "redactedProfileCount",
            persisted.excluded_employer_count as "excludedEmployerCount"
          from private.persist_autonomous_sourcing_persona_results(
            ${searchId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${connectionId}::pg_catalog.uuid,
            ${JSON.stringify(documents)}::pg_catalog.jsonb,
            ${cost}::pg_catalog.int8, ${command.costReported}::pg_catalog.bool,
            ${returned}::pg_catalog.int4,
            ${JSON.stringify(filters)}::pg_catalog.jsonb) as persisted
        `;
        return readPersist(readSingleRow(rows, persistKeys));
      }),
    settleAutonomousSourcingPersonaSearch: (
      command: SettleAutonomousSourcingPersonaSearchCommand,
    ) =>
      run(async (): Promise<SettleAutonomousSourcingPersonaSearchResult> => {
        const searchId = requireUuid(command.searchId);
        const outcome = requireMember(command.outcome, settleOperandOutcomes);
        const reason = requireMember(command.failureReason, settleReasons);
        const cost = requireCost(command.costMicroUsd, command.costReported);
        const rows = await execute`
          select settled.outcome
          from private.settle_autonomous_sourcing_persona_search(
            ${searchId}::pg_catalog.uuid, ${outcome}::pg_catalog.text,
            ${cost}::pg_catalog.int8, ${command.costReported}::pg_catalog.bool,
            ${reason}::pg_catalog.text) as settled
        `;
        const row = readSingleRow(rows, settleKeys);
        return Object.freeze({
          outcome: readMember(
            row.outcome,
            autonomousSourcingPersonaSearchSettleOutcomes,
          ),
        });
      }),
  });
}
