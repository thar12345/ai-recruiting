import type {
  BeginMarketCompanyEnrichmentCommand,
  BeginMarketCompanyEnrichmentPortResult,
  ClaimedMarketCompanyEnrichment,
  ClaimMarketCompanyEnrichmentsPortResult,
  MarketCompanyEnrichmentFunctionHeadcountView,
  MarketCompanyEnrichmentFundingRoundView,
  MarketCompanyEnrichmentOpenJobsView,
  MarketCompanyEnrichmentView,
  MarketCompanyEnrichmentWorkerPort,
  ReadMarketCompanyEnrichmentPortResult,
  RecordMarketCompanyEnrichmentCommand,
  RecordMarketCompanyEnrichmentIdentityCommand,
  RecordMarketCompanyEnrichmentPortResult,
} from "@provena/application";
import {
  marketCompanyEnrichmentBeginOutcomes,
  marketCompanyEnrichmentClaimLimitMaximum,
  marketCompanyEnrichmentClaimOutcomes,
  marketCompanyEnrichmentExcludedMaximum,
  marketCompanyEnrichmentIdentityOutcomes,
  marketCompanyEnrichmentIdentityStates,
  marketCompanyEnrichmentReadOutcomes,
  marketCompanyEnrichmentRecordOutcomes,
  marketCompanyEnrichmentResultCodes,
  marketCompanyEnrichmentStages,
  marketCompanyEnrichmentStatuses,
  marketCompanyEnrichmentWorkBands,
  marketHeadcountProviderErrorCodes,
  talentFunctionKeys,
  isCrustCompanyId,
  type MarketCompanyEnrichmentIdentityOutcome,
  type MarketCompanyEnrichmentRecordPayload,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type MarketCompanyEnrichmentQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was not
 * written for is refused instead of half-read, and each outcome's fields are checked against what that
 * outcome carries. A claimed company carries ids and states, never a name; an answer that carries a key the
 * readers do not know is refused. Identifiers are normalized before any query. Nothing here logs or echoes a
 * row. The readers accept everything the tables can hold, so a row the database wrote is never refused for
 * being larger than an adapter's own limit.
 */

function fail(): never {
  throw new Error("Invalid market company enrichment database result.");
}

const maximumInterruptedPerClaim = 100;
const maximumCompaniesPerClaim = marketCompanyEnrichmentClaimLimitMaximum;
const maximumCreditsMilli = 1_000_000;
const maximumRetryAfterMs = 86_400_250;
const maximumRowsAdded = 1_000_000;
const maximumDropped = 1_000_000_000;
const maximumCount = 10_000_000;
const maximumAmountUsd = 10_000_000_000_000;
const maximumFundingRounds = 100;
const maximumFunctionPoints = 4_800;
const maximumOpenJobsPoints = 120;
const maximumDomainLength = 253;
const maximumNameLength = 300;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const roundTypePattern = /^[a-z0-9_]{1,80}$/u;
const roundKeyPattern = /^\d{4}-\d{2}-\d{2}:[a-z0-9_]{1,80}$/u;

const claimKeys = ["outcome", "interruptedCount", "companies"] as const;
const claimedCompanyKeys = [
  "marketCompanyId",
  "band",
  "identity",
  "crustCompanyId",
] as const;
const beginKeys = [
  "outcome",
  "fetchId",
  "companyName",
  "companyDomain",
  "crustCompanyId",
  "nextEligibleAt",
] as const;
const identityKeys = ["outcome"] as const;
const recordKeys = ["outcome", "rowsAdded"] as const;
const readKeys = ["outcome", "enrichmentJson"] as const;
const enrichmentJsonKeys = [
  "lastFetch",
  "lastCompletedAt",
  "fundingRounds",
  "functionHeadcount",
  "openJobs",
] as const;
const lastFetchKeys = [
  "periodMonth",
  "stage",
  "status",
  "resultCode",
  "settledAt",
] as const;
const roundJsonKeys = [
  "roundKey",
  "announcedOn",
  "roundType",
  "amountUsd",
  "leadInvestors",
  "observedAt",
] as const;
const functionJsonKeys = [
  "functionKey",
  "providerLabel",
  "periodMonth",
  "observedOn",
  "headcount",
  "observedAt",
] as const;
const openJobsJsonKeys = [
  "periodMonth",
  "observedOn",
  "openJobs",
  "observedAt",
] as const;

function requireUuid(value: unknown): string {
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
  value: unknown,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error();
  }
  return value;
}

function requireNullableInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  return value === null ? null : requireInteger(value, minimum, maximum);
}

function readNull(value: unknown): void {
  if (value !== null) fail();
}

function readDay(value: unknown): string {
  if (typeof value !== "string" || !dayPattern.test(value)) fail();
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    fail();
  }
  return value;
}

function readCrustId(value: unknown): string {
  if (typeof value !== "string" || !isCrustCompanyId(value)) fail();
  return value;
}

function readClaimedCompany(value: unknown): ClaimedMarketCompanyEnrichment {
  const record = readRecord(value, claimedCompanyKeys);
  const identity = readMember(
    record.identity,
    marketCompanyEnrichmentIdentityStates,
  );
  const crustCompanyId =
    identity === "known" ? readCrustId(record.crustCompanyId) : null;
  if (identity !== "known") readNull(record.crustCompanyId);
  return Object.freeze({
    band: readMember(record.band, marketCompanyEnrichmentWorkBands),
    crustCompanyId,
    identity,
    marketCompanyId: readUuid(record.marketCompanyId),
  });
}

function readClaim(value: unknown): ClaimMarketCompanyEnrichmentsPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, marketCompanyEnrichmentClaimOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.interruptedCount);
    readNull(row.companies);
    return Object.freeze({ outcome });
  }
  const interruptedCount = readInteger(
    row.interruptedCount,
    0,
    maximumInterruptedPerClaim,
  );
  if (!Array.isArray(row.companies)) fail();
  if (row.companies.length > maximumCompaniesPerClaim) fail();
  const companies = row.companies.map(readClaimedCompany);
  if (
    new Set(companies.map((company) => company.marketCompanyId)).size !==
    companies.length
  ) {
    fail();
  }
  if (outcome === "empty") {
    if (companies.length !== 0) fail();
    return Object.freeze({
      companies: Object.freeze([]) as readonly [],
      interruptedCount,
      outcome,
    });
  }
  if (companies.length === 0) fail();
  return Object.freeze({
    companies: Object.freeze(companies),
    interruptedCount,
    outcome,
  });
}

function readBegin(
  value: unknown,
  stage: BeginMarketCompanyEnrichmentCommand["stage"],
): BeginMarketCompanyEnrichmentPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, marketCompanyEnrichmentBeginOutcomes);
  const none = {
    companyDomain: null,
    companyName: null,
    crustCompanyId: null,
    fetchId: null,
    nextEligibleAt: null,
  };
  if (outcome === "admitted") {
    readNull(row.nextEligibleAt);
    if (stage === "identify") {
      const companyName = readString(row.companyName);
      const companyDomain = readNullableString(row.companyDomain);
      if (
        companyName === "" ||
        companyName.length > maximumNameLength ||
        (companyDomain !== null &&
          (companyDomain === "" || companyDomain.length > maximumDomainLength))
      ) {
        fail();
      }
      readNull(row.fetchId);
      readNull(row.crustCompanyId);
      return Object.freeze({
        ...none,
        companyDomain,
        companyName,
        outcome,
      });
    }
    readNull(row.companyName);
    readNull(row.companyDomain);
    return Object.freeze({
      ...none,
      crustCompanyId: readCrustId(row.crustCompanyId),
      fetchId: readUuid(row.fetchId),
      outcome,
    });
  }
  readNull(row.fetchId);
  readNull(row.companyName);
  readNull(row.companyDomain);
  readNull(row.crustCompanyId);
  if (outcome === "waiting") {
    return Object.freeze({
      ...none,
      nextEligibleAt: readDate(row.nextEligibleAt).toISOString(),
      outcome,
    });
  }
  readNull(row.nextEligibleAt);
  return Object.freeze({ ...none, outcome });
}

function readIdentity(
  value: unknown,
): Readonly<{ outcome: MarketCompanyEnrichmentIdentityOutcome }> {
  const row = readSingleRow(value, identityKeys);
  return Object.freeze({
    outcome: readMember(row.outcome, marketCompanyEnrichmentIdentityOutcomes),
  });
}

function readRecorded(
  value: unknown,
  completed: boolean,
): RecordMarketCompanyEnrichmentPortResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(
    row.outcome,
    marketCompanyEnrichmentRecordOutcomes,
  );
  if (outcome === "recorded" && completed) {
    return Object.freeze({
      outcome,
      rowsAdded: readInteger(row.rowsAdded, 0, maximumRowsAdded),
    });
  }
  readNull(row.rowsAdded);
  return Object.freeze({ outcome, rowsAdded: null });
}

function readInvestors(value: unknown): readonly string[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 10) fail();
  return Object.freeze(
    value.map((name) => {
      if (
        typeof name !== "string" ||
        name !== name.trim() ||
        name.length < 1 ||
        name.length > 200
      ) {
        fail();
      }
      return name;
    }),
  );
}

function readRound(value: unknown): MarketCompanyEnrichmentFundingRoundView {
  const record = readRecord(value, roundJsonKeys);
  const roundKey = readString(record.roundKey);
  const announcedOn = readDay(record.announcedOn);
  const roundType = readString(record.roundType);
  if (
    !roundKeyPattern.test(roundKey) ||
    !roundTypePattern.test(roundType) ||
    roundKey !== `${announcedOn}:${roundType}`
  ) {
    fail();
  }
  return Object.freeze({
    amountUsd:
      record.amountUsd === null
        ? null
        : readInteger(record.amountUsd, 0, maximumAmountUsd),
    announcedOn,
    leadInvestors: readInvestors(record.leadInvestors),
    observedAt: new Date(readTimestampText(record.observedAt)),
    roundKey,
    roundType,
  });
}

function readFunctionPoint(
  value: unknown,
): MarketCompanyEnrichmentFunctionHeadcountView {
  const record = readRecord(value, functionJsonKeys);
  const label = readString(record.providerLabel);
  if (label !== label.trim() || label.length < 1 || label.length > 100) fail();
  return Object.freeze({
    functionKey: readMember(record.functionKey, talentFunctionKeys),
    headcount: readInteger(record.headcount, 0, maximumCount),
    observedAt: new Date(readTimestampText(record.observedAt)),
    observedOn: readDay(record.observedOn),
    periodMonth: readDay(record.periodMonth),
    providerLabel: label,
  });
}

function readOpenJobsPoint(
  value: unknown,
): MarketCompanyEnrichmentOpenJobsView {
  const record = readRecord(value, openJobsJsonKeys);
  return Object.freeze({
    observedAt: new Date(readTimestampText(record.observedAt)),
    observedOn: readDay(record.observedOn),
    openJobs: readInteger(record.openJobs, 0, maximumCount),
    periodMonth: readDay(record.periodMonth),
  });
}

function readLastFetch(
  value: unknown,
): MarketCompanyEnrichmentView["lastFetch"] {
  if (value === null) return null;
  const record = readRecord(value, lastFetchKeys);
  const settledAt = readNullableTimestampText(record.settledAt);
  const status = readMember(record.status, marketCompanyEnrichmentStatuses);
  if ((status === "dispatching") !== (settledAt === null)) fail();
  return Object.freeze({
    periodMonth: readDay(record.periodMonth),
    resultCode: readNullableMember(
      record.resultCode,
      marketCompanyEnrichmentResultCodes,
    ),
    settledAt: settledAt === null ? null : new Date(settledAt),
    stage: readMember(record.stage, marketCompanyEnrichmentStages),
    status,
  });
}

function readEnrichment(value: unknown): MarketCompanyEnrichmentView {
  const record = readRecord(value, enrichmentJsonKeys);
  if (
    !Array.isArray(record.fundingRounds) ||
    !Array.isArray(record.functionHeadcount) ||
    !Array.isArray(record.openJobs)
  ) {
    fail();
  }
  const lastCompletedAt = readNullableTimestampText(record.lastCompletedAt);
  return Object.freeze({
    functionHeadcount: Object.freeze(
      record.functionHeadcount.map(readFunctionPoint),
    ),
    fundingRounds: Object.freeze(record.fundingRounds.map(readRound)),
    lastCompletedAt:
      lastCompletedAt === null ? null : new Date(lastCompletedAt),
    lastFetch: readLastFetch(record.lastFetch),
    openJobs: Object.freeze(record.openJobs.map(readOpenJobsPoint)),
  });
}

function readLoaded(value: unknown): ReadMarketCompanyEnrichmentPortResult {
  const row = readSingleRow(value, readKeys);
  const outcome = readMember(row.outcome, marketCompanyEnrichmentReadOutcomes);
  if (outcome === "not_found") {
    readNull(row.enrichmentJson);
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    enrichment: readEnrichment(row.enrichmentJson),
    outcome,
  });
}

function identityOperands(
  command: RecordMarketCompanyEnrichmentIdentityCommand,
) {
  const marketCompanyId = requireUuid(command.marketCompanyId);
  switch (command.outcome) {
    case "resolved": {
      if (
        typeof command.confidence !== "number" ||
        !(command.confidence >= 0 && command.confidence <= 1) ||
        !Array.isArray(command.industries) ||
        command.industries.length > 10 ||
        command.industries.some(
          (industry) =>
            typeof industry !== "string" ||
            industry !== industry.trim() ||
            industry.length < 1 ||
            industry.length > 100,
        ) ||
        !isCrustCompanyId(command.crustCompanyId)
      ) {
        throw new Error();
      }
      return {
        confidence: command.confidence,
        crustCompanyId: command.crustCompanyId,
        industries: [...command.industries],
        marketCompanyId,
        outcome: command.outcome,
        reasonCode: null,
      };
    }
    case "not_found":
      return {
        confidence: null,
        crustCompanyId: null,
        industries: null,
        marketCompanyId,
        outcome: command.outcome,
        reasonCode: requireMember(command.reasonCode, [
          "no_confident_match",
          "name_refused",
        ] as const),
      };
    case "unresolved":
      return {
        confidence: null,
        crustCompanyId: null,
        industries: null,
        marketCompanyId,
        outcome: command.outcome,
        reasonCode: requireMember(command.reasonCode, [
          "ambiguous_match",
          "identity_conflict",
        ] as const),
      };
  }
}

function recordOperands(command: RecordMarketCompanyEnrichmentCommand) {
  const fetchId = requireUuid(command.fetchId);
  const base = {
    creditsUsedMilli: null as number | null,
    errorCode: null as string | null,
    fetchId,
    observations: null as string | null,
    retryAfterMs: null as number | null,
  };
  switch (command.outcome) {
    case "completed":
      return {
        ...base,
        creditsUsedMilli: requireNullableInteger(
          command.creditsUsedMilli,
          0,
          maximumCreditsMilli,
        ),
        observations: payloadJson(command.observations),
        outcome: command.outcome,
      };
    case "not_found":
      return {
        ...base,
        creditsUsedMilli: requireNullableInteger(
          command.creditsUsedMilli,
          0,
          maximumCreditsMilli,
        ),
        outcome: command.outcome,
      };
    case "refused":
      return {
        ...base,
        errorCode: requireMember(
          command.errorCode,
          marketHeadcountProviderErrorCodes,
        ),
        outcome: command.outcome,
        retryAfterMs: requireNullableInteger(
          command.retryAfterMs,
          0,
          maximumRetryAfterMs,
        ),
      };
    case "failed":
      return {
        ...base,
        creditsUsedMilli: requireInteger(
          command.creditsUsedMilli,
          0,
          maximumCreditsMilli,
        ),
        errorCode: requireMember(
          command.errorCode,
          marketHeadcountProviderErrorCodes,
        ),
        outcome: command.outcome,
      };
    case "ambiguous":
      return {
        ...base,
        creditsUsedMilli: requireNullableInteger(
          command.creditsUsedMilli,
          0,
          maximumCreditsMilli,
        ),
        errorCode: requireMember(
          command.errorCode,
          marketHeadcountProviderErrorCodes,
        ),
        outcome: command.outcome,
      };
    case "not_sent":
      return {
        ...base,
        errorCode:
          command.errorCode === null
            ? null
            : requireMember(
                command.errorCode,
                marketHeadcountProviderErrorCodes,
              ),
        outcome: command.outcome,
      };
  }
}

/**
 * The payload the record door takes, with its exact keys and sizes checked before anything is sent. The
 * database checks every value again, and a payload it refuses is settled as payload_refused.
 */
function payloadJson(payload: MarketCompanyEnrichmentRecordPayload): string {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.fundingRounds) ||
    !Array.isArray(payload.functionHeadcount) ||
    !Array.isArray(payload.openJobs) ||
    payload.fundingRounds.length > maximumFundingRounds ||
    payload.functionHeadcount.length > maximumFunctionPoints ||
    payload.openJobs.length > maximumOpenJobsPoints
  ) {
    throw new Error();
  }
  requireInteger(payload.droppedCount, 0, maximumDropped);
  return JSON.stringify({
    droppedCount: payload.droppedCount,
    functionHeadcount: payload.functionHeadcount.map((point) => ({
      functionKey: point.functionKey,
      headcount: point.headcount,
      observedOn: point.observedOn,
      periodMonth: point.periodMonth,
      providerLabel: point.providerLabel,
    })),
    functionHeadcountStatus: payload.functionHeadcountStatus,
    fundingRounds: payload.fundingRounds.map((round) => ({
      amountUsd: round.amountUsd,
      announcedOn: round.announcedOn,
      leadInvestors:
        round.leadInvestors === null ? null : [...round.leadInvestors],
      roundKey: round.roundKey,
      roundType: round.roundType,
    })),
    fundingStatus: payload.fundingStatus,
    openJobs: payload.openJobs.map((point) => ({
      observedOn: point.observedOn,
      openJobs: point.openJobs,
      periodMonth: point.periodMonth,
    })),
    openJobsStatus: payload.openJobsStatus,
  });
}

export function createMarketCompanyEnrichmentRepository(
  execute: MarketCompanyEnrichmentQueryExecutor,
  createError: () => Error,
): MarketCompanyEnrichmentWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimMarketCompanyEnrichments: (
      command: Parameters<
        MarketCompanyEnrichmentWorkerPort["claimMarketCompanyEnrichments"]
      >[0],
    ) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          marketCompanyEnrichmentClaimLimitMaximum,
        );
        if (
          !Array.isArray(command.excludedMarketCompanyIds) ||
          command.excludedMarketCompanyIds.length >
            marketCompanyEnrichmentExcludedMaximum
        ) {
          throw new Error();
        }
        const excluded = command.excludedMarketCompanyIds.map(requireUuid);
        const rows = await execute`
          select claimed.outcome, claimed.interrupted_count as "interruptedCount",
            claimed.companies
          from private.claim_market_company_enrichments(
            ${limit}::pg_catalog.int4, ${excluded}::pg_catalog.uuid[]) as claimed
        `;
        return readClaim(rows);
      }),

    beginMarketCompanyEnrichment: (
      command: BeginMarketCompanyEnrichmentCommand,
    ) =>
      run(async () => {
        const stage = requireMember(
          command.stage,
          marketCompanyEnrichmentStages,
        );
        const crustCompanyId =
          stage === "identify"
            ? null
            : isCrustCompanyId(command.crustCompanyId)
              ? command.crustCompanyId
              : null;
        if ((stage === "enrich") !== (crustCompanyId !== null))
          throw new Error();
        if (stage === "identify" && command.crustCompanyId !== null) {
          throw new Error();
        }
        const rows = await execute`
          select begun.outcome, begun.fetch_id as "fetchId",
            begun.company_name as "companyName", begun.company_domain as "companyDomain",
            begun.crust_company_id as "crustCompanyId",
            begun.next_eligible_at as "nextEligibleAt"
          from private.begin_market_company_enrichment(
            ${requireUuid(command.marketCompanyId)}::pg_catalog.uuid,
            ${stage}::pg_catalog.text, ${crustCompanyId}::pg_catalog.text) as begun
        `;
        return readBegin(rows, stage);
      }),

    recordMarketCompanyEnrichmentIdentity: (
      command: RecordMarketCompanyEnrichmentIdentityCommand,
    ) =>
      run(async () => {
        const operands = identityOperands(command);
        const rows = await execute`
          select recorded.outcome
          from private.record_market_company_enrichment_identity(
            ${operands.marketCompanyId}::pg_catalog.uuid, ${operands.outcome}::pg_catalog.text,
            ${operands.crustCompanyId}::pg_catalog.text, ${operands.confidence}::pg_catalog.numeric,
            ${operands.industries}::pg_catalog.text[], ${operands.reasonCode}::pg_catalog.text) as recorded
        `;
        return readIdentity(rows);
      }),

    recordMarketCompanyEnrichment: (
      command: RecordMarketCompanyEnrichmentCommand,
    ) =>
      run(async () => {
        const operands = recordOperands(command);
        const rows = await execute`
          select recorded.outcome, recorded.rows_added as "rowsAdded"
          from private.record_market_company_enrichment(
            ${operands.fetchId}::pg_catalog.uuid, ${operands.outcome}::pg_catalog.text,
            ${operands.errorCode}::pg_catalog.text, ${operands.creditsUsedMilli}::pg_catalog.int8,
            ${operands.retryAfterMs}::pg_catalog.int8,
            ${operands.observations}::pg_catalog.jsonb) as recorded
        `;
        return readRecorded(rows, operands.outcome === "completed");
      }),

    readMarketCompanyEnrichment: (marketCompanyId: string) =>
      run(async () => {
        const rows = await execute`
          select loaded.outcome, loaded.enrichment_json as "enrichmentJson"
          from private.read_market_company_enrichment(
            ${requireUuid(marketCompanyId)}::pg_catalog.uuid) as loaded
        `;
        return readLoaded(rows);
      }),
  });
}
