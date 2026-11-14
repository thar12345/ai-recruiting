import type {
  ClaimCompanyBrainGenerationResult,
  CompanyBrainGenerationClaim,
  CompanyBrainGenerationPort,
  CompleteCompanyBrainGenerationCommand,
  CompleteCompanyBrainGenerationResult,
  RegisterCompanyBrainWorkflowResult,
} from "@provena/application";
import { companyBrainSections } from "@provena/domain";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type CompanyBrainGenerationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const safeCodePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const hashPattern = /^[0-9a-f]{64}$/u;
const terminalStatuses = new Set([
  "cancelled",
  "dead_lettered",
  "failed",
  "succeeded",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value)) return null;
  const expected = [...keys].sort();
  for (const row of value) {
    if (!isRecord(row)) return null;
    const actual = Object.keys(row).sort();
    if (
      actual.length !== expected.length ||
      actual.some((key, index) => key !== expected[index])
    ) {
      return null;
    }
  }
  return value as Record<string, unknown>[];
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function boundedText(value: unknown, max: number): string | null {
  return typeof value === "string" &&
    value.trim() === value &&
    value.length >= 1 &&
    value.length <= max
    ? value
    : null;
}

const registrationKeys = ["jobStatus", "outcome", "versionId"] as const;

function mapRegistration(value: unknown): RegisterCompanyBrainWorkflowResult {
  const rows = exactRows(value, registrationKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Company Brain workflow registration result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "already_terminal" &&
    row.outcome !== "duplicate_delivery" &&
    row.outcome !== "not_found" &&
    row.outcome !== "registered" &&
    row.outcome !== "replayed"
  ) {
    throw new Error("Invalid Company Brain workflow registration result.");
  }
  const versionId = row.versionId === null ? null : uuid(row.versionId);
  if (
    (versionId === null && row.versionId !== null) ||
    (row.jobStatus !== null &&
      (typeof row.jobStatus !== "string" ||
        ![
          "cancelled",
          "dead_lettered",
          "failed",
          "pending",
          "processing",
          "succeeded",
        ].includes(row.jobStatus)))
  ) {
    throw new Error("Invalid Company Brain workflow registration result.");
  }
  return Object.freeze({
    jobStatus: row.jobStatus as string | null,
    outcome: row.outcome,
    versionId,
  });
}

const claimKeys = [
  "aiRunId",
  "baseLockVersion",
  "baseVersionId",
  "companyBrainId",
  "companyDomain",
  "companyId",
  "companyName",
  "errorCode",
  "executionAttemptNumber",
  "jobId",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
  "provider",
  "requestedSections",
  "schemaHash",
  "schemaVersion",
  "reasoningEffort",
  "terminalStatus",
  "triggerKind",
  "versionId",
] as const;

function mapClaim(value: unknown): ClaimCompanyBrainGenerationResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Company Brain claim result.");
  }
  const row = rows[0]!;
  if (row.outcome === "claimed") {
    const jobId = uuid(row.jobId);
    const companyId = uuid(row.companyId);
    const companyBrainId = uuid(row.companyBrainId);
    const aiRunId = uuid(row.aiRunId);
    const promptVersionId = uuid(row.promptVersionId);
    const companyName = boundedText(row.companyName, 300);
    const model = boundedText(row.model, 255);
    const promptTemplate = boundedText(row.promptTemplate, 50_000);
    const schemaHash = boundedText(row.schemaHash, 64);
    const requestedSections = row.requestedSections;
    const baseVersionId =
      row.baseVersionId === null ? null : uuid(row.baseVersionId);
    const baseLockVersion =
      row.baseLockVersion === null
        ? null
        : typeof row.baseLockVersion === "bigint"
          ? Number(row.baseLockVersion)
          : row.baseLockVersion;
    const refreshTrigger =
      row.triggerKind === "scheduled_refresh" ||
      row.triggerKind === "manual_refresh" ||
      row.triggerKind === "manual_legacy_reresearch";
    if (
      jobId === null ||
      companyId === null ||
      companyBrainId === null ||
      aiRunId === null ||
      promptVersionId === null ||
      companyName === null ||
      model === null ||
      promptTemplate === null ||
      schemaHash === null ||
      !hashPattern.test(schemaHash) ||
      row.provider !== "openai" ||
      (row.schemaVersion !== 1 && row.schemaVersion !== 3) ||
      (row.reasoningEffort !== null &&
        row.reasoningEffort !== "low" &&
        row.reasoningEffort !== "medium" &&
        row.reasoningEffort !== "high") ||
      (row.schemaVersion === 3 && row.reasoningEffort !== "high") ||
      !Number.isInteger(row.executionAttemptNumber) ||
      (row.executionAttemptNumber as number) < 1 ||
      (row.executionAttemptNumber as number) > 6 ||
      !Array.isArray(requestedSections) ||
      requestedSections.length < 1 ||
      new Set(requestedSections).size !== requestedSections.length ||
      requestedSections.some(
        (section) =>
          typeof section !== "string" ||
          !companyBrainSections.includes(
            section as (typeof companyBrainSections)[number],
          ),
      ) ||
      row.outputSchema === null ||
      row.outputSchema === undefined ||
      (row.companyDomain !== null &&
        boundedText(row.companyDomain, 253) === null) ||
      (row.triggerKind !== "initial" &&
        row.triggerKind !== "legacy_start" &&
        row.triggerKind !== "manual_initial_retry" &&
        !refreshTrigger) ||
      (refreshTrigger
        ? baseVersionId === null ||
          !Number.isSafeInteger(baseLockVersion) ||
          (baseLockVersion as number) < 0
        : row.baseVersionId !== null || row.baseLockVersion !== null) ||
      row.terminalStatus !== null ||
      row.errorCode !== null ||
      row.versionId !== null
    ) {
      throw new Error("Invalid Company Brain claim result.");
    }
    return Object.freeze({
      claim: Object.freeze({
        aiRunId,
        baseLockVersion: baseLockVersion as number | null,
        baseVersionId,
        company: Object.freeze({
          domain: row.companyDomain as string | null,
          id: companyId,
          name: companyName,
        }),
        companyBrainId,
        executionAttemptNumber: row.executionAttemptNumber as number,
        jobId,
        model,
        outputSchema: row.outputSchema,
        promptTemplate,
        promptVersionId,
        requestedSections: Object.freeze(
          requestedSections as (typeof companyBrainSections)[number][],
        ),
        schemaHash,
        schemaVersion: row.schemaVersion as 1 | 3,
        ...(row.reasoningEffort === null
          ? {}
          : {
              reasoningEffort: row.reasoningEffort as "low" | "medium" | "high",
            }),
        triggerKind:
          row.triggerKind as CompanyBrainGenerationClaim["triggerKind"],
      }),
      outcome: "claimed" as const,
    });
  }

  if (
    row.outcome !== "already_terminal" &&
    row.outcome !== "busy" &&
    row.outcome !== "company_inactive" &&
    row.outcome !== "configuration_unavailable" &&
    row.outcome !== "no_eligible_sections" &&
    row.outcome !== "not_found" &&
    row.outcome !== "replayed" &&
    row.outcome !== "stale_superseded"
  ) {
    throw new Error("Invalid Company Brain claim result.");
  }
  const contentKeys = claimKeys.filter(
    (key) =>
      ![
        "errorCode",
        "jobId",
        "outcome",
        "terminalStatus",
        "versionId",
      ].includes(key),
  );
  if (contentKeys.some((key) => row[key] !== null)) {
    throw new Error("Invalid Company Brain claim result.");
  }
  const versionId = row.versionId === null ? null : uuid(row.versionId);
  const errorCode =
    row.errorCode === null
      ? null
      : typeof row.errorCode === "string" && safeCodePattern.test(row.errorCode)
        ? row.errorCode
        : undefined;
  if (
    (row.jobId !== null && uuid(row.jobId) === null) ||
    versionId === undefined ||
    errorCode === undefined ||
    (row.terminalStatus !== null &&
      (typeof row.terminalStatus !== "string" ||
        !terminalStatuses.has(row.terminalStatus))) ||
    (row.outcome === "replayed" && versionId === null) ||
    (row.outcome !== "replayed" && versionId !== null)
  ) {
    throw new Error("Invalid Company Brain claim result.");
  }
  if (row.outcome === "replayed") {
    return Object.freeze({
      errorCode: null,
      outcome: "replayed",
      versionId: versionId!,
    });
  }
  return Object.freeze({ errorCode, outcome: row.outcome, versionId: null });
}

function mapSimpleOutcome<Outcome extends string>(
  value: unknown,
  outcomes: readonly Outcome[],
): Outcome {
  const rows = exactRows(value, ["outcome"]);
  if (
    rows === null ||
    rows.length !== 1 ||
    typeof rows[0]!.outcome !== "string" ||
    !outcomes.includes(rows[0]!.outcome as Outcome)
  ) {
    throw new Error("Invalid Company Brain command result.");
  }
  return rows[0]!.outcome as Outcome;
}

const completionKeys = [
  "contentState",
  "itemCount",
  "outcome",
  "sourceCount",
  "versionId",
] as const;

function mapCompletion(value: unknown): CompleteCompanyBrainGenerationResult {
  const rows = exactRows(value, completionKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Company Brain completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "claim_lost" &&
    row.outcome !== "company_inactive" &&
    row.outcome !== "created" &&
    row.outcome !== "no_change" &&
    row.outcome !== "replayed" &&
    row.outcome !== "stale_superseded"
  ) {
    throw new Error("Invalid Company Brain completion result.");
  }
  const versionId = row.versionId === null ? null : uuid(row.versionId);
  const contentState = row.contentState;
  if (
    (row.versionId !== null && versionId === null) ||
    (contentState !== null &&
      contentState !== "completed" &&
      contentState !== "partial" &&
      contentState !== "empty") ||
    !Number.isInteger(row.itemCount) ||
    (row.itemCount as number) < 0 ||
    !Number.isInteger(row.sourceCount) ||
    (row.sourceCount as number) < 0
  ) {
    throw new Error("Invalid Company Brain completion result.");
  }
  return Object.freeze({
    contentState,
    itemCount: row.itemCount as number,
    outcome: row.outcome,
    sourceCount: row.sourceCount as number,
    versionId,
  });
}

function validInvocation(
  input: Omit<CompleteCompanyBrainGenerationCommand, "cost">,
): boolean {
  return (
    uuid(input.jobId) !== null &&
    uuid(input.aiRunId) !== null &&
    uuid(input.claimToken) !== null &&
    Number.isInteger(input.inputTokenCount) &&
    input.inputTokenCount >= 0 &&
    Number.isInteger(input.outputTokenCount) &&
    input.outputTokenCount >= 0 &&
    Number.isSafeInteger(input.toolCallCount) &&
    input.toolCallCount >= 0 &&
    input.toolCallCount <= 2_147_483_647 &&
    (input.usageMeasurementStatus === "reported" ||
      (input.usageMeasurementStatus === "unknown" &&
        input.inputTokenCount === 0 &&
        input.outputTokenCount === 0)) &&
    (input.providerResponseId === null ||
      boundedText(input.providerResponseId, 255) !== null)
  );
}

export function createCompanyBrainGenerationRepository(
  execute: CompanyBrainGenerationQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company Brain generation database unavailable."),
): CompanyBrainGenerationPort {
  return Object.freeze({
    async registerCompanyBrainWorkflowRun(
      command: Parameters<
        CompanyBrainGenerationPort["registerCompanyBrainWorkflowRun"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Company Brain workflow registration input.");
        }
        const rows = await execute`
          select registered.outcome, registered.job_status::text as "jobStatus",
            registered.version_id::text as "versionId"
          from private.register_company_brain_workflow_run(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text
          ) as registered
        `;
        return mapRegistration(rows);
      } catch {
        throw createError();
      }
    },
    async claimCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainGenerationPort["claimCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const claimToken = uuid(command.claimToken);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          claimToken === null ||
          command.leaseSeconds !== 120 ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Company Brain claim input.");
        }
        const rows = await execute`
          select claimed.outcome,
            claimed.job_id::text as "jobId",
            claimed.company_id::text as "companyId",
            claimed.company_brain_id::text as "companyBrainId",
            claimed.ai_run_id::text as "aiRunId",
            claimed.execution_attempt_number as "executionAttemptNumber",
            claimed.company_name as "companyName",
            claimed.company_domain as "companyDomain",
            claimed.prompt_version_id::text as "promptVersionId",
            claimed.prompt_template as "promptTemplate",
            claimed.provider,
            claimed.model,
            claimed.output_schema_version as "schemaVersion",
            claimed.reasoning_effort as "reasoningEffort",
            claimed.output_schema_json as "outputSchema",
            claimed.schema_hash as "schemaHash",
            claimed.trigger_kind as "triggerKind",
            claimed.requested_sections as "requestedSections",
            claimed.base_version_id::text as "baseVersionId",
            claimed.base_lock_version as "baseLockVersion",
            claimed.existing_version_id::text as "versionId",
            claimed.terminal_status::text as "terminalStatus",
            claimed.terminal_error_code as "errorCode"
          from private.claim_company_brain_generation(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.leaseSeconds}::pg_catalog.int4,
            ${workflowRunId}::pg_catalog.text
          ) as claimed
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async heartbeatCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainGenerationPort["heartbeatCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const claimToken = uuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          command.leaseSeconds !== 120
        ) {
          throw new Error("Invalid Company Brain heartbeat input.");
        }
        const rows = await execute`
          select heartbeat.outcome
          from private.heartbeat_company_brain_generation(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.leaseSeconds}::pg_catalog.int4
          ) as heartbeat
        `;
        return Object.freeze({
          outcome: mapSimpleOutcome(rows, ["claim_lost", "extended"] as const),
        });
      } catch {
        throw createError();
      }
    },
    async completeCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainGenerationPort["completeCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        const cost = aiRunCostArguments(command.cost);
        if (!validInvocation(command) || cost === null) {
          throw new Error("Invalid Company Brain completion input.");
        }
        const draft = {
          canonicalContent: command.draft.canonicalContent,
          contentState: command.draft.contentState,
          coverage: command.draft.coverage,
          items: command.draft.items,
          sources: command.draft.sources,
        };
        const rows = await execute`
          select completed.outcome,
            completed.version_id::text as "versionId",
            completed.content_state as "contentState",
            completed.item_count as "itemCount",
            completed.source_count as "sourceCount"
          from private.complete_company_brain_generation(
            ${uuid(command.jobId)}::pg_catalog.uuid,
            ${uuid(command.aiRunId)}::pg_catalog.uuid,
            ${uuid(command.claimToken)}::pg_catalog.uuid,
            ${command.output}::pg_catalog.jsonb,
            ${draft}::pg_catalog.jsonb,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${command.providerResponseId}::pg_catalog.text,
            ${command.toolCallCount}::pg_catalog.int4,
            ${cost.costMicroUsd}::pg_catalog.int8,
            ${cost.status}::pg_catalog.text
          ) as completed
        `;
        return mapCompletion(rows);
      } catch {
        throw createError();
      }
    },
    async failCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainGenerationPort["failCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        if (
          !validInvocation({
            ...command,
            draft: {} as CompleteCompanyBrainGenerationCommand["draft"],
            output: null,
          }) ||
          !companyBrainGenerationErrorCodesForDatabase.has(command.errorCode)
        ) {
          throw new Error("Invalid Company Brain failure input.");
        }
        const rows = await execute`
          select failed.outcome, failed.job_status::text as "jobStatus"
          from private.fail_company_brain_generation(
            ${uuid(command.jobId)}::pg_catalog.uuid,
            ${uuid(command.aiRunId)}::pg_catalog.uuid,
            ${uuid(command.claimToken)}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${command.providerResponseId}::pg_catalog.text,
            ${command.toolCallCount}::pg_catalog.int4
          ) as failed
        `;
        const mapped = exactRows(rows, ["jobStatus", "outcome"]);
        if (
          mapped === null ||
          mapped.length !== 1 ||
          (mapped[0]!.outcome !== "claim_lost" &&
            mapped[0]!.outcome !== "dead_lettered" &&
            mapped[0]!.outcome !== "failed" &&
            mapped[0]!.outcome !== "retry_scheduled") ||
          (mapped[0]!.jobStatus !== null &&
            typeof mapped[0]!.jobStatus !== "string")
        ) {
          throw new Error("Invalid Company Brain failure result.");
        }
        return Object.freeze({
          jobStatus: mapped[0]!.jobStatus as string | null,
          outcome: mapped[0]!.outcome,
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainGenerationPort["deadLetterCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Company Brain dead-letter input.");
        }
        const rows = await execute`
          select finalized.outcome
          from private.dead_letter_company_brain_generation(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text
          ) as finalized
        `;
        return Object.freeze({
          outcome: mapSimpleOutcome(rows, [
            "claim_lost",
            "finalized",
            "not_eligible",
            "replayed",
          ] as const),
        });
      } catch {
        throw createError();
      }
    },
  });
}

const companyBrainGenerationErrorCodesForDatabase = new Set([
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "company_brain_output_invalid",
  "company_brain_sources_invalid",
]);
