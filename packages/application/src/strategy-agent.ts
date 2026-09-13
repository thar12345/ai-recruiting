import {
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  strategyAgentOutcomeV1Schema,
  strategyAgentOutcomeV2Schema,
  strategyAgentOutcomeV3Schema,
  type StrategyAgentOutcomeV1,
  type StrategyAgentOutcomeV2,
  type StrategyAgentOutcomeV3,
  type StrategyAgentSourceRefV1,
  type StrategyContentBlock,
  type StrategyContentV1,
  type StrategyContentV2,
  type StrategyContentV3,
  type StrategyCriteriaV1,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
  type StrategyGroundingManifestV1,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  checksumStrategyAgentHistoryV1,
  checksumStrategyChangeProposalV1,
  checksumStrategyContentV1,
  checksumStrategyContentV2,
  checksumStrategyContentV3,
  checksumStrategyGroundingV1,
  checksumStrategyProposalDiffV1,
  evaluateStrategyProposalV1,
  evaluateStrategyProposalV2,
  evaluateStrategyProposalV3,
  measureStrategyAgentInput,
  normalizeStrategyAgentHistoryManifestV1,
  normalizeStrategyAgentMemberMessage,
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyGroundingManifestV1,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyGroundingManifestV3,
  type StrategyAgentHistoryMessageV1,
  type StrategyAgentHistoryVersionV1,
  type StrategyProposalReadableDiffV1,
} from "@provena/domain";
import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  type StrategyCrustCapabilityContextV1,
} from "./strategy-capability-context.ts";
import { compileAndValidateStrategyAfterState } from "./strategy-execution.ts";
import {
  strategyGenerationErrorCodes,
  strategyGenerationErrorIsRetryable,
  type ExactStrategyGenerationInput,
  type RegisterStrategyWorkflowResult,
  type StrategyGenerationInvocationMetadata,
} from "./strategy-generation.ts";
import { strategyCompanyCohortIsGrounded } from "./strategy-company-cohort.ts";
import { strategyRankedRoutesWithUngroundedQueries } from "./strategy-ranked-route-grounding.ts";

export const strategyAgentErrorCodes = Object.freeze([
  ...strategyGenerationErrorCodes,
  "history_integrity_failed",
] as const);

export type StrategyAgentErrorCode = (typeof strategyAgentErrorCodes)[number];
export type StrategyAgentInvocationMetadata =
  StrategyGenerationInvocationMetadata;

type ExactStrategyAgentInputBase = Readonly<{
  asOfDate: string;
  company: ExactStrategyGenerationInput["company"];
  companyBrain: ExactStrategyGenerationInput["companyBrain"];
  conversation: Readonly<{
    id: string;
    messageHistoryThroughSequenceNumber: number;
    messages: readonly StrategyAgentHistoryMessageV1[];
  }>;
  history: Readonly<{
    canonicalCodePointCount: number;
    canonicalUtf8ByteCount: number;
    manifestChecksum: string;
    strategyHistoryThroughVersionNumber: number;
    strategyVersions: readonly StrategyAgentHistoryVersionV1[];
  }>;
  prompt: ExactStrategyGenerationInput["prompt"];
  role: ExactStrategyGenerationInput["role"];
  roleBrain: ExactStrategyGenerationInput["roleBrain"];
  schemaVersion: 1;
}>;

type ExactStrategyAgentVersion<
  Content extends StrategyContentV1 | StrategyContentV2 | StrategyContentV3,
  MappingContractId extends
    | typeof strategyCrustdataMappingContractId
    | typeof strategyCrustdataMappingContractIdV2
    | typeof strategyCrustdataMappingContractIdV3,
> = Readonly<{
  content: Content;
  contentChecksum: string;
  grounding: StrategyGroundingManifestV1;
  groundingChecksum: string;
  id: string;
  mappingContractId: MappingContractId;
  rootLockVersion: number;
  versionId: string;
  versionNumber: number;
}>;

export type ExactStrategyAgentInput = ExactStrategyAgentInputBase &
  (
    | Readonly<{
        capabilityContext?: never;
        capabilityContextChecksum?: never;
        strategy: ExactStrategyAgentVersion<
          StrategyContentV1,
          typeof strategyCrustdataMappingContractId
        >;
      }>
    | Readonly<{
        capabilityContext: StrategyCrustCapabilityContextV1;
        capabilityContextChecksum: string;
        strategy: ExactStrategyAgentVersion<
          StrategyContentV1,
          typeof strategyCrustdataMappingContractId
        >;
      }>
    | Readonly<{
        capabilityContext: StrategyCrustCapabilityContextV1;
        capabilityContextChecksum: string;
        strategy: ExactStrategyAgentVersion<
          StrategyContentV2,
          typeof strategyCrustdataMappingContractIdV2
        >;
      }>
    | Readonly<{
        capabilityContext: StrategyCrustCapabilityContextV1;
        capabilityContextChecksum: string;
        strategy: ExactStrategyAgentVersion<
          StrategyContentV3,
          typeof strategyCrustdataMappingContractIdV3
        >;
      }>
  );

export type StrategyAgentInvocationOutcome =
  | (StrategyAgentInvocationMetadata &
      Readonly<{ outcome: "succeeded"; output: unknown }>)
  | (StrategyAgentInvocationMetadata &
      Readonly<{ errorCode: StrategyAgentErrorCode; outcome: "failed" }>);

export interface StrategyAgent {
  readonly respond: (
    input: ExactStrategyAgentInput,
  ) => Promise<StrategyAgentInvocationOutcome>;
}

export type StrategyAgentActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

type ExactStrategyAgentBase = StrategyAgentActor &
  Readonly<{
    correlationId: string;
    expectedCompanyBrainVersionId: string;
    expectedContentChecksum: string;
    expectedCurrentVersionId: string;
    expectedRoleBrainVersionId: string;
    expectedRootLockVersion: number;
    idempotencyKey: string;
    roleId: string;
  }>;

export type SubmitStrategyAgentMessageCommand = ExactStrategyAgentBase &
  Readonly<{
    conversationId: string | null;
    message: string;
  }>;

export type PersistStrategyAgentMessageCommand = ExactStrategyAgentBase &
  Readonly<{
    conversationId: string | null;
    message: string;
  }>;

export type RetryStrategyAgentTurnCommand = ExactStrategyAgentBase &
  Readonly<{ terminalJobId: string }>;

export const strategyAgentCommandFailureOutcomes = Object.freeze([
  "actor_forbidden",
  "already_active",
  "conversation_conflict",
  "history_integrity_failed",
  "idempotency_conflict",
  "input_too_large",
  "invalid_request",
  "prompt_unavailable",
  "rate_limited",
  "retry_unavailable",
  "role_not_found",
  "stale",
  "strategy_unavailable",
] as const);

export type StrategyAgentCommandFailureOutcome =
  (typeof strategyAgentCommandFailureOutcomes)[number];

type StrategyAgentCommandSuccess = Readonly<{
  attemptNumber: number;
  companyId: string;
  conversationId: string;
  correlationId: string;
  jobId: string;
  memberMessageId: string;
  outcome: "created" | "replayed";
  outboxEventId: string;
  replayed: boolean;
  roleId: string;
  strategyId: string;
}>;

type StrategyAgentCommandFailure<
  Outcome extends StrategyAgentCommandFailureOutcome,
> = Readonly<{
  attemptNumber: null;
  companyId: null;
  conversationId: null;
  correlationId: null;
  jobId: null;
  memberMessageId: null;
  outcome: Outcome;
  outboxEventId: null;
  replayed: false;
  roleId: null;
  strategyId: null;
}>;

export type SubmitStrategyAgentMessagePortResult =
  | StrategyAgentCommandSuccess
  | StrategyAgentCommandFailure<
      | "actor_forbidden"
      | "already_active"
      | "conversation_conflict"
      | "idempotency_conflict"
      | "input_too_large"
      | "invalid_request"
      | "prompt_unavailable"
      | "rate_limited"
      | "role_not_found"
      | "stale"
      | "strategy_unavailable"
    >;

export type RetryStrategyAgentTurnPortResult =
  | StrategyAgentCommandSuccess
  | StrategyAgentCommandFailure<
      | "actor_forbidden"
      | "already_active"
      | "history_integrity_failed"
      | "idempotency_conflict"
      | "input_too_large"
      | "invalid_request"
      | "prompt_unavailable"
      | "rate_limited"
      | "retry_unavailable"
      | "role_not_found"
      | "stale"
    >;

export type StrategyAgentCommandResult =
  SubmitStrategyAgentMessagePortResult | RetryStrategyAgentTurnPortResult;

export interface StrategyAgentCommandStore {
  readonly retryTurn: (
    command: RetryStrategyAgentTurnCommand,
  ) => Promise<RetryStrategyAgentTurnPortResult>;
  readonly submitMessage: (
    command: PersistStrategyAgentMessageCommand,
  ) => Promise<SubmitStrategyAgentMessagePortResult>;
}

export type RequestedStrategyAgentTurn = Readonly<{
  attemptNumber: number;
  companyId: string;
  conversationId: string;
  correlationId: string;
  jobId: string;
  memberMessageId: string;
  outboxEventId: string;
  roleId: string;
  strategyId: string;
  wasReplayed: boolean;
}>;

export type StrategyAgentCommandError = Readonly<{
  code:
    | "strategy_agent_active"
    | "strategy_agent_conversation_conflict"
    | "strategy_agent_conflict"
    | "strategy_agent_forbidden"
    | "strategy_agent_history_integrity_failed"
    | "strategy_agent_input_too_large"
    | "strategy_agent_invalid_request"
    | "strategy_agent_prompt_unavailable"
    | "strategy_agent_rate_limited"
    | "strategy_agent_retry_unavailable"
    | "strategy_agent_role_not_found"
    | "strategy_agent_stale"
    | "strategy_agent_unavailable";
  kind:
    | "conflict"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "unavailable"
    | "validation";
}>;

export type RequestStrategyAgentTurnResult =
  | Readonly<{ ok: true; turn: RequestedStrategyAgentTurn }>
  | Readonly<{ error: StrategyAgentCommandError; ok: false }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;

function validBase(command: ExactStrategyAgentBase): boolean {
  return (
    uuidPattern.test(command.actorAuthUserId) &&
    uuidPattern.test(command.actorMemberId) &&
    uuidPattern.test(command.correlationId) &&
    uuidPattern.test(command.expectedCompanyBrainVersionId) &&
    checksumPattern.test(command.expectedContentChecksum) &&
    uuidPattern.test(command.expectedCurrentVersionId) &&
    uuidPattern.test(command.expectedRoleBrainVersionId) &&
    Number.isSafeInteger(command.expectedRootLockVersion) &&
    command.expectedRootLockVersion >= 0 &&
    uuidPattern.test(command.idempotencyKey) &&
    uuidPattern.test(command.roleId)
  );
}

const commandErrors = Object.freeze({
  actor_forbidden: { code: "strategy_agent_forbidden", kind: "forbidden" },
  already_active: { code: "strategy_agent_active", kind: "conflict" },
  conversation_conflict: {
    code: "strategy_agent_conversation_conflict",
    kind: "conflict",
  },
  history_integrity_failed: {
    code: "strategy_agent_history_integrity_failed",
    kind: "unavailable",
  },
  idempotency_conflict: {
    code: "strategy_agent_conflict",
    kind: "conflict",
  },
  input_too_large: {
    code: "strategy_agent_input_too_large",
    kind: "validation",
  },
  invalid_request: {
    code: "strategy_agent_invalid_request",
    kind: "validation",
  },
  prompt_unavailable: {
    code: "strategy_agent_prompt_unavailable",
    kind: "unavailable",
  },
  rate_limited: {
    code: "strategy_agent_rate_limited",
    kind: "rate_limited",
  },
  retry_unavailable: {
    code: "strategy_agent_retry_unavailable",
    kind: "conflict",
  },
  role_not_found: {
    code: "strategy_agent_role_not_found",
    kind: "not_found",
  },
  stale: { code: "strategy_agent_stale", kind: "conflict" },
  strategy_unavailable: {
    code: "strategy_agent_unavailable",
    kind: "unavailable",
  },
} as const satisfies Record<
  StrategyAgentCommandFailureOutcome,
  StrategyAgentCommandError
>);

function invalidCommand(): RequestStrategyAgentTurnResult {
  return Object.freeze({
    error: Object.freeze({
      code: "strategy_agent_invalid_request" as const,
      kind: "validation" as const,
    }),
    ok: false as const,
  });
}

function mapCommandResult(
  result: StrategyAgentCommandResult,
): RequestStrategyAgentTurnResult {
  if (result.outcome !== "created" && result.outcome !== "replayed") {
    return Object.freeze({ error: commandErrors[result.outcome], ok: false });
  }
  return Object.freeze({
    ok: true as const,
    turn: Object.freeze({
      attemptNumber: result.attemptNumber,
      companyId: result.companyId,
      conversationId: result.conversationId,
      correlationId: result.correlationId,
      jobId: result.jobId,
      memberMessageId: result.memberMessageId,
      outboxEventId: result.outboxEventId,
      roleId: result.roleId,
      strategyId: result.strategyId,
      wasReplayed: result.replayed,
    }),
  });
}

export async function submitStrategyAgentMessage(
  store: StrategyAgentCommandStore,
  command: SubmitStrategyAgentMessageCommand,
): Promise<RequestStrategyAgentTurnResult> {
  const message = normalizeStrategyAgentMemberMessage(command.message);
  if (
    !validBase(command) ||
    (command.conversationId !== null &&
      !uuidPattern.test(command.conversationId)) ||
    message === null
  ) {
    return invalidCommand();
  }
  return mapCommandResult(await store.submitMessage({ ...command, message }));
}

export async function retryStrategyAgentTurn(
  store: StrategyAgentCommandStore,
  command: RetryStrategyAgentTurnCommand,
): Promise<RequestStrategyAgentTurnResult> {
  if (!validBase(command) || !uuidPattern.test(command.terminalJobId)) {
    return invalidCommand();
  }
  return mapCommandResult(await store.retryTurn(command));
}

export type RejectStrategyChangeProposalCommand = StrategyAgentActor &
  Readonly<{
    correlationId: string;
    idempotencyKey: string;
    proposalChecksum: string;
    proposalId: string;
    roleId: string;
  }>;

export type ConfirmStrategyChangeProposalCommand =
  RejectStrategyChangeProposalCommand &
    Readonly<{
      expectedContentChecksum: string;
      expectedCurrentVersionId: string;
      expectedRootLockVersion: number;
      warningAcknowledged: boolean;
    }>;

export type RejectStrategyChangeProposalPortResult =
  | Readonly<{
      outcome: "rejected" | "replayed";
      proposalId: string;
      proposalStatus: "rejected";
      replayed: boolean;
      strategyId: string;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "already_terminal"
        | "idempotency_conflict"
        | "invalid_request"
        | "proposal_not_found"
        | "role_not_found";
    }>;

export type ConfirmStrategyChangeProposalPortResult =
  | Readonly<{
      contentChecksum: string;
      feedbackEventId: string;
      groundingChecksum: string;
      outcome: "confirmed" | "replayed";
      proposalId: string;
      proposalStatus: "confirmed";
      replayed: boolean;
      strategyId: string;
      strategyRootLockVersion: number;
      strategyVersionId: string;
      strategyVersionNumber: number;
    }>
  | Readonly<{
      contentChecksum: null;
      feedbackEventId: null;
      groundingChecksum: null;
      outcome: "no_change" | "replayed" | "stale";
      proposalId: string;
      proposalStatus: "no_change" | "stale";
      replayed: boolean;
      strategyId: string;
      strategyRootLockVersion: null;
      strategyVersionId: null;
      strategyVersionNumber: null;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "already_terminal"
        | "idempotency_conflict"
        | "invalid_content"
        | "invalid_request"
        | "proposal_not_found"
        | "role_not_found"
        | "warning_acknowledgement_required";
    }>;

export interface StrategyAgentProposalCommandStore {
  readonly confirm: (
    command: ConfirmStrategyChangeProposalCommand,
  ) => Promise<ConfirmStrategyChangeProposalPortResult>;
  readonly reject: (
    command: RejectStrategyChangeProposalCommand,
  ) => Promise<RejectStrategyChangeProposalPortResult>;
}

export type StrategyAgentProposalCommandError = Readonly<{
  code:
    | "strategy_proposal_already_terminal"
    | "strategy_proposal_conflict"
    | "strategy_proposal_forbidden"
    | "strategy_proposal_invalid_content"
    | "strategy_proposal_invalid_request"
    | "strategy_proposal_not_found"
    | "strategy_proposal_role_not_found"
    | "strategy_proposal_warning_acknowledgement_required";
  kind: "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
}>;

export type RejectStrategyChangeProposalResult =
  | Readonly<{
      ok: true;
      outcome: "rejected" | "replayed";
      rejection: Readonly<{
        proposalId: string;
        replayed: boolean;
        strategyId: string;
      }>;
    }>
  | Readonly<{ error: StrategyAgentProposalCommandError; ok: false }>;

export type ConfirmStrategyChangeProposalResult =
  | Readonly<{
      ok: true;
      outcome: "confirmed" | "replayed";
      resolution: Readonly<{
        contentChecksum: string;
        feedbackEventId: string;
        groundingChecksum: string;
        proposalId: string;
        proposalStatus: "confirmed";
        replayed: boolean;
        rootLockVersion: number;
        strategyId: string;
        versionId: string;
        versionNumber: number;
      }>;
    }>
  | Readonly<{
      ok: true;
      outcome: "no_change" | "replayed" | "stale";
      resolution: Readonly<{
        contentChecksum: null;
        feedbackEventId: null;
        groundingChecksum: null;
        proposalId: string;
        proposalStatus: "no_change" | "stale";
        replayed: boolean;
        rootLockVersion: null;
        strategyId: string;
        versionId: null;
        versionNumber: null;
      }>;
    }>
  | Readonly<{ error: StrategyAgentProposalCommandError; ok: false }>;

function validProposalBase(
  command: RejectStrategyChangeProposalCommand,
): boolean {
  return (
    uuidPattern.test(command.actorAuthUserId) &&
    uuidPattern.test(command.actorMemberId) &&
    uuidPattern.test(command.correlationId) &&
    uuidPattern.test(command.idempotencyKey) &&
    checksumPattern.test(command.proposalChecksum) &&
    uuidPattern.test(command.proposalId) &&
    uuidPattern.test(command.roleId)
  );
}

const proposalErrors = Object.freeze({
  actor_forbidden: { code: "strategy_proposal_forbidden", kind: "forbidden" },
  already_terminal: {
    code: "strategy_proposal_already_terminal",
    kind: "conflict",
  },
  idempotency_conflict: {
    code: "strategy_proposal_conflict",
    kind: "conflict",
  },
  invalid_content: {
    code: "strategy_proposal_invalid_content",
    kind: "validation",
  },
  invalid_request: {
    code: "strategy_proposal_invalid_request",
    kind: "validation",
  },
  proposal_not_found: {
    code: "strategy_proposal_not_found",
    kind: "not_found",
  },
  role_not_found: {
    code: "strategy_proposal_role_not_found",
    kind: "not_found",
  },
  warning_acknowledgement_required: {
    code: "strategy_proposal_warning_acknowledgement_required",
    kind: "validation",
  },
} as const);

function invalidProposalCommand(): Readonly<{
  error: StrategyAgentProposalCommandError;
  ok: false;
}> {
  return Object.freeze({
    error: Object.freeze({
      code: "strategy_proposal_invalid_request" as const,
      kind: "validation" as const,
    }),
    ok: false as const,
  });
}

export async function rejectStrategyChangeProposal(
  store: StrategyAgentProposalCommandStore,
  command: RejectStrategyChangeProposalCommand,
): Promise<RejectStrategyChangeProposalResult> {
  if (!validProposalBase(command)) return invalidProposalCommand();
  const result = await store.reject(command);
  if (result.outcome === "rejected" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true as const,
      outcome: result.outcome,
      rejection: Object.freeze({
        proposalId: result.proposalId,
        replayed: result.replayed,
        strategyId: result.strategyId,
      }),
    });
  }
  return Object.freeze({ error: proposalErrors[result.outcome], ok: false });
}

export async function confirmStrategyChangeProposal(
  store: StrategyAgentProposalCommandStore,
  command: ConfirmStrategyChangeProposalCommand,
): Promise<ConfirmStrategyChangeProposalResult> {
  if (
    !validProposalBase(command) ||
    !checksumPattern.test(command.expectedContentChecksum) ||
    !uuidPattern.test(command.expectedCurrentVersionId) ||
    !Number.isSafeInteger(command.expectedRootLockVersion) ||
    command.expectedRootLockVersion < 0 ||
    typeof command.warningAcknowledged !== "boolean"
  ) {
    return invalidProposalCommand();
  }
  const result = await store.confirm(command);
  if (
    result.outcome === "confirmed" ||
    result.outcome === "no_change" ||
    result.outcome === "replayed" ||
    result.outcome === "stale"
  ) {
    if (result.proposalStatus === "confirmed") {
      return Object.freeze({
        ok: true as const,
        outcome: result.outcome,
        resolution: Object.freeze({
          contentChecksum: result.contentChecksum,
          feedbackEventId: result.feedbackEventId,
          groundingChecksum: result.groundingChecksum,
          proposalId: result.proposalId,
          proposalStatus: result.proposalStatus,
          replayed: result.replayed,
          rootLockVersion: result.strategyRootLockVersion,
          strategyId: result.strategyId,
          versionId: result.strategyVersionId,
          versionNumber: result.strategyVersionNumber,
        }),
      });
    }
    return Object.freeze({
      ok: true as const,
      outcome: result.outcome,
      resolution: Object.freeze({
        contentChecksum: result.contentChecksum,
        feedbackEventId: result.feedbackEventId,
        groundingChecksum: result.groundingChecksum,
        proposalId: result.proposalId,
        proposalStatus: result.proposalStatus,
        replayed: result.replayed,
        rootLockVersion: result.strategyRootLockVersion,
        strategyId: result.strategyId,
        versionId: result.strategyVersionId,
        versionNumber: result.strategyVersionNumber,
      }),
    });
  }
  return Object.freeze({ error: proposalErrors[result.outcome], ok: false });
}

export type StrategyConversationCursor = Readonly<{
  id: string;
  sequenceNumber: number;
}>;

export type StrategyConversationMessageSourceSnapshot = Readonly<{
  claimKey: string;
  contentChecksum: string;
  sourceKey: string;
  sourceKind:
    | "company_brain_item"
    | "member_message"
    | "role_brain_item"
    | "strategy_item";
  sourceOrdinal: number;
}>;

export type StrategyConversationTurnSnapshot = Readonly<{
  attemptNumber: number;
  errorCode: string | null;
  executionAttemptCount: number;
  jobId: string;
  retryEligible: boolean;
  status:
    | "cancelled"
    | "dead_lettered"
    | "failed"
    | "pending"
    | "processing"
    | "succeeded";
}>;

export type StrategyChangeProposalSnapshot = Readonly<{
  appliedStrategyVersionId: string | null;
  appliedStrategyVersionNumber: number | null;
  baseCriteria: StrategyCriteriaV1 | null;
  baseFilters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3 | null;
  baseStrategyVersionId: string;
  baseVersionNumber: number;
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  derivedStale: boolean;
  diffChecksum: string;
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3 | null;
  id: string;
  originatingMemberMessage: string;
  originatingMemberMessageId: string;
  persistedStatus: "confirmed" | "no_change" | "pending" | "rejected" | "stale";
  proposalChecksum: string;
  readableDiff: StrategyProposalReadableDiffV1;
  requiresWarningAcknowledgement: boolean;
  resolutionCode:
    | "base_stale"
    | "member_confirmed"
    | "member_rejected"
    | "normalized_no_change"
    | "upstream_stale"
    | null;
  resolvedAt: Date | null;
  status: "confirmed" | "no_change" | "pending" | "rejected" | "stale";
}>;

export type StrategyConversationMessageSnapshot = Readonly<{
  assistantKind:
    | "grounded_explanation"
    | "out_of_scope_refusal"
    | "proposed_change"
    | "pushback_warning"
    | null;
  content: string;
  createdAt: Date;
  id: string;
  memberId: string | null;
  messageRole: "assistant" | "member";
  proposal: StrategyChangeProposalSnapshot | null;
  refusalTopic:
    | "candidate_or_sourcing_execution"
    | "feedback_corpus_analysis"
    | "outreach_or_messaging"
    | "pipeline_performance"
    | "rejection_diagnosis"
    | "unrelated"
    | null;
  sequenceNumber: number;
  sources: readonly StrategyConversationMessageSourceSnapshot[];
  turn: StrategyConversationTurnSnapshot | null;
  warningCode: "brain_contradiction" | null;
}>;

export type StrategyConversationSnapshot = Readonly<{
  companyId: string;
  conversationId: string | null;
  messages: readonly StrategyConversationMessageSnapshot[];
  nextCursor: StrategyConversationCursor | null;
  promptAvailable: boolean;
  roleId: string;
  schemaVersion: 1;
  strategyId: string;
}>;

export type LoadStrategyConversationQuery = StrategyAgentActor &
  Readonly<{
    beforeMessageId: string | null;
    beforeSequenceNumber: number | null;
    roleId: string;
  }>;

export type StrategyConversationPortResult =
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_cursor" | "role_not_found";
    }>
  | Readonly<{
      conversation: StrategyConversationSnapshot;
      outcome: "not_started" | "ready";
    }>;

export interface StrategyConversationReadStore {
  readonly loadConversation: (
    query: LoadStrategyConversationQuery,
  ) => Promise<StrategyConversationPortResult>;
}

export type LoadStrategyConversationResult =
  | Readonly<{
      error: Readonly<{
        code:
          | "strategy_conversation_forbidden"
          | "strategy_conversation_invalid_cursor"
          | "strategy_conversation_role_not_found";
        kind: "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>
  | Readonly<{
      conversation: StrategyConversationSnapshot;
      ok: true;
    }>;

export async function loadStrategyConversation(
  store: StrategyConversationReadStore,
  query: LoadStrategyConversationQuery,
): Promise<LoadStrategyConversationResult> {
  const cursorIsValid =
    (query.beforeMessageId === null && query.beforeSequenceNumber === null) ||
    (query.beforeMessageId !== null &&
      uuidPattern.test(query.beforeMessageId) &&
      query.beforeSequenceNumber !== null &&
      Number.isSafeInteger(query.beforeSequenceNumber) &&
      query.beforeSequenceNumber >= 1);
  if (
    !uuidPattern.test(query.actorAuthUserId) ||
    !uuidPattern.test(query.actorMemberId) ||
    !uuidPattern.test(query.roleId) ||
    !cursorIsValid
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_conversation_forbidden" as const,
        kind: "forbidden" as const,
      }),
      ok: false as const,
    });
  }
  const result = await store.loadConversation(query);
  if (result.outcome === "ready" || result.outcome === "not_started") {
    return Object.freeze({
      conversation: result.conversation,
      ok: true as const,
    });
  }
  return Object.freeze({
    error: Object.freeze({
      code:
        result.outcome === "role_not_found"
          ? ("strategy_conversation_role_not_found" as const)
          : result.outcome === "invalid_cursor"
            ? ("strategy_conversation_invalid_cursor" as const)
            : ("strategy_conversation_forbidden" as const),
      kind:
        result.outcome === "role_not_found"
          ? ("not_found" as const)
          : result.outcome === "invalid_cursor"
            ? ("validation" as const)
            : ("forbidden" as const),
    }),
    ok: false as const,
  });
}

export type StrategyAgentClaim = Readonly<{
  aiRunId: string;
  executionAttemptNumber: number;
  jobId: string;
}>;

export type ClaimStrategyAgentTurnResult =
  | Readonly<{ claim: StrategyAgentClaim; outcome: "claimed" }>
  | Readonly<{
      assistantMessageId: string | null;
      errorCode: string | null;
      jobId: string | null;
      outcome:
        | "already_terminal"
        | "busy"
        | "cancelled"
        | "not_found"
        | "prompt_retired"
        | "stale_input";
      proposalId: string | null;
      terminalStatus: string | null;
    }>
  | Readonly<{
      assistantMessageId: string;
      errorCode: null;
      jobId: string;
      outcome: "replayed";
      proposalId: string | null;
      terminalStatus: "succeeded";
    }>;

export type LoadStrategyAgentInputResult =
  | Readonly<{ input: ExactStrategyAgentInput; outcome: "loaded" }>
  | Readonly<{
      /**
       * `input_invalid`: the claimed input loaded but failed the loader's own
       * validation, which no retry can change.
       */
      outcome:
        | "claim_lost"
        | "history_integrity_failed"
        | "input_invalid"
        | "not_found"
        | "not_processing";
    }>;

export type CompleteStrategyAgentTurnCommand = StrategyAgentInvocationMetadata &
  Readonly<{
    aiRunId: string;
    claimToken: string;
    diffChecksum: string | null;
    jobId: string;
    output:
      StrategyAgentOutcomeV1 | StrategyAgentOutcomeV2 | StrategyAgentOutcomeV3;
    proposalChecksum: string | null;
  }>;

export type CompleteStrategyAgentTurnResult = Readonly<{
  assistantMessageId: string | null;
  assistantSequenceNumber: number | null;
  outcome:
    | "claim_lost"
    | "created"
    | "invalid_output"
    | "not_found"
    | "not_processing"
    | "prompt_retired"
    | "replayed"
    | "requester_revoked"
    | "role_inactive"
    | "stale_input";
  proposalId: string | null;
  proposalStatus: "no_change" | "pending" | null;
  sourceCount: number;
}>;

export interface StrategyAgentStore {
  readonly claimStrategyAgentTurn: (
    command: Readonly<{
      claimToken: string;
      correlationId: string;
      jobId: string;
      leaseSeconds: 120;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<ClaimStrategyAgentTurnResult>;
  readonly completeStrategyAgentTurn: (
    command: CompleteStrategyAgentTurnCommand,
  ) => Promise<CompleteStrategyAgentTurnResult>;
  readonly deadLetterStrategyAgentTurn: (
    command: Readonly<{
      correlationId: string;
      jobId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "claim_lost" | "finalized" | "not_eligible" | "replayed";
    }>
  >;
  readonly failStrategyAgentTurn: (
    command: StrategyAgentInvocationMetadata &
      Readonly<{
        aiRunId: string;
        claimToken: string;
        errorCode: StrategyAgentErrorCode;
        jobId: string;
        retryable: boolean;
      }>,
  ) => Promise<
    Readonly<{
      jobStatus: "dead_lettered" | "failed" | "pending" | null;
      outcome: "claim_lost" | "dead_lettered" | "failed" | "retry_scheduled";
    }>
  >;
  readonly heartbeatStrategyAgentTurn: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      leaseSeconds: 120;
    }>,
  ) => Promise<
    Readonly<{ outcome: "claim_lost" | "extended" | "not_processing" }>
  >;
  readonly loadStrategyAgentInput: (
    command: Readonly<{ claimToken: string; jobId: string }>,
  ) => Promise<LoadStrategyAgentInputResult>;
  readonly registerStrategyWorkflowRun: (
    command: Readonly<{
      correlationId: string;
      jobId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<RegisterStrategyWorkflowResult>;
}

export type RunStrategyAgentResult = Readonly<{
  assistantMessageId: string | null;
  assistantSequenceNumber: number | null;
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
  proposalId: string | null;
  proposalStatus: "no_change" | "pending" | null;
  sourceCount: number;
}>;

const unknownMetadata: StrategyAgentInvocationMetadata = Object.freeze({
  inputTokenCount: 0,
  outputTokenCount: 0,
  providerResponseId: null,
  usageMeasurementStatus: "unknown",
});
const agentErrorCodeSet = new Set<string>(strategyAgentErrorCodes);
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return (
    actual.length === sorted.length &&
    actual.every((key, index) => key === sorted[index])
  );
}

function validMetadata(metadata: StrategyAgentInvocationMetadata): boolean {
  return (
    Number.isSafeInteger(metadata.inputTokenCount) &&
    metadata.inputTokenCount >= 0 &&
    metadata.inputTokenCount <= maximumPersistedTokenCount &&
    Number.isSafeInteger(metadata.outputTokenCount) &&
    metadata.outputTokenCount >= 0 &&
    metadata.outputTokenCount <= maximumPersistedTokenCount &&
    metadata.inputTokenCount + metadata.outputTokenCount <=
      maximumPostgresInteger &&
    (metadata.providerResponseId === null ||
      (metadata.providerResponseId.trim() === metadata.providerResponseId &&
        metadata.providerResponseId.length >= 1 &&
        metadata.providerResponseId.length <= 255)) &&
    (metadata.usageMeasurementStatus === "reported" ||
      (metadata.usageMeasurementStatus === "unknown" &&
        metadata.inputTokenCount === 0 &&
        metadata.outputTokenCount === 0))
  );
}

function normalizeAgentOutcome(value: unknown): StrategyAgentInvocationOutcome {
  if (
    !isRecord(value) ||
    (value.outcome !== "succeeded" && value.outcome !== "failed")
  ) {
    return Object.freeze({
      ...unknownMetadata,
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
    });
  }
  const metadata = {
    inputTokenCount: value.inputTokenCount,
    outputTokenCount: value.outputTokenCount,
    providerResponseId: value.providerResponseId,
    usageMeasurementStatus: value.usageMeasurementStatus,
  } as StrategyAgentInvocationMetadata;
  if (!validMetadata(metadata)) {
    return Object.freeze({
      ...unknownMetadata,
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
    });
  }
  if (
    value.outcome === "succeeded" &&
    hasExactKeys(value, [
      "inputTokenCount",
      "outcome",
      "output",
      "outputTokenCount",
      "providerResponseId",
      "usageMeasurementStatus",
    ])
  ) {
    return Object.freeze({
      ...metadata,
      outcome: "succeeded",
      output: value.output,
    });
  }
  if (
    value.outcome === "failed" &&
    hasExactKeys(value, [
      "errorCode",
      "inputTokenCount",
      "outcome",
      "outputTokenCount",
      "providerResponseId",
      "usageMeasurementStatus",
    ]) &&
    typeof value.errorCode === "string" &&
    agentErrorCodeSet.has(value.errorCode)
  ) {
    return Object.freeze({
      ...metadata,
      errorCode: value.errorCode as StrategyAgentErrorCode,
      outcome: "failed",
    });
  }
  return Object.freeze({
    ...unknownMetadata,
    errorCode: "provider_unknown_failure" as const,
    outcome: "failed" as const,
  });
}

export function strategyAgentErrorIsRetryable(
  errorCode: StrategyAgentErrorCode,
): boolean {
  return errorCode !== "history_integrity_failed" &&
    strategyGenerationErrorCodes.includes(
      errorCode as (typeof strategyGenerationErrorCodes)[number],
    )
    ? strategyGenerationErrorIsRetryable(
        errorCode as (typeof strategyGenerationErrorCodes)[number],
      )
    : false;
}

function safeRunResult(
  jobId: string,
  outcome: RunStrategyAgentResult["outcome"],
  details: Partial<Omit<RunStrategyAgentResult, "jobId" | "outcome">> = {},
): RunStrategyAgentResult {
  return Object.freeze({
    assistantMessageId: details.assistantMessageId ?? null,
    assistantSequenceNumber: details.assistantSequenceNumber ?? null,
    jobId,
    outcome,
    proposalId: details.proposalId ?? null,
    proposalStatus: details.proposalStatus ?? null,
    sourceCount: details.sourceCount ?? 0,
  });
}

function historyManifest(input: ExactStrategyAgentInput) {
  return Object.freeze({
    conversationId: input.conversation.id,
    messageHistoryThroughSequenceNumber:
      input.conversation.messageHistoryThroughSequenceNumber,
    messages: input.conversation.messages,
    schemaVersion: 1 as const,
    strategyHistoryThroughVersionNumber:
      input.history.strategyHistoryThroughVersionNumber,
    strategyId: input.strategy.id,
    strategyVersions: input.history.strategyVersions,
  });
}

export type StrategyAgentBusinessDataEnvelope = Readonly<{
  asOfDate: ExactStrategyAgentInput["asOfDate"];
  company: ExactStrategyAgentInput["company"];
  companyBrain: ExactStrategyAgentInput["companyBrain"];
  conversation: ExactStrategyAgentInput["conversation"];
  history: Readonly<{
    manifestChecksum: string;
    strategyHistoryThroughVersionNumber: number;
    strategyVersions: readonly StrategyAgentHistoryVersionV1[];
  }>;
  role: ExactStrategyAgentInput["role"];
  roleBrain: ExactStrategyAgentInput["roleBrain"];
  schemaVersion: 1;
  strategy: ExactStrategyAgentInput["strategy"];
}>;

/** Project only the private business data covered by the lossless input bounds. */
export function strategyAgentBusinessDataEnvelope(
  input: ExactStrategyAgentInput,
): StrategyAgentBusinessDataEnvelope {
  return Object.freeze({
    asOfDate: input.asOfDate,
    company: input.company,
    companyBrain: input.companyBrain,
    conversation: input.conversation,
    history: {
      manifestChecksum: input.history.manifestChecksum,
      strategyHistoryThroughVersionNumber:
        input.history.strategyHistoryThroughVersionNumber,
      strategyVersions: input.history.strategyVersions,
    },
    role: input.role,
    roleBrain: input.roleBrain,
    schemaVersion: 1 as const,
    strategy: input.strategy,
  });
}

async function validateInput(
  input: ExactStrategyAgentInput,
): Promise<StrategyAgentErrorCode | null> {
  if (
    input.schemaVersion !== 1 ||
    !uuidPattern.test(input.company.id) ||
    !uuidPattern.test(input.role.id) ||
    !uuidPattern.test(input.strategy.id) ||
    !uuidPattern.test(input.strategy.versionId) ||
    !uuidPattern.test(input.conversation.id) ||
    !checksumPattern.test(input.strategy.contentChecksum) ||
    !checksumPattern.test(input.strategy.groundingChecksum) ||
    !checksumPattern.test(input.history.manifestChecksum) ||
    !Number.isSafeInteger(input.strategy.rootLockVersion) ||
    input.strategy.rootLockVersion < 0 ||
    !Number.isSafeInteger(input.strategy.versionNumber) ||
    input.strategy.versionNumber < 1 ||
    (input.strategy.mappingContractId !== strategyCrustdataMappingContractId &&
      input.strategy.mappingContractId !==
        strategyCrustdataMappingContractIdV2 &&
      input.strategy.mappingContractId !== strategyCrustdataMappingContractIdV3)
  ) {
    return "strategy_sources_invalid";
  }
  const history = normalizeStrategyAgentHistoryManifestV1(
    historyManifest(input),
  );
  if (
    !history.ok ||
    history.value.conversationId !== input.conversation.id ||
    history.value.strategyId !== input.strategy.id ||
    history.value.messageHistoryThroughSequenceNumber !==
      input.conversation.messageHistoryThroughSequenceNumber ||
    history.value.strategyHistoryThroughVersionNumber !==
      input.history.strategyHistoryThroughVersionNumber
  ) {
    return "history_integrity_failed";
  }
  const isV2 =
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV2;
  const isV3 =
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV3;
  const normalizedContent = isV3
    ? normalizeStrategyContentV3(input.strategy.content)
    : isV2
      ? normalizeStrategyContentV2(input.strategy.content)
      : normalizeStrategyContentV1(input.strategy.content);
  if (
    !normalizedContent.ok ||
    canonicalStrategyJson(input.strategy.content) !==
      canonicalStrategyJson(normalizedContent.value)
  ) {
    return "strategy_checksum_mismatch";
  }
  const normalizedGrounding = isV3
    ? normalizeStrategyGroundingManifestV3(
        input.strategy.grounding,
        normalizedContent.value as StrategyContentV3,
      )
    : isV2
      ? normalizeStrategyGroundingManifestV2(
          input.strategy.grounding,
          normalizedContent.value as StrategyContentV2,
        )
      : normalizeStrategyGroundingManifestV1(
          input.strategy.grounding,
          normalizedContent.value as StrategyContentV1,
        );
  if (
    !normalizedGrounding.ok ||
    canonicalStrategyJson(input.strategy.grounding) !==
      canonicalStrategyJson(normalizedGrounding.value)
  ) {
    return "strategy_checksum_mismatch";
  }
  const capabilityContext =
    input.capabilityContext === undefined
      ? null
      : parseStrategyCrustCapabilityContextV1(input.capabilityContext);
  const capabilityChecksum = input.capabilityContextChecksum;
  if (
    (isV2 ||
      isV3 ||
      input.capabilityContext !== undefined ||
      capabilityChecksum !== undefined) &&
    (capabilityContext === null ||
      typeof capabilityChecksum !== "string" ||
      !checksumPattern.test(capabilityChecksum) ||
      (await checksumStrategyCrustCapabilityContextV1(capabilityContext)) !==
        capabilityChecksum)
  ) {
    return "strategy_sources_invalid";
  }
  const historyChecksum = await checksumStrategyAgentHistoryV1(history.value);
  const contentChecksum = isV3
    ? await checksumStrategyContentV3(
        normalizedContent.value as StrategyContentV3,
        strategyCrustdataMappingContractIdV3,
      )
    : isV2
      ? await checksumStrategyContentV2(
          normalizedContent.value as StrategyContentV2,
          strategyCrustdataMappingContractIdV2,
        )
      : await checksumStrategyContentV1(
          normalizedContent.value as StrategyContentV1,
          strategyCrustdataMappingContractId,
        );
  const groundingChecksum = await checksumStrategyGroundingV1(
    normalizedGrounding.value,
  );
  if (historyChecksum !== input.history.manifestChecksum) {
    return "history_integrity_failed";
  }
  const measurement = measureStrategyAgentInput(
    strategyAgentBusinessDataEnvelope(input),
    {
      messageCount: input.conversation.messages.length,
      strategyVersionCount: input.history.strategyVersions.length,
    },
  );
  if (!measurement.withinBounds) {
    return "input_too_large";
  }
  if (
    measurement.canonicalCodePointCount !==
      input.history.canonicalCodePointCount ||
    measurement.canonicalUtf8ByteCount !== input.history.canonicalUtf8ByteCount
  ) {
    return "history_integrity_failed";
  }
  if (contentChecksum !== input.strategy.contentChecksum) {
    return "strategy_checksum_mismatch";
  }
  if (groundingChecksum !== input.strategy.groundingChecksum) {
    return "strategy_checksum_mismatch";
  }
  const lastVersion = history.value.strategyVersions.at(-1);
  const lastMessage = history.value.messages.at(-1);
  if (
    lastVersion?.id !== input.strategy.versionId ||
    lastVersion.versionNumber !== input.strategy.versionNumber ||
    lastVersion.contentChecksum !== input.strategy.contentChecksum ||
    lastVersion.groundingChecksum !== input.strategy.groundingChecksum ||
    lastMessage?.messageRole !== "member"
  ) {
    return "history_integrity_failed";
  }
  return null;
}

function sourceRefIdentity(source: StrategyAgentSourceRefV1): string {
  if (source.sourceKind === "strategy_item") {
    return `${source.claimKey}\u0000${source.sourceKind}\u0000${source.versionNumber}\u0000${source.block}\u0000${source.itemKey}`;
  }
  if (source.sourceKind === "member_message") {
    return `${source.claimKey}\u0000${source.sourceKind}\u0000${source.sequenceNumber}`;
  }
  return `${source.claimKey}\u0000${source.sourceKind}\u0000${source.sourceKey}`;
}

function sourceRefsAreExact(
  input: ExactStrategyAgentInput,
  sources: readonly StrategyAgentSourceRefV1[],
): boolean {
  if (new Set(sources.map(sourceRefIdentity)).size !== sources.length)
    return false;
  const roleKeys = new Set(input.roleBrain.items.map((item) => item.sourceKey));
  const companyKeys = new Set(
    input.companyBrain.items.map((item) => item.sourceKey),
  );
  return sources.every((source) => {
    if (source.sourceKind === "role_brain_item") {
      return (
        !uuidPattern.test(source.sourceKey) && roleKeys.has(source.sourceKey)
      );
    }
    if (source.sourceKind === "company_brain_item") {
      return (
        !uuidPattern.test(source.sourceKey) && companyKeys.has(source.sourceKey)
      );
    }
    if (source.sourceKind === "member_message") {
      return input.conversation.messages.some(
        (message) =>
          message.sequenceNumber === source.sequenceNumber &&
          message.messageRole === "member",
      );
    }
    const version = input.history.strategyVersions.find(
      (candidate) => candidate.versionNumber === source.versionNumber,
    );
    return (
      version?.sources.some(
        (candidate) =>
          candidate.block === source.block &&
          candidate.itemKey === source.itemKey,
      ) === true
    );
  });
}

function outputSourcesAreExact(
  input: ExactStrategyAgentInput,
  output:
    StrategyAgentOutcomeV1 | StrategyAgentOutcomeV2 | StrategyAgentOutcomeV3,
): boolean {
  return (
    sourceRefsAreExact(input, output.sources) &&
    (output.proposal === null ||
      sourceRefsAreExact(input, output.proposal.sources))
  );
}

async function persistFailure(
  store: StrategyAgentStore,
  claim: StrategyAgentClaim,
  claimToken: string,
  failure: StrategyAgentInvocationMetadata &
    Readonly<{ errorCode: StrategyAgentErrorCode }>,
): Promise<RunStrategyAgentResult> {
  const failed = await store.failStrategyAgentTurn({
    ...failure,
    aiRunId: claim.aiRunId,
    claimToken,
    jobId: claim.jobId,
    retryable: strategyAgentErrorIsRetryable(failure.errorCode),
  });
  if (failed.outcome === "claim_lost") {
    return safeRunResult(claim.jobId, "stale");
  }
  return safeRunResult(
    claim.jobId,
    failed.outcome === "retry_scheduled" ? "retryable_failure" : "failed",
  );
}

/** Execute one fenced Strategy-agent attempt without returning its private input. */
export async function runStrategyAgent(
  store: StrategyAgentStore,
  agent: StrategyAgent,
  command: Readonly<{
    claimToken: string;
    companyId: string;
    correlationId: string;
    jobId: string;
    outboxEventId: string;
    roleId: string;
    workflowRunId: string;
  }>,
): Promise<RunStrategyAgentResult> {
  if (
    !uuidPattern.test(command.claimToken) ||
    !uuidPattern.test(command.companyId) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.jobId) ||
    !uuidPattern.test(command.outboxEventId) ||
    !uuidPattern.test(command.roleId) ||
    command.workflowRunId.trim() !== command.workflowRunId ||
    command.workflowRunId.length < 1 ||
    command.workflowRunId.length > 255
  ) {
    return safeRunResult(command.jobId, "not_found");
  }
  const claimed = await store.claimStrategyAgentTurn({
    claimToken: command.claimToken,
    correlationId: command.correlationId,
    jobId: command.jobId,
    leaseSeconds: 120,
    outboxEventId: command.outboxEventId,
    workflowRunId: command.workflowRunId,
  });
  if (claimed.outcome === "replayed") {
    return safeRunResult(command.jobId, "completed", claimed);
  }
  if (claimed.outcome !== "claimed") {
    const mapped = {
      already_terminal: "already_terminal",
      busy: "busy",
      cancelled: "cancelled",
      not_found: "not_found",
      prompt_retired: "failed",
      stale_input: "stale",
    } as const;
    return safeRunResult(command.jobId, mapped[claimed.outcome], claimed);
  }
  const { claim } = claimed;
  const loaded = await store.loadStrategyAgentInput({
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (loaded.outcome === "history_integrity_failed") {
    return persistFailure(store, claim, command.claimToken, {
      ...unknownMetadata,
      errorCode: "history_integrity_failed",
    });
  }
  if (loaded.outcome === "input_invalid") {
    return persistFailure(store, claim, command.claimToken, {
      ...unknownMetadata,
      errorCode: "strategy_input_invalid",
    });
  }
  if (loaded.outcome !== "loaded") {
    return safeRunResult(
      command.jobId,
      loaded.outcome === "not_found" ? "not_found" : "stale",
    );
  }
  if (
    loaded.input.company.id !== command.companyId ||
    loaded.input.role.id !== command.roleId
  ) {
    return persistFailure(store, claim, command.claimToken, {
      ...unknownMetadata,
      errorCode: "strategy_sources_invalid",
    });
  }
  const inputError = await validateInput(loaded.input);
  if (inputError !== null) {
    return persistFailure(store, claim, command.claimToken, {
      ...unknownMetadata,
      errorCode: inputError,
    });
  }

  let response: StrategyAgentInvocationOutcome;
  try {
    response = await agent.respond(loaded.input);
  } catch {
    response = Object.freeze({
      ...unknownMetadata,
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
    });
  }
  response = normalizeAgentOutcome(response);
  if (response.outcome === "failed") {
    return persistFailure(store, claim, command.claimToken, response);
  }
  const parsed =
    loaded.input.strategy.mappingContractId ===
    strategyCrustdataMappingContractIdV3
      ? strategyAgentOutcomeV3Schema.safeParse(response.output)
      : loaded.input.strategy.mappingContractId ===
          strategyCrustdataMappingContractIdV2
        ? strategyAgentOutcomeV2Schema.safeParse(response.output)
        : strategyAgentOutcomeV1Schema.safeParse(response.output);
  if (!parsed.success) {
    return persistFailure(store, claim, command.claimToken, {
      ...response,
      errorCode: "strategy_output_invalid",
    });
  }
  const output = parsed.data;
  if (!outputSourcesAreExact(loaded.input, output)) {
    return persistFailure(store, claim, command.claimToken, {
      ...response,
      errorCode: "strategy_sources_invalid",
    });
  }
  // A proposed company-first route may name only companies the Company Brain states.
  const proposedFilters = output.proposal?.filters;
  if (
    proposedFilters !== undefined &&
    proposedFilters !== null &&
    proposedFilters.schemaVersion === 3 &&
    !strategyCompanyCohortIsGrounded(
      proposedFilters,
      loaded.input.companyBrain.items,
    )
  ) {
    return persistFailure(store, claim, command.claimToken, {
      ...response,
      errorCode: "strategy_sources_invalid",
    });
  }

  let proposalChecksum: string | null = null;
  let diffChecksum: string | null = null;
  if (output.proposal !== null) {
    const proposal = {
      changedBlocks: output.proposal.changedBlocks,
      criteria: output.proposal.criteria,
      filters: output.proposal.filters,
      schemaVersion: output.proposal.schemaVersion,
    };
    const evaluated =
      loaded.input.strategy.mappingContractId ===
      strategyCrustdataMappingContractIdV3
        ? evaluateStrategyProposalV3(
            loaded.input.strategy.content as StrategyContentV3,
            proposal,
          )
        : loaded.input.strategy.mappingContractId ===
            strategyCrustdataMappingContractIdV2
          ? evaluateStrategyProposalV2(
              loaded.input.strategy.content as StrategyContentV2,
              proposal,
            )
          : evaluateStrategyProposalV1(
              loaded.input.strategy.content as StrategyContentV1,
              proposal,
            );
    if (!evaluated.ok) {
      return persistFailure(store, claim, command.claimToken, {
        ...response,
        errorCode: "strategy_output_invalid",
      });
    }
    if (
      loaded.input.strategy.mappingContractId ===
        strategyCrustdataMappingContractIdV2 ||
      loaded.input.strategy.mappingContractId ===
        strategyCrustdataMappingContractIdV3
    ) {
      const executable = await compileAndValidateStrategyAfterState({
        asOfDateUtc: loaded.input.asOfDate,
        content: evaluated.value.proposedContent,
        filtersSchemaVersion:
          evaluated.value.proposedContent.filters.schemaVersion,
        mappingContractId: loaded.input.strategy.mappingContractId,
      });
      if (!executable.ok) {
        return persistFailure(store, claim, command.claimToken, {
          ...response,
          errorCode: "strategy_output_invalid",
        });
      }
    }
    // A proposed ranked query is grounded like a generated one. The Member's
    // own messages and the approved base queries also ground it.
    const baseFilters = loaded.input.strategy.content.filters;
    if (
      strategyRankedRoutesWithUngroundedQueries(
        evaluated.value.proposedContent.filters,
        [
          loaded.input.role.title,
          loaded.input.company.name,
          ...loaded.input.roleBrain.items.map((item) => item.text),
          ...loaded.input.companyBrain.items.map((item) => item.text),
          ...loaded.input.conversation.messages
            .filter((message) => message.messageRole === "member")
            .map((message) => message.content),
          ...(baseFilters.schemaVersion === 3
            ? (baseFilters.routes ?? []).flatMap((route) =>
                route.kind === "ranked" ? [route.query] : [],
              )
            : []),
        ],
      ).length > 0
    ) {
      return persistFailure(store, claim, command.claimToken, {
        ...response,
        errorCode: "strategy_sources_invalid",
      });
    }
    const readableDiff = Object.freeze({
      changedBlocks: output.proposal.changedBlocks,
      schemaVersion: 1 as const,
    });
    diffChecksum = await checksumStrategyProposalDiffV1(readableDiff);
    const memberMessage = loaded.input.conversation.messages.at(-1);
    if (memberMessage === undefined || memberMessage.messageRole !== "member") {
      return persistFailure(store, claim, command.claimToken, {
        ...response,
        errorCode: "history_integrity_failed",
      });
    }
    proposalChecksum = await checksumStrategyChangeProposalV1({
      baseContentChecksum: loaded.input.strategy.contentChecksum,
      baseGroundingChecksum: loaded.input.strategy.groundingChecksum,
      baseStrategyLockVersion: loaded.input.strategy.rootLockVersion,
      baseStrategyVersionId: loaded.input.strategy.versionId,
      changedBlocks: output.proposal.changedBlocks,
      criteria: output.proposal.criteria,
      diffChecksum,
      filters: output.proposal.filters,
      memberMessageId: memberMessage.id,
      requiresWarningAcknowledgement: output.kind === "pushback_warning",
      schemaVersion: 1,
      strategyId: loaded.input.strategy.id,
    });
  }

  const heartbeat = await store.heartbeatStrategyAgentTurn({
    claimToken: command.claimToken,
    jobId: command.jobId,
    leaseSeconds: 120,
  });
  if (heartbeat.outcome !== "extended") {
    return safeRunResult(command.jobId, "stale");
  }
  const completed = await store.completeStrategyAgentTurn({
    ...response,
    aiRunId: claim.aiRunId,
    claimToken: command.claimToken,
    diffChecksum,
    jobId: command.jobId,
    output,
    proposalChecksum,
  });
  if (completed.outcome === "created" || completed.outcome === "replayed") {
    return safeRunResult(command.jobId, "completed", completed);
  }
  if (
    completed.outcome === "claim_lost" ||
    completed.outcome === "not_processing" ||
    completed.outcome === "stale_input"
  ) {
    return safeRunResult(command.jobId, "stale");
  }
  if (
    completed.outcome === "requester_revoked" ||
    completed.outcome === "role_inactive"
  ) {
    return safeRunResult(command.jobId, "cancelled");
  }
  if (completed.outcome === "not_found") {
    return safeRunResult(command.jobId, "not_found");
  }
  return safeRunResult(command.jobId, "failed");
}
