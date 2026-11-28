import type {
  HeyReachCampaignLeadFact,
  HeyReachDeliveryMutationResult,
  HeyReachDeliveryPort,
  HeyReachDeliveryTarget,
} from "./heyreach-delivery-port.ts";
import {
  linkedInDeliveryImportProviderEffectName,
  linkedInDeliveryStartProviderEffectName,
  type LinkedInDeliveryDispatchClaim,
  type LinkedInDeliveryDispatchFence,
  type LinkedInDeliveryDispatchResult,
  type LinkedInDeliveryDispatchState,
  type LinkedInDeliveryLeadReadback,
  type LinkedInDeliveryObservationClaim,
  type LinkedInDeliveryObservationResult,
  type LinkedInDeliveryObservationStorePort,
  type LinkedInDeliveryStorePort,
} from "./linkedin-delivery-ports.ts";
import {
  buildLinkedInStageSpecification,
  renderLinkedInStageProviderText,
} from "./linkedin-stage-preparation.ts";
import type { ProviderCallContext } from "./outreach-ports.ts";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
} from "./provider-effects.ts";

export const linkedInDeliveryMaximumSlotsPerRun = 5;
/** Covers the worker's 180s budget plus one 20s provider call tail, so a live
 * claim cannot be reclaimed while this run may still dispatch. */
export const linkedInDeliveryLeaseSeconds = 300;
/** Longer than the dispatch lease, so the dispatch row lapses first and the
 * claim, not the effect executor, decides what a lapsed attempt means. */
export const linkedInDeliveryEffectLeaseSeconds = 360;
export const linkedInDeliveryObservationLimit = 25;
export const linkedInDeliveryObservationLeaseSeconds = 300;
export const linkedInDeliveryLeadScanPages = 5;
export const linkedInDeliveryLeadScanPageSize = 100;
const providerCallMilliseconds = 20_000;
const runMilliseconds = 180_000;
const errorCodePattern = /^[a-z_]{1,60}$/u;

export type LinkedInDeliveryProcessorPorts = Readonly<{
  store: LinkedInDeliveryStorePort;
  idempotency: ProviderIdempotencyPort;
  /** Only the positive import/start mutations and reads. Restart after
   * Resume is unproven, so no restart path exists. */
  provider: Pick<
    HeyReachDeliveryPort,
    "addLead" | "startCampaign" | "readCampaign" | "readListLead"
  >;
  /** The configured HeyReach workspace; a claim for another is never sent. */
  workspaceId: string;
  /** Lowercase hex sha256 of the injected HeyReach key, checked by the claim
   * and again by the mark against the credential the authority evidence is
   * bound to. */
  credentialSha256: string;
}>;

/** Identifiers and outcome codes only; safe to leave the private step. */
export type LinkedInDeliverySlotOutcome = Readonly<{
  dispatchId: string;
  outcome:
    | LinkedInDeliveryDispatchState
    | "refused"
    | "deferred"
    | "in_flight"
    | "stale"
    | "aborted"
    | "not_found"
    | "invalid_request";
}>;

export type LinkedInDeliveryProcessingResult =
  | Readonly<{
      outcome: "processed";
      slots: readonly LinkedInDeliverySlotOutcome[];
    }>
  | Readonly<{ outcome: "invalid_request" | "incomplete" }>;

type Clock = Readonly<{ now: () => Date; deadline: Date }>;
type SlotOutcome = LinkedInDeliverySlotOutcome["outcome"];

function toLeadReadback(
  lead: HeyReachCampaignLeadFact,
): LinkedInDeliveryLeadReadback {
  return {
    campaignLeadId: lead.campaignLeadId,
    memberId: lead.memberId,
    campaignStatus: lead.campaignStatus,
    connectionStatus: lead.connectionStatus,
    messageStatus: lead.messageStatus,
  };
}

function retryableCode(code: string): string {
  return errorCodePattern.test(code) ? code : "provider_retryable";
}

/**
 * Runs inside one private worker step. The claim door already ensured the
 * ledger participation and effect subject. Each slot is: fenced authority
 * admission, durable possible-dispatch mark (which also checks the credential
 * binding), one positive mutation as a claimed provider effect outside every transaction,
 * the recorded result, then a bounded readback recorded separately. Anything
 * that may hide a dispatched effect settles `unknown` and is never retried.
 */
export async function processLinkedInDeliverySlots(
  ports: LinkedInDeliveryProcessorPorts,
  input: Readonly<{ limit: number; claimToken: string; correlationId: string }>,
  options: Readonly<{ now?: () => Date; deadline?: Date }> = {},
): Promise<LinkedInDeliveryProcessingResult> {
  const now = options.now ?? (() => new Date());
  const deadline =
    options.deadline ?? new Date(now().getTime() + runMilliseconds);
  const claimed = await ports.store.claimLinkedInDeliverySlots({
    limit: Math.max(
      1,
      Math.min(input.limit, linkedInDeliveryMaximumSlotsPerRun),
    ),
    claimToken: input.claimToken,
    leaseSeconds: linkedInDeliveryLeaseSeconds,
    credentialSha256: ports.credentialSha256,
  });
  if (claimed.outcome !== "claimed") return { outcome: claimed.outcome };
  const slots: LinkedInDeliverySlotOutcome[] = [];
  for (const claim of claimed.claims.slice(
    0,
    linkedInDeliveryMaximumSlotsPerRun,
  )) {
    let outcome: SlotOutcome;
    try {
      outcome = await processSlot(ports, claim, input.correlationId, {
        now,
        deadline,
      });
    } catch {
      // A slot that failed before its mark lapses back to the queue; after
      // the mark it stays possibly dispatched and the lapse settles unknown.
      outcome = "aborted";
    }
    slots.push({ dispatchId: claim.dispatchId, outcome });
  }
  return { outcome: "processed", slots };
}

async function processSlot(
  ports: LinkedInDeliveryProcessorPorts,
  claim: LinkedInDeliveryDispatchClaim,
  correlationId: string,
  clock: Clock,
): Promise<SlotOutcome> {
  const fence: LinkedInDeliveryDispatchFence = {
    dispatchId: claim.dispatchId,
    claimToken: claim.claimToken,
    claimGeneration: claim.claimGeneration,
  };
  async function record(
    result: LinkedInDeliveryDispatchResult,
  ): Promise<SlotOutcome> {
    const recorded = await ports.store.recordLinkedInDeliveryResult(
      fence,
      result,
    );
    return recorded.outcome === "recorded" ? recorded.state : recorded.outcome;
  }
  function hasTime(): boolean {
    return clock.now().getTime() < clock.deadline.getTime();
  }
  function context(idempotencyKey: string, tag: string): ProviderCallContext {
    return {
      correlationId,
      idempotencyKey,
      // Not read by the delivery adapter: credentials are bound at composition.
      providerConnectionId: claim.providerConnectionId,
      reconciliationTag: tag,
      deadline: new Date(
        Math.min(
          clock.deadline.getTime(),
          clock.now().getTime() + providerCallMilliseconds,
        ),
      ),
    };
  }

  if (!hasTime()) return "deferred";
  if (claim.workspaceId !== ports.workspaceId)
    return record({ kind: "not_dispatched", errorCode: "workspace_mismatch" });
  if (
    claim.operation === "import" &&
    (claim.enrollmentId === null ||
      claim.profileUrl === null ||
      claim.firstName === null ||
      !claim.lastName)
  )
    return record({ kind: "operator_required", reason: "spec_unbuildable" });

  const inputs = {
    ...claim.specification,
    stage: claim.stage,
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
          claim.specification.providerListId,
        );
  if (specification === null)
    return record({ kind: "operator_required", reason: "spec_unbuildable" });
  const target: HeyReachDeliveryTarget = {
    campaignId: claim.providerCampaignId,
    specification,
  };

  const subjectId = claim.subjectId;

  if (claim.operation === "start") {
    // Start is legal only from a reviewed DRAFT whose settings read back
    // exactly. HeyReach's read omits the schedule, so an unread schedule is
    // accepted by owner decision (PRO-609 T6); a read-back mismatch is not.
    const observed = await ports.provider.readCampaign(
      target,
      context(`read|${claim.dispatchId}`, specification.externalReference),
    );
    if (observed.outcome !== "observed")
      return record({
        kind: "not_dispatched",
        errorCode: retryableCode(`read_${observed.errorCode}`),
      });
    if (observed.status !== "DRAFT")
      return record({
        kind: "operator_required",
        reason: "campaign_not_draft",
      });
    if (
      observed.settingsVerification !== "matched" ||
      observed.scheduleVerification === "mismatch"
    )
      return record({
        kind: "operator_required",
        reason: "campaign_settings_unverified",
      });
  }
  if (!hasTime()) return "deferred";

  const admitted = await ports.store.admitLinkedInDeliveryEffect(fence, {
    subjectId,
  });
  if (admitted.outcome === "refused" || admitted.outcome === "deferred")
    return admitted.outcome;
  if (admitted.outcome !== "admitted") return admitted.outcome;
  if (!hasTime()) return "deferred";

  const marked = await ports.store.markLinkedInDeliveryDispatching(fence, {
    subjectId,
    credentialSha256: ports.credentialSha256,
  });
  if (marked.outcome === "refused" || marked.outcome === "deferred")
    return marked.outcome;
  if (marked.outcome !== "dispatching") return marked.outcome;

  let answer: HeyReachDeliveryMutationResult | null = null;
  const effect = await executeProviderEffect(
    { idempotency: ports.idempotency },
    {
      fingerprint: Object.freeze({
        effectName:
          claim.operation === "import"
            ? linkedInDeliveryImportProviderEffectName
            : linkedInDeliveryStartProviderEffectName,
        provider: "heyreach" as const,
        subjectId,
      }),
      resourceType:
        claim.operation === "import"
          ? "linkedin_campaign_lead"
          : "linkedin_campaign",
      perform: async (identity) => {
        const callContext = context(
          identity.idempotencyKey,
          identity.reconciliationTag,
        );
        answer =
          claim.operation === "import"
            ? await ports.provider.addLead(
                {
                  ...target,
                  profileUrl: claim.profileUrl ?? "",
                  firstName: claim.firstName ?? "",
                  lastName: claim.lastName ?? "",
                },
                callContext,
              )
            : await ports.provider.startCampaign(target, callContext);
        switch (answer.outcome) {
          case "acknowledged":
            return Object.freeze({
              externalId: answer.campaignId,
              outcome: "accepted" as const,
            });
          case "rejected":
            return Object.freeze({
              errorCode: answer.errorCode,
              kind: answer.kind,
              outcome: "rejected" as const,
              retryable: answer.retryable,
            });
          case "ambiguous":
            return Object.freeze({
              outcome: "ambiguous" as const,
              reasonCode: answer.reasonCode,
            });
        }
      },
      // HeyReach names no import or start receipt that could prove absence.
      reconcile: () =>
        Promise.resolve(
          Object.freeze({
            reasonCode: "linkedin_delivery_unresolvable",
            state: "indeterminate" as const,
          }),
        ),
    },
    { leaseSeconds: linkedInDeliveryEffectLeaseSeconds, now: clock.now() },
  );

  // `answer` is assigned inside `perform`, which TypeScript cannot see.
  const provider = answer as HeyReachDeliveryMutationResult | null;
  let result: LinkedInDeliveryDispatchResult;
  switch (effect.outcome) {
    case "accepted":
    case "confirmed":
      result = {
        kind: "acknowledged",
        importCounts:
          provider?.outcome === "acknowledged" ? provider.importCounts : null,
      };
      break;
    case "failed":
      // Only a definite rejection this attempt received proves nothing went.
      if (provider?.outcome !== "rejected")
        result = { kind: "unknown", reason: "mutation_unresolved" };
      else if (provider.kind === "rate_limited")
        result = { kind: "rate_limited" };
      else if (provider.retryable)
        result = {
          kind: "retryable",
          errorCode: retryableCode(`provider_${provider.kind}`),
        };
      else result = { kind: "operator_required", reason: "provider_rejected" };
      break;
    case "ambiguous":
      result = { kind: "unknown", reason: "mutation_unresolved" };
      break;
    case "in_flight":
    case "reconciled_absent":
    case "blocked":
      // The dispatch stays marked; its lease lapses and the next claim
      // settles it unknown rather than calling.
      return "in_flight";
  }
  const afterMutation = await record(result);
  if (result.kind !== "acknowledged" || afterMutation !== "acknowledged")
    return afterMutation;
  if (!hasTime()) return afterMutation;

  if (claim.operation === "start") {
    const observed = await ports.provider.readCampaign(
      target,
      context(`read|${claim.dispatchId}`, specification.externalReference),
    );
    if (observed.outcome !== "observed") return afterMutation;
    return record({ kind: "campaign_readback", status: observed.status });
  }
  // The import adds the lead to the draft's own list; HeyReach shows it as a
  // campaign lead only after Start, so the list read is what admits Start.
  // Campaign membership is left to the observation sweep.
  const listed = await ports.provider.readListLead(
    {
      ...target,
      profileUrl: claim.profileUrl ?? "",
      firstName: claim.firstName ?? "",
      lastName: claim.lastName ?? "",
    },
    context(`read|${claim.dispatchId}`, specification.externalReference),
  );
  if (
    listed.outcome !== "observed" ||
    listed.matchingLeads !== 1 ||
    listed.firstNameVerification !== "matched"
  )
    return afterMutation;
  return record({ kind: "list_membership" });
}

type LeadLookup =
  | Readonly<{ outcome: "found"; lead: HeyReachCampaignLeadFact }>
  | Readonly<{ outcome: "not_visible" | "deferred" }>
  | Readonly<{ outcome: "unavailable"; errorCode: string }>;

async function findLead(
  provider: Pick<HeyReachDeliveryPort, "readCampaignLeadPage">,
  target: HeyReachDeliveryTarget,
  profileUrl: string,
  context: () => ProviderCallContext,
  hasTime: () => boolean,
): Promise<LeadLookup> {
  let offset = 0;
  for (let page = 0; page < linkedInDeliveryLeadScanPages; page += 1) {
    if (!hasTime()) return { outcome: "deferred" };
    const observed = await provider.readCampaignLeadPage(
      {
        ...target,
        profileUrl,
        offset,
        limit: linkedInDeliveryLeadScanPageSize,
      },
      context(),
    );
    if (observed.outcome !== "observed")
      return { outcome: "unavailable", errorCode: observed.errorCode };
    const lead = observed.matches[0];
    if (lead !== undefined) return { outcome: "found", lead };
    if (observed.nextOffset === null) return { outcome: "not_visible" };
    offset = observed.nextOffset;
  }
  return { outcome: "not_visible" };
}

export type LinkedInDeliveryObservationPorts = Readonly<{
  store: LinkedInDeliveryObservationStorePort;
  provider: Pick<HeyReachDeliveryPort, "readCampaignLeadPage">;
  workspaceId: string;
}>;

export type LinkedInDeliveryObservationOutcome = Readonly<{
  observationId: string;
  outcome:
    | "settled"
    | "deferred"
    | "workspace_mismatch"
    | "spec_unbuildable"
    | "aborted"
    | "stale"
    | "not_found"
    | "invalid_request";
}>;

export type LinkedInDeliveryObservationRunResult =
  | Readonly<{
      outcome: "processed";
      observations: readonly LinkedInDeliveryObservationOutcome[];
    }>
  | Readonly<{ outcome: "invalid_request" | "incomplete" }>;

/** Bounded, read-only readback of imported participations. Settlement takes
 * the database clock as the observation time; HeyReach activity clocks never
 * become sent or acceptance timestamps. */
export async function observeLinkedInDelivery(
  ports: LinkedInDeliveryObservationPorts,
  input: Readonly<{ limit: number; claimToken: string; correlationId: string }>,
  options: Readonly<{ now?: () => Date; deadline?: Date }> = {},
): Promise<LinkedInDeliveryObservationRunResult> {
  const now = options.now ?? (() => new Date());
  const deadline =
    options.deadline ?? new Date(now().getTime() + runMilliseconds);
  const claimed = await ports.store.claimLinkedInDeliveryObservations({
    limit: Math.max(1, Math.min(input.limit, linkedInDeliveryObservationLimit)),
    claimToken: input.claimToken,
    leaseSeconds: linkedInDeliveryObservationLeaseSeconds,
  });
  if (claimed.outcome !== "claimed") return { outcome: claimed.outcome };
  const observations: LinkedInDeliveryObservationOutcome[] = [];
  for (const claim of claimed.claims.slice(
    0,
    linkedInDeliveryObservationLimit,
  )) {
    let outcome: LinkedInDeliveryObservationOutcome["outcome"];
    try {
      outcome = await observeOne(ports, claim, input.correlationId, {
        now,
        deadline,
      });
    } catch {
      outcome = "aborted";
    }
    observations.push({ observationId: claim.observationId, outcome });
  }
  return { outcome: "processed", observations };
}

async function observeOne(
  ports: LinkedInDeliveryObservationPorts,
  claim: LinkedInDeliveryObservationClaim,
  correlationId: string,
  clock: Clock,
): Promise<LinkedInDeliveryObservationOutcome["outcome"]> {
  const hasTime = () => clock.now().getTime() < clock.deadline.getTime();
  if (!hasTime()) return "deferred";
  // Unsettled claims lapse back; no fact is invented for them.
  if (claim.workspaceId !== ports.workspaceId) return "workspace_mismatch";
  const inputs = {
    ...claim.specification,
    stage: claim.stage,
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
          claim.specification.providerListId,
        );
  if (specification === null) return "spec_unbuildable";
  const lead = await findLead(
    ports.provider,
    { campaignId: claim.providerCampaignId, specification },
    claim.profileUrl,
    () => ({
      correlationId,
      idempotencyKey: `read|${claim.observationId}`,
      providerConnectionId: claim.providerAccountId,
      reconciliationTag: specification.externalReference,
      deadline: new Date(
        Math.min(
          clock.deadline.getTime(),
          clock.now().getTime() + providerCallMilliseconds,
        ),
      ),
    }),
    hasTime,
  );
  let result: LinkedInDeliveryObservationResult;
  switch (lead.outcome) {
    case "deferred":
      return "deferred";
    case "not_visible":
      result = { kind: "not_visible" };
      break;
    case "unavailable":
      result =
        lead.errorCode === "scope_mismatch"
          ? { kind: "scope_mismatch" }
          : { kind: "read_unavailable", errorCode: lead.errorCode };
      break;
    case "found":
      result =
        (claim.memberId !== null && lead.lead.memberId !== claim.memberId) ||
        lead.lead.senderAccountId !== claim.providerAccountId
          ? { kind: "scope_mismatch" }
          : { kind: "observed", lead: toLeadReadback(lead.lead) };
      break;
  }
  const settled = await ports.store.settleLinkedInDeliveryObservation(
    {
      observationId: claim.observationId,
      claimToken: claim.claimToken,
      claimGeneration: claim.claimGeneration,
    },
    result,
  );
  return settled.outcome;
}
