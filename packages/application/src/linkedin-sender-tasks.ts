import { linkedInSenderTaskKinds } from "@provena/domain";
import * as v from "./slack-client-values.ts";
import type {
  LoadOperatorTasksInput,
  OperatorTaskActorInput,
  OperatorTaskCommandInput,
} from "./slack-operator-tasks.ts";

/**
 * The exact web documents of the LinkedIn sender-incident doors. They are
 * unversioned (`outcome` only), unlike the Slack task documents. A task
 * reports an incident; nothing here grants sending authority, clears a hold
 * or touches a sender account, and dismissing a task leaves its incident
 * unresolved.
 */
function refusal<T extends string>(value: unknown, choices: readonly T[]) {
  const row = v.object(value, ["outcome"]);
  return Object.freeze({ outcome: v.oneOf(row.outcome, choices) });
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return v.reject();
  return Object.fromEntries(Object.entries(value)).outcome;
}
function positive(value: unknown): number {
  const parsed = v.natural(value);
  return parsed >= 1 ? parsed : v.reject();
}
const taskStatuses = ["open", "dismissed", "completed"] as const;

function readAffectedRole(value: unknown) {
  const row = v.object(value, ["roleId", "title", "current"]);
  return Object.freeze({
    roleId: v.uuid(row.roleId),
    title: v.text(row.title),
    current: v.boolean(row.current),
  });
}
export type LinkedInSenderAffectedRole = ReturnType<typeof readAffectedRole>;
function readAffectedRoles(value: unknown) {
  const roles = v.array(value, readAffectedRole, 20);
  if (new Set(roles.map((role) => role.roleId)).size !== roles.length)
    return v.reject();
  return roles;
}

function readTask(value: unknown) {
  const row = v.object(value, [
    "id",
    "kind",
    "status",
    "incidentId",
    "episode",
    "companyId",
    "companyName",
    "companySlug",
    "senderAccountId",
    "senderFullName",
    "ownerMemberId",
    "ownerName",
    "ownerAuthorized",
    "ownerLockVersion",
    "viewerRelation",
    "affectedRoles",
    "affectedRolesTruncated",
    "reconnectRoleId",
    "openedAt",
    "createdAt",
    "dismissedAt",
  ]);
  const status = v.oneOf(row.status, ["open", "dismissed"] as const),
    dismissedAt = v.nullable(row.dismissedAt, v.timestamp);
  if ((status === "dismissed") !== (dismissedAt !== null)) return v.reject();
  return Object.freeze({
    id: v.uuid(row.id),
    kind: v.oneOf(row.kind, linkedInSenderTaskKinds),
    status,
    incidentId: v.uuid(row.incidentId),
    episode: positive(row.episode),
    companyId: v.uuid(row.companyId),
    companyName: v.text(row.companyName),
    companySlug: v.text(row.companySlug, 200),
    senderAccountId: v.uuid(row.senderAccountId),
    senderFullName: v.text(row.senderFullName),
    ownerMemberId: v.uuid(row.ownerMemberId),
    ownerName: v.text(row.ownerName),
    ownerAuthorized: v.boolean(row.ownerAuthorized),
    ownerLockVersion: v.natural(row.ownerLockVersion),
    viewerRelation: v.oneOf(row.viewerRelation, ["owner", "role_cpl"] as const),
    affectedRoles: readAffectedRoles(row.affectedRoles),
    affectedRolesTruncated: v.boolean(row.affectedRolesTruncated),
    reconnectRoleId: v.nullable(row.reconnectRoleId, v.uuid),
    openedAt: v.timestamp(row.openedAt),
    createdAt: v.timestamp(row.createdAt),
    dismissedAt,
  });
}
export type LinkedInSenderTask = ReturnType<typeof readTask>;
export function parseLinkedInSenderTask(value: unknown) {
  return v.parse(value, readTask);
}

function readLoadLinkedInSenderTasksResult(value: unknown) {
  if (outcomeOf(value) !== "loaded")
    return refusal(value, ["actor_forbidden"] as const);
  const row = v.object(value, ["outcome", "generatedAt", "rows", "truncated"]);
  const rows = v.array(row.rows, readTask, 100);
  if (new Set(rows.map((task) => task.id)).size !== rows.length)
    return v.reject();
  return Object.freeze({
    outcome: "loaded" as const,
    generatedAt: v.timestamp(row.generatedAt),
    rows,
    truncated: v.boolean(row.truncated),
  });
}
export type LoadLinkedInSenderTasksResult = ReturnType<
  typeof readLoadLinkedInSenderTasksResult
>;
export function parseLoadLinkedInSenderTasksResult(value: unknown) {
  return v.parse(value, readLoadLinkedInSenderTasksResult);
}

function readCountOpenLinkedInSenderTasksResult(value: unknown) {
  if (outcomeOf(value) !== "loaded")
    return refusal(value, ["actor_forbidden"] as const);
  const row = v.object(value, ["outcome", "count"]);
  return Object.freeze({
    outcome: "loaded" as const,
    count: v.natural(row.count),
  });
}
export type CountOpenLinkedInSenderTasksResult = ReturnType<
  typeof readCountOpenLinkedInSenderTasksResult
>;
export function parseCountOpenLinkedInSenderTasksResult(value: unknown) {
  return v.parse(value, readCountOpenLinkedInSenderTasksResult);
}

function taskCommandResultReader<
  Success extends string,
  Refused extends string,
>(successes: readonly Success[], refusals: readonly Refused[]) {
  return (value: unknown) => {
    const outcome = outcomeOf(value);
    if (successes.some((choice) => choice === outcome)) {
      const row = v.object(value, ["outcome", "taskId"]);
      return Object.freeze({
        outcome: v.oneOf(row.outcome, successes),
        taskId: v.uuid(row.taskId),
      });
    }
    return refusal(value, refusals);
  };
}
const readDismissResult = taskCommandResultReader(
  ["dismissed", "replayed"] as const,
  ["actor_forbidden", "not_found", "not_open", "idempotency_conflict"] as const,
);
const readRestoreResult = taskCommandResultReader(
  ["restored", "replayed"] as const,
  [
    "actor_forbidden",
    "not_found",
    "not_dismissed",
    "restore_expired",
    "work_completed",
    "idempotency_conflict",
  ] as const,
);
export type DismissLinkedInSenderTaskResult = ReturnType<
  typeof readDismissResult
>;
export type RestoreLinkedInSenderTaskResult = ReturnType<
  typeof readRestoreResult
>;
export function parseDismissLinkedInSenderTaskResult(value: unknown) {
  return v.parse(value, readDismissResult);
}
export function parseRestoreLinkedInSenderTaskResult(value: unknown) {
  return v.parse(value, readRestoreResult);
}

function readIncident(value: unknown) {
  const row = v.object(value, [
    "incidentId",
    "episode",
    "senderAccountId",
    "senderFullName",
    "openedAt",
    "openedBy",
    "taskId",
    "taskStatus",
    "ownerMemberId",
    "ownerName",
    "ownerAuthorized",
    "ownerLockVersion",
    "ownerChangedAt",
    "viewerIsOwner",
    "affectedRoles",
    "affectedRolesTruncated",
    "reconnectRoleId",
  ]);
  const taskId = v.nullable(row.taskId, v.uuid),
    taskStatus = v.nullable(row.taskStatus, (item) =>
      v.oneOf(item, taskStatuses),
    );
  if ((taskId === null) !== (taskStatus === null)) return v.reject();
  return Object.freeze({
    incidentId: v.uuid(row.incidentId),
    episode: positive(row.episode),
    senderAccountId: v.uuid(row.senderAccountId),
    senderFullName: v.text(row.senderFullName),
    openedAt: v.timestamp(row.openedAt),
    openedBy: v.oneOf(row.openedBy, ["health", "attempt", "backfill"] as const),
    taskId,
    taskStatus,
    ownerMemberId: v.uuid(row.ownerMemberId),
    ownerName: v.text(row.ownerName),
    ownerAuthorized: v.boolean(row.ownerAuthorized),
    ownerLockVersion: v.natural(row.ownerLockVersion),
    ownerChangedAt: v.nullable(row.ownerChangedAt, v.timestamp),
    viewerIsOwner: v.boolean(row.viewerIsOwner),
    affectedRoles: readAffectedRoles(row.affectedRoles),
    affectedRolesTruncated: v.boolean(row.affectedRolesTruncated),
    reconnectRoleId: v.nullable(row.reconnectRoleId, v.uuid),
  });
}
export type LinkedInSenderIncidentView = ReturnType<typeof readIncident>;

function readEligibleMember(value: unknown) {
  const row = v.object(value, ["id", "displayName"]);
  return Object.freeze({
    id: v.uuid(row.id),
    displayName: v.text(row.displayName),
  });
}
export type LinkedInSenderIncidentEligibleMember = ReturnType<
  typeof readEligibleMember
>;

function readCompanyIncidents(value: unknown) {
  if (outcomeOf(value) !== "loaded")
    return refusal(value, ["actor_forbidden", "not_found"] as const);
  const row = v.object(value, [
    "outcome",
    "companyId",
    "incidents",
    "incidentsTruncated",
    "eligibleMembers",
    "eligibleMembersTruncated",
  ]);
  const incidents = v.array(row.incidents, readIncident, 50),
    eligibleMembers = v.array(row.eligibleMembers, readEligibleMember, 100);
  if (
    new Set(incidents.map((item) => item.incidentId)).size !==
      incidents.length ||
    new Set(eligibleMembers.map((item) => item.id)).size !==
      eligibleMembers.length
  )
    return v.reject();
  return Object.freeze({
    outcome: "loaded" as const,
    companyId: v.uuid(row.companyId),
    incidents,
    incidentsTruncated: v.boolean(row.incidentsTruncated),
    eligibleMembers,
    eligibleMembersTruncated: v.boolean(row.eligibleMembersTruncated),
  });
}
export type CompanyLinkedInSenderIncidents = ReturnType<
  typeof readCompanyIncidents
>;
export function parseCompanyLinkedInSenderIncidents(value: unknown) {
  return v.parse(value, readCompanyIncidents);
}

function readRoleIncident(value: unknown) {
  const row = v.object(value, [
    "incidentId",
    "episode",
    "taskId",
    "taskStatus",
    "senderAccountId",
    "senderFullName",
    "openedAt",
    "ownerMemberId",
    "ownerName",
    "ownerAuthorized",
    "companySlug",
    "reconnectRoleId",
  ]);
  const taskId = v.nullable(row.taskId, v.uuid),
    taskStatus = v.nullable(row.taskStatus, (item) =>
      v.oneOf(item, taskStatuses),
    );
  if ((taskId === null) !== (taskStatus === null)) return v.reject();
  return Object.freeze({
    incidentId: v.uuid(row.incidentId),
    episode: positive(row.episode),
    taskId,
    taskStatus,
    senderAccountId: v.uuid(row.senderAccountId),
    senderFullName: v.text(row.senderFullName),
    openedAt: v.timestamp(row.openedAt),
    ownerMemberId: v.uuid(row.ownerMemberId),
    ownerName: v.text(row.ownerName),
    ownerAuthorized: v.boolean(row.ownerAuthorized),
    companySlug: v.text(row.companySlug, 200),
    reconnectRoleId: v.nullable(row.reconnectRoleId, v.uuid),
  });
}
export type RoleLinkedInSenderIncidentView = ReturnType<
  typeof readRoleIncident
>;

function readRoleIncidentResult(value: unknown) {
  if (outcomeOf(value) !== "loaded")
    return refusal(value, ["actor_forbidden", "not_found"] as const);
  const row = v.object(value, [
    "outcome",
    "roleId",
    "incident",
    "incidentCount",
  ]);
  const incident = v.nullable(row.incident, readRoleIncident),
    incidentCount = v.natural(row.incidentCount);
  if ((incident === null) !== (incidentCount === 0)) return v.reject();
  return Object.freeze({
    outcome: "loaded" as const,
    roleId: v.uuid(row.roleId),
    incident,
    incidentCount,
  });
}
export type RoleLinkedInSenderIncident = ReturnType<
  typeof readRoleIncidentResult
>;
export function parseRoleLinkedInSenderIncident(value: unknown) {
  return v.parse(value, readRoleIncidentResult);
}

export type LinkedInSenderIncidentActor = OperatorTaskActorInput;

function readCompanyScope(value: unknown) {
  const row = v.object(value, ["companyId"]);
  return Object.freeze({ companyId: v.uuid(row.companyId) });
}
export type LinkedInSenderCompanyScope = ReturnType<typeof readCompanyScope>;
export function parseLinkedInSenderCompanyScope(value: unknown) {
  return v.parse(value, readCompanyScope);
}
function readRoleScope(value: unknown) {
  const row = v.object(value, ["roleId"]);
  return Object.freeze({ roleId: v.uuid(row.roleId) });
}
export type LinkedInSenderRoleScope = ReturnType<typeof readRoleScope>;
export function parseLinkedInSenderRoleScope(value: unknown) {
  return v.parse(value, readRoleScope);
}

function readChangeOwnerCommand(value: unknown) {
  const row = v.object(value, [
    "incidentId",
    "targetMemberId",
    "expectedOwnerLockVersion",
    "idempotencyKey",
    "correlationId",
  ]);
  return Object.freeze({
    incidentId: v.uuid(row.incidentId),
    targetMemberId: v.uuid(row.targetMemberId),
    expectedOwnerLockVersion: v.natural(row.expectedOwnerLockVersion),
    idempotencyKey: v.uuid(row.idempotencyKey),
    correlationId: v.uuid(row.correlationId),
  });
}
export type ChangeLinkedInSenderIncidentOwnerCommand = ReturnType<
  typeof readChangeOwnerCommand
>;
export function parseChangeLinkedInSenderIncidentOwnerCommand(value: unknown) {
  return v.parse(value, readChangeOwnerCommand);
}

function readChangeOwnerResult(value: unknown) {
  const outcome = outcomeOf(value);
  if (
    outcome === "claimed" ||
    outcome === "reassigned" ||
    outcome === "replayed" ||
    outcome === "unchanged"
  ) {
    const row = v.object(value, [
      "outcome",
      "incidentId",
      "ownerMemberId",
      "ownerLockVersion",
    ]);
    return Object.freeze({
      outcome,
      incidentId: v.uuid(row.incidentId),
      ownerMemberId: v.uuid(row.ownerMemberId),
      ownerLockVersion: v.natural(row.ownerLockVersion),
    });
  }
  if (outcome === "state_conflict") {
    const row = v.object(value, [
      "outcome",
      "ownerMemberId",
      "ownerLockVersion",
    ]);
    return Object.freeze({
      outcome,
      ownerMemberId: v.uuid(row.ownerMemberId),
      ownerLockVersion: v.natural(row.ownerLockVersion),
    });
  }
  return refusal(value, [
    "actor_forbidden",
    "not_found",
    "resolved",
    "target_ineligible",
    "idempotency_conflict",
  ] as const);
}
export type ChangeLinkedInSenderIncidentOwnerResult = ReturnType<
  typeof readChangeOwnerResult
>;
export function parseChangeLinkedInSenderIncidentOwnerResult(value: unknown) {
  return v.parse(value, readChangeOwnerResult);
}

/**
 * Web-only doors. Task inputs reuse the Slack task input documents (actor,
 * limit, task command), which carry no task-family meaning; the LinkedIn doors
 * answer `not_found` for a Slack task id.
 */
export interface LinkedInSenderTasksPort {
  loadLinkedInSenderTasks(
    input: LoadOperatorTasksInput,
  ): Promise<LoadLinkedInSenderTasksResult>;
  countOpenLinkedInSenderTasks(
    input: OperatorTaskActorInput,
  ): Promise<CountOpenLinkedInSenderTasksResult>;
  dismissLinkedInSenderTask(
    input: OperatorTaskCommandInput,
  ): Promise<DismissLinkedInSenderTaskResult>;
  restoreLinkedInSenderTask(
    input: OperatorTaskCommandInput,
  ): Promise<RestoreLinkedInSenderTaskResult>;
  loadCompanyLinkedInSenderIncidents(
    actor: LinkedInSenderIncidentActor,
    command: LinkedInSenderCompanyScope,
  ): Promise<CompanyLinkedInSenderIncidents>;
  loadRoleLinkedInSenderIncident(
    actor: LinkedInSenderIncidentActor,
    command: LinkedInSenderRoleScope,
  ): Promise<RoleLinkedInSenderIncident>;
  changeLinkedInSenderIncidentOwner(
    actor: LinkedInSenderIncidentActor,
    command: ChangeLinkedInSenderIncidentOwnerCommand,
  ): Promise<ChangeLinkedInSenderIncidentOwnerResult>;
}
