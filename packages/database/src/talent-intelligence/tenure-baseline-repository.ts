import type {
  ClaimedTenureBaselineGroup,
  ClaimTenureBaselineGroupsPortResult,
  LoadTenureBaselinesPortResult,
  StoredTenureBaselineAnswer,
  TenureBaselinePair,
  TenureBaselineWorkerPort,
  WriteTenureBaselineElement,
  WriteTenureBaselinesCommand,
  WriteTenureBaselinesPortResult,
} from "@provena/application";
import {
  companySizeBands,
  findTalentIntelligencePolicySetting,
  isTalentFunctionKey,
  talentFunctionKeys,
  tenureBaselineClaimLimitMaximum,
  tenureBaselineClaimOutcomes,
  tenureBaselineClaimReasons,
  tenureBaselineExcludedMaximum,
  tenureBaselineFunctionKeys,
  tenureBaselineGroupKey,
  tenureBaselineLevels,
  tenureBaselineLoadOutcomes,
  tenureBaselineLoadPairMaximum,
  tenureBaselineMonthsMaximum,
  tenureBaselineStatuses,
  tenureBaselineStintCountMaximum,
  tenureBaselineWriteOutcomes,
  tenureBaselineWriteSkipReasons,
  type CompanySizeBand,
  type StoredTenureBaseline,
  type TenureBaselineFunctionKey,
  type TenureBaselineLevel,
  type TenureBaselineRunSettings,
  type TenureBaselineSettings,
  type TenureHistogram,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readRecord,
  readSingleRow,
  readString,
  readUuid,
} from "../triage-repository-values.ts";

export type TenureBaselineQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was not
 * written for is refused instead of half-read. A group a claim returns carries a key, a company or a band, a
 * team, a reason, a fingerprint and a histogram of months and counts, and nothing else; a key the readers do
 * not know is refused, and so is a key that is not the one its level, company or band and team compose, a
 * histogram that is not strictly ascending, or an answer the request could not have produced. Nothing here
 * logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid tenure baseline database result.");
}

const maximumPolicyVersion = 2_147_483_647;
const monthStartPattern = /^\d{4}-(?:0[1-9]|1[0-2])-01$/u;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const fingerprintPattern = /^[0-9a-f]{32}$/u;

const claimRowKeys = [
  "outcome",
  "policyVersion",
  "settingsJson",
  "cutoffMonth",
  "groupsJson",
] as const;
const claimSettingsKeys = [
  "minCompanyStints",
  "minSizeBandStints",
  "maxAgeYears",
] as const;
const groupKeys = [
  "key",
  "level",
  "marketCompanyId",
  "sizeBand",
  "functionKey",
  "reason",
  "fingerprint",
  "histogram",
] as const;
const writeRowKeys = ["outcome", "written", "deleted", "skippedJson"] as const;
const skippedKeys = ["key", "reason"] as const;
const loadRowKeys = [
  "outcome",
  "policyVersion",
  "settingsJson",
  "baselinesJson",
] as const;
const loadSettingsKeys = [
  ...claimSettingsKeys,
  "typicalFromPercent",
  "longerFromPercent",
  "muchLongerFromPercent",
] as const;
const answerKeys = [
  "marketCompanyId",
  "functionKey",
  "tracked",
  "sizeBand",
  "company",
  "sizeBandBaseline",
] as const;
const storedKeys = [
  "status",
  "medianMonths",
  "stintCount",
  "computedOn",
] as const;
const elementKeys = [
  "key",
  "level",
  "marketCompanyId",
  "sizeBand",
  "functionKey",
  "action",
  "status",
  "medianMonths",
  "stintCount",
  "fingerprint",
] as const;

function bounds(key: string): { minimum: number; maximum: number } {
  const setting = findTalentIntelligencePolicySetting(key);
  if (setting === undefined) throw new Error();
  return { minimum: setting.minimum, maximum: setting.maximum };
}

function readSetting(value: unknown, key: string): number {
  const { minimum, maximum } = bounds(key);
  return readInteger(value, minimum, maximum);
}

function readRunSettings(value: unknown): TenureBaselineRunSettings {
  const record = readRecord(value, claimSettingsKeys);
  return Object.freeze({
    minCompanyStints: readSetting(
      record.minCompanyStints,
      "tenure_baseline_min_company_stints",
    ),
    minSizeBandStints: readSetting(
      record.minSizeBandStints,
      "tenure_baseline_min_size_band_stints",
    ),
    maxAgeYears: readSetting(
      record.maxAgeYears,
      "tenure_baseline_max_age_years",
    ),
  });
}

function readAllSettings(value: unknown): TenureBaselineSettings {
  const record = readRecord(value, loadSettingsKeys);
  return Object.freeze({
    minCompanyStints: readSetting(
      record.minCompanyStints,
      "tenure_baseline_min_company_stints",
    ),
    minSizeBandStints: readSetting(
      record.minSizeBandStints,
      "tenure_baseline_min_size_band_stints",
    ),
    maxAgeYears: readSetting(
      record.maxAgeYears,
      "tenure_baseline_max_age_years",
    ),
    typicalFromPercent: readSetting(
      record.typicalFromPercent,
      "tenure_typical_from_percent",
    ),
    longerFromPercent: readSetting(
      record.longerFromPercent,
      "tenure_longer_from_percent",
    ),
    muchLongerFromPercent: readSetting(
      record.muchLongerFromPercent,
      "tenure_much_longer_from_percent",
    ),
  });
}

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

function readMonthStart(value: unknown): string {
  if (!isDay(value) || !monthStartPattern.test(value)) fail();
  return value;
}

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value;
}

function readHistogram(value: unknown): TenureHistogram {
  const entries = readArray(value, tenureBaselineMonthsMaximum);
  if (entries.length === 0) fail();
  let previous = 0;
  let total = 0;
  const histogram: (readonly [number, number])[] = [];
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) fail();
    const months = readInteger(entry[0], 1, tenureBaselineMonthsMaximum);
    const count = readInteger(entry[1], 1, tenureBaselineStintCountMaximum);
    if (months <= previous) fail();
    previous = months;
    total += count;
    if (total > tenureBaselineStintCountMaximum) fail();
    histogram.push(Object.freeze([months, count] as const));
  }
  return Object.freeze(histogram);
}

function readFunctionKey(value: unknown): TenureBaselineFunctionKey {
  return readMember(value, tenureBaselineFunctionKeys);
}

function readGroup(value: unknown): ClaimedTenureBaselineGroup {
  const record = readRecord(value, groupKeys);
  const level: TenureBaselineLevel = readMember(
    record.level,
    tenureBaselineLevels,
  );
  const functionKey = readFunctionKey(record.functionKey);
  const marketCompanyId =
    level === "company" ? readUuid(record.marketCompanyId) : null;
  const sizeBand: CompanySizeBand | null =
    level === "size_band"
      ? readMember(record.sizeBand, companySizeBands)
      : null;
  if (
    (level === "company" && record.sizeBand !== null) ||
    (level === "size_band" && record.marketCompanyId !== null)
  ) {
    fail();
  }
  const key = readString(record.key);
  if (
    key !==
    tenureBaselineGroupKey(
      level,
      level === "company" ? (marketCompanyId as string) : (sizeBand as string),
      functionKey,
    )
  ) {
    fail();
  }
  const reason = readMember(record.reason, tenureBaselineClaimReasons);
  const base = { functionKey, key, level, marketCompanyId, sizeBand };
  if (reason === "empty") {
    if (record.fingerprint !== null || record.histogram !== null) fail();
    return Object.freeze({
      ...base,
      fingerprint: null,
      histogram: null,
      reason,
    });
  }
  const fingerprint = readString(record.fingerprint);
  if (!fingerprintPattern.test(fingerprint)) fail();
  return Object.freeze({
    ...base,
    fingerprint,
    histogram: readHistogram(record.histogram),
    reason,
  });
}

function readClaim(
  value: unknown,
  limit: number,
  excluded: ReadonlySet<string>,
): ClaimTenureBaselineGroupsPortResult {
  const row = readSingleRow(value, claimRowKeys);
  const outcome = readMember(row.outcome, tenureBaselineClaimOutcomes);
  if (outcome === "invalid_request") {
    if (
      row.policyVersion !== null ||
      row.settingsJson !== null ||
      row.cutoffMonth !== null ||
      row.groupsJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  const policyVersion = readInteger(row.policyVersion, 1, maximumPolicyVersion);
  const settings = readRunSettings(row.settingsJson);
  const cutoffMonth = readMonthStart(row.cutoffMonth);
  const groups = readArray(row.groupsJson, limit).map(readGroup);
  const keys = new Set(groups.map((group) => group.key));
  if (
    keys.size !== groups.length ||
    groups.some((group) => excluded.has(group.key))
  ) {
    fail();
  }
  if (outcome === "empty") {
    if (groups.length !== 0) fail();
    return Object.freeze({
      cutoffMonth,
      groups: Object.freeze([]) as readonly [],
      outcome,
      policyVersion,
      settings,
    });
  }
  if (groups.length === 0) fail();
  return Object.freeze({
    cutoffMonth,
    groups: Object.freeze(groups),
    outcome,
    policyVersion,
    settings,
  });
}

function requireInteger(value: unknown, minimum: number, maximum: number) {
  return readInteger(value, minimum, maximum);
}

function requireMonthStart(value: unknown): string {
  if (typeof value !== "string") fail();
  return readMonthStart(value);
}

function claimOperands(
  command: Parameters<TenureBaselineWorkerPort["claimTenureBaselineGroups"]>[0],
) {
  const excludedKeys = readArray(
    command.excludedKeys,
    tenureBaselineExcludedMaximum,
  ).map(readString);
  return Object.freeze({
    excludedKeys: Object.freeze(excludedKeys),
    figuresAsOf: requireMonthStart(command.figuresAsOf),
    limit: requireInteger(command.limit, 1, tenureBaselineClaimLimitMaximum),
    ruleVersion: requireInteger(command.ruleVersion, 1, 32767),
  });
}

function serializeElement(element: WriteTenureBaselineElement) {
  const level = readMember(element.level, tenureBaselineLevels);
  const functionKey = readFunctionKey(element.functionKey);
  const action = readMember(element.action, ["upsert", "delete"] as const);
  const marketCompanyId =
    level === "company"
      ? (normalizeUuidInput(element.marketCompanyId) ?? fail())
      : null;
  const sizeBand =
    level === "size_band"
      ? readMember(element.sizeBand, companySizeBands)
      : null;
  if (
    (level === "company" && element.sizeBand !== null) ||
    (level === "size_band" && element.marketCompanyId !== null)
  ) {
    fail();
  }
  const key = tenureBaselineGroupKey(
    level,
    level === "company" ? (marketCompanyId as string) : (sizeBand as string),
    functionKey,
  );
  if (element.key !== key) fail();
  if (action === "delete") {
    if (
      element.status !== null ||
      element.medianMonths !== null ||
      element.stintCount !== null ||
      element.fingerprint !== null
    ) {
      fail();
    }
  } else {
    const status = readMember(element.status, tenureBaselineStatuses);
    readInteger(element.stintCount, 1, tenureBaselineStintCountMaximum);
    if (
      typeof element.fingerprint !== "string" ||
      !fingerprintPattern.test(element.fingerprint)
    ) {
      fail();
    }
    if (status === "usable") {
      readInteger(element.medianMonths, 1, tenureBaselineMonthsMaximum);
    } else if (element.medianMonths !== null) {
      fail();
    }
  }
  return Object.freeze({
    action,
    fingerprint: element.fingerprint,
    functionKey,
    key,
    level,
    marketCompanyId,
    medianMonths: element.medianMonths,
    sizeBand,
    status: element.status,
    stintCount: element.stintCount,
  });
}

function writeOperands(command: WriteTenureBaselinesCommand) {
  const baselines = readArray(
    command.baselines,
    tenureBaselineClaimLimitMaximum,
  );
  if (baselines.length === 0) fail();
  const serialized = (baselines as readonly WriteTenureBaselineElement[]).map(
    serializeElement,
  );
  const keys = new Set(serialized.map((element) => element.key));
  if (keys.size !== serialized.length) fail();
  // The element keys are the ones the door reads, in that order, whatever order the caller built them in.
  const document = JSON.stringify(
    serialized.map((element) =>
      Object.fromEntries(elementKeys.map((key) => [key, element[key]])),
    ),
  );
  return Object.freeze({
    keys,
    document,
    policyVersion: requireInteger(
      command.policyVersion,
      1,
      maximumPolicyVersion,
    ),
    ruleVersion: requireInteger(command.ruleVersion, 1, 32767),
    sent: serialized.length,
  });
}

function readWritten(
  value: unknown,
  sent: number,
  keys: ReadonlySet<string>,
): WriteTenureBaselinesPortResult {
  const row = readSingleRow(value, writeRowKeys);
  const outcome = readMember(row.outcome, tenureBaselineWriteOutcomes);
  if (outcome !== "written") {
    if (
      row.written !== null ||
      row.deleted !== null ||
      row.skippedJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  const written = readInteger(row.written, 0, sent);
  const deleted = readInteger(row.deleted, 0, sent);
  const skipped = readArray(row.skippedJson, sent).map((item) => {
    const record = readRecord(item, skippedKeys);
    const key = readString(record.key);
    if (!keys.has(key)) fail();
    return Object.freeze({
      key,
      reason: readMember(record.reason, tenureBaselineWriteSkipReasons),
    });
  });
  if (
    new Set(skipped.map((item) => item.key)).size !== skipped.length ||
    written + deleted + skipped.length > sent
  ) {
    fail();
  }
  return Object.freeze({
    deleted,
    outcome,
    skipped: Object.freeze(skipped),
    written,
  });
}

function loadOperands(
  command: Readonly<{ pairs: readonly TenureBaselinePair[] }>,
) {
  const pairs = readArray(command.pairs, tenureBaselineLoadPairMaximum);
  if (pairs.length === 0) fail();
  const ids: string[] = [];
  const functions: string[] = [];
  const asked = new Set<string>();
  for (const pair of pairs as readonly TenureBaselinePair[]) {
    const id = normalizeUuidInput(pair.marketCompanyId) ?? fail();
    if (!isTalentFunctionKey(pair.functionKey)) fail();
    const key = `${id}:${pair.functionKey}`;
    if (asked.has(key)) continue;
    asked.add(key);
    ids.push(id);
    functions.push(pair.functionKey);
  }
  return Object.freeze({ asked, functions, ids });
}

function readStored(value: unknown): StoredTenureBaseline | null {
  if (value === null) return null;
  const record = readRecord(value, storedKeys);
  const status = readMember(record.status, tenureBaselineStatuses);
  const medianMonths =
    status === "usable"
      ? readInteger(record.medianMonths, 1, tenureBaselineMonthsMaximum)
      : null;
  if (status === "insufficient" && record.medianMonths !== null) fail();
  return Object.freeze({
    computedOn: readDay(record.computedOn),
    medianMonths,
    status,
    stintCount: readInteger(
      record.stintCount,
      1,
      tenureBaselineStintCountMaximum,
    ),
  });
}

function readAnswer(
  value: unknown,
  asked: ReadonlySet<string>,
): StoredTenureBaselineAnswer {
  const record = readRecord(value, answerKeys);
  const marketCompanyId = readUuid(record.marketCompanyId);
  const functionKey = readMember(record.functionKey, talentFunctionKeys);
  if (!asked.has(`${marketCompanyId}:${functionKey}`)) fail();
  const tracked = readBoolean(record.tracked);
  const sizeBand = readNullableMember(record.sizeBand, companySizeBands);
  const company = readStored(record.company);
  const sizeBandBaseline = readStored(record.sizeBandBaseline);
  if (
    (!tracked &&
      (sizeBand !== null || company !== null || sizeBandBaseline !== null)) ||
    (sizeBand === null && sizeBandBaseline !== null) ||
    (functionKey === "other" && (company !== null || sizeBandBaseline !== null))
  ) {
    fail();
  }
  return Object.freeze({
    company,
    functionKey,
    marketCompanyId,
    sizeBand,
    sizeBandBaseline,
    tracked,
  });
}

function readLoaded(
  value: unknown,
  asked: ReadonlySet<string>,
): LoadTenureBaselinesPortResult {
  const row = readSingleRow(value, loadRowKeys);
  const outcome = readMember(row.outcome, tenureBaselineLoadOutcomes);
  if (outcome === "invalid_request") {
    if (
      row.policyVersion !== null ||
      row.settingsJson !== null ||
      row.baselinesJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  const policyVersion = readInteger(row.policyVersion, 1, maximumPolicyVersion);
  const settings = readAllSettings(row.settingsJson);
  const baselines = readArray(row.baselinesJson, asked.size).map((item) =>
    readAnswer(item, asked),
  );
  const returned = new Set(
    baselines.map((item) => `${item.marketCompanyId}:${item.functionKey}`),
  );
  if (returned.size !== baselines.length || returned.size !== asked.size)
    fail();
  const sorted = [...baselines].sort(
    (left, right) =>
      Number(left.marketCompanyId > right.marketCompanyId) -
        Number(left.marketCompanyId < right.marketCompanyId) ||
      Number(left.functionKey > right.functionKey) -
        Number(left.functionKey < right.functionKey),
  );
  if (sorted.some((item, index) => item !== baselines[index])) fail();
  return Object.freeze({
    baselines: Object.freeze(baselines),
    outcome,
    policyVersion,
    settings,
  });
}

export function createTenureBaselineRepository(
  execute: TenureBaselineQueryExecutor,
  createError: () => Error,
): TenureBaselineWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimTenureBaselineGroups: (
      command: Parameters<
        TenureBaselineWorkerPort["claimTenureBaselineGroups"]
      >[0],
    ) =>
      run(async () => {
        const prepared = claimOperands(command);
        const rows = await execute`
          select claimed.outcome, claimed.policy_version as "policyVersion",
            claimed.settings_json as "settingsJson",
            pg_catalog.to_char(claimed.cutoff_month, 'YYYY-MM-DD') as "cutoffMonth",
            claimed.groups_json as "groupsJson"
          from private.claim_tenure_baseline_groups(
            ${prepared.figuresAsOf}::pg_catalog.date, ${prepared.ruleVersion}::pg_catalog.int4,
            ${prepared.limit}::pg_catalog.int4, ${prepared.excludedKeys}::pg_catalog.text[]) as claimed
        `;
        return readClaim(rows, prepared.limit, new Set(prepared.excludedKeys));
      }),

    writeTenureBaselines: (command: WriteTenureBaselinesCommand) =>
      run(async () => {
        const prepared = writeOperands(command);
        const rows = await execute`
          select written.outcome, written.written, written.deleted,
            written.skipped_json as "skippedJson"
          from private.write_tenure_baselines(
            ${prepared.ruleVersion}::pg_catalog.int4, ${prepared.policyVersion}::pg_catalog.int4,
            ${prepared.document}::pg_catalog.jsonb) as written
        `;
        return readWritten(rows, prepared.sent, prepared.keys);
      }),

    loadTenureBaselines: (
      command: Parameters<TenureBaselineWorkerPort["loadTenureBaselines"]>[0],
    ) =>
      run(async () => {
        const prepared = loadOperands(command);
        const rows = await execute`
          select loaded.outcome, loaded.policy_version as "policyVersion",
            loaded.settings_json as "settingsJson", loaded.baselines_json as "baselinesJson"
          from private.load_tenure_baselines(
            ${prepared.ids}::pg_catalog.uuid[], ${prepared.functions}::pg_catalog.text[]) as loaded
        `;
        return readLoaded(rows, prepared.asked);
      }),
  });
}
