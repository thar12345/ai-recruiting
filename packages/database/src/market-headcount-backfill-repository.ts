import type {
  AdmitMarketBackfillFetchPortResult,
  ClaimMarketHeadcountBackfillPortResult,
  DeadLetterMarketHeadcountBackfillPortResult,
  MarketHeadcountBackfillWorkerPort,
  RecordMarketCompanyIdentityCommand,
  SettleMarketHeadcountFetchCommand,
} from "@provena/application";
import {
  marketHeadcountAdmitOutcomes,
  marketHeadcountBackfillRequestStatuses,
  marketHeadcountBackfillStopReasons,
  marketHeadcountCompleteOutcomes,
  marketHeadcountDeadLetterOutcomes,
  marketHeadcountEndpoints,
  marketHeadcountFetchResults,
  marketHeadcountIdentityOutcomes,
  marketHeadcountProviderErrorCodes,
  marketHeadcountQueueOutcomes,
  marketHeadcountReleaseOutcomes,
  marketHeadcountSettleOutcomes,
  marketHeadcountClaimOutcomes,
  marketCompanyIdentityReasonCodes,
  type MarketHeadcountEndpoint,
  type MarketHeadcountProviderErrorCode,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type MarketHeadcountBackfillQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query. Nothing here logs or echoes a row,
 * because a company name and its industries are free text. This package does not
 * import `@provena/contracts`, so the shapes are checked here.
 */

function fail(): never {
  throw new Error("Invalid market headcount backfill database result.");
}

const batchSize = 10;
const maximumCompanyNameLength = 300;
const maximumDomainLength = 253;
const maximumCredits = 1_000_000;
const maximumRetryAfterMilliseconds = 86_400_250;
const maximumPoints = 5_000;
const maximumCount = 2_147_483_647;
const maximumIndustries = 10;
const maximumIndustryLength = 100;
const maximumHeadcount = 10_000_000;
const crustCompanyIdPattern = /^[1-9][0-9]{0,18}$/u;
const observedOnPattern = /^\d{4}-\d{2}-\d{2}$/u;

const stopReasons = marketHeadcountBackfillStopReasons.filter(
  (reason) => reason !== "workflow_retries_exhausted",
);
const unresolvedReasons = marketCompanyIdentityReasonCodes.filter(
  (reason) =>
    reason === "no_confident_match" ||
    reason === "ambiguous_match" ||
    reason === "name_refused",
);
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "requestStatus",
  "batchCompanyIds",
] as const;
const admitKeys = [
  "outcome",
  "fetchId",
  "companyName",
  "companyDomain",
  "crustCompanyId",
  "nextEligibleAt",
] as const;
const settleKeys = ["outcome", "pointCount"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;
const queueKeys = [
  "outcome",
  "continuedCount",
  "automaticRequestId",
  "automaticCompanyCount",
] as const;

function readBatch(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > batchSize) fail();
  return Object.freeze(value.map((item: unknown) => readUuid(item)));
}

function readClaim(value: unknown): ClaimMarketHeadcountBackfillPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, marketHeadcountClaimOutcomes);
  readNullableMember(row.requestStatus, marketHeadcountBackfillRequestStatuses);
  if (outcome === "claimed") {
    return Object.freeze({
      batchCompanyIds: readBatch(row.batchCompanyIds),
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
    });
  }
  if (row.claimToken !== null || row.batchCompanyIds !== null) fail();
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

function readAdmission(
  value: unknown,
  endpoint: MarketHeadcountEndpoint,
): AdmitMarketBackfillFetchPortResult {
  const row = readSingleRow(value, admitKeys);
  const outcome = readMember(row.outcome, marketHeadcountAdmitOutcomes);
  const none = {
    companyDomain: null,
    companyName: null,
    crustCompanyId: null,
    fetchId: null,
    nextEligibleAt: null,
  };
  if (outcome === "admitted" && endpoint === "identify") {
    const name = readNullableString(row.companyName);
    const domain = readNullableString(row.companyDomain);
    if (
      name === null ||
      name.trim() === "" ||
      name.length > maximumCompanyNameLength ||
      (domain !== null &&
        (domain.trim() === "" || domain.length > maximumDomainLength)) ||
      row.fetchId !== null ||
      row.crustCompanyId !== null ||
      row.nextEligibleAt !== null
    ) {
      fail();
    }
    return Object.freeze({
      ...none,
      companyDomain: domain,
      companyName: name,
      outcome,
    });
  }
  if (outcome === "admitted") {
    const crustCompanyId = row.crustCompanyId;
    if (
      typeof crustCompanyId !== "string" ||
      !crustCompanyIdPattern.test(crustCompanyId) ||
      row.companyName !== null ||
      row.companyDomain !== null ||
      row.nextEligibleAt !== null
    ) {
      fail();
    }
    return Object.freeze({
      ...none,
      crustCompanyId,
      fetchId: readUuid(row.fetchId),
      outcome,
    });
  }
  if (
    row.fetchId !== null ||
    row.companyName !== null ||
    row.companyDomain !== null ||
    row.crustCompanyId !== null
  ) {
    fail();
  }
  if (outcome === "waiting") {
    return Object.freeze({
      ...none,
      nextEligibleAt: readDate(row.nextEligibleAt).toISOString(),
      outcome,
    });
  }
  if (row.nextEligibleAt !== null) fail();
  return Object.freeze({ ...none, outcome });
}

function readOutcomeOnly<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  const row = readSingleRow(value, ["outcome"]);
  return Object.freeze({ outcome: readMember(row.outcome, allowed) });
}

function readSettlement(value: unknown) {
  const row = readSingleRow(value, settleKeys);
  const outcome = readMember(row.outcome, marketHeadcountSettleOutcomes);
  const pointCount = readNullableInteger(row.pointCount, 0, maximumPoints);
  if ((pointCount !== null) !== (outcome === "completed")) fail();
  return Object.freeze({ outcome, pointCount });
}

function readDeadLetter(
  value: unknown,
): DeadLetterMarketHeadcountBackfillPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(row.outcome, marketHeadcountDeadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

function readQueue(value: unknown) {
  const row = readSingleRow(value, queueKeys);
  const outcome = readMember(row.outcome, marketHeadcountQueueOutcomes);
  const automaticRequestId = readNullableUuid(row.automaticRequestId);
  const automaticCompanyCount = readNullableInteger(
    row.automaticCompanyCount,
    1,
    10_000,
  );
  if ((automaticRequestId === null) !== (automaticCompanyCount === null)) {
    fail();
  }
  const continuedCount = readInteger(row.continuedCount, 0, maximumCount);
  if (
    (outcome === "queued") !==
    (continuedCount > 0 || automaticRequestId !== null)
  ) {
    fail();
  }
  return Object.freeze({
    automaticCompanyCount,
    automaticRequestId,
    continuedCount,
    outcome,
  });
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

function requireInteger(
  value: number,
  minimum: number,
  maximum: number,
): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error();
  }
  return value;
}

/** The identity operands, checked before anything is sent. */
function identityOperands(command: RecordMarketCompanyIdentityCommand) {
  const base = {
    claimToken: requireUuid(command.claimToken),
    jobId: requireUuid(command.jobId),
    marketCompanyId: requireUuid(command.marketCompanyId),
  };
  if (command.outcome === "unresolved") {
    return {
      ...base,
      confidence: null,
      crustCompanyId: null,
      industries: null,
      outcome: command.outcome,
      reasonCode: requireMember(command.reasonCode, unresolvedReasons),
    };
  }
  const industries = command.industries.map((industry) => {
    if (
      industry !== industry.trim() ||
      industry.length < 1 ||
      industry.length > maximumIndustryLength
    ) {
      throw new Error();
    }
    return industry;
  });
  if (
    industries.length > maximumIndustries ||
    !crustCompanyIdPattern.test(command.crustCompanyId) ||
    !Number.isFinite(command.confidence) ||
    command.confidence < 0 ||
    command.confidence > 1
  ) {
    throw new Error();
  }
  return {
    ...base,
    confidence: command.confidence,
    crustCompanyId: command.crustCompanyId,
    industries,
    outcome: command.outcome,
    reasonCode: null,
  };
}

/** The settlement operands, checked before anything is sent. */
function settleOperands(command: SettleMarketHeadcountFetchCommand) {
  const base = {
    claimToken: requireUuid(command.claimToken),
    fetchId: requireUuid(command.fetchId),
    jobId: requireUuid(command.jobId),
    outcome: requireMember(command.outcome, marketHeadcountFetchResults),
  };
  const errorCode = (
    value: MarketHeadcountProviderErrorCode | null,
  ): string | null =>
    value === null
      ? null
      : requireMember(value, marketHeadcountProviderErrorCodes);
  switch (command.outcome) {
    case "completed": {
      if (command.points.length > maximumPoints) throw new Error();
      const points = command.points.map((point) => {
        if (
          !observedOnPattern.test(point.observedOn) ||
          !Number.isSafeInteger(point.headcount) ||
          point.headcount < 0 ||
          point.headcount > maximumHeadcount
        ) {
          throw new Error();
        }
        return { headcount: point.headcount, observedOn: point.observedOn };
      });
      return {
        ...base,
        creditsUsedMilli:
          command.creditsUsedMilli === null
            ? null
            : requireInteger(command.creditsUsedMilli, 0, maximumCredits),
        errorCode: null,
        pointsJson: JSON.stringify(points),
        retryAfterMs: null,
      };
    }
    case "refused":
      return {
        ...base,
        creditsUsedMilli: null,
        errorCode: errorCode(command.errorCode),
        pointsJson: null,
        retryAfterMs:
          command.retryAfterMs === null
            ? null
            : requireInteger(
                command.retryAfterMs,
                0,
                maximumRetryAfterMilliseconds,
              ),
      };
    case "failed":
      return {
        ...base,
        creditsUsedMilli: requireInteger(
          command.creditsUsedMilli,
          0,
          maximumCredits,
        ),
        errorCode: errorCode(command.errorCode),
        pointsJson: null,
        retryAfterMs: null,
      };
    case "ambiguous":
      return {
        ...base,
        creditsUsedMilli:
          command.creditsUsedMilli === null
            ? null
            : requireInteger(command.creditsUsedMilli, 0, maximumCredits),
        errorCode: errorCode(command.errorCode),
        pointsJson: null,
        retryAfterMs: null,
      };
    case "not_sent":
      return {
        ...base,
        creditsUsedMilli: null,
        errorCode: errorCode(command.errorCode),
        pointsJson: null,
        retryAfterMs: null,
      };
  }
}

/**
 * The worker doors of the market headcount backfill: claim, admit, record an
 * identity, settle a fetch, release, complete, dead-letter and the daily queue.
 */
export function createMarketHeadcountBackfillWorkerRepository(
  execute: MarketHeadcountBackfillQueryExecutor,
  createError: TriageErrorFactory,
): MarketHeadcountBackfillWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  const port: MarketHeadcountBackfillWorkerPort = {
    claimMarketHeadcountBackfill: (command) =>
      run(async () => {
        const jobId = requireUuid(command.jobId);
        const outboxEventId = requireUuid(command.outboxEventId);
        const after =
          command.afterMarketCompanyId === null
            ? null
            : requireUuid(command.afterMarketCompanyId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.request_status as "requestStatus",
            pg_catalog.to_jsonb(claimed.batch_company_ids) as "batchCompanyIds"
          from private.claim_market_headcount_backfill(
            ${jobId}::pg_catalog.uuid, ${outboxEventId}::pg_catalog.uuid,
            ${after}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    admitMarketBackfillFetch: (command) =>
      run(async () => {
        const jobId = requireUuid(command.jobId);
        const claimToken = requireUuid(command.claimToken);
        const marketCompanyId = requireUuid(command.marketCompanyId);
        const endpoint = requireMember(
          command.endpoint,
          marketHeadcountEndpoints,
        );
        const rows = await execute`
          select admitted.outcome, admitted.fetch_id as "fetchId",
            admitted.company_name as "companyName",
            admitted.company_domain as "companyDomain",
            admitted.crust_company_id as "crustCompanyId",
            admitted.next_eligible_at as "nextEligibleAt"
          from private.admit_market_backfill_fetch(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${marketCompanyId}::pg_catalog.uuid, ${endpoint}::pg_catalog.text) as admitted
        `;
        return readAdmission(rows, endpoint);
      }),
    recordMarketCompanyIdentity: (command) =>
      run(async () => {
        const operands = identityOperands(command);
        const rows = await execute`
          select recorded.outcome
          from private.record_market_company_identity(
            ${operands.jobId}::pg_catalog.uuid, ${operands.claimToken}::pg_catalog.uuid,
            ${operands.marketCompanyId}::pg_catalog.uuid, ${operands.outcome}::pg_catalog.text,
            ${operands.crustCompanyId}::pg_catalog.text,
            ${operands.industries}::pg_catalog.text[],
            ${operands.confidence}::pg_catalog.numeric,
            ${operands.reasonCode}::pg_catalog.text) as recorded
        `;
        return readOutcomeOnly(rows, marketHeadcountIdentityOutcomes);
      }),
    settleMarketHeadcountFetch: (command) =>
      run(async () => {
        const operands = settleOperands(command);
        const rows = await execute`
          select settled.outcome, settled.point_count as "pointCount"
          from private.settle_market_headcount_fetch(
            ${operands.jobId}::pg_catalog.uuid, ${operands.claimToken}::pg_catalog.uuid,
            ${operands.fetchId}::pg_catalog.uuid, ${operands.outcome}::pg_catalog.text,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.creditsUsedMilli}::pg_catalog.int8,
            ${operands.pointsJson}::pg_catalog.jsonb,
            ${operands.retryAfterMs}::pg_catalog.int8) as settled
        `;
        return readSettlement(rows);
      }),
    releaseMarketHeadcountBackfill: (command) =>
      run(async () => {
        const jobId = requireUuid(command.jobId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select released.outcome
          from private.release_market_headcount_backfill(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as released
        `;
        return readOutcomeOnly(rows, marketHeadcountReleaseOutcomes);
      }),
    completeMarketHeadcountBackfill: (command) =>
      run(async () => {
        const jobId = requireUuid(command.jobId);
        const claimToken = requireUuid(command.claimToken);
        const stopReason =
          command.stopReason === null
            ? null
            : requireMember(command.stopReason, stopReasons);
        const rows = await execute`
          select completed.outcome
          from private.complete_market_headcount_backfill(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${stopReason}::pg_catalog.text) as completed
        `;
        return readOutcomeOnly(rows, marketHeadcountCompleteOutcomes);
      }),
    deadLetterMarketHeadcountBackfill: (jobId) =>
      run(async () => {
        const id = requireUuid(jobId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_market_headcount_backfill(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
    queueMarketHeadcountBackfillRuns: () =>
      run(async () => {
        const rows = await execute`
          select queued.outcome, queued.continued_count as "continuedCount",
            queued.automatic_request_id as "automaticRequestId",
            queued.automatic_company_count as "automaticCompanyCount"
          from private.queue_market_headcount_backfill_runs() as queued
        `;
        return readQueue(rows);
      }),
  };
  return Object.freeze(port);
}
