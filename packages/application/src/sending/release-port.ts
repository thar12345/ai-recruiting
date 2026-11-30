import type { SendingReleaseOpeningState } from "@provena/domain";
import type { ProviderErrorKind } from "../outreach-ports.ts";
import type { SendingReleaseEffectAdmissionPort } from "../sending-release-effect-admission.ts";

/**
 * The durable surface the release worker needs, defined here because
 * application code owns ports and the database package implements them.
 *
 * PROVENANCE. The commands below whose names match protected functions are
 * derived from the checked migrations, not from a target document:
 *
 * - `supabase/migrations/20260908030000_sequence_release.sql`
 *   gives `release_members`, `settle_pending_enrollments`,
 *   `list_unfinished_release_batches`, `load_release_batch_payload`,
 *   `list_releasable_members`, `recheck_release_before_send` and
 *   `load_release_opening`.
 * - `20260908060000_release_worker_recovery.sql` adds SND-09 keyset discovery,
 *   the pre-dispatch recovery and dispatch-marker fences, the connection-aware
 *   final recheck, and projection of the database-authored request hash.
 * - `20260908061000_release_worker_settlement.sql` adds atomic control/member
 *   settlement and terminal provider-failure admission.
 *
 *   `load_release_batch_payload.desired_generation` is read live from the
 *   provider campaign rather than frozen at release, which is what lets a
 *   control be minted at the generation in force when it is pushed. It was
 *   part of the checked payload contract.
 *
 *   Earlier pins: `877919a4…cd4` predates four of these functions,
 *   `685a13b1…c68` predates one comment, `b5de35ca…b98` predates
 *   `load_release_opening`, and `25afcab6…bb0` predates the capacity
 *   semantics being recorded on the functions. Every diff between them was
 *   checked rather than assumed; none moved a signature this file names.
 * - `supabase/migrations/20260908020000_provider_campaigns_and_launch_intents.sql`
 *   gives the ordered control lane; later checked migrations add
 *   `private.request_provider_campaign_day_authorization`.
 *
 * If a
 * signature here and the migration disagree, the migration is right and this
 * file is stale.
 *
 * `loadReleaseOpening` is the one member with no single protected function
 * behind it: `list_releasable_members` supplies its candidates, while the day,
 * generation and capacity operands come from the provider campaign and ledger
 * rows. The adapter assembles it; nothing here re-derives a policy in TypeScript
 * that SQL already owns.
 */

export type ReleaseMembersOutcome =
  | "released"
  | "replayed"
  | "nothing_released"
  | "invalid_request"
  | "not_found"
  | "role_not_found"
  | "role_brain_not_approved"
  | "campaign_not_live"
  | "client_review_required"
  | "copy_not_serialized"
  | "mailbox_not_releasable"
  | "day_not_authorized"
  | "day_evidence_incomplete"
  | "outside_window"
  | "no_capacity"
  | "request_conflict"
  | "send_check_unavailable";

export type SendingReleaseMembersResult = Readonly<{
  outcome: ReleaseMembersOutcome;
  /** Present for `released` and `replayed` only. The subject of the effect. */
  batchId: string | null;
  releasedCount: number;
  ledgerDay: string | null;
}>;

export type SendingReleaseMembersCommand = Readonly<{
  sendingInboxId: string;
  providerCampaignId: string;
  candidateMemberIds: readonly string[];
  runId: string;
  /** With `runId` and the mailbox, the replay key. A repeat is the same
   * release and spends no new capacity. */
  slotKey: string;
  correlationId: string;
}>;

/** Frozen at release because the contact row, the person's name and the
 * membership all stay editable, and the batch must be pushed and settled with
 * the inputs it was decided on. */
export type FrozenReleaseMember = Readonly<{
  sequenceEnrollmentId: string;
  campaignMembershipId: string;
  normalizedEmail: string;
  frozenFirstName: string | null;
  frozenLastName: string | null;
  outcome:
    "not_observed" | "accepted" | "definitely_refused" | "not_dispatched";
}>;

export type FrozenReleaseBatch = Readonly<{
  batchId: string;
  /** Exact canonical request identity authored by the release transaction. */
  requestHash: string;
  providerCampaignId: string;
  /** The provider's own campaign identifier. Absent means the campaign was
   * never created there, which is a reason to refuse rather than to guess. */
  providerCampaignExternalId: string | null;
  providerConnectionId: string;
  sendingInboxId: string;
  ledgerDay: string;
  state:
    | "prepared"
    | "running"
    | "ambiguous"
    | "partially_settled"
    | "settled"
    | "failed";
  /** The generation in force on the provider campaign, read live per batch
   * rather than frozen: a control minted for a superseded generation must be
   * refused, which cannot be decided from a value frozen at release. */
  desiredGeneration: number;
  /** Every frozen member, settled or not. The caller filters; a read that
   * silently omitted the settled half would hide a partial settlement. */
  members: readonly FrozenReleaseMember[];
}>;

/** Identifiers and counts only, for the discovery scan. */
export type OpenReleaseBatch = Readonly<{
  batchId: string;
  providerCampaignId: string;
  sendingInboxId: string;
  state: "prepared" | "running" | "ambiguous" | "partially_settled";
  unsettledCount: number;
  scanCursor?: ReleaseScanCursor;
}>;

export type ReleaseScanCursor = Readonly<{
  observedAt: string | null;
  id: string;
}>;

/**
 * The facts one opening on one mailbox is planned from.
 *
 * `openingState` is the database's verdict, from the same closed set the
 * release command refuses with, so the worker never reports a reason the
 * command would not have given.
 */
export type ReleaseOpening = Readonly<{
  providerCampaignId: string;
  sendingInboxId: string;
  outstandingFollowUps: number;
  queuedEligible: number;
  /** Null on a day the ledger has not measured, and never collapsed to zero:
   * "no room left" and "we cannot prove what has been sent" are different
   * facts, and a null always arrives with `day_evidence_incomplete`. */
  remainingCapacity: number | null;
  currentLedgerDay: string | null;
  dayAuthorized: boolean;
  openingState: SendingReleaseOpeningState;
  /** The members `release_members` may consider, already scoped to this
   * mailbox's campaign. It rechecks every one of them under its own locks. */
  candidateMemberIds: readonly string[];
}>;

/**
 * The fresh pre-HTTP recheck. `claim_provider_campaign_control` establishes lane
 * order, generation and the effect fence, and deliberately nothing else: it
 * cannot see a suppression committed since release, a mailbox halted since
 * release, or a day whose window closed while the claim was being taken.
 */
export type ReleaseSafetyReason =
  | "clear"
  | "invalid_request"
  | "batch_not_found"
  | "batch_terminal"
  | "nothing_unsettled"
  | "role_not_found"
  | "campaign_not_live"
  | "mailbox_not_releasable"
  | "day_not_authorized"
  | "outside_window"
  | "suppression_found"
  | "prior_role_contact"
  | "concurrent_outreach"
  | "outcome_uncertain"
  | "connection_unavailable"
  | "unavailable";

/**
 * A scalar reason, matching `private.recheck_release_before_send`. It names
 * *that* a suppression overtook the batch, deliberately not *which* members:
 * identifying them is not needed to refuse, and stopping an already-added lead
 * is not this worker's to do — `lead_stop` pairs with the
 * `enrollment_control_transition` subject in the ordered lane, which SND-10
 * owns. Cancellation found here is retained as an unresolved liability and
 * reported; it is never resolved by a stop issued outside the lane.
 */
export type ReleaseSafetyCheck = Readonly<{ reason: ReleaseSafetyReason }>;

export type EnqueueLeadsAddResult = Readonly<{
  outcome: "enqueued" | "replayed" | "fingerprint_conflict" | "not_found";
  controlOrdinal: number | null;
}>;

export type LeadsAddClaim =
  | Readonly<{
      outcome: "claimed";
      /** `perform` only when the fenced effect claim was fresh. A taken-over,
       * completed or permanently failed effect claims in `reconcile`, because
       * the provider may already have acted. */
      mode: "perform" | "reconcile";
      ownerToken: string;
      ownerGeneration: number;
      effectToken: string;
      effectGeneration: number;
      expiresAt: string;
    }>
  | Readonly<{
      outcome: "completed";
      resolution: LeadsAddResolution;
    }>
  | Readonly<{
      outcome:
        | "missing"
        | "stale"
        | "in_flight"
        | "predecessor_unresolved"
        | "fingerprint_conflict"
        | "unavailable";
    }>;

/**
 * `not_dispatched` asserts the request provably never left. Nothing may claim it
 * from a transport error, and settling it fails the fenced effect permanently:
 * because the effect key is derived from the batch UUID, that batch can never be
 * pushed again. Its dedicated terminal settlement fails the batch while
 * retaining the current ledger-day debit. A caller that cannot prove
 * non-dispatch must settle `ambiguous` instead.
 */
export type LeadsAddResolution =
  | "confirmed"
  | "absent"
  | "rejected_retryable"
  | "rejected_permanently"
  | "ambiguous"
  | "not_dispatched";

export type LeadsAddReason =
  | "readback"
  | "definite_rejection"
  | "provider_unknown"
  | "readback_unknown"
  | "readback_mismatch"
  | "not_dispatched";

export type SettleLeadsAddCommand = Readonly<{
  requestId: string;
  ownerToken: string;
  ownerGeneration: number;
  effectToken: string;
  effectGeneration: number;
  resolution: LeadsAddResolution;
  reason: LeadsAddReason;
  externalId: string | null;
}>;

export type SettleLeadsAddResult = Readonly<{
  outcome: "settled" | "stale" | "missing" | "unavailable";
  /** A confirmed mutation for a generation the owner has moved past is retained
   * as evidence, never projected as current state. */
  projection: "current" | "evidence_only" | null;
}>;

export type RetryLeadsAddResult = Readonly<{
  outcome: "released" | "stale" | "missing" | "unavailable";
}>;

export type RecoverPreDispatchResult = Readonly<{
  outcome: "recovered" | "not_recoverable" | "stale" | "missing";
}>;

export type MarkLeadsAddDispatchedResult = Readonly<{
  outcome: "marked" | "already_marked" | "stale";
}>;

export type SettleTerminalLeadsAddResult = Readonly<{
  outcome: "settled" | "stale" | "missing";
}>;

/** Per-item evidence. `definitely_refused` is accepted only alongside
 * `per_item_response`; absence from a listing, however complete, is
 * `not_observed` and never a refusal. */
export type PendingEnrollmentItem = Readonly<{
  sequenceEnrollmentId: string;
  outcome: "accepted" | "definitely_refused" | "not_observed";
  providerLeadId: string | null;
  connectionId: string | null;
  providerCampaignId: string | null;
  sendingInboxId: string | null;
  normalizedEmail: string | null;
  refusalCode: string | null;
}>;

export type SettlePendingEnrollmentsCommand = Readonly<{
  releaseBatchId: string;
  evidenceKind: "per_item_response" | "complete_listing";
  listingComplete: boolean;
  items: readonly PendingEnrollmentItem[];
  correlationId: string;
}>;

export type SettlePendingEnrollmentsResult = Readonly<{
  settled: readonly Readonly<{
    sequenceEnrollmentId: string;
    outcome:
      | "accepted"
      | "definitely_refused"
      | "pending_evidence"
      | "already_settled"
      | "not_found";
  }>[];
}>;

export type SettleLeadsAddBatchCommand = SettleLeadsAddCommand &
  SettlePendingEnrollmentsCommand;

export type SettleLeadsAddBatchResult = SettleLeadsAddResult &
  SettlePendingEnrollmentsResult;

export type RequestDayAuthorizationResult = Readonly<{
  outcome: "requested" | "replayed" | "stale" | "not_found" | "no_ledger_day";
  transitionId: string | null;
}>;

/** Identifiers only, oldest observation first. The release worker reads its own
 * keyset projection rather than sharing M9's fixed-prefix reconcile scan. */
export type ReleaseCampaign = Readonly<{
  providerCampaignId: string;
  sendingInboxId: string;
  /** The generation currently in force. It lives on the provider campaign and
   * deliberately not on the batch: a batch is frozen input, and a control
   * minted for a superseded generation must be refused rather than replayed. */
  desiredGeneration: number;
  scanCursor?: ReleaseScanCursor;
}>;

export interface SendingReleaseStore extends SendingReleaseEffectAdmissionPort {
  /** Live provider campaigns a release opening may consider. */
  listReleaseCampaigns(
    limit: number,
    after?: ReleaseScanCursor | null,
  ): Promise<readonly ReleaseCampaign[] | null>;
  /**
   * Every unfinished batch, oldest first, including one that was never pushed.
   * Discovery does not need to know the mailbox: a batch whose worker died
   * before it recorded anything is found by state alone.
   */
  listOpenReleaseBatches(
    limit: number,
    after?: ReleaseScanCursor | null,
  ): Promise<readonly OpenReleaseBatch[] | null>;
  /** The frozen inputs one batch was decided on. Null when it does not exist. */
  loadReleaseBatch(batchId: string): Promise<FrozenReleaseBatch | null>;
  /** The per-mailbox facts an opening is planned from. */
  loadReleaseOpening(
    providerCampaignId: string,
  ): Promise<ReleaseOpening | null>;
  /** The fresh safety recheck, taken after the claim and before the call. */
  checkReleaseSafety(
    input: Readonly<{ batchId: string }>,
  ): Promise<ReleaseSafetyCheck>;
  releaseMembers(
    command: SendingReleaseMembersCommand,
  ): Promise<SendingReleaseMembersResult>;
  requestDayAuthorization(
    input: Readonly<{
      providerCampaignId: string;
      ledgerDay: string;
      desiredGeneration: number;
    }>,
  ): Promise<RequestDayAuthorizationResult>;
  enqueueLeadsAddControl(
    input: Readonly<{
      requestId: string;
      providerCampaignId: string;
      batchId: string;
      requestHash: string;
      desiredGeneration: number;
    }>,
  ): Promise<EnqueueLeadsAddResult>;
  claimLeadsAddControl(
    input: Readonly<{
      requestId: string;
      ownerToken: string;
      effectToken: string;
      leaseSeconds: number;
    }>,
  ): Promise<LeadsAddClaim>;
  recoverPreDispatchLeadsAddControl(
    input: Readonly<{
      requestId: string;
    }>,
  ): Promise<RecoverPreDispatchResult>;
  markLeadsAddDispatched(
    input: Readonly<{
      requestId: string;
      ownerToken: string;
      ownerGeneration: number;
    }>,
  ): Promise<MarkLeadsAddDispatchedResult>;
  settleLeadsAddControl(
    command: SettleLeadsAddCommand,
  ): Promise<SettleLeadsAddResult>;
  /** Releases only the caller's current control and effect fences after a
   * provider response proves the mutation was not performed. */
  retryLeadsAddControl(
    command: Omit<
      SettleLeadsAddCommand,
      "resolution" | "reason" | "externalId"
    >,
  ): Promise<RetryLeadsAddResult>;
  settleNotDispatchedLeadsAdd(
    command: Omit<
      SettleLeadsAddCommand,
      "resolution" | "reason" | "externalId"
    > &
      Readonly<{ releaseBatchId: string }>,
  ): Promise<SettleTerminalLeadsAddResult>;
  settleTerminalLeadsAddFailure(
    command: Omit<
      SettleLeadsAddCommand,
      "resolution" | "reason" | "externalId"
    > &
      Readonly<{
        releaseBatchId: string;
        kind: Exclude<ProviderErrorKind, "rate_limited" | "transient">;
        errorCode: string;
      }>,
  ): Promise<SettleTerminalLeadsAddResult>;
  /** Commits control settlement and its member evidence in one transaction. */
  settleLeadsAddBatch(
    command: SettleLeadsAddBatchCommand,
  ): Promise<SettleLeadsAddBatchResult | null>;
  settlePendingEnrollments(
    command: SettlePendingEnrollmentsCommand,
  ): Promise<SettlePendingEnrollmentsResult | null>;
}
