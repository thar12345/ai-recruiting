import {
  sourcingStrategyAiInvocationIsReviewed,
  strategyProposalClaimLeaseSeconds,
  strategyProposalInvocationFitsClaim,
  type SourcingStrategyAiUsage,
} from "./sourcing-strategy-ai-policy.ts";
import { strategyFeedbackReviewProposalRoutesAreGrounded } from "./strategy-proposal-route-grounding.ts";
import {
  requestStrategyFeedbackReviewSchema,
  resolveStrategyFeedbackReviewSchema,
  strategyContentV2Schema,
  strategyContentV3Schema,
  strategyFeedbackReviewWorkspaceSchema,
  type RequestStrategyFeedbackReview,
  type ResolveStrategyFeedbackReview,
  type StrategyFeedbackReviewWorkspace,
} from "@provena/contracts";
import {
  validateStrategyFeedbackReviewProposal,
  type StrategyContentV2,
  type StrategyContentV3,
  type StrategyFeedbackReviewInput,
  type StrategyFeedbackReviewProviderOutput,
} from "@provena/domain";

export type StrategyFeedbackReviewActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type StrategyFeedbackReviewCommandResult =
  | Readonly<{
      inputCount?: number;
      outcome: "accepted" | "no_change" | "queued" | "rejected" | "replayed";
      outboxEventId?: string;
      proposalChecksum?: string;
      reviewId: string;
      strategyVersionId?: string;
    }>
  | Readonly<{
      outcome:
        | "conflict"
        | "forbidden"
        | "inactive"
        | "invalid_input"
        | "not_eligible"
        | "not_found"
        | "stale"
        | "unavailable";
    }>;

export interface StrategyFeedbackReviewCommandStore {
  readonly acceptStrategyFeedbackReview: (
    command: StrategyFeedbackReviewActor & ResolveStrategyFeedbackReview,
  ) => Promise<StrategyFeedbackReviewCommandResult>;
  readonly rejectStrategyFeedbackReview: (
    command: StrategyFeedbackReviewActor & ResolveStrategyFeedbackReview,
  ) => Promise<StrategyFeedbackReviewCommandResult>;
  readonly requestStrategyFeedbackReview: (
    command: StrategyFeedbackReviewActor & RequestStrategyFeedbackReview,
  ) => Promise<StrategyFeedbackReviewCommandResult>;
}

export interface StrategyFeedbackReviewReadStore {
  readonly loadStrategyFeedbackReview: (
    command: StrategyFeedbackReviewActor & Readonly<{ roleId: string }>,
  ) => Promise<
    | Readonly<{ outcome: "ready"; workspace: StrategyFeedbackReviewWorkspace }>
    | Readonly<{ outcome: "forbidden" | "not_found" | "unavailable" }>
  >;
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const actorValid = (actor: StrategyFeedbackReviewActor) =>
  uuid.test(actor.actorAuthUserId) && uuid.test(actor.actorMemberId);

const withoutActor = (command: StrategyFeedbackReviewActor & object) => {
  const payload: Record<string, unknown> = { ...command };
  delete payload.actorAuthUserId;
  delete payload.actorMemberId;
  return payload;
};

export const parseStrategyFeedbackReviewWorkspace = (value: unknown) => {
  const parsed = strategyFeedbackReviewWorkspaceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** Parse a review base on either executable Filters contract it may carry. */
export const parseStrategyFeedbackReviewContent = (
  value: unknown,
): StrategyContentV2 | StrategyContentV3 | null => {
  const v3 = strategyContentV3Schema.safeParse(value);
  if (v3.success) return v3.data;
  const v2 = strategyContentV2Schema.safeParse(value);
  return v2.success ? v2.data : null;
};

export async function loadStrategyFeedbackReview(
  store: StrategyFeedbackReviewReadStore,
  command: StrategyFeedbackReviewActor & Readonly<{ roleId: string }>,
) {
  if (!actorValid(command) || !uuid.test(command.roleId))
    return Object.freeze({ outcome: "unavailable" as const });
  try {
    const result = await store.loadStrategyFeedbackReview(command);
    if (result.outcome !== "ready") return result;
    const parsed = strategyFeedbackReviewWorkspaceSchema.safeParse(
      result.workspace,
    );
    return parsed.success
      ? Object.freeze({ outcome: "ready" as const, workspace: parsed.data })
      : Object.freeze({ outcome: "unavailable" as const });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

export async function requestStrategyFeedbackReview(
  store: StrategyFeedbackReviewCommandStore,
  command: StrategyFeedbackReviewActor & RequestStrategyFeedbackReview,
) {
  if (
    !actorValid(command) ||
    !requestStrategyFeedbackReviewSchema.safeParse(withoutActor(command))
      .success
  )
    return Object.freeze({ outcome: "invalid_input" as const });
  try {
    return await store.requestStrategyFeedbackReview(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

async function resolve(
  store: StrategyFeedbackReviewCommandStore,
  method: "acceptStrategyFeedbackReview" | "rejectStrategyFeedbackReview",
  command: StrategyFeedbackReviewActor & ResolveStrategyFeedbackReview,
) {
  if (
    !actorValid(command) ||
    !resolveStrategyFeedbackReviewSchema.safeParse(withoutActor(command))
      .success
  )
    return Object.freeze({ outcome: "invalid_input" as const });
  try {
    return await store[method](command);
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

export const acceptStrategyFeedbackReview = (
  store: StrategyFeedbackReviewCommandStore,
  command: StrategyFeedbackReviewActor & ResolveStrategyFeedbackReview,
) => resolve(store, "acceptStrategyFeedbackReview", command);

export const rejectStrategyFeedbackReview = (
  store: StrategyFeedbackReviewCommandStore,
  command: StrategyFeedbackReviewActor & ResolveStrategyFeedbackReview,
) => resolve(store, "rejectStrategyFeedbackReview", command);

export type StrategyFeedbackReviewAgentInput = Readonly<{
  baseContent: StrategyContentV2 | StrategyContentV3;
  completionRevisionId: string;
  feedbackInputs: readonly StrategyFeedbackReviewInput[];
  reviewId: string;
  roleId: string;
  sourcingRunId: string;
  strategyVersionId: string;
}>;

export type StrategyFeedbackReviewAgentOutcome =
  | Readonly<{
      output: StrategyFeedbackReviewProviderOutput;
      status: "succeeded";
      usage: SourcingStrategyAiUsage | null;
    }>
  | Readonly<{
      errorCode:
        | "configuration_unavailable"
        | "invalid_output"
        | "out_of_credit"
        | "provider_refusal"
        | "timeout"
        | "unknown_provider_failure";
      status: "failed";
      usage?: SourcingStrategyAiUsage | null;
    }>;

export interface StrategyFeedbackReviewAgent {
  readonly generate: (
    input: StrategyFeedbackReviewAgentInput,
    metadata: Readonly<{
      maximumOutputTokens: number;
      model: string;
      /** Canonical hash of the claimed prompt row's reviewed output schema. */
      promptSchemaHash: string;
      promptTemplate: string;
      timeoutMilliseconds: number;
    }>,
  ) => Promise<StrategyFeedbackReviewAgentOutcome>;
}

export type StrategyFeedbackReviewClaimResult =
  | Readonly<{
      claimToken: string;
      generation: number;
      input: StrategyFeedbackReviewAgentInput;
      /** Limits pinned by the AI run's immutable cost policy. */
      metadata: Readonly<{
        maximumOutputTokens: number;
        model: string;
        promptSchemaHash: string;
        promptTemplate: string;
        timeoutMilliseconds: number;
      }>;
      outcome: "claimed";
    }>
  | Readonly<{
      /** The review was claimed but its input failed the loader's validation. */
      claimToken: string;
      generation: number;
      outcome: "input_invalid";
    }>
  | Readonly<{
      outcome: "already_terminal" | "claim_busy" | "not_found" | "stale";
    }>;

export interface StrategyFeedbackReviewWorkerStore {
  readonly claimStrategyFeedbackReview: (
    input: Readonly<{
      claimToken: string;
      correlationId: string;
      leaseSeconds: number;
      outboxEventId: string;
      reviewId: string;
      workflowRunId: string;
    }>,
  ) => Promise<StrategyFeedbackReviewClaimResult>;
  readonly deadLetterStrategyFeedbackReview: (
    input: Readonly<{
      correlationId: string;
      outboxEventId: string;
      reviewId: string;
      workflowRunId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "claim_lost" | "finalized" | "not_eligible" | "replayed";
    }>
  >;
  readonly settleStrategyFeedbackReview: (
    input: Readonly<{
      claimToken: string;
      correlationId: string;
      errorCode: string | null;
      generation: number;
      output: StrategyFeedbackReviewProviderOutput | null;
      reviewId: string;
      usage: Readonly<{
        estimatedCostMilliUsd: number;
        inputTokens: number;
        outputTokens: number;
      }> | null;
    }>,
  ) => Promise<
    Readonly<{ outcome: "failed" | "no_change" | "proposed" | "stale" }>
  >;
}

export const unavailableStrategyFeedbackReviewAgent: StrategyFeedbackReviewAgent =
  Object.freeze({
    async generate() {
      return Object.freeze({
        errorCode: "configuration_unavailable" as const,
        status: "failed" as const,
      });
    },
  });

/** One sensitive step owns reload, provider call, validation and settlement. */
export async function generateStrategyFeedbackReview(
  ports: Readonly<{
    agent: StrategyFeedbackReviewAgent;
    store: StrategyFeedbackReviewWorkerStore;
  }>,
  command: Readonly<{
    correlationId: string;
    outboxEventId: string;
    reviewId: string;
    workflowRunId: string;
  }>,
  dependencies: Readonly<{ claimToken: () => string }>,
) {
  const claim = await ports.store.claimStrategyFeedbackReview({
    claimToken: dependencies.claimToken(),
    correlationId: command.correlationId,
    leaseSeconds: strategyProposalClaimLeaseSeconds,
    outboxEventId: command.outboxEventId,
    reviewId: command.reviewId,
    workflowRunId: command.workflowRunId,
  });
  if (claim.outcome === "input_invalid") {
    return ports.store.settleStrategyFeedbackReview({
      claimToken: claim.claimToken,
      correlationId: command.correlationId,
      errorCode: "input_invalid",
      generation: claim.generation,
      output: null,
      reviewId: command.reviewId,
      usage: null,
    });
  }
  if (claim.outcome !== "claimed") return claim;
  // A deadline the claim cannot outlive would let a result arrive after the
  // lease, so it fails closed before any provider call.
  if (
    !sourcingStrategyAiInvocationIsReviewed(claim.metadata) ||
    !strategyProposalInvocationFitsClaim(claim.metadata.timeoutMilliseconds)
  ) {
    return ports.store.settleStrategyFeedbackReview({
      claimToken: claim.claimToken,
      correlationId: command.correlationId,
      errorCode: "configuration_unavailable",
      generation: claim.generation,
      output: null,
      reviewId: command.reviewId,
      usage: null,
    });
  }
  const invocation = await ports.agent.generate(claim.input, claim.metadata);
  if (invocation.status === "failed") {
    return ports.store.settleStrategyFeedbackReview({
      claimToken: claim.claimToken,
      correlationId: command.correlationId,
      errorCode: invocation.errorCode,
      generation: claim.generation,
      output: null,
      reviewId: command.reviewId,
      usage: invocation.usage ?? null,
    });
  }
  const validation = validateStrategyFeedbackReviewProposal(
    claim.input,
    invocation.output,
  );
  // A ranked query or cohort company must stay grounded in the reviewed inputs.
  const accepted =
    validation.kind !== "invalid" &&
    strategyFeedbackReviewProposalRoutesAreGrounded(
      claim.input,
      validation.output.afterState,
    )
      ? validation
      : null;
  return ports.store.settleStrategyFeedbackReview({
    claimToken: claim.claimToken,
    correlationId: command.correlationId,
    errorCode: accepted === null ? "invalid_output" : null,
    generation: claim.generation,
    output: accepted === null ? null : accepted.output,
    reviewId: command.reviewId,
    usage: invocation.usage,
  });
}
