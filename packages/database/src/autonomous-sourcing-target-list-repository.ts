import type {
  AddAutonomousSourcingTargetCompanyCommand,
  AddAutonomousSourcingTargetCompanyOutcome,
  AddAutonomousSourcingTargetCompanyResult,
  AutonomousSourcingActor,
  AutonomousSourcingPauseReason,
  AutonomousSourcingTargetListBuildCounts,
  AutonomousSourcingTargetListApproval,
  AutonomousSourcingTargetListApprovalRule,
  AutonomousSourcingTargetListBuildView,
  AutonomousSourcingTargetListClientStage,
  AutonomousSourcingTargetListCompany,
  AutonomousSourcingTargetListCompanyStage,
  AutonomousSourcingTargetListLastSearch,
  AutonomousSourcingTargetListPort,
  AutonomousSourcingTargetListSearchStatus,
  AutonomousSourcingTargetListRefreshBlocker,
  AutonomousSourcingTargetListSource,
  AutonomousSourcingTargetListView,
  AutonomousSourcingTargetStatus,
  AutonomousSourcingTargetStatusReason,
  LoadAutonomousSourcingTargetListBuildPortResult,
  LoadAutonomousSourcingTargetListPortResult,
  RemoveAutonomousSourcingTargetCommand,
  RemoveAutonomousSourcingTargetOutcome,
  RemoveAutonomousSourcingTargetResult,
  RestoreAutonomousSourcingTargetCommand,
  RestoreAutonomousSourcingTargetOutcome,
  RequestAutonomousSourcingTargetListBuildCommand,
  RequestAutonomousSourcingTargetListBuildOutcome,
  RequestAutonomousSourcingTargetListBuildResult,
  RestoreAutonomousSourcingTargetResult,
  SetAutonomousSourcingTargetPinCommand,
  SetAutonomousSourcingTargetPinOutcome,
  SetAutonomousSourcingTargetPinResult,
} from "@provena/application";
import {
  autonomousSourcingCompanyApprovalRanges,
  autonomousSourcingTargetListBuildCycleStartOutcomes,
  autonomousSourcingTargetListBuildErrorCodes,
  autonomousSourcingTargetListBuildStatuses,
  autonomousSourcingTargetListBuildTriggerKinds,
  autonomousSourcingTargetSourceGroups,
  autonomousSourcingTargetStatusReasons,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableTimestampText,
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
const targetStatusReasons =
  autonomousSourcingTargetStatusReasons satisfies readonly AutonomousSourcingTargetStatusReason[];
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

/** A length as the database counts it, in code points and not in UTF-16 units. */
function codePointCount(value: string): number {
  return [...value].length;
}
const maximumProfilesFound = 1_000_000;

const rowKeys = ["outcome", "listJson", "companiesJson", "truncated"] as const;
const listKeys = [
  "enabled",
  "pauseReason",
  "cycleNumber",
  "approvalRule",
  "clientName",
  "clientStage",
] as const;
const stageKeys = [
  "headcount",
  "growthBasisPoints",
  "latestRound",
  "fundingTotalUsd",
] as const;
const clientStageKeys = [...stageKeys, "source"] as const;
const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;
const maximumHeadcount = 10_000_000;
const minimumGrowthBasisPoints = -10_000;
const maximumGrowthBasisPoints = 100_000_000;
/** A reason only a dropped company carries: the engine never marks one not found. */
const droppedOnlyReasons: readonly AutonomousSourcingTargetStatusReason[] = [
  "low_approval",
  "above_client",
  "above_client_growth_unknown",
  "above_client_by_funding",
  "stage_unknown",
  "too_strong_rejects",
];
const approvalRuleKeys = ["minDecisions", "maxApprovalPercent"] as const;
const approvalKeys = ["decidedCount", "approvedCount"] as const;
/** Decisions are counted per company, so a count is far under this bound. */
const maximumDecisions = 1_000_000;
const companyKeys = [
  "targetCompanyId",
  "position",
  "name",
  "domain",
  "identified",
  "status",
  "statusReason",
  "stage",
  "approval",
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
  if (reason.trim() === "" || codePointCount(reason) > maximumReasonLength) {
    fail();
  }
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

function readApproval(value: unknown): AutonomousSourcingTargetListApproval {
  const record = readRecord(value, approvalKeys);
  const decidedCount = readInteger(record.decidedCount, 0, maximumDecisions);
  const approvedCount = readInteger(record.approvedCount, 0, decidedCount);
  return Object.freeze({ approvedCount, decidedCount });
}

function readApprovalRule(
  value: unknown,
): AutonomousSourcingTargetListApprovalRule {
  const record = readRecord(value, approvalRuleKeys);
  const ranges = autonomousSourcingCompanyApprovalRanges;
  return Object.freeze({
    maxApprovalPercent: readInteger(
      record.maxApprovalPercent,
      ranges.maxApprovalPercent[0],
      ranges.maxApprovalPercent[1],
    ),
    minDecisions: readInteger(
      record.minDecisions,
      ranges.minDecisions[0],
      ranges.minDecisions[1],
    ),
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
  // Only the planner drops a company for low approval, a cluster of rejects or the stage
  // rule, and it never marks one not found for them.
  if (
    statusReason !== null &&
    droppedOnlyReasons.includes(statusReason) &&
    status !== "dropped"
  ) {
    fail();
  }
  const identified = readBoolean(record.identified);
  // A company the provider did not identify is never queued or searched.
  if (!identified && identifiedStatuses.includes(status)) fail();
  const domain = readNullableString(record.domain);
  if (domain === "") fail();
  return Object.freeze({
    approval: readApproval(record.approval),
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
    stage: record.stage === null ? null : readStage(record.stage),
    status,
    statusReason,
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readStageFigures(
  record: Readonly<Record<string, unknown>>,
): AutonomousSourcingTargetListCompanyStage {
  const latestRound = readNullableString(record.latestRound);
  if (latestRound !== null && !roundTokenPattern.test(latestRound)) fail();
  return Object.freeze({
    fundingTotalUsd: readNullableInteger(
      record.fundingTotalUsd,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    growthBasisPoints: readNullableInteger(
      record.growthBasisPoints,
      minimumGrowthBasisPoints,
      maximumGrowthBasisPoints,
    ),
    headcount: readNullableInteger(record.headcount, 0, maximumHeadcount),
    latestRound,
  });
}

function readStage(value: unknown): AutonomousSourcingTargetListCompanyStage {
  return readStageFigures(readRecord(value, stageKeys));
}

function readClientStage(
  value: unknown,
): AutonomousSourcingTargetListClientStage {
  const record = readRecord(value, clientStageKeys);
  return Object.freeze({
    ...readStageFigures(record),
    source: readMember(record.source, ["provider", "member"] as const),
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
  // Without a cycle no Role Brain company was ever read and no search ever ran, so
  // the list holds only the companies a Member added.
  if (
    cycleNumber === null &&
    companies.some(
      (company) =>
        company.lastSearch !== null ||
        company.sources.some((source) => source.group === "mentioned"),
    )
  ) {
    fail();
  }
  const truncated = readBoolean(row.truncated);
  if (truncated && companies.length !== maximumCompanies) fail();
  const clientStage =
    list.clientStage === null ? null : readClientStage(list.clientStage);
  return Object.freeze({
    approvalRule: readApprovalRule(list.approvalRule),
    clientName: readNonEmptyString(list.clientName),
    clientStage,
    companies: Object.freeze(companies),
    cycleNumber,
    enabled,
    pauseReason,
    truncated,
  });
}

const editKeys = [
  "outcome",
  "pinned",
  "removed",
  "lockVersion",
  "cancelledSearchCount",
  "wasReplayed",
] as const;
/** A company has one search a cycle, so a removal settles at most one per open cycle. */
const maximumCancelledSearches = 1_000;

/** Outcomes decided before the company is read, so they carry no state. */
const stateFreeOutcomes: readonly string[] = [
  "actor_forbidden",
  "invalid_request",
  "not_found",
];
const refusalOutcomes = [
  "unchanged",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "not_found",
  "state_conflict",
  "idempotency_conflict",
] as const;
const pinOutcomes = [
  "pinned",
  "unpinned",
  "target_removed",
  ...refusalOutcomes,
] as const satisfies readonly SetAutonomousSourcingTargetPinOutcome[];
const removeOutcomes = [
  "removed",
  ...refusalOutcomes,
] as const satisfies readonly RemoveAutonomousSourcingTargetOutcome[];
const restoreOutcomes = [
  "restored",
  ...refusalOutcomes,
] as const satisfies readonly RestoreAutonomousSourcingTargetOutcome[];

/**
 * Reads one edit's row with the same strictness as the list: a refusal decided
 * before the company was read carries no state, every other outcome carries it, a
 * company is never pinned and removed at once, and only a removal, or the replay
 * of one, can report a settled search.
 */
function readEditRow<Outcome extends string>(
  value: unknown,
  outcomes: readonly Outcome[],
  settlesSearches: boolean,
): Readonly<{
  outcome: Outcome;
  pinned: boolean | null;
  removed: boolean | null;
  lockVersion: bigint | null;
  cancelledSearchCount: number | null;
  wasReplayed: boolean;
}> {
  const row = readSingleRow(value, editKeys);
  const outcome = readMember(row.outcome, outcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (stateFreeOutcomes.includes(outcome)) {
    if (
      row.pinned !== null ||
      row.removed !== null ||
      row.lockVersion !== null ||
      row.cancelledSearchCount !== null
    ) {
      fail();
    }
    return Object.freeze({
      cancelledSearchCount: null,
      lockVersion: null,
      outcome,
      pinned: null,
      removed: null,
      wasReplayed,
    });
  }
  const pinned = readBoolean(row.pinned);
  const removed = readBoolean(row.removed);
  if (pinned && removed) fail();
  const cancelledSearchCount = readInteger(
    row.cancelledSearchCount,
    0,
    maximumCancelledSearches,
  );
  if (
    cancelledSearchCount > 0 &&
    !(settlesSearches && (outcome === "removed" || outcome === "replayed"))
  ) {
    fail();
  }
  return Object.freeze({
    cancelledSearchCount,
    lockVersion: BigInt(readInteger(row.lockVersion, 0)),
    outcome,
    pinned,
    removed,
    wasReplayed,
  });
}

type EditIdentifiers = Readonly<{
  memberId: string;
  authUserId: string;
  roleId: string;
  targetCompanyId: string;
  idempotencyKey: string;
  correlationId: string;
  expectedLockVersion: bigint;
}>;

/** Every identifier is checked before any query; a bad one never reaches the database. */
function readEditIdentifiers(
  command: AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      targetCompanyId: string;
      expectedLockVersion: bigint;
      idempotencyKey: string;
      correlationId: string;
    }>,
): EditIdentifiers {
  const memberId = normalizeUuidInput(command.actorMemberId);
  const authUserId = normalizeUuidInput(command.actorAuthUserId);
  const roleId = normalizeUuidInput(command.roleId);
  const targetCompanyId = normalizeUuidInput(command.targetCompanyId);
  const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
  const correlationId = normalizeUuidInput(command.correlationId);
  if (
    memberId === null ||
    authUserId === null ||
    roleId === null ||
    targetCompanyId === null ||
    idempotencyKey === null ||
    correlationId === null ||
    typeof command.expectedLockVersion !== "bigint" ||
    command.expectedLockVersion < BigInt(0)
  ) {
    throw new Error();
  }
  return {
    authUserId,
    correlationId,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey,
    memberId,
    roleId,
    targetCompanyId,
  };
}

const addKeys = [
  "outcome",
  "targetCompanyId",
  "jobRunId",
  "outboxEventId",
  "existingTargetCompanyId",
  "wasReplayed",
] as const;
const addOutcomes = [
  "requested",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "role_inactive",
  "company_excluded",
  "target_removed",
  "already_listed",
  "monthly_cap_reached",
  "idempotency_conflict",
] as const satisfies readonly AddAutonomousSourcingTargetCompanyOutcome[];
const maximumCompanyNameLength = 1_000;
const maximumDomainLength = 253;

/**
 * Reads the add door's row strictly: an accepted request or its replay carries the
 * company, its job and its event and no other company; a refusal that found a
 * listed company carries only that one; every other refusal carries nothing.
 */
function readAddRow(value: unknown): AddAutonomousSourcingTargetCompanyResult {
  const row = readSingleRow(value, addKeys);
  const outcome = readMember(row.outcome, addOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (outcome === "requested" || outcome === "replayed") {
    if (row.existingTargetCompanyId !== null) fail();
    return Object.freeze({
      existingTargetCompanyId: null,
      jobRunId: readUuid(row.jobRunId),
      outboxEventId: readUuid(row.outboxEventId),
      outcome,
      targetCompanyId: readUuid(row.targetCompanyId),
      wasReplayed,
    });
  }
  if (
    row.targetCompanyId !== null ||
    row.jobRunId !== null ||
    row.outboxEventId !== null
  ) {
    fail();
  }
  if (outcome === "already_listed" || outcome === "target_removed") {
    return Object.freeze({
      existingTargetCompanyId: readUuid(row.existingTargetCompanyId),
      jobRunId: null,
      outboxEventId: null,
      outcome,
      targetCompanyId: null,
      wasReplayed,
    });
  }
  if (row.existingTargetCompanyId !== null) fail();
  return Object.freeze({
    existingTargetCompanyId: null,
    jobRunId: null,
    outboxEventId: null,
    outcome,
    targetCompanyId: null,
    wasReplayed,
  });
}

// ---------------------------------------------------------------------------
// The build: its read, and the request for a new one
// ---------------------------------------------------------------------------

const buildReadKeys = ["outcome", "buildJson", "refreshJson"] as const;
const buildKeys = [
  "buildId",
  "status",
  "triggerKind",
  "errorCode",
  "cycleStartOutcome",
  "requestedAt",
  "completedAt",
  "counts",
  "aiCostMicroUsd",
  "exaCostMicroUsd",
] as const;
const buildCountKeys = [
  "recommended",
  "confirmed",
  "added",
  "merged",
  "notConfirmed",
  "uncertain",
  "notChecked",
  "exclusionsAdded",
  "exclusionsSkipped",
] as const;
const refreshKeys = ["allowed", "blocker"] as const;
const refreshBlockers = [
  "not_enabled",
  "paused",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
  "monthly_cap_reached",
] as const satisfies readonly AutonomousSourcingTargetListRefreshBlocker[];
const maximumBuildCount = 1_000;
const maximumBuildCostMicroUsd = 1_000_000_000_000;

function readBuildCounts(
  value: unknown,
): AutonomousSourcingTargetListBuildCounts {
  const record = readRecord(value, buildCountKeys);
  return Object.freeze({
    added: readInteger(record.added, 0, maximumBuildCount),
    confirmed: readInteger(record.confirmed, 0, maximumBuildCount),
    exclusionsAdded: readInteger(record.exclusionsAdded, 0, maximumBuildCount),
    exclusionsSkipped: readInteger(
      record.exclusionsSkipped,
      0,
      maximumBuildCount,
    ),
    merged: readInteger(record.merged, 0, maximumBuildCount),
    notChecked: readInteger(record.notChecked, 0, maximumBuildCount),
    notConfirmed: readInteger(record.notConfirmed, 0, maximumBuildCount),
    recommended: readInteger(record.recommended, 0, maximumBuildCount),
    uncertain: readInteger(record.uncertain, 0, maximumBuildCount),
  });
}

function readBuildView(value: unknown): AutonomousSourcingTargetListBuildView {
  const record = readRecord(value, buildKeys);
  const status = readMember(
    record.status,
    autonomousSourcingTargetListBuildStatuses,
  );
  const errorCode = readNullableMember(
    record.errorCode,
    autonomousSourcingTargetListBuildErrorCodes,
  );
  const cycleStartOutcome = readNullableMember(
    record.cycleStartOutcome,
    autonomousSourcingTargetListBuildCycleStartOutcomes,
  );
  const completedAt = readNullableTimestampText(record.completedAt);
  const ended = status === "completed" || status === "failed";
  // A build ends exactly when it has an end time, an error code belongs to a
  // failed build, and the first cycle's outcome only to an ended one.
  if (
    ended !== (completedAt !== null) ||
    (errorCode !== null && status !== "failed") ||
    (cycleStartOutcome !== null && !ended)
  ) {
    fail();
  }
  return Object.freeze({
    aiCostMicroUsd: readInteger(
      record.aiCostMicroUsd,
      0,
      maximumBuildCostMicroUsd,
    ),
    buildId: readUuid(record.buildId),
    completedAt: completedAt === null ? null : new Date(completedAt),
    counts: readBuildCounts(record.counts),
    cycleStartOutcome,
    errorCode,
    exaCostMicroUsd: readInteger(
      record.exaCostMicroUsd,
      0,
      maximumBuildCostMicroUsd,
    ),
    requestedAt: new Date(readTimestampText(record.requestedAt)),
    status,
    triggerKind: readMember(
      record.triggerKind,
      autonomousSourcingTargetListBuildTriggerKinds,
    ),
  });
}

function readBuildRead(
  value: unknown,
): LoadAutonomousSourcingTargetListBuildPortResult {
  const row = readSingleRow(value, buildReadKeys);
  if (row.outcome === "actor_forbidden" || row.outcome === "role_not_found") {
    if (row.buildJson !== null || row.refreshJson !== null) fail();
    return Object.freeze({ outcome: row.outcome });
  }
  if (row.outcome !== "loaded") fail();
  const refresh = readRecord(row.refreshJson, refreshKeys);
  const allowed = readBoolean(refresh.allowed);
  const blocker = readNullableMember(refresh.blocker, refreshBlockers);
  // Refresh is allowed exactly when nothing blocks it.
  if (allowed !== (blocker === null)) fail();
  return Object.freeze({
    build: row.buildJson === null ? null : readBuildView(row.buildJson),
    outcome: "loaded" as const,
    refresh: Object.freeze({ allowed, blocker }),
  });
}

const requestKeys = [
  "outcome",
  "buildId",
  "outboxEventId",
  "wasReplayed",
] as const;
const requestOutcomes = [
  "requested",
  "running",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "idempotency_conflict",
  ...refreshBlockers,
] as const satisfies readonly RequestAutonomousSourcingTargetListBuildOutcome[];

function readRequestRow(
  value: unknown,
): RequestAutonomousSourcingTargetListBuildResult {
  const row = readSingleRow(value, requestKeys);
  const outcome = readMember(row.outcome, requestOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (
    outcome === "requested" ||
    outcome === "running" ||
    outcome === "replayed"
  ) {
    return Object.freeze({
      buildId: readUuid(row.buildId),
      outboxEventId: readUuid(row.outboxEventId),
      outcome,
      wasReplayed,
    });
  }
  if (row.buildId !== null || row.outboxEventId !== null) fail();
  return Object.freeze({
    buildId: null,
    outboxEventId: null,
    outcome,
    wasReplayed,
  });
}

/**
 * The web doors: read one Role's target list and its latest build, and pin,
 * remove, restore or add a company, or ask for a new build.
 */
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
          from private.load_autonomous_sourcing_target_list_v3(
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
    async setAutonomousSourcingTargetPin(
      command: SetAutonomousSourcingTargetPinCommand,
    ): Promise<SetAutonomousSourcingTargetPinResult> {
      try {
        const ids = readEditIdentifiers(command);
        if (typeof command.pinned !== "boolean") throw new Error();
        const rows = await execute`
          select changed.outcome, changed.pinned, changed.removed,
            changed.lock_version as "lockVersion",
            changed.cancelled_search_count as "cancelledSearchCount",
            changed.was_replayed as "wasReplayed"
          from private.set_autonomous_sourcing_target_pin(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${ids.roleId}::pg_catalog.uuid, ${ids.targetCompanyId}::pg_catalog.uuid,
            ${command.pinned}::pg_catalog.bool,
            ${ids.expectedLockVersion}::pg_catalog.int8,
            ${ids.idempotencyKey}::pg_catalog.uuid,
            ${ids.correlationId}::pg_catalog.uuid) as changed
        `;
        const result = readEditRow(rows, pinOutcomes, false);
        // What the company reads after the edit follows from what was asked for.
        if (
          (result.outcome === "pinned" &&
            (result.pinned !== true || result.removed !== false)) ||
          (result.outcome === "unpinned" &&
            (result.pinned !== false || result.removed !== false)) ||
          (result.outcome === "target_removed" && result.removed !== true) ||
          (result.outcome === "replayed" &&
            (result.pinned !== command.pinned || result.removed !== false)) ||
          (result.outcome === "unchanged" && result.pinned !== command.pinned)
        ) {
          throw new Error();
        }
        return result;
      } catch {
        throw createError();
      }
    },
    async removeAutonomousSourcingTarget(
      command: RemoveAutonomousSourcingTargetCommand,
    ): Promise<RemoveAutonomousSourcingTargetResult> {
      try {
        const ids = readEditIdentifiers(command);
        const rows = await execute`
          select changed.outcome, changed.pinned, changed.removed,
            changed.lock_version as "lockVersion",
            changed.cancelled_search_count as "cancelledSearchCount",
            changed.was_replayed as "wasReplayed"
          from private.remove_autonomous_sourcing_target(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${ids.roleId}::pg_catalog.uuid, ${ids.targetCompanyId}::pg_catalog.uuid,
            ${ids.expectedLockVersion}::pg_catalog.int8,
            ${ids.idempotencyKey}::pg_catalog.uuid,
            ${ids.correlationId}::pg_catalog.uuid) as changed
        `;
        const result = readEditRow(rows, removeOutcomes, true);
        // A removed company is never pinned.
        if (
          (result.outcome === "removed" ||
            result.outcome === "replayed" ||
            result.outcome === "unchanged") &&
          (result.removed !== true || result.pinned !== false)
        ) {
          throw new Error();
        }
        return result;
      } catch {
        throw createError();
      }
    },
    async restoreAutonomousSourcingTarget(
      command: RestoreAutonomousSourcingTargetCommand,
    ): Promise<RestoreAutonomousSourcingTargetResult> {
      try {
        const ids = readEditIdentifiers(command);
        const rows = await execute`
          select changed.outcome, changed.pinned, changed.removed,
            changed.lock_version as "lockVersion",
            changed.cancelled_search_count as "cancelledSearchCount",
            changed.was_replayed as "wasReplayed"
          from private.restore_autonomous_sourcing_target(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${ids.roleId}::pg_catalog.uuid, ${ids.targetCompanyId}::pg_catalog.uuid,
            ${ids.expectedLockVersion}::pg_catalog.int8,
            ${ids.idempotencyKey}::pg_catalog.uuid,
            ${ids.correlationId}::pg_catalog.uuid) as changed
        `;
        const result = readEditRow(rows, restoreOutcomes, false);
        // A restored company is not removed, and is not pinned again.
        if (
          (result.outcome === "restored" ||
            result.outcome === "replayed" ||
            result.outcome === "unchanged") &&
          result.removed !== false
        ) {
          throw new Error();
        }
        if (result.outcome === "restored" && result.pinned !== false) {
          throw new Error();
        }
        return result;
      } catch {
        throw createError();
      }
    },
    async addAutonomousSourcingTargetCompany(
      command: AddAutonomousSourcingTargetCompanyCommand,
    ): Promise<AddAutonomousSourcingTargetCompanyResult> {
      try {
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
          correlationId === null ||
          typeof command.name !== "string" ||
          command.name.trim() === "" ||
          codePointCount(command.name) > maximumCompanyNameLength ||
          (command.domain !== null &&
            (typeof command.domain !== "string" ||
              command.domain === "" ||
              codePointCount(command.domain) > maximumDomainLength))
        ) {
          throw new Error();
        }
        const rows = await execute`
          select added.outcome, added.target_company_id as "targetCompanyId",
            added.job_run_id as "jobRunId",
            added.outbox_event_id as "outboxEventId",
            added.existing_target_company_id as "existingTargetCompanyId",
            added.was_replayed as "wasReplayed"
          from private.add_autonomous_sourcing_target_company(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.name}::pg_catalog.text,
            ${command.domain}::pg_catalog.text,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as added
        `;
        return readAddRow(rows);
      } catch {
        throw createError();
      }
    },
    async loadAutonomousSourcingTargetListBuild(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingTargetListBuildPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.build_json as "buildJson",
            loaded.refresh_json as "refreshJson"
          from private.load_autonomous_sourcing_target_list_build_v2(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        return readBuildRead(rows);
      } catch {
        throw createError();
      }
    },
    async requestAutonomousSourcingTargetListBuild(
      command: RequestAutonomousSourcingTargetListBuildCommand,
    ): Promise<RequestAutonomousSourcingTargetListBuildResult> {
      try {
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
        const rows = await execute`
          select requested.outcome, requested.build_id as "buildId",
            requested.outbox_event_id as "outboxEventId",
            requested.was_replayed as "wasReplayed"
          from private.request_autonomous_sourcing_target_list_build(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequestRow(rows);
      } catch {
        throw createError();
      }
    },
  });
}
