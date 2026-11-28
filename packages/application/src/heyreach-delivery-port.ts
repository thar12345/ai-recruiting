import type { HeyReachDraftSpecification } from "./heyreach-campaign-port.ts";
import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";

export type HeyReachDeliveryTarget = Readonly<{
  campaignId: string;
  specification: HeyReachDraftSpecification;
}>;
export type HeyReachDeliveryLead = HeyReachDeliveryTarget &
  Readonly<{
    profileUrl: string;
    /** Frozen enrollment value. Empty is allowed only when copy does not use it. */
    firstName: string;
    /** Required: HeyReach answers 0/0/0 and skips a lead without one. */
    lastName: string;
  }>;
export type HeyReachDeliveryFailure =
  | "configuration_unavailable"
  | "invalid_request"
  | "deadline_expired"
  | "unauthorized"
  | "rate_limited"
  | "not_found"
  | "http_rejected"
  | "response_invalid"
  | "response_too_large"
  | "scope_mismatch"
  | "pagination_inconsistent"
  | "read_failed";
export type HeyReachDeliveryUnavailable = Readonly<{
  outcome: "unavailable";
  errorCode: HeyReachDeliveryFailure;
}>;
export type HeyReachDeliveryMutationResult =
  | Exclude<ProviderCallOutcome, { outcome: "accepted" }>
  | Readonly<{
      outcome: "acknowledged";
      campaignId: string;
      importCounts: Readonly<{
        added: number;
        updated: number;
        failed: number;
      }> | null;
      contactProof: false;
      cancellationProof: false;
    }>;
export type HeyReachCampaignState =
  "DRAFT" | "SCHEDULED" | "IN_PROGRESS" | "PAUSED" | "FINISHED";
export type HeyReachCampaignObservation =
  | HeyReachDeliveryUnavailable
  | Readonly<{
      outcome: "observed";
      campaignId: string;
      status: HeyReachCampaignState;
      settingsVerification: "matched" | "mismatch" | "unavailable";
      scheduleVerification: "matched" | "mismatch" | "unavailable";
      contactProof: false;
      cancellationProof: false;
    }>;
export type HeyReachSequenceObservation =
  | HeyReachDeliveryUnavailable
  | Readonly<{
      outcome: "observed";
      campaignId: string;
      sequenceVerification: "matched" | "mismatch";
    }>;
export type HeyReachCampaignLeadFact = Readonly<{
  campaignLeadId: string;
  memberId: string;
  senderAccountId: string;
  profileUrl: string;
  campaignStatus: "Pending" | "InSequence" | "Finished" | "Paused" | "Failed";
  connectionStatus: "None" | "ConnectionSent" | "ConnectionAccepted";
  messageStatus: "None" | "MessageSent" | "MessageReply";
  /** Generic provider activity clock, never a sent or acceptance timestamp. */
  lastActionAt: string | null;
}>;
export type HeyReachCampaignLeadPage =
  | HeyReachDeliveryUnavailable
  | Readonly<{
      outcome: "observed";
      matches: readonly HeyReachCampaignLeadFact[];
      reportedTotalCount: number;
      nextOffset: number | null;
      absenceProof: false;
      pendingCoverage: "incomplete_by_provider_contract";
    }>;
export type HeyReachListLeadObservation =
  | HeyReachDeliveryUnavailable
  | Readonly<{
      outcome: "observed";
      matchingLeads: 0 | 1;
      firstNameVerification: "matched" | "mismatch" | "unavailable";
      absenceProof: false;
    }>;

/** Each method performs at most one HTTP request. Callers must durably admit
 * every read and separately fence each mutation. This port grants no dispatch
 * authority: current scope/configuration, approval, calendar, capacity, pending
 * invitations, reply readiness and stop protections belong to the application.
 * Receipts and provider statuses never establish sent/accepted timestamps or
 * cancellation of in-flight work. Missing rows never establish non-dispatch.
 * Commands and rich read facts stay inside the private worker step; events,
 * logs and step results contain only identifiers, codes and aggregate counts.
 */
export interface HeyReachDeliveryPort {
  addLead(
    input: HeyReachDeliveryLead,
    context: ProviderCallContext,
  ): Promise<HeyReachDeliveryMutationResult>;
  startCampaign(
    input: HeyReachDeliveryTarget,
    context: ProviderCallContext,
  ): Promise<HeyReachDeliveryMutationResult>;
  pauseCampaign(
    input: HeyReachDeliveryTarget,
    context: ProviderCallContext,
  ): Promise<HeyReachDeliveryMutationResult>;
  stopLead(
    input: HeyReachDeliveryTarget &
      Readonly<{ profileUrl: string; memberId: string }>,
    context: ProviderCallContext,
  ): Promise<HeyReachDeliveryMutationResult>;
  readCampaign(
    input: HeyReachDeliveryTarget,
    context: ProviderCallContext,
  ): Promise<HeyReachCampaignObservation>;
  readSequence(
    input: HeyReachDeliveryTarget,
    context: ProviderCallContext,
  ): Promise<HeyReachSequenceObservation>;
  readListLead(
    input: HeyReachDeliveryLead,
    context: ProviderCallContext,
  ): Promise<HeyReachListLeadObservation>;
  readCampaignLeadPage(
    input: HeyReachDeliveryTarget &
      Readonly<{ profileUrl: string; offset: number; limit: number }>,
    context: ProviderCallContext,
  ): Promise<HeyReachCampaignLeadPage>;
}
