import type {
  BeginPersonProfileRefreshPortResult,
  ClaimPersonProfileRefreshesPortResult,
  LoadPersonProfileRefreshesPortResult,
  PersonProfileRefreshMemberPort,
  PersonProfileRefreshMoveRecord,
  PersonProfileRefreshMoveView,
  PersonProfileRefreshStoredRow,
  PersonProfileRefreshView,
  PersonProfileRefreshWorkerPort,
  QueueReadyPoolProfileRefreshesPortResult,
  ReadProfileCareerHistoryPortResult,
  RecordPersonProfileRefreshCommand,
  RecordPersonProfileRefreshPortResult,
  RequestPersonProfileRefreshPortResult,
} from "@provena/application";
import {
  careerFactsProviders,
  personProfileRefreshBeginOutcomes,
  personProfileRefreshClaimExcludedMaximum,
  personProfileRefreshClaimLimitMaximum,
  personProfileRefreshClaimOutcomes,
  personProfileRefreshErrorCodes,
  personProfileRefreshHistoryOutcomes,
  personProfileRefreshIdempotencyKeyMaximum,
  personProfileRefreshLoadOutcomes,
  personProfileRefreshNotRefreshableReasons,
  personProfileRefreshOutcomes,
  personProfileRefreshQueueLimitMaximum,
  personProfileRefreshQueueOutcomes,
  personProfileRefreshRecordOutcomes,
  personProfileRefreshRequestedFor,
  personProfileRefreshRequestOutcomes,
  personProfileRefreshResultCodes,
  personProfileRefreshStatuses,
  readCareerHistory,
  type PersonProfileRefreshRequestOutcome,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type PersonProfileRefreshQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was
 * not written for is refused instead of half-read, and an outcome that carries a field it should not (or
 * lacks one it must) is refused too. A refresh as a caller sees it never holds a cost, a reservation, a
 * Member, a snapshot or a key, and the readers refuse a document that does. The career history of a
 * profile is handed on as the domain's reader parses it: one that does not read as the projection is null,
 * so a malformed profile never throws away a batch. Nothing here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid profile refresh database result.");
}

const requestKeys = [
  "outcome",
  "refreshJson",
  "nextEligibleAt",
  "reason",
] as const;
const refreshKeys = [
  "refreshId",
  "requestedFor",
  "roleId",
  "status",
  "outcome",
  "resultCode",
  "requestedAt",
  "checkedAt",
] as const;
const loadKeys = ["outcome", "refreshJson"] as const;
const loadedKeys = [
  "personId",
  "profileObservedAt",
  "lastCheckedAt",
  "lastOutcome",
  "stale",
  "nextEligibleAt",
  "refreshable",
  "openRefresh",
  "refreshes",
  "moves",
] as const;
const moveViewKeys = [
  "fromName",
  "toName",
  "fromMarketCompanyId",
  "toMarketCompanyId",
  "movedMonth",
  "detectedAt",
] as const;
const queueKeys = ["outcome", "queuedCount"] as const;
const claimKeys = ["outcome", "interruptedCount", "refreshesJson"] as const;
const claimedKeys = ["refreshId", "requestedFor"] as const;
const beginKeys = [
  "outcome",
  "linkedinUrl",
  "previousSnapshotId",
  "previousHistory",
  "resultCode",
  "nextEligibleAt",
] as const;
const historyKeys = ["outcome", "history"] as const;
const recordKeys = ["outcome", "refreshOutcome", "resultCode"] as const;
const storedRowKeys = [
  "providerPersonId",
  "linkedinUrl",
  "firstName",
  "lastName",
  "fullName",
  "headline",
  "currentTitle",
  "currentCompanyName",
  "photoUrl",
  "profileJson",
  "contentChecksum",
] as const;
const moveRecordKeys = [
  "fromName",
  "fromProvider",
  "fromProviderCompanyId",
  "fromDomain",
  "toName",
  "toProviderCompanyId",
  "toDomain",
  "movedMonth",
] as const;

const loadedRefreshesMaximum = 10;
const loadedMovesMaximum = 5;
const monthStartPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])-01$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const maximumUrlLength = 2048;

function readNull(value: unknown): void {
  if (value !== null) fail();
}

function readJsonDate(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readNullableJsonDate(value: unknown): Date | null {
  const text = readNullableTimestampText(value);
  return text === null ? null : new Date(text);
}

function readRefreshView(value: unknown): PersonProfileRefreshView {
  const record = readRecord(value, refreshKeys);
  return Object.freeze({
    checkedAt: readNullableJsonDate(record.checkedAt),
    outcome: readNullableMember(record.outcome, personProfileRefreshOutcomes),
    refreshId: readUuid(record.refreshId),
    requestedAt: readJsonDate(record.requestedAt),
    requestedFor: readMember(
      record.requestedFor,
      personProfileRefreshRequestedFor,
    ),
    resultCode: readNullableMember(
      record.resultCode,
      personProfileRefreshResultCodes,
    ),
    roleId: readNullableUuid(record.roleId),
    status: readMember(record.status, personProfileRefreshStatuses),
  });
}

function readRequest(
  value: unknown,
  allowed: readonly PersonProfileRefreshRequestOutcome[],
): RequestPersonProfileRefreshPortResult {
  const row = readSingleRow(value, requestKeys);
  const outcome = readMember(row.outcome, allowed);
  const open = outcome === "requested" || outcome === "already_requested";
  const waits =
    outcome === "recently_checked" || outcome === "not_found_recently";
  const refresh = open ? readRefreshView(row.refreshJson) : null;
  if (!open && row.refreshJson !== null) fail();
  if (waits) {
    if (row.nextEligibleAt === null) fail();
  } else {
    readNull(row.nextEligibleAt);
  }
  if (outcome === "not_refreshable") {
    if (row.reason === null) fail();
  } else {
    readNull(row.reason);
  }
  return Object.freeze({
    nextEligibleAt: waits ? readDate(row.nextEligibleAt) : null,
    outcome,
    reason: readNullableMember(
      row.reason,
      personProfileRefreshNotRefreshableReasons,
    ),
    refresh,
  });
}

function readMoveView(value: unknown): PersonProfileRefreshMoveView {
  const record = readRecord(value, moveViewKeys);
  const movedMonth = readNullableString(record.movedMonth);
  if (movedMonth !== null && !monthStartPattern.test(movedMonth)) fail();
  return Object.freeze({
    detectedAt: readJsonDate(record.detectedAt),
    fromMarketCompanyId: readNullableUuid(record.fromMarketCompanyId),
    fromName: readNullableString(record.fromName),
    movedMonth,
    toMarketCompanyId: readNullableUuid(record.toMarketCompanyId),
    toName: readNullableString(record.toName),
  });
}

function readLoad(value: unknown): LoadPersonProfileRefreshesPortResult {
  const row = readSingleRow(value, loadKeys);
  const outcome = readMember(row.outcome, personProfileRefreshLoadOutcomes);
  if (outcome !== "loaded") {
    readNull(row.refreshJson);
    return Object.freeze({ outcome });
  }
  const record = readRecord(row.refreshJson, loadedKeys);
  if (
    !Array.isArray(record.refreshes) ||
    record.refreshes.length > loadedRefreshesMaximum ||
    !Array.isArray(record.moves) ||
    record.moves.length > loadedMovesMaximum
  ) {
    fail();
  }
  return Object.freeze({
    outcome,
    refreshes: Object.freeze({
      lastCheckedAt: readNullableJsonDate(record.lastCheckedAt),
      lastOutcome: readNullableMember(
        record.lastOutcome,
        personProfileRefreshOutcomes,
      ),
      moves: Object.freeze(record.moves.map(readMoveView)),
      nextEligibleAt: readNullableJsonDate(record.nextEligibleAt),
      openRefresh:
        record.openRefresh === null
          ? null
          : readRefreshView(record.openRefresh),
      personId: readUuid(record.personId),
      profileObservedAt: readNullableJsonDate(record.profileObservedAt),
      refreshable: readBoolean(record.refreshable),
      refreshes: Object.freeze(record.refreshes.map(readRefreshView)),
      stale: readBoolean(record.stale),
    }),
  });
}

function readQueue(value: unknown): QueueReadyPoolProfileRefreshesPortResult {
  const row = readSingleRow(value, queueKeys);
  const outcome = readMember(row.outcome, personProfileRefreshQueueOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.queuedCount);
    return Object.freeze({ outcome, queuedCount: null });
  }
  const queuedCount = readInteger(
    row.queuedCount,
    outcome === "empty" ? 0 : 1,
    outcome === "empty" ? 0 : personProfileRefreshQueueLimitMaximum,
  );
  return Object.freeze({ outcome, queuedCount });
}

function readClaim(
  value: unknown,
  limit: number,
): ClaimPersonProfileRefreshesPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, personProfileRefreshClaimOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.interruptedCount);
    readNull(row.refreshesJson);
    return Object.freeze({ outcome });
  }
  const interruptedCount = readInteger(row.interruptedCount, 0, 100);
  if (!Array.isArray(row.refreshesJson) || row.refreshesJson.length > limit) {
    fail();
  }
  const refreshes = row.refreshesJson.map((item: unknown) => {
    const record = readRecord(item, claimedKeys);
    return Object.freeze({
      refreshId: readUuid(record.refreshId),
      requestedFor: readMember(
        record.requestedFor,
        personProfileRefreshRequestedFor,
      ),
    });
  });
  if (
    new Set(refreshes.map((refresh) => refresh.refreshId)).size !==
    refreshes.length
  ) {
    fail();
  }
  if (outcome === "empty") {
    if (refreshes.length !== 0) fail();
    return Object.freeze({
      interruptedCount,
      outcome,
      refreshes: Object.freeze([]) as readonly [],
    });
  }
  if (refreshes.length === 0) fail();
  return Object.freeze({
    interruptedCount,
    outcome,
    refreshes: Object.freeze(refreshes),
  });
}

function readBegin(value: unknown): BeginPersonProfileRefreshPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, personProfileRefreshBeginOutcomes);
  const none = {
    linkedinUrl: null,
    nextEligibleAt: null,
    previousHistory: null,
    previousSnapshotId: null,
    resultCode: null,
  } as const;
  switch (outcome) {
    case "admitted": {
      const linkedinUrl = readString(row.linkedinUrl);
      if (linkedinUrl === "" || linkedinUrl.length > maximumUrlLength) fail();
      readNull(row.resultCode);
      readNull(row.nextEligibleAt);
      return Object.freeze({
        linkedinUrl,
        nextEligibleAt: null,
        outcome,
        previousHistory:
          row.previousHistory === null
            ? null
            : readCareerHistory(row.previousHistory),
        previousSnapshotId: readNullableUuid(row.previousSnapshotId),
        resultCode: null,
      });
    }
    case "waiting":
      readNull(row.linkedinUrl);
      readNull(row.previousSnapshotId);
      readNull(row.previousHistory);
      readNull(row.resultCode);
      return Object.freeze({
        ...none,
        nextEligibleAt: readDate(row.nextEligibleAt),
        outcome,
      });
    case "ended":
      readNull(row.linkedinUrl);
      readNull(row.previousSnapshotId);
      readNull(row.previousHistory);
      readNull(row.nextEligibleAt);
      return Object.freeze({
        ...none,
        outcome,
        resultCode: readMember(row.resultCode, personProfileRefreshResultCodes),
      });
    default:
      for (const key of [
        "linkedinUrl",
        "previousSnapshotId",
        "previousHistory",
        "resultCode",
        "nextEligibleAt",
      ] as const) {
        readNull(row[key]);
      }
      return Object.freeze({ ...none, outcome });
  }
}

function readHistory(value: unknown): ReadProfileCareerHistoryPortResult {
  const row = readSingleRow(value, historyKeys);
  const outcome = readMember(row.outcome, personProfileRefreshHistoryOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.history);
    return Object.freeze({ outcome });
  }
  return Object.freeze({ history: readCareerHistory(row.history), outcome });
}

function readRecorded(value: unknown): RecordPersonProfileRefreshPortResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(row.outcome, personProfileRefreshRecordOutcomes);
  if (outcome !== "recorded") {
    readNull(row.refreshOutcome);
    readNull(row.resultCode);
    return Object.freeze({ outcome, refreshOutcome: null, resultCode: null });
  }
  return Object.freeze({
    outcome,
    refreshOutcome: readNullableMember(
      row.refreshOutcome,
      personProfileRefreshOutcomes,
    ),
    resultCode: readNullableMember(
      row.resultCode,
      personProfileRefreshResultCodes,
    ),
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

function requireKey(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    [...value].length > personProfileRefreshIdempotencyKeyMaximum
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

function requireText(value: unknown, maximum: number): string {
  if (
    typeof value !== "string" ||
    value === "" ||
    value !== value.trim() ||
    [...value].length > maximum
  ) {
    throw new Error();
  }
  return value;
}

function requireNullableText(value: unknown, maximum: number): string | null {
  return value === null ? null : requireText(value, maximum);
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

/** The row of a matched answer with exactly the keys the record door checks and no other. */
function serializeRow(row: PersonProfileRefreshStoredRow): string {
  const record = row as unknown as Readonly<Record<string, unknown>>;
  if (
    Object.keys(record).sort().join(",") !== [...storedRowKeys].sort().join(",")
  ) {
    throw new Error();
  }
  const profileJson = record.profileJson;
  if (
    typeof profileJson !== "object" ||
    profileJson === null ||
    Array.isArray(profileJson)
  ) {
    throw new Error();
  }
  if (
    typeof record.contentChecksum !== "string" ||
    !checksumPattern.test(record.contentChecksum)
  ) {
    throw new Error();
  }
  const providerPersonId = requireNullableText(record.providerPersonId, 200);
  const linkedinUrl = requireNullableText(record.linkedinUrl, maximumUrlLength);
  if (providerPersonId === null && linkedinUrl === null) throw new Error();
  return JSON.stringify({
    contentChecksum: record.contentChecksum,
    currentCompanyName: requireNullableText(record.currentCompanyName, 300),
    currentTitle: requireNullableText(record.currentTitle, 300),
    firstName: requireNullableText(record.firstName, 150),
    fullName: requireText(record.fullName, 300),
    headline: requireNullableText(record.headline, 500),
    lastName: requireNullableText(record.lastName, 150),
    linkedinUrl,
    photoUrl: requireNullableText(record.photoUrl, maximumUrlLength),
    profileJson,
    providerPersonId,
  });
}

/** The move of a detected change of employer with exactly the keys the record door checks and no other. */
function serializeMove(move: PersonProfileRefreshMoveRecord): string {
  const record = move as unknown as Readonly<Record<string, unknown>>;
  if (
    Object.keys(record).sort().join(",") !==
    [...moveRecordKeys].sort().join(",")
  ) {
    throw new Error();
  }
  const movedMonth = record.movedMonth;
  if (
    movedMonth !== null &&
    (typeof movedMonth !== "string" || !monthStartPattern.test(movedMonth))
  ) {
    throw new Error();
  }
  return JSON.stringify({
    fromDomain: requireNullableText(record.fromDomain, 253),
    fromName: requireNullableText(record.fromName, 300),
    fromProvider: requireMember(record.fromProvider, careerFactsProviders),
    fromProviderCompanyId: requireNullableText(
      record.fromProviderCompanyId,
      200,
    ),
    movedMonth,
    toDomain: requireNullableText(record.toDomain, 253),
    toName: requireNullableText(record.toName, 300),
    toProviderCompanyId: requireNullableText(record.toProviderCompanyId, 200),
  });
}

type RecordArguments = Readonly<{
  answer: string;
  creditsUsedMilli: number | null;
  retryAfterMs: number | null;
  errorCode: string | null;
  row: string | null;
  move: string | null;
}>;

function recordArguments(
  command: RecordPersonProfileRefreshCommand,
): RecordArguments {
  const none = {
    creditsUsedMilli: null,
    errorCode: null,
    move: null,
    retryAfterMs: null,
    row: null,
  } as const;
  const credits = (value: unknown) =>
    requireNullableInteger(value, 0, 1_000_000);
  switch (command.answer) {
    case "matched":
      return {
        ...none,
        answer: command.answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
        move: command.move === null ? null : serializeMove(command.move),
        row: serializeRow(command.row),
      };
    case "not_found":
    case "redacted":
      return {
        ...none,
        answer: command.answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
      };
    case "refused":
      return {
        ...none,
        answer: command.answer,
        errorCode: requireMember(
          command.errorCode,
          personProfileRefreshErrorCodes,
        ),
        retryAfterMs: requireNullableInteger(
          command.retryAfterMs,
          0,
          86_400_000,
        ),
      };
    case "failed":
      return {
        ...none,
        answer: command.answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
        errorCode: requireMember(
          command.errorCode,
          personProfileRefreshErrorCodes,
        ),
      };
    case "ambiguous":
      return {
        ...none,
        answer: command.answer,
        creditsUsedMilli: credits(command.creditsUsedMilli),
        errorCode: requireMember(command.errorCode, [
          "provider_timeout",
          "provider_unavailable",
        ] as const),
      };
  }
}

export function createPersonProfileRefreshRepository(
  execute: PersonProfileRefreshQueryExecutor,
  createError: () => Error,
): Readonly<{
  worker: PersonProfileRefreshWorkerPort;
  member: PersonProfileRefreshMemberPort;
}> {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  const worker = Object.freeze<PersonProfileRefreshWorkerPort>({
    requestPersonProfileRefreshForPoolMatch: (command) =>
      run(async () => {
        const personId = requireUuid(command.personId);
        const roleId = requireUuid(command.roleId);
        const idempotencyKey = requireKey(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select requested.outcome, requested.refresh_json as "refreshJson",
            requested.next_eligible_at as "nextEligibleAt", requested.reason
          from private.request_person_profile_refresh_for_pool_match(
            ${personId}::pg_catalog.uuid, ${roleId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.text, ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(
          rows,
          personProfileRefreshRequestOutcomes.filter(
            (outcome) => outcome !== "actor_forbidden",
          ),
        );
      }),

    queueReadyPoolProfileRefreshes: (command) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          personProfileRefreshQueueLimitMaximum,
        );
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select queued.outcome, queued.queued_count as "queuedCount"
          from private.queue_ready_pool_profile_refreshes(
            ${limit}::pg_catalog.int4, ${correlationId}::pg_catalog.uuid) as queued
        `;
        return readQueue(rows);
      }),

    claimPersonProfileRefreshes: (command) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          personProfileRefreshClaimLimitMaximum,
        );
        if (
          !Array.isArray(command.excludedRefreshIds) ||
          command.excludedRefreshIds.length >
            personProfileRefreshClaimExcludedMaximum
        ) {
          throw new Error();
        }
        const excluded = command.excludedRefreshIds.map(requireUuid);
        const rows = await execute`
          select claimed.outcome, claimed.interrupted_count as "interruptedCount",
            claimed.refreshes_json as "refreshesJson"
          from private.claim_person_profile_refreshes(
            ${limit}::pg_catalog.int4, ${excluded}::pg_catalog.uuid[]) as claimed
        `;
        return readClaim(rows, limit);
      }),

    beginPersonProfileRefresh: (command) =>
      run(async () => {
        const refreshId = requireUuid(command.refreshId);
        const rows = await execute`
          select begun.outcome, begun.linkedin_url as "linkedinUrl",
            begun.previous_snapshot_id as "previousSnapshotId",
            begun.previous_history as "previousHistory",
            begun.result_code as "resultCode",
            begun.next_eligible_at as "nextEligibleAt"
          from private.begin_person_profile_refresh(${refreshId}::pg_catalog.uuid) as begun
        `;
        return readBegin(rows);
      }),

    readProfileCareerHistory: (command) =>
      run(async () => {
        const provider = requireMember(command.provider, careerFactsProviders);
        const schemaVersion = requireInteger(command.schemaVersion, 1, 32767);
        if (
          typeof command.profileJson !== "object" ||
          command.profileJson === null ||
          Array.isArray(command.profileJson)
        ) {
          throw new Error();
        }
        const profile = JSON.stringify(command.profileJson);
        const rows = await execute`
          select read.outcome, read.history
          from private.read_profile_career_history(
            ${provider}::pg_catalog.text, ${schemaVersion}::pg_catalog.int4,
            ${profile}::pg_catalog.jsonb) as read
        `;
        return readHistory(rows);
      }),

    recordPersonProfileRefresh: (command) =>
      run(async () => {
        const refreshId = requireUuid(command.refreshId);
        const sent = recordArguments(command);
        const rows = await execute`
          select recorded.outcome, recorded.refresh_outcome as "refreshOutcome",
            recorded.result_code as "resultCode"
          from private.record_person_profile_refresh(
            ${refreshId}::pg_catalog.uuid, ${sent.answer}::pg_catalog.text,
            ${sent.creditsUsedMilli}::pg_catalog.int8, ${sent.retryAfterMs}::pg_catalog.int8,
            ${sent.errorCode}::pg_catalog.text, ${sent.row}::pg_catalog.jsonb,
            ${sent.move}::pg_catalog.jsonb) as recorded
        `;
        return readRecorded(rows);
      }),
  });

  const member = Object.freeze<PersonProfileRefreshMemberPort>({
    requestPersonProfileRefresh: (command) =>
      run(async () => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const personId = requireUuid(command.personId);
        const roleId = requireNullableUuid(command.roleId);
        const idempotencyKey = requireKey(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select requested.outcome, requested.refresh_json as "refreshJson",
            requested.next_eligible_at as "nextEligibleAt", requested.reason
          from private.request_person_profile_refresh(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${personId}::pg_catalog.uuid, ${roleId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.text, ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(rows, personProfileRefreshRequestOutcomes);
      }),

    loadPersonProfileRefreshes: (command) =>
      run(async () => {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const personId = requireUuid(command.personId);
        const rows = await execute`
          select loaded.outcome, loaded.refresh_json as "refreshJson"
          from private.load_person_profile_refreshes(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${personId}::pg_catalog.uuid) as loaded
        `;
        return readLoad(rows);
      }),
  });

  return Object.freeze({ member, worker });
}
