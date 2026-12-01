import type {
  BeginMarketTrackingLookupCommand,
  BeginMarketTrackingLookupPortResult,
  ClaimMarketTrackingRequestPortResult,
  DeadLetterMarketTrackingRequestPortResult,
  FailMarketTrackingRequestCommand,
  FindMarketCompanyByIdentifierResult,
  LoadMarketCompanyIdentifierConflictsResult,
  LoadMarketTrackingRequestResult,
  MarketCompanyIdentifierConflictCompany,
  MarketCompanyIdentifierConflictView,
  MarketCompanyTrackingWebPort,
  MarketCompanyTrackingWorkerPort,
  MarketTrackingRequestView,
  RecordMarketTrackingLookupCommand,
  RecordMarketTrackingLookupPortResult,
  RequestMarketCompanyPeerTrackingPortCommand,
  RequestMarketCompanyPeerTrackingResult,
  RequestMarketCompanyTrackingPortCommand,
  RequestMarketCompanyTrackingResult,
  ResolveMarketCompanyIdentifierConflictPortCommand,
  ResolveMarketCompanyIdentifierConflictResult,
  TalentIntelligenceActor,
  UntrackMarketCompanyPortCommand,
  UntrackMarketCompanyResult,
} from "@provena/application";
import {
  isMarketTrackingRequestFinal,
  marketCompanyConflictResolveOutcomes,
  marketCompanyIdentifierConflictLoadOutcomes,
  marketCompanyIdentifierConflictResolutions,
  marketCompanyIdentifierConflictSources,
  marketCompanyIdentifierFindOutcomes,
  marketCompanyIdentifierKinds,
  marketCompanyPeerTrackingOutcomes,
  marketCompanyTrackingRequestLoadOutcomes,
  marketCompanyTrackingRequestOutcomes,
  marketCompanyUntrackOutcomes,
  marketCompanySnapshotErrorCodes,
  marketTrackingBeginOutcomes,
  marketTrackingClaimOutcomes,
  marketTrackingDeadLetterOutcomes,
  marketTrackingFailOutcomes,
  marketTrackingFailResultCodes,
  marketTrackingRecordOutcomes,
  marketTrackingRequestEntryReasons,
  marketTrackingRequestNameMaximum,
  marketTrackingRequestResultCodes,
  marketTrackingRequestStatuses,
  marketTrackingRequestStatusResultCodes,
  isCrustCompanyId,
  type MarketCompanyIdentifierKind,
  type MarketTrackingRequestStatus,
} from "@provena/domain";

import {
  isRecord,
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

export type MarketCompanyTrackingQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was
 * not written for is refused instead of half-read, and each outcome's fields are checked against what
 * that outcome carries. A document that names a Member or a Crustdata id has a key the readers do not
 * know and is refused, so neither can reach a caller. Identifiers are normalized before any query.
 * Nothing here logs or echoes a row: the company text is a name and a website.
 */

function fail(): never {
  throw new Error("Invalid market company tracking database result.");
}

const maximumCostMicroUsd = 1_000_000_000;
const maximumQueryTextLength = 200;
const maximumPeerKeyLength = 195;
const maximumListedConflicts = 200;
const maximumExaCompanyIdLength = 64;
const maximumDomainLength = 253;

/** The error codes a caller may record: the crash code is the database's own. */
const providerErrorCodes = marketCompanySnapshotErrorCodes.filter(
  (code) => code !== "lookup_interrupted",
);
const recordedOutcomes = [
  "resolved",
  "unresolved",
  "failed",
  "ambiguous",
  "not_sent",
] as const;
const claimStatuses = ["tracked", "dormant"] as const;

const requestKeys = [
  "outcome",
  "requestId",
  "marketCompanyId",
  "requestStatus",
  "wasReplayed",
] as const;
const untrackKeys = ["outcome", "lockVersion", "wasReplayed"] as const;
const loadRequestKeys = ["outcome", "requestJson"] as const;
const requestJsonKeys = [
  "requestId",
  "entryReason",
  "status",
  "resultCode",
  "name",
  "domain",
  "marketCompanyId",
  "createdAt",
  "settledAt",
] as const;
const loadConflictKeys = ["outcome", "conflictsJson"] as const;
const conflictsJsonKeys = ["conflicts", "truncated"] as const;
const conflictJsonKeys = [
  "conflictId",
  "kind",
  "value",
  "holder",
  "claimant",
  "source",
  "createdAt",
  "lockVersion",
] as const;
const conflictCompanyKeys = [
  "marketCompanyId",
  "name",
  "domain",
  "exaCompanyId",
] as const;
const resolveKeys = ["outcome", "lockVersion"] as const;
const peerKeys = [
  "outcome",
  "requestId",
  "marketCompanyId",
  "wasReplayed",
] as const;
const findKeys = [
  "outcome",
  "marketCompanyId",
  "exaCompanyId",
  "trackingStatus",
] as const;
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "requestId",
  "entryReason",
  "name",
  "domain",
  "queryText",
  "finalAttempt",
] as const;
const beginKeys = ["outcome", "requestId"] as const;
const recordKeys = ["outcome", "requestStatus", "marketCompanyId"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;

function requireUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireActor(actor: TalentIntelligenceActor) {
  return {
    authUserId: requireUuid(actor.actorAuthUserId),
    memberId: requireUuid(actor.actorMemberId),
  };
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

function requireNullableText(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value === "" || value.length > maximum) {
    throw new Error();
  }
  return value;
}

function readNull(value: unknown): void {
  if (value !== null) fail();
}

/** A request whose status and result code the table's own check would refuse is refused here. */
function readStatusAndCode(
  statusValue: unknown,
  codeValue: unknown,
): Readonly<{
  status: MarketTrackingRequestStatus;
  resultCode: (typeof marketTrackingRequestResultCodes)[number] | null;
}> {
  const status = readMember(statusValue, marketTrackingRequestStatuses);
  const resultCode = readNullableMember(
    codeValue,
    marketTrackingRequestResultCodes,
  );
  const allowed = marketTrackingRequestStatusResultCodes[status];
  if (
    resultCode === null
      ? allowed.length > 0
      : !(allowed as readonly string[]).includes(resultCode)
  ) {
    fail();
  }
  return Object.freeze({ resultCode, status });
}

function readRequestView(value: unknown): MarketTrackingRequestView {
  const record = readRecord(value, requestJsonKeys);
  const { resultCode, status } = readStatusAndCode(
    record.status,
    record.resultCode,
  );
  const settledAt = readNullableTimestampText(record.settledAt);
  if (isMarketTrackingRequestFinal(status) !== (settledAt !== null)) fail();
  const name = readNullableString(record.name);
  if (
    name !== null &&
    (name === "" || name.length > marketTrackingRequestNameMaximum)
  ) {
    fail();
  }
  const marketCompanyId = readNullableUuid(record.marketCompanyId);
  if (status === "tracked" && marketCompanyId === null) fail();
  return Object.freeze({
    createdAt: new Date(readTimestampText(record.createdAt)),
    domain: readNullableString(record.domain),
    entryReason: readMember(
      record.entryReason,
      marketTrackingRequestEntryReasons,
    ),
    marketCompanyId,
    name,
    requestId: readUuid(record.requestId),
    resultCode,
    settledAt: settledAt === null ? null : new Date(settledAt),
    status,
  });
}

function readConflictCompany(
  value: unknown,
): MarketCompanyIdentifierConflictCompany {
  const record = readRecord(value, conflictCompanyKeys);
  const name = readString(record.name);
  const exaCompanyId = readString(record.exaCompanyId);
  if (
    name === "" ||
    exaCompanyId === "" ||
    exaCompanyId.length > maximumExaCompanyIdLength
  ) {
    fail();
  }
  return Object.freeze({
    domain: readNullableString(record.domain),
    exaCompanyId,
    marketCompanyId: readUuid(record.marketCompanyId),
    name,
  });
}

function readConflict(value: unknown): MarketCompanyIdentifierConflictView {
  const record = readRecord(value, conflictJsonKeys);
  const holder = readConflictCompany(record.holder);
  const claimant = readConflictCompany(record.claimant);
  const identifier = readString(record.value);
  if (
    holder.marketCompanyId === claimant.marketCompanyId ||
    identifier === ""
  ) {
    fail();
  }
  return Object.freeze({
    claimant,
    conflictId: readUuid(record.conflictId),
    createdAt: new Date(readTimestampText(record.createdAt)),
    holder,
    kind: readMember(record.kind, marketCompanyIdentifierKinds),
    lockVersion: readInteger(record.lockVersion, 0),
    source: readMember(record.source, marketCompanyIdentifierConflictSources),
    value: identifier,
  });
}

function readConflicts(
  value: unknown,
): LoadMarketCompanyIdentifierConflictsResult {
  const row = readSingleRow(value, loadConflictKeys);
  const outcome = readMember(
    row.outcome,
    marketCompanyIdentifierConflictLoadOutcomes,
  );
  if (outcome === "actor_forbidden") {
    readNull(row.conflictsJson);
    return Object.freeze({ outcome });
  }
  const document = readRecord(row.conflictsJson, conflictsJsonKeys);
  if (
    !Array.isArray(document.conflicts) ||
    document.conflicts.length > maximumListedConflicts
  ) {
    fail();
  }
  const conflicts = document.conflicts.map(readConflict);
  const truncated = readBoolean(document.truncated);
  if (truncated && conflicts.length !== maximumListedConflicts) fail();
  return Object.freeze({
    conflicts: Object.freeze(conflicts),
    outcome,
    truncated,
  });
}

function readRequested(value: unknown): RequestMarketCompanyTrackingResult {
  const row = readSingleRow(value, requestKeys);
  const outcome = readMember(row.outcome, marketCompanyTrackingRequestOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (
    outcome === "queued" ||
    outcome === "tracked" ||
    outcome === "already_tracked"
  ) {
    const requestStatus = readMember(
      row.requestStatus,
      marketTrackingRequestStatuses,
    );
    const marketCompanyId = readNullableUuid(row.marketCompanyId);
    if (outcome !== "queued") {
      if (requestStatus !== "tracked" || marketCompanyId === null) fail();
    } else if (
      !wasReplayed &&
      (requestStatus !== "pending" || marketCompanyId !== null)
    ) {
      fail();
    }
    return Object.freeze({
      marketCompanyId,
      outcome,
      requestId: readUuid(row.requestId),
      requestStatus,
      wasReplayed,
    });
  }
  readNull(row.requestId);
  readNull(row.marketCompanyId);
  readNull(row.requestStatus);
  if (wasReplayed) fail();
  return Object.freeze({ outcome });
}

function readUntracked(value: unknown): UntrackMarketCompanyResult {
  const row = readSingleRow(value, untrackKeys);
  const outcome = readMember(row.outcome, marketCompanyUntrackOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  switch (outcome) {
    case "untracked":
    case "unchanged":
      return Object.freeze({
        lockVersion: readInteger(row.lockVersion, 0),
        outcome,
        wasReplayed,
      });
    case "conflict":
    case "idempotency_conflict":
      if (wasReplayed) fail();
      return Object.freeze({
        lockVersion: readInteger(row.lockVersion, 0),
        outcome,
        wasReplayed,
      });
    case "not_found":
    case "invalid_request":
    case "actor_forbidden":
      readNull(row.lockVersion);
      if (wasReplayed) fail();
      return Object.freeze({ outcome });
  }
}

function readLoadedRequest(value: unknown): LoadMarketTrackingRequestResult {
  const row = readSingleRow(value, loadRequestKeys);
  const outcome = readMember(
    row.outcome,
    marketCompanyTrackingRequestLoadOutcomes,
  );
  if (outcome !== "loaded") {
    readNull(row.requestJson);
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    outcome,
    request: readRequestView(row.requestJson),
  });
}

function readResolved(
  value: unknown,
): ResolveMarketCompanyIdentifierConflictResult {
  const row = readSingleRow(value, resolveKeys);
  const outcome = readMember(row.outcome, marketCompanyConflictResolveOutcomes);
  switch (outcome) {
    case "resolved":
    case "unchanged":
    case "stale":
    case "conflict":
      return Object.freeze({
        lockVersion: readInteger(row.lockVersion, 0),
        outcome,
      });
    case "not_found":
    case "invalid_request":
    case "actor_forbidden":
      readNull(row.lockVersion);
      return Object.freeze({ outcome });
  }
}

function readPeer(value: unknown): RequestMarketCompanyPeerTrackingResult {
  const row = readSingleRow(value, peerKeys);
  const outcome = readMember(row.outcome, marketCompanyPeerTrackingOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (outcome === "queued" || outcome === "tracked" || outcome === "conflict") {
    const marketCompanyId = readNullableUuid(row.marketCompanyId);
    if (outcome === "tracked" && marketCompanyId === null) fail();
    if (outcome === "conflict" && marketCompanyId !== null) fail();
    if (outcome === "queued" && !wasReplayed && marketCompanyId !== null)
      fail();
    return Object.freeze({
      marketCompanyId,
      outcome,
      requestId: readUuid(row.requestId),
      wasReplayed,
    });
  }
  readNull(row.requestId);
  readNull(row.marketCompanyId);
  if (wasReplayed) fail();
  return Object.freeze({ outcome });
}

function readFound(value: unknown): FindMarketCompanyByIdentifierResult {
  const row = readSingleRow(value, findKeys);
  const outcome = readMember(row.outcome, marketCompanyIdentifierFindOutcomes);
  if (outcome === "found") {
    const exaCompanyId = readString(row.exaCompanyId);
    if (
      exaCompanyId === "" ||
      exaCompanyId.length > maximumExaCompanyIdLength
    ) {
      fail();
    }
    return Object.freeze({
      exaCompanyId,
      marketCompanyId: readUuid(row.marketCompanyId),
      outcome,
      trackingStatus: readMember(row.trackingStatus, claimStatuses),
    });
  }
  readNull(row.marketCompanyId);
  readNull(row.exaCompanyId);
  readNull(row.trackingStatus);
  return Object.freeze({ outcome });
}

function readClaim(value: unknown): ClaimMarketTrackingRequestPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, marketTrackingClaimOutcomes);
  if (outcome === "claimed") {
    const name = readString(row.name);
    const queryText = readString(row.queryText);
    if (
      name.trim() === "" ||
      name.length > marketTrackingRequestNameMaximum ||
      queryText.trim() === "" ||
      queryText.length > maximumQueryTextLength
    ) {
      fail();
    }
    const domain = readNullableString(row.domain);
    if (
      domain !== null &&
      (domain === "" || domain.length > maximumDomainLength)
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      domain,
      entryReason: readMember(
        row.entryReason,
        marketTrackingRequestEntryReasons,
      ),
      finalAttempt: readBoolean(row.finalAttempt),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      name,
      outcome,
      queryText,
      requestId: readUuid(row.requestId),
    });
  }
  readNull(row.claimToken);
  readNull(row.requestId);
  readNull(row.entryReason);
  readNull(row.name);
  readNull(row.domain);
  readNull(row.queryText);
  readNull(row.finalAttempt);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  readNull(row.leaseExpiresAt);
  return Object.freeze({ outcome });
}

function readBegin(value: unknown): BeginMarketTrackingLookupPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, marketTrackingBeginOutcomes);
  if (outcome === "admitted") {
    return Object.freeze({ outcome, requestId: readUuid(row.requestId) });
  }
  if (outcome === "query_refused" || outcome === "cap_reached") {
    readUuid(row.requestId);
  } else {
    readNull(row.requestId);
  }
  return Object.freeze({ outcome });
}

function readRecorded(value: unknown): RecordMarketTrackingLookupPortResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(row.outcome, marketTrackingRecordOutcomes);
  if (outcome === "not_found" || outcome === "invalid_request") {
    readNull(row.requestStatus);
    readNull(row.marketCompanyId);
    return Object.freeze({
      marketCompanyId: null,
      outcome,
      requestStatus: null,
    });
  }
  const requestStatus = readMember(
    row.requestStatus,
    marketTrackingRequestStatuses,
  );
  const marketCompanyId = readNullableUuid(row.marketCompanyId);
  if (outcome === "released") {
    if (requestStatus !== "pending" || marketCompanyId !== null) fail();
  } else if (outcome === "recorded") {
    if (
      !isMarketTrackingRequestFinal(requestStatus) ||
      (requestStatus === "tracked") !== (marketCompanyId !== null)
    ) {
      fail();
    }
  }
  return Object.freeze({ marketCompanyId, outcome, requestStatus });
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
): DeadLetterMarketTrackingRequestPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(row.outcome, marketTrackingDeadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  readNull(row.retryAt);
  return Object.freeze({ outcome });
}

/** The record operands, checked before anything is sent. */
function recordOperands(command: RecordMarketTrackingLookupCommand) {
  const { record } = command;
  if (
    !isRecord(record) ||
    typeof command.finalRound !== "boolean" ||
    typeof record.costReported !== "boolean"
  ) {
    throw new Error();
  }
  const outcome = requireMember(record.outcome, recordedOutcomes);
  const providerCompanyId = requireNullableText(
    record.providerCompanyId,
    maximumExaCompanyIdLength,
  );
  const name = requireNullableText(
    record.name,
    marketTrackingRequestNameMaximum,
  );
  const domain = requireNullableText(record.domain, maximumDomainLength);
  const errorCode =
    record.errorCode === null
      ? null
      : requireMember(record.errorCode, providerErrorCodes);
  if (outcome === "resolved") {
    if (providerCompanyId === null || name === null || errorCode !== null) {
      throw new Error();
    }
  } else if (providerCompanyId !== null || name !== null || domain !== null) {
    throw new Error();
  }
  return {
    claimToken: requireUuid(command.claimToken),
    costMicroUsd: requireInteger(record.costMicroUsd, 0, maximumCostMicroUsd),
    costReported: record.costReported,
    domain,
    errorCode,
    finalRound: command.finalRound,
    jobRunId: requireUuid(command.jobRunId),
    name,
    outcome,
    providerCompanyId,
  };
}

export function createMarketCompanyTrackingRepository(
  execute: MarketCompanyTrackingQueryExecutor,
  createError: () => Error,
): MarketCompanyTrackingWebPort & MarketCompanyTrackingWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    requestMarketCompanyTracking: (
      actor: TalentIntelligenceActor,
      command: RequestMarketCompanyTrackingPortCommand,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const name = requireNullableText(
          command.name,
          marketTrackingRequestNameMaximum,
        );
        const domain = requireNullableText(command.domain, maximumDomainLength);
        const rows = await execute`
          select asked.outcome, asked.request_id as "requestId",
            asked.market_company_id as "marketCompanyId",
            asked.request_status as "requestStatus",
            asked.was_replayed as "wasReplayed"
          from private.request_market_company_tracking(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${name}::pg_catalog.text, ${domain}::pg_catalog.text,
            ${requireUuid(command.idempotencyKey)}::pg_catalog.uuid,
            ${requireUuid(command.correlationId)}::pg_catalog.uuid) as asked
        `;
        return readRequested(rows);
      }),

    untrackMarketCompany: (
      actor: TalentIntelligenceActor,
      command: UntrackMarketCompanyPortCommand,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const rows = await execute`
          select stopped.outcome, stopped.lock_version as "lockVersion",
            stopped.was_replayed as "wasReplayed"
          from private.untrack_market_company_by_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${requireUuid(command.marketCompanyId)}::pg_catalog.uuid,
            ${requireInteger(command.expectedLockVersion, 0, Number.MAX_SAFE_INTEGER)}::pg_catalog.int8,
            ${requireUuid(command.idempotencyKey)}::pg_catalog.uuid,
            ${requireUuid(command.correlationId)}::pg_catalog.uuid) as stopped
        `;
        return readUntracked(rows);
      }),

    loadMarketTrackingRequest: (
      actor: TalentIntelligenceActor,
      requestId: string,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const rows = await execute`
          select loaded.outcome, loaded.request_json as "requestJson"
          from private.load_market_tracking_request(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${requireUuid(requestId)}::pg_catalog.uuid) as loaded
        `;
        return readLoadedRequest(rows);
      }),

    loadMarketCompanyIdentifierConflicts: (actor: TalentIntelligenceActor) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const rows = await execute`
          select loaded.outcome, loaded.conflicts_json as "conflictsJson"
          from private.load_market_company_identifier_conflicts(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        return readConflicts(rows);
      }),

    resolveMarketCompanyIdentifierConflict: (
      actor: TalentIntelligenceActor,
      command: ResolveMarketCompanyIdentifierConflictPortCommand,
    ) =>
      run(async () => {
        const { authUserId, memberId } = requireActor(actor);
        const resolution = requireMember(
          command.resolution,
          marketCompanyIdentifierConflictResolutions,
        );
        const rows = await execute`
          select resolved.outcome, resolved.lock_version as "lockVersion"
          from private.resolve_market_company_identifier_conflict(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${requireUuid(command.conflictId)}::pg_catalog.uuid,
            ${resolution}::pg_catalog.text,
            ${requireInteger(command.expectedLockVersion, 0, Number.MAX_SAFE_INTEGER)}::pg_catalog.int8,
            ${requireUuid(command.correlationId)}::pg_catalog.uuid) as resolved
        `;
        return readResolved(rows);
      }),

    requestMarketCompanyPeerTracking: (
      command: RequestMarketCompanyPeerTrackingPortCommand,
    ) =>
      run(async () => {
        if (
          typeof command.idempotencyKey !== "string" ||
          command.idempotencyKey.length < 1 ||
          command.idempotencyKey.length > maximumPeerKeyLength ||
          typeof command.name !== "string" ||
          command.name === "" ||
          (command.crustCompanyId !== null &&
            !isCrustCompanyId(command.crustCompanyId))
        ) {
          throw new Error();
        }
        const name = requireNullableText(
          command.name,
          marketTrackingRequestNameMaximum,
        );
        const domain = requireNullableText(command.domain, maximumDomainLength);
        const rows = await execute`
          select asked.outcome, asked.request_id as "requestId",
            asked.market_company_id as "marketCompanyId",
            asked.was_replayed as "wasReplayed"
          from private.request_market_company_peer_tracking(
            ${command.idempotencyKey}::pg_catalog.text, ${name}::pg_catalog.text,
            ${domain}::pg_catalog.text, ${command.crustCompanyId}::pg_catalog.text,
            ${requireUuid(command.correlationId)}::pg_catalog.uuid) as asked
        `;
        return readPeer(rows);
      }),

    findMarketCompanyByIdentifier: (
      kind: MarketCompanyIdentifierKind,
      value: string,
    ) =>
      run(async () => {
        const checkedKind = requireMember(kind, marketCompanyIdentifierKinds);
        if (typeof value !== "string" || value === "") throw new Error();
        const rows = await execute`
          select found.outcome, found.market_company_id as "marketCompanyId",
            found.exa_company_id as "exaCompanyId",
            found.tracking_status as "trackingStatus"
          from private.find_market_company_by_identifier(
            ${checkedKind}::pg_catalog.text, ${value}::pg_catalog.text) as found
        `;
        return readFound(rows);
      }),

    claimMarketTrackingRequest: (jobRunId: string) =>
      run(async () => {
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.request_id as "requestId",
            claimed.entry_reason as "entryReason", claimed.name,
            claimed.domain, claimed.query_text as "queryText",
            claimed.final_attempt as "finalAttempt"
          from private.claim_market_tracking_request(
            ${requireUuid(jobRunId)}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),

    beginMarketTrackingLookup: (command: BeginMarketTrackingLookupCommand) =>
      run(async () => {
        const skipReason =
          command.skipReason === null
            ? null
            : requireMember(command.skipReason, ["query_refused"] as const);
        const rows = await execute`
          select begun.outcome, begun.request_id as "requestId"
          from private.begin_market_tracking_lookup(
            ${requireUuid(command.jobRunId)}::pg_catalog.uuid,
            ${requireUuid(command.claimToken)}::pg_catalog.uuid,
            ${skipReason}::pg_catalog.text) as begun
        `;
        return readBegin(rows);
      }),

    recordMarketTrackingLookup: (command: RecordMarketTrackingLookupCommand) =>
      run(async () => {
        const operands = recordOperands(command);
        const rows = await execute`
          select recorded.outcome, recorded.request_status as "requestStatus",
            recorded.market_company_id as "marketCompanyId"
          from private.record_market_tracking_lookup(
            ${operands.jobRunId}::pg_catalog.uuid, ${operands.claimToken}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text, ${operands.providerCompanyId}::pg_catalog.text,
            ${operands.name}::pg_catalog.text, ${operands.domain}::pg_catalog.text,
            ${operands.costMicroUsd}::pg_catalog.int8, ${operands.costReported}::pg_catalog.bool,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.finalRound}::pg_catalog.bool) as recorded
        `;
        return readRecorded(rows);
      }),

    failMarketTrackingRequest: (command: FailMarketTrackingRequestCommand) =>
      run(async () => {
        if (typeof command.release !== "boolean") throw new Error();
        const resultCode =
          command.resultCode === null
            ? null
            : requireMember(command.resultCode, marketTrackingFailResultCodes);
        if (command.release !== (resultCode === null)) throw new Error();
        const rows = await execute`
          select failed.outcome
          from private.fail_market_tracking_request(
            ${requireUuid(command.jobRunId)}::pg_catalog.uuid,
            ${requireUuid(command.claimToken)}::pg_catalog.uuid,
            ${resultCode}::pg_catalog.text, ${command.release}::pg_catalog.bool) as failed
        `;
        return readOutcomeOnly(rows, marketTrackingFailOutcomes);
      }),

    deadLetterMarketTrackingRequest: (jobRunId: string) =>
      run(async () => {
        const rows = await execute`
          select dead.outcome, dead.retry_at as "retryAt"
          from private.dead_letter_market_tracking_request(
            ${requireUuid(jobRunId)}::pg_catalog.uuid) as dead
        `;
        return readDeadLetter(rows);
      }),
  });
}
