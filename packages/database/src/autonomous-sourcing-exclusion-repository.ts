import type {
  AddAutonomousSourcingExclusionCommand,
  AddAutonomousSourcingExclusionOutcome,
  AddAutonomousSourcingExclusionResult,
  AutonomousSourcingActor,
  AutonomousSourcingExclusion,
  AutonomousSourcingExclusionMatch,
  AutonomousSourcingExclusionPort,
  AutonomousSourcingExclusionsView,
  LiftAutonomousSourcingExclusionCommand,
  LiftAutonomousSourcingExclusionOutcome,
  LiftAutonomousSourcingExclusionResult,
  LoadAutonomousSourcingExclusionsPortResult,
} from "@provena/application";
import {
  autonomousSourcingExclusionKinds,
  autonomousSourcingExclusionOrigins,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingExclusionQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a company name and a Member's reason are free text. This package
 * does not import `@provena/contracts` (the dependency-cruiser package boundary),
 * so the shape is checked here rather than with a contract schema.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing exclusion database result.");
}

/** The read lists at most this many exclusions; the door sets `truncated` beyond it. */
const maximumExclusions = 200;
const maximumNameLength = 300;
const maximumNoteLength = 500;
const maximumCount = 1_000_000;

const rowKeys = [
  "outcome",
  "exclusionsJson",
  "matchesJson",
  "truncated",
] as const;
const exclusionKeys = [
  "exclusionId",
  "kind",
  "origin",
  "displayName",
  "domain",
  "note",
  "createdAt",
  "createdByName",
  "lockVersion",
  "liftable",
  "matchedCount",
] as const;
const matchKeys = ["targetCompanyId", "exclusionId"] as const;

/** The origin each kind is written with; a role brain item has no fixed writer. */
const originOfKind: Readonly<Record<string, string | undefined>> = {
  client_affiliate: "agent",
  client_self: "system",
  member_added: "member",
};

function readExclusion(value: unknown): AutonomousSourcingExclusion {
  const record = readRecord(value, exclusionKeys);
  const kind = readMember(record.kind, autonomousSourcingExclusionKinds);
  const origin = readMember(record.origin, autonomousSourcingExclusionOrigins);
  // The table pairs each kind with the writer that may write it.
  const expectedOrigin = originOfKind[kind];
  if (expectedOrigin !== undefined && origin !== expectedOrigin) fail();
  const displayName = readNonEmptyString(record.displayName);
  if (displayName.trim() === "" || displayName.length > maximumNameLength) {
    fail();
  }
  const domain = readNullableString(record.domain);
  if (domain === "") fail();
  const note = readNullableString(record.note);
  if (
    note !== null &&
    (note.trim() === "" || note.length > maximumNoteLength)
  ) {
    fail();
  }
  const createdByName = readNullableString(record.createdByName);
  // Only a Member's exclusion names a Member.
  if ((createdByName !== null) !== (origin === "member")) fail();
  if (createdByName === "") fail();
  const liftable = readBoolean(record.liftable);
  // Only the client company's own exclusion cannot be lifted.
  if (liftable !== (kind !== "client_self")) fail();
  return Object.freeze({
    createdAt: new Date(readTimestampText(record.createdAt)),
    createdByName,
    displayName,
    domain,
    exclusionId: readUuid(record.exclusionId),
    kind,
    liftable,
    lockVersion: readInteger(record.lockVersion, 0),
    matchedCount: readInteger(record.matchedCount, 0, maximumCount),
    note,
    origin,
  });
}

function readMatch(value: unknown): AutonomousSourcingExclusionMatch {
  const record = readRecord(value, matchKeys);
  return Object.freeze({
    exclusionId: readUuid(record.exclusionId),
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readView(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingExclusionsView {
  if (!Array.isArray(row.exclusionsJson)) fail();
  if (row.exclusionsJson.length > maximumExclusions) fail();
  const exclusions = row.exclusionsJson.map(readExclusion);
  const ids = new Set(exclusions.map((exclusion) => exclusion.exclusionId));
  if (ids.size !== exclusions.length) fail();
  // The client company's own comes first, and a Role has one.
  const clientPositions = exclusions.flatMap((exclusion, index) =>
    exclusion.kind === "client_self" ? [index] : [],
  );
  if (
    clientPositions.length > 1 ||
    (clientPositions.length === 1 && clientPositions[0] !== 0)
  ) {
    fail();
  }
  const truncated = readBoolean(row.truncated);
  if (truncated && exclusions.length !== maximumExclusions) fail();
  if (!Array.isArray(row.matchesJson)) fail();
  const matches = row.matchesJson.map(readMatch);
  if (
    new Set(matches.map((match) => match.targetCompanyId)).size !==
    matches.length
  ) {
    fail();
  }
  // A company is matched by an exclusion on the list. With more than the list
  // holds, the first match may be one that was cut off.
  if (!truncated && matches.some((match) => !ids.has(match.exclusionId))) {
    fail();
  }
  // An exclusion covers at least the companies it is the first match of.
  for (const exclusion of exclusions) {
    const first = matches.filter(
      (match) => match.exclusionId === exclusion.exclusionId,
    ).length;
    if (first > exclusion.matchedCount) fail();
  }
  return Object.freeze({
    exclusions: Object.freeze(exclusions),
    matches: Object.freeze(matches),
    truncated,
  });
}

const addKeys = [
  "outcome",
  "exclusionId",
  "lockVersion",
  "matchedCount",
  "cancelledSearchCount",
  "wasReplayed",
] as const;
/** A company has one search a cycle, so an exclusion settles at most one per open cycle. */
const maximumCancelledSearches = 1_000;
const addOutcomes = [
  "excluded",
  "replayed",
  "already_excluded",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_found",
  "name_invalid",
  "idempotency_conflict",
] as const satisfies readonly AddAutonomousSourcingExclusionOutcome[];
/** Outcomes decided before an exclusion existed, so they carry nothing. */
const addEmptyOutcomes: readonly AddAutonomousSourcingExclusionOutcome[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_found",
  "name_invalid",
  "idempotency_conflict",
];

function readAddRow(value: unknown): AddAutonomousSourcingExclusionResult {
  const row = readSingleRow(value, addKeys);
  const outcome = readMember(row.outcome, addOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (addEmptyOutcomes.includes(outcome)) {
    if (
      row.exclusionId !== null ||
      row.lockVersion !== null ||
      row.matchedCount !== null ||
      row.cancelledSearchCount !== null
    ) {
      fail();
    }
    return Object.freeze({
      cancelledSearchCount: null,
      exclusionId: null,
      lockVersion: null,
      matchedCount: null,
      outcome,
      wasReplayed,
    });
  }
  const matchedCount = readInteger(row.matchedCount, 0, maximumCount);
  const cancelledSearchCount = readInteger(
    row.cancelledSearchCount,
    0,
    maximumCancelledSearches,
  );
  // A name that was already excluded covers nothing new and settles nothing.
  if (
    outcome === "already_excluded" &&
    (matchedCount !== 0 || cancelledSearchCount !== 0)
  ) {
    fail();
  }
  return Object.freeze({
    cancelledSearchCount,
    exclusionId: readUuid(row.exclusionId),
    lockVersion: BigInt(readInteger(row.lockVersion, 0)),
    matchedCount,
    outcome,
    wasReplayed,
  });
}

const liftKeys = ["outcome", "lockVersion", "wasReplayed"] as const;
const liftOutcomes = [
  "lifted",
  "unchanged",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_found",
  "exclusion_locked",
  "state_conflict",
  "idempotency_conflict",
] as const satisfies readonly LiftAutonomousSourcingExclusionOutcome[];
/** Outcomes decided before the exclusion was read. */
const liftEmptyOutcomes: readonly LiftAutonomousSourcingExclusionOutcome[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_found",
];

function readLiftRow(value: unknown): LiftAutonomousSourcingExclusionResult {
  const row = readSingleRow(value, liftKeys);
  const outcome = readMember(row.outcome, liftOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (liftEmptyOutcomes.includes(outcome)) {
    if (row.lockVersion !== null) fail();
    return Object.freeze({ lockVersion: null, outcome, wasReplayed });
  }
  const lockVersion = BigInt(readInteger(row.lockVersion, 0));
  // A lift bumps the version, so a lifted exclusion is at version 1 or more.
  if ((outcome === "lifted" || outcome === "replayed") && lockVersion < 1) {
    fail();
  }
  return Object.freeze({ lockVersion, outcome, wasReplayed });
}

/** Every identifier is checked before any query; a bad one never reaches the database. */
function readIdentifiers(
  command: AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      idempotencyKey: string;
      correlationId: string;
    }>,
) {
  const memberId = normalizeUuidInput(command.actorMemberId);
  const authUserId = normalizeUuidInput(command.actorAuthUserId);
  const roleId = normalizeUuidInput(command.roleId);
  const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
  const correlationId = normalizeUuidInput(command.correlationId);
  if (
    memberId === null ||
    authUserId === null ||
    roleId === null ||
    idempotencyKey === null ||
    correlationId === null
  ) {
    throw new Error();
  }
  return { authUserId, correlationId, idempotencyKey, memberId, roleId };
}

/** The web doors: read a Role's exclusions, add one, and lift one. */
export function createAutonomousSourcingExclusionRepository(
  execute: AutonomousSourcingExclusionQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingExclusionPort {
  return Object.freeze({
    async loadAutonomousSourcingExclusions(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingExclusionsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.exclusions_json as "exclusionsJson",
            loaded.matches_json as "matchesJson",
            loaded.truncated as "truncated"
          from private.load_autonomous_sourcing_exclusions(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, rowKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (
            row.exclusionsJson !== null ||
            row.matchesJson !== null ||
            row.truncated !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readView(row),
        });
      } catch {
        throw createError();
      }
    },
    async addAutonomousSourcingExclusion(
      command: AddAutonomousSourcingExclusionCommand,
    ): Promise<AddAutonomousSourcingExclusionResult> {
      try {
        const ids = readIdentifiers(command);
        const subject = command.subject;
        let targetCompanyId: string | null = null;
        let displayName: string | null = null;
        let domain: string | null = null;
        if (subject.source === "listed") {
          targetCompanyId = normalizeUuidInput(subject.targetCompanyId);
          if (targetCompanyId === null) throw new Error();
        } else if (subject.source === "typed") {
          if (
            typeof subject.displayName !== "string" ||
            (subject.domain !== null && typeof subject.domain !== "string")
          ) {
            throw new Error();
          }
          displayName = subject.displayName;
          domain = subject.domain;
        } else {
          throw new Error();
        }
        if (command.note !== null && typeof command.note !== "string") {
          throw new Error();
        }
        const rows = await execute`
          select added.outcome, added.exclusion_id as "exclusionId",
            added.lock_version as "lockVersion",
            added.matched_count as "matchedCount",
            added.cancelled_search_count as "cancelledSearchCount",
            added.was_replayed as "wasReplayed"
          from private.add_autonomous_sourcing_exclusion(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${ids.roleId}::pg_catalog.uuid,
            ${targetCompanyId}::pg_catalog.uuid,
            ${displayName}::pg_catalog.text, ${domain}::pg_catalog.text,
            ${command.note}::pg_catalog.text,
            ${ids.idempotencyKey}::pg_catalog.uuid,
            ${ids.correlationId}::pg_catalog.uuid) as added
        `;
        return readAddRow(rows);
      } catch {
        throw createError();
      }
    },
    async liftAutonomousSourcingExclusion(
      command: LiftAutonomousSourcingExclusionCommand,
    ): Promise<LiftAutonomousSourcingExclusionResult> {
      try {
        const ids = readIdentifiers(command);
        const exclusionId = normalizeUuidInput(command.exclusionId);
        if (
          exclusionId === null ||
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select lifted.outcome, lifted.lock_version as "lockVersion",
            lifted.was_replayed as "wasReplayed"
          from private.lift_autonomous_sourcing_exclusion(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${ids.roleId}::pg_catalog.uuid, ${exclusionId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${ids.idempotencyKey}::pg_catalog.uuid,
            ${ids.correlationId}::pg_catalog.uuid) as lifted
        `;
        return readLiftRow(rows);
      } catch {
        throw createError();
      }
    },
  });
}
