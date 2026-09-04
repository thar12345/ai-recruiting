export type StrategyAgentActionErrorCode =
  | "active"
  | "brain_schema_unavailable"
  | "company_brain_unavailable"
  | "conflict"
  | "inactive"
  | "input_too_large"
  | "invalid"
  | "invalid_content"
  | "not_found"
  | "not_retryable"
  | "prompt_unavailable"
  | "proposal_not_pending"
  | "rate_limited"
  | "retry_required"
  | "retry_exhausted"
  | "stale"
  | "strategy_missing"
  | "unavailable"
  | "unsupported_strategy"
  | "upstream_stale"
  | "warning_acknowledgement_required";

export type StrategyAgentActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      actionKey: string;
      kind:
        | "confirmed"
        | "proposal_no_change"
        | "proposal_stale"
        | "rejected"
        | "retried"
        | "submitted";
      status: "success";
    }>
  | Readonly<{
      code: StrategyAgentActionErrorCode;
      correlationId: string;
      status: "error";
    }>;

export const idleStrategyAgentActionState = Object.freeze({
  status: "idle",
} as const satisfies StrategyAgentActionState);

export type StrategyAgentOlderPageState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      correlationId: string;
      status: "error";
    }>
  | Readonly<{
      status: "success";
      page: StrategyAgentConversationPage;
      proposalActionKeys: StrategyAgentProposalActionKeys;
    }>;

export type StrategyAgentSourceView = Readonly<{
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

export type StrategyAgentProposalDiffView = Readonly<{
  after: string;
  before: string;
  block: "criteria" | "filters";
}>;

export type StrategyAgentProposalView = Readonly<{
  appliedStrategyVersionId: string | null;
  appliedStrategyVersionNumber: number | null;
  baseStrategyVersionId: string;
  baseStrategyVersionNumber: number;
  changedBlocks: readonly ("criteria" | "filters")[];
  checksum: string;
  derivedStale: boolean;
  diffs: readonly StrategyAgentProposalDiffView[];
  id: string;
  originatingMemberMessage: string;
  originatingMemberMessageId: string;
  persistedStatus: "confirmed" | "no_change" | "pending" | "rejected" | "stale";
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

export type StrategyAgentMessageView = Readonly<{
  assistantKind:
    | "grounded_explanation"
    | "out_of_scope_refusal"
    | "proposed_change"
    | "pushback_warning"
    | null;
  content: string;
  createdAt: Date;
  id: string;
  proposal: StrategyAgentProposalView | null;
  refusalHelp: Readonly<{ href: string | null }> | null;
  refusalTopic:
    | "candidate_or_sourcing_execution"
    | "feedback_corpus_analysis"
    | "outreach_or_messaging"
    | "pipeline_performance"
    | "rejection_diagnosis"
    | "unrelated"
    | null;
  role: "assistant" | "member";
  sequenceNumber: number;
  sources: readonly StrategyAgentSourceView[];
}>;

export type StrategyAgentConversationCursor = Readonly<{
  id: string;
  sequenceNumber: number;
}>;

export type StrategyAgentConversationPage = Readonly<{
  messages: readonly StrategyAgentMessageView[];
  olderCursor: StrategyAgentConversationCursor | null;
}>;

export type StrategyAgentTurnView = Readonly<{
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

export type StrategyAgentConversationView = StrategyAgentConversationPage &
  Readonly<{
    companyBrainVersionId: string | null;
    conversationId: string | null;
    currentStrategyContentChecksum: string | null;
    currentStrategyLockVersion: number | null;
    currentStrategyVersionId: string | null;
    currentStrategyVersionNumber: number | null;
    latestTurn: StrategyAgentTurnView | null;
    roleBrainVersionId: string | null;
    roleId: string;
    strategyId: string | null;
    submitEligible: boolean;
    unavailableReason:
      | "active_work"
      | "inactive"
      | "no_current_strategy"
      | "prompt_unavailable"
      | "retry_required"
      | "stale"
      | "unsupported_strategy"
      | null;
  }>;

export type StrategyAgentActionKeys = Readonly<{
  proposal: StrategyAgentProposalActionKeys;
  retry: string;
  submit: string;
}>;

export type StrategyAgentProposalActionKeys = Readonly<
  Record<string, Readonly<{ confirm: string; reject: string }>>
>;

export const idleStrategyAgentOlderPageState = Object.freeze({
  status: "idle",
} as const satisfies StrategyAgentOlderPageState);
