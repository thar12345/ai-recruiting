import type {
  CandidateStagePort,
  CandidateStageReceipt,
  CandidateStageState,
  LoadRoleCandidateStagesCommand,
  LoadRoleCandidateStagesOutcome,
  RecordCandidateStageCommand,
  RecordCandidateStageOutcome,
  RoleCandidateStage,
} from "@provena/application";
import {
  isCandidateStageTarget,
  validateCandidateStageReason,
} from "@provena/domain";

/**
 * Adapts `private.record_candidate_stage` and
 * `private.load_role_candidate_stages` to the application port. Every key and
 * value is checked, so a database revision this adapter was not written for is
 * refused rather than half-read.
 */
export type CandidateStageQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;
const maximumLockVersion = BigInt("9223372036854775807");

const recordRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "idempotency_conflict",
  "illegal_transition",
  "invalid_request",
  "not_found",
  "role_inactive",
  "state_conflict",
]);
const loadRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "role_not_found",
]);
const stageStates: ReadonlySet<string> = new Set([
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
  "hired",
  "offer_declined",
  "rejected_by_client",
]);

const recordRowKeys = [
  "candidacyId",
  "fromState",
  "lockVersion",
  "occurredAt",
  "outcome",
  "stateEventId",
  "toState",
  "wasReplayed",
] as const;
const loadRowKeys = ["outcome", "rowJson"] as const;
const stageJsonKeys = [
  "candidacyId",
  "currentState",
  "fullName",
  "lockVersion",
  "stateEventId",
  "stateSince",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

function isLockVersion(value: unknown): value is string {
  if (typeof value !== "string" || !lockVersionPattern.test(value)) {
    return false;
  }
  return BigInt(value) <= maximumLockVersion;
}

function readUuid(value: unknown): string {
  if (!isUuid(value)) throw new Error("Invalid candidate stage identifier.");
  return value;
}

function readLockVersion(value: unknown): string {
  if (!isLockVersion(value))
    throw new Error("Invalid candidate stage version.");
  return value;
}

function readInstant(value: unknown): Date {
  const parsed =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  if (parsed === null || Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid candidate stage time.");
  }
  return parsed;
}

function readState(value: unknown): CandidateStageState {
  if (typeof value !== "string" || !stageStates.has(value)) {
    throw new Error("Invalid candidate stage state.");
  }
  return value as CandidateStageState;
}

function readOneRecord(rows: unknown, keys: readonly string[]) {
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Invalid candidate stage result.");
  }
  const row: unknown = rows[0];
  if (!isRecord(row) || !hasExactKeys(row, keys)) {
    throw new Error("Invalid candidate stage result.");
  }
  return row;
}

function readReceipt(
  row: Record<string, unknown>,
  command: RecordCandidateStageCommand,
): CandidateStageReceipt {
  const toState = readState(row.toState);
  if (
    !isCandidateStageTarget(toState) ||
    toState !== command.toState ||
    readUuid(row.candidacyId).toLowerCase() !==
      command.candidacyId.toLowerCase()
  ) {
    throw new Error("Invalid candidate stage receipt.");
  }
  return Object.freeze({
    candidacyId: command.candidacyId,
    fromState: readState(row.fromState),
    occurredAt: readInstant(row.occurredAt),
    resultingLockVersion: readLockVersion(row.lockVersion),
    stateEventId: readUuid(row.stateEventId),
    toState,
  });
}

function readStage(value: unknown): RoleCandidateStage {
  if (!isRecord(value) || !hasExactKeys(value, stageJsonKeys)) {
    throw new Error("Invalid candidate stage row.");
  }
  if (typeof value.fullName !== "string" || value.fullName === "") {
    throw new Error("Invalid candidate stage row.");
  }
  return Object.freeze({
    candidacyId: readUuid(value.candidacyId),
    currentState: readState(value.currentState),
    fullName: value.fullName,
    lockVersion: readLockVersion(value.lockVersion),
    stateEventId: readUuid(value.stateEventId),
    stateSince: readInstant(value.stateSince),
  });
}

function validRecordCommand(command: RecordCandidateStageCommand): boolean {
  return (
    [
      command.actorMemberId,
      command.actorAuthUserId,
      command.candidacyId,
      command.idempotencyKey,
      command.correlationId,
    ].every(isUuid) &&
    isCandidateStageTarget(command.toState) &&
    isLockVersion(command.expectedLockVersion) &&
    command.occurredAt instanceof Date &&
    !Number.isNaN(command.occurredAt.getTime())
  );
}

export function createCandidateStageRepository(
  execute: CandidateStageQueryExecutor,
  createError: () => Error = () =>
    new Error("Candidate stage database unavailable."),
): CandidateStagePort {
  return Object.freeze({
    async recordCandidateStage(
      command: RecordCandidateStageCommand,
    ): Promise<RecordCandidateStageOutcome> {
      try {
        const reason = validateCandidateStageReason(command.reason);
        if (!validRecordCommand(command) || !reason.ok) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome,
            candidacy_id as "candidacyId",
            state_event_id as "stateEventId",
            from_state as "fromState",
            to_state as "toState",
            lock_version::text as "lockVersion",
            occurred_at as "occurredAt",
            was_replayed as "wasReplayed"
          from private.record_candidate_stage(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.candidacyId}::uuid, ${command.toState}::text,
            ${command.expectedLockVersion}::bigint,
            ${command.occurredAt.toISOString()}::timestamptz,
            ${reason.value}::text, ${command.idempotencyKey}::uuid,
            ${command.correlationId}::uuid)`;
        const row = readOneRecord(rows, recordRowKeys);
        if (row.outcome === "recorded" || row.outcome === "replayed") {
          if (row.wasReplayed !== (row.outcome === "replayed")) {
            throw new Error("Invalid candidate stage receipt.");
          }
          return Object.freeze({
            outcome: row.outcome,
            receipt: readReceipt(row, command),
          });
        }
        if (
          typeof row.outcome !== "string" ||
          !recordRefusals.has(row.outcome)
        ) {
          throw new Error("Invalid candidate stage outcome.");
        }
        return Object.freeze({
          outcome: row.outcome,
        }) as RecordCandidateStageOutcome;
      } catch {
        throw createError();
      }
    },

    async loadRoleCandidateStages(
      command: LoadRoleCandidateStagesCommand,
    ): Promise<LoadRoleCandidateStagesOutcome> {
      try {
        if (
          ![
            command.actorMemberId,
            command.actorAuthUserId,
            command.roleId,
          ].every(isUuid)
        ) {
          throw new Error("Invalid candidate stage request.");
        }
        const rows = await execute`
          select outcome, row_json as "rowJson"
          from private.load_role_candidate_stages(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid)`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Invalid candidate stage result.");
        }
        const records = (rows as unknown[]).map((row) => {
          if (!isRecord(row) || !hasExactKeys(row, loadRowKeys)) {
            throw new Error("Invalid candidate stage result.");
          }
          return row;
        });
        const first = records[0];
        if (first === undefined)
          throw new Error("Invalid candidate stage result.");
        if (
          typeof first.outcome === "string" &&
          loadRefusals.has(first.outcome)
        ) {
          if (records.length !== 1 || first.rowJson !== null) {
            throw new Error("Invalid candidate stage result.");
          }
          return Object.freeze({
            outcome: first.outcome,
          }) as LoadRoleCandidateStagesOutcome;
        }
        if (records.every((row) => row.outcome === "loaded")) {
          if (records.length === 1 && first.rowJson === null) {
            return Object.freeze({
              candidacies: Object.freeze([]),
              outcome: "loaded" as const,
            });
          }
          return Object.freeze({
            candidacies: Object.freeze(
              records.map((row) => readStage(row.rowJson)),
            ),
            outcome: "loaded" as const,
          });
        }
        throw new Error("Invalid candidate stage outcome.");
      } catch {
        throw createError();
      }
    },
  });
}
