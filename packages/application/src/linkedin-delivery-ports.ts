import type { HeyReachCampaignStage } from "./heyreach-campaign-port.ts";
import type { LinkedInDeliveryOperation } from "./linkedin-delivery-ledger.ts";
import type { LinkedInControlSpecificationInputs } from "./linkedin-remote-controls.ts";

/**
 * Positive LinkedIn delivery contract. Nothing here grants sending: every
 * positive effect is re-fenced in the database at admission and again at the
 * possible-dispatch mark (authority, credential binding, budget, Toronto send
 * window, controls, incidents and a prepared stage). Facts
 * HeyReach has not proven are typed capabilities that default to unproven.
 */

/** Names the claimed provider effects in `app.provider_effects`. Renaming one
 * would orphan every claim already recorded under the old name. */
export const linkedInDeliveryImportProviderEffectName =
  "heyreach_linkedin_import";
export const linkedInDeliveryStartProviderEffectName =
  "heyreach_linkedin_start";

/** `app.linkedin_delivery_authorizations.effect_kinds`. Automated delivery
 * and manual replies are separate grants. `campaign_restart` exists so a grant
 * can name it, but no processor performs it until restart after Resume is
 * proven. */
export const linkedInDeliveryEffectKinds = Object.freeze([
  "invite_import",
  "invite_start",
  "message_import",
  "message_start",
  "campaign_restart",
  "manual_reply",
] as const);
export type LinkedInDeliveryEffectKind =
  (typeof linkedInDeliveryEffectKinds)[number];

/** `app.linkedin_delivery_capability_evidence.capabilities`: provider facts
 * that only operator-recorded proof can establish. Absent means unproven. */
export const linkedInDeliveryCapabilities = Object.freeze([
  "calendar_readback",
  "dispatch_point_of_no_return",
  "already_connected_readback",
  "acceptance_timestamp",
  "sequence_end_behaviour",
  "restart_after_resume",
  "rate_limits",
  "p10",
] as const);
export type LinkedInDeliveryCapability =
  (typeof linkedInDeliveryCapabilities)[number];
export type LinkedInDeliveryCapabilitySet = Readonly<
  Record<LinkedInDeliveryCapability, boolean>
>;
/** Every capability unproven: the only safe default. */
export const unprovenLinkedInDeliveryCapabilities: LinkedInDeliveryCapabilitySet =
  Object.freeze({
    calendar_readback: false,
    dispatch_point_of_no_return: false,
    already_connected_readback: false,
    acceptance_timestamp: false,
    sequence_end_behaviour: false,
    restart_after_resume: false,
    rate_limits: false,
    p10: false,
  });

/** Longest grant an operator may record. There is no non-expiring grant. */
export const linkedInDeliveryAuthorizationMaximumDays = 90;

/** Why admission or the dispatch mark refused. Provably unsent. */
export const linkedInDeliveryRefusalCodes = Object.freeze([
  "authority_missing",
  "authority_expired",
  "authority_revoked",
  "credential_mismatch",
  "scope_mismatch",
  "capability_unproven",
  "activation_disabled",
  "role_paused",
  "enrollment_stopped",
  "inbound_received",
  "person_suppressed",
  "contact_policy",
  "sender_unhealthy",
  "sender_incident_open",
  "stage_not_prepared",
  "possible_dispatch_elsewhere",
  "subject_unresolved",
  "provider_campaign_paused",
  "recipient_held",
  "activation_superseded",
] as const);
export type LinkedInDeliveryRefusalCode =
  (typeof linkedInDeliveryRefusalCodes)[number];

/** Why admission or the mark deferred. The slot returns to the queue with its
 * position kept; nothing was sent. */
export const linkedInDeliveryDeferralCodes = Object.freeze([
  "budget_exhausted",
  "outside_window",
  "provider_cooldown",
  /** A Start whose earlier attempts were all definitely not applied met a
   * refusing fence; it stays queued and the stage records the reason. */
  "fence_held",
] as const);
export type LinkedInDeliveryDeferralCode =
  (typeof linkedInDeliveryDeferralCodes)[number];

/** `app.linkedin_delivery_dispatches.state`. */
export const linkedInDeliveryDispatchStates = Object.freeze([
  "queued",
  "claimed",
  "dispatching",
  "acknowledged",
  "observed",
  "unknown",
  "refused",
  "operator_required",
] as const);
export type LinkedInDeliveryDispatchState =
  (typeof linkedInDeliveryDispatchStates)[number];

export type LinkedInDeliveryUnknownReason =
  | "mutation_unresolved"
  /** The worker held the possible-dispatch mark and its lease lapsed. */
  | "lease_lapsed";

export type LinkedInDeliveryOperatorReason =
  | "spec_unbuildable"
  | "provider_rejected"
  | "campaign_not_draft"
  | "campaign_settings_unverified";

/** Shared fence for every dispatch door after the claim. */
export type LinkedInDeliveryDispatchFence = Readonly<{
  dispatchId: string;
  claimToken: string;
  claimGeneration: number;
}>;

/**
 * Protected claim data. It stays inside the private worker step; step
 * results, events and logs carry only `dispatchId` and outcome codes. The
 * claim already holds a budget reservation that is spent even if the worker
 * crashes before HTTP.
 */
export type LinkedInDeliveryDispatchClaim = LinkedInDeliveryDispatchFence &
  Readonly<{
    operation: LinkedInDeliveryOperation;
    stage: HeyReachCampaignStage;
    stageId: string;
    companyId: string;
    roleId: string;
    physicalSenderId: string;
    workspaceId: string;
    providerConnectionId: string;
    providerAccountId: string;
    providerCampaignId: string;
    /** Ledger effect subject the claim door already ensured, together with
     * the stage participation for an import. */
    subjectId: string;
    /** Import only. */
    enrollmentId: string | null;
    /** Import only. Frozen enrollment values. */
    profileUrl: string | null;
    firstName: string | null;
    /** Import only. The person's current last name, which HeyReach requires. */
    lastName: string | null;
    /** Start only: participations with an acknowledged import and observed
     * membership. Empty for an import. */
    participationIds: readonly string[];
    specification: LinkedInControlSpecificationInputs;
  }>;

export type LinkedInDeliveryClaimResult =
  | Readonly<{
      outcome: "claimed";
      claims: readonly LinkedInDeliveryDispatchClaim[];
    }>
  | Readonly<{ outcome: "invalid_request" | "incomplete" }>;

export type LinkedInDeliveryAdmission =
  | Readonly<{ outcome: "admitted"; admissionId: string }>
  | Readonly<{ outcome: "refused"; code: LinkedInDeliveryRefusalCode }>
  | Readonly<{
      outcome: "deferred";
      code: LinkedInDeliveryDeferralCode;
      retryAt: string;
    }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

export type LinkedInDeliveryDispatchMark =
  | Readonly<{ outcome: "dispatching" }>
  | Readonly<{ outcome: "refused"; code: LinkedInDeliveryRefusalCode }>
  | Readonly<{
      outcome: "deferred";
      code: LinkedInDeliveryDeferralCode;
      retryAt: string;
    }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

export type LinkedInDeliveryLeadReadback = Readonly<{
  campaignLeadId: string;
  memberId: string;
  campaignStatus: "Pending" | "InSequence" | "Finished" | "Paused" | "Failed";
  connectionStatus: "None" | "ConnectionSent" | "ConnectionAccepted";
  messageStatus: "None" | "MessageSent" | "MessageReply";
}>;

/** One provider interaction outcome, recorded under the claim fence. */
export type LinkedInDeliveryDispatchResult =
  /** Before the mark only: nothing left Provena; the slot is released. */
  | Readonly<{ kind: "not_dispatched"; errorCode: string }>
  | Readonly<{
      kind: "acknowledged";
      importCounts: Readonly<{
        added: number;
        updated: number;
        failed: number;
      }> | null;
    }>
  | Readonly<{ kind: "unknown"; reason: LinkedInDeliveryUnknownReason }>
  /** Definite 429: not applied; the workspace gate cools down. */
  | Readonly<{ kind: "rate_limited" }>
  /** Definite, not applied, and safe to try again later. */
  | Readonly<{ kind: "retryable"; errorCode: string }>
  | Readonly<{
      kind: "operator_required";
      reason: LinkedInDeliveryOperatorReason;
    }>
  /** After an acknowledged import: the lead seen in the campaign. */
  | Readonly<{ kind: "membership"; lead: LinkedInDeliveryLeadReadback }>
  /** After an acknowledged import: the lead seen on the stage's own list,
   * which HeyReach enrolls at Start. Admits the Start; campaign membership is
   * observed after it. */
  | Readonly<{ kind: "list_membership" }>
  /** After an acknowledged start: the campaign status seen. */
  | Readonly<{
      kind: "campaign_readback";
      status: "DRAFT" | "SCHEDULED" | "IN_PROGRESS" | "PAUSED" | "FINISHED";
    }>;

export type LinkedInDeliveryRecordOutcome =
  | Readonly<{ outcome: "recorded"; state: LinkedInDeliveryDispatchState }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** Worker-only doors (`provena_worker`). Each runs in its own transaction and
 * none spans a provider request. */
export interface LinkedInDeliveryStorePort {
  /** Fair, per-physical-sender claim with a budget reservation per slot.
   * Refuses to claim outside the window, without current authority, or for a
   * Company whose grant is bound to another HeyReach key: a mismatch writes no
   * dispatch and reserves nothing. */
  claimLinkedInDeliverySlots(
    command: Readonly<{
      limit: number;
      claimToken: string;
      leaseSeconds: number;
      /** 64-char lowercase hex sha256 of the HeyReach key the worker will
       * use, with no prefix. */
      credentialSha256: string;
    }>,
  ): Promise<LinkedInDeliveryClaimResult>;
  /** Records the authority admission for the ledger subject. Locks the same
   * per-sender authority lock as revocation. */
  admitLinkedInDeliveryEffect(
    fence: LinkedInDeliveryDispatchFence,
    command: Readonly<{ subjectId: string }>,
  ): Promise<LinkedInDeliveryAdmission>;
  /** Reruns every fence, checks the credential binding, and durably records
   * possible dispatch on the ledger subject. HTTP may start only after this
   * commits. */
  markLinkedInDeliveryDispatching(
    fence: LinkedInDeliveryDispatchFence,
    command: Readonly<{
      subjectId: string;
      /** 64-char lowercase hex sha256 of the HeyReach key the worker will
       * use, with no prefix. */
      credentialSha256: string;
    }>,
  ): Promise<LinkedInDeliveryDispatchMark>;
  recordLinkedInDeliveryResult(
    fence: LinkedInDeliveryDispatchFence,
    result: LinkedInDeliveryDispatchResult,
  ): Promise<LinkedInDeliveryRecordOutcome>;
}

/** Protected readback work for an imported participation. */
export type LinkedInDeliveryObservationClaim = Readonly<{
  observationId: string;
  claimToken: string;
  claimGeneration: number;
  participationId: string;
  stage: HeyReachCampaignStage;
  stageId: string;
  workspaceId: string;
  providerAccountId: string;
  providerCampaignId: string;
  profileUrl: string;
  /** Null until membership was observed once. */
  memberId: string | null;
  specification: LinkedInControlSpecificationInputs;
}>;

export type LinkedInDeliveryObservationFence = Readonly<{
  observationId: string;
  claimToken: string;
  claimGeneration: number;
}>;

/** Every observation time is the database clock at settlement; provider
 * activity clocks are never sent or acceptance timestamps. */
export type LinkedInDeliveryObservationResult =
  | Readonly<{ kind: "observed"; lead: LinkedInDeliveryLeadReadback }>
  /** Missing from a bounded, provider-incomplete scan: never absence. */
  | Readonly<{ kind: "not_visible" }>
  | Readonly<{ kind: "read_unavailable"; errorCode: string }>
  | Readonly<{ kind: "scope_mismatch" }>;

export type LinkedInDeliveryObservationSettlement =
  | Readonly<{ outcome: "settled" }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

export interface LinkedInDeliveryObservationStorePort {
  claimLinkedInDeliveryObservations(
    command: Readonly<{
      limit: number;
      claimToken: string;
      leaseSeconds: number;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "claimed";
        claims: readonly LinkedInDeliveryObservationClaim[];
      }>
    | Readonly<{ outcome: "invalid_request" | "incomplete" }>
  >;
  settleLinkedInDeliveryObservation(
    fence: LinkedInDeliveryObservationFence,
    result: LinkedInDeliveryObservationResult,
  ): Promise<LinkedInDeliveryObservationSettlement>;
}

/** Operator-only commands (`provena_release_operator`). Shapes the operator
 * script validates before calling the database doors. */
export type LinkedInDeliveryCapabilityEvidenceCommand = Readonly<{
  providerConnectionId: string;
  workspaceId: string;
  credentialSha256: string;
  evidenceSha256: string;
  capabilities: readonly LinkedInDeliveryCapability[];
  validUntil: string;
  idempotencyKey: string;
}>;
export type LinkedInDeliveryAuthorizationCommand = Readonly<{
  workspaceId: string;
  physicalSenderId: string;
  companyId: string;
  /** Null grants every Role of the Company. */
  roleIds: readonly string[] | null;
  effectKinds: readonly LinkedInDeliveryEffectKind[];
  /** Required and non-empty exactly when `manual_reply` is granted. */
  memberIds: readonly string[];
  validFrom: string;
  validUntil: string;
  consentSha256: string;
  idempotencyKey: string;
}>;
export type LinkedInDeliveryRevocationCommand = Readonly<{
  authorizationId: string;
  reasonCode: string;
  idempotencyKey: string;
}>;
