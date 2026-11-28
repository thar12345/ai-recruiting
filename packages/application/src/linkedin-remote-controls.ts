import type { HeyReachCampaignStage } from "./heyreach-campaign-port.ts";
import type {
  HeyReachCampaignLeadFact,
  HeyReachDeliveryFailure,
  HeyReachDeliveryMutationResult,
  HeyReachDeliveryPort,
  HeyReachDeliveryTarget,
} from "./heyreach-delivery-port.ts";
import {
  buildLinkedInStageSpecification,
  renderLinkedInStageProviderText,
} from "./linkedin-stage-preparation.ts";
import type { ProviderCallContext } from "./outreach-ports.ts";
import type { OutreachActor } from "./outreach-sending.ts";

/**
 * Remote execution of durable LinkedIn negative-control intents. An execution
 * converges every independent intent for one provider resource onto one
 * remote operation. No state here certifies that queued provider work was
 * cancelled: the provider's point of no return is unmeasured, so quiescence is
 * always "unproven" and `observed_paused` is a readback fact, not a recall.
 */
export type LinkedInControlOperation = "pause_campaign" | "stop_lead";

export type LinkedInControlExecutionState =
  | "requested"
  | "claimed"
  | "dispatching"
  | "acknowledged"
  | "observed_paused"
  | "observed_contradiction"
  /** Readback shows the resource not running (campaign DRAFT/FINISHED or
   * lead Finished/Failed). Not activity, and not proof of recall. */
  | "observed_inactive"
  | "unknown"
  | "no_remote_resource"
  | "operator_required";

export type LinkedInControlUnknownReason =
  | "mutation_unresolved"
  | "read_unavailable"
  | "scope_mismatch"
  | "lead_not_visible"
  | "member_unresolved";

export type LinkedInControlOperatorReason =
  | "participation_unresolved"
  | "stage_resource_unknown"
  | "provider_not_found"
  | "provider_rejected"
  | "unauthorized_exhausted"
  | "spec_unbuildable"
  | "contradiction_exhausted"
  | "unknown_exhausted";

/** Protected claim data. It stays inside the private worker step; step
 * results, events and logs carry only `executionId` and outcome codes. */
export type LinkedInControlExecutionClaim = Readonly<{
  executionId: string;
  claimToken: string;
  claimGeneration: number;
  operation: LinkedInControlOperation;
  companyId: string;
  roleId: string;
  stageId: string;
  participationId: string | null;
  providerCampaignId: string;
  providerAccountId: string;
  workspaceId: string;
  /** Present only for `stop_lead`. */
  profileUrl: string | null;
  /** Null when the provider member identity was never observed; the
   * processor must resolve it by bounded readback, never assume absence. */
  providerMemberId: string | null;
  attempts: number;
}>;

/** One provider interaction outcome, recorded under the claim fence. */
export type LinkedInControlExecutionResult =
  | Readonly<{ kind: "acknowledged" }>
  | Readonly<{
      kind: "readback";
      campaignStatus:
        "DRAFT" | "SCHEDULED" | "IN_PROGRESS" | "PAUSED" | "FINISHED" | null;
      leadStatus:
        "Pending" | "InSequence" | "Finished" | "Paused" | "Failed" | null;
      providerMemberId: string | null;
    }>
  | Readonly<{ kind: "unknown"; reason: LinkedInControlUnknownReason }>
  | Readonly<{ kind: "retryable"; errorCode: string }>
  | Readonly<{
      kind: "operator_required";
      reason: LinkedInControlOperatorReason;
    }>;

export type LinkedInControlFencedOutcome =
  | Readonly<{ outcome: "recorded"; state: LinkedInControlExecutionState }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** Worker-only doors. Claiming never consults activation `enabled` or any
 * positive sending gate: negative controls run while sending is disabled. */
export interface LinkedInRemoteControlStorePort {
  claimLinkedInControlExecutions(
    command: Readonly<{
      limit: number;
      claimToken: string;
      leaseSeconds: number;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "claimed";
        claims: readonly LinkedInControlExecutionClaim[];
      }>
    | Readonly<{ outcome: "invalid_request" | "incomplete" }>
  >;
  /** Durably records possible dispatch before the HTTP request. */
  markLinkedInControlDispatching(
    fence: Readonly<{
      executionId: string;
      claimToken: string;
      claimGeneration: number;
    }>,
  ): Promise<LinkedInControlFencedOutcome>;
  recordLinkedInControlResult(
    fence: Readonly<{
      executionId: string;
      claimToken: string;
      claimGeneration: number;
    }>,
    result: LinkedInControlExecutionResult,
  ): Promise<LinkedInControlFencedOutcome>;
}

export type LinkedInControlExecutionView = Readonly<{
  executionId: string;
  operation: LinkedInControlOperation;
  /** Null only for operator_required/participation_unresolved stop work
   * that has no original stage. */
  stageId: string | null;
  enrollmentId: string | null;
  state: LinkedInControlExecutionState;
  unknownReason: LinkedInControlUnknownReason | null;
  operatorReason: LinkedInControlOperatorReason | null;
  possibleDispatchAt: string | null;
  acknowledgedAt: string | null;
  observedAt: string | null;
  quiescence: "unproven";
  revision: number;
}>;

export type LinkedInRoleResumeResult =
  | Readonly<{ outcome: "resumed"; generation: number }>
  | Readonly<{
      outcome:
        | "conflict"
        | "not_resumable"
        | "controls_in_flight"
        | "review_stale"
        | "actor_forbidden"
        | "not_found"
        | "invalid_request"
        | "incomplete";
    }>;

/** Member-scoped doors. Resume is explicit, reviewed and generation-fenced;
 * it makes no provider call and no worker or account-recovery path reaches it. */
export interface LinkedInRemoteControlReadPort {
  loadLinkedInControlExecutions(
    actor: OutreachActor,
    command: Readonly<{ companyId: string; roleId: string }>,
  ): Promise<
    | Readonly<{
        outcome: "loaded";
        executions: readonly LinkedInControlExecutionView[];
        /** Pause intents not yet materialized into executions. Resume is
         * refused while this is non-zero. */
        pendingPauseIntentCount: number;
        /** Stop executions at a reviewable endpoint that needs no per-row
         * review are summarized instead of listed, so large roles stay
         * reviewable. Neither count is cancellation proof. */
        summarizedStops: Readonly<{
          observedPaused: number;
          observedInactive: number;
          noRemoteResource: number;
        }>;
        /** Digest of execution ids and revisions that Resume must echo. */
        reviewFingerprint: string;
      }>
    | Readonly<{
        outcome:
          "actor_forbidden" | "not_found" | "invalid_request" | "incomplete";
      }>
  >;
  resumeLinkedInRole(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string;
      expectedGeneration: number;
      reviewFingerprint: string;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ): Promise<LinkedInRoleResumeResult>;
}

type LinkedInControlFence = Readonly<{
  executionId: string;
  claimToken: string;
  claimGeneration: number;
}>;

/** Immutable reviewed stage fields that rebuild the exact provider
 * specification HeyReach requires for every control call and scoped readback. */
export type LinkedInControlSpecificationInputs = Readonly<{
  stage: HeyReachCampaignStage;
  campaignName: string;
  providerListId: string | null;
  externalReference: string;
  connectionNote: string;
  recruitingMessage: string;
  senderFirstName: string | null;
  senderTitle: string | null;
  roleTitle: string;
  companyName: string;
}>;

/** Worker-only and fenced by the live claim, so reviewed copy is readable only
 * by the step that holds the execution. */
export interface LinkedInControlSpecificationPort {
  loadLinkedInControlSpecification(fence: LinkedInControlFence): Promise<
    | Readonly<{
        outcome: "loaded";
        inputs: LinkedInControlSpecificationInputs;
      }>
    | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>
  >;
}

/** Worker-only, fenced by the live pause claim before any provider call.
 * After the worker read the campaign as DRAFT, records the pause observed
 * inactive with no Pause request: HeyReach refuses to pause a draft, and a
 * draft sends nothing. `start_possible` means a Start for the stage may have
 * been sent, so the worker pauses at HeyReach as usual. */
export interface LinkedInControlDraftPort {
  recordLinkedInControlDraftInactive(
    fence: Readonly<{
      executionId: string;
      claimToken: string;
      claimGeneration: number;
    }>,
  ): Promise<
    LinkedInControlFencedOutcome | Readonly<{ outcome: "start_possible" }>
  >;
}

export type LinkedInRemoteControlProcessorPorts = Readonly<{
  store: LinkedInRemoteControlStorePort &
    LinkedInControlSpecificationPort &
    LinkedInControlDraftPort;
  /** Only stopLead, pauseCampaign, readCampaign and readCampaignLeadPage are
   * ever called. Resume never restarts a campaign. */
  provider: Pick<
    HeyReachDeliveryPort,
    "stopLead" | "pauseCampaign" | "readCampaign" | "readCampaignLeadPage"
  >;
  workspaceId: string;
}>;

/** Identifiers and outcome codes only; safe to leave the private step. */
export type LinkedInControlProcessingOutcome = Readonly<{
  executionId: string;
  outcome:
    | LinkedInControlExecutionState
    | "stale"
    | "deferred"
    | "aborted"
    | "not_found"
    | "invalid_request";
}>;

export type LinkedInControlProcessingResult =
  | Readonly<{
      outcome: "processed";
      executions: readonly LinkedInControlProcessingOutcome[];
    }>
  | Readonly<{ outcome: "invalid_request" | "incomplete" }>;

export const linkedInControlMaximumExecutionsPerRun = 10;
/** Covers the worker's 180s budget plus one 20s provider call tail, so a live
 * claim cannot be reclaimed while this run may still dispatch. */
export const linkedInControlLeaseSeconds = 300;
export const linkedInControlLeadScanPages = 5;
export const linkedInControlLeadScanPageSize = 100;
const providerCallMilliseconds = 20_000;

type ReadFailure = Exclude<
  LinkedInControlExecutionResult,
  { kind: "acknowledged" | "readback" }
>;
type LeadLookup =
  | Readonly<{ outcome: "found"; lead: HeyReachCampaignLeadFact }>
  | Readonly<{ outcome: "not_visible" }>
  | Readonly<{ outcome: "unavailable"; result: ReadFailure }>
  | Readonly<{ outcome: "deferred" }>;

const errorCodePattern = /^[a-z_]{1,40}$/u;

/** Reads have no side effect, so a failed read is never a dispatch fact. A
 * provider 404 means the recorded resource is not controllable as recorded. */
function readFailure(errorCode: HeyReachDeliveryFailure): ReadFailure {
  if (errorCode === "not_found")
    return { kind: "operator_required", reason: "provider_not_found" };
  return {
    kind: "unknown",
    reason:
      errorCode === "scope_mismatch" ? "scope_mismatch" : "read_unavailable",
  };
}

/** A definite rejection proves only that this request was not applied. Any
 * lost, unreadable or late response after the request left is `ambiguous` in
 * the adapter and stays unknown here, never "not sent". A 2xx acknowledgement
 * is never cancellation proof and is always followed by readback. */
function mutationResult(
  result: HeyReachDeliveryMutationResult,
): LinkedInControlExecutionResult {
  if (result.outcome === "acknowledged") return { kind: "acknowledged" };
  if (result.outcome === "ambiguous")
    return { kind: "unknown", reason: "mutation_unresolved" };
  if (result.errorCode === "heyreach_delivery_input_invalid")
    return { kind: "operator_required", reason: "spec_unbuildable" };
  if (result.errorCode === "heyreach_delivery_configuration_unavailable")
    return { kind: "retryable", errorCode: "configuration_unavailable" };
  if (result.kind === "unauthorized")
    return { kind: "retryable", errorCode: "unauthorized" };
  if (result.retryable) {
    const errorCode = `provider_${result.kind}`;
    return {
      kind: "retryable",
      errorCode: errorCodePattern.test(errorCode)
        ? errorCode
        : "provider_retryable",
    };
  }
  // The delivery adapter does not distinguish 404 from other definite 4xx
  // mutation rejections, so these are reviewed as rejected, not not-found.
  return { kind: "operator_required", reason: "provider_rejected" };
}

/** Runs inside one private worker step. Every claim is processed as: fenced
 * specification load, durable possible-dispatch mark, one negative mutation,
 * recorded result, then readback recorded separately. No store call spans an
 * HTTP request, and no outcome here certifies that queued work was cancelled. */
export async function processLinkedInControlExecutions(
  ports: LinkedInRemoteControlProcessorPorts,
  command: Readonly<{
    limit: number;
    claimToken: string;
    correlationId: string;
  }>,
  options: Readonly<{ now?: () => Date; deadline?: Date }> = {},
): Promise<LinkedInControlProcessingResult> {
  const now = options.now ?? (() => new Date());
  const deadline = options.deadline ?? new Date(now().getTime() + 180_000);
  const claimed = await ports.store.claimLinkedInControlExecutions({
    limit: Math.max(
      1,
      Math.min(command.limit, linkedInControlMaximumExecutionsPerRun),
    ),
    claimToken: command.claimToken,
    leaseSeconds: linkedInControlLeaseSeconds,
  });
  if (claimed.outcome !== "claimed") return { outcome: claimed.outcome };
  const executions: LinkedInControlProcessingOutcome[] = [];
  for (const claim of claimed.claims.slice(
    0,
    linkedInControlMaximumExecutionsPerRun,
  )) {
    executions.push({
      executionId: claim.executionId,
      outcome: await processIsolatedClaim(ports, claim, command.correlationId, {
        now,
        deadline,
      }),
    });
  }
  return { outcome: "processed", executions };
}

type ClaimPhase = "preparing" | "specification" | "pre_dispatch" | "dispatch";

/** One failing claim must not abort its peers or be re-claimed first forever.
 * Only a failure of the pure, deterministic specification build from loaded
 * inputs is recorded as unbuildable, and only through the live fence. Any other throw stops that
 * execution with no further provider call; after the dispatch mark it stays
 * possibly dispatched for the durable lease and readback path. */
async function processIsolatedClaim(
  ports: LinkedInRemoteControlProcessorPorts,
  claim: LinkedInControlExecutionClaim,
  correlationId: string,
  clock: Readonly<{ now: () => Date; deadline: Date }>,
): Promise<LinkedInControlProcessingOutcome["outcome"]> {
  const progress: { phase: ClaimPhase } = { phase: "preparing" };
  try {
    return await processClaim(ports, claim, correlationId, clock, progress);
  } catch {
    if (progress.phase !== "specification") return "aborted";
    try {
      const recorded = await ports.store.recordLinkedInControlResult(
        {
          executionId: claim.executionId,
          claimToken: claim.claimToken,
          claimGeneration: claim.claimGeneration,
        },
        { kind: "operator_required", reason: "spec_unbuildable" },
      );
      return recorded.outcome === "recorded"
        ? recorded.state
        : recorded.outcome;
    } catch {
      return "aborted";
    }
  }
}

async function processClaim(
  ports: LinkedInRemoteControlProcessorPorts,
  claim: LinkedInControlExecutionClaim,
  correlationId: string,
  clock: Readonly<{ now: () => Date; deadline: Date }>,
  progress: { phase: ClaimPhase },
): Promise<LinkedInControlProcessingOutcome["outcome"]> {
  const fence: LinkedInControlFence = {
    executionId: claim.executionId,
    claimToken: claim.claimToken,
    claimGeneration: claim.claimGeneration,
  };
  async function record(
    result: LinkedInControlExecutionResult,
  ): Promise<LinkedInControlProcessingOutcome["outcome"]> {
    const recorded = await ports.store.recordLinkedInControlResult(
      fence,
      result,
    );
    return recorded.outcome === "recorded" ? recorded.state : recorded.outcome;
  }
  function hasTime(): boolean {
    return clock.now().getTime() < clock.deadline.getTime();
  }
  if (!hasTime()) return "deferred";
  if (claim.workspaceId !== ports.workspaceId)
    return record({ kind: "retryable", errorCode: "workspace_unavailable" });
  // A throw from this store call may be a transient database failure, so it
  // aborts for lease-expiry retry instead of ending the control as unbuildable.
  const loaded = await ports.store.loadLinkedInControlSpecification(fence);
  if (loaded.outcome !== "loaded") return loaded.outcome;
  progress.phase = "specification";
  const inputs = {
    ...loaded.inputs,
    workspaceId: claim.workspaceId,
    providerAccountId: claim.providerAccountId,
  };
  const providerText = renderLinkedInStageProviderText(inputs);
  const specification =
    providerText === null
      ? null
      : buildLinkedInStageSpecification(
          inputs,
          providerText,
          loaded.inputs.providerListId,
        );
  const profileUrl = claim.profileUrl;
  progress.phase = "pre_dispatch";
  if (
    specification === null ||
    (claim.operation === "stop_lead" && profileUrl === null)
  )
    return record({ kind: "operator_required", reason: "spec_unbuildable" });
  const target: HeyReachDeliveryTarget = {
    campaignId: claim.providerCampaignId,
    specification,
  };
  function context(): ProviderCallContext {
    return {
      correlationId,
      idempotencyKey: claim.executionId,
      // Not read by the delivery adapter: credentials are bound at composition.
      providerConnectionId: claim.providerAccountId,
      reconciliationTag: specification?.externalReference ?? claim.stageId,
      deadline: new Date(
        Math.min(
          clock.deadline.getTime(),
          clock.now().getTime() + providerCallMilliseconds,
        ),
      ),
    };
  }
  async function findLead(url: string): Promise<LeadLookup> {
    let offset = 0;
    for (let page = 0; page < linkedInControlLeadScanPages; page += 1) {
      if (!hasTime()) return { outcome: "deferred" };
      const observed = await ports.provider.readCampaignLeadPage(
        {
          ...target,
          profileUrl: url,
          offset,
          limit: linkedInControlLeadScanPageSize,
        },
        context(),
      );
      if (observed.outcome !== "observed")
        return {
          outcome: "unavailable",
          result: readFailure(observed.errorCode),
        };
      const lead = observed.matches[0];
      if (lead !== undefined) return { outcome: "found", lead };
      if (observed.nextOffset === null) return { outcome: "not_visible" };
      offset = observed.nextOffset;
    }
    return { outcome: "not_visible" };
  }

  let memberId = claim.providerMemberId;
  if (
    claim.operation === "stop_lead" &&
    profileUrl !== null &&
    memberId === null
  ) {
    const resolved = await findLead(profileUrl);
    if (resolved.outcome === "deferred") return "deferred";
    // A lead missing from a bounded, provider-incomplete scan is never absent.
    if (resolved.outcome === "not_visible")
      return record({ kind: "unknown", reason: "member_unresolved" });
    if (resolved.outcome === "unavailable") return record(resolved.result);
    memberId = resolved.lead.memberId;
  }
  if (!hasTime()) return "deferred";

  if (claim.operation === "pause_campaign") {
    // HeyReach refuses Pause on a DRAFT campaign, and a draft sends nothing,
    // so a pause before the first Start needs no provider call. An unreadable
    // campaign, or any other status, is paused at HeyReach as before.
    const before = await ports.provider.readCampaign(target, context());
    if (before.outcome === "observed" && before.status === "DRAFT") {
      const draft = await ports.store.recordLinkedInControlDraftInactive(fence);
      if (draft.outcome === "recorded") return draft.state;
      if (draft.outcome !== "start_possible") return draft.outcome;
    }
    if (!hasTime()) return "deferred";
  }

  progress.phase = "dispatch";
  const dispatching = await ports.store.markLinkedInControlDispatching(fence);
  if (dispatching.outcome !== "recorded") return dispatching.outcome;
  const mutation =
    claim.operation === "pause_campaign"
      ? await ports.provider.pauseCampaign(target, context())
      : profileUrl !== null && memberId !== null
        ? await ports.provider.stopLead(
            { ...target, profileUrl, memberId },
            context(),
          )
        : null;
  if (mutation === null)
    return record({ kind: "operator_required", reason: "spec_unbuildable" });
  const outcome = mutationResult(mutation);
  const afterMutation = await record(outcome);
  if (
    (outcome.kind !== "acknowledged" && outcome.kind !== "unknown") ||
    (afterMutation !== "acknowledged" && afterMutation !== "unknown") ||
    !hasTime()
  )
    return afterMutation;

  if (claim.operation === "pause_campaign") {
    const observed = await ports.provider.readCampaign(target, context());
    if (observed.outcome !== "observed")
      return record(readFailure(observed.errorCode));
    return record({
      kind: "readback",
      campaignStatus: observed.status,
      leadStatus: null,
      providerMemberId: null,
    });
  }
  if (profileUrl === null) return afterMutation;
  const lead = await findLead(profileUrl);
  if (lead.outcome === "deferred") return afterMutation;
  if (lead.outcome === "not_visible")
    return record({ kind: "unknown", reason: "lead_not_visible" });
  if (lead.outcome === "unavailable") return record(lead.result);
  if (memberId !== null && lead.lead.memberId !== memberId)
    return record({ kind: "unknown", reason: "scope_mismatch" });
  return record({
    kind: "readback",
    campaignStatus: null,
    leadStatus: lead.lead.campaignStatus,
    providerMemberId: lead.lead.memberId,
  });
}
