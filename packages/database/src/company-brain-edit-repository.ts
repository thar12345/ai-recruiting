import type {
  CompanyBrainEditPort,
  EditCompanyBrainPortResult,
} from "@provena/application";

export type CompanyBrainEditQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const failureOutcomes = new Set([
  "actor_forbidden",
  "idempotency_conflict",
  "invalid_request",
  "no_op",
  "not_found",
  "stale",
]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapResult(value: unknown): EditCompanyBrainPortResult {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) {
    throw new Error("Invalid Company Brain edit result.");
  }
  const row = value[0];
  const keys = Object.keys(row).sort();
  if (
    keys.join(",") !==
    ["outcome", "versionId", "versionNumber", "wasReplayed"].sort().join(",")
  ) {
    throw new Error("Invalid Company Brain edit result.");
  }
  if (row.outcome === "created" || row.outcome === "replayed") {
    const versionNumber =
      typeof row.versionNumber === "bigint"
        ? Number(row.versionNumber)
        : row.versionNumber;
    if (
      typeof row.versionId !== "string" ||
      !uuidPattern.test(row.versionId) ||
      !Number.isSafeInteger(versionNumber) ||
      Number(versionNumber) < 1 ||
      row.wasReplayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Company Brain edit result.");
    }
    return Object.freeze({
      outcome: row.outcome,
      versionId: row.versionId.toLowerCase(),
      versionNumber: Number(versionNumber),
      wasReplayed: row.wasReplayed,
    });
  }
  if (
    typeof row.outcome !== "string" ||
    !failureOutcomes.has(row.outcome) ||
    row.versionId !== null ||
    row.versionNumber !== null ||
    row.wasReplayed !== false
  ) {
    throw new Error("Invalid Company Brain edit result.");
  }
  return Object.freeze({
    outcome: row.outcome as Exclude<
      EditCompanyBrainPortResult["outcome"],
      "created" | "replayed"
    >,
    versionId: null,
    versionNumber: null,
    wasReplayed: false,
  });
}

function uuid(value: string): string | null {
  return uuidPattern.test(value) ? value.toLowerCase() : null;
}

export function createCompanyBrainEditRepository(
  execute: CompanyBrainEditQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company Brain edit database unavailable."),
): CompanyBrainEditPort {
  return Object.freeze({
    async editCompanyBrain(
      command: Parameters<CompanyBrainEditPort["editCompanyBrain"]>[0],
    ) {
      try {
        const actorMemberId = uuid(command.actorMemberId);
        const actorAuthUserId = uuid(command.actorAuthUserId);
        const companyId = uuid(command.companyId);
        const expectedCurrentVersionId = uuid(command.expectedCurrentVersionId);
        const idempotencyKey = uuid(command.idempotencyKey);
        const correlationId = uuid(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          companyId === null ||
          expectedCurrentVersionId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error("Invalid Company Brain edit input.");
        }
        const rows = await execute`
          select edited.outcome,
            edited.version_id::text as "versionId",
            edited.version_number as "versionNumber",
            edited.was_replayed as "wasReplayed"
          from private.edit_company_brain(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${companyId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${JSON.stringify(command.snapshot)}::pg_catalog.jsonb,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as edited
        `;
        return mapResult(rows);
      } catch {
        throw createError();
      }
    },
  });
}
