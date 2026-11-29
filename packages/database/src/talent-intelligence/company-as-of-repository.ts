import type {
  LoadMarketCompanyAsOfHistoriesCommand,
  LoadMarketCompanyAsOfHistoriesPortResult,
  MarketCompanyAsOfWorkerPort,
} from "@provena/application";
import {
  companyAsOfFunctionKeys,
  companyAsOfOutcomes,
  companyAsOfPairMaximum,
  findTalentIntelligencePolicySetting,
  marketCompanyAsOfTrackingStatuses,
  marketHeadcountProviders,
  type CompanyAsOfFunctionKey,
  type CompanyAsOfSettings,
  type MarketCompanyAsOfFunctionMonth,
  type MarketCompanyAsOfHeadcountPoint,
  type MarketCompanyAsOfHistory,
  type MarketCompanyAsOfRound,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readRecord,
  readSingleRow,
  readString,
  readUuid,
} from "../triage-repository-values.ts";

export type MarketCompanyAsOfQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * The door returns stored figures for the companies asked about, and every reader here refuses what it could
 * not have produced: an extra or missing key, a company that was not asked about or is missing, a team that
 * was not asked for, an untracked company that carries anything, rounds without a funding day, more
 * observations than the days asked about can have. The limits are what the tables can hold, so a row the
 * database wrote is never refused for being larger than the adapter expected. Nothing here logs or echoes a
 * row.
 */

function fail(): never {
  throw new Error("Invalid market company as of database result.");
}

const maximumPolicyVersion = 2_147_483_647;
const maximumHeadcount = 10_000_000;
const maximumLabelCount = 10_000;
const maximumTeamHeadcount = maximumHeadcount * maximumLabelCount;
const maximumAmountUsd = 10_000_000_000_000;
const maximumRoundsPerCompany = 1000;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const roundTypePattern = /^[a-z0-9_]{1,80}$/u;

const rowKeys = ["outcome", "settingsJson", "companiesJson"] as const;
const settingsKeys = [
  "policyVersion",
  "headcountToleranceMonths",
  "earlyJoinerHeadcountUnder",
  "earlyJoinerBeforeStageRank",
] as const;
const companyKeys = [
  "marketCompanyId",
  "trackingStatus",
  "listedOn",
  "fundingStoredOn",
  "rounds",
  "headcountPoints",
  "functionMonths",
] as const;
const roundKeys = ["announcedOn", "roundType", "amountUsd"] as const;
const pointKeys = ["provider", "observedOn", "headcount"] as const;
const monthKeys = [
  "functionKey",
  "periodMonth",
  "observedOn",
  "headcount",
  "labelCount",
] as const;

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !dayPattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function readDay(value: unknown): string {
  if (!isDay(value)) fail();
  return value;
}

function readNullableDay(value: unknown): string | null {
  return value === null ? null : readDay(value);
}

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value;
}

function policyBounds(key: string): { minimum: number; maximum: number } {
  const setting = findTalentIntelligencePolicySetting(key);
  if (setting === undefined) throw new Error();
  return { minimum: setting.minimum, maximum: setting.maximum };
}

function readSettings(
  value: unknown,
): Readonly<{ policyVersion: number; settings: CompanyAsOfSettings }> {
  const record = readRecord(value, settingsKeys);
  const tolerance = policyBounds("company_as_of_headcount_tolerance_months");
  const under = policyBounds("company_early_joiner_headcount_under");
  const rank = policyBounds("company_early_joiner_before_stage_rank");
  return Object.freeze({
    policyVersion: readInteger(record.policyVersion, 1, maximumPolicyVersion),
    settings: Object.freeze({
      headcountToleranceMonths: readInteger(
        record.headcountToleranceMonths,
        tolerance.minimum,
        tolerance.maximum,
      ),
      earlyJoinerHeadcountUnder: readInteger(
        record.earlyJoinerHeadcountUnder,
        under.minimum,
        under.maximum,
      ),
      earlyJoinerBeforeStageRank: readInteger(
        record.earlyJoinerBeforeStageRank,
        rank.minimum,
        rank.maximum,
      ),
    }),
  });
}

function readRound(value: unknown): MarketCompanyAsOfRound {
  const record = readRecord(value, roundKeys);
  const roundType = readString(record.roundType);
  if (!roundTypePattern.test(roundType)) fail();
  return Object.freeze({
    announcedOn: readDay(record.announcedOn),
    roundType,
    amountUsd:
      record.amountUsd === null
        ? null
        : readInteger(record.amountUsd, 0, maximumAmountUsd),
  });
}

function readPoint(value: unknown): MarketCompanyAsOfHeadcountPoint {
  const record = readRecord(value, pointKeys);
  return Object.freeze({
    provider: readMember(record.provider, marketHeadcountProviders),
    observedOn: readDay(record.observedOn),
    headcount: readInteger(record.headcount, 0, maximumHeadcount),
  });
}

function readMonth(value: unknown): MarketCompanyAsOfFunctionMonth {
  const record = readRecord(value, monthKeys);
  const periodMonth = readDay(record.periodMonth);
  if (!periodMonth.endsWith("-01")) fail();
  return Object.freeze({
    functionKey: readMember(record.functionKey, companyAsOfFunctionKeys),
    periodMonth,
    observedOn: readDay(record.observedOn),
    headcount: readInteger(record.headcount, 0, maximumTeamHeadcount),
    labelCount: readInteger(record.labelCount, 1, maximumLabelCount),
  });
}

/** What was asked of one company, so a returned observation can be held to it. */
type Asked = Readonly<{
  days: ReadonlySet<string>;
  /** The distinct days each team was asked about. */
  functions: ReadonlyMap<CompanyAsOfFunctionKey, ReadonlySet<string>>;
}>;

function readCompany(
  value: unknown,
  askedByCompany: ReadonlyMap<string, Asked>,
): MarketCompanyAsOfHistory {
  const record = readRecord(value, companyKeys);
  const marketCompanyId = readUuid(record.marketCompanyId);
  const asked = askedByCompany.get(marketCompanyId);
  if (asked === undefined) fail();
  const trackingStatus = readMember(
    record.trackingStatus,
    marketCompanyAsOfTrackingStatuses,
  );
  const listedOn = readNullableDay(record.listedOn);
  const fundingStoredOn = readNullableDay(record.fundingStoredOn);
  const rounds = readArray(record.rounds, maximumRoundsPerCompany).map(
    readRound,
  );
  const headcountPoints = readArray(
    record.headcountPoints,
    4 * asked.days.size,
  ).map(readPoint);
  const functionMonths = readArray(
    record.functionMonths,
    2 *
      [...asked.functions.values()].reduce(
        (total, days) => total + days.size,
        0,
      ),
  ).map(readMonth);

  if (trackingStatus === "untracked") {
    if (
      listedOn !== null ||
      fundingStoredOn !== null ||
      rounds.length > 0 ||
      headcountPoints.length > 0 ||
      functionMonths.length > 0
    ) {
      fail();
    }
  }
  if (rounds.length > 0 && fundingStoredOn === null) fail();
  if (
    new Set(rounds.map((round) => `${round.announcedOn}:${round.roundType}`))
      .size !== rounds.length ||
    new Set(
      headcountPoints.map((point) => `${point.provider}:${point.observedOn}`),
    ).size !== headcountPoints.length
  ) {
    fail();
  }
  const monthsSeen = new Set<string>();
  const monthsPerFunction = new Map<CompanyAsOfFunctionKey, number>();
  for (const month of functionMonths) {
    const days = asked.functions.get(month.functionKey);
    if (days === undefined) fail();
    const key = `${month.functionKey}:${month.periodMonth}`;
    if (monthsSeen.has(key)) fail();
    monthsSeen.add(key);
    const count = (monthsPerFunction.get(month.functionKey) ?? 0) + 1;
    if (count > 2 * days.size) fail();
    monthsPerFunction.set(month.functionKey, count);
  }
  return Object.freeze({
    marketCompanyId,
    trackingStatus,
    listedOn,
    fundingStoredOn,
    rounds: Object.freeze(rounds),
    headcountPoints: Object.freeze(headcountPoints),
    functionMonths: Object.freeze(functionMonths),
  });
}

type Operands = Readonly<{
  ids: readonly string[];
  days: readonly string[];
  functions: readonly (CompanyAsOfFunctionKey | null)[];
  asked: ReadonlyMap<string, Asked>;
}>;

function operands(command: LoadMarketCompanyAsOfHistoriesCommand): Operands {
  const pairs = command.pairs;
  if (
    !Array.isArray(pairs) ||
    pairs.length < 1 ||
    pairs.length > companyAsOfPairMaximum
  ) {
    throw new Error();
  }
  const ids: string[] = [];
  const days: string[] = [];
  const functions: (CompanyAsOfFunctionKey | null)[] = [];
  const daysByCompany = new Map<string, Set<string>>();
  const functionsByCompany = new Map<
    string,
    Map<CompanyAsOfFunctionKey, Set<string>>
  >();
  for (const pair of pairs) {
    if (!isRecord(pair)) throw new Error();
    const id = normalizeUuidInput(pair.marketCompanyId);
    const day = pair.on;
    const functionKey = pair.functionKey;
    if (
      id === null ||
      !isDay(day) ||
      (functionKey !== null &&
        !(companyAsOfFunctionKeys as readonly unknown[]).includes(functionKey))
    ) {
      throw new Error();
    }
    ids.push(id);
    days.push(day);
    functions.push(functionKey as CompanyAsOfFunctionKey | null);
    if (!daysByCompany.has(id)) daysByCompany.set(id, new Set());
    daysByCompany.get(id)!.add(day);
    if (!functionsByCompany.has(id)) functionsByCompany.set(id, new Map());
    if (functionKey !== null) {
      const teams = functionsByCompany.get(id)!;
      const key = functionKey as CompanyAsOfFunctionKey;
      if (!teams.has(key)) teams.set(key, new Set());
      teams.get(key)!.add(day);
    }
  }
  const asked = new Map<string, Asked>();
  for (const [id, set] of daysByCompany) {
    asked.set(
      id,
      Object.freeze({
        days: set,
        functions: functionsByCompany.get(id) ?? new Map(),
      }),
    );
  }
  return Object.freeze({ ids, days, functions, asked });
}

function readLoaded(
  value: unknown,
  asked: ReadonlyMap<string, Asked>,
): LoadMarketCompanyAsOfHistoriesPortResult {
  const row = readSingleRow(value, rowKeys);
  const outcome = readMember(row.outcome, companyAsOfOutcomes);
  if (outcome === "invalid_request") {
    if (row.settingsJson !== null || row.companiesJson !== null) fail();
    return Object.freeze({ outcome });
  }
  const { policyVersion, settings } = readSettings(row.settingsJson);
  const companies = readArray(row.companiesJson, asked.size).map((company) =>
    readCompany(company, asked),
  );
  const returned = new Set(companies.map((company) => company.marketCompanyId));
  if (
    returned.size !== companies.length ||
    returned.size !== asked.size ||
    [...asked.keys()].some((id) => !returned.has(id))
  ) {
    fail();
  }
  return Object.freeze({
    outcome,
    policyVersion,
    settings,
    histories: Object.freeze(companies),
  });
}

export function createMarketCompanyAsOfRepository(
  execute: MarketCompanyAsOfQueryExecutor,
  createError: () => Error,
): MarketCompanyAsOfWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    loadMarketCompanyAsOfHistories: (
      command: LoadMarketCompanyAsOfHistoriesCommand,
    ) =>
      run(async () => {
        const prepared = operands(command);
        const rows = await execute`
          select loaded.outcome, loaded.settings_json as "settingsJson",
            loaded.companies_json as "companiesJson"
          from private.load_market_company_as_of(
            ${prepared.ids}::pg_catalog.uuid[], ${prepared.days}::pg_catalog.date[],
            ${prepared.functions}::pg_catalog.text[]) as loaded
        `;
        return readLoaded(rows, prepared.asked);
      }),
  });
}
