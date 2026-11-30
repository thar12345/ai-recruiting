import type {
  BeginRoleTalentStudyCommand,
  BeginRoleTalentStudyPortResult,
  ClaimRoleTalentStudyPortResult,
  CompleteRoleTalentStudyCommand,
  CompleteRoleTalentStudyPortResult,
  EndRoleTalentStudyPortResult,
  LoadRoleTalentStudyPortResult,
  ReadRoleTalentStudyCompaniesPortResult,
  ReadRoleTalentStudyFeederPeersPortResult,
  RequestRoleTalentStudyForMemberPortResult,
  RequestRoleTalentStudyPortResult,
  RoleTalentStudyMemberPort,
  RoleTalentStudyPeer,
  RoleTalentStudyResultPayload,
  RoleTalentStudyView,
  RoleTalentStudyWorkerPort,
  WalkRoleTalentStudyRolesPortResult,
} from "@provena/application";
import {
  roleBrainSeniorityLevels,
  roleTalentSampleErrorCodes,
  roleTalentStudyAnswers,
  roleTalentStudyBeginOutcomes,
  roleTalentStudyClaimOutcomes,
  roleTalentStudyCompaniesOutcomes,
  roleTalentStudyCompleteOutcomes,
  roleTalentStudyComparisonMaximum,
  roleTalentStudyEndCodes,
  roleTalentStudyEndOutcomes,
  roleTalentStudyFeederFloor,
  roleTalentStudyFeederMaximum,
  roleTalentStudyIndustryKeyLengthMaximum,
  roleTalentStudyIndustryKeysMaximum,
  roleTalentStudyIndustrySources,
  roleTalentStudyWalkLimitMaximum,
  roleTalentStudyWalkOutcomes,
  roleTalentStudyLoadOutcomes,
  roleTalentStudyMemberLoadOutcomes,
  roleTalentStudyMemberRequestOutcomes,
  roleTalentStudyNamedMaximum,
  roleTalentStudyPeersOutcomes,
  roleTalentStudyQualities,
  roleTalentStudyRequestOutcomes,
  roleTalentStudyRequestReasons,
  roleTalentStudyResultCodes,
  roleTalentStudySampleMaximum,
  roleTalentStudySettingsFromPolicy,
  roleTalentStudySizeBases,
  roleTalentStudyStatuses,
  roleTalentStudyTitleMaximum,
  talentFunctionKeys,
  type RoleTalentStudySettings,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type RoleTalentStudyQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was
 * not written for is refused instead of half-read, and an outcome that carries a field it should not (or
 * lacks one it must) is refused too. A study as a caller sees it holds counts, never the reservation, the
 * cost, the key, the Member or the companies it compared with, and the readers refuse a document that
 * does. The companies read holds no name and no domain, and the reader refuses a company that carries
 * either. Nothing here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid role talent study database result.");
}

function readNull(value: unknown): void {
  if (value !== null) fail();
}

/**
 * What the companies door returned for one study that cannot be used. It is raised only for the content of
 * that read, so the reader can turn it into an answer the worker ends the study on. Every other refusal,
 * a wrong shape of the row or of the document, still raises: it would hit every study.
 */
class UnreadableCompanies extends Error {}

function unreadable(): never {
  throw new UnreadableCompanies();
}

const requestKeys = ["outcome", "studyId", "reason"] as const;
const walkKeys = ["outcome", "roleIds", "scannedCount", "finished"] as const;
const claimKeys = [
  "outcome",
  "studyId",
  "roleId",
  "briefFingerprint",
  "settingsJson",
  "interruptedCount",
] as const;
const companiesKeys = ["outcome", "companiesJson"] as const;
const companiesJsonKeys = [
  "client",
  "named",
  "unresolvedNamedCount",
  "candidates",
  "candidatesTruncated",
] as const;
const companyKeys = [
  "marketCompanyId",
  "crustCompanyId",
  "headcount",
  "industryKeys",
  "trackingStatus",
] as const;
const beginKeys = [
  "outcome",
  "crustCompanyIds",
  "sampleLimit",
  "settingsJson",
  "nextEligibleAt",
] as const;
const endKeys = ["outcome"] as const;
const completeKeys = ["outcome", "status", "resultCode"] as const;
const peersKeys = ["outcome", "peersJson"] as const;
const peerKeys = ["providerCompanyId", "companyName"] as const;
const loadKeys = ["outcome", "studyJson", "activeJson"] as const;
const studyKeys = [
  "studyId",
  "roleId",
  "quality",
  "briefFingerprint",
  "ranAt",
  "widened",
  "sizeBasis",
  "industrySource",
  "comparisonCompanyCount",
  "sampleSize",
  "poolEstimate",
  "medianRoleTenureMonths",
  "roleTenureSampleSize",
  "feeders",
  "hiddenFeederCount",
  "titles",
] as const;
const feederKeys = [
  "rank",
  "providerCompanyId",
  "marketCompanyId",
  "companyName",
  "peopleCount",
  "shareBp",
  "medianTenureMonths",
  "tenureSampleSize",
  "earlyJoinerCount",
  "earlyJoinerKnownCount",
] as const;
const titleKeys = ["normalizedTitle", "title", "peopleCount"] as const;
const activeKeys = ["studyId", "status", "requestedAt"] as const;
const settingsKeys = [
  "policyVersion",
  "role_study_max_age_days",
  "role_study_sample_limit",
  "role_study_minimum_sample",
  "role_study_feeder_minimum_people",
  "role_study_title_minimum_people",
  "role_study_minimum_companies",
  "role_study_size_range_percent",
  "role_study_reserve_micro_usd_per_result",
  "role_study_daily_limit_micro_usd",
  "role_study_peer_tracking_count",
] as const;

const fingerprintPattern = /^[0-9a-f]{64}$/u;
const crustIdPattern = /^[1-9][0-9]{0,18}$/u;
const interruptedMaximum = 100;
const claimExcludedMaximum = 500;
const candidatesMaximum = 2000;
const settingMaximum = 1_000_000_000;
const countMaximum = roleTalentStudySampleMaximum;
const monthsMaximum = 1200;
const keyMaximum = 160;
const memberKeyMaximum = 128;
const textMaximum = 300;
const domainMaximum = 2048;
const poolMaximum = Number.MAX_SAFE_INTEGER;
const clientHeadcountMaximum = 10_000_000;
const creditsMaximum = 1_000_000;
const retryAfterMaximum = 86_400_000;
const peersMaximum = 25;

function readFingerprint(value: unknown): string {
  const text = readString(value);
  if (!fingerprintPattern.test(text)) fail();
  return text;
}

function readCrustId(value: unknown): string {
  const text = readString(value);
  if (!crustIdPattern.test(text)) fail();
  return text;
}

function readJsonDate(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readText(value: unknown, maximum: number): string {
  const text = readString(value);
  const length = [...text].length;
  if (text !== text.trim() || length < 1 || length > maximum) fail();
  return text;
}

function readStringArray(value: unknown, maximum: number): readonly string[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value.map(readString);
}

function readRequest(
  value: unknown,
  allowed: readonly string[],
): RequestRoleTalentStudyPortResult &
  RequestRoleTalentStudyForMemberPortResult {
  const row = readSingleRow(value, requestKeys);
  const outcome = readMember(row.outcome, allowed as readonly string[]);
  switch (outcome) {
    case "requested": {
      const reason = readMember(row.reason, roleTalentStudyRequestReasons);
      return Object.freeze({
        outcome,
        reason,
        studyId: readUuid(row.studyId),
      }) as never;
    }
    case "already_active":
    case "already_current":
    case "recently_failed":
      readNull(row.reason);
      return Object.freeze({
        outcome,
        reason: null,
        studyId: readUuid(row.studyId),
      }) as never;
    default:
      readNull(row.studyId);
      readNull(row.reason);
      return Object.freeze({ outcome }) as never;
  }
}

function readWalk(
  value: unknown,
  scanLimit: number,
): WalkRoleTalentStudyRolesPortResult {
  const row = readSingleRow(value, walkKeys);
  const outcome = readMember(row.outcome, roleTalentStudyWalkOutcomes);
  if (outcome !== "listed") {
    readNull(row.roleIds);
    readNull(row.scannedCount);
    readNull(row.finished);
    return Object.freeze({ outcome });
  }
  if (!Array.isArray(row.roleIds)) fail();
  const roleIds = row.roleIds.map(readUuid);
  const scannedCount = readInteger(row.scannedCount, 0, scanLimit);
  const finished = readBoolean(row.finished);
  if (
    roleIds.length > scannedCount ||
    new Set(roleIds).size !== roleIds.length ||
    finished !== scannedCount < scanLimit
  ) {
    fail();
  }
  return Object.freeze({
    finished,
    outcome,
    roleIds: Object.freeze(roleIds),
    scannedCount,
  });
}

function readSettings(value: unknown): {
  policyVersion: number;
  settings: RoleTalentStudySettings;
} {
  const record = readRecord(value, settingsKeys);
  const values: Record<string, number> = {};
  for (const key of settingsKeys) {
    if (key === "policyVersion") continue;
    values[key] = readInteger(record[key], 0, settingMaximum);
  }
  return {
    policyVersion: readInteger(record.policyVersion, 1),
    settings: roleTalentStudySettingsFromPolicy(values),
  };
}

function readClaim(value: unknown): ClaimRoleTalentStudyPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, roleTalentStudyClaimOutcomes);
  if (outcome === "invalid_request") {
    for (const key of claimKeys) {
      if (key !== "outcome") readNull(row[key]);
    }
    return Object.freeze({ outcome });
  }
  const interruptedCount = readInteger(
    row.interruptedCount,
    0,
    interruptedMaximum,
  );
  if (outcome !== "claimed") {
    readNull(row.studyId);
    readNull(row.roleId);
    readNull(row.briefFingerprint);
    readNull(row.settingsJson);
    return Object.freeze({ interruptedCount, outcome });
  }
  const read = readSettings(row.settingsJson);
  return Object.freeze({
    briefFingerprint: readFingerprint(row.briefFingerprint),
    interruptedCount,
    outcome,
    policyVersion: read.policyVersion,
    roleId: readUuid(row.roleId),
    settings: read.settings,
    studyId: readUuid(row.studyId),
  });
}

/*
 * An industry key is whatever the door's `lower(btrim(label))` makes of a label, which is not what
 * JavaScript's `trim` and `toLowerCase` make of it (the database trims spaces only), so a key is checked
 * for what the door promises and not for how it was made: not empty, at most 200 characters, once each,
 * and at most 100 of them.
 */
function readCompany(value: unknown, tracked: boolean) {
  const record = readRecord(value, companyKeys);
  const keys = record.industryKeys;
  if (!Array.isArray(keys) || keys.length > roleTalentStudyIndustryKeysMaximum)
    unreadable();
  const industryKeys = keys.map((key: unknown) => {
    if (typeof key !== "string") unreadable();
    const length = [...key].length;
    if (length < 1 || length > roleTalentStudyIndustryKeyLengthMaximum)
      unreadable();
    return key;
  });
  if (new Set(industryKeys).size !== industryKeys.length) unreadable();
  const trackingStatus = readMember(record.trackingStatus, [
    "tracked",
    "dormant",
  ] as const);
  if (tracked && trackingStatus !== "tracked") unreadable();
  const crustCompanyId = readNullableString(record.crustCompanyId);
  if (crustCompanyId !== null && [...crustCompanyId].length > 64) {
    unreadable();
  }
  return Object.freeze({
    crustCompanyId,
    headcount: readNullableInteger(record.headcount, 0),
    industryKeys: Object.freeze(industryKeys),
    marketCompanyId: readUuid(record.marketCompanyId),
    trackingStatus,
  });
}

function readCompanies(value: unknown): ReadRoleTalentStudyCompaniesPortResult {
  const row = readSingleRow(value, companiesKeys);
  const outcome = readMember(row.outcome, roleTalentStudyCompaniesOutcomes);
  if (outcome !== "read") {
    readNull(row.companiesJson);
    return Object.freeze({ outcome }) as ReadRoleTalentStudyCompaniesPortResult;
  }
  const record = readRecord(row.companiesJson, companiesJsonKeys);
  if (
    !Array.isArray(record.named) ||
    record.named.length > roleTalentStudyNamedMaximum ||
    !Array.isArray(record.candidates) ||
    record.candidates.length > candidatesMaximum
  ) {
    fail();
  }
  const candidatesTruncated = readBoolean(record.candidatesTruncated);
  const unresolvedNamedCount = readInteger(
    record.unresolvedNamedCount,
    0,
    roleTalentStudyNamedMaximum,
  );
  const items = record.candidates;
  const namedItems = record.named;
  const clientItem = record.client;
  try {
    // The door takes one candidate more than it returns and sets the flag only when that one was there, so
    // a flag implies a full list and a full list does not imply the flag.
    if (candidatesTruncated && items.length !== candidatesMaximum) unreadable();
    const candidates = items.map((item: unknown) => readCompany(item, true));
    if (
      new Set(candidates.map((candidate) => candidate.marketCompanyId)).size !==
      candidates.length
    ) {
      unreadable();
    }
    return Object.freeze({
      companies: Object.freeze({
        candidates: Object.freeze(candidates),
        candidatesTruncated,
        client: clientItem === null ? null : readCompany(clientItem, false),
        named: Object.freeze(
          namedItems.map((item: unknown) => readCompany(item, false)),
        ),
        unresolvedNamedCount,
      }),
      outcome,
    });
  } catch (error) {
    if (error instanceof UnreadableCompanies) {
      return Object.freeze({ outcome: "unreadable" as const });
    }
    throw error;
  }
}

function readBegin(
  value: unknown,
  companyCount: number,
): BeginRoleTalentStudyPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, roleTalentStudyBeginOutcomes);
  switch (outcome) {
    case "admitted": {
      const ids = readStringArray(row.crustCompanyIds, companyCount);
      if (ids.length !== companyCount) fail();
      ids.forEach(readCrustId);
      readNull(row.nextEligibleAt);
      const read = readSettings(row.settingsJson);
      return Object.freeze({
        crustCompanyIds: Object.freeze([...ids]),
        outcome,
        sampleLimit: readInteger(
          row.sampleLimit,
          1,
          roleTalentStudySampleMaximum,
        ),
        settings: read.settings,
      });
    }
    case "waiting":
      readNull(row.crustCompanyIds);
      readNull(row.sampleLimit);
      readNull(row.settingsJson);
      return Object.freeze({
        nextEligibleAt: readDate(row.nextEligibleAt),
        outcome,
      });
    default:
      for (const key of beginKeys) {
        if (key !== "outcome") readNull(row[key]);
      }
      return Object.freeze({ outcome });
  }
}

function readEnd(value: unknown): EndRoleTalentStudyPortResult {
  const row = readSingleRow(value, endKeys);
  return Object.freeze({
    outcome: readMember(row.outcome, roleTalentStudyEndOutcomes),
  });
}

function readComplete(value: unknown): CompleteRoleTalentStudyPortResult {
  const row = readSingleRow(value, completeKeys);
  const outcome = readMember(row.outcome, roleTalentStudyCompleteOutcomes);
  if (outcome === "not_found" || outcome === "invalid_request") {
    readNull(row.status);
    readNull(row.resultCode);
    return Object.freeze({ outcome, resultCode: null, status: null });
  }
  const status = readMember(row.status, roleTalentStudyStatuses);
  const resultCode = readNullableMember(
    row.resultCode,
    roleTalentStudyResultCodes,
  );
  if ((status === "failed") !== (resultCode !== null)) fail();
  if (outcome === "released" && status !== "queued") fail();
  if (
    outcome === "recorded" &&
    (status === "queued" || status === "sampling")
  ) {
    fail();
  }
  return Object.freeze({ outcome, resultCode, status });
}

function readPeers(value: unknown): ReadRoleTalentStudyFeederPeersPortResult {
  const row = readSingleRow(value, peersKeys);
  const outcome = readMember(row.outcome, roleTalentStudyPeersOutcomes);
  if (outcome !== "read") {
    readNull(row.peersJson);
    return Object.freeze({
      outcome,
    }) as ReadRoleTalentStudyFeederPeersPortResult;
  }
  if (!Array.isArray(row.peersJson) || row.peersJson.length > peersMaximum) {
    fail();
  }
  const peers: RoleTalentStudyPeer[] = row.peersJson.map((item: unknown) => {
    const record = readRecord(item, peerKeys);
    return Object.freeze({
      companyName: readText(record.companyName, textMaximum),
      providerCompanyId: readCrustId(record.providerCompanyId),
    });
  });
  if (
    new Set(peers.map((peer) => peer.providerCompanyId)).size !== peers.length
  ) {
    fail();
  }
  return Object.freeze({ outcome, peers: Object.freeze(peers) });
}

function readStudy(value: unknown): RoleTalentStudyView {
  const record = readRecord(value, studyKeys);
  if (
    !Array.isArray(record.feeders) ||
    record.feeders.length > roleTalentStudyFeederMaximum ||
    !Array.isArray(record.titles) ||
    record.titles.length > roleTalentStudyTitleMaximum
  ) {
    fail();
  }
  const sampleSize = readInteger(record.sampleSize, 0, countMaximum);
  const feeders = record.feeders.map((item: unknown) => {
    const feeder = readRecord(item, feederKeys);
    const peopleCount = readInteger(
      feeder.peopleCount,
      roleTalentStudyFeederFloor,
      countMaximum,
    );
    const tenureSampleSize = readInteger(
      feeder.tenureSampleSize,
      0,
      peopleCount,
    );
    const medianTenureMonths = readNullableInteger(
      feeder.medianTenureMonths,
      0,
      monthsMaximum,
    );
    const earlyJoinerKnownCount = readInteger(
      feeder.earlyJoinerKnownCount,
      0,
      peopleCount,
    );
    if (
      peopleCount > sampleSize ||
      (medianTenureMonths === null) !== (tenureSampleSize === 0)
    ) {
      fail();
    }
    const providerCompanyId =
      feeder.providerCompanyId === null
        ? null
        : readCrustId(feeder.providerCompanyId);
    return Object.freeze({
      companyName: readText(feeder.companyName, textMaximum),
      earlyJoinerCount: readInteger(
        feeder.earlyJoinerCount,
        0,
        earlyJoinerKnownCount,
      ),
      earlyJoinerKnownCount,
      marketCompanyId: readNullableUuid(feeder.marketCompanyId),
      medianTenureMonths,
      peopleCount,
      providerCompanyId,
      rank: readInteger(feeder.rank, 1, roleTalentStudyFeederMaximum),
      shareBp: readInteger(feeder.shareBp, 0, 10_000),
      tenureSampleSize,
    });
  });
  for (const [index, feeder] of feeders.entries()) {
    const previous = feeders[index - 1];
    if (
      previous !== undefined &&
      (feeder.rank <= previous.rank ||
        feeder.peopleCount > previous.peopleCount)
    ) {
      fail();
    }
  }
  const titles = record.titles.map((item: unknown) => {
    const title = readRecord(item, titleKeys);
    return Object.freeze({
      normalizedTitle:
        title.normalizedTitle === null
          ? null
          : readText(title.normalizedTitle, roleTalentStudyTitleMaximum),
      peopleCount: readInteger(title.peopleCount, 2, countMaximum),
      title: readText(title.title, roleTalentStudyTitleMaximum),
    });
  });
  const medianRoleTenureMonths = readNullableInteger(
    record.medianRoleTenureMonths,
    0,
    monthsMaximum,
  );
  const roleTenureSampleSize = readInteger(
    record.roleTenureSampleSize,
    0,
    sampleSize,
  );
  if ((medianRoleTenureMonths === null) !== (roleTenureSampleSize === 0))
    fail();
  return Object.freeze({
    briefFingerprint: readFingerprint(record.briefFingerprint),
    comparisonCompanyCount: readInteger(
      record.comparisonCompanyCount,
      1,
      roleTalentStudyComparisonMaximum,
    ),
    feeders: Object.freeze(feeders),
    hiddenFeederCount: readInteger(record.hiddenFeederCount, 0, countMaximum),
    industrySource: readMember(
      record.industrySource,
      roleTalentStudyIndustrySources,
    ),
    medianRoleTenureMonths,
    poolEstimate: readNullableInteger(record.poolEstimate, 0, poolMaximum),
    quality: readMember(record.quality, roleTalentStudyQualities),
    ranAt: readJsonDate(record.ranAt),
    roleId: readUuid(record.roleId),
    roleTenureSampleSize,
    sampleSize,
    sizeBasis: readMember(record.sizeBasis, roleTalentStudySizeBases),
    studyId: readUuid(record.studyId),
    titles: Object.freeze(titles),
    widened: readBoolean(record.widened),
  });
}

function readLoad(
  value: unknown,
  allowed: readonly string[],
): LoadRoleTalentStudyPortResult {
  const row = readSingleRow(value, loadKeys);
  const outcome = readMember(row.outcome, allowed);
  if (outcome !== "loaded") {
    readNull(row.studyJson);
    readNull(row.activeJson);
    return Object.freeze({ outcome }) as LoadRoleTalentStudyPortResult;
  }
  let active = null;
  if (row.activeJson !== null) {
    const record = readRecord(row.activeJson, activeKeys);
    active = Object.freeze({
      requestedAt: readJsonDate(record.requestedAt),
      status: readMember(record.status, ["queued", "sampling"] as const),
      studyId: readUuid(record.studyId),
    });
  }
  return Object.freeze({
    active,
    outcome: "loaded" as const,
    study: row.studyJson === null ? null : readStudy(row.studyJson),
  });
}

// ---------------------------------------------------------------------------
// What is sent
// ---------------------------------------------------------------------------

function requireUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireNullableUuid(value: unknown): string | null {
  return value === null ? null : requireUuid(value);
}

function requireFingerprint(value: unknown): string {
  if (typeof value !== "string" || !fingerprintPattern.test(value)) {
    throw new Error();
  }
  return value;
}

function requireKey(value: unknown, maximum: number): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    [...value].length > maximum
  ) {
    throw new Error();
  }
  return value;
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

function requireNullableText(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || [...value].length > maximum)
    throw new Error();
  return value;
}

function requireUuidList(value: unknown, maximum: number): readonly string[] {
  if (!Array.isArray(value) || value.length > maximum) throw new Error();
  return value.map(requireUuid);
}

function serializeComparison(
  comparison: BeginRoleTalentStudyCommand["comparison"],
): string {
  const ids = requireUuidList(
    comparison.marketCompanyIds,
    roleTalentStudyComparisonMaximum,
  );
  if (ids.length < 1 || new Set(ids).size !== ids.length) throw new Error();
  if (
    typeof comparison.widened !== "boolean" ||
    typeof comparison.candidatesTruncated !== "boolean"
  ) {
    throw new Error();
  }
  return JSON.stringify({
    candidatesTruncated: comparison.candidatesTruncated,
    clientHeadcount: requireNullableInteger(
      comparison.clientHeadcount,
      0,
      clientHeadcountMaximum,
    ),
    industrySource: requireMember(
      comparison.industrySource,
      roleTalentStudyIndustrySources,
    ),
    marketCompanyIds: ids,
    sizeBasis: requireMember(comparison.sizeBasis, roleTalentStudySizeBases),
    widened: comparison.widened,
  });
}

function serializeResult(result: RoleTalentStudyResultPayload): string {
  if (
    !Array.isArray(result.feeders) ||
    result.feeders.length > roleTalentStudyFeederMaximum ||
    !Array.isArray(result.titles) ||
    result.titles.length > roleTalentStudyTitleMaximum
  ) {
    throw new Error();
  }
  const feederCount = (value: unknown) => {
    const people = count(value);
    // An employer of fewer people than the floor would point at one or two of them; the door refuses it.
    if (people < roleTalentStudyFeederFloor) throw new Error();
    return people;
  };
  const count = (value: unknown) =>
    requireInteger(value, 0, Number.MAX_SAFE_INTEGER);
  return JSON.stringify({
    droppedCount: count(result.droppedCount),
    feeders: result.feeders.map((feeder) => ({
      companyName: requireKey(feeder.companyName, textMaximum),
      earlyJoinerCount: count(feeder.earlyJoinerCount),
      earlyJoinerKnownCount: count(feeder.earlyJoinerKnownCount),
      employerKey: requireKey(feeder.employerKey, textMaximum + 5),
      medianTenureMonths: requireNullableInteger(
        feeder.medianTenureMonths,
        0,
        Number.MAX_SAFE_INTEGER,
      ),
      peopleCount: feederCount(feeder.peopleCount),
      providerCompanyId: requireNullableText(feeder.providerCompanyId, 19),
      rank: count(feeder.rank),
      shareBp: count(feeder.shareBp),
      tenureSampleSize: count(feeder.tenureSampleSize),
    })),
    feedersOmitted: count(result.feedersOmitted),
    medianRoleTenureMonths: requireNullableInteger(
      result.medianRoleTenureMonths,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    poolEstimate: requireNullableInteger(
      result.poolEstimate,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    providerRowCount: count(result.providerRowCount),
    roleTenureSampleSize: count(result.roleTenureSampleSize),
    sampleSize: count(result.sampleSize),
    titles: result.titles.map((title) => ({
      normalizedTitle: requireNullableText(
        title.normalizedTitle,
        roleTalentStudyTitleMaximum,
      ),
      peopleCount: count(title.peopleCount),
      title: requireKey(title.title, roleTalentStudyTitleMaximum),
    })),
    titlesOmitted: count(result.titlesOmitted),
  });
}

type CompleteArguments = Readonly<{
  answer: string;
  creditsUsedMilli: number | null;
  retryAfterMs: number | null;
  errorCode: string | null;
  result: string | null;
}>;

function completeArguments(
  command: CompleteRoleTalentStudyCommand,
): CompleteArguments {
  const none = {
    creditsUsedMilli: null,
    errorCode: null,
    result: null,
    retryAfterMs: null,
  } as const;
  const answer = requireMember(command.answer, roleTalentStudyAnswers);
  const credits = (value: unknown) =>
    requireNullableInteger(value, 0, creditsMaximum);
  switch (command.answer) {
    case "sampled":
      return {
        ...none,
        answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
        result: serializeResult(command.result),
      };
    case "failed":
      return {
        ...none,
        answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
        errorCode: requireMember(command.errorCode, roleTalentSampleErrorCodes),
      };
    case "ambiguous":
      return {
        ...none,
        answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
        errorCode: requireMember(command.errorCode, [
          "provider_timeout",
          "provider_unavailable",
        ] as const),
      };
    case "refused":
      return {
        ...none,
        answer,
        errorCode: requireMember(command.errorCode, roleTalentSampleErrorCodes),
        retryAfterMs: requireNullableInteger(
          command.retryAfterMs,
          0,
          retryAfterMaximum,
        ),
      };
    case "not_sent":
      return {
        ...none,
        answer,
        errorCode:
          command.errorCode === null
            ? null
            : requireMember(command.errorCode, roleTalentSampleErrorCodes),
      };
  }
}

export function createRoleTalentStudyRepository(
  execute: RoleTalentStudyQueryExecutor,
  createError: () => Error,
): Readonly<{
  worker: RoleTalentStudyWorkerPort;
  member: RoleTalentStudyMemberPort;
}> {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  const worker = Object.freeze<RoleTalentStudyWorkerPort>({
    requestRoleTalentStudy: (command) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const fingerprint = requireFingerprint(command.briefFingerprint);
        const idempotencyKey = requireKey(command.idempotencyKey, keyMaximum);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select requested.outcome, requested.study_id as "studyId", requested.reason
          from private.request_role_talent_study(
            ${roleId}::pg_catalog.uuid, ${fingerprint}::pg_catalog.text,
            ${idempotencyKey}::pg_catalog.text, ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(rows, roleTalentStudyRequestOutcomes);
      }),

    walkRoleTalentStudyRoles: (command) =>
      run(async () => {
        const scanLimit = requireInteger(
          command.scanLimit,
          1,
          roleTalentStudyWalkLimitMaximum,
        );
        const rows = await execute`
          select walked.outcome, walked.role_ids as "roleIds",
            walked.scanned_count as "scannedCount", walked.finished
          from private.walk_role_talent_study_roles(${scanLimit}::pg_catalog.int4) as walked
        `;
        return readWalk(rows, scanLimit);
      }),

    claimRoleTalentStudy: (command) =>
      run(async () => {
        const studyId = requireNullableUuid(command.studyId);
        if (
          !Array.isArray(command.excludedStudyIds) ||
          command.excludedStudyIds.length > claimExcludedMaximum
        ) {
          throw new Error();
        }
        const excluded = command.excludedStudyIds.map(requireUuid);
        const rows = await execute`
          select claimed.outcome, claimed.study_id as "studyId", claimed.role_id as "roleId",
            claimed.brief_fingerprint as "briefFingerprint",
            claimed.settings_json as "settingsJson",
            claimed.interrupted_count as "interruptedCount"
          from private.claim_role_talent_study(
            ${studyId}::pg_catalog.uuid, ${excluded}::pg_catalog.uuid[]) as claimed
        `;
        return readClaim(rows);
      }),

    readRoleTalentStudyCompanies: (command) =>
      run(async () => {
        const studyId = requireUuid(command.studyId);
        const clientDomain = requireNullableText(
          command.clientDomain,
          domainMaximum,
        );
        if (
          !Array.isArray(command.namedTexts) ||
          command.namedTexts.length > roleTalentStudyNamedMaximum
        ) {
          throw new Error();
        }
        const named = command.namedTexts.map((text) => {
          if (typeof text !== "string") throw new Error();
          const length = [...text.trim()].length;
          if (length < 1 || length > textMaximum) throw new Error();
          return text;
        });
        const rows = await execute`
          select read.outcome, read.companies_json as "companiesJson"
          from private.read_role_talent_study_companies(
            ${studyId}::pg_catalog.uuid, ${clientDomain}::pg_catalog.text,
            ${named}::pg_catalog.text[]) as read
        `;
        return readCompanies(rows);
      }),

    beginRoleTalentStudy: (command) =>
      run(async () => {
        const studyId = requireUuid(command.studyId);
        const fingerprint = requireFingerprint(command.briefFingerprint);
        const comparison = serializeComparison(command.comparison);
        const functionKey = requireMember(
          command.functionKey,
          talentFunctionKeys.filter((key) => key !== "other"),
        );
        const seniorityMin = requireMember(
          command.seniorityMin,
          roleBrainSeniorityLevels,
        );
        const seniorityMax = requireMember(
          command.seniorityMax,
          roleBrainSeniorityLevels,
        );
        const rows = await execute`
          select begun.outcome, begun.crust_company_ids as "crustCompanyIds",
            begun.sample_limit as "sampleLimit", begun.settings_json as "settingsJson",
            begun.next_eligible_at as "nextEligibleAt"
          from private.begin_role_talent_study(
            ${studyId}::pg_catalog.uuid, ${fingerprint}::pg_catalog.text,
            ${comparison}::pg_catalog.jsonb, ${functionKey}::pg_catalog.text,
            ${seniorityMin}::pg_catalog.text, ${seniorityMax}::pg_catalog.text) as begun
        `;
        return readBegin(rows, command.comparison.marketCompanyIds.length);
      }),

    endRoleTalentStudy: (command) =>
      run(async () => {
        const studyId = requireUuid(command.studyId);
        const resultCode = requireMember(
          command.resultCode,
          roleTalentStudyEndCodes,
        );
        const rows = await execute`
          select ended.outcome
          from private.end_role_talent_study(
            ${studyId}::pg_catalog.uuid, ${resultCode}::pg_catalog.text) as ended
        `;
        return readEnd(rows);
      }),

    completeRoleTalentStudy: (command) =>
      run(async () => {
        const studyId = requireUuid(command.studyId);
        const sent = completeArguments(command);
        const rows = await execute`
          select completed.outcome, completed.status, completed.result_code as "resultCode"
          from private.complete_role_talent_study(
            ${studyId}::pg_catalog.uuid, ${sent.answer}::pg_catalog.text,
            ${sent.creditsUsedMilli}::pg_catalog.int8, ${sent.retryAfterMs}::pg_catalog.int8,
            ${sent.errorCode}::pg_catalog.text, ${sent.result}::pg_catalog.jsonb) as completed
        `;
        return readComplete(rows);
      }),

    readRoleTalentStudyFeederPeers: (command) =>
      run(async () => {
        const studyId = requireUuid(command.studyId);
        const limit = requireInteger(command.limit, 0, peersMaximum);
        const rows = await execute`
          select read.outcome, read.peers_json as "peersJson"
          from private.read_role_talent_study_feeder_peers(
            ${studyId}::pg_catalog.uuid, ${limit}::pg_catalog.int4) as read
        `;
        return readPeers(rows);
      }),

    loadRoleTalentStudy: (command) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.study_json as "studyJson",
            loaded.active_json as "activeJson"
          from private.load_role_talent_study(${roleId}::pg_catalog.uuid) as loaded
        `;
        return readLoad(rows, roleTalentStudyLoadOutcomes);
      }),
  });

  const member = Object.freeze<RoleTalentStudyMemberPort>({
    requestRoleTalentStudyForMember: (command) =>
      run(async () => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const fingerprint = requireFingerprint(command.briefFingerprint);
        const idempotencyKey = requireKey(
          command.idempotencyKey,
          memberKeyMaximum,
        );
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select requested.outcome, requested.study_id as "studyId", requested.reason
          from private.request_role_talent_study_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${fingerprint}::pg_catalog.text,
            ${idempotencyKey}::pg_catalog.text, ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(
          rows,
          roleTalentStudyMemberRequestOutcomes,
        ) as RequestRoleTalentStudyForMemberPortResult;
      }),

    loadRoleTalentStudyForMember: (command) =>
      run(async () => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.study_json as "studyJson",
            loaded.active_json as "activeJson"
          from private.load_role_talent_study_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid) as loaded
        `;
        return readLoad(rows, roleTalentStudyMemberLoadOutcomes);
      }),
  });

  return Object.freeze({ member, worker });
}
