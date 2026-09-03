import { companyBrainResearchOutputSchema } from "@provena/contracts";
import {
  groundCompanyBrainResearch,
  type CompanyBrainContentState,
  type CompanyBrainSection,
  type ConsultedCompanyBrainSource,
  type GroundedCompanyBrainDraft,
} from "@provena/domain";

export const companyBrainGenerationErrorCodes = [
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
] as const;

export type CompanyBrainGenerationErrorCode =
  (typeof companyBrainGenerationErrorCodes)[number];

export type CompanyBrainInvocationMetadata = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  providerResponseId: string | null;
  toolCallCount: number;
  usageMeasurementStatus: "reported" | "unknown";
}>;

export type CompanyBrainResearchOutcome =
  | (CompanyBrainInvocationMetadata &
      Readonly<{
        consultedSources: readonly ConsultedCompanyBrainSource[];
        outcome: "succeeded";
        output: unknown;
      }>)
  | (CompanyBrainInvocationMetadata &
      Readonly<{
        errorCode: CompanyBrainGenerationErrorCode;
        outcome: "failed";
        retryable: boolean;
      }>);

export interface CompanyBrainResearchPort {
  readonly research: (
    request: Readonly<{
      company: Readonly<{ domain: string | null; name: string }>;
      model: string;
      outputSchema: unknown;
      promptTemplate: string;
      requestedSections: readonly CompanyBrainSection[];
      schemaVersion: number;
    }>,
  ) => Promise<CompanyBrainResearchOutcome>;
}

export type CompanyBrainGenerationClaim = Readonly<{
  aiRunId: string;
  company: Readonly<{ domain: string | null; id: string; name: string }>;
  companyBrainId: string;
  executionAttemptNumber: number;
  jobId: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  promptVersionId: string;
  requestedSections: readonly CompanyBrainSection[];
  schemaHash: string;
  schemaVersion: number;
  triggerKind: "initial" | "legacy_start" | "manual_initial_retry";
}>;

export type RegisterCompanyBrainWorkflowResult = Readonly<{
  jobStatus: string | null;
  outcome:
    | "already_terminal"
    | "duplicate_delivery"
    | "not_found"
    | "registered"
    | "replayed";
  versionId: string | null;
}>;

export type ClaimCompanyBrainGenerationResult =
  | Readonly<{ claim: CompanyBrainGenerationClaim; outcome: "claimed" }>
  | Readonly<{
      errorCode: string | null;
      outcome:
        | "already_terminal"
        | "busy"
        | "company_inactive"
        | "configuration_unavailable"
        | "no_eligible_sections"
        | "not_found";
      versionId: string | null;
    }>
  | Readonly<{
      errorCode: null;
      outcome: "replayed";
      versionId: string;
    }>;

export type CompleteCompanyBrainGenerationCommand =
  CompanyBrainInvocationMetadata &
    Readonly<{
      aiRunId: string;
      claimToken: string;
      draft: GroundedCompanyBrainDraft;
      jobId: string;
      output: unknown;
    }>;

export type CompleteCompanyBrainGenerationResult = Readonly<{
  contentState: CompanyBrainContentState | null;
  itemCount: number;
  outcome:
    | "claim_lost"
    | "company_inactive"
    | "created"
    | "no_change"
    | "replayed"
    | "stale_superseded";
  sourceCount: number;
  versionId: string | null;
}>;

export interface CompanyBrainGenerationPort {
  readonly claimCompanyBrainGeneration: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      leaseSeconds: 120;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<ClaimCompanyBrainGenerationResult>;
  readonly completeCompanyBrainGeneration: (
    command: CompleteCompanyBrainGenerationCommand,
  ) => Promise<CompleteCompanyBrainGenerationResult>;
  readonly deadLetterCompanyBrainGeneration: (
    command: Readonly<{
      jobId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "claim_lost" | "finalized" | "not_eligible" | "replayed";
    }>
  >;
  readonly failCompanyBrainGeneration: (
    command: CompanyBrainInvocationMetadata &
      Readonly<{
        aiRunId: string;
        claimToken: string;
        errorCode: CompanyBrainGenerationErrorCode;
        jobId: string;
        retryable: boolean;
      }>,
  ) => Promise<
    Readonly<{
      jobStatus: string | null;
      outcome: "claim_lost" | "dead_lettered" | "failed" | "retry_scheduled";
    }>
  >;
  readonly heartbeatCompanyBrainGeneration: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      leaseSeconds: 120;
    }>,
  ) => Promise<Readonly<{ outcome: "claim_lost" | "extended" }>>;
  readonly registerCompanyBrainWorkflowRun: (
    command: Readonly<{
      jobId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<RegisterCompanyBrainWorkflowResult>;
}

export type RunCompanyBrainGenerationResult = Readonly<{
  contentState: CompanyBrainContentState | null;
  itemCount: number;
  jobId: string;
  outcome:
    | "already_terminal"
    | "busy"
    | "cancelled"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale";
  sourceCount: number;
  versionId: string | null;
}>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function safeResult(
  jobId: string,
  outcome: RunCompanyBrainGenerationResult["outcome"],
  details: Partial<
    Omit<RunCompanyBrainGenerationResult, "jobId" | "outcome">
  > = {},
): RunCompanyBrainGenerationResult {
  return Object.freeze({
    contentState: details.contentState ?? null,
    itemCount: details.itemCount ?? 0,
    jobId,
    outcome,
    sourceCount: details.sourceCount ?? 0,
    versionId: details.versionId ?? null,
  });
}

const unknownInvocationMetadata: CompanyBrainInvocationMetadata = Object.freeze(
  {
    inputTokenCount: 0,
    outputTokenCount: 0,
    providerResponseId: null,
    toolCallCount: 0,
    usageMeasurementStatus: "unknown",
  },
);

function validInvocationMetadata(
  value: CompanyBrainInvocationMetadata,
): boolean {
  return (
    Number.isSafeInteger(value.inputTokenCount) &&
    value.inputTokenCount >= 0 &&
    Number.isSafeInteger(value.outputTokenCount) &&
    value.outputTokenCount >= 0 &&
    Number.isSafeInteger(value.toolCallCount) &&
    value.toolCallCount >= 0 &&
    value.toolCallCount <= 4 &&
    (value.providerResponseId === null ||
      (value.providerResponseId.trim() === value.providerResponseId &&
        value.providerResponseId.length >= 1 &&
        value.providerResponseId.length <= 255)) &&
    (value.usageMeasurementStatus === "reported" ||
      (value.usageMeasurementStatus === "unknown" &&
        value.inputTokenCount === 0 &&
        value.outputTokenCount === 0))
  );
}

/** Execute one fenced attempt. Company identity never appears in the result. */
export async function runCompanyBrainGeneration(
  database: CompanyBrainGenerationPort,
  research: CompanyBrainResearchPort,
  command: Readonly<{
    claimToken: string;
    jobId: string;
    outboxEventId: string;
    workflowRunId: string;
  }>,
): Promise<RunCompanyBrainGenerationResult> {
  if (
    !canonicalUuidPattern.test(command.claimToken) ||
    !canonicalUuidPattern.test(command.jobId) ||
    !canonicalUuidPattern.test(command.outboxEventId) ||
    command.workflowRunId.trim() !== command.workflowRunId ||
    command.workflowRunId.length < 1 ||
    command.workflowRunId.length > 255
  ) {
    return safeResult(command.jobId, "not_found");
  }

  const claimed = await database.claimCompanyBrainGeneration({
    claimToken: command.claimToken,
    jobId: command.jobId,
    leaseSeconds: 120,
    outboxEventId: command.outboxEventId,
    workflowRunId: command.workflowRunId,
  });
  if (claimed.outcome === "replayed") {
    return safeResult(command.jobId, "completed", {
      versionId: claimed.versionId,
    });
  }
  if (claimed.outcome !== "claimed") {
    const mapped = {
      already_terminal: "already_terminal",
      busy: "busy",
      company_inactive: "cancelled",
      configuration_unavailable: "failed",
      no_eligible_sections: "cancelled",
      not_found: "not_found",
    } as const;
    return safeResult(command.jobId, mapped[claimed.outcome]);
  }

  const { claim } = claimed;
  let researched: CompanyBrainResearchOutcome;
  try {
    researched = await research.research({
      company: { domain: claim.company.domain, name: claim.company.name },
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      requestedSections: claim.requestedSections,
      schemaVersion: claim.schemaVersion,
    });
  } catch {
    researched = Object.freeze({
      ...unknownInvocationMetadata,
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
      retryable: false,
    });
  }

  if (!validInvocationMetadata(researched)) {
    researched = Object.freeze({
      ...unknownInvocationMetadata,
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
      retryable: false,
    });
  }

  if (researched.outcome === "failed") {
    const failed = await database.failCompanyBrainGeneration({
      ...researched,
      aiRunId: claim.aiRunId,
      claimToken: command.claimToken,
      jobId: command.jobId,
    });
    return safeResult(
      command.jobId,
      failed.outcome === "retry_scheduled" ? "retryable_failure" : "failed",
    );
  }

  const parsed = companyBrainResearchOutputSchema.safeParse(researched.output);
  if (!parsed.success) {
    await database.failCompanyBrainGeneration({
      ...researched,
      aiRunId: claim.aiRunId,
      claimToken: command.claimToken,
      errorCode: "company_brain_output_invalid",
      jobId: command.jobId,
      retryable: false,
    });
    return safeResult(command.jobId, "failed");
  }
  const grounded = groundCompanyBrainResearch(
    parsed.data,
    researched.consultedSources,
    claim.requestedSections,
  );
  if (!grounded.ok) {
    await database.failCompanyBrainGeneration({
      ...researched,
      aiRunId: claim.aiRunId,
      claimToken: command.claimToken,
      errorCode: grounded.error.code,
      jobId: command.jobId,
      retryable: false,
    });
    return safeResult(command.jobId, "failed");
  }

  const heartbeat = await database.heartbeatCompanyBrainGeneration({
    claimToken: command.claimToken,
    jobId: command.jobId,
    leaseSeconds: 120,
  });
  if (heartbeat.outcome === "claim_lost") {
    return safeResult(command.jobId, "stale");
  }

  const completed = await database.completeCompanyBrainGeneration({
    ...researched,
    aiRunId: claim.aiRunId,
    claimToken: command.claimToken,
    draft: grounded.value,
    jobId: command.jobId,
  });
  if (
    completed.outcome === "created" ||
    completed.outcome === "no_change" ||
    completed.outcome === "replayed"
  ) {
    return safeResult(command.jobId, "completed", completed);
  }
  if (
    completed.outcome === "claim_lost" ||
    completed.outcome === "stale_superseded"
  ) {
    return safeResult(command.jobId, "stale");
  }
  return safeResult(command.jobId, "cancelled");
}
