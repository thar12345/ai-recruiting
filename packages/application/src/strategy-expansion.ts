import {
  sourcingStrategyAiInvocationIsReviewed,
  strategyProposalClaimLeaseSeconds,
  strategyProposalInvocationFitsClaim,
  type SourcingStrategyAiUsage,
} from "./sourcing-strategy-ai-policy.ts";
import { strategyExpansionProposalRoutesAreGrounded } from "./strategy-proposal-route-grounding.ts";
import {
  confirmStrategyExpansionSchema,
  rejectStrategyExpansionSchema,
  requestStrategyExpansionSchema,
  strategyContentV2Schema,
  strategyContentV3Schema,
  strategyExpansionWorkspaceSchema,
  type ConfirmStrategyExpansion,
  type RejectStrategyExpansion,
  type RequestStrategyExpansion,
  type StrategyExpansionWorkspace,
} from "@provena/contracts";
import {
  validateStrategyExpansionProposal,
  type StrategyContentV2,
  type StrategyContentV3,
  type StrategyExpansionProviderOutput,
} from "@provena/domain";

export type StrategyExpansionActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type StrategyExpansionCommandResult =
  | Readonly<{
      outcome:
        | "confirmed"
        | "evidence_limited"
        | "no_change"
        | "queued"
        | "rejected"
        | "replayed";
      outboxEventId?: string;
      proposalId: string;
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

export interface StrategyExpansionCommandStore {
  readonly confirmStrategyExpansion: (
    command: StrategyExpansionActor & ConfirmStrategyExpansion,
  ) => Promise<StrategyExpansionCommandResult>;
  readonly rejectStrategyExpansion: (
    command: StrategyExpansionActor & RejectStrategyExpansion,
  ) => Promise<StrategyExpansionCommandResult>;
  readonly requestStrategyExpansion: (
    command: StrategyExpansionActor & RequestStrategyExpansion,
  ) => Promise<StrategyExpansionCommandResult>;
}

export interface StrategyExpansionReadStore {
  readonly loadStrategyExpansion: (
    command: StrategyExpansionActor & Readonly<{ roleId: string }>,
  ) => Promise<
    | Readonly<{
        outcome: "ready";
        workspace: StrategyExpansionWorkspace;
      }>
    | Readonly<{ outcome: "forbidden" | "not_found" | "unavailable" }>
  >;
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const actorValid = (actor: StrategyExpansionActor) =>
  uuid.test(actor.actorAuthUserId) && uuid.test(actor.actorMemberId);

const withoutActor = (command: StrategyExpansionActor & object) => {
  const payload: Record<string, unknown> = { ...command };
  delete payload.actorAuthUserId;
  delete payload.actorMemberId;
  return payload;
};

export const parseStrategyExpansionWorkspace = (value: unknown) => {
  const parsed = strategyExpansionWorkspaceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** Parse an expansion base on either executable Filters contract it may carry. */
export const parseStrategyExpansionContent = (
  value: unknown,
): StrategyContentV2 | StrategyContentV3 | null => {
  const v3 = strategyContentV3Schema.safeParse(value);
  if (v3.success) return v3.data;
  const v2 = strategyContentV2Schema.safeParse(value);
  return v2.success ? v2.data : null;
};

export async function loadStrategyExpansion(
  store: StrategyExpansionReadStore,
  command: StrategyExpansionActor & Readonly<{ roleId: string }>,
) {
  if (!actorValid(command) || !uuid.test(command.roleId))
    return Object.freeze({ outcome: "unavailable" as const });
  try {
    const result = await store.loadStrategyExpansion(command);
    if (result.outcome !== "ready") return result;
    const parsed = strategyExpansionWorkspaceSchema.safeParse(result.workspace);
    return parsed.success
      ? Object.freeze({ outcome: "ready" as const, workspace: parsed.data })
      : Object.freeze({ outcome: "unavailable" as const });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

export async function requestStrategyExpansion(
  store: StrategyExpansionCommandStore,
  command: StrategyExpansionActor & RequestStrategyExpansion,
): Promise<StrategyExpansionCommandResult> {
  const payload = withoutActor(command);
  if (
    !actorValid(command) ||
    !requestStrategyExpansionSchema.safeParse(payload).success
  )
    return Object.freeze({ outcome: "invalid_input" });
  try {
    return await store.requestStrategyExpansion(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
}

export async function confirmStrategyExpansion(
  store: StrategyExpansionCommandStore,
  command: StrategyExpansionActor & ConfirmStrategyExpansion,
): Promise<StrategyExpansionCommandResult> {
  const payload = withoutActor(command);
  if (
    !actorValid(command) ||
    !confirmStrategyExpansionSchema.safeParse(payload).success
  )
    return Object.freeze({ outcome: "invalid_input" });
  try {
    return await store.confirmStrategyExpansion(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
}

export async function rejectStrategyExpansion(
  store: StrategyExpansionCommandStore,
  command: StrategyExpansionActor & RejectStrategyExpansion,
): Promise<StrategyExpansionCommandResult> {
  const payload = withoutActor(command);
  if (
    !actorValid(command) ||
    !rejectStrategyExpansionSchema.safeParse(payload).success
  )
    return Object.freeze({ outcome: "invalid_input" });
  try {
    return await store.rejectStrategyExpansion(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
}

export type StrategyExpansionAggregateInput = Readonly<{
  eligibleCount: number;
  excludedDuplicateCount: number;
  excludedIdentityConflictCount: number;
  excludedRecentContactCount: number;
  excludedSuppressedCount: number;
  medianEvidenceCoverage: number;
  qualifiedCount: number;
  returnedCount: number;
  tier1Count: number;
  tier2Count: number;
  tier3Count: number;
}>;

export type StrategyExpansionAgentInput = Readonly<{
  aggregates: StrategyExpansionAggregateInput;
  baseContent: StrategyContentV2 | StrategyContentV3;
  companyBrain: unknown;
  completionRevisionId: string;
  countsChecksum: string;
  proposalId: string;
  roleBrain: unknown;
  roleId: string;
  strategyVersionId: string;
}>;

export type StrategyExpansionAgentOutcome =
  | Readonly<{
      output: StrategyExpansionProviderOutput;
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

export interface StrategyExpansionAgent {
  readonly generate: (
    input: StrategyExpansionAgentInput,
    metadata: Readonly<{
      maximumOutputTokens: number;
      model: string;
      /** Canonical hash of the claimed prompt row's reviewed output schema. */
      promptSchemaHash: string;
      promptTemplate: string;
      timeoutMilliseconds: number;
    }>,
  ) => Promise<StrategyExpansionAgentOutcome>;
}

export type StrategyExpansionClaimResult =
  | Readonly<{
      claimToken: string;
      generation: number;
      input: StrategyExpansionAgentInput;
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
      /** The proposal was claimed but its input failed the loader's validation. */
      claimToken: string;
      generation: number;
      outcome: "input_invalid";
    }>
  | Readonly<{
      outcome: "already_terminal" | "claim_busy" | "not_found" | "stale";
    }>;

export interface StrategyExpansionWorkerStore {
  readonly claimStrategyExpansion: (
    input: Readonly<{
      claimToken: string;
      correlationId: string;
      leaseSeconds: number;
      outboxEventId: string;
      proposalId: string;
      workflowRunId: string;
    }>,
  ) => Promise<StrategyExpansionClaimResult>;
  readonly deadLetterStrategyExpansion: (
    input: Readonly<{
      correlationId: string;
      outboxEventId: string;
      proposalId: string;
      workflowRunId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "claim_lost" | "finalized" | "not_eligible" | "replayed";
    }>
  >;
  readonly settleStrategyExpansion: (
    input: Readonly<{
      claimToken: string;
      correlationId: string;
      errorCode: string | null;
      generation: number;
      output: StrategyExpansionProviderOutput | null;
      proposalId: string;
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

export const unavailableStrategyExpansionAgent: StrategyExpansionAgent =
  Object.freeze({
    async generate() {
      return Object.freeze({
        errorCode: "configuration_unavailable" as const,
        status: "failed" as const,
      });
    },
  });

/** One claimed sensitive operation; only controlled status leaves the step. */
export async function generateStrategyExpansion(
  ports: Readonly<{
    agent: StrategyExpansionAgent;
    store: StrategyExpansionWorkerStore;
  }>,
  command: Readonly<{
    correlationId: string;
    outboxEventId: string;
    proposalId: string;
    workflowRunId: string;
  }>,
  dependencies: Readonly<{
    claimToken: () => string;
  }>,
) {
  const claim = await ports.store.claimStrategyExpansion({
    claimToken: dependencies.claimToken(),
    correlationId: command.correlationId,
    leaseSeconds: strategyProposalClaimLeaseSeconds,
    outboxEventId: command.outboxEventId,
    proposalId: command.proposalId,
    workflowRunId: command.workflowRunId,
  });
  if (claim.outcome === "input_invalid") {
    return ports.store.settleStrategyExpansion({
      claimToken: claim.claimToken,
      correlationId: command.correlationId,
      errorCode: "input_invalid",
      generation: claim.generation,
      output: null,
      proposalId: command.proposalId,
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
    return ports.store.settleStrategyExpansion({
      claimToken: claim.claimToken,
      correlationId: command.correlationId,
      errorCode: "configuration_unavailable",
      generation: claim.generation,
      output: null,
      proposalId: command.proposalId,
      usage: null,
    });
  }
  const invocation = await ports.agent.generate(claim.input, claim.metadata);
  if (invocation.status === "failed") {
    return ports.store.settleStrategyExpansion({
      claimToken: claim.claimToken,
      correlationId: command.correlationId,
      errorCode: invocation.errorCode,
      generation: claim.generation,
      output: null,
      proposalId: command.proposalId,
      usage: invocation.usage ?? null,
    });
  }
  const validation = validateStrategyExpansionProposal(
    claim.input,
    invocation.output,
  );
  // A ranked query or cohort company must be grounded like a generated one.
  const accepted =
    validation.kind !== "invalid" &&
    strategyExpansionProposalRoutesAreGrounded(
      claim.input,
      validation.output.afterState,
    )
      ? validation
      : null;
  return ports.store.settleStrategyExpansion({
    claimToken: claim.claimToken,
    correlationId: command.correlationId,
    errorCode: accepted === null ? "invalid_output" : null,
    generation: claim.generation,
    output: accepted === null ? null : accepted.output,
    proposalId: command.proposalId,
    usage: invocation.usage,
  });
}
