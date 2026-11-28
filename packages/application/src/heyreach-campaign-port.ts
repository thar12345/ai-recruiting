import type { ProviderReconciliationOutcome } from "@provena/domain";
import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";

export type HeyReachCampaignStage = "invite" | "message";
export type HeyReachCampaignExclusions = Readonly<{
  excludeContactedFromOtherCampaigns: boolean;
  excludeHasOtherAccConversations: boolean;
  excludeContactedFromSenderInOtherCampaign: boolean;
  excludeFromLeadBlacklist: true;
  excludeFromCompanyBlacklist: true;
  excludeListId: string | null;
}>;
export type HeyReachDraftSpecification = Readonly<{
  workspaceId: string;
  name: string;
  listId: string;
  senderAccountId: string;
  stage: HeyReachCampaignStage;
  externalReference: string;
  /** Provider-serialized text from the reviewed rendering boundary. Passing
   * adapter validation alone does not establish delivered merge correctness. */
  providerText: string;
  exclusions: HeyReachCampaignExclusions;
}>;
export type HeyReachDraftInspection =
  | Readonly<{
      outcome: "matched";
      campaignId: string;
      scheduleVerification: "verified" | "unavailable";
    }>
  | Readonly<{
      outcome: "mismatch";
      reason:
        | "campaign_identity"
        | "campaign_not_empty"
        | "campaign_not_draft"
        | "sequence"
        | "settings"
        | "schedule";
    }>
  | Readonly<{ outcome: "unavailable"; errorCode: string }>;

/** Each mutation requires its own committed provider-effect intent and claim.
 * Accepted writes require exact readback before the caller advances preparation.
 * The adapter has no activation, enrollment or deletion operation. */
export interface HeyReachCampaignPort {
  findCreatedDraft(
    specification: HeyReachDraftSpecification,
    context: ProviderCallContext,
  ): Promise<ProviderReconciliationOutcome>;

  createEmptyList(
    input: Readonly<{ workspaceId: string; name: string }>,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome>;
  createDraft(
    specification: HeyReachDraftSpecification,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome>;
  writeSequence(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome>;
  writeSettings(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome>;
  writeSchedule(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome>;
  inspectDraft(
    input: Readonly<{
      campaignId: string;
      part?: "complete" | "sequence" | "settings" | "schedule";
      specification: HeyReachDraftSpecification;
    }>,
    context: ProviderCallContext,
  ): Promise<HeyReachDraftInspection>;
}
