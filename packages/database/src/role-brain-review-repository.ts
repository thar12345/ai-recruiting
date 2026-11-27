import type {
  ApproveRoleBrainCommand,
  ApproveRoleBrainPortResult,
  EditRoleBrainCommand,
  EditRoleBrainPortResult,
  LoadRoleBrainApprovalPortResult,
  RoleBrainActor,
  RoleBrainReviewPort,
} from "@provena/application";
import {
  isValidRoleBrainSeniorityBand,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

export type RoleBrainReviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRow(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) {
    return null;
  }
  const actual = Object.keys(value[0]).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
    ? value[0]
    : null;
}

function readInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "bigint" && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  return null;
}

const editKeys = [
  "outcome",
  "versionId",
  "versionNumber",
  "wasReplayed",
] as const;
const approvalKeys = [
  "approvedVersionId",
  "outcome",
  "versionNumber",
  "wasReplayed",
] as const;
const snapshotKeys = [
  "currentVersionId",
  "latestApprovedVersionId",
  "lockVersion",
  "outcome",
  "roleId",
  "seniorityBand",
] as const;

function mapEdit(value: unknown): EditRoleBrainPortResult {
  const row = exactRow(value, editKeys);
  if (row === null) throw new Error("Invalid Role Brain edit result.");
  if (
    row.outcome === "actor_forbidden" ||
    row.outcome === "idempotency_conflict" ||
    row.outcome === "invalid_request" ||
    row.outcome === "role_not_found" ||
    row.outcome === "stale"
  ) {
    if (
      row.versionId !== null ||
      row.versionNumber !== null ||
      row.wasReplayed !== false
    ) {
      throw new Error("Invalid Role Brain edit result.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  const versionId = normalizeUuid(row.versionId);
  const versionNumber = readInteger(row.versionNumber);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    versionId === null ||
    versionNumber === null ||
    versionNumber < 1 ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid Role Brain edit result.");
  }
  return Object.freeze({
    outcome: row.outcome,
    versionId,
    versionNumber,
    wasReplayed: row.wasReplayed,
  });
}

function mapApproval(value: unknown): ApproveRoleBrainPortResult {
  const row = exactRow(value, approvalKeys);
  if (row === null) throw new Error("Invalid Role Brain approval result.");
  if (
    row.outcome === "actor_forbidden" ||
    row.outcome === "invalid_version" ||
    row.outcome === "role_not_found" ||
    row.outcome === "stale"
  ) {
    if (
      row.approvedVersionId !== null ||
      row.versionNumber !== null ||
      row.wasReplayed !== false
    ) {
      throw new Error("Invalid Role Brain approval result.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  const approvedVersionId = normalizeUuid(row.approvedVersionId);
  const versionNumber = readInteger(row.versionNumber);
  if (
    (row.outcome !== "approved" && row.outcome !== "replayed") ||
    approvedVersionId === null ||
    versionNumber === null ||
    versionNumber < 1 ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid Role Brain approval result.");
  }
  return Object.freeze({
    approvedVersionId,
    outcome: row.outcome,
    versionNumber,
    wasReplayed: row.wasReplayed,
  });
}

/** Null for no band, the band when it is exactly valid, undefined otherwise. */
function readSeniorityBand(
  value: unknown,
): RoleBrainSeniorityBand | null | undefined {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) return undefined;
  return Object.freeze({
    levelMax: value.levelMax,
    levelMin: value.levelMin,
    yearsMax: value.yearsMax,
    yearsMin: value.yearsMin,
  });
}

function mapSnapshot(value: unknown): LoadRoleBrainApprovalPortResult {
  const row = exactRow(value, snapshotKeys);
  if (row === null) throw new Error("Invalid Role Brain approval snapshot.");
  if (row.outcome === "actor_forbidden" || row.outcome === "role_not_found") {
    if (
      row.roleId !== null ||
      row.currentVersionId !== null ||
      row.latestApprovedVersionId !== null ||
      row.lockVersion !== null ||
      row.seniorityBand !== null
    ) {
      throw new Error("Invalid Role Brain approval snapshot.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  const roleId = normalizeUuid(row.roleId);
  const currentVersionId =
    row.currentVersionId === null ? null : normalizeUuid(row.currentVersionId);
  const latestApprovedVersionId =
    row.latestApprovedVersionId === null
      ? null
      : normalizeUuid(row.latestApprovedVersionId);
  const lockVersion = readInteger(row.lockVersion);
  const seniorityBand = readSeniorityBand(row.seniorityBand);
  if (
    row.outcome !== "loaded" ||
    seniorityBand === undefined ||
    roleId === null ||
    (row.currentVersionId !== null && currentVersionId === null) ||
    (row.latestApprovedVersionId !== null &&
      latestApprovedVersionId === null) ||
    lockVersion === null ||
    lockVersion < 0
  ) {
    throw new Error("Invalid Role Brain approval snapshot.");
  }
  return Object.freeze({
    approval: Object.freeze({
      currentVersionId,
      latestApprovedVersionId,
      lockVersion,
      roleId,
      seniorityBand,
    }),
    outcome: "loaded",
  });
}

export function createRoleBrainReviewRepository(
  execute: RoleBrainReviewQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Role Brain review database unavailable."),
): RoleBrainReviewPort {
  return Object.freeze({
    async approveRoleBrain(command: ApproveRoleBrainCommand) {
      try {
        const actorMemberId = normalizeUuid(command.actorMemberId);
        const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
        const roleId = normalizeUuid(command.roleId);
        const expectedCurrentVersionId = normalizeUuid(
          command.expectedCurrentVersionId,
        );
        const correlationId = normalizeUuid(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          expectedCurrentVersionId === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error("Invalid Role Brain approval input.");
        }
        const rows = await execute`
          select outcome, approved_version_id as "approvedVersionId",
            version_number as "versionNumber", was_replayed as "wasReplayed"
          from private.approve_role_brain(
            ${actorMemberId}::uuid, ${actorAuthUserId}::uuid, ${roleId}::uuid,
            ${command.expectedLockVersion}::bigint,
            ${expectedCurrentVersionId}::uuid, ${correlationId}::uuid
          )
        `;
        return mapApproval(rows);
      } catch {
        throw createError();
      }
    },
    async editRoleBrain(command: EditRoleBrainCommand) {
      try {
        const actorMemberId = normalizeUuid(command.actorMemberId);
        const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
        const roleId = normalizeUuid(command.roleId);
        const expectedCurrentVersionId = normalizeUuid(
          command.expectedCurrentVersionId,
        );
        const idempotencyKey = normalizeUuid(command.idempotencyKey);
        const correlationId = normalizeUuid(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          expectedCurrentVersionId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error("Invalid Role Brain edit input.");
        }
        if (
          command.seniorityBand !== null &&
          !isValidRoleBrainSeniorityBand(command.seniorityBand)
        ) {
          throw new Error("Invalid Role Brain edit input.");
        }
        const seniorityBandJson =
          command.seniorityBand === null
            ? null
            : JSON.stringify(command.seniorityBand);
        const rows = await execute`
          select outcome, version_id as "versionId",
            version_number as "versionNumber", was_replayed as "wasReplayed"
          from private.edit_role_brain_v2(
            ${actorMemberId}::uuid, ${actorAuthUserId}::uuid, ${roleId}::uuid,
            ${command.expectedLockVersion}::bigint,
            ${expectedCurrentVersionId}::uuid,
            ${JSON.stringify(command.snapshot)}::jsonb,
            ${seniorityBandJson}::jsonb,
            ${idempotencyKey}::uuid, ${correlationId}::uuid
          )
        `;
        return mapEdit(rows);
      } catch {
        throw createError();
      }
    },
    async loadRoleBrainApproval(
      query: RoleBrainActor & Readonly<{ roleId: string }>,
    ) {
      try {
        const actorMemberId = normalizeUuid(query.actorMemberId);
        const actorAuthUserId = normalizeUuid(query.actorAuthUserId);
        const roleId = normalizeUuid(query.roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          return Object.freeze({ outcome: "actor_forbidden" });
        }
        const rows = await execute`
          select outcome, role_id as "roleId",
            current_version_id as "currentVersionId",
            latest_approved_version_id as "latestApprovedVersionId",
            lock_version as "lockVersion",
            seniority_band_json as "seniorityBand"
          from private.load_role_brain_approval_v2(
            ${actorMemberId}::uuid, ${actorAuthUserId}::uuid, ${roleId}::uuid
          )
        `;
        return mapSnapshot(rows);
      } catch {
        throw createError();
      }
    },
  });
}
