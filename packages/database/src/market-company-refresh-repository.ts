import type {
  BeginMarketCompanyRefreshPortResult,
  ClaimMarketCompanyRefreshPortResult,
  CompleteMarketCompanyRefreshCommand,
  DeadLetterMarketCompanyRefreshPortResult,
  EnqueueMarketDataRefreshPortResult,
  MarketCompanyRefreshWorkerPort,
  MarketDataRefreshPort,
} from "@provena/application";
import {
  marketCompanyRefreshBeginOutcomes,
  marketCompanyRefreshClaimOutcomes,
  marketCompanyRefreshCompleteOutcomes,
  marketCompanyRefreshDeadLetterOutcomes,
  marketCompanyRefreshFailOutcomes,
  marketCompanyRefreshFailResultCodes,
  marketCompanySnapshotErrorCodes,
  marketCompanySnapshotResults,
  marketCompanyTrackingPassOutcomes,
  marketDataRefreshEnqueueOutcomes,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNullableUuid,
  readSingleRow,
  readString,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type MarketCompanyRefreshQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read, and each
 * outcome's fields are checked against what that outcome carries. Identifiers are
 * normalized before any query. Nothing here logs or echoes a row: the Exa id and the
 * text sent to Exa are the company's name and website. This package does not import
 * `@provena/contracts`, so the shapes are checked here. The days come back as text,
 * which is how the database writes a date, so no driver converts one.
 */

function fail(): never {
  throw new Error("Invalid market company refresh database result.");
}

const maximumBatchSize = 250;
const maximumCount = 2_147_483_647;
const maximumQueryTextLength = 200;
const maximumExaCompanyIdLength = 64;
const maximumHeadcount = 10_000_000;
const maximumCostMicroUsd = 1_000_000_000;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;

/** The error codes a caller may record: the crash code is the database's own. */
const providerErrorCodes = marketCompanySnapshotErrorCodes.filter(
  (code) => code !== "lookup_interrupted",
);

const enqueueKeys = [
  "outcome",
  "runDate",
  "queuedCount",
  "capDeferredCount",
  "hasMore",
  "trackingOutcome",
  "revivedCount",
  "dormantedCount",
] as const;
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "marketCompanyId",
  "exaCompanyId",
  "queryText",
  "refreshBucket",
] as const;
const beginKeys = ["outcome", "snapshotId"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;

function readDay(value: unknown): string {
  const day = readString(value);
  if (!dayPattern.test(day)) fail();
  return day;
}

function readEnqueue(value: unknown): EnqueueMarketDataRefreshPortResult {
  const row = readSingleRow(value, enqueueKeys);
  const outcome = readMember(row.outcome, marketDataRefreshEnqueueOutcomes);
  const queuedCount = readInteger(row.queuedCount, 0, maximumBatchSize);
  const capDeferredCount = readInteger(row.capDeferredCount, 0, maximumCount);
  const revivedCount = readInteger(row.revivedCount, 0, maximumCount);
  const dormantedCount = readInteger(row.dormantedCount, 0, maximumCount);
  const hasMore = readBoolean(row.hasMore);
  if (outcome === "queued") {
    return Object.freeze({
      capDeferredCount,
      dormantedCount,
      hasMore,
      outcome,
      queuedCount,
      revivedCount,
      runDate: readDay(row.runDate),
      trackingOutcome: readMember(
        row.trackingOutcome,
        marketCompanyTrackingPassOutcomes,
      ),
    });
  }
  if (
    queuedCount !== 0 ||
    capDeferredCount !== 0 ||
    revivedCount !== 0 ||
    dormantedCount !== 0 ||
    hasMore ||
    row.trackingOutcome !== null
  ) {
    fail();
  }
  if (outcome === "already_enqueued") {
    return Object.freeze({ outcome, runDate: readDay(row.runDate) });
  }
  if (row.runDate !== null) fail();
  return Object.freeze({ outcome });
}

function readClaim(value: unknown): ClaimMarketCompanyRefreshPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, marketCompanyRefreshClaimOutcomes);
  if (outcome === "claimed") {
    const exaCompanyId = readString(row.exaCompanyId);
    const queryText = readString(row.queryText);
    if (
      exaCompanyId.trim() === "" ||
      exaCompanyId.length > maximumExaCompanyIdLength ||
      queryText.trim() === "" ||
      queryText.length > maximumQueryTextLength
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      exaCompanyId,
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      marketCompanyId: readUuid(row.marketCompanyId),
      outcome,
      queryText,
      refreshBucket: readDay(row.refreshBucket),
    });
  }
  if (
    row.claimToken !== null ||
    row.marketCompanyId !== null ||
    row.exaCompanyId !== null ||
    row.queryText !== null ||
    row.refreshBucket !== null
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

function readBegin(value: unknown): BeginMarketCompanyRefreshPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, marketCompanyRefreshBeginOutcomes);
  if (outcome === "admitted") {
    return Object.freeze({ outcome, snapshotId: readUuid(row.snapshotId) });
  }
  if (readNullableUuid(row.snapshotId) !== null) fail();
  return Object.freeze({ outcome });
}

function readOutcomeOnly<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  const row = readSingleRow(value, ["outcome"]);
  return Object.freeze({ outcome: readMember(row.outcome, allowed) });
}

function readDeadLetter(
  value: unknown,
): DeadLetterMarketCompanyRefreshPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(
    row.outcome,
    marketCompanyRefreshDeadLetterOutcomes,
  );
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

function requireNullableInteger(
  value: number | null,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error();
  }
  return value;
}

/** The record operands, checked before anything is sent. */
function completeOperands(command: CompleteMarketCompanyRefreshCommand) {
  const { record } = command;
  if (
    typeof command.release !== "boolean" ||
    typeof record.costReported !== "boolean" ||
    (record.matched !== null && typeof record.matched !== "boolean")
  ) {
    throw new Error();
  }
  const roundOn = record.lastRoundOn;
  if (roundOn !== null && !dayPattern.test(roundOn)) throw new Error();
  const roundToken = record.lastRoundToken;
  if (roundToken !== null && !roundTokenPattern.test(roundToken)) {
    throw new Error();
  }
  return {
    claimToken: requireUuid(command.claimToken),
    costMicroUsd: requireInteger(record.costMicroUsd, 0, maximumCostMicroUsd),
    costReported: record.costReported,
    errorCode:
      record.errorCode === null
        ? null
        : requireMember(record.errorCode, providerErrorCodes),
    fundingTotalUsd: requireNullableInteger(
      record.fundingTotalUsd,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    headcount: requireNullableInteger(record.headcount, 1, maximumHeadcount),
    jobRunId: requireUuid(command.jobRunId),
    lastRoundOn: roundOn,
    lastRoundToken: roundToken,
    matched: record.matched,
    release: command.release,
    snapshotId: requireUuid(command.snapshotId),
    status: requireMember(record.status, marketCompanySnapshotResults),
  };
}

/** The daily door that settles the dormancy pass once and queues the day's lookups. */
export function createMarketDataRefreshRepository(
  execute: MarketCompanyRefreshQueryExecutor,
  createError: TriageErrorFactory,
): MarketDataRefreshPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };
  const port: MarketDataRefreshPort = {
    enqueueMarketDataRefresh: (command) =>
      run(async () => {
        const batchSize = readInteger(command.batchSize, 1, maximumBatchSize);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select queued.outcome, queued.run_date::pg_catalog.text as "runDate",
            queued.queued_count as "queuedCount",
            queued.cap_deferred_count as "capDeferredCount",
            queued.has_more as "hasMore",
            queued.tracking_outcome as "trackingOutcome",
            queued.revived_count as "revivedCount",
            queued.dormanted_count as "dormantedCount"
          from private.enqueue_market_data_refresh(
            ${batchSize}::pg_catalog.int4, ${correlationId}::pg_catalog.uuid) as queued
        `;
        return readEnqueue(rows);
      }),
  };
  return Object.freeze(port);
}

/** The worker doors of one company's lookup: claim, begin, complete, fail and dead-letter. */
export function createMarketCompanyRefreshWorkerRepository(
  execute: MarketCompanyRefreshQueryExecutor,
  createError: TriageErrorFactory,
): MarketCompanyRefreshWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  const port: MarketCompanyRefreshWorkerPort = {
    claimMarketCompanyRefresh: (jobRunId) =>
      run(async () => {
        const id = requireUuid(jobRunId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.market_company_id as "marketCompanyId",
            claimed.exa_company_id as "exaCompanyId",
            claimed.query_text as "queryText",
            claimed.refresh_bucket::pg_catalog.text as "refreshBucket"
          from private.claim_market_company_refresh(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    beginMarketCompanyRefresh: (command) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select begun.outcome, begun.snapshot_id as "snapshotId"
          from private.begin_market_company_refresh(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as begun
        `;
        return readBegin(rows);
      }),
    completeMarketCompanyRefresh: (command) =>
      run(async () => {
        const operands = completeOperands(command);
        const rows = await execute`
          select completed.outcome
          from private.complete_market_company_refresh(
            ${operands.jobRunId}::pg_catalog.uuid, ${operands.claimToken}::pg_catalog.uuid,
            ${operands.snapshotId}::pg_catalog.uuid, ${operands.status}::pg_catalog.text,
            ${operands.matched}::pg_catalog.bool, ${operands.headcount}::pg_catalog.int4,
            ${operands.fundingTotalUsd}::pg_catalog.int8,
            ${operands.lastRoundToken}::pg_catalog.text,
            ${operands.lastRoundOn}::pg_catalog.date,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costReported}::pg_catalog.bool,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.release}::pg_catalog.bool) as completed
        `;
        return readOutcomeOnly(rows, marketCompanyRefreshCompleteOutcomes);
      }),
    failMarketCompanyRefresh: (command) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        if (typeof command.release !== "boolean") throw new Error();
        const resultCode =
          command.resultCode === null
            ? null
            : requireMember(
                command.resultCode,
                marketCompanyRefreshFailResultCodes,
              );
        if (command.release !== (resultCode === null)) throw new Error();
        const rows = await execute`
          select failed.outcome
          from private.fail_market_company_refresh(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${resultCode}::pg_catalog.text, ${command.release}::pg_catalog.bool) as failed
        `;
        return readOutcomeOnly(rows, marketCompanyRefreshFailOutcomes);
      }),
    deadLetterMarketCompanyRefresh: (jobRunId) =>
      run(async () => {
        const id = requireUuid(jobRunId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_market_company_refresh(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
  };
  return Object.freeze(port);
}
