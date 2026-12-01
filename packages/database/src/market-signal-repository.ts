import type {
  ApplyMarketCompanySignalsCommand,
  ApplyMarketCompanySignalsResult,
  MarketSignalCompanyInputs,
  MarketSignalPort,
  MarketSignalReadQuery,
  MarketSignalReadResult,
} from "@provena/application";
import {
  marketCompanyEnrichmentAmountMaximum,
  marketCompanyEnrichmentCountMaximum,
  marketCompanyEnrichmentLabelLengthMaximum,
  marketCompanyEnrichmentLabelMaximum,
  marketCompanyEnrichmentMonthMaximum,
  marketCompanyEnrichmentRoundMaximum,
  marketSignalApplyOutcomes,
  marketSignalDataRuleKinds,
  marketSignalDerivationSchemaVersion,
  marketSignalFunctionKeys,
  marketSignalFunctionKinds,
  marketSignalFunctionRequiredKinds,
  marketSignalKinds,
  marketSignalOrigins,
  marketSignalReadOutcomes,
  marketSignalRoundTokenPattern,
  marketSignalRuleSlots,
  marketSignalRuleVersionPattern,
  marketSignalStrengths,
  parseMarketSignalRules,
  talentFunctionKeys,
  type MarketCompanyEnrichmentFacts,
  type MarketFundingFact,
  type MarketHeadcountPoint,
  type MarketSignalFunctionKey,
  type MarketSignalKind,
  type MarketSignalRecord,
  type MarketSignalRules,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableString,
  readRows,
  readString,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type MarketSignalQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this
 * adapter was not written for is refused instead of half-read, and each outcome's fields are
 * checked against what that outcome carries. The documents the read door builds (the headcount
 * points, the funding and the signals) are checked key by key, and the rules are read by the
 * domain's own parser, which is the only reader of them. The days come back as text, which is
 * how the database writes a date, so no driver converts one. Nothing here logs or echoes a row:
 * the points and the funding are a company's figures.
 */

const maximumPageSize = 50;
const maximumCount = 2_147_483_647;
const maximumScore = 10_000;
const maximumHeadcount = 10_000_000;
const maximumDerivationBytes = 65_536;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const fingerprintPattern = /^[0-9a-f]{32}$/u;
const headcountProviders = ["crust", "exa"] as const;

const readKeys = [
  "outcome",
  "asOf",
  "policyVersionId",
  "rulesJson",
  "marketCompanyId",
  "trackingStatus",
  "listedOn",
  "inputFingerprint",
  "pointsJson",
  "fundingJson",
  "signalsJson",
  "enrichmentJson",
  "hasMore",
  "remainingCount",
] as const;
const applyKeys = [
  "outcome",
  "gainedCount",
  "lostCount",
  "opennessScore",
] as const;
const pointKeys = ["provider", "observedOn", "headcount"] as const;
const fundingKeys = [
  "snapshotOn",
  "lastRoundToken",
  "lastRoundOn",
  "fundingTotalUsd",
] as const;
const enrichmentKeys = [
  "fundingStoredOn",
  "functionHeadcountStoredOn",
  "openJobsStoredOn",
  "fundingRounds",
  "functionHeadcount",
  "openJobs",
] as const;
const roundKeys = ["announcedOn", "roundType", "amountUsd"] as const;
const teamPointKeys = [
  "functionKey",
  "providerLabel",
  "periodMonth",
  "observedOn",
  "headcount",
] as const;
const openJobsKeys = ["periodMonth", "observedOn", "openJobs"] as const;
const signalKeys = [
  "id",
  "kind",
  "functionKey",
  "origin",
  "strength",
  "occurredOn",
  "endedOn",
  "lastConfirmedOn",
  "isLive",
  "dedupeKey",
] as const;

function hasKeys(
  value: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

function readDay(value: unknown): string {
  const day = readString(value);
  if (!dayPattern.test(day)) fail();
  return day;
}

function readNullableDay(value: unknown): string | null {
  return value === null ? null : readDay(value);
}

function readPoints(value: unknown): readonly MarketHeadcountPoint[] {
  if (!Array.isArray(value)) fail();
  return Object.freeze(
    value.map((point): MarketHeadcountPoint => {
      if (!isRecord(point) || !hasKeys(point, pointKeys)) fail();
      return Object.freeze({
        headcount: readInteger(point.headcount, 0, maximumHeadcount),
        observedOn: readDay(point.observedOn),
        provider: readMember(point.provider, headcountProviders),
      });
    }),
  );
}

function readFunding(value: unknown): MarketFundingFact | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasKeys(value, fundingKeys)) fail();
  const token = readNullableString(value.lastRoundToken);
  if (token !== null && !marketSignalRoundTokenPattern.test(token)) fail();
  return Object.freeze({
    fundingTotalUsd: readNullableInteger(value.fundingTotalUsd, 0),
    lastRoundOn: readNullableDay(value.lastRoundOn),
    lastRoundToken: token,
    snapshotOn: readDay(value.snapshotOn),
  });
}

const dataRuleKinds: readonly string[] = marketSignalDataRuleKinds;
const functionKinds: readonly string[] = marketSignalFunctionKinds;
const functionRequiredKinds: readonly string[] =
  marketSignalFunctionRequiredKinds;
const roundTypePattern = /^[a-z0-9_]{1,80}$/u;
const monthStartPattern = /^\d{4}-\d{2}-01$/u;
const maximumTeamPoints =
  marketCompanyEnrichmentMonthMaximum * marketCompanyEnrichmentLabelMaximum;

function readMonthStart(value: unknown): string {
  const day = readDay(value);
  if (!monthStartPattern.test(day)) fail();
  return day;
}

function readList(
  value: unknown,
  maximum: number,
): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value.map((item) => {
    if (!isRecord(item)) fail();
    return item;
  });
}

function requireDistinct(keys: readonly string[]): void {
  if (new Set(keys).size !== keys.length) fail();
}

/**
 * The enrichment document the read door builds, or null on a row that is not a read. Every list is
 * bounded by what one enrichment may store, and a key twice is refused, because the database returns
 * the newest observation of each key once.
 */
function readEnrichment(value: unknown): MarketCompanyEnrichmentFacts | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasKeys(value, enrichmentKeys)) fail();
  const rounds = readList(
    value.fundingRounds,
    marketCompanyEnrichmentRoundMaximum,
  ).map((round) => {
    if (!hasKeys(round, roundKeys)) fail();
    const roundType = readString(round.roundType);
    if (!roundTypePattern.test(roundType)) fail();
    return Object.freeze({
      amountUsd: readNullableInteger(
        round.amountUsd,
        0,
        marketCompanyEnrichmentAmountMaximum,
      ),
      announcedOn: readDay(round.announcedOn),
      roundType,
    });
  });
  requireDistinct(
    rounds.map((round) => `${round.announcedOn}:${round.roundType}`),
  );
  const teams = readList(value.functionHeadcount, maximumTeamPoints).map(
    (point) => {
      if (!hasKeys(point, teamPointKeys)) fail();
      const providerLabel = readString(point.providerLabel);
      if (
        providerLabel !== providerLabel.trim() ||
        [...providerLabel].length < 1 ||
        [...providerLabel].length > marketCompanyEnrichmentLabelLengthMaximum
      ) {
        fail();
      }
      return Object.freeze({
        functionKey: readMember(point.functionKey, talentFunctionKeys),
        headcount: readInteger(
          point.headcount,
          0,
          marketCompanyEnrichmentCountMaximum,
        ),
        observedOn: readDay(point.observedOn),
        periodMonth: readMonthStart(point.periodMonth),
        providerLabel,
      });
    },
  );
  requireDistinct(
    teams.map((point) => `${point.periodMonth}:${point.providerLabel}`),
  );
  const jobs = readList(
    value.openJobs,
    marketCompanyEnrichmentMonthMaximum,
  ).map((point) => {
    if (!hasKeys(point, openJobsKeys)) fail();
    return Object.freeze({
      observedOn: readDay(point.observedOn),
      openJobs: readInteger(
        point.openJobs,
        0,
        marketCompanyEnrichmentCountMaximum,
      ),
      periodMonth: readMonthStart(point.periodMonth),
    });
  });
  requireDistinct(jobs.map((point) => point.periodMonth));
  return Object.freeze({
    fundingRounds: Object.freeze(rounds),
    fundingStoredOn: readNullableDay(value.fundingStoredOn),
    functionHeadcount: Object.freeze(teams),
    functionHeadcountStoredOn: readNullableDay(value.functionHeadcountStoredOn),
    openJobs: Object.freeze(jobs),
    openJobsStoredOn: readNullableDay(value.openJobsStoredOn),
  });
}

function readSignals(value: unknown): readonly MarketSignalRecord[] {
  if (!Array.isArray(value)) fail();
  return Object.freeze(
    value.map((signal): MarketSignalRecord => {
      if (!isRecord(signal) || !hasKeys(signal, signalKeys)) fail();
      const kind: MarketSignalKind = readMember(signal.kind, marketSignalKinds);
      const origin = readMember(signal.origin, marketSignalOrigins);
      const dedupeKey = readString(signal.dedupeKey);
      const endedOn = readNullableDay(signal.endedOn);
      const lastConfirmedOn = readNullableDay(signal.lastConfirmedOn);
      const isData = origin === "data_rule";
      const functionKey =
        signal.functionKey === null
          ? null
          : readMember<MarketSignalFunctionKey>(
              signal.functionKey,
              marketSignalFunctionKeys,
            );
      if (
        isData !== dataRuleKinds.includes(kind) ||
        (functionKey !== null && !functionKinds.includes(kind)) ||
        (functionKey === null && functionRequiredKinds.includes(kind)) ||
        dedupeKey.length < 1 ||
        dedupeKey.length > 200 ||
        (isData ? lastConfirmedOn === null : lastConfirmedOn !== null) ||
        (!isData && endedOn !== null)
      ) {
        fail();
      }
      return Object.freeze({
        dedupeKey,
        endedOn,
        functionKey,
        id: readUuid(signal.id),
        isLive: readBoolean(signal.isLive),
        kind,
        lastConfirmedOn,
        occurredOn: readDay(signal.occurredOn),
        origin,
        strength: readMember(signal.strength, marketSignalStrengths),
      });
    }),
  );
}

function readCompany(
  row: Readonly<Record<string, unknown>>,
): MarketSignalCompanyInputs {
  const trackingStatus = readString(row.trackingStatus);
  if (trackingStatus !== "tracked" && trackingStatus !== "dormant") fail();
  const inputFingerprint = readString(row.inputFingerprint);
  if (!fingerprintPattern.test(inputFingerprint)) fail();
  const enrichment = readEnrichment(row.enrichmentJson);
  if (enrichment === null) fail();
  return Object.freeze({
    enrichment,
    funding: readFunding(row.fundingJson),
    inputFingerprint,
    listedOn: readNullableDay(row.listedOn),
    marketCompanyId: readUuid(row.marketCompanyId),
    points: readPoints(row.pointsJson),
    signals: readSignals(row.signalsJson),
    trackingStatus,
  });
}

type Day = Readonly<{
  asOf: string;
  policyVersionId: string;
  rules: MarketSignalRules;
  hasMore: boolean;
  remainingCount: number;
}>;

function readDayFields(row: Readonly<Record<string, unknown>>): Day {
  const rules = parseMarketSignalRules(row.rulesJson);
  if (rules === null) fail();
  return {
    asOf: readDay(row.asOf),
    hasMore: readBoolean(row.hasMore),
    policyVersionId: readUuid(row.policyVersionId),
    remainingCount: readInteger(row.remainingCount, 0, maximumCount),
    rules,
  };
}

const companyColumns = [
  "marketCompanyId",
  "trackingStatus",
  "listedOn",
  "inputFingerprint",
  "pointsJson",
  "fundingJson",
  "signalsJson",
  "enrichmentJson",
] as const;

function readInputs(value: unknown, single: boolean): MarketSignalReadResult {
  const rows = readRows(value, readKeys);
  const first = rows[0];
  if (first === undefined) fail();
  const outcome = readMember(first.outcome, marketSignalReadOutcomes);
  if (rows.some((row) => row.outcome !== outcome)) fail();

  if (outcome === "invalid_request") {
    if (
      rows.length !== 1 ||
      Object.entries(first).some(
        ([key, entry]) =>
          key !== "outcome" &&
          key !== "hasMore" &&
          key !== "remainingCount" &&
          entry !== null,
      ) ||
      first.hasMore !== false ||
      first.remainingCount !== 0
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }

  const day = readDayFields(first);
  if (outcome === "not_found" || outcome === "empty") {
    if (
      rows.length !== 1 ||
      companyColumns.some((column) => first[column] !== null) ||
      day.hasMore ||
      (outcome === "not_found" && (!single || day.remainingCount !== 0))
    ) {
      fail();
    }
    if (outcome === "not_found") return Object.freeze({ outcome });
    return Object.freeze({
      asOf: day.asOf,
      companies: Object.freeze([]),
      hasMore: false,
      outcome: "read" as const,
      policyVersionId: day.policyVersionId,
      remainingCount: day.remainingCount,
      rules: day.rules,
    });
  }

  if (single && rows.length !== 1) fail();
  const companies = rows.map((row) => {
    const rowDay = readDayFields(row);
    if (
      rowDay.asOf !== day.asOf ||
      rowDay.policyVersionId !== day.policyVersionId ||
      rowDay.hasMore !== day.hasMore ||
      rowDay.remainingCount !== day.remainingCount ||
      JSON.stringify(rowDay.rules) !== JSON.stringify(day.rules)
    ) {
      fail();
    }
    return readCompany(row);
  });
  if (
    new Set(companies.map((company) => company.marketCompanyId)).size !==
    companies.length
  ) {
    fail();
  }
  return Object.freeze({
    asOf: day.asOf,
    companies: Object.freeze(companies),
    hasMore: day.hasMore,
    outcome: "read" as const,
    policyVersionId: day.policyVersionId,
    remainingCount: day.remainingCount,
    rules: day.rules,
  });
}

function readApplied(value: unknown): ApplyMarketCompanySignalsResult {
  const rows = readRows(value, applyKeys);
  if (rows.length !== 1) fail();
  const row = rows[0]!;
  const outcome = readMember(row.outcome, marketSignalApplyOutcomes);
  if (outcome === "applied") {
    return Object.freeze({
      gainedCount: readInteger(row.gainedCount, 0, maximumCount),
      lostCount: readInteger(row.lostCount, 0, maximumCount),
      opennessScore: readInteger(row.opennessScore, 0, maximumScore),
      outcome,
    });
  }
  if (
    row.gainedCount !== 0 ||
    row.lostCount !== 0 ||
    row.opennessScore !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireNullableUuid(value: string | null): string | null {
  return value === null ? null : requireUuid(value);
}

/** The read operands, checked as the door checks them before anything is sent. */
function readOperands(query: MarketSignalReadQuery) {
  const marketCompanyId = requireNullableUuid(query.marketCompanyId);
  const afterId = requireNullableUuid(query.afterId);
  if (marketCompanyId === null) {
    if (
      query.limit === null ||
      !Number.isSafeInteger(query.limit) ||
      query.limit < 1 ||
      query.limit > maximumPageSize
    ) {
      throw new Error();
    }
  } else if (afterId !== null || query.limit !== null) {
    throw new Error();
  }
  return { afterId, limit: query.limit, marketCompanyId };
}

/** The apply operands, checked as the door checks them before anything is sent. */
function applyOperands(command: ApplyMarketCompanySignalsCommand) {
  const { derivation } = command;
  if (
    !fingerprintPattern.test(command.inputFingerprint) ||
    !dayPattern.test(command.asOf) ||
    !marketSignalRuleVersionPattern.test(command.ruleVersion) ||
    derivation.schemaVersion !== marketSignalDerivationSchemaVersion ||
    !Number.isSafeInteger(derivation.score) ||
    derivation.score < 0 ||
    derivation.score > maximumScore ||
    (derivation.rules.length !== 0 &&
      derivation.rules.length !== marketSignalRuleSlots.length)
  ) {
    throw new Error();
  }
  const derivationJson = JSON.stringify({
    liveSignalIds: derivation.liveSignalIds.map(requireUuid),
    rules: derivation.rules,
    schemaVersion: derivation.schemaVersion,
    score: derivation.score,
  });
  if (derivationJson.length > maximumDerivationBytes) throw new Error();
  return {
    asOf: command.asOf,
    derivationJson,
    inputFingerprint: command.inputFingerprint,
    marketCompanyId: requireUuid(command.marketCompanyId),
    policyVersionId: requireUuid(command.policyVersionId),
    ruleVersion: command.ruleVersion,
    rulesJson: JSON.stringify(command.rules),
  };
}

/** The two worker doors of the market signals: read what an evaluation needs, apply its result. */
export function createMarketSignalRepository(
  execute: MarketSignalQueryExecutor,
  createError: TriageErrorFactory,
): MarketSignalPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };
  const port: MarketSignalPort = {
    applyMarketCompanySignals: (command) =>
      run(async () => {
        const operands = applyOperands(command);
        const rows = await execute`
          select applied.outcome, applied.gained_count as "gainedCount",
            applied.lost_count as "lostCount",
            applied.openness_score as "opennessScore"
          from private.apply_market_company_signals(
            ${operands.marketCompanyId}::pg_catalog.uuid,
            ${operands.inputFingerprint}::pg_catalog.text,
            ${operands.asOf}::pg_catalog.date,
            ${operands.policyVersionId}::pg_catalog.uuid,
            ${operands.rulesJson}::pg_catalog.jsonb,
            ${operands.ruleVersion}::pg_catalog.text,
            ${operands.derivationJson}::pg_catalog.jsonb) as applied
        `;
        return readApplied(rows);
      }),
    readMarketSignalInputs: (query) =>
      run(async () => {
        const operands = readOperands(query);
        const rows = await execute`
          select read.outcome, read.as_of::pg_catalog.text as "asOf",
            read.policy_version_id as "policyVersionId",
            read.rules_json as "rulesJson",
            read.market_company_id as "marketCompanyId",
            read.tracking_status as "trackingStatus",
            read.listed_on::pg_catalog.text as "listedOn",
            read.input_fingerprint as "inputFingerprint",
            read.points_json as "pointsJson",
            read.funding_json as "fundingJson",
            read.signals_json as "signalsJson",
            read.enrichment_json as "enrichmentJson",
            read.has_more as "hasMore",
            read.remaining_count as "remainingCount"
          from private.read_market_signal_inputs(
            ${operands.marketCompanyId}::pg_catalog.uuid,
            ${operands.afterId}::pg_catalog.uuid,
            ${operands.limit}::pg_catalog.int4) as read
          order by read.market_company_id
        `;
        return readInputs(rows, operands.marketCompanyId !== null);
      }),
  };
  return Object.freeze(port);
}
