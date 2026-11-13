import type {
  CampaignCopyDraftFailureCode,
  CampaignCopyDraftPort,
  CampaignCopyDraftScope,
  CampaignCopyDraftSourceLine,
  CampaignCopyDraftStatePort,
  CampaignCopyDraftStateSnapshot,
  CampaignCopyDraftStatus,
  CampaignCopyDraftTriggerKind,
  ClaimCampaignCopyDraftPortResult,
  CompleteCampaignCopyDraftCommand,
  CompleteCampaignCopyDraftPortResult,
  LoadCampaignCopyDraftStatePortResult,
  RequestCampaignCopyDraftCommand,
  RequestCampaignCopyDraftPortResult,
} from "@provena/application";
import {
  campaignRedraftComplaints,
  type CampaignRedraftComplaint,
  type CampaignRedraftFeedback,
} from "@provena/domain";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type CampaignCopyDraftQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * The failure allow-list, restated where a value is sent rather than trusted
 * from a caller's type. `fail_campaign_copy_draft` raises `22023` on anything
 * else, and this turns that into a refusal the repository names.
 */
const failureCodes: ReadonlySet<string> = new Set([
  "campaign_copy_grounding_invalid",
  "campaign_copy_output_invalid",
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
]);

/**
 * The chip vocabulary, restated where a value is read back rather than trusted
 * from the row. The command's own allow-list is what stops an unknown chip
 * being stored; this is what stops one that predates a change being handed to
 * a prompt as though it were current.
 */
const complaintCodes: ReadonlySet<string> = new Set(campaignRedraftComplaints);

const draftStatuses: ReadonlySet<string> = new Set([
  "dead_lettered",
  "failed",
  "pending",
  "processing",
  "succeeded",
]);

const sourceKinds: ReadonlySet<string> = new Set([
  "base_step",
  "company_brain",
  "mailbox",
  "role_brain",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const expected = [...keys].sort();
  for (const row of value) {
    if (
      !isRecord(row) ||
      Object.keys(row).length !== expected.length ||
      Object.keys(row)
        .sort()
        .some((key, index) => key !== expected[index])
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

function readNullableText(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

const requestKeys = [
  "aiRunId",
  "campaignId",
  "companyId",
  "draftId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "wasReplayed",
] as const;

const requestRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "campaign_locked",
  "company_brain_pending",
  "draft_in_flight",
  "idempotency_conflict",
  "invalid_request",
  "prompt_unavailable",
  "role_brain_not_approved",
  "role_not_found",
]);

function mapRequest(
  value: unknown,
  command: RequestCampaignCopyDraftCommand,
): RequestCampaignCopyDraftPortResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid campaign copy draft request result.");
  }
  const row = rows[0]!;
  if (typeof row.outcome === "string" && requestRefusals.has(row.outcome)) {
    if (row.wasReplayed !== false) {
      throw new Error("Invalid campaign copy draft request result.");
    }
    return Object.freeze({
      outcome: row.outcome as Exclude<
        RequestCampaignCopyDraftPortResult["outcome"],
        "created" | "replayed"
      >,
    });
  }

  const draftId = readUuid(row.draftId);
  const jobId = readUuid(row.jobId);
  const aiRunId = readUuid(row.aiRunId);
  const outboxEventId = readUuid(row.outboxEventId);
  const campaignId = readUuid(row.campaignId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    draftId === null ||
    jobId === null ||
    aiRunId === null ||
    outboxEventId === null ||
    campaignId === null ||
    companyId === null ||
    roleId !== command.roleId.toLowerCase() ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid campaign copy draft request result.");
  }
  return Object.freeze({
    aiRunId,
    campaignId,
    companyId,
    draftId,
    jobId,
    outboxEventId,
    outcome: row.outcome,
    roleId,
    wasReplayed: row.wasReplayed,
  });
}

const claimKeys = [
  "aiRunId",
  "baseStepPosition",
  "campaignId",
  "claimToken",
  "companyDomain",
  "companyId",
  "companyName",
  "draftId",
  "jobDescriptionSourceUrl",
  "jobDescriptionText",
  "jobId",
  "leaseExpiresAt",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
  "redraftComplaints",
  "redraftNote",
  "redraftWanted",
  "requestedDayOffsets",
  "roleId",
  "roleTitle",
  "schemaVersion",
  "scope",
  "sourceKind",
  "sourceOrdinal",
  "sourceSection",
  "sourceText",
] as const;

/**
 * The claim returns one row per source line with the header repeated, the way
 * the Role Brain claim returns one row per transcript line. Every row is
 * checked to carry the same header, so a result the command could not have
 * produced is refused rather than partly believed.
 */
function mapClaim(value: unknown): ClaimCampaignCopyDraftPortResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null)
    throw new Error("Invalid campaign copy draft claim result.");
  const first = rows[0]!;
  if (
    first.outcome === "already_completed" ||
    first.outcome === "not_found" ||
    first.outcome === "stale"
  ) {
    if (rows.length !== 1 || first.leaseExpiresAt !== null) {
      throw new Error("Invalid campaign copy draft claim result.");
    }
    return Object.freeze({ outcome: first.outcome });
  }
  if (first.outcome === "busy") {
    const leaseExpiresAt = readTimestamp(first.leaseExpiresAt);
    if (rows.length !== 1 || !(leaseExpiresAt instanceof Date)) {
      throw new Error("Invalid campaign copy draft claim result.");
    }
    return Object.freeze({
      outcome: "busy" as const,
      retryAt: leaseExpiresAt.toISOString(),
    });
  }
  if (first.outcome !== "claimed") {
    throw new Error("Invalid campaign copy draft claim result.");
  }

  const jobId = readUuid(first.jobId);
  const draftId = readUuid(first.draftId);
  const aiRunId = readUuid(first.aiRunId);
  const campaignId = readUuid(first.campaignId);
  const claimToken = readUuid(first.claimToken);
  const roleId = readUuid(first.roleId);
  const companyId = readUuid(first.companyId);
  const promptVersionId = readUuid(first.promptVersionId);
  const leaseExpiresAt = readTimestamp(first.leaseExpiresAt);
  const companyDomain = readNullableText(first.companyDomain);
  const jobDescriptionSourceUrl = readNullableText(
    first.jobDescriptionSourceUrl,
  );
  const jobDescriptionText = readNullableText(first.jobDescriptionText);
  const dayOffsets = first.requestedDayOffsets;
  const redraftNote = readNullableText(first.redraftNote);
  const redraftWanted = readNullableText(first.redraftWanted);
  const redraftComplaints = first.redraftComplaints;
  if (
    redraftNote === undefined ||
    redraftWanted === undefined ||
    (redraftComplaints !== null &&
      (!Array.isArray(redraftComplaints) ||
        redraftComplaints.length === 0 ||
        redraftComplaints.some(
          (complaint) =>
            typeof complaint !== "string" || !complaintCodes.has(complaint),
        )))
  ) {
    throw new Error("Invalid campaign copy draft claim result.");
  }
  const redraftFeedback: CampaignRedraftFeedback | null =
    redraftComplaints === null && redraftNote === null
      ? null
      : Object.freeze({
          complaints: Object.freeze(
            (redraftComplaints ?? []) as CampaignRedraftComplaint[],
          ),
          note: redraftNote,
          wanted: redraftWanted,
        });
  if (
    jobId === null ||
    draftId === null ||
    aiRunId === null ||
    campaignId === null ||
    claimToken === null ||
    roleId === null ||
    companyId === null ||
    promptVersionId === null ||
    !(leaseExpiresAt instanceof Date) ||
    companyDomain === undefined ||
    jobDescriptionSourceUrl === undefined ||
    jobDescriptionText === undefined ||
    typeof first.model !== "string" ||
    first.model === "" ||
    typeof first.promptTemplate !== "string" ||
    first.promptTemplate === "" ||
    !isRecord(first.outputSchema) ||
    first.schemaVersion !== 1 ||
    (first.scope !== "sequence" && first.scope !== "step") ||
    (first.baseStepPosition !== null &&
      !Number.isSafeInteger(first.baseStepPosition)) ||
    typeof first.roleTitle !== "string" ||
    typeof first.companyName !== "string" ||
    !Array.isArray(dayOffsets) ||
    dayOffsets.length < 2 ||
    dayOffsets.length > 3 ||
    dayOffsets.some(
      (offset) =>
        !Number.isSafeInteger(offset) ||
        (offset as number) < 0 ||
        (offset as number) > 14,
    )
  ) {
    throw new Error("Invalid campaign copy draft claim result.");
  }

  const sources: CampaignCopyDraftSourceLine[] = [];
  for (const row of rows) {
    if (
      row.outcome !== "claimed" ||
      row.jobId !== jobId ||
      readTimestamp(row.leaseExpiresAt)?.getTime() !==
        leaseExpiresAt.getTime() ||
      row.draftId !== draftId ||
      row.aiRunId !== aiRunId ||
      row.campaignId !== campaignId ||
      row.claimToken !== claimToken ||
      row.roleId !== roleId ||
      row.companyId !== companyId ||
      row.promptVersionId !== promptVersionId ||
      row.model !== first.model ||
      row.promptTemplate !== first.promptTemplate ||
      row.redraftNote !== first.redraftNote ||
      row.redraftWanted !== first.redraftWanted ||
      row.schemaVersion !== 1 ||
      row.scope !== first.scope
    ) {
      throw new Error("Invalid campaign copy draft claim result.");
    }
    // A Role with no Brain items, no mailboxes and no base version claims with
    // a single all-null source row, which is a draft with nothing to quote
    // rather than a broken result.
    if (row.sourceKind === null && row.sourceText === null) continue;
    if (
      typeof row.sourceKind !== "string" ||
      !sourceKinds.has(row.sourceKind) ||
      !Number.isSafeInteger(row.sourceOrdinal) ||
      typeof row.sourceSection !== "string" ||
      typeof row.sourceText !== "string"
    ) {
      throw new Error("Invalid campaign copy draft claim result.");
    }
    sources.push(
      Object.freeze({
        kind: row.sourceKind as CampaignCopyDraftSourceLine["kind"],
        ordinal: row.sourceOrdinal as number,
        section: row.sourceSection,
        text: row.sourceText,
      }),
    );
  }

  return Object.freeze({
    claim: Object.freeze({
      aiRunId,
      baseStepPosition: first.baseStepPosition as number | null,
      campaignId,
      claimToken,
      company: Object.freeze({
        domain: companyDomain,
        name: first.companyName,
      }),
      companyId,
      draftId,
      jobDescription: Object.freeze({
        sourceUrl: jobDescriptionSourceUrl,
        text: jobDescriptionText,
      }),
      jobId,
      model: first.model,
      outputSchema: first.outputSchema,
      promptTemplate: first.promptTemplate,
      promptVersionId,
      redraftFeedback,
      requestedDayOffsets: Object.freeze(dayOffsets as number[]),
      roleId,
      roleTitle: first.roleTitle,
      schemaVersion: 1,
      scope: first.scope,
      sources: Object.freeze(sources),
    }),
    outcome: "claimed",
  });
}

function mapComplete(value: unknown): CompleteCampaignCopyDraftPortResult {
  const rows = exactRows(value, [
    "draftId",
    "outcome",
    "stepCount",
    "versionId",
    "versionNumber",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid campaign copy draft completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "not_found" ||
    row.outcome === "recoverable" ||
    row.outcome === "stale"
  ) {
    return Object.freeze({ outcome: row.outcome });
  }
  const versionId = readUuid(row.versionId);
  const draftId = readUuid(row.draftId);
  if (
    (row.outcome !== "completed" &&
      row.outcome !== "replayed" &&
      row.outcome !== "unchanged") ||
    versionId === null ||
    draftId === null ||
    !Number.isSafeInteger(row.versionNumber) ||
    (row.versionNumber as number) < 1 ||
    !Number.isSafeInteger(row.stepCount) ||
    (row.stepCount as number) < 0
  ) {
    throw new Error("Invalid campaign copy draft completion result.");
  }
  return Object.freeze({
    draftId,
    outcome: row.outcome,
    stepCount: row.stepCount as number,
    versionId,
    versionNumber: row.versionNumber as number,
  });
}

function mapOutcomeOnly(
  value: unknown,
  accepted: readonly string[],
  message: string,
): string {
  const rows = exactRows(value, ["outcome"]);
  if (
    rows === null ||
    rows.length !== 1 ||
    typeof rows[0]!.outcome !== "string" ||
    !accepted.includes(rows[0]!.outcome)
  ) {
    throw new Error(message);
  }
  return rows[0]!.outcome;
}

export function createCampaignCopyDraftRepository(
  execute: CampaignCopyDraftQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Campaign copy drafting database unavailable."),
): CampaignCopyDraftPort {
  return Object.freeze({
    async requestCampaignCopyDraft(command: RequestCampaignCopyDraftCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.idempotencyKey,
          command.correlationId,
        ].map(normalizeUuid);
        const baseVersionId =
          command.baseVersionId === null
            ? null
            : normalizeUuid(command.baseVersionId);
        if (
          identifiers.some((value) => value === null) ||
          (command.baseVersionId !== null && baseVersionId === null)
        ) {
          return Object.freeze({ outcome: "invalid_request" });
        }
        const rows = await execute`
          select outcome, draft_id as "draftId", job_id as "jobId",
            ai_run_id as "aiRunId", outbox_event_id as "outboxEventId",
            campaign_id as "campaignId", role_id as "roleId",
            company_id as "companyId", was_replayed as "wasReplayed"
          from private.request_campaign_copy_draft(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${command.scope}::pg_catalog.text,
            ${baseVersionId}::pg_catalog.uuid,
            ${command.baseStepPosition}::pg_catalog.int2,
            ${JSON.stringify([...command.requestedDayOffsets])}::pg_catalog.jsonb,
            ${command.triggerKind}::pg_catalog.text,
            ${
              command.feedback === null
                ? null
                : JSON.stringify([...command.feedback.complaints])
            }::pg_catalog.jsonb,
            ${command.feedback?.note ?? null}::pg_catalog.text,
            ${command.feedback?.wanted ?? null}::pg_catalog.text,
            ${identifiers[3]}::pg_catalog.uuid,
            ${identifiers[4]}::pg_catalog.uuid
          )
        `;
        return mapRequest(rows, command);
      } catch {
        throw createError();
      }
    },
    async claimCampaignCopyDraft(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", draft_id as "draftId",
            ai_run_id as "aiRunId", campaign_id as "campaignId",
            claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt",
            role_id as "roleId", company_id as "companyId",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema",
            schema_version as "schemaVersion", scope,
            base_step_position as "baseStepPosition",
            requested_day_offsets as "requestedDayOffsets",
            role_title as "roleTitle", company_name as "companyName",
            company_domain as "companyDomain",
            job_description_source_url as "jobDescriptionSourceUrl",
            job_description_text as "jobDescriptionText",
            redraft_complaints as "redraftComplaints",
            redraft_note as "redraftNote",
            redraft_wanted as "redraftWanted",
            source_kind as "sourceKind", source_ordinal as "sourceOrdinal",
            source_section as "sourceSection", source_text as "sourceText"
          from private.claim_campaign_copy_draft(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async completeCampaignCopyDraft(command: CompleteCampaignCopyDraftCommand) {
      try {
        const cost = aiRunCostArguments(command.cost);
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          command.steps.length < 2 ||
          command.steps.length > 3 ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          cost === null
        ) {
          return Object.freeze({ outcome: "stale" });
        }
        const steps = command.steps.map((step) => ({
          body: step.body,
          dayOffset: step.dayOffset,
          subject: step.subject,
          variables: [...step.variables],
        }));
        const rows = await execute`
          select outcome, draft_id as "draftId", version_id as "versionId",
            version_number as "versionNumber", step_count as "stepCount"
          from private.complete_campaign_copy_draft(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${JSON.stringify(steps)}::pg_catalog.jsonb,
            ${JSON.stringify(command.unverifiedSpans)}::pg_catalog.jsonb,
            ${JSON.stringify(command.output)}::pg_catalog.jsonb,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${cost.costMicroUsd}::pg_catalog.int8,
            ${cost.status}::pg_catalog.text
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },
    async failCampaignCopyDraft(
      command: Readonly<{
        aiRunId: string;
        claimToken: string;
        errorCode: CampaignCopyDraftFailureCode;
        jobId: string;
        retryable: boolean;
      }>,
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !failureCodes.has(command.errorCode)
        ) {
          return Object.freeze({ outcome: "not_found" });
        }
        const rows = await execute`
          select outcome from private.fail_campaign_copy_draft(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.errorCode satisfies CampaignCopyDraftFailureCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(
            rows,
            ["failed", "not_found", "recoverable", "replayed", "stale"],
            "Invalid campaign copy draft failure result.",
          ) as "failed" | "not_found" | "recoverable" | "replayed" | "stale",
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterCampaignCopyDraft(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_campaign_copy_draft(${canonicalJobId}::pg_catalog.uuid)
        `;
        const parsed = exactRows(rows, ["leaseExpiresAt", "outcome"]);
        if (parsed === null || parsed.length !== 1) {
          throw new Error("Invalid campaign copy draft dead-letter result.");
        }
        const row = parsed[0]!;
        if (row.outcome === "busy") {
          const leaseExpiresAt = readTimestamp(row.leaseExpiresAt);
          if (!(leaseExpiresAt instanceof Date)) {
            throw new Error("Invalid campaign copy draft dead-letter result.");
          }
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: leaseExpiresAt.toISOString(),
          });
        }
        if (
          row.leaseExpiresAt !== null ||
          !["dead_lettered", "not_found", "replayed"].includes(
            row.outcome as string,
          )
        ) {
          throw new Error("Invalid campaign copy draft dead-letter result.");
        }
        return Object.freeze({
          outcome: row.outcome as "dead_lettered" | "not_found" | "replayed",
        });
      } catch {
        throw createError();
      }
    },
  });
}

const draftStateKeys = [
  "baseStepPosition",
  "companyBrainPending",
  "companyBrainVersionNumber",
  "completedAt",
  "createdAt",
  "draftId",
  "errorCode",
  "jobDescriptionVersionNumber",
  "outcome",
  "producedVersionId",
  "roleBrainVersionNumber",
  "scope",
  "status",
  "triggerKind",
] as const;

function readVersionNumber(value: unknown): number | null | undefined {
  if (value === null) return null;
  return Number.isSafeInteger(value) && (value as number) > 0
    ? (value as number)
    : undefined;
}

function readTimestamp(value: unknown): Date | null | undefined {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime()))
    return undefined;
  return value;
}

function mapDraftState(value: unknown): LoadCampaignCopyDraftStatePortResult {
  const rows = exactRows(value, draftStateKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid campaign copy draft state result.");
  }
  const row = rows[0]!;
  if (row.outcome === "actor_forbidden" || row.outcome === "role_not_found") {
    return Object.freeze({ outcome: row.outcome });
  }
  if (
    row.outcome !== "loaded" ||
    typeof row.companyBrainPending !== "boolean"
  ) {
    throw new Error("Invalid campaign copy draft state result.");
  }
  const companyBrainPending = row.companyBrainPending;
  // A Role nothing has ever drafted answers `loaded` with every draft column
  // null, which is the absence of a draft rather than a broken row.
  const draftId = readUuid(row.draftId);
  if (draftId === null && row.draftId === null) {
    return Object.freeze({
      companyBrainPending,
      draft: null,
      outcome: "loaded",
    });
  }

  const createdAt = readTimestamp(row.createdAt);
  const completedAt = readTimestamp(row.completedAt);
  const errorCode = readNullableText(row.errorCode);
  const producedVersionId =
    row.producedVersionId === null ? null : readUuid(row.producedVersionId);
  const roleBrainVersionNumber = readVersionNumber(row.roleBrainVersionNumber);
  const companyBrainVersionNumber = readVersionNumber(
    row.companyBrainVersionNumber,
  );
  const jobDescriptionVersionNumber = readVersionNumber(
    row.jobDescriptionVersionNumber,
  );
  if (
    draftId === null ||
    createdAt === null ||
    createdAt === undefined ||
    completedAt === undefined ||
    errorCode === undefined ||
    (row.producedVersionId !== null && producedVersionId === null) ||
    roleBrainVersionNumber === undefined ||
    companyBrainVersionNumber === undefined ||
    jobDescriptionVersionNumber === undefined ||
    typeof row.status !== "string" ||
    !draftStatuses.has(row.status) ||
    (row.scope !== "sequence" && row.scope !== "step") ||
    (row.triggerKind !== "auto" && row.triggerKind !== "manual") ||
    (row.baseStepPosition !== null &&
      !Number.isSafeInteger(row.baseStepPosition))
  ) {
    throw new Error("Invalid campaign copy draft state result.");
  }

  return Object.freeze({
    companyBrainPending,
    draft: Object.freeze({
      baseStepPosition: row.baseStepPosition as number | null,
      companyBrainVersionNumber,
      completedAt,
      createdAt,
      draftId,
      errorCode,
      jobDescriptionVersionNumber,
      producedVersionId,
      roleBrainVersionNumber,
      scope: row.scope satisfies CampaignCopyDraftScope,
      status: row.status as CampaignCopyDraftStatus,
      triggerKind: row.triggerKind satisfies CampaignCopyDraftTriggerKind,
    }) satisfies CampaignCopyDraftStateSnapshot,
    outcome: "loaded",
  });
}

/**
 * The Sequence card's read of the latest draft.
 *
 * It is a second, narrow repository beside the drafting commands because the
 * web runtime executes it and the worker runtime executes those; keeping them
 * apart is what lets `createDatabase` refuse each to the other runtime.
 */
export function createCampaignCopyDraftStateRepository(
  execute: CampaignCopyDraftQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Campaign copy drafting database unavailable."),
): CampaignCopyDraftStatePort {
  return Object.freeze({
    async loadCampaignCopyDraftState(
      actor: Readonly<{ actorAuthUserId: string; actorMemberId: string }>,
      roleId: string,
    ) {
      try {
        const actorMemberId = normalizeUuid(actor.actorMemberId);
        const actorAuthUserId = normalizeUuid(actor.actorAuthUserId);
        const canonicalRoleId = normalizeUuid(roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          canonicalRoleId === null
        ) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        const rows = await execute`
          select outcome, draft_id as "draftId", status, error_code as "errorCode",
            scope, base_step_position as "baseStepPosition",
            trigger_kind as "triggerKind", created_at as "createdAt",
            completed_at as "completedAt",
            produced_version_id as "producedVersionId",
            role_brain_version_number as "roleBrainVersionNumber",
            company_brain_version_number as "companyBrainVersionNumber",
            job_description_version_number as "jobDescriptionVersionNumber",
            company_brain_pending as "companyBrainPending"
          from private.load_campaign_copy_draft_state(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${canonicalRoleId}::pg_catalog.uuid
          )
        `;
        return mapDraftState(rows);
      } catch {
        throw createError();
      }
    },
  });
}
