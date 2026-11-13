import type {
  ClaimRoleBrainGenerationPortResult,
  CompleteRoleBrainGenerationCommand,
  CompleteRoleBrainGenerationPortResult,
  RequestRoleBrainGenerationCommand,
  RequestRoleBrainGenerationPortResult,
  RoleBrainGenerationErrorCode,
  RoleBrainGenerationPort,
} from "@provena/application";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type RoleBrainGenerationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const expected = [...keys].sort();
  for (const row of value) {
    if (
      !isRecord(row) ||
      Object.keys(row)
        .sort()
        .some((key, index) => key !== expected[index]) ||
      Object.keys(row).length !== expected.length
    ) {
      return null;
    }
  }
  return value as Record<string, unknown>[];
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

const requestKeys = [
  "aiRunId",
  "companyId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "transcriptId",
  "wasReplayed",
] as const;

function mapRequest(
  value: unknown,
  command: RequestRoleBrainGenerationCommand,
): RequestRoleBrainGenerationPortResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain generation request result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "actor_forbidden" ||
    row.outcome === "idempotency_conflict" ||
    row.outcome === "prompt_unavailable" ||
    row.outcome === "role_not_found" ||
    row.outcome === "transcript_not_found"
  ) {
    if (
      Object.entries(row).some(([key, entry]) =>
        key === "outcome"
          ? false
          : key === "wasReplayed"
            ? entry !== false
            : entry !== null,
      )
    ) {
      throw new Error("Invalid Role Brain generation request result.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  const jobId = readUuid(row.jobId);
  const aiRunId = readUuid(row.aiRunId);
  const outboxEventId = readUuid(row.outboxEventId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const transcriptId = readUuid(row.transcriptId);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    jobId === null ||
    aiRunId === null ||
    outboxEventId === null ||
    roleId !== command.roleId.toLowerCase() ||
    companyId === null ||
    transcriptId !== command.transcriptId.toLowerCase() ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid Role Brain generation request result.");
  }
  return Object.freeze({
    aiRunId,
    companyId,
    jobId,
    outboxEventId,
    outcome: row.outcome,
    roleId,
    transcriptId,
    wasReplayed: row.wasReplayed,
  });
}

const claimKeys = [
  "aiRunId",
  "claimToken",
  "companyId",
  "jobId",
  "lineId",
  "lineNumber",
  "lineText",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
  "roleBrainId",
  "roleId",
  "schemaVersion",
  "speakerLabel",
  "transcriptId",
] as const;

function mapClaim(value: unknown): ClaimRoleBrainGenerationPortResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null)
    throw new Error("Invalid Role Brain generation claim result.");
  const first = rows[0]!;
  if (
    first.outcome === "already_completed" ||
    first.outcome === "not_found" ||
    first.outcome === "stale"
  ) {
    if (rows.length !== 1)
      throw new Error("Invalid Role Brain generation claim result.");
    return Object.freeze({ outcome: first.outcome });
  }
  if (first.outcome !== "claimed") {
    throw new Error("Invalid Role Brain generation claim result.");
  }
  const jobId = readUuid(first.jobId);
  const aiRunId = readUuid(first.aiRunId);
  const roleId = readUuid(first.roleId);
  const companyId = readUuid(first.companyId);
  const claimToken = readUuid(first.claimToken);
  const roleBrainId = readUuid(first.roleBrainId);
  const transcriptId = readUuid(first.transcriptId);
  const promptVersionId = readUuid(first.promptVersionId);
  if (
    jobId === null ||
    aiRunId === null ||
    roleId === null ||
    companyId === null ||
    claimToken === null ||
    roleBrainId === null ||
    transcriptId === null ||
    promptVersionId === null ||
    typeof first.model !== "string" ||
    first.model === "" ||
    typeof first.promptTemplate !== "string" ||
    first.promptTemplate === "" ||
    !isRecord(first.outputSchema) ||
    first.schemaVersion !== 1
  ) {
    throw new Error("Invalid Role Brain generation claim result.");
  }
  const lines = rows.map((row, index) => {
    if (
      row.outcome !== "claimed" ||
      row.jobId !== jobId ||
      row.aiRunId !== aiRunId ||
      row.roleId !== roleId ||
      row.companyId !== companyId ||
      row.roleBrainId !== roleBrainId ||
      row.transcriptId !== transcriptId ||
      row.promptVersionId !== promptVersionId ||
      row.model !== first.model ||
      row.promptTemplate !== first.promptTemplate ||
      row.schemaVersion !== 1
    ) {
      throw new Error("Invalid Role Brain generation claim result.");
    }
    const lineId = readUuid(row.lineId);
    if (
      lineId === null ||
      row.lineNumber !== index + 1 ||
      typeof row.lineText !== "string" ||
      (row.speakerLabel !== null && typeof row.speakerLabel !== "string")
    ) {
      throw new Error("Invalid Role Brain generation claim result.");
    }
    return Object.freeze({
      id: lineId,
      lineNumber: row.lineNumber,
      speakerLabel: row.speakerLabel,
      text: row.lineText,
    });
  });
  return Object.freeze({
    claim: Object.freeze({
      aiRunId,
      claimToken,
      companyId,
      jobId,
      model: first.model,
      outputSchema: first.outputSchema,
      promptTemplate: first.promptTemplate,
      promptVersionId,
      roleBrainId,
      roleId,
      schemaVersion: 1,
      transcript: Object.freeze({
        id: transcriptId,
        lines: Object.freeze(lines),
      }),
    }),
    outcome: "claimed",
  });
}

function mapComplete(value: unknown): CompleteRoleBrainGenerationPortResult {
  const rows = exactRows(value, [
    "itemCount",
    "outcome",
    "versionId",
    "versionNumber",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain generation completion result.");
  }
  const row = rows[0]!;
  if (row.outcome === "not_found" || row.outcome === "stale") {
    return Object.freeze({ outcome: row.outcome });
  }
  const versionId = readUuid(row.versionId);
  if (
    (row.outcome !== "completed" && row.outcome !== "replayed") ||
    versionId === null ||
    !Number.isSafeInteger(row.versionNumber) ||
    (row.versionNumber as number) < 1 ||
    !Number.isSafeInteger(row.itemCount) ||
    (row.itemCount as number) < 0
  ) {
    throw new Error("Invalid Role Brain generation completion result.");
  }
  return Object.freeze({
    itemCount: row.itemCount as number,
    outcome: row.outcome,
    versionId,
    versionNumber: row.versionNumber as number,
  });
}

export function createRoleBrainGenerationRepository(
  execute: RoleBrainGenerationQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Role Brain generation database unavailable."),
): RoleBrainGenerationPort {
  return Object.freeze({
    async requestRoleBrainGeneration(
      command: RequestRoleBrainGenerationCommand,
    ) {
      try {
        const values = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.transcriptId,
          command.idempotencyKey,
          command.correlationId,
        ].map(normalizeUuid);
        if (values.some((value) => value === null)) {
          return Object.freeze({ outcome: "idempotency_conflict" });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            outbox_event_id as "outboxEventId", role_id as "roleId",
            company_id as "companyId", transcript_id as "transcriptId",
            was_replayed as "wasReplayed"
          from private.request_role_brain_generation(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid, ${values[4]}::uuid, ${values[5]}::uuid
          )
        `;
        return mapRequest(rows, command);
      } catch {
        throw createError();
      }
    },
    async claimRoleBrainGeneration(jobId: string, claimToken: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        const canonicalClaimToken = normalizeUuid(claimToken);
        if (canonicalJobId === null || canonicalClaimToken === null)
          return Object.freeze({ outcome: "not_found" });
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            role_id as "roleId", company_id as "companyId",
            role_brain_id as "roleBrainId", transcript_id as "transcriptId",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema", schema_version as "schemaVersion",
            line_id as "lineId", line_number as "lineNumber",
            speaker_label as "speakerLabel", line_text as "lineText",
            claim_token as "claimToken"
          from private.claim_role_brain_generation(
            ${canonicalJobId}::uuid, ${canonicalClaimToken}::uuid, 120
          )
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async completeRoleBrainGeneration(
      command: CompleteRoleBrainGenerationCommand,
    ) {
      try {
        const cost = aiRunCostArguments(command.cost);
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        const transcriptId = normalizeUuid(command.transcriptId);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          transcriptId === null ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          cost === null
        ) {
          return Object.freeze({ outcome: "stale" });
        }
        const rows = await execute`
          select outcome, version_id as "versionId",
            version_number as "versionNumber", item_count as "itemCount"
          from private.complete_role_brain_generation(
            ${jobId}::uuid, ${aiRunId}::uuid, ${claimToken}::uuid,
            ${transcriptId}::uuid,
            ${JSON.stringify(command.output)}::jsonb,
            ${JSON.stringify(command.draft)}::jsonb,
            ${command.inputTokenCount}::integer,
            ${command.outputTokenCount}::integer,
            ${cost.costMicroUsd}::bigint,
            ${cost.status}::text
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },
    async deadLetterRoleBrainGeneration(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome
          from private.dead_letter_role_brain_generation(${canonicalJobId}::uuid)
        `;
        const exact = exactRows(rows, ["outcome"]);
        if (
          exact === null ||
          exact.length !== 1 ||
          !["dead_lettered", "not_found", "replayed"].includes(
            exact[0]!.outcome as string,
          )
        ) {
          throw new Error("Invalid Role Brain generation dead-letter result.");
        }
        return Object.freeze({
          outcome: exact[0]!.outcome as
            "dead_lettered" | "not_found" | "replayed",
        });
      } catch {
        throw createError();
      }
    },
    async failRoleBrainGeneration(
      command: Readonly<{
        aiRunId: string;
        claimToken: string;
        errorCode: RoleBrainGenerationErrorCode;
        jobId: string;
        retryable: boolean;
      }>,
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (jobId === null || aiRunId === null || claimToken === null) {
          return Object.freeze({ outcome: "not_found" });
        }
        const rows = await execute`
          select outcome from private.fail_role_brain_generation(
            ${jobId}::uuid, ${aiRunId}::uuid, ${claimToken}::uuid,
            ${command.errorCode satisfies RoleBrainGenerationErrorCode}::text,
            ${command.retryable}::boolean
          )
        `;
        const exact = exactRows(rows, ["outcome"]);
        if (
          exact === null ||
          exact.length !== 1 ||
          !["failed", "not_found", "replayed"].includes(
            exact[0]!.outcome as string,
          )
        ) {
          throw new Error("Invalid Role Brain generation failure result.");
        }
        return Object.freeze({
          outcome: exact[0]!.outcome as "failed" | "not_found" | "replayed",
        });
      } catch {
        throw createError();
      }
    },
  });
}
