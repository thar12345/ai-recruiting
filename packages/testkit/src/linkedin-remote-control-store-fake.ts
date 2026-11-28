import type {
  LinkedInControlExecutionClaim,
  LinkedInControlExecutionResult,
  LinkedInControlExecutionState,
  LinkedInControlFencedOutcome,
  LinkedInControlSpecificationInputs,
  LinkedInControlSpecificationPort,
  LinkedInControlDraftPort,
  LinkedInRemoteControlStorePort,
} from "@provena/application";

type Fence = Readonly<{
  executionId: string;
  claimToken: string;
  claimGeneration: number;
}>;

/** Approximates the SQL state machine closely enough for processor tests; the
 * fenced transitions themselves are proven by pgTAP. */
function stateFor(
  result: LinkedInControlExecutionResult,
): LinkedInControlExecutionState {
  if (result.kind === "acknowledged") return "acknowledged";
  if (result.kind === "unknown") return "unknown";
  if (result.kind === "retryable") return "requested";
  if (result.kind === "operator_required") return "operator_required";
  if (result.campaignStatus === "PAUSED" || result.leadStatus === "Paused")
    return "observed_paused";
  if (
    result.campaignStatus === "IN_PROGRESS" ||
    result.campaignStatus === "SCHEDULED" ||
    result.leadStatus === "InSequence" ||
    result.leadStatus === "Pending"
  )
    return "observed_contradiction";
  return "observed_inactive";
}

export class FakeLinkedInRemoteControlStore
  implements
    LinkedInRemoteControlStorePort,
    LinkedInControlSpecificationPort,
    LinkedInControlDraftPort
{
  readonly calls: Readonly<{
    operation: "claim" | "specification" | "draft" | "dispatching" | "result";
    executionId: string | null;
    result?: LinkedInControlExecutionResult;
  }>[] = [];
  claims: LinkedInControlExecutionClaim[] = [];
  claimOutcome: "claimed" | "invalid_request" | "incomplete" = "claimed";
  specifications = new Map<string, LinkedInControlSpecificationInputs>();
  /** Execution ids whose fence is lost at the named door. */
  readonly staleAt = new Map<string, "specification" | "dispatching">();
  lastClaimCommand: Readonly<{
    limit: number;
    claimToken: string;
    leaseSeconds: number;
  }> | null = null;

  async claimLinkedInControlExecutions(
    command: Readonly<{
      limit: number;
      claimToken: string;
      leaseSeconds: number;
    }>,
  ) {
    this.lastClaimCommand = command;
    this.calls.push({ operation: "claim", executionId: null });
    if (this.claimOutcome !== "claimed")
      return { outcome: this.claimOutcome } as const;
    return {
      outcome: "claimed" as const,
      claims: this.claims
        .slice(0, command.limit)
        .map((claim) => ({ ...claim, claimToken: command.claimToken })),
    };
  }
  async loadLinkedInControlSpecification(fence: Fence) {
    this.calls.push({
      operation: "specification",
      executionId: fence.executionId,
    });
    if (this.staleAt.get(fence.executionId) === "specification")
      return { outcome: "stale" as const };
    const inputs = this.specifications.get(fence.executionId);
    return inputs === undefined
      ? { outcome: "not_found" as const }
      : { outcome: "loaded" as const, inputs };
  }
  /** Answers `start_possible` for these executions instead of recording. */
  readonly startPossible = new Set<string>();
  async recordLinkedInControlDraftInactive(
    fence: Fence,
  ): Promise<
    LinkedInControlFencedOutcome | Readonly<{ outcome: "start_possible" }>
  > {
    this.calls.push({ operation: "draft", executionId: fence.executionId });
    if (this.startPossible.has(fence.executionId))
      return { outcome: "start_possible" };
    return { outcome: "recorded", state: "observed_inactive" };
  }
  async markLinkedInControlDispatching(
    fence: Fence,
  ): Promise<LinkedInControlFencedOutcome> {
    this.calls.push({
      operation: "dispatching",
      executionId: fence.executionId,
    });
    if (this.staleAt.get(fence.executionId) === "dispatching")
      return { outcome: "stale" };
    return { outcome: "recorded", state: "dispatching" };
  }
  async recordLinkedInControlResult(
    fence: Fence,
    result: LinkedInControlExecutionResult,
  ): Promise<LinkedInControlFencedOutcome> {
    this.calls.push({
      operation: "result",
      executionId: fence.executionId,
      result,
    });
    return { outcome: "recorded", state: stateFor(result) };
  }
}
