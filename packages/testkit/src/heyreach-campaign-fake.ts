import type {
  HeyReachCampaignPort,
  HeyReachDraftInspection,
  HeyReachDraftSpecification,
  ProviderCallContext,
  ProviderCallOutcome,
} from "@provena/application";

/** Deterministic provider double. Failure outcomes are chosen explicitly so
 * retry/reconciliation tests cannot assume an uncertain effect was absent. */
import type { ProviderReconciliationOutcome } from "@provena/domain";

export class FakeHeyReachCampaigns implements HeyReachCampaignPort {
  readonly requests: Readonly<{
    operation: string;
    input: unknown;
    context: ProviderCallContext;
  }>[] = [];
  mutationResult: ProviderCallOutcome = {
    outcome: "rejected",
    errorCode: "fake_not_configured",
    kind: "permanent",
    retryable: false,
  };
  inspectionResult: HeyReachDraftInspection = {
    outcome: "unavailable",
    errorCode: "fake_not_configured",
  };
  reconciliationResult: ProviderReconciliationOutcome = {
    state: "indeterminate",
    reasonCode: "fake_reconciliation_unconfigured",
  };
  private async mutation(
    operation: string,
    input: unknown,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation, input, context });
    return this.mutationResult;
  }
  async findCreatedDraft(
    input: HeyReachDraftSpecification,
    context: ProviderCallContext,
  ): Promise<ProviderReconciliationOutcome> {
    this.requests.push({ operation: "findCreatedDraft", input, context });
    return this.reconciliationResult;
  }
  createEmptyList(
    input: Readonly<{ workspaceId: string; name: string }>,
    context: ProviderCallContext,
  ) {
    return this.mutation("createEmptyList", input, context);
  }
  createDraft(input: HeyReachDraftSpecification, context: ProviderCallContext) {
    return this.mutation("createDraft", input, context);
  }
  writeSequence(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ) {
    return this.mutation("writeSequence", input, context);
  }
  writeSettings(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ) {
    return this.mutation("writeSettings", input, context);
  }
  writeSchedule(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ) {
    return this.mutation("writeSchedule", input, context);
  }
  async inspectDraft(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation: "inspectDraft", input, context });
    return this.inspectionResult;
  }
}
