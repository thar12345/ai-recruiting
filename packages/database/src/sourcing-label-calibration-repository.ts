import {
  decodeCandidateReviewProfile,
  isSourcingSampleLabelWellFormed,
  labelSourcingSampleRefusals,
  sourcingLabelQueueMaximumLimit,
} from "@provena/application";
import type {
  LabelSourcingSampleCommand,
  LabelSourcingSampleOutcome,
  LabelSourcingSampleRefusal,
  SourcingLabelCalibrationPort,
  SourcingLabelQueueCommand,
  SourcingLabelQueueCriterion,
  SourcingLabelQueueOutcome,
  SourcingLabelQueueProfile,
  SourcingLabelQueueSample,
  SourcingLabelQueueSummary,
} from "@provena/application";

/**
 * Adapts `private.load_sourcing_label_queue` and `private.label_sourcing_sample`
 * to the application port. Every key is checked exactly, so a database revision
 * this adapter was not written for is refused rather than half-read.
 */
export type SourcingLabelCalibrationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const queueRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "invalid_request",
]);
const labelRefusals: ReadonlySet<string> = new Set(labelSourcingSampleRefusals);

const queueQueryKeys = ["outcome", "queueJson", "sampleJson"] as const;
const labelQueryKeys = [
  "labelCount",
  "labelledAt",
  "outcome",
  "wasReplayed",
] as const;
const queueKeys = [
  "expiredCount",
  "labellable",
  "labelledByYouCount",
  "remainingCount",
  "roleActive",
  "roleBrainApproved",
  "roleId",
  "runId",
  "sampleCount",
  "suppressedCount",
] as const;
const sampleKeys = [
  "criteria",
  "drawnAt",
  "fullName",
  "headline",
  "linkedinUrl",
  "profile",
  "profileSchemaVersion",
  "profileSnapshotId",
  "runNumber",
  "sampleId",
  "sourcingRunId",
  "strategyVersionId",
] as const;
const criterionKeys = [
  "requirementId",
  "role",
  "strategyCriterionId",
  "text",
] as const;
const criteriaMaximum = 12;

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

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid sample label identifier.");
  }
  return value;
}

function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid sample label count.");
  }
  return value;
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("Invalid sample label flag.");
  }
  return value;
}

function readString(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid sample label text.");
  return value;
}

function readNullableString(value: unknown): string | null {
  return value === null ? null : readString(value);
}

/** Timestamps inside the jsonb envelope arrive as ISO strings. */
function readJsonTimestamp(value: unknown): Date {
  if (
    typeof value !== "string" ||
    !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(
      value,
    )
  ) {
    throw new Error("Invalid sample label timestamp.");
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid sample label timestamp.");
  }
  return parsed;
}

/** A timestamptz column arrives as a Date from the driver. */
function readColumnTimestamp(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Invalid sample label timestamp.");
  }
  return value;
}

function readQueue(
  value: unknown,
  roleId: string,
  runId: string | null,
): SourcingLabelQueueSummary {
  if (!isRecord(value) || !hasExactKeys(value, queueKeys)) {
    throw new Error("Invalid sample label queue.");
  }
  const returnedRoleId = readUuid(value.roleId);
  const returnedRunId = readNullableUuid(value.runId);
  if (
    returnedRoleId.toLowerCase() !== roleId.toLowerCase() ||
    (returnedRunId?.toLowerCase() ?? null) !== (runId?.toLowerCase() ?? null)
  ) {
    throw new Error("Sample label queue does not match the request.");
  }
  const queue = Object.freeze({
    expiredCount: readCount(value.expiredCount),
    labellable: readBoolean(value.labellable),
    labelledByYouCount: readCount(value.labelledByYouCount),
    remainingCount: readCount(value.remainingCount),
    roleActive: readBoolean(value.roleActive),
    roleBrainApproved: readBoolean(value.roleBrainApproved),
    roleId: returnedRoleId,
    runId: returnedRunId,
    sampleCount: readCount(value.sampleCount),
    suppressedCount: readCount(value.suppressedCount),
  });
  if (
    queue.labellable !== (queue.roleActive && queue.roleBrainApproved) ||
    queue.labelledByYouCount +
      queue.expiredCount +
      queue.suppressedCount +
      queue.remainingCount !==
      queue.sampleCount
  ) {
    throw new Error("Sample label queue counts disagree.");
  }
  return queue;
}

function readCriteria(value: unknown): readonly SourcingLabelQueueCriterion[] {
  if (!Array.isArray(value) || value.length > criteriaMaximum) {
    throw new Error("Invalid sample label criteria.");
  }
  const seen = new Set<string>();
  return Object.freeze(
    value.map((item): SourcingLabelQueueCriterion => {
      if (!isRecord(item) || !hasExactKeys(item, criterionKeys)) {
        throw new Error("Invalid sample label criterion.");
      }
      const strategyCriterionId = readUuid(item.strategyCriterionId);
      if (seen.has(strategyCriterionId.toLowerCase())) {
        throw new Error("Repeated sample label criterion.");
      }
      seen.add(strategyCriterionId.toLowerCase());
      if (item.role !== "requirement" && item.role !== "preference") {
        throw new Error("Invalid sample label criterion role.");
      }
      const requirementId = readNullableString(item.requirementId);
      if ((item.role === "requirement") !== (requirementId !== null)) {
        throw new Error("Sample label criterion role disagrees with its id.");
      }
      return Object.freeze({
        requirementId,
        role: item.role,
        strategyCriterionId,
        text: readString(item.text),
      });
    }),
  );
}

function readProfile(
  schemaVersion: unknown,
  profileJson: unknown,
): SourcingLabelQueueProfile {
  if (
    typeof schemaVersion !== "number" ||
    !Number.isSafeInteger(schemaVersion)
  ) {
    throw new Error("Invalid sample label profile schema version.");
  }
  const profile = decodeCandidateReviewProfile(schemaVersion, profileJson);
  return profile === null
    ? Object.freeze({ status: "unsupported_profile" as const })
    : Object.freeze({
        profile,
        schemaVersion,
        status: "loaded" as const,
      });
}

function readSample(value: unknown): SourcingLabelQueueSample {
  if (!isRecord(value) || !hasExactKeys(value, sampleKeys)) {
    throw new Error("Invalid sample label sample.");
  }
  const runNumber = value.runNumber;
  if (
    typeof runNumber !== "number" ||
    !Number.isSafeInteger(runNumber) ||
    runNumber < 1
  ) {
    throw new Error("Invalid sample label run number.");
  }
  return Object.freeze({
    criteria: readCriteria(value.criteria),
    drawnAt: readJsonTimestamp(value.drawnAt),
    fullName: readString(value.fullName),
    headline: readNullableString(value.headline),
    linkedinUrl: readNullableString(value.linkedinUrl),
    profile: readProfile(value.profileSchemaVersion, value.profile),
    profileSnapshotId: readUuid(value.profileSnapshotId),
    runNumber,
    sampleId: readUuid(value.sampleId),
    sourcingRunId: readUuid(value.sourcingRunId),
    strategyVersionId: readUuid(value.strategyVersionId),
  });
}

function isWellFormedQueueCommand(command: SourcingLabelQueueCommand): boolean {
  return (
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.roleId) &&
    (command.runId === null || canonicalUuidPattern.test(command.runId)) &&
    Number.isSafeInteger(command.limit) &&
    command.limit >= 1 &&
    command.limit <= sourcingLabelQueueMaximumLimit
  );
}

function isWellFormedLabelCommand(
  command: LabelSourcingSampleCommand,
): boolean {
  return (
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.roleId) &&
    canonicalUuidPattern.test(command.idempotencyKey) &&
    canonicalUuidPattern.test(command.correlationId) &&
    isSourcingSampleLabelWellFormed(command)
  );
}

export function createSourcingLabelCalibrationRepository(
  execute: SourcingLabelCalibrationQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing label calibration database unavailable."),
): SourcingLabelCalibrationPort {
  return Object.freeze({
    async loadSourcingLabelQueue(
      command: SourcingLabelQueueCommand,
    ): Promise<SourcingLabelQueueOutcome> {
      try {
        if (!isWellFormedQueueCommand(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows =
          await execute`select outcome, queue_json as "queueJson", sample_json as "sampleJson"
          from private.load_sourcing_label_queue(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid, ${command.limit}::pg_catalog.int4)`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Empty sample label queue result.");
        }
        for (const row of rows) {
          if (!isRecord(row) || !hasExactKeys(row, queueQueryKeys)) {
            throw new Error("Invalid sample label queue result shape.");
          }
        }
        const first = rows[0] as Record<string, unknown>;
        if (typeof first.outcome !== "string") {
          throw new Error("Invalid sample label queue outcome.");
        }
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            !queueRefusals.has(first.outcome) ||
            first.queueJson !== null ||
            first.sampleJson !== null
          ) {
            throw new Error("Invalid sample label queue refusal.");
          }
          return Object.freeze({
            outcome: first.outcome as Exclude<
              SourcingLabelQueueOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (first.sampleJson !== null) {
          throw new Error("Sample label queue row carries a sample.");
        }
        const queue = readQueue(first.queueJson, command.roleId, command.runId);
        const samples = rows.slice(1).map((row) => {
          const record = row as Record<string, unknown>;
          if (record.outcome !== "loaded" || record.queueJson !== null) {
            throw new Error("Invalid sample label queue row envelope.");
          }
          return readSample(record.sampleJson);
        });
        if (
          samples.length > command.limit ||
          samples.length > queue.remainingCount ||
          (!queue.labellable && samples.length > 0) ||
          new Set(samples.map((sample) => sample.sampleId.toLowerCase()))
            .size !== samples.length
        ) {
          throw new Error(
            "Sample label queue samples disagree with its counts.",
          );
        }
        return Object.freeze({
          outcome: "loaded" as const,
          queue,
          samples: Object.freeze(samples),
        });
      } catch {
        throw createError();
      }
    },

    async labelSourcingSample(
      command: LabelSourcingSampleCommand,
    ): Promise<LabelSourcingSampleOutcome> {
      try {
        if (!isWellFormedLabelCommand(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows =
          await execute`select outcome, label_count as "labelCount", sample_labelled_at as "labelledAt", was_replayed as "wasReplayed"
          from private.label_sourcing_sample(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.sampleId}::uuid, ${command.strategyVersionId}::uuid,
            ${JSON.stringify(command.criterionVerdicts)}::jsonb, ${command.overallWouldApprove}::boolean,
            ${command.note}::text, ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid)`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid sample label result.");
        }
        const row = rows[0];
        if (!isRecord(row) || !hasExactKeys(row, labelQueryKeys)) {
          throw new Error("Invalid sample label result shape.");
        }
        if (typeof row.outcome !== "string") {
          throw new Error("Invalid sample label outcome.");
        }
        if (row.outcome === "labelled") {
          return Object.freeze({
            outcome: "labelled" as const,
            receipt: Object.freeze({
              labelCount: readCount(row.labelCount),
              labelledAt: readColumnTimestamp(row.labelledAt),
              wasReplayed: readBoolean(row.wasReplayed),
            }),
          });
        }
        if (
          !labelRefusals.has(row.outcome) ||
          row.labelCount !== null ||
          row.labelledAt !== null ||
          row.wasReplayed !== false
        ) {
          throw new Error("Invalid sample label refusal.");
        }
        return Object.freeze({
          outcome: row.outcome as LabelSourcingSampleRefusal,
        });
      } catch {
        throw createError();
      }
    },
  });
}
