import type {
  AdvanceCareerFactsWalkPortResult,
  ClaimedCareerFactsPerson,
  ClaimPeopleForCareerFactsPortResult,
  PersonCareerFactsWorkerPort,
  ReadCareerFactsWalkPortResult,
  RelinkPersonEmploymentStintsPortResult,
  UnlinkedEmployerGroup,
  WritePersonCareerFactsCommand,
  WritePersonCareerFactsPortResult,
} from "@provena/application";
import {
  careerFactsClaimLimitMaximum,
  careerFactsClaimOutcomes,
  careerFactsClaimScanLimitMaximum,
  careerFactsDeleteOutcomes,
  careerFactsProviders,
  careerFactsRelinkLimitMaximum,
  careerFactsRelinkOutcomes,
  careerFactsStintMaximum,
  careerFactsUnlinkedGroupLimitMaximum,
  careerFactsUnlinkedMinimumPeopleMaximum,
  careerFactsWalkAdvanceOutcomes,
  careerFactsWalkReadOutcomes,
  careerFactsWalks,
  careerFactsWriteOutcomes,
  readCareerHistory,
  type CareerFactsClaimReason,
  type PersonCareerFactsDraft,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readRecord,
  readRows,
  readSingleRow,
  readString,
  readUuid,
} from "../triage-repository-values.ts";

export type PersonCareerFactsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was not
 * written for is refused instead of half-read. A claimed person carries ids, a reason and the history the
 * claim projects (a job's employer, title and dates), and nothing else; a key the readers do not know is
 * refused. A history that does not read as the projection is handed on as null, so one malformed profile is
 * stored as unreadable and never throws away a batch. Nothing here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid career facts database result.");
}

const buildReasons = [
  "missing",
  "snapshot_changed",
  "rule_changed",
  "month_changed",
] as const satisfies readonly CareerFactsClaimReason[];
const deleteReasons = [
  "merged",
  "snapshot_unusable",
] as const satisfies readonly CareerFactsClaimReason[];

const claimKeys = ["outcome", "people", "scannedCount", "lastId"] as const;
const claimedPersonKeys = [
  "personId",
  "action",
  "reason",
  "profileSnapshotId",
  "history",
] as const;
const writeKeys = ["outcome", "stintCount", "linkedCount"] as const;
const deleteKeys = ["outcome"] as const;
const relinkKeys = [
  "outcome",
  "scannedCount",
  "relinkedCount",
  "skippedCount",
  "lastId",
] as const;
const walkReadKeys = ["outcome", "afterId"] as const;
const walkAdvanceKeys = ["outcome", "afterId"] as const;
const unlinkedKeys = [
  "employerKey",
  "provider",
  "providerCompanyId",
  "employerDomain",
  "employerName",
  "personCount",
  "hasConflict",
] as const;

const maximumTextLength = 400;
const monthStartPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])-01$/u;

function readNull(value: unknown): void {
  if (value !== null) fail();
}

function readClaimedPerson(value: unknown): ClaimedCareerFactsPerson {
  const record = readRecord(value, claimedPersonKeys);
  const personId = readUuid(record.personId);
  const action = readMember(record.action, ["build", "delete"] as const);
  if (action === "delete") {
    readNull(record.profileSnapshotId);
    readNull(record.history);
    return Object.freeze({
      action,
      personId,
      reason: readMember(record.reason, deleteReasons),
    });
  }
  return Object.freeze({
    action,
    history: readCareerHistory(record.history),
    personId,
    profileSnapshotId: readUuid(record.profileSnapshotId),
    reason: readMember(record.reason, buildReasons),
  });
}

/**
 * A window's last id is where the next one starts, so one that does not sort after the cursor the window
 * began at would make a walk read the same rows again. The database answers only forward ids; this refuses
 * a revision that does not.
 */
function readForwardCursor(value: unknown, after: string | null): string {
  const lastId = readUuid(value);
  if (after !== null && lastId <= after) fail();
  return lastId;
}

function readClaim(
  value: unknown,
  scanLimit: number,
  after: string | null,
): ClaimPeopleForCareerFactsPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, careerFactsClaimOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.people);
    readNull(row.scannedCount);
    readNull(row.lastId);
    return Object.freeze({ outcome });
  }
  if (
    !Array.isArray(row.people) ||
    row.people.length > careerFactsClaimLimitMaximum
  ) {
    fail();
  }
  const people = row.people.map(readClaimedPerson);
  if (new Set(people.map((person) => person.personId)).size !== people.length) {
    fail();
  }
  const scannedCount = readInteger(row.scannedCount, 0, scanLimit);
  if (people.length > scannedCount) fail();
  if (outcome === "done") {
    if (people.length !== 0 || scannedCount !== 0) fail();
    readNull(row.lastId);
    return Object.freeze({
      lastId: null,
      outcome,
      people: Object.freeze([]) as readonly [],
      scannedCount: 0 as const,
    });
  }
  const lastId = readForwardCursor(row.lastId, after);
  if (scannedCount === 0) fail();
  if (outcome === "none_due") {
    if (people.length !== 0) fail();
    return Object.freeze({
      lastId,
      outcome,
      people: Object.freeze([]) as readonly [],
      scannedCount,
    });
  }
  if (people.length === 0) fail();
  return Object.freeze({
    lastId,
    outcome,
    people: Object.freeze(people),
    scannedCount,
  });
}

function readWritten(value: unknown): WritePersonCareerFactsPortResult {
  const row = readSingleRow(value, writeKeys);
  const outcome = readMember(row.outcome, careerFactsWriteOutcomes);
  if (outcome !== "written") {
    readNull(row.stintCount);
    readNull(row.linkedCount);
    return Object.freeze({ linkedCount: null, outcome, stintCount: null });
  }
  const stintCount = readInteger(row.stintCount, 0, careerFactsStintMaximum);
  return Object.freeze({
    linkedCount: readInteger(row.linkedCount, 0, stintCount),
    outcome,
    stintCount,
  });
}

function readRelinked(
  value: unknown,
  limit: number,
  after: string | null,
): RelinkPersonEmploymentStintsPortResult {
  const row = readSingleRow(value, relinkKeys);
  const outcome = readMember(row.outcome, careerFactsRelinkOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.scannedCount);
    readNull(row.relinkedCount);
    readNull(row.skippedCount);
    readNull(row.lastId);
    return Object.freeze({ outcome });
  }
  if (outcome === "empty") {
    if (
      row.scannedCount !== 0 ||
      row.relinkedCount !== 0 ||
      row.skippedCount !== 0
    ) {
      fail();
    }
    readNull(row.lastId);
    return Object.freeze({
      lastId: null,
      outcome,
      relinkedCount: 0 as const,
      scannedCount: 0 as const,
      skippedCount: 0 as const,
    });
  }
  const scannedCount = readInteger(row.scannedCount, 1, limit);
  const relinkedCount = readInteger(
    row.relinkedCount,
    outcome === "relinked" ? 1 : 0,
    outcome === "relinked" ? scannedCount : 0,
  );
  const skippedCount = readInteger(
    row.skippedCount,
    0,
    scannedCount - relinkedCount,
  );
  return Object.freeze({
    lastId: readForwardCursor(row.lastId, after),
    outcome,
    relinkedCount,
    scannedCount,
    skippedCount,
  });
}

function readWalkCursor(value: unknown): ReadCareerFactsWalkPortResult {
  const row = readSingleRow(value, walkReadKeys);
  const outcome = readMember(row.outcome, careerFactsWalkReadOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.afterId);
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    after: row.afterId === null ? null : readUuid(row.afterId),
    outcome,
  });
}

function readAdvancedWalk(
  value: unknown,
  from: string | null,
  to: string | null,
): AdvanceCareerFactsWalkPortResult {
  const row = readSingleRow(value, walkAdvanceKeys);
  const outcome = readMember(row.outcome, careerFactsWalkAdvanceOutcomes);
  if (outcome === "invalid_request") {
    readNull(row.afterId);
    return Object.freeze({ outcome });
  }
  const after = row.afterId === null ? null : readUuid(row.afterId);
  if (outcome === "advanced" && (to === null || after !== to)) fail();
  if (outcome === "finished" && (to !== null || after !== null)) fail();
  if (outcome === "stale" && after === from) fail();
  return Object.freeze({ after, outcome });
}

function readText(value: unknown): string {
  const text = readString(value);
  if (text === "" || text.length > maximumTextLength) fail();
  return text;
}

function readNullableText(value: unknown): string | null {
  return value === null ? null : readText(value);
}

function readUnlinkedGroups(
  value: unknown,
  limit: number,
): readonly UnlinkedEmployerGroup[] {
  const rows = readRows(value, unlinkedKeys);
  if (rows.length > limit) fail();
  const groups = rows.map((row) =>
    Object.freeze({
      employerDomain: readNullableText(row.employerDomain),
      employerKey: readText(row.employerKey),
      employerName: readNullableText(row.employerName),
      hasConflict: readBoolean(row.hasConflict),
      personCount: readInteger(row.personCount, 1),
      provider: readNullableMember(row.provider, careerFactsProviders),
      providerCompanyId: readNullableText(row.providerCompanyId),
    }),
  );
  if (
    new Set(groups.map((group) => group.employerKey)).size !== groups.length
  ) {
    fail();
  }
  return Object.freeze(groups);
}

function requireUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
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

/** A cursor is the id of the last person or stint looked at, or null for the start of a walk. */
function requireCursor(value: unknown): string | null {
  return value === null ? null : requireUuid(value);
}

function requireWalk(value: unknown): (typeof careerFactsWalks)[number] {
  const walk = careerFactsWalks.find((candidate) => candidate === value);
  if (walk === undefined) throw new Error();
  return walk;
}

function requireMonthStart(value: unknown): string {
  if (typeof value !== "string" || !monthStartPattern.test(value)) {
    throw new Error();
  }
  return value;
}

/** The payload the write door checks, with exactly the keys it expects and no other. */
function serializeFacts(facts: PersonCareerFactsDraft): string {
  if (facts.stints.length > careerFactsStintMaximum) throw new Error();
  return JSON.stringify({
    buildStatus: facts.buildStatus,
    currentStintOrdinal: facts.currentStintOrdinal,
    employerCount: facts.employerCount,
    historyTruncated: facts.historyTruncated,
    monthsAtCurrentEmployer: facts.monthsAtCurrentEmployer,
    monthsInCurrentTitle: facts.monthsInCurrentTitle,
    monthsSinceLastTitleChange: facts.monthsSinceLastTitleChange,
    promotedIntoCurrentTitleHeuristic: facts.promotedIntoCurrentTitleHeuristic,
    promotionsAtCurrentEmployerHeuristic:
      facts.promotionsAtCurrentEmployerHeuristic,
    stints: facts.stints.map((stint) => ({
      employerDomain: stint.employerDomain,
      employerName: stint.employerName,
      endMonth: stint.endMonth,
      endPrecision: stint.endPrecision,
      functionKey: stint.functionKey,
      isCurrent: stint.isCurrent,
      ordinal: stint.ordinal,
      providerCompanyId: stint.providerCompanyId,
      seniorityMax: stint.seniorityMax,
      seniorityMin: stint.seniorityMin,
      source: stint.source,
      sourceIndex: stint.sourceIndex,
      spanEndMonth: stint.spanEndMonth,
      spanEndPrecision: stint.spanEndPrecision,
      spanIsCurrent: stint.spanIsCurrent,
      spanOrdinal: stint.spanOrdinal,
      spanStartMonth: stint.spanStartMonth,
      spanStartPrecision: stint.spanStartPrecision,
      startMonth: stint.startMonth,
      startPrecision: stint.startPrecision,
      title: stint.title,
      titleOrdinal: stint.titleOrdinal,
    })),
    titleChangesAtCurrentEmployer: facts.titleChangesAtCurrentEmployer,
  });
}

export function createPersonCareerFactsRepository(
  execute: PersonCareerFactsQueryExecutor,
  createError: () => Error,
): PersonCareerFactsWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimPeopleForCareerFacts: (
      command: Parameters<
        PersonCareerFactsWorkerPort["claimPeopleForCareerFacts"]
      >[0],
    ) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          careerFactsClaimLimitMaximum,
        );
        const ruleVersion = requireInteger(command.ruleVersion, 1, 32767);
        const figuresAsOf = requireMonthStart(command.figuresAsOf);
        const scanLimit = requireInteger(
          command.scanLimit,
          1,
          careerFactsClaimScanLimitMaximum,
        );
        const after = requireCursor(command.after);
        const rows = await execute`
          select claimed.outcome, claimed.people,
            claimed.scanned_count as "scannedCount", claimed.last_id as "lastId"
          from private.claim_people_for_career_facts(
            ${limit}::pg_catalog.int4, ${scanLimit}::pg_catalog.int4,
            ${ruleVersion}::pg_catalog.int4, ${figuresAsOf}::pg_catalog.date,
            ${after}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows, scanLimit, after);
      }),

    writePersonCareerFacts: (command: WritePersonCareerFactsCommand) =>
      run(async () => {
        const personId = requireUuid(command.personId);
        const profileSnapshotId = requireUuid(command.profileSnapshotId);
        const ruleVersion = requireInteger(command.ruleVersion, 1, 32767);
        const figuresAsOf = requireMonthStart(command.figuresAsOf);
        const facts = serializeFacts(command.facts);
        const rows = await execute`
          select written.outcome, written.stint_count as "stintCount",
            written.linked_count as "linkedCount"
          from private.write_person_career_facts(
            ${personId}::pg_catalog.uuid, ${profileSnapshotId}::pg_catalog.uuid,
            ${ruleVersion}::pg_catalog.int4, ${figuresAsOf}::pg_catalog.date,
            ${facts}::pg_catalog.jsonb) as written
        `;
        return readWritten(rows);
      }),

    deletePersonCareerFacts: (personId: string) =>
      run(async () => {
        const rows = await execute`
          select removed.outcome
          from private.delete_person_career_facts(
            ${requireUuid(personId)}::pg_catalog.uuid) as removed
        `;
        return Object.freeze({
          outcome: readMember(
            readSingleRow(rows, deleteKeys).outcome,
            careerFactsDeleteOutcomes,
          ),
        });
      }),

    relinkPersonEmploymentStints: (
      command: Parameters<
        PersonCareerFactsWorkerPort["relinkPersonEmploymentStints"]
      >[0],
    ) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          careerFactsRelinkLimitMaximum,
        );
        const after = requireCursor(command.after);
        const rows = await execute`
          select relinked.outcome, relinked.scanned_count as "scannedCount",
            relinked.relinked_count as "relinkedCount", relinked.last_id as "lastId"
          from private.relink_person_employment_stints(
            ${limit}::pg_catalog.int4, ${after}::pg_catalog.uuid) as relinked
        `;
        return readRelinked(rows, limit, after);
      }),

    readCareerFactsWalk: (
      command: Parameters<
        PersonCareerFactsWorkerPort["readCareerFactsWalk"]
      >[0],
    ) =>
      run(async () => {
        const walk = requireWalk(command.walk);
        const rows = await execute`
          select cursor.outcome, cursor.after_id as "afterId"
          from private.read_career_facts_walk(${walk}::pg_catalog.text) as cursor
        `;
        return readWalkCursor(rows);
      }),

    advanceCareerFactsWalk: (
      command: Parameters<
        PersonCareerFactsWorkerPort["advanceCareerFactsWalk"]
      >[0],
    ) =>
      run(async () => {
        const walk = requireWalk(command.walk);
        const from = requireCursor(command.from);
        const to = requireCursor(command.to);
        const rows = await execute`
          select moved.outcome, moved.after_id as "afterId"
          from private.advance_career_facts_walk(
            ${walk}::pg_catalog.text, ${from}::pg_catalog.uuid,
            ${to}::pg_catalog.uuid) as moved
        `;
        return readAdvancedWalk(rows, from, to);
      }),

    readUnlinkedEmployerCounts: (
      command: Parameters<
        PersonCareerFactsWorkerPort["readUnlinkedEmployerCounts"]
      >[0],
    ) =>
      run(async () => {
        const limit = requireInteger(
          command.limit,
          1,
          careerFactsUnlinkedGroupLimitMaximum,
        );
        const minimumPeople = requireInteger(
          command.minimumPeople,
          1,
          careerFactsUnlinkedMinimumPeopleMaximum,
        );
        const rows = await execute`
          select unlinked.employer_key as "employerKey", unlinked.provider,
            unlinked.provider_company_id as "providerCompanyId",
            unlinked.employer_domain as "employerDomain",
            unlinked.employer_name as "employerName",
            unlinked.person_count as "personCount",
            unlinked.has_conflict as "hasConflict"
          from private.read_unlinked_employer_counts(
            ${limit}::pg_catalog.int4, ${minimumPeople}::pg_catalog.int4) as unlinked
        `;
        return readUnlinkedGroups(rows, limit);
      }),
  });
}
