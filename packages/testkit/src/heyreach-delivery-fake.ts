import type {
  HeyReachDeliveryPort,
  HeyReachDeliveryTarget,
  HeyReachDeliveryLead,
  HeyReachDeliveryMutationResult,
  HeyReachCampaignObservation,
  HeyReachSequenceObservation,
  HeyReachListLeadObservation,
  HeyReachCampaignLeadPage,
  ProviderCallContext,
} from "@provena/application";

export class FakeHeyReachDelivery implements HeyReachDeliveryPort {
  readonly requests: Readonly<{
    operation: string;
    input: unknown;
    context: ProviderCallContext;
  }>[] = [];
  mutationResult: HeyReachDeliveryMutationResult = {
    outcome: "rejected",
    errorCode: "fake_not_configured",
    kind: "permanent",
    retryable: false,
  };
  campaignResult: HeyReachCampaignObservation = {
    outcome: "unavailable",
    errorCode: "configuration_unavailable",
  };
  sequenceResult: HeyReachSequenceObservation = {
    outcome: "unavailable",
    errorCode: "configuration_unavailable",
  };
  listLeadResult: HeyReachListLeadObservation = {
    outcome: "unavailable",
    errorCode: "configuration_unavailable",
  };
  campaignLeadPageResult: HeyReachCampaignLeadPage = {
    outcome: "unavailable",
    errorCode: "configuration_unavailable",
  };
  private async mutation(
    operation: string,
    input: unknown,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation, input, context });
    return this.mutationResult;
  }
  addLead(input: HeyReachDeliveryLead, context: ProviderCallContext) {
    return this.mutation("addLead", input, context);
  }
  startCampaign(input: HeyReachDeliveryTarget, context: ProviderCallContext) {
    return this.mutation("startCampaign", input, context);
  }
  pauseCampaign(input: HeyReachDeliveryTarget, context: ProviderCallContext) {
    return this.mutation("pauseCampaign", input, context);
  }
  stopLead(
    input: HeyReachDeliveryTarget &
      Readonly<{ profileUrl: string; memberId: string }>,
    context: ProviderCallContext,
  ) {
    return this.mutation("stopLead", input, context);
  }
  async readCampaign(
    input: HeyReachDeliveryTarget,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation: "readCampaign", input, context });
    return this.campaignResult;
  }
  async readSequence(
    input: HeyReachDeliveryTarget,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation: "readSequence", input, context });
    return this.sequenceResult;
  }
  async readListLead(
    input: HeyReachDeliveryLead,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation: "readListLead", input, context });
    return this.listLeadResult;
  }
  async readCampaignLeadPage(
    input: HeyReachDeliveryTarget &
      Readonly<{ profileUrl: string; offset: number; limit: number }>,
    context: ProviderCallContext,
  ) {
    this.requests.push({ operation: "readCampaignLeadPage", input, context });
    return this.campaignLeadPageResult;
  }
}
