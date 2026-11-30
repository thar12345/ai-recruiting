import type {
  AdvanceRoleTargetRankingWalkPortResult,
  LoadRoleTargetRankingStatePortResult,
  LoadRoleTargetRecommendationChangesMemberPortResult,
  LoadRoleTargetRecommendationChangesPortResult,
  LoadRoleTargetRecommendationsMemberPortResult,
  LoadRoleTargetRecommendationsPortResult,
  PublishRoleTargetRecommendationsCommand,
  PublishRoleTargetRecommendationsPortResult,
  ReadRoleTargetCandidatesPortResult,
  RequestRoleTargetRankingForMemberPortResult,
  RequestRoleTargetRankingPortResult,
  RoleTargetCandidatesRead,
  RoleTargetChanges,
  RoleTargetEntryView,
  RoleTargetMemberPort,
  RoleTargetRequestState,
  RoleTargetSetFromDoor,
  RoleTargetWatchRole,
  RoleTargetWorkerPort,
  WalkRoleTargetRankingRolesPortResult,
} from "@provena/application";
import {
  isTalentFunctionKey,
  marketOpennessStates,
  outcomeStatsKindBases,
  outcomeStatsScopes,
  roleTargetAutoRequestReasons,
  roleTargetCandidatesOutcomes,
  roleTargetEntryMaximum,
  roleTargetExclusionCountKeys,
  roleTargetFeederCandidateMaximum,
  roleTargetFeederUnresolvedKinds,
  roleTargetHintKeys,
  roleTargetIndustrySources,
  roleTargetMemberReadOutcomes,
  roleTargetMemberRequestOutcomes,
  roleTargetNamedMaximum,
  roleTargetNamedResolutions,
  roleTargetParts,
  roleTargetPublishKinds,
  roleTargetPublishOutcomes,
  roleTargetReadOutcomes,
  roleTargetReasonsPerEntryMaximum,
  roleTargetReasonTemplates,
  roleTargetRequestIdMaximum,
  roleTargetRequestOutcomes,
  roleTargetRequestReasons,
  roleTargetSettleOutcomes,
  roleTargetSources,
  roleTargetStageVerdicts,
  roleTargetStateOutcomes,
  roleTargetThinReasons,
  roleTargetWalkAdvanceOutcomes,
  roleTargetWatchLimitMaximum,
  roleTargetWatchOutcomes,
  roleTargetCompanyNameMaximum,
  roleTargetPolicyKeys,
  type MarketOpennessState,
  type RoleTargetPart,
  type RoleTargetReason,
  type RoleTargetReasonTemplate,
  type RoleTargetSource,
  type TalentIntelligencePolicyValues,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableMember,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type RoleTargetQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter was not
 * written for is refused instead of half-read. An entry whose score is not the sum of its points, whose ranks
 * are not 1 to n, whose unavailable parts are not the complement of its present ones or whose reason names a
 * part it lacks is refused; so is a candidates answer that carries a domain, and a set that holds anything
 * of a person. Nothing here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid role target database result.");
}

const requestKeys = ["outcome", "requestId"] as const;
const walkKeys = [
  "outcome",
  "rolesJson",
  "scannedCount",
  "finished",
  "afterRoleId",
  "nextAfterRoleId",
] as const;
const advanceKeys = ["outcome"] as const;
const watchRoleKeys = [
  "roleId",
  "pendingRequest",
  "currentSet",
  "latestStudyId",
  "lastRankRequestedAt",
  "latestOutcomeProjectedAt",
  "feedersTracked",
] as const;
const watchSetKeys = [
  "setId",
  "briefFingerprint",
  "studyId",
  "functionKey",
  "listed",
] as const;
const watchListedKeys = [
  "marketCompanyId",
  "opennessState",
  "opennessScore",
] as const;
const stateKeys = [
  "outcome",
  "pendingRequestIds",
  "retriggersSeen",
  "currentJson",
  "settingsJson",
] as const;
const currentKeys = ["setId", "setNumber", "inputsFingerprint"] as const;
const movePlacesRange: readonly [number, number] = [1, 500];
/**
 * The range each setting's column holds, as its check constraint writes it (the Member limits are narrower).
 * A reader stricter than a column would refuse a version the database accepts.
 */
const settingRanges: Readonly<Record<string, readonly [number, number]>> = {
  company_as_of_headcount_tolerance_months: [1, 12],
  company_early_joiner_before_stage_rank: [1, 11],
  company_early_joiner_headcount_under: [2, 100_000],
  role_target_early_joiner_weight: [0, 10_000],
  role_target_hint_feeder_count: [0, 100],
  role_target_industry_candidate_limit: [0, 100],
  role_target_list_limit: [1, 500],
  role_target_move_places: movePlacesRange,
  role_target_named_weight: [0, 10_000],
  role_target_openness_change_points: [1, 10_000],
  role_target_openness_full_points: [1, 10_000],
  role_target_openness_weight: [0, 10_000],
  role_target_outcomes_weight: [0, 10_000],
  role_target_study_share_weight: [0, 10_000],
};
const settingColumns: readonly string[] = [
  ...roleTargetPolicyKeys,
  "company_as_of_headcount_tolerance_months",
  "company_early_joiner_headcount_under",
  "company_early_joiner_before_stage_rank",
];
const settingsKeys: readonly string[] = [
  "policyVersionId",
  "policyVersion",
  ...settingColumns,
];
const candidatesRowKeys = ["outcome", "candidatesJson"] as const;
const candidatesKeys = [
  "client",
  "industrySource",
  "industryKeys",
  "industryTruncated",
  "named",
  "feeders",
  "industry",
  "companies",
] as const;
const namedKeys = ["ordinal", "marketCompanyId", "resolution"] as const;
const feederKeys = ["rank", "marketCompanyId", "unresolved"] as const;
const companyKeys = [
  "marketCompanyId",
  "name",
  "trackingStatus",
  "exclusion",
] as const;
const publishKeys = [
  "outcome",
  "setId",
  "setNumber",
  "settledCount",
  "followUpRequested",
] as const;
const loadKeys = ["outcome", "setJson", "stateJson"] as const;
const changesRowKeys = ["outcome", "changesJson"] as const;
const setKeys = [
  "setId",
  "setNumber",
  "builtAt",
  "briefFingerprint",
  "functionKey",
  "studyId",
  "studyUsed",
  "thinInputs",
  "thinReason",
  "outcomeScope",
  "outcomeKindBasis",
  "stageChecked",
  "unavailableParts",
  "exclusions",
  "hints",
  "policyVersion",
  "entries",
] as const;
const entryKeys = [
  "rank",
  "marketCompanyId",
  "companyName",
  "score",
  "sources",
  "parts",
  "reasons",
  "unavailableParts",
  "opennessState",
  "opennessScore",
  "stageVerdict",
] as const;
const reasonKeys = ["part", "template", "values"] as const;
const stateJsonKeys = ["pending", "lastSettled"] as const;
const pendingKeys = ["reason", "requestedAt"] as const;
const lastSettledKeys = ["outcome", "settledAt"] as const;
const changesKeys = [
  "currentSetId",
  "currentSetNumber",
  "previousSetId",
  "firstSet",
  "movePlaces",
  "entered",
  "left",
  "moved",
] as const;
const enteredKeys = ["marketCompanyId", "companyName", "rank"] as const;
const leftKeys = ["marketCompanyId", "companyName", "previousRank"] as const;
const movedKeys = ["marketCompanyId", "companyName", "from", "to"] as const;

const fingerprintPattern = /^[0-9a-f]{64}$/u;
const providerIdPattern = /^[1-9][0-9]{0,18}$/u;
const spaceAtEndPattern = /^ | $/u;
const spaceRunsAtEndsPattern = /^ +| +$/gu;
const industryCandidateMaximum = 100;
const companiesMaximum =
  roleTargetNamedMaximum +
  roleTargetFeederCandidateMaximum +
  industryCandidateMaximum;
const industryKeysMaximum = 100;
const industryKeyLengthMaximum = 200;
const keyMaximum = 128;
const templateOfPart: Readonly<
  Record<RoleTargetPart, RoleTargetReasonTemplate>
> = Object.freeze({
  early_joiners: "early_joiners",
  named: "named_in_brief",
  openness: "openness_signal",
  outcomes: "outcomes_approved",
  study_share: "study_share",
});

function requireUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireKey(value: unknown): string {
  if (
    typeof value !== "string" ||
    [...value].length < 1 ||
    [...value].length > keyMaximum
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

function readBounded(value: unknown, minimum: number, maximum: number): number {
  return readInteger(value, minimum, maximum);
}

/**
 * A company name as the tables hold it: no space at either end and 1 to 300 code points. The doors trim with
 * btrim, which takes spaces only, so a tab or a no-break space at the end is part of a name they accept and
 * String.prototype.trim would wrongly refuse.
 */
function readName(value: unknown): string {
  const text = readString(value);
  if (
    spaceAtEndPattern.test(text) ||
    [...text].length < 1 ||
    [...text].length > roleTargetCompanyNameMaximum
  ) {
    fail();
  }
  return text;
}

function readFingerprint(value: unknown): string {
  const text = readString(value);
  if (!fingerprintPattern.test(text)) fail();
  return text;
}

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value;
}

function readFunctionKey(value: unknown) {
  if (!isTalentFunctionKey(value)) fail();
  return value;
}

function readClosedList<T extends string>(
  value: unknown,
  allowed: readonly T[],
  minimum: number,
): readonly T[] {
  const items = readArray(value, allowed.length).map((item) =>
    readMember(item, allowed),
  );
  if (items.length < minimum || new Set(items).size !== items.length) fail();
  return Object.freeze(items);
}

function readOutcomeRow<T extends string>(
  row: Readonly<Record<string, unknown>>,
  allowed: readonly T[],
): T {
  return readMember(row.outcome, allowed);
}

function readRequest(
  rows: unknown,
  allowed: readonly string[],
): RequestRoleTargetRankingForMemberPortResult {
  const row = readSingleRow(rows, requestKeys);
  const outcome = readOutcomeRow(row, allowed);
  if (outcome === "requested" || outcome === "already_pending") {
    return Object.freeze({ outcome, requestId: readUuid(row.requestId) });
  }
  if (row.requestId !== null) fail();
  return Object.freeze({
    outcome: outcome as Exclude<
      RequestRoleTargetRankingForMemberPortResult["outcome"],
      "requested" | "already_pending"
    >,
  });
}

function readWatchRole(value: unknown): RoleTargetWatchRole {
  const record = readRecord(value, watchRoleKeys);
  let currentSet: RoleTargetWatchRole["currentSet"] = null;
  if (record.currentSet !== null) {
    const set = readRecord(record.currentSet, watchSetKeys);
    const listed = readArray(set.listed, roleTargetEntryMaximum).map((item) => {
      const entry = readRecord(item, watchListedKeys);
      const state = readNullableMember<MarketOpennessState>(
        entry.opennessState,
        marketOpennessStates,
      );
      const score = readNullableInteger(entry.opennessScore, 0, 10_000);
      if ((state === "current") !== (score !== null)) fail();
      return Object.freeze({
        marketCompanyId: readUuid(entry.marketCompanyId),
        opennessScore: score,
        opennessState: state,
      });
    });
    currentSet = Object.freeze({
      briefFingerprint: readFingerprint(set.briefFingerprint),
      functionKey: readFunctionKey(set.functionKey),
      listed: Object.freeze(listed),
      setId: readUuid(set.setId),
      studyId: readNullableUuid(set.studyId),
    });
  }
  const nullableTime = (field: unknown) =>
    field === null ? null : readTimestampText(field);
  return Object.freeze({
    currentSet,
    feedersTracked: readBoolean(record.feedersTracked),
    lastRankRequestedAt: nullableTime(record.lastRankRequestedAt),
    latestOutcomeProjectedAt: nullableTime(record.latestOutcomeProjectedAt),
    latestStudyId: readNullableUuid(record.latestStudyId),
    pendingRequest: readBoolean(record.pendingRequest),
    roleId: readUuid(record.roleId),
  });
}

function readWalk(rows: unknown): WalkRoleTargetRankingRolesPortResult {
  const row = readSingleRow(rows, walkKeys);
  const outcome = readOutcomeRow(row, roleTargetWatchOutcomes);
  if (outcome === "listed") {
    const scanned = readBounded(
      row.scannedCount,
      0,
      roleTargetWatchLimitMaximum,
    );
    const roles = readArray(row.rolesJson, scanned).map(readWatchRole);
    if (new Set(roles.map((role) => role.roleId)).size !== roles.length) fail();
    const finished = readBoolean(row.finished);
    const afterRoleId = readNullableUuid(row.afterRoleId);
    const nextAfterRoleId = readNullableUuid(row.nextAfterRoleId);
    if (
      finished !== (nextAfterRoleId === null) ||
      (!finished && scanned < 1) ||
      (nextAfterRoleId !== null &&
        afterRoleId !== null &&
        nextAfterRoleId <= afterRoleId)
    ) {
      fail();
    }
    return Object.freeze({
      afterRoleId,
      finished,
      nextAfterRoleId,
      outcome,
      roles: Object.freeze(roles),
      scannedCount: scanned,
    });
  }
  if (
    row.rolesJson !== null ||
    row.scannedCount !== null ||
    row.finished !== null ||
    row.afterRoleId !== null ||
    row.nextAfterRoleId !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome: outcome as "busy" | "invalid_request" });
}

function readAdvance(rows: unknown): AdvanceRoleTargetRankingWalkPortResult {
  const row = readSingleRow(rows, advanceKeys);
  return Object.freeze({
    outcome: readOutcomeRow(row, roleTargetWalkAdvanceOutcomes),
  });
}

function readSettings(value: unknown) {
  const record = readRecord(value, settingsKeys);
  const values: Record<string, number> = {};
  for (const column of settingColumns) {
    const range = settingRanges[column];
    if (range === undefined) fail();
    values[column] = readBounded(record[column], range[0], range[1]);
  }
  return Object.freeze({
    policyVersion: readBounded(record.policyVersion, 1, 2_147_483_647),
    policyVersionId: readUuid(record.policyVersionId),
    values: Object.freeze(values) as TalentIntelligencePolicyValues,
  });
}

function readState(rows: unknown): LoadRoleTargetRankingStatePortResult {
  const row = readSingleRow(rows, stateKeys);
  const outcome = readOutcomeRow(row, roleTargetStateOutcomes);
  if (outcome === "role_not_found") {
    if (
      row.pendingRequestIds !== null ||
      row.retriggersSeen !== null ||
      row.currentJson !== null ||
      row.settingsJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  const pending = readArray(
    row.pendingRequestIds,
    roleTargetRequestIdMaximum,
  ).map(readUuid);
  if (new Set(pending).size !== pending.length) fail();
  let current: Extract<
    LoadRoleTargetRankingStatePortResult,
    { outcome: "loaded" }
  >["current"] = null;
  if (row.currentJson !== null) {
    const record = readRecord(row.currentJson, currentKeys);
    current = Object.freeze({
      inputsFingerprint: readFingerprint(record.inputsFingerprint),
      setId: readUuid(record.setId),
      setNumber: readBounded(record.setNumber, 1, 2_147_483_647),
    });
  }
  const retriggersSeen = readBounded(row.retriggersSeen, 0, 2_147_483_647);
  if (pending.length === 0 && retriggersSeen !== 0) fail();
  return Object.freeze({
    current,
    outcome,
    pendingRequestIds: Object.freeze(pending),
    retriggersSeen,
    settings: readSettings(row.settingsJson),
  });
}

function readCandidates(value: unknown): RoleTargetCandidatesRead {
  const record = readRecord(value, candidatesKeys);
  let client: RoleTargetCandidatesRead["client"] = null;
  if (record.client !== null) {
    client = Object.freeze({
      marketCompanyId: readUuid(
        readRecord(record.client, ["marketCompanyId"]).marketCompanyId,
      ),
    });
  }
  const industryKeys = readArray(record.industryKeys, industryKeysMaximum).map(
    (key) => {
      const text = readString(key);
      if ([...text].length < 1 || [...text].length > industryKeyLengthMaximum) {
        fail();
      }
      return text;
    },
  );
  const named = readArray(record.named, roleTargetNamedMaximum).map(
    (item, index) => {
      const entry = readRecord(item, namedKeys);
      const resolution = readMember(
        entry.resolution,
        roleTargetNamedResolutions,
      );
      const marketCompanyId = readNullableUuid(entry.marketCompanyId);
      if (
        (resolution === "domain" || resolution === "name") !==
        (marketCompanyId !== null)
      ) {
        fail();
      }
      if (readBounded(entry.ordinal, 1, roleTargetNamedMaximum) !== index + 1) {
        fail();
      }
      return Object.freeze({
        marketCompanyId,
        ordinal: index + 1,
        resolution,
      });
    },
  );
  const feeders = readArray(
    record.feeders,
    roleTargetFeederCandidateMaximum,
  ).map((item) => {
    const entry = readRecord(item, feederKeys);
    const marketCompanyId = readNullableUuid(entry.marketCompanyId);
    const unresolved = readNullableMember(
      entry.unresolved,
      roleTargetFeederUnresolvedKinds,
    );
    if ((marketCompanyId === null) !== (unresolved !== null)) fail();
    return Object.freeze({
      marketCompanyId,
      rank: readBounded(entry.rank, 1, roleTargetEntryMaximum),
      unresolved,
    });
  });
  if (new Set(feeders.map((feeder) => feeder.rank)).size !== feeders.length) {
    fail();
  }
  const industry = readArray(record.industry, industryCandidateMaximum).map(
    readUuid,
  );
  const companies = readArray(record.companies, companiesMaximum).map(
    (item) => {
      const entry = readRecord(item, companyKeys);
      return Object.freeze({
        exclusion: readNullableMember(entry.exclusion, [
          "client",
          "role_exclusion",
        ] as const),
        marketCompanyId: readUuid(entry.marketCompanyId),
        name: readName(entry.name),
        trackingStatus: readMember(entry.trackingStatus, [
          "tracked",
          "dormant",
        ] as const),
      });
    },
  );
  const known = new Set(companies.map((company) => company.marketCompanyId));
  if (known.size !== companies.length) fail();
  const mentioned = [
    ...named.flatMap((entry) =>
      entry.marketCompanyId === null ? [] : [entry.marketCompanyId],
    ),
    ...feeders.flatMap((entry) =>
      entry.marketCompanyId === null ? [] : [entry.marketCompanyId],
    ),
    ...industry,
  ];
  if (mentioned.some((id) => !known.has(id))) fail();
  if (new Set(industry).size !== industry.length) fail();
  return Object.freeze({
    client,
    companies: Object.freeze(companies),
    feeders: Object.freeze(feeders),
    industry: Object.freeze(industry),
    industryKeys: Object.freeze(industryKeys),
    industrySource: readMember(
      record.industrySource,
      roleTargetIndustrySources,
    ),
    industryTruncated: readBoolean(record.industryTruncated),
    named: Object.freeze(named),
  });
}

function readCandidatesRow(rows: unknown): ReadRoleTargetCandidatesPortResult {
  const row = readSingleRow(rows, candidatesRowKeys);
  const outcome = readOutcomeRow(row, roleTargetCandidatesOutcomes);
  if (outcome === "read") {
    return Object.freeze({
      candidates: readCandidates(row.candidatesJson),
      outcome,
    });
  }
  if (row.candidatesJson !== null) fail();
  return Object.freeze({ outcome });
}

function readPublish(
  rows: unknown,
): PublishRoleTargetRecommendationsPortResult {
  const row = readSingleRow(rows, publishKeys);
  const outcome = readOutcomeRow(row, roleTargetPublishOutcomes);
  if (outcome === "stored" || outcome === "unchanged") {
    return Object.freeze({
      outcome,
      setId: readUuid(row.setId),
      setNumber: readBounded(row.setNumber, 1, 2_147_483_647),
      settledCount: readBounded(
        row.settledCount,
        0,
        roleTargetRequestIdMaximum,
      ),
      followUpRequested: readBoolean(row.followUpRequested),
    });
  }
  if (row.setId !== null || row.setNumber !== null) fail();
  if (outcome === "settled") {
    return Object.freeze({
      outcome,
      settledCount: readBounded(
        row.settledCount,
        0,
        roleTargetRequestIdMaximum,
      ),
      followUpRequested: readBoolean(row.followUpRequested),
    });
  }
  if (row.settledCount !== null || row.followUpRequested !== null) fail();
  return Object.freeze({ outcome });
}

/** A reason's own record: closed on the part and the template, free on the figures, which are whole numbers or text. */
function readOpenRecord(value: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) fail();
  return value;
}

function readReasonValue(value: unknown): RoleTargetReason["values"][string] {
  if (value === null || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) fail();
    return value;
  }
  const sentence = readRecord(value, ["template", "values"]);
  const values: Record<string, number | string> = {};
  for (const [key, item] of Object.entries(readOpenRecord(sentence.values))) {
    if (typeof item === "number" && Number.isSafeInteger(item)) {
      values[key] = item;
    } else if (typeof item === "string") {
      values[key] = item;
    } else {
      fail();
    }
  }
  return Object.freeze({
    template: readString(sentence.template),
    values: Object.freeze(values),
  }) as RoleTargetReason["values"][string];
}

function readReason(
  value: unknown,
  present: ReadonlySet<string>,
): RoleTargetReason {
  const record = readRecord(value, reasonKeys);
  const part = readMember(record.part, roleTargetParts);
  const template = readMember(record.template, roleTargetReasonTemplates);
  if (!present.has(part) || templateOfPart[part] !== template) fail();
  const values: Record<string, RoleTargetReason["values"][string]> = {};
  for (const [key, item] of Object.entries(readOpenRecord(record.values))) {
    values[key] = readReasonValue(item);
  }
  return Object.freeze({ part, template, values: Object.freeze(values) });
}

function readEntry(value: unknown, rank: number): RoleTargetEntryView {
  const record = readRecord(value, entryKeys);
  if (readBounded(record.rank, 1, roleTargetEntryMaximum) !== rank) fail();
  const partsRecord = readOpenRecord(record.parts);
  const parts: Partial<
    Record<RoleTargetPart, Readonly<Record<string, number>>>
  > = {};
  let points = 0;
  for (const [key, figures] of Object.entries(partsRecord)) {
    const part = readMember(key, roleTargetParts);
    const made: Record<string, number> = {};
    for (const [name, number] of Object.entries(readOpenRecord(figures))) {
      made[name] = readBounded(number, 0, 2_147_483_647);
    }
    if (made.value === undefined || made.points === undefined) fail();
    if (made.value > 10_000 || made.points > 10_000) fail();
    points += made.points;
    parts[part] = Object.freeze(made);
  }
  if (parts.named === undefined) fail();
  const score = readBounded(record.score, 0, 50_000);
  if (score !== points) fail();
  const presentSet = new Set(Object.keys(parts));
  const unavailable = readClosedList(
    record.unavailableParts,
    roleTargetParts,
    0,
  );
  if (
    unavailable.some((part) => presentSet.has(part)) ||
    unavailable.length + presentSet.size !== roleTargetParts.length
  ) {
    fail();
  }
  const reasons = readArray(
    record.reasons,
    roleTargetReasonsPerEntryMaximum,
  ).map((reason) => readReason(reason, presentSet));
  if (reasons.length < 1) fail();
  const state = readNullableMember<MarketOpennessState>(
    record.opennessState,
    marketOpennessStates,
  );
  const opennessScore = readNullableInteger(record.opennessScore, 0, 10_000);
  if (
    (state === "current") !== (opennessScore !== null) ||
    (state === "current") !== presentSet.has("openness")
  ) {
    fail();
  }
  return Object.freeze({
    companyName: readName(record.companyName),
    marketCompanyId: readUuid(record.marketCompanyId),
    opennessScore,
    opennessState: state,
    parts: Object.freeze(parts),
    rank,
    reasons: Object.freeze(reasons),
    score,
    sources: readClosedList<RoleTargetSource>(
      record.sources,
      roleTargetSources,
      1,
    ),
    stageVerdict: readNullableMember(
      record.stageVerdict,
      roleTargetStageVerdicts,
    ),
    unavailableParts: unavailable,
  });
}

function readSet(value: unknown): RoleTargetSetFromDoor {
  const record = readRecord(value, setKeys);
  const entries = readArray(record.entries, roleTargetEntryMaximum).map(
    (entry, index) => readEntry(entry, index + 1),
  );
  const ids = entries.map((entry) => entry.marketCompanyId);
  if (new Set(ids).size !== ids.length) fail();
  const thinInputs = readBoolean(record.thinInputs);
  const studyUsed = readBoolean(record.studyUsed);
  const thinReason = readNullableMember(
    record.thinReason,
    roleTargetThinReasons,
  );
  const studyId = readNullableUuid(record.studyId);
  if (
    thinInputs === studyUsed ||
    thinInputs !== (thinReason !== null) ||
    (studyUsed && studyId === null)
  ) {
    fail();
  }
  const outcomeScope = readNullableMember(
    record.outcomeScope,
    outcomeStatsScopes,
  );
  const outcomeKindBasis = readNullableMember(
    record.outcomeKindBasis,
    outcomeStatsKindBases,
  );
  if ((outcomeScope === null) !== (outcomeKindBasis === null)) fail();
  const stageChecked = readBoolean(record.stageChecked);
  if (entries.some((entry) => (entry.stageVerdict !== null) !== stageChecked)) {
    fail();
  }
  const exclusionsRecord = readRecord(
    record.exclusions,
    roleTargetExclusionCountKeys,
  );
  const exclusions = Object.fromEntries(
    roleTargetExclusionCountKeys.map((key) => [
      key,
      readBounded(exclusionsRecord[key], 0, 2_147_483_647),
    ]),
  ) as RoleTargetSetFromDoor["exclusions"];
  const hints = record.hints;
  readRecord(hints, roleTargetHintKeys);
  return Object.freeze({
    briefFingerprint: readFingerprint(record.briefFingerprint),
    builtAt: readTimestampText(record.builtAt),
    entries: Object.freeze(entries),
    exclusions: Object.freeze(exclusions),
    functionKey: readFunctionKey(record.functionKey),
    hints,
    outcomeKindBasis,
    outcomeScope,
    policyVersion: readBounded(record.policyVersion, 1, 2_147_483_647),
    setId: readUuid(record.setId),
    setNumber: readBounded(record.setNumber, 1, 2_147_483_647),
    stageChecked,
    studyId,
    studyUsed,
    thinInputs,
    thinReason,
    unavailableParts: readClosedList(
      record.unavailableParts,
      roleTargetParts,
      0,
    ),
  });
}

function readRequestState(value: unknown): RoleTargetRequestState {
  const record = readRecord(value, stateJsonKeys);
  let pending: RoleTargetRequestState["pending"] = null;
  if (record.pending !== null) {
    const entry = readRecord(record.pending, pendingKeys);
    pending = Object.freeze({
      reason: readMember(entry.reason, roleTargetRequestReasons),
      requestedAt: readTimestampText(entry.requestedAt),
    });
  }
  let lastSettled: RoleTargetRequestState["lastSettled"] = null;
  if (record.lastSettled !== null) {
    const entry = readRecord(record.lastSettled, lastSettledKeys);
    lastSettled = Object.freeze({
      outcome: readMember(entry.outcome, roleTargetSettleOutcomes),
      settledAt: readTimestampText(entry.settledAt),
    });
  }
  return Object.freeze({ lastSettled, pending });
}

function readLoad(
  rows: unknown,
  allowed: readonly string[],
): LoadRoleTargetRecommendationsMemberPortResult {
  const row = readSingleRow(rows, loadKeys);
  const outcome = readOutcomeRow(row, allowed);
  if (outcome === "loaded") {
    return Object.freeze({
      outcome,
      set: row.setJson === null ? null : readSet(row.setJson),
      state: readRequestState(row.stateJson),
    });
  }
  if (row.setJson !== null || row.stateJson !== null) fail();
  return Object.freeze({
    outcome: outcome as "role_not_found" | "actor_forbidden",
  });
}

function readChanges(value: unknown): RoleTargetChanges {
  const record = readRecord(value, changesKeys);
  const firstSet = readBoolean(record.firstSet);
  const previousSetId = readNullableUuid(record.previousSetId);
  if (firstSet !== (previousSetId === null)) fail();
  const entered = readArray(record.entered, roleTargetEntryMaximum).map(
    (item) => {
      const entry = readRecord(item, enteredKeys);
      return Object.freeze({
        companyName: readName(entry.companyName),
        marketCompanyId: readUuid(entry.marketCompanyId),
        rank: readBounded(entry.rank, 1, roleTargetEntryMaximum),
      });
    },
  );
  const left = readArray(record.left, roleTargetEntryMaximum).map((item) => {
    const entry = readRecord(item, leftKeys);
    return Object.freeze({
      companyName: readName(entry.companyName),
      marketCompanyId: readUuid(entry.marketCompanyId),
      previousRank: readBounded(entry.previousRank, 1, roleTargetEntryMaximum),
    });
  });
  const movePlaces = readBounded(
    record.movePlaces,
    movePlacesRange[0],
    movePlacesRange[1],
  );
  const moved = readArray(record.moved, roleTargetEntryMaximum).map((item) => {
    const entry = readRecord(item, movedKeys);
    const from = readBounded(entry.from, 1, roleTargetEntryMaximum);
    const to = readBounded(entry.to, 1, roleTargetEntryMaximum);
    if (Math.abs(from - to) <= movePlaces) fail();
    return Object.freeze({
      companyName: readName(entry.companyName),
      from,
      marketCompanyId: readUuid(entry.marketCompanyId),
      to,
    });
  });
  if (firstSet && (entered.length > 0 || left.length > 0 || moved.length > 0)) {
    fail();
  }
  return Object.freeze({
    currentSetId: readUuid(record.currentSetId),
    currentSetNumber: readBounded(record.currentSetNumber, 1, 2_147_483_647),
    entered: Object.freeze(entered),
    firstSet,
    left: Object.freeze(left),
    movePlaces,
    moved: Object.freeze(moved),
    previousSetId,
  });
}

function readChangesRow(
  rows: unknown,
  allowed: readonly string[],
): LoadRoleTargetRecommendationChangesMemberPortResult {
  const row = readSingleRow(rows, changesRowKeys);
  const outcome = readOutcomeRow(row, allowed);
  if (outcome === "loaded") {
    return Object.freeze({
      changes: row.changesJson === null ? null : readChanges(row.changesJson),
      outcome,
    });
  }
  if (row.changesJson !== null) fail();
  return Object.freeze({
    outcome: outcome as "role_not_found" | "actor_forbidden",
  });
}

/** The set a worker publishes, as the JSON the door takes: keys as the door reads them, nothing else. */
function serializeSet(
  set: NonNullable<PublishRoleTargetRecommendationsCommand["set"]>,
): string {
  return JSON.stringify({
    briefFingerprint: set.briefFingerprint,
    entries: set.entries.map((entry) => ({
      companyName: entry.companyName,
      companyNameKey: entry.companyNameKey,
      marketCompanyId: entry.marketCompanyId,
      opennessScore: entry.opennessScore,
      opennessState: entry.opennessState,
      parts: entry.parts,
      rank: entry.rank,
      reasons: entry.reasons,
      score: entry.score,
      sources: entry.sources,
      stageVerdict: entry.stageVerdict,
      unavailableParts: entry.unavailableParts,
    })),
    exclusions: set.exclusions,
    functionKey: set.functionKey,
    hints: set.hints,
    inputsFingerprint: set.inputsFingerprint,
    outcomeKindBasis: set.outcomeKindBasis,
    outcomeScope: set.outcomeScope,
    stageChecked: set.stageChecked,
    studyId: set.studyId,
    studyUsed: set.studyUsed,
    thinInputs: set.thinInputs,
    thinReason: set.thinReason,
    unavailableParts: set.unavailableParts,
    untrackedFeederProviderIds: set.untrackedFeederProviderIds,
  });
}

export function createRoleTargetRepository(
  execute: RoleTargetQueryExecutor,
  createError: () => Error,
): RoleTargetWorkerPort & RoleTargetMemberPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };
  const actorIds = (command: {
    actorMemberId: string;
    actorAuthUserId: string;
  }) => ({
    authUserId: requireUuid(command.actorAuthUserId),
    memberId: requireUuid(command.actorMemberId),
  });

  return Object.freeze<RoleTargetWorkerPort & RoleTargetMemberPort>({
    requestRoleTargetRanking: (command) =>
      run(async (): Promise<RequestRoleTargetRankingPortResult> => {
        const roleId = requireUuid(command.roleId);
        const reason = requireMember(
          command.reason,
          roleTargetAutoRequestReasons,
        );
        const idempotencyKey = requireKey(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select requested.outcome, requested.request_id as "requestId"
          from private.request_role_target_ranking(
            ${roleId}::pg_catalog.uuid, ${reason}::pg_catalog.text,
            ${idempotencyKey}::pg_catalog.text, ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(
          rows,
          roleTargetRequestOutcomes,
        ) as RequestRoleTargetRankingPortResult;
      }),

    walkRoleTargetRankingRoles: (command) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          roleTargetWatchLimitMaximum,
        );
        const rows = await execute`
          select walked.outcome, walked.roles_json as "rolesJson",
            walked.scanned_count as "scannedCount", walked.finished,
            walked.after_role_id as "afterRoleId", walked.next_after_role_id as "nextAfterRoleId"
          from private.walk_role_target_ranking_roles(${limit}::pg_catalog.int4) as walked
        `;
        return readWalk(rows);
      }),

    advanceRoleTargetRankingWalk: (command) =>
      run(async () => {
        const expected =
          command.expectedAfterRoleId === null
            ? null
            : requireUuid(command.expectedAfterRoleId);
        const next =
          command.nextAfterRoleId === null
            ? null
            : requireUuid(command.nextAfterRoleId);
        const scanned = requireInteger(
          command.scannedCount,
          0,
          roleTargetWatchLimitMaximum,
        );
        if (
          typeof command.finished !== "boolean" ||
          command.finished !== (next === null) ||
          (!command.finished && scanned < 1) ||
          (next !== null && expected !== null && next <= expected)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select advanced.outcome
          from private.advance_role_target_ranking_walk(
            ${expected}::pg_catalog.uuid, ${next}::pg_catalog.uuid,
            ${scanned}::pg_catalog.int4, ${command.finished}::pg_catalog.bool) as advanced
        `;
        return readAdvance(rows);
      }),

    loadRoleTargetRankingState: (command) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.pending_request_ids as "pendingRequestIds",
            loaded.retriggers_seen as "retriggersSeen",
            loaded.current_json as "currentJson", loaded.settings_json as "settingsJson"
          from private.load_role_target_ranking_state(${roleId}::pg_catalog.uuid) as loaded
        `;
        return readState(rows);
      }),

    readRoleTargetCandidates: (command) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const functionKey = readFunctionKey(command.functionKey);
        if (
          !Array.isArray(command.namedTexts) ||
          command.namedTexts.length > roleTargetNamedMaximum ||
          !Array.isArray(command.feeders) ||
          command.feeders.length > roleTargetFeederCandidateMaximum
        ) {
          throw new Error();
        }
        const named = command.namedTexts.map((text) => {
          if (typeof text !== "string") throw new Error();
          const length = [...text.replace(spaceRunsAtEndsPattern, "")].length;
          if (length < 1 || length > 300) throw new Error();
          return text;
        });
        const feeders = JSON.stringify(
          command.feeders.map((feeder) => ({
            marketCompanyId:
              feeder.marketCompanyId === null
                ? null
                : requireUuid(feeder.marketCompanyId),
            providerCompanyId:
              feeder.providerCompanyId === null
                ? null
                : (() => {
                    if (!providerIdPattern.test(feeder.providerCompanyId)) {
                      throw new Error();
                    }
                    return feeder.providerCompanyId;
                  })(),
            rank: requireInteger(feeder.rank, 1, roleTargetEntryMaximum),
          })),
        );
        const rows = await execute`
          select read.outcome, read.candidates_json as "candidatesJson"
          from private.read_role_target_candidates(
            ${roleId}::pg_catalog.uuid, ${named}::pg_catalog.text[],
            ${feeders}::pg_catalog.jsonb, ${functionKey}::pg_catalog.text) as read
        `;
        return readCandidatesRow(rows);
      }),

    publishRoleTargetRecommendations: (command) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const kind = requireMember(command.kind, roleTargetPublishKinds);
        const correlationId = requireUuid(command.correlationId);
        if (
          !Array.isArray(command.requestIds) ||
          command.requestIds.length > roleTargetRequestIdMaximum
        ) {
          throw new Error();
        }
        const requestIds = command.requestIds.map(requireUuid);
        if ((kind === "ranked") !== (command.set !== null)) throw new Error();
        if ((kind === "ranked") !== (command.policyVersionId !== null)) {
          throw new Error();
        }
        const policyVersionId =
          command.policyVersionId === null
            ? null
            : requireUuid(command.policyVersionId);
        const set = command.set === null ? null : serializeSet(command.set);
        const retriggersSeen = requireInteger(
          command.retriggersSeen,
          0,
          2_147_483_647,
        );
        const rows = await execute`
          select published.outcome, published.set_id as "setId",
            published.set_number as "setNumber", published.settled_count as "settledCount",
            published.follow_up_requested as "followUpRequested"
          from private.publish_role_target_recommendations(
            ${roleId}::pg_catalog.uuid, ${requestIds}::pg_catalog.uuid[],
            ${kind}::pg_catalog.text, ${policyVersionId}::pg_catalog.uuid,
            ${set}::pg_catalog.jsonb, ${correlationId}::pg_catalog.uuid,
            ${retriggersSeen}::pg_catalog.int4) as published
        `;
        return readPublish(rows);
      }),

    loadRoleTargetRecommendations: (command) =>
      run(async (): Promise<LoadRoleTargetRecommendationsPortResult> => {
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.set_json as "setJson", loaded.state_json as "stateJson"
          from private.load_role_target_recommendations(${roleId}::pg_catalog.uuid) as loaded
        `;
        return readLoad(
          rows,
          roleTargetReadOutcomes,
        ) as LoadRoleTargetRecommendationsPortResult;
      }),

    loadRoleTargetRecommendationChanges: (command) =>
      run(async (): Promise<LoadRoleTargetRecommendationChangesPortResult> => {
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.changes_json as "changesJson"
          from private.load_role_target_recommendation_changes(${roleId}::pg_catalog.uuid) as loaded
        `;
        return readChangesRow(
          rows,
          roleTargetReadOutcomes,
        ) as LoadRoleTargetRecommendationChangesPortResult;
      }),

    requestRoleTargetRankingForMember: (command) =>
      run(async () => {
        const { authUserId, memberId } = actorIds(command);
        const roleId = requireUuid(command.roleId);
        const idempotencyKey = requireKey(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select requested.outcome, requested.request_id as "requestId"
          from private.request_role_target_ranking_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(rows, roleTargetMemberRequestOutcomes);
      }),

    loadRoleTargetRecommendationsForMember: (command) =>
      run(async () => {
        const { authUserId, memberId } = actorIds(command);
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.set_json as "setJson", loaded.state_json as "stateJson"
          from private.load_role_target_recommendations_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid) as loaded
        `;
        return readLoad(rows, roleTargetMemberReadOutcomes);
      }),

    loadRoleTargetRecommendationChangesForMember: (command) =>
      run(async () => {
        const { authUserId, memberId } = actorIds(command);
        const roleId = requireUuid(command.roleId);
        const rows = await execute`
          select loaded.outcome, loaded.changes_json as "changesJson"
          from private.load_role_target_recommendation_changes_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid) as loaded
        `;
        return readChangesRow(rows, roleTargetMemberReadOutcomes);
      }),
  });
}
