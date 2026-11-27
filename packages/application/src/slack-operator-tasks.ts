import { isSlackTaskKind, slackTaskKinds } from "@provena/domain";
import * as v from "./slack-client-values.ts";

function readTask(value: unknown) {
  const row = v.object(value, [
    "id",
    "type",
    "status",
    "companyId",
    "companyName",
    "companySlug",
    "roleId",
    "roleTitle",
    "hiringManagerName",
    "candidacyId",
    "submissionId",
    "candidateName",
    "conversationId",
    "cardUrl",
    "createdAt",
    "dismissedAt",
    "reason",
    "postedAt",
    "businessDays",
  ]);
  const status = v.oneOf(row.status, ["open", "dismissed"] as const),
    dismissedAt = v.nullable(row.dismissedAt, v.timestamp);
  if ((status === "dismissed") !== (dismissedAt !== null)) return v.reject();
  return Object.freeze({
    id: v.uuid(row.id),
    type: v.oneOf(row.type, slackTaskKinds),
    status,
    companyId: v.uuid(row.companyId),
    companyName: v.text(row.companyName),
    companySlug: v.text(row.companySlug, 200),
    roleId: v.nullable(row.roleId, v.uuid),
    roleTitle: v.nullable(row.roleTitle, v.text),
    hiringManagerName: v.nullable(row.hiringManagerName, v.text),
    candidacyId: v.nullable(row.candidacyId, v.uuid),
    submissionId: v.nullable(row.submissionId, v.uuid),
    candidateName: v.nullable(row.candidateName, v.text),
    conversationId: v.nullable(row.conversationId, v.uuid),
    cardUrl: v.nullable(row.cardUrl, v.cardUrl),
    createdAt: v.timestamp(row.createdAt),
    dismissedAt,
    reason: v.nullable(row.reason, (item) => v.text(item, 4000)),
    postedAt: v.nullable(row.postedAt, v.timestamp),
    businessDays: v.nullable(row.businessDays, v.natural),
  });
}
export type SlackOperatorTask = ReturnType<typeof readTask>;
export function parseSlackOperatorTask(value: unknown) {
  return v.parse(value, readTask);
}
function readOperatorTaskActorInput(value: unknown) {
  return Object.freeze(v.actor(v.object(value, v.actorKeys)));
}
export type OperatorTaskActorInput = ReturnType<
  typeof readOperatorTaskActorInput
>;
export function parseOperatorTaskActorInput(value: unknown) {
  return v.parse(value, readOperatorTaskActorInput);
}
function readLoadOperatorTasksInput(value: unknown) {
  const row = v.object(value, [...v.actorKeys, "limit"]);
  return Object.freeze({ ...v.actor(row), limit: v.limit(row.limit) });
}
export type LoadOperatorTasksInput = ReturnType<
  typeof readLoadOperatorTasksInput
>;
export function parseLoadOperatorTasksInput(value: unknown) {
  return v.parse(value, readLoadOperatorTasksInput);
}
function readLoadOperatorTasksResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome !== "loaded")
    return v.refusal(value, ["actor_forbidden"] as const);
  v.object(row, [
    "schemaVersion",
    "outcome",
    "generatedAt",
    "rows",
    "truncated",
  ]);
  // A schema newer than this build can hold task kinds it cannot name; those
  // rows are left out rather than failing the whole page.
  const known = Array.isArray(row.rows)
    ? row.rows.filter(
        (item: unknown) =>
          typeof item !== "object" ||
          item === null ||
          !("type" in item) ||
          typeof item.type !== "string" ||
          isSlackTaskKind(item.type),
      )
    : row.rows;
  const rows = v.array(known, readTask, 100);
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    return v.reject();
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: "loaded" as const,
    generatedAt: v.timestamp(row.generatedAt),
    rows,
    truncated: v.boolean(row.truncated),
  });
}
export type LoadOperatorTasksResult = ReturnType<
  typeof readLoadOperatorTasksResult
>;
export function parseLoadOperatorTasksResult(value: unknown) {
  return v.parse(value, readLoadOperatorTasksResult);
}
function readCountOpenOperatorTasksResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome !== "loaded")
    return v.refusal(value, ["actor_forbidden"] as const);
  v.object(row, ["schemaVersion", "outcome", "count"]);
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: "loaded" as const,
    count: v.natural(row.count),
  });
}
export type CountOpenOperatorTasksResult = ReturnType<
  typeof readCountOpenOperatorTasksResult
>;
export function parseCountOpenOperatorTasksResult(value: unknown) {
  return v.parse(value, readCountOpenOperatorTasksResult);
}
function readOperatorTaskCommandInput(value: unknown) {
  const row = v.object(value, [
    ...v.actorKeys,
    "taskId",
    "idempotencyKey",
    "correlationId",
  ]);
  return Object.freeze({
    ...v.actor(row),
    taskId: v.uuid(row.taskId),
    idempotencyKey: v.uuid(row.idempotencyKey),
    correlationId: v.uuid(row.correlationId),
  });
}
export type OperatorTaskCommandInput = ReturnType<
  typeof readOperatorTaskCommandInput
>;
export function parseOperatorTaskCommandInput(value: unknown) {
  return v.parse(value, readOperatorTaskCommandInput);
}
function readOperatorTaskCommandResult(value: unknown) {
  const row = v.versioned(value);
  if (
    row.outcome === "dismissed" ||
    row.outcome === "restored" ||
    row.outcome === "replayed"
  ) {
    v.object(row, ["schemaVersion", "outcome", "taskId"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: row.outcome,
      taskId: v.uuid(row.taskId),
    });
  }
  return v.refusal(value, [
    "actor_forbidden",
    "not_found",
    "not_open",
    "not_dismissed",
    "restore_expired",
    "work_completed",
    "dedupe_conflict",
    "idempotency_conflict",
  ] as const);
}
export type OperatorTaskCommandResult = ReturnType<
  typeof readOperatorTaskCommandResult
>;
export function parseOperatorTaskCommandResult(value: unknown) {
  return v.parse(value, readOperatorTaskCommandResult);
}
export interface OperatorTasksPort {
  loadOperatorTasks(
    input: LoadOperatorTasksInput,
  ): Promise<LoadOperatorTasksResult>;
  countOpenOperatorTasks(
    input: OperatorTaskActorInput,
  ): Promise<CountOpenOperatorTasksResult>;
  dismissOperatorTask(
    input: OperatorTaskCommandInput,
  ): Promise<OperatorTaskCommandResult>;
  restoreOperatorTask(
    input: OperatorTaskCommandInput,
  ): Promise<OperatorTaskCommandResult>;
}
