import type {
  LoadRolePoolMatchesMemberPortResult,
  LoadRolePoolMatchesPortResult,
  LoadTalentPoolMemberPortResult,
  LoadTalentPoolPortResult,
  RefreshTalentPoolPortResult,
  TalentIntelligenceActor,
  TalentPoolEntryView,
  TalentPoolLastJob,
  TalentPoolMatch,
  TalentPoolMatchCounts,
  TalentPoolMatchesAnswer,
  TalentPoolMemberPort,
  TalentPoolPage,
  TalentPoolPageQuery,
  TalentPoolRoleKind,
  TalentPoolWorkerPort,
} from "@provena/application";
import {
  careerSeniorityValues,
  isOutcomeReasonCode,
  isTalentFunctionKey,
  outcomeReasonCodeGroup,
  outcomeReasonCodesMaximum,
  roleBrainSeniorityLevelRank,
  roleBrainSeniorityLevels,
  talentPoolClosedReasons,
  talentPoolEndedBy,
  talentPoolEndedReasonLists,
  talentPoolEntryKinds,
  talentPoolEntryStatuses,
  talentPoolFurthestStages,
  talentPoolListMaximum,
  talentPoolListStatusFilters,
  talentPoolLocationTextMaximum,
  talentPoolMatchDoorMaximum,
  talentPoolMatchExclusions,
  talentPoolMatchFreshness,
  talentPoolMatchScanCeiling,
  talentPoolRefreshPageMaximum,
  type CareerSeniority,
  type RoleBrainSeniorityLevel,
  type TalentFunctionKey,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNull,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type TalentPoolQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies. A key the readers do not know, a client name
 * or id included, refuses the whole answer; so does a match for another client that names its origin Role,
 * a reason code that is not grouped, a second match for one person or a count that cannot be true. Nothing
 * here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid talent pool database result.");
}

const refreshKeys = [
  "outcome",
  "readCount",
  "openedCount",
  "updatedCount",
  "closedCount",
  "unchangedCount",
  "awaitingRecordCount",
  "pageFull",
  "passComplete",
] as const;
const matchesRowKeys = ["outcome", "matchesJson"] as const;
const entriesRowKeys = ["outcome", "entriesJson"] as const;
const answerKeys = [
  "roleId",
  "roleKind",
  "policyVersion",
  "recentContactDays",
  "staleAfterDays",
  "candidateCount",
  "truncatedCount",
  "excluded",
  "matches",
] as const;
const roleKindKeys = ["functionKey", "seniorityMin", "seniorityMax"] as const;
const matchKeys = [
  "personId",
  "entryId",
  "kind",
  "furthestStage",
  "endedBy",
  "endedOn",
  "endedReasonList",
  "endedReasonCodes",
  "originRoleFilled",
  "ownClient",
  "originRoleId",
  "originKind",
  "lastJob",
  "freshness",
  "profileFreshAt",
  "locationText",
] as const;
const pageKeys = ["entries", "nextAfterEntryId"] as const;
const entryKeys = [
  "entryId",
  "personId",
  "kind",
  "status",
  "closedReason",
  "furthestStage",
  "endedBy",
  "endedOn",
  "endedReasonList",
  "endedReasonCodes",
  "originRoleId",
  "originCompanyId",
  "originRoleFilled",
  "originTrainingUse",
  "originKind",
  "lastJob",
  "revisitAfter",
  "enteredAt",
  "closedAt",
  "updatedAt",
] as const;

const maximumInt4 = 2_147_483_647;
const monthPattern = /^[0-9]{4}-(?:0[1-9]|1[0-2])$/u;
const datePattern = /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/u;
const trainingUses = ["allowed", "denied", "unknown"] as const;

function readLevel(value: unknown): RoleBrainSeniorityLevel {
  return readMember(value, roleBrainSeniorityLevels);
}

function readFunctionKey(value: unknown): TalentFunctionKey {
  if (!isTalentFunctionKey(value)) fail();
  return value;
}

/** The kind of a Role, whose band runs from its lowest level to its highest. */
function readRoleKind(value: unknown): TalentPoolRoleKind {
  const record = readRecord(value, roleKindKeys);
  const seniorityMin = readLevel(record.seniorityMin);
  const seniorityMax = readLevel(record.seniorityMax);
  if (
    roleBrainSeniorityLevelRank(seniorityMin) >
    roleBrainSeniorityLevelRank(seniorityMax)
  ) {
    fail();
  }
  return Object.freeze({
    functionKey: readFunctionKey(record.functionKey),
    seniorityMax,
    seniorityMin,
  });
}

function readNullableRoleKind(value: unknown): TalentPoolRoleKind | null {
  return value === null ? null : readRoleKind(value);
}

/** A person's last job: a level on the career ladder, which can be unknown, and unknown only as a pair. */
function readLastJob(value: unknown): TalentPoolLastJob {
  const record = readRecord(value, roleKindKeys);
  const seniorityMin = readMember<CareerSeniority>(
    record.seniorityMin,
    careerSeniorityValues,
  );
  const seniorityMax = readMember<CareerSeniority>(
    record.seniorityMax,
    careerSeniorityValues,
  );
  if ((seniorityMin === "unknown") !== (seniorityMax === "unknown")) fail();
  return Object.freeze({
    functionKey: readFunctionKey(record.functionKey),
    seniorityMax,
    seniorityMin,
  });
}

/**
 * The coded reasons of an end, each grouped (a Role Brain item is one word, never its id), each once, and
 * none without the list they came from.
 */
function readReasons(
  list: unknown,
  codes: unknown,
): Readonly<{
  list: (typeof talentPoolEndedReasonLists)[number] | null;
  codes: readonly string[];
}> {
  const endedList = readNullableMember(list, talentPoolEndedReasonLists);
  if (!Array.isArray(codes) || codes.length > outcomeReasonCodesMaximum) {
    fail();
  }
  const read = codes.map((code) => {
    if (!isOutcomeReasonCode(code) || outcomeReasonCodeGroup(code) !== code) {
      fail();
    }
    return code;
  });
  if (new Set(read).size !== read.length) fail();
  if (endedList === null && read.length > 0) fail();
  return Object.freeze({ codes: Object.freeze(read), list: endedList });
}

function readCounts(value: unknown): TalentPoolMatchCounts {
  const record = readRecord(value, talentPoolMatchExclusions);
  const counts = {} as Record<
    (typeof talentPoolMatchExclusions)[number],
    number
  >;
  for (const key of talentPoolMatchExclusions) {
    counts[key] = readInteger(record[key], 0, maximumInt4);
  }
  return Object.freeze(counts);
}

function readMatch(value: unknown, askedRole: string): TalentPoolMatch {
  const record = readRecord(value, matchKeys);
  const kind = readMember(record.kind, talentPoolEntryKinds);
  const endedBy = readMember(record.endedBy, talentPoolEndedBy);
  if ((kind === "not_now") !== (endedBy === "not_now_reply")) fail();
  const endedOn = readString(record.endedOn);
  if (!monthPattern.test(endedOn)) fail();
  const reasons = readReasons(record.endedReasonList, record.endedReasonCodes);
  if (
    (endedBy === "not_now_reply") !==
    (reasons.list === "triage_not_interested_chips")
  ) {
    fail();
  }
  const ownClient = readBoolean(record.ownClient);
  const originRoleId =
    record.originRoleId === null ? null : readUuid(record.originRoleId);
  // Another client's Role is never named: only the asked Role's own client sees where its entry came from.
  if (ownClient !== (originRoleId !== null) || originRoleId === askedRole) {
    fail();
  }
  const profileFreshAt =
    record.profileFreshAt === null
      ? null
      : new Date(readTimestampText(record.profileFreshAt));
  const locationText = readNullableString(record.locationText);
  if (
    locationText !== null &&
    [...locationText].length > talentPoolLocationTextMaximum
  ) {
    fail();
  }
  return Object.freeze({
    endedBy,
    endedOn,
    endedReasonCodes: reasons.codes,
    endedReasonList: reasons.list,
    entryId: readUuid(record.entryId),
    freshness: readMember(record.freshness, talentPoolMatchFreshness),
    furthestStage: readMember(record.furthestStage, talentPoolFurthestStages),
    kind,
    lastJob: readLastJob(record.lastJob),
    locationText,
    originKind: readNullableRoleKind(record.originKind),
    originRoleFilled: readBoolean(record.originRoleFilled),
    originRoleId,
    ownClient,
    personId: readUuid(record.personId),
    profileFreshAt,
  });
}

function readMatchesAnswer(
  value: unknown,
  expected: Readonly<{ roleId: string; limit: number }>,
): TalentPoolMatchesAnswer {
  const record = readRecord(value, answerKeys);
  const roleId = readUuid(record.roleId);
  if (roleId !== expected.roleId) fail();
  // The door scans at most the ceiling, so more candidates than that cannot be true.
  const candidateCount = readInteger(
    record.candidateCount,
    0,
    talentPoolMatchScanCeiling,
  );
  const truncatedCount = readInteger(record.truncatedCount, 0, maximumInt4);
  const excluded = readCounts(record.excluded);
  const excludedTotal = talentPoolMatchExclusions.reduce(
    (total, key) => total + excluded[key],
    0,
  );
  if (!Array.isArray(record.matches)) fail();
  if (
    record.matches.length > expected.limit ||
    excludedTotal + record.matches.length > candidateCount
  ) {
    fail();
  }
  const roleKind = readRoleKind(record.roleKind);
  // A Role of function other is not ready, so no answer is ever about one.
  if (roleKind.functionKey === "other") fail();
  const matches = record.matches.map((match) => readMatch(match, roleId));
  if (new Set(matches.map((match) => match.personId)).size !== matches.length) {
    fail();
  }
  return Object.freeze({
    candidateCount,
    excluded,
    matches: Object.freeze(matches),
    policyVersion: readInteger(record.policyVersion, 1, maximumInt4),
    recentContactDays: readInteger(record.recentContactDays, 1, 3650),
    roleId,
    roleKind,
    staleAfterDays: readInteger(record.staleAfterDays, 1, 3650),
    truncatedCount,
  });
}

function readEntry(
  value: unknown,
  filters: TalentPoolPageQuery,
): TalentPoolEntryView {
  const record = readRecord(value, entryKeys);
  const kind = readMember(record.kind, talentPoolEntryKinds);
  const status = readMember(record.status, talentPoolEntryStatuses);
  const closedReason = readNullableMember(
    record.closedReason,
    talentPoolClosedReasons,
  );
  const endedBy = readMember(record.endedBy, talentPoolEndedBy);
  if (
    (status === "closed") !== (closedReason !== null) ||
    (kind === "not_now") !== (endedBy === "not_now_reply")
  ) {
    fail();
  }
  const endedOn = readString(record.endedOn);
  const revisitAfter = readNullableString(record.revisitAfter);
  if (
    !datePattern.test(endedOn) ||
    (revisitAfter !== null && !datePattern.test(revisitAfter)) ||
    (kind === "not_now") !== (revisitAfter !== null)
  ) {
    fail();
  }
  const reasons = readReasons(record.endedReasonList, record.endedReasonCodes);
  const closedAt =
    record.closedAt === null
      ? null
      : new Date(readTimestampText(record.closedAt));
  if ((status === "closed") !== (closedAt !== null)) fail();
  const personId = readUuid(record.personId);
  if (
    (filters.kind !== null && kind !== filters.kind) ||
    (filters.status !== "all" && status !== filters.status) ||
    (filters.personId !== null && personId !== filters.personId)
  ) {
    fail();
  }
  return Object.freeze({
    closedAt,
    closedReason,
    endedBy,
    endedOn,
    endedReasonCodes: reasons.codes,
    endedReasonList: reasons.list,
    enteredAt: new Date(readTimestampText(record.enteredAt)),
    entryId: readUuid(record.entryId),
    furthestStage: readMember(record.furthestStage, talentPoolFurthestStages),
    kind,
    lastJob: record.lastJob === null ? null : readLastJob(record.lastJob),
    originCompanyId: readUuid(record.originCompanyId),
    originKind: readNullableRoleKind(record.originKind),
    originRoleFilled: readBoolean(record.originRoleFilled),
    originRoleId: readUuid(record.originRoleId),
    originTrainingUse: readMember(record.originTrainingUse, trainingUses),
    personId,
    revisitAfter,
    status,
    updatedAt: new Date(readTimestampText(record.updatedAt)),
  });
}

function readPage(value: unknown, query: TalentPoolPageQuery): TalentPoolPage {
  const record = readRecord(value, pageKeys);
  if (!Array.isArray(record.entries) || record.entries.length > query.limit) {
    fail();
  }
  const entries = record.entries.map((entry) => readEntry(entry, query));
  let previous = query.afterEntryId;
  for (const entry of entries) {
    if (previous !== null && entry.entryId <= previous) fail();
    previous = entry.entryId;
  }
  const next =
    record.nextAfterEntryId === null ? null : readUuid(record.nextAfterEntryId);
  // A cursor exists only after a full page, and is that page's last entry.
  if (
    next !== null &&
    (entries.length !== query.limit || next !== entries.at(-1)?.entryId)
  ) {
    fail();
  }
  return Object.freeze({
    entries: Object.freeze(entries),
    nextAfterEntryId: next,
  });
}

function memberIds(actor: TalentIntelligenceActor) {
  const memberId = normalizeUuidInput(actor.actorMemberId);
  const authUserId = normalizeUuidInput(actor.actorAuthUserId);
  if (memberId === null || authUserId === null) throw new Error();
  return { authUserId, memberId };
}

function matchesRequest(query: Readonly<{ roleId: string; limit: number }>) {
  const roleId = normalizeUuidInput(query.roleId);
  if (roleId === null) throw new Error();
  return {
    limit: readInteger(query.limit, 1, talentPoolMatchDoorMaximum),
    roleId,
  };
}

function pageRequest(query: TalentPoolPageQuery): TalentPoolPageQuery {
  const personId =
    query.personId === null ? null : normalizeUuidInput(query.personId);
  const afterEntryId =
    query.afterEntryId === null ? null : normalizeUuidInput(query.afterEntryId);
  if (
    (query.personId !== null && personId === null) ||
    (query.afterEntryId !== null && afterEntryId === null)
  ) {
    throw new Error();
  }
  return Object.freeze({
    afterEntryId,
    kind: readNullableMember(query.kind, talentPoolEntryKinds),
    limit: readInteger(query.limit, 1, talentPoolListMaximum),
    personId,
    status: readMember(query.status, talentPoolListStatusFilters),
  });
}

/** A refusal carries no document. */
function readOutcome<Refusal extends string>(
  row: Readonly<Record<string, unknown>>,
  documentKey: string,
  refusals: readonly Refusal[],
): Refusal {
  const outcome = readMember(row.outcome, refusals);
  readNull(row[documentKey]);
  return outcome;
}

const matchRefusals = [
  "role_not_found",
  "role_not_ready",
  "invalid_request",
] as const;
const matchMemberRefusals = [...matchRefusals, "actor_forbidden"] as const;
const pageRefusals = ["invalid_request"] as const;
const pageMemberRefusals = [...pageRefusals, "actor_forbidden"] as const;

function readRefresh(
  row: Readonly<Record<string, unknown>>,
  limit: number,
): RefreshTalentPoolPortResult {
  const counts = {
    awaitingRecordCount: readInteger(row.awaitingRecordCount, 0, maximumInt4),
    closedCount: readInteger(row.closedCount, 0, maximumInt4),
    openedCount: readInteger(row.openedCount, 0, maximumInt4),
    readCount: readInteger(row.readCount, 0, limit),
    unchangedCount: readInteger(row.unchangedCount, 0, maximumInt4),
    updatedCount: readInteger(row.updatedCount, 0, maximumInt4),
  };
  const pageFull = readBoolean(row.pageFull);
  const passComplete = readBoolean(row.passComplete);
  const outcome = readMember(row.outcome, [
    "refreshed",
    "busy",
    "invalid_request",
  ] as const);
  if (outcome !== "refreshed") {
    // A refusal did nothing, so it counted nothing.
    if (
      Object.values(counts).some((count) => count !== 0) ||
      pageFull ||
      passComplete
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  // The page stopped at its size or the pass reached the last person: never both, never neither.
  if (pageFull === passComplete || (pageFull && counts.readCount !== limit)) {
    fail();
  }
  return Object.freeze({
    ...counts,
    outcome,
    pageFull,
    passComplete,
  });
}

export function createTalentPoolRepository(
  execute: TalentPoolQueryExecutor,
  createError: () => Error,
): TalentPoolWorkerPort & TalentPoolMemberPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    refreshTalentPoolEntries: (command: Readonly<{ limit: number }>) =>
      run(async (): Promise<RefreshTalentPoolPortResult> => {
        const limit = readInteger(
          command.limit,
          1,
          talentPoolRefreshPageMaximum,
        );
        const rows = await execute`
          select answer.outcome, answer.read_count as "readCount",
            answer.opened_count as "openedCount", answer.updated_count as "updatedCount",
            answer.closed_count as "closedCount", answer.unchanged_count as "unchangedCount",
            answer.awaiting_record_count as "awaitingRecordCount",
            answer.page_full as "pageFull", answer.pass_complete as "passComplete"
          from private.refresh_talent_pool_entries(${limit}::pg_catalog.int4) as answer
        `;
        return readRefresh(readSingleRow(rows, refreshKeys), limit);
      }),

    loadRolePoolMatches: (query: Readonly<{ roleId: string; limit: number }>) =>
      run(async (): Promise<LoadRolePoolMatchesPortResult> => {
        const request = matchesRequest(query);
        const rows = await execute`
          select answer.outcome, answer.matches_json as "matchesJson"
          from private.load_role_pool_matches(
            ${request.roleId}::pg_catalog.uuid, ${request.limit}::pg_catalog.int4) as answer
        `;
        const row = readSingleRow(rows, matchesRowKeys);
        if (row.outcome === "loaded") {
          return Object.freeze({
            answer: readMatchesAnswer(row.matchesJson, request),
            outcome: "loaded" as const,
          });
        }
        return Object.freeze({
          outcome: readOutcome(row, "matchesJson", matchRefusals),
        });
      }),

    loadRolePoolMatchesForMember: (
      actor: TalentIntelligenceActor,
      query: Readonly<{ roleId: string; limit: number }>,
    ) =>
      run(async (): Promise<LoadRolePoolMatchesMemberPortResult> => {
        const { authUserId, memberId } = memberIds(actor);
        const request = matchesRequest(query);
        const rows = await execute`
          select answer.outcome, answer.matches_json as "matchesJson"
          from private.load_role_pool_matches_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${request.roleId}::pg_catalog.uuid, ${request.limit}::pg_catalog.int4) as answer
        `;
        const row = readSingleRow(rows, matchesRowKeys);
        if (row.outcome === "loaded") {
          return Object.freeze({
            answer: readMatchesAnswer(row.matchesJson, request),
            outcome: "loaded" as const,
          });
        }
        return Object.freeze({
          outcome: readOutcome(row, "matchesJson", matchMemberRefusals),
        });
      }),

    loadTalentPool: (query: TalentPoolPageQuery) =>
      run(async (): Promise<LoadTalentPoolPortResult> => {
        const request = pageRequest(query);
        const rows = await execute`
          select answer.outcome, answer.entries_json as "entriesJson"
          from private.load_talent_pool(
            ${request.status}::pg_catalog.text, ${request.kind}::pg_catalog.text,
            ${request.personId}::pg_catalog.uuid, ${request.afterEntryId}::pg_catalog.uuid,
            ${request.limit}::pg_catalog.int4) as answer
        `;
        const row = readSingleRow(rows, entriesRowKeys);
        if (row.outcome === "loaded") {
          return Object.freeze({
            outcome: "loaded" as const,
            page: readPage(row.entriesJson, request),
          });
        }
        return Object.freeze({
          outcome: readOutcome(row, "entriesJson", pageRefusals),
        });
      }),

    loadTalentPoolForMember: (
      actor: TalentIntelligenceActor,
      query: TalentPoolPageQuery,
    ) =>
      run(async (): Promise<LoadTalentPoolMemberPortResult> => {
        const { authUserId, memberId } = memberIds(actor);
        const request = pageRequest(query);
        const rows = await execute`
          select answer.outcome, answer.entries_json as "entriesJson"
          from private.load_talent_pool_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${request.status}::pg_catalog.text, ${request.kind}::pg_catalog.text,
            ${request.personId}::pg_catalog.uuid, ${request.afterEntryId}::pg_catalog.uuid,
            ${request.limit}::pg_catalog.int4) as answer
        `;
        const row = readSingleRow(rows, entriesRowKeys);
        if (row.outcome === "loaded") {
          return Object.freeze({
            outcome: "loaded" as const,
            page: readPage(row.entriesJson, request),
          });
        }
        return Object.freeze({
          outcome: readOutcome(row, "entriesJson", pageMemberRefusals),
        });
      }),
  });
}
