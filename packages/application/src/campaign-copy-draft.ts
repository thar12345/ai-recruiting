/**
 * The drafting agent's use case: ask for a sequence, and run one attempt.
 *
 * The run function is the whole sensitive operation, so its caller keeps it
 * inside a single `step.run` and its result carries identifiers and counts
 * only -- never a fragment of the copy, because Inngest persists step outputs.
 *
 * Model output goes through the same sanitiser and the same policy a manual
 * save uses. There is one definition of legal copy and the agent is not a
 * privileged writer, so a body the policy refuses is `campaign_copy_output_invalid`
 * and no version is persisted. Nothing here repairs what the model returned.
 */

import { campaignCopyDraftOutputSchema } from "@provena/contracts";
import {
  groundCampaignCopyDraft,
  type AiRunCost,
  type CampaignCopyDraftedStep,
  type CampaignCopyUnverifiedSpan,
  type CampaignRedraftFeedback,
  type ModelUsage,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import type { CampaignBodySanitizerPort } from "./campaign-copy.ts";
import {
  prepareCampaignSequence,
  type CampaignSequenceActor,
} from "./campaign-sequence.ts";

/**
 * Every code a draft row may carry, and the same set the column constraint and
 * the `fail_campaign_copy_draft` guard hold. Six of them are the visible states
 * G3 asks for; the rest collapse to one "could not finish" message.
 *
 * Adding one needs a migration replacing the shipped function, so this list and
 * the SQL move together or not at all.
 */
export const campaignCopyDraftErrorCodes = [
  "campaign_copy_base_stale",
  "campaign_copy_campaign_locked",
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
  "workflow_retries_exhausted",
] as const;

export type CampaignCopyDraftErrorCode =
  (typeof campaignCopyDraftErrorCodes)[number];

/**
 * The retry budget is spent by the workflow, not by an attempt, so no attempt
 * can record it. Excluding it here is what stops one trying.
 */
export type CampaignCopyDraftFailureCode = Exclude<
  CampaignCopyDraftErrorCode,
  | "campaign_copy_base_stale"
  | "campaign_copy_campaign_locked"
  | "workflow_retries_exhausted"
>;

export type CampaignCopyDraftScope = "sequence" | "step";

export type CampaignCopyDraftTriggerKind = "auto" | "manual";

export type RequestCampaignCopyDraftCommand = CampaignSequenceActor &
  Readonly<{
    /** The step a redraft is about; null for a whole sequence. */
    baseStepPosition: number | null;
    /** The version a redraft is measured against; null for a first draft. */
    baseVersionId: string | null;
    correlationId: string;
    /**
     * PRD V1-OUT-39. What the CPL said was wrong, for a redraft. Null for a
     * first draft, which has no copy to object to; required once there is a
     * base version, and refused by the command when it is absent.
     */
    feedback: CampaignRedraftFeedback | null;
    idempotencyKey: string;
    /** What the CPL chose. Stored, and reloaded in the claim. */
    requestedDayOffsets: readonly number[];
    roleId: string;
    scope: CampaignCopyDraftScope;
    triggerKind: CampaignCopyDraftTriggerKind;
  }>;

export type RequestedCampaignCopyDraft = Readonly<{
  aiRunId: string;
  campaignId: string;
  companyId: string;
  draftId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
  wasReplayed: boolean;
}>;

export type RequestCampaignCopyDraftPortResult =
  | (RequestedCampaignCopyDraft & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "campaign_locked"
        | "company_brain_pending"
        | "draft_in_flight"
        | "idempotency_conflict"
        | "invalid_request"
        | "prompt_unavailable"
        | "role_brain_not_approved"
        | "role_not_found";
    }>;

/** One line of source material the claim reloaded, already labelled. */
export type CampaignCopyDraftSourceLine = Readonly<{
  kind: "base_step" | "company_brain" | "mailbox" | "role_brain";
  ordinal: number;
  section: string;
  text: string;
}>;

export type CampaignCopyDraftClaim = Readonly<{
  aiRunId: string;
  baseStepPosition: number | null;
  campaignId: string;
  claimToken: string;
  company: Readonly<{ domain: string | null; name: string }>;
  companyId: string;
  draftId: string;
  jobDescription: Readonly<{ sourceUrl: string | null; text: string | null }>;
  jobId: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  promptVersionId: string;
  /** Reloaded here, never carried in the event. Null for a first draft. */
  redraftFeedback: CampaignRedraftFeedback | null;
  requestedDayOffsets: readonly number[];
  roleId: string;
  roleTitle: string;
  schemaVersion: number;
  scope: CampaignCopyDraftScope;
  sources: readonly CampaignCopyDraftSourceLine[];
}>;

export type ClaimCampaignCopyDraftPortResult =
  | Readonly<{ outcome: "already_completed" | "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ claim: CampaignCopyDraftClaim; outcome: "claimed" }>;

/** One step as the run function decided it should be stored. */
export type CampaignCopyDraftPersistedStep = Readonly<{
  body: string;
  dayOffset: number;
  subject: string | null;
  variables: readonly string[];
}>;

export type CompleteCampaignCopyDraftCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  cost: AiRunCost;
  inputTokenCount: number;
  jobId: string;
  output: unknown;
  outputTokenCount: number;
  steps: readonly CampaignCopyDraftPersistedStep[];
  unverifiedSpans: readonly CampaignCopyUnverifiedSpan[];
}>;

export type CompleteCampaignCopyDraftPortResult = Readonly<{
  draftId?: string;
  outcome:
    | "completed"
    | "not_found"
    | "recoverable"
    | "replayed"
    | "stale"
    | "unchanged";
  stepCount?: number;
  versionId?: string;
  versionNumber?: number;
}>;

export interface CampaignCopyDraftPort {
  readonly claimCampaignCopyDraft: (
    jobId: string,
  ) => Promise<ClaimCampaignCopyDraftPortResult>;
  readonly completeCampaignCopyDraft: (
    command: CompleteCampaignCopyDraftCommand,
  ) => Promise<CompleteCampaignCopyDraftPortResult>;
  readonly deadLetterCampaignCopyDraft: (
    jobId: string,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly failCampaignCopyDraft: (
    command: Readonly<{
      aiRunId: string;
      claimToken: string;
      errorCode: CampaignCopyDraftFailureCode;
      jobId: string;
      retryable: boolean;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "failed" | "not_found" | "recoverable" | "replayed" | "stale";
    }>
  >;
  readonly requestCampaignCopyDraft: (
    command: RequestCampaignCopyDraftCommand,
  ) => Promise<RequestCampaignCopyDraftPortResult>;
}

export const campaignCopyDraftStatuses = [
  "dead_lettered",
  "failed",
  "pending",
  "processing",
  "succeeded",
] as const;

export type CampaignCopyDraftStatus =
  (typeof campaignCopyDraftStatuses)[number];

/**
 * The latest draft on a Role, as the Sequence card needs it.
 *
 * `screens.md` A. The two drafting rows of the collapsed card are facts about
 * the latest draft rather than about the stored sequence, so they are loaded
 * beside it and the two halves fail independently.
 *
 * `errorCode` is a string rather than the code union because it is read back
 * from a database a later migration may teach a new code. The view model names
 * the codes it knows and reports anything else as a failure it cannot name,
 * which is the honest reading of a value written by a newer schema.
 */
export type CampaignCopyDraftStateSnapshot = Readonly<{
  baseStepPosition: number | null;
  companyBrainVersionNumber: number | null;
  completedAt: Date | null;
  createdAt: Date;
  draftId: string;
  errorCode: string | null;
  jobDescriptionVersionNumber: number | null;
  producedVersionId: string | null;
  roleBrainVersionNumber: number | null;
  scope: CampaignCopyDraftScope;
  status: CampaignCopyDraftStatus;
  triggerKind: CampaignCopyDraftTriggerKind;
}>;

export type LoadCampaignCopyDraftStatePortResult =
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>
  | Readonly<{
      /**
       * PRD E5. Approving a Role Brain asks for a draft, and a Company whose
       * Brain is still being researched is refused with a wait rather than
       * given a thin draft. It is a fact about the Company read now, not about
       * the draft, so it arrives beside one that may not exist.
       */
      companyBrainPending: boolean;
      draft: CampaignCopyDraftStateSnapshot | null;
      outcome: "loaded";
    }>;

export interface CampaignCopyDraftStatePort {
  readonly loadCampaignCopyDraftState: (
    actor: CampaignSequenceActor,
    roleId: string,
  ) => Promise<LoadCampaignCopyDraftStatePortResult>;
}

export type LoadCampaignCopyDraftStateResult =
  | Readonly<{
      companyBrainPending: boolean;
      draft: CampaignCopyDraftStateSnapshot | null;
      ok: true;
    }>
  | Readonly<{ ok: false }>;

/**
 * Read the latest draft's state for one Role.
 *
 * A Role nothing has ever drafted is `ok` with a null draft rather than a
 * refusal: having no draft is a state the card draws. Only a Member who may
 * not act on this Role, and a Role that does not exist, are not ok.
 */
export async function loadCampaignCopyDraftState(
  port: CampaignCopyDraftStatePort,
  actor: CampaignSequenceActor,
  roleId: string,
): Promise<LoadCampaignCopyDraftStateResult> {
  if (
    !uuidPattern.test(actor.actorAuthUserId) ||
    !uuidPattern.test(actor.actorMemberId) ||
    !uuidPattern.test(roleId)
  ) {
    return Object.freeze({ ok: false });
  }
  const result = await port.loadCampaignCopyDraftState(actor, roleId);
  return result.outcome === "loaded"
    ? Object.freeze({
        companyBrainPending: result.companyBrainPending,
        draft: result.draft,
        ok: true,
      })
    : Object.freeze({ ok: false });
}

export type CampaignCopyDraftOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the command prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: CampaignCopyDraftFailureCode;
      outcome: "failed";
      retryable: boolean;
    }>;

/**
 * What the provider adapter is asked for. Every value is already loaded, so the
 * adapter reads nothing and can be replaced by a fake with no HTTP layer.
 */
export type CampaignCopyDraftRequest = Readonly<{
  baseStepPosition: number | null;
  company: Readonly<{ domain: string | null; name: string }>;
  jobDescription: Readonly<{ sourceUrl: string | null; text: string | null }>;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  redraftFeedback: CampaignRedraftFeedback | null;
  requestedDayOffsets: readonly number[];
  roleTitle: string;
  schemaVersion: number;
  scope: CampaignCopyDraftScope;
  sources: readonly CampaignCopyDraftSourceLine[];
}>;

export interface CampaignCopyDrafterPort {
  readonly draft: (
    request: CampaignCopyDraftRequest,
  ) => Promise<CampaignCopyDraftOutcome>;
}

export type RequestCampaignCopyDraftResult =
  | Readonly<{ draft: RequestedCampaignCopyDraft; ok: true }>
  | Readonly<{
      error: Readonly<{
        code:
          | "campaign_copy_draft_conflict"
          | "campaign_copy_draft_forbidden"
          | "campaign_copy_draft_role_not_found"
          | "campaign_copy_draft_unavailable"
          | "campaign_locked"
          | "company_brain_pending"
          | "role_brain_not_approved";
        kind: "conflict" | "forbidden" | "not_found" | "unavailable";
      }>;
      ok: false;
    }>;

export type RunCampaignCopyDraftResult = Readonly<{
  draftId: string | null;
  jobId: string;
  outcome:
    | "already_completed"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale"
    | "unchanged";
  retryAt: string | null;
  stepCount: number;
  versionId: string | null;
  versionNumber: number | null;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const requestErrors = {
  actor_forbidden: {
    code: "campaign_copy_draft_forbidden",
    kind: "forbidden",
  },
  campaign_locked: { code: "campaign_locked", kind: "conflict" },
  company_brain_pending: { code: "company_brain_pending", kind: "unavailable" },
  draft_in_flight: { code: "campaign_copy_draft_conflict", kind: "conflict" },
  idempotency_conflict: {
    code: "campaign_copy_draft_conflict",
    kind: "conflict",
  },
  invalid_request: { code: "campaign_copy_draft_conflict", kind: "conflict" },
  prompt_unavailable: {
    code: "campaign_copy_draft_unavailable",
    kind: "unavailable",
  },
  role_brain_not_approved: {
    code: "role_brain_not_approved",
    kind: "forbidden",
  },
  role_not_found: {
    code: "campaign_copy_draft_role_not_found",
    kind: "not_found",
  },
} as const;

function validRequest(command: RequestCampaignCopyDraftCommand): boolean {
  const identifiers = [
    command.actorAuthUserId,
    command.actorMemberId,
    command.correlationId,
    command.idempotencyKey,
    command.roleId,
  ];
  if (!identifiers.every((value) => uuidPattern.test(value))) return false;
  if (
    command.baseVersionId !== null &&
    !uuidPattern.test(command.baseVersionId)
  ) {
    return false;
  }
  // A first draft has no copy to object to; a redraft states what was wrong
  // before the agent runs. Both directions are refused here and again by the
  // command, because a hand-crafted post reaches only the second.
  if ((command.baseVersionId === null) !== (command.feedback === null)) {
    return false;
  }
  const offsets = command.requestedDayOffsets;
  return (
    offsets.length >= 2 &&
    offsets.length <= 3 &&
    offsets.every(
      (offset) => Number.isSafeInteger(offset) && offset >= 0 && offset <= 14,
    ) &&
    new Set(offsets).size === offsets.length &&
    offsets.includes(0) &&
    (command.scope === "step") === (command.baseStepPosition !== null) &&
    (command.baseStepPosition === null ||
      (Number.isSafeInteger(command.baseStepPosition) &&
        command.baseStepPosition >= 1 &&
        command.baseStepPosition <= offsets.length &&
        command.baseVersionId !== null))
  );
}

/** PRD V1-OUT-36. Ask for a draft; the command writes intent and no more. */
export async function requestCampaignCopyDraft(
  port: CampaignCopyDraftPort,
  command: RequestCampaignCopyDraftCommand,
): Promise<RequestCampaignCopyDraftResult> {
  if (!validRequest(command)) {
    return Object.freeze({
      error: Object.freeze(requestErrors.invalid_request),
      ok: false,
    });
  }

  const result = await port.requestCampaignCopyDraft(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      draft: Object.freeze({
        aiRunId: result.aiRunId,
        campaignId: result.campaignId,
        companyId: result.companyId,
        draftId: result.draftId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        roleId: result.roleId,
        wasReplayed: result.wasReplayed,
      }),
      ok: true,
    });
  }

  return Object.freeze({
    error: Object.freeze(requestErrors[result.outcome]),
    ok: false,
  });
}

function safeRunResult(
  jobId: string,
  outcome: RunCampaignCopyDraftResult["outcome"],
  details: Readonly<{
    draftId?: string;
    retryAt?: string;
    stepCount?: number;
    versionId?: string;
    versionNumber?: number;
  }> = {},
): RunCampaignCopyDraftResult {
  return Object.freeze({
    draftId: details.draftId ?? null,
    jobId,
    outcome,
    retryAt: details.retryAt ?? null,
    stepCount: details.stepCount ?? 0,
    versionId: details.versionId ?? null,
    versionNumber: details.versionNumber ?? null,
  });
}

/**
 * The exact material the grounding validator judges against. Both Brains' item
 * text, the job description and the Role and Company identity are what "the
 * sources already carried this" means.
 */
function draftSources(claim: CampaignCopyDraftClaim) {
  const sectionTexts = (kind: string, section: string) =>
    claim.sources
      .filter((line) => line.kind === kind && line.section === section)
      .map((line) => line.text);

  return Object.freeze({
    antiPatterns: Object.freeze(sectionTexts("role_brain", "anti_pattern")),
    companyDomain: claim.company.domain,
    jobDescriptionSourceUrl: claim.jobDescription.sourceUrl,
    knownText: Object.freeze([
      claim.company.name,
      claim.roleTitle,
      ...claim.sources.map((line) => line.text),
      ...(claim.jobDescription.text === null
        ? []
        : [claim.jobDescription.text]),
    ]),
    salaryBand: Object.freeze(sectionTexts("role_brain", "salary_band")),
    // The protected claim emits mailbox sources as "First Last -- Title".
    // Keep these identities separate from third parties in the Brain/JD.
    senderNames: Object.freeze(
      sectionTexts("mailbox", "sender").map((text) => text.split(" -- ")[0]!),
    ),
  });
}

/**
 * Run one drafting attempt.
 *
 * Every exit records its reason on the draft row before returning, so a CPL is
 * shown a named state rather than a card that never stops spinning. A retryable
 * failure returns `retryable_failure` and the caller throws to spend an attempt;
 * a terminal one returns having already recorded the code, so no retry is spent
 * on a refusal, invalid output or failed grounding.
 */
export async function runCampaignCopyDraft(
  port: CampaignCopyDraftPort,
  drafter: CampaignCopyDrafterPort,
  sanitizer: CampaignBodySanitizerPort,
  jobId: string,
  clock: AiRunClock = systemAiRunClock,
): Promise<RunCampaignCopyDraftResult> {
  if (!uuidPattern.test(jobId)) return safeRunResult(jobId, "not_found");
  const claimed = await port.claimCampaignCopyDraft(jobId);
  if (claimed.outcome !== "claimed") {
    return safeRunResult(
      jobId,
      claimed.outcome === "busy" ? "retryable_failure" : claimed.outcome,
      claimed.outcome === "busy" ? { retryAt: claimed.retryAt } : {},
    );
  }

  const { claim } = claimed;
  const fail = async (errorCode: CampaignCopyDraftFailureCode) => {
    return port.failCampaignCopyDraft({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode,
      jobId,
      retryable: false,
    });
  };

  const terminalFailure = async (
    errorCode: CampaignCopyDraftFailureCode,
  ): Promise<RunCampaignCopyDraftResult> => {
    const settled = await fail(errorCode);
    return safeRunResult(
      jobId,
      settled.outcome === "recoverable" || settled.outcome === "not_found"
        ? "retryable_failure"
        : "failed",
      { draftId: claim.draftId },
    );
  };

  let drafted: CampaignCopyDraftOutcome;
  try {
    drafted = await drafter.draft({
      baseStepPosition: claim.baseStepPosition,
      company: claim.company,
      jobDescription: claim.jobDescription,
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      redraftFeedback: claim.redraftFeedback,
      requestedDayOffsets: claim.requestedDayOffsets,
      roleTitle: claim.roleTitle,
      schemaVersion: claim.schemaVersion,
      scope: claim.scope,
      sources: claim.sources,
    });
  } catch {
    // The adapter is never trusted not to throw, and a thrown error is the one
    // failure whose cause is unknown, so it is retryable.
    drafted = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }

  if (drafted.outcome === "failed") {
    const settled = await port.failCampaignCopyDraft({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: drafted.errorCode,
      jobId,
      retryable: drafted.retryable,
    });
    const settlementNeedsRecovery =
      settled.outcome === "recoverable" || settled.outcome === "not_found";
    return safeRunResult(
      jobId,
      settlementNeedsRecovery ||
        (settled.outcome === "failed" && drafted.retryable)
        ? "retryable_failure"
        : "failed",
      { draftId: claim.draftId },
    );
  }

  const parsed = campaignCopyDraftOutputSchema.safeParse(drafted.output);
  if (!parsed.success) {
    return terminalFailure("campaign_copy_output_invalid");
  }

  // The same entry point a manual save uses. A model that emits a `<div>` has
  // it stripped and one that emits an `http://` link is refused, exactly as a
  // CPL's paste would be.
  const prepared = prepareCampaignSequence(
    sanitizer,
    parsed.data.steps.map((step) =>
      Object.freeze({
        body: step.body_html,
        dayOffset: step.day_offset,
        subject: step.subject,
      }),
    ),
  );
  if (!prepared.ok) {
    return terminalFailure("campaign_copy_output_invalid");
  }

  // Day offsets are unique in a sequence the shape check accepted, so the
  // offset is what maps a body back to the email a violation should name.
  const positionByDayOffset = new Map(
    [...prepared.steps]
      .sort((left, right) => left.dayOffset - right.dayOffset)
      .map((step, index) => [step.dayOffset, index + 1] as const),
  );
  const groundedSteps: readonly CampaignCopyDraftedStep[] = Object.freeze(
    prepared.steps.map((step, index) =>
      Object.freeze({
        links: prepared.bodies[index]?.links ?? Object.freeze([]),
        model: prepared.bodies[index]?.model ?? Object.freeze([]),
        stepNumber: positionByDayOffset.get(step.dayOffset) ?? index + 1,
        subject: step.subject,
      }),
    ),
  );

  const grounded = groundCampaignCopyDraft(groundedSteps, draftSources(claim));
  if (!grounded.ok) {
    return terminalFailure("campaign_copy_grounding_invalid");
  }

  const completed = await port.completeCampaignCopyDraft({
    aiRunId: claim.aiRunId,
    claimToken: claim.claimToken,
    cost: priceOpenAiRun(claim.model, drafted.usage, clock),
    inputTokenCount: drafted.inputTokenCount,
    jobId,
    output: parsed.data,
    outputTokenCount: drafted.outputTokenCount,
    steps: prepared.steps,
    unverifiedSpans: grounded.unverifiedSpans,
  });
  if (
    completed.outcome === "completed" ||
    completed.outcome === "replayed" ||
    completed.outcome === "unchanged"
  ) {
    return safeRunResult(
      jobId,
      // A replay found the version this job already wrote, which is the same
      // outcome for the CPL as having written it now.
      completed.outcome === "replayed" ? "completed" : completed.outcome,
      {
        draftId: claim.draftId,
        ...(completed.stepCount === undefined
          ? {}
          : { stepCount: completed.stepCount }),
        ...(completed.versionId === undefined
          ? {}
          : { versionId: completed.versionId }),
        ...(completed.versionNumber === undefined
          ? {}
          : { versionNumber: completed.versionNumber }),
      },
    );
  }
  return safeRunResult(
    jobId,
    completed.outcome === "recoverable" || completed.outcome === "not_found"
      ? "retryable_failure"
      : completed.outcome,
    { draftId: claim.draftId },
  );
}
