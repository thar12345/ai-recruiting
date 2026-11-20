import type {
  AutonomousSourcingActor,
  AutonomousSourcingPauseReason,
  AutonomousSourcingTargetListCompany,
  AutonomousSourcingTargetListLastSearch,
  AutonomousSourcingTargetListPort,
  AutonomousSourcingTargetListSearchStatus,
  AutonomousSourcingTargetListSource,
  AutonomousSourcingTargetListView,
  AutonomousSourcingTargetStatus,
  AutonomousSourcingTargetStatusReason,
  LoadAutonomousSourcingTargetListPortResult,
} from "@provena/application";
import { autonomousSourcingTargetSourceGroups } from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingTargetListQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a company reason is free text. This package does not import
 * `@provena/contracts` (the dependency-cruiser package boundary), so the shape is
 * checked here rather than with a contract schema.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing target list database result.");
}

const pauseReasons = [
  "queue_full",
  "targets_exhausted",
  "low_approval",
  "monthly_cap_reached",
  "role_inactive",
  "role_brain_not_approved",
] as const satisfies readonly AutonomousSourcingPauseReason[];
const targetStatuses = [
  "pending_lookup",
  "not_found",
  "queued",
  "searching",
  "exhausted",
  "dropped",
] as const satisfies readonly AutonomousSourcingTargetStatus[];
const targetStatusReasons = [
  "no_match",
  "lookup_failed",
  "lookup_ambiguous",
  "lookup_interrupted",
  "query_refused",
  "duplicate_company",
] as const satisfies readonly AutonomousSourcingTargetStatusReason[];
const searchStatuses = [
  "planned",
  "dispatched",
  "persisted",
  "failed",
  "ambiguous",
  "not_sent",
] as const satisfies readonly AutonomousSourcingTargetListSearchStatus[];
const unsettledSearchStatuses: readonly AutonomousSourcingTargetListSearchStatus[] =
  ["planned", "dispatched"];
const identifiedStatuses: readonly AutonomousSourcingTargetStatus[] = [
  "queued",
  "searching",
  "exhausted",
];

/** The read lists at most this many companies; the door sets `truncated` beyond it. */
const maximumCompanies = 200;
const maximumReasonLength = 1_000;
const maximumProfilesFound = 1_000_000;

const rowKeys = ["outcome", "listJson", "companiesJson", "truncated"] as const;
const listKeys = ["enabled", "pauseReason", "cycleNumber"] as const;
const companyKeys = [
  "targetCompanyId",
  "position",
  "name",
  "domain",
  "identified",
  "status",
  "statusReason",
  "excluded",
  "pinned",
  "lockVersion",
  "sources",
  "lastSearch",
] as const;
const sourceKeys = ["group", "reason", "lastSeenAt"] as const;
const lastSearchKeys = [
  "status",
  "profilesFound",
  "settledAt",
  "cycleNumber",
] as const;

function readSource(value: unknown): AutonomousSourcingTargetListSource {
  const record = readRecord(value, sourceKeys);
  const reason = readNonEmptyString(record.reason);
  if (reason.trim() === "" || reason.length > maximumReasonLength) fail();
  return Object.freeze({
    group: readMember(record.group, autonomousSourcingTargetSourceGroups),
    lastSeenAt: new Date(readTimestampText(record.lastSeenAt)),
    reason,
  });
}

function readSources(
  value: unknown,
): readonly AutonomousSourcingTargetListSource[] {
  if (!Array.isArray(value)) fail();
  const sources = value.map(readSource);
  // One source per group, best group first: the order the door promises.
  const ranks = sources.map((source) =>
    autonomousSourcingTargetSourceGroups.indexOf(source.group),
  );
  if (ranks.some((rank, index) => index > 0 && rank <= ranks[index - 1]!)) {
    fail();
  }
  return Object.freeze(sources);
}

function readLastSearch(
  value: unknown,
): AutonomousSourcingTargetListLastSearch {
  const record = readRecord(value, lastSearchKeys);
  const status = readMember(record.status, searchStatuses);
  const settledAt =
    record.settledAt === null
      ? null
      : new Date(readTimestampText(record.settledAt));
  // The table settles a search that is not planned or dispatched, and only then.
  if ((settledAt === null) !== unsettledSearchStatuses.includes(status)) {
    fail();
  }
  return Object.freeze({
    cycleNumber: readInteger(record.cycleNumber, 1),
    profilesFound: readInteger(record.profilesFound, 0, maximumProfilesFound),
    settledAt,
    status,
  });
}

function readCompany(value: unknown): AutonomousSourcingTargetListCompany {
  const record = readRecord(value, companyKeys);
  const status = readMember(record.status, targetStatuses);
  const statusReason = readNullableMember(
    record.statusReason,
    targetStatusReasons,
  );
  // A reason is kept only for a company that is not found or dropped.
  if (statusReason !== null && status !== "not_found" && status !== "dropped") {
    fail();
  }
  const identified = readBoolean(record.identified);
  // A company the provider did not identify is never queued or searched.
  if (!identified && identifiedStatuses.includes(status)) fail();
  const domain = readNullableString(record.domain);
  if (domain === "") fail();
  return Object.freeze({
    domain,
    excluded: readBoolean(record.excluded),
    identified,
    lastSearch:
      record.lastSearch === null ? null : readLastSearch(record.lastSearch),
    lockVersion: readInteger(record.lockVersion, 0),
    name: readNonEmptyString(record.name),
    pinned: readBoolean(record.pinned),
    position: readInteger(record.position, 1, maximumCompanies),
    sources: readSources(record.sources),
    status,
    statusReason,
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readView(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingTargetListView {
  const list = readRecord(row.listJson, listKeys);
  const enabled = readBoolean(list.enabled);
  const pauseReason = readNullableMember(list.pauseReason, pauseReasons);
  // The table pauses a switched-on Role only.
  if (pauseReason !== null && !enabled) fail();
  const cycleNumber = readNullableInteger(list.cycleNumber, 1);
  if (!Array.isArray(row.companiesJson)) fail();
  if (row.companiesJson.length > maximumCompanies) fail();
  const companies = row.companiesJson.map(readCompany);
  if (
    new Set(companies.map((company) => company.targetCompanyId)).size !==
    companies.length
  ) {
    fail();
  }
  // The order is the door's: positions run from 1 without a gap.
  if (companies.some((company, index) => company.position !== index + 1)) {
    fail();
  }
  // The list belongs to a cycle, so it is empty without one.
  if (cycleNumber === null && companies.length > 0) fail();
  const truncated = readBoolean(row.truncated);
  if (truncated && companies.length !== maximumCompanies) fail();
  return Object.freeze({
    companies: Object.freeze(companies),
    cycleNumber,
    enabled,
    pauseReason,
    truncated,
  });
}

/** The web door: read one Role's target list. */
export function createAutonomousSourcingTargetListRepository(
  execute: AutonomousSourcingTargetListQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingTargetListPort {
  return Object.freeze({
    async loadAutonomousSourcingTargetList(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingTargetListPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.list_json as "listJson",
            loaded.companies_json as "companiesJson",
            loaded.truncated as "truncated"
          from private.load_autonomous_sourcing_target_list(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, rowKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (
            row.listJson !== null ||
            row.companiesJson !== null ||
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
  });
}
