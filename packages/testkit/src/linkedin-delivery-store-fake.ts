import type {
  LinkedInDeliveryAdmission,
  LinkedInDeliveryDispatchClaim,
  LinkedInDeliveryDispatchFence,
  LinkedInDeliveryDispatchMark,
  LinkedInDeliveryDispatchResult,
  LinkedInDeliveryDispatchState,
  LinkedInDeliveryObservationClaim,
  LinkedInDeliveryObservationFence,
  LinkedInDeliveryObservationResult,
  LinkedInDeliveryObservationSettlement,
  LinkedInDeliveryObservationStorePort,
  LinkedInDeliveryRecordOutcome,
  LinkedInDeliveryStorePort,
} from "@provena/application";

/** Approximates the SQL state machine closely enough for processor tests; the
 * fenced transitions, budgets and authority are proven by pgTAP. */
function stateFor(
  result: LinkedInDeliveryDispatchResult,
): LinkedInDeliveryDispatchState {
  switch (result.kind) {
    case "not_dispatched":
    case "rate_limited":
    case "retryable":
      return "queued";
    case "acknowledged":
    case "list_membership":
    case "campaign_readback":
      return "acknowledged";
    case "membership":
      return "observed";
    case "unknown":
      return "unknown";
    case "operator_required":
      return "operator_required";
  }
}

type Call = Readonly<{
  operation: "claim" | "admit" | "mark" | "result";
  dispatchId: string | null;
  subjectId?: string;
  credentialSha256?: string;
  result?: LinkedInDeliveryDispatchResult;
}>;

export class FakeLinkedInDeliveryStore
  implements LinkedInDeliveryStorePort, LinkedInDeliveryObservationStorePort
{
  readonly calls: Call[] = [];
  claims: LinkedInDeliveryDispatchClaim[] = [];
  claimOutcome: "claimed" | "invalid_request" | "incomplete" = "claimed";
  /** Per-dispatch scripted answers; admitted/dispatching otherwise. */
  readonly admissions = new Map<string, LinkedInDeliveryAdmission>();
  readonly marks = new Map<string, LinkedInDeliveryDispatchMark>();
  lastClaimCommand: Readonly<{
    limit: number;
    claimToken: string;
    leaseSeconds: number;
    credentialSha256: string;
  }> | null = null;

  observationClaims: LinkedInDeliveryObservationClaim[] = [];
  readonly settlements: Readonly<{
    observationId: string;
    result: LinkedInDeliveryObservationResult;
  }>[] = [];

  async claimLinkedInDeliverySlots(
    command: Readonly<{
      limit: number;
      claimToken: string;
      leaseSeconds: number;
      credentialSha256: string;
    }>,
  ) {
    this.lastClaimCommand = command;
    this.calls.push({ operation: "claim", dispatchId: null });
    if (this.claimOutcome !== "claimed")
      return { outcome: this.claimOutcome } as const;
    return {
      outcome: "claimed" as const,
      claims: this.claims
        .slice(0, command.limit)
        .map((claim) => ({ ...claim, claimToken: command.claimToken })),
    };
  }
  async admitLinkedInDeliveryEffect(
    fence: LinkedInDeliveryDispatchFence,
    command: Readonly<{ subjectId: string }>,
  ): Promise<LinkedInDeliveryAdmission> {
    this.calls.push({
      operation: "admit",
      dispatchId: fence.dispatchId,
      subjectId: command.subjectId,
    });
    return (
      this.admissions.get(fence.dispatchId) ?? {
        outcome: "admitted",
        admissionId: "00000000-0000-4000-8000-0000000000ad",
      }
    );
  }
  async markLinkedInDeliveryDispatching(
    fence: LinkedInDeliveryDispatchFence,
    command: Readonly<{ subjectId: string; credentialSha256: string }>,
  ): Promise<LinkedInDeliveryDispatchMark> {
    this.calls.push({
      operation: "mark",
      dispatchId: fence.dispatchId,
      subjectId: command.subjectId,
      credentialSha256: command.credentialSha256,
    });
    return this.marks.get(fence.dispatchId) ?? { outcome: "dispatching" };
  }
  async recordLinkedInDeliveryResult(
    fence: LinkedInDeliveryDispatchFence,
    result: LinkedInDeliveryDispatchResult,
  ): Promise<LinkedInDeliveryRecordOutcome> {
    this.calls.push({
      operation: "result",
      dispatchId: fence.dispatchId,
      result,
    });
    return { outcome: "recorded", state: stateFor(result) };
  }

  async claimLinkedInDeliveryObservations(
    command: Readonly<{
      limit: number;
      claimToken: string;
      leaseSeconds: number;
    }>,
  ) {
    return {
      outcome: "claimed" as const,
      claims: this.observationClaims
        .slice(0, command.limit)
        .map((claim) => ({ ...claim, claimToken: command.claimToken })),
    };
  }
  async settleLinkedInDeliveryObservation(
    fence: LinkedInDeliveryObservationFence,
    result: LinkedInDeliveryObservationResult,
  ): Promise<LinkedInDeliveryObservationSettlement> {
    this.settlements.push({ observationId: fence.observationId, result });
    return { outcome: "settled" };
  }
}
