import type {
  AutonomousSourcingTargetConfirmationResultCode,
  AutonomousSourcingTargetConfirmationWorkerPort,
  BeginAutonomousSourcingTargetConfirmationCommand,
  BeginAutonomousSourcingTargetConfirmationPortResult,
  ClaimAutonomousSourcingTargetConfirmationPortResult,
  DeadLetterAutonomousSourcingTargetConfirmationPortResult,
  SettleAutonomousSourcingTargetConfirmationCommand,
  SettleAutonomousSourcingTargetConfirmationPortResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readDate,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingTargetConfirmationQueryExecutor =
  TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a company name is free text a Member typed.
 */

function fail(): never {
  throw new Error(
    "Invalid autonomous sourcing target confirmation database result.",
  );
}

const targetStatuses = [
  "pending_lookup",
  "not_found",
  "queued",
  "searching",
  "exhausted",
  "dropped",
] as const;
const targetStatusReasons = [
  "no_match",
  "lookup_failed",
  "lookup_ambiguous",
  "lookup_interrupted",
  "query_refused",
  "duplicate_company",
] as const;
const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const beginOutcomes = [
  "admitted",
  "skipped",
  "already_dispatched",
  "stale",
  "invalid_request",
  "target_removed",
  "company_excluded",
  "role_inactive",
  "monthly_cap_reached",
] as const;
const settleOutcomes = [
  "settled",
  "released",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const deadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;
const recordedOutcomes = [
  "resolved",
  "unresolved",
  "failed",
  "ambiguous",
  "not_sent",
] as const;
const lookupErrorCodes = [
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
] as const;
const resultCodes = [
  "confirmed",
  "not_confirmed",
  "uncertain",
  "refused",
  "already_settled",
  "target_removed",
  "company_excluded",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "monthly_cap_reached",
  "role_inactive",
] as const satisfies readonly AutonomousSourcingTargetConfirmationResultCode[];

const maximumQueryLength = 200;
const maximumNameLength = 500;
const maximumDomainLength = 253;
const maximumProviderCompanyIdLength = 64;
const maximumCostMicroUsd = 1_000_000_000;

const claimKeys = [
  "outcome",
  "roleId",
  "targetCompanyId",
  "claimToken",
  "leaseExpiresAt",
  "targetStatus",
  "targetStatusReason",
  "name",
  "requestedDomain",
  "queryText",
] as const;
const beginKeys = ["outcome", "lookupId"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;

function readClaim(
  value: unknown,
): ClaimAutonomousSourcingTargetConfirmationPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    const targetStatus = readMember(row.targetStatus, targetStatuses);
    const targetStatusReason = readNullableMember(
      row.targetStatusReason,
      targetStatusReasons,
    );
    // A reason is kept only for a company that is not found or dropped.
    if (
      targetStatusReason !== null &&
      targetStatus !== "not_found" &&
      targetStatus !== "dropped"
    ) {
      fail();
    }
    const name = readNonEmptyString(row.name);
    const queryText = readNonEmptyString(row.queryText);
    const requestedDomain = readNullableString(row.requestedDomain);
    if (
      name.trim() === "" ||
      name.length > maximumNameLength ||
      queryText.length > maximumQueryLength ||
      (requestedDomain !== null &&
        (requestedDomain === "" ||
          requestedDomain.length > maximumDomainLength))
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      name,
      outcome,
      queryText,
      requestedDomain,
      roleId: readUuid(row.roleId),
      targetCompanyId: readUuid(row.targetCompanyId),
      targetStatus,
      targetStatusReason,
    });
  }
  if (
    row.roleId !== null ||
    row.targetCompanyId !== null ||
    row.claimToken !== null ||
    row.targetStatus !== null ||
    row.targetStatusReason !== null ||
    row.name !== null ||
    row.requestedDomain !== null ||
    row.queryText !== null
  ) {
    fail();
  }
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

function readBegin(
  value: unknown,
): BeginAutonomousSourcingTargetConfirmationPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, beginOutcomes);
  if (outcome === "admitted") {
    return Object.freeze({ lookupId: readUuid(row.lookupId), outcome });
  }
  if (row.lookupId !== null) fail();
  return Object.freeze({ outcome });
}

function readDeadLetter(
  value: unknown,
): DeadLetterAutonomousSourcingTargetConfirmationPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(row.outcome, deadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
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

function boundedText(value: string | null, maximum: number): string | null {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > maximum
  ) {
    throw new Error();
  }
  return value;
}

/** The lookup operands of one settle, checked before anything is sent. */
function lookupOperands(
  lookup: SettleAutonomousSourcingTargetConfirmationCommand["lookup"],
) {
  if (lookup === null) {
    return {
      costMicroUsd: null,
      costReported: null,
      domain: null,
      errorCode: null,
      lookupId: null,
      name: null,
      outcome: null,
      providerCompanyId: null,
    };
  }
  if (
    !Number.isSafeInteger(lookup.costMicroUsd) ||
    lookup.costMicroUsd < 0 ||
    lookup.costMicroUsd > maximumCostMicroUsd ||
    typeof lookup.costReported !== "boolean"
  ) {
    throw new Error();
  }
  return {
    costMicroUsd: lookup.costMicroUsd,
    costReported: lookup.costReported,
    domain: boundedText(lookup.domain, maximumDomainLength),
    errorCode:
      lookup.errorCode === null
        ? null
        : requireMember(lookup.errorCode, lookupErrorCodes),
    lookupId: requireUuid(lookup.lookupId),
    name: boundedText(lookup.name, maximumNameLength),
    outcome: requireMember(lookup.outcome, recordedOutcomes),
    providerCompanyId: boundedText(
      lookup.providerCompanyId,
      maximumProviderCompanyIdLength,
    ),
  };
}

/** The worker doors of a Member company check: claim, begin, settle and dead-letter. */
export function createAutonomousSourcingTargetConfirmationWorkerRepository(
  execute: AutonomousSourcingTargetConfirmationQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingTargetConfirmationWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimAutonomousSourcingTargetConfirmation: (jobRunId: string) =>
      run(async () => {
        const id = requireUuid(jobRunId);
        const rows = await execute`
          select claimed.outcome, claimed.role_id as "roleId",
            claimed.target_company_id as "targetCompanyId",
            claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.target_status as "targetStatus",
            claimed.target_status_reason as "targetStatusReason",
            claimed.name as "name", claimed.requested_domain as "requestedDomain",
            claimed.query_text as "queryText"
          from private.claim_autonomous_sourcing_target_confirmation(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    beginAutonomousSourcingTargetConfirmation: (
      command: BeginAutonomousSourcingTargetConfirmationCommand,
    ) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const skipReason =
          command.skipReason === null
            ? null
            : requireMember(command.skipReason, ["query_refused"] as const);
        const rows = await execute`
          select begun.outcome, begun.lookup_id as "lookupId"
          from private.begin_autonomous_sourcing_target_confirmation(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${skipReason}::pg_catalog.text) as begun
        `;
        return readBegin(rows);
      }),
    settleAutonomousSourcingTargetConfirmation: (
      command: SettleAutonomousSourcingTargetConfirmationCommand,
    ) =>
      run(
        async (): Promise<SettleAutonomousSourcingTargetConfirmationPortResult> => {
          const jobRunId = requireUuid(command.jobRunId);
          const claimToken = requireUuid(command.claimToken);
          if (typeof command.release !== "boolean") throw new Error();
          const resultCode =
            command.resultCode === null
              ? null
              : requireMember(command.resultCode, resultCodes);
          // A release carries no result, and every other settle carries one.
          if (command.release !== (resultCode === null)) throw new Error();
          const lookup = lookupOperands(command.lookup);
          const rows = await execute`
            select settled.outcome
            from private.settle_autonomous_sourcing_target_confirmation(
              ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
              ${lookup.lookupId}::pg_catalog.uuid,
              ${lookup.outcome}::pg_catalog.text,
              ${lookup.providerCompanyId}::pg_catalog.text,
              ${lookup.name}::pg_catalog.text,
              ${lookup.domain}::pg_catalog.text,
              ${lookup.costMicroUsd}::pg_catalog.int8,
              ${lookup.costReported}::pg_catalog.bool,
              ${lookup.errorCode}::pg_catalog.text,
              ${resultCode}::pg_catalog.text,
              ${command.release}::pg_catalog.bool) as settled
          `;
          const row = readSingleRow(rows, ["outcome"]);
          const outcome = readMember(row.outcome, settleOutcomes);
          // A release is answered released, and any other settle is answered settled.
          if (
            (command.release && outcome === "settled") ||
            (!command.release && outcome === "released")
          ) {
            fail();
          }
          return Object.freeze({ outcome });
        },
      ),
    deadLetterAutonomousSourcingTargetConfirmation: (jobRunId: string) =>
      run(async () => {
        const id = requireUuid(jobRunId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_target_confirmation(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
  });
}
