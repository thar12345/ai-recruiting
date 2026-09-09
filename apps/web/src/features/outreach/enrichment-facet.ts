import type {
  EnrichmentBatchFacet,
  EnrichmentMemberDetail,
  EnrichmentMemberFacets,
} from "@provena/application";

/**
 * Publish's read of the Enrichment facet. Enrichment owns the codes and their
 * words; Publish decides only which line a row is entitled to show. Every
 * projection below is derived from a validated persisted fact — never from a
 * row's age, an absent field or a sibling's default.
 */
export const enrichmentFailureReasons = Object.freeze([
  "provider_not_configured",
  "provider_not_entitled",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_invalid_request",
  "provider_discovery_billed",
  "ambiguous",
  "retries_exhausted",
  "identifier_missing",
  "role_inactive",
  "dispatch_failed",
] as const);
export type EnrichmentFailureReason = (typeof enrichmentFailureReasons)[number];

export const enrichmentMissReasons = Object.freeze([
  "not_found",
  "work_only",
  "unverified",
  "invalid",
  "identity_uncertain",
] as const);
export type EnrichmentMissReason = (typeof enrichmentMissReasons)[number];

export const enrichmentRetryBlockReasons = Object.freeze([
  "retry_budget",
  "recovering",
  "batch_in_progress",
  "nothing_to_retry",
  "not_found",
  "invalid_request",
] as const);
export type EnrichmentRetryBlockReason =
  (typeof enrichmentRetryBlockReasons)[number];

export type EnrichmentRetryView =
  | Readonly<{ kind: "allowed"; expectedGeneration: number }>
  | Readonly<{
      kind: "after";
      expectedGeneration: number;
      /** Only a server-supplied boundary; a blocked batch with no known time shows none. */
      retryAfter: string | null;
      reason: EnrichmentRetryBlockReason | null;
    }>
  | Readonly<{
      kind: "unavailable";
      reason: EnrichmentRetryBlockReason | null;
    }>;

export type EnrichmentBatchView = Readonly<{
  generation: number;
  halt: Readonly<{
    reason: EnrichmentFailureReason;
    haltedAt: string;
  }> | null;
  failedCount: number;
  stillFindingCount: number;
  retryableMemberCount: number;
  retry: EnrichmentRetryView;
}>;

export type EnrichmentMemberProjection = Readonly<{
  /** PS20's line. Null means the facet proved failure without naming a reason. */
  failureReason: EnrichmentFailureReason | null;
  /**
   * Tries actually recorded against the current generation. The exhausted-budget
   * line counts them rather than repeating a policy figure the facet never sends.
   */
  failureAttempts: number;
  /** PS26's line. Null means no stored miss reason, not "no reason exists". */
  missReason: EnrichmentMissReason | null;
  /** PS19 only, against the stored policy threshold; never a hard-coded interval. */
  slowPending: boolean;
}>;

function failureReason(value: string): EnrichmentFailureReason | null {
  return enrichmentFailureReasons.find((reason) => reason === value) ?? null;
}

function missReason(
  detail: EnrichmentMemberDetail,
): EnrichmentMissReason | null {
  const work = detail.currentWork;
  if (work !== null && work.state === "miss") {
    const stored = enrichmentMissReasons.find(
      (reason) => reason === work.reasonCode,
    );
    if (stored !== undefined) return stored;
  }
  // An uncertain identity match is the only miss the work row does not name.
  return detail.latestAttempt?.identityMatch === "uncertain"
    ? "identity_uncertain"
    : null;
}

function retryView(batch: EnrichmentBatchFacet): EnrichmentRetryView {
  const eligibility = batch.retryEligibility;
  const reason =
    eligibility.reasonCode === null
      ? null
      : (enrichmentRetryBlockReasons.find(
          (code) => code === eligibility.reasonCode,
        ) ?? null);
  if (eligibility.kind === "allowed")
    return {
      kind: "allowed",
      expectedGeneration: eligibility.expectedGeneration,
    };
  if (eligibility.kind === "after")
    return {
      kind: "after",
      expectedGeneration: eligibility.expectedGeneration,
      retryAfter: eligibility.retryAfter,
      reason,
    };
  return { kind: "unavailable", reason };
}

export function projectEnrichmentBatch(
  batch: EnrichmentBatchFacet,
): EnrichmentBatchView {
  const halt = batch.halt;
  const haltReason = halt === null ? null : failureReason(halt.reasonCode);
  return {
    generation: batch.generation,
    halt:
      halt !== null && haltReason !== null
        ? { reason: haltReason, haltedAt: halt.haltedAt }
        : null,
    failedCount: batch.failedCount,
    stillFindingCount: batch.stillFindingCount,
    retryableMemberCount: batch.retryableMemberCount,
    retry: retryView(batch),
  };
}

/**
 * The member's own failure fact decides PS20's line. A batch halt is a batch
 * fact: it explains the summary, and it is used for a row only when the row's
 * work carries that same halt reason itself.
 */
export function projectEnrichmentMember(
  detail: EnrichmentMemberDetail,
  pendingSlowAfterMinutes: number,
  pendingMinutes: number | null,
): EnrichmentMemberProjection {
  const failure = detail.failure;
  return {
    failureReason:
      failure.kind === "work"
        ? failureReason(failure.reasonCode)
        : failure.kind === "attempt"
          ? failureReason(failure.reasonCode)
          : null,
    failureAttempts: detail.currentGenerationAttemptCount,
    missReason: missReason(detail),
    slowPending:
      pendingMinutes !== null && pendingMinutes >= pendingSlowAfterMinutes,
  };
}

export type EnrichmentProjection = Readonly<{
  pendingSlowAfterMinutes: number;
  members: ReadonlyMap<string, EnrichmentMemberDetail>;
  batches: ReadonlyMap<string, EnrichmentBatchView>;
}>;

/**
 * Duplicate ids make the facet unreadable rather than arbitrarily resolved: a
 * row must not be told a neighbour's outcome.
 */
export function projectEnrichmentFacet(
  facets: EnrichmentMemberFacets,
): EnrichmentProjection | null {
  const members = new Map<string, EnrichmentMemberDetail>();
  for (const detail of facets.details) {
    if (members.has(detail.membershipId)) return null;
    members.set(detail.membershipId, detail);
  }
  const batches = new Map<string, EnrichmentBatchView>();
  for (const batch of facets.batches) {
    if (batches.has(batch.batchId)) return null;
    batches.set(batch.batchId, projectEnrichmentBatch(batch));
  }
  return {
    pendingSlowAfterMinutes: facets.pendingSlowAfterMinutes,
    members,
    batches,
  };
}
