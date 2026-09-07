import { campaignMembershipStatuses } from "@provena/domain";

import type {
  CampaignMemberEnrichmentFacetRead,
  CampaignMemberEnrichmentSummaryRow,
  CampaignMembersFacetQuery,
  CampaignMembersOptionalRead,
} from "./campaign-members.ts";
import {
  parseEnrichmentProductFigureOperands,
  type EnrichmentProductFigureOperands,
} from "./enrichment-figures.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";
import {
  enrichmentHaltCodes,
  enrichmentProviderFailureCodes,
  enrichmentWaitCodes,
  enrichmentWorkFailureCodes,
  type EnrichmentHaltCode,
  type EnrichmentWaitCode,
  type EnrichmentWorkFailureCode,
} from "./enrichment-work.ts";

export type EnrichmentMemberFacetsQuery = CampaignMembersFacetQuery &
  Readonly<{ pageMembershipIds: readonly string[] }>;

/** Only the already protected base page supplies these IDs; SQL repeats scope checks. */
export function parseEnrichmentMemberFacetsQuery(
  input: unknown,
): EnrichmentMemberFacetsQuery | null {
  if (
    !enrichmentRecord(input, [
      "actorMemberId",
      "actorAuthUserId",
      "campaignId",
      "pageMembershipIds",
    ]) ||
    !enrichmentUuid(input.actorMemberId) ||
    !enrichmentUuid(input.actorAuthUserId) ||
    !enrichmentUuid(input.campaignId) ||
    !Array.isArray(input.pageMembershipIds) ||
    input.pageMembershipIds.length > 100 ||
    !input.pageMembershipIds.every(enrichmentUuid) ||
    new Set(input.pageMembershipIds).size !== input.pageMembershipIds.length
  )
    return null;
  return Object.freeze({
    actorMemberId: input.actorMemberId,
    actorAuthUserId: input.actorAuthUserId,
    campaignId: input.campaignId,
    pageMembershipIds: Object.freeze([...input.pageMembershipIds]),
  });
}

export type EnrichmentBatchRetryEligibility = Readonly<{
  kind: "allowed" | "after" | "unavailable";
  expectedGeneration: number;
  reasonCode:
    | "retry_budget"
    | "recovering"
    | "batch_in_progress"
    | "nothing_to_retry"
    | "not_found"
    | "invalid_request"
    | null;
  retryAfter: string | null;
}>;

export type EnrichmentBatchFacet = Readonly<{
  batchId: string;
  generation: number;
  requestOutboxId: string | null;
  generationStartedAt: string;
  registeredAt: string | null;
  parentClaimedAt: string | null;
  halt: Readonly<{ reasonCode: EnrichmentHaltCode; haltedAt: string }> | null;
  /** Whole-batch facts, independent of the requested detail page. */
  memberCount: number;
  pendingCount: number;
  failedCount: number;
  stillFindingCount: number;
  retryableMemberCount: number;
  activeAttemptCount: number;
  retryEligibility: EnrichmentBatchRetryEligibility;
  productFigure: EnrichmentProductFigureOperands;
}>;

/** Safe persisted state; worker claim tokens and provider/contact payloads are intentionally absent. */
export type EnrichmentMemberWorkFact = Readonly<{
  workItemId: string;
  membershipId: string;
  generation: number;
  requestOutboxId: string;
  state:
    | "queued"
    | "processing"
    | "waiting"
    | "completed"
    | "miss"
    | "blocked"
    | "held"
    | "failed";
  reasonCode:
    | EnrichmentWaitCode
    | EnrichmentHaltCode
    | EnrichmentWorkFailureCode
    | "unverified"
    | "invalid"
    | "work_only"
    | "not_found"
    | "suppressed"
    | null;
  currentAttemptId: string | null;
  nextEligibleAt: string | null;
  leaseExpiresAt: string | null;
  updatedAt: string;
}>;

export type EnrichmentMemberAttemptFact = Readonly<{
  attemptId: string;
  membershipId: string;
  workItemId: string;
  generation: number;
  attemptNumber: number;
  status: "pending" | "processing" | "succeeded" | "failed";
  outcome:
    | "verified_personal"
    | "work_only"
    | "unverified"
    | "not_found"
    | "invalid"
    | "error"
    | null;
  errorCode:
    (typeof enrichmentProviderFailureCodes)[number] | "ambiguous" | null;
  identityMatch: "matched" | "none" | "uncertain" | null;
  requestedAt: string;
  completedAt: string | null;
}>;

/** SQL owns the same current-generation predicate used by M7's order before LIMIT. */
export type EnrichmentMemberFailureFact =
  | Readonly<{ kind: "none" }>
  | Readonly<{
      kind: "work";
      reasonCode: EnrichmentHaltCode | EnrichmentWorkFailureCode;
    }>
  | Readonly<{
      kind: "attempt";
      attemptId: string;
      reasonCode: NonNullable<EnrichmentMemberAttemptFact["errorCode"]>;
    }>;

export type EnrichmentMemberDetail = Readonly<{
  membershipId: string;
  /** Null is legitimate for a successful prior-generation membership after siblings retry. */
  currentWork: EnrichmentMemberWorkFact | null;
  attemptCount: number;
  currentGenerationAttemptCount: number;
  /** Latest same-membership history is diagnostic; it cannot alone establish current failure. */
  latestAttempt: EnrichmentMemberAttemptFact | null;
  failure: EnrichmentMemberFailureFact;
}>;

export type EnrichmentMemberFacets = CampaignMemberEnrichmentFacetRead &
  Readonly<{
    schemaVersion: 1;
    companyId: string;
    roleId: string;
    campaignId: string;
    observedAt: string;
    pendingSlowAfterMinutes: number;
    /** Full-scope minimum summaries, not rich history hydration. */
    members: readonly (CampaignMemberEnrichmentSummaryRow &
      Readonly<{ batchId: string }>)[];
    batches: readonly EnrichmentBatchFacet[];
    /** Exactly the requested protected-page IDs, including an empty out-of-range page. */
    details: readonly EnrichmentMemberDetail[];
    summary: Readonly<{
      failedCount: number;
      stillFindingCount: number;
      productFigure: EnrichmentProductFigureOperands;
    }>;
  }>;

function nullableUuid(input: unknown): input is string | null {
  return input === null || enrichmentUuid(input);
}
function atOrBefore(input: unknown, observedAt: string): input is string {
  return enrichmentTimestamp(input) && input <= observedAt;
}
function nullableTime(input: unknown): input is string | null {
  return input === null || enrichmentTimestamp(input);
}
function parseRetry(input: unknown): EnrichmentBatchRetryEligibility | null {
  if (
    !enrichmentRecord(input, [
      "kind",
      "expectedGeneration",
      "reasonCode",
      "retryAfter",
    ]) ||
    !enrichmentNatural(input.expectedGeneration)
  )
    return null;
  if (
    input.kind === "allowed" &&
    input.reasonCode === null &&
    input.retryAfter === null
  )
    return {
      kind: "allowed",
      expectedGeneration: input.expectedGeneration,
      reasonCode: null,
      retryAfter: null,
    };
  if (
    input.kind === "after" &&
    input.reasonCode === "retry_budget" &&
    enrichmentTimestamp(input.retryAfter)
  )
    return {
      kind: "after",
      expectedGeneration: input.expectedGeneration,
      reasonCode: "retry_budget",
      retryAfter: input.retryAfter,
    };
  if (
    input.kind === "unavailable" &&
    enrichmentEnum(input.reasonCode, [
      "recovering",
      "batch_in_progress",
      "nothing_to_retry",
      "not_found",
      "invalid_request",
    ]) &&
    input.retryAfter === null
  )
    return {
      kind: "unavailable",
      expectedGeneration: input.expectedGeneration,
      reasonCode: input.reasonCode,
      retryAfter: null,
    };
  return null;
}
function parseHalt(
  input: unknown,
  observedAt: string,
): EnrichmentBatchFacet["halt"] | undefined {
  if (input === null) return null;
  return enrichmentRecord(input, ["reasonCode", "haltedAt"]) &&
    enrichmentEnum(input.reasonCode, enrichmentHaltCodes) &&
    atOrBefore(input.haltedAt, observedAt)
    ? { reasonCode: input.reasonCode, haltedAt: input.haltedAt }
    : undefined;
}
function parseBatch(
  input: unknown,
  campaignId: string,
  observedAt: string,
): EnrichmentBatchFacet | null {
  if (
    !enrichmentRecord(input, [
      "batchId",
      "generation",
      "requestOutboxId",
      "generationStartedAt",
      "registeredAt",
      "parentClaimedAt",
      "halt",
      "memberCount",
      "pendingCount",
      "failedCount",
      "stillFindingCount",
      "retryableMemberCount",
      "activeAttemptCount",
      "retryEligibility",
      "productFigure",
    ]) ||
    !enrichmentUuid(input.batchId) ||
    !enrichmentNatural(input.generation) ||
    !nullableUuid(input.requestOutboxId) ||
    !atOrBefore(input.generationStartedAt, observedAt) ||
    !(
      input.registeredAt === null || atOrBefore(input.registeredAt, observedAt)
    ) ||
    !(
      input.parentClaimedAt === null ||
      atOrBefore(input.parentClaimedAt, observedAt)
    ) ||
    !enrichmentNatural(input.memberCount) ||
    input.memberCount < 1 ||
    input.memberCount > 500 ||
    !enrichmentNatural(input.pendingCount) ||
    !enrichmentNatural(input.failedCount) ||
    !enrichmentNatural(input.stillFindingCount) ||
    !enrichmentNatural(input.retryableMemberCount) ||
    !enrichmentNatural(input.activeAttemptCount)
  )
    return null;
  const halt = parseHalt(input.halt, observedAt);
  const retryEligibility = parseRetry(input.retryEligibility);
  const productFigure = parseEnrichmentProductFigureOperands(
    input.productFigure,
  );
  if (
    halt === undefined ||
    retryEligibility === null ||
    productFigure === null ||
    productFigure.scope.kind !== "batch" ||
    productFigure.scope.campaignId !== campaignId ||
    productFigure.scope.batchId !== input.batchId ||
    productFigure.publishedCount !== input.memberCount ||
    input.pendingCount > input.memberCount ||
    input.failedCount > input.pendingCount ||
    input.stillFindingCount !== input.pendingCount - input.failedCount ||
    input.retryableMemberCount > input.failedCount ||
    input.activeAttemptCount > input.memberCount ||
    retryEligibility.expectedGeneration !== input.generation ||
    (input.registeredAt !== null &&
      (input.requestOutboxId === null ||
        input.registeredAt < input.generationStartedAt)) ||
    (input.parentClaimedAt !== null &&
      (input.registeredAt === null ||
        input.parentClaimedAt < input.registeredAt)) ||
    (input.requestOutboxId === null && input.generation !== 0)
  )
    return null;
  if (
    retryEligibility.kind !== "unavailable" &&
    (input.generation === Number.MAX_SAFE_INTEGER ||
      input.requestOutboxId === null ||
      input.registeredAt === null ||
      input.pendingCount === 0 ||
      input.retryableMemberCount !== input.pendingCount ||
      input.activeAttemptCount !== 0)
  )
    return null;
  if (
    retryEligibility.kind === "after" &&
    (retryEligibility.retryAfter === null ||
      retryEligibility.retryAfter <= observedAt)
  )
    return null;
  if (
    retryEligibility.reasonCode === "nothing_to_retry" &&
    input.pendingCount !== 0
  )
    return null;
  return {
    batchId: input.batchId,
    generation: input.generation,
    requestOutboxId: input.requestOutboxId,
    generationStartedAt: input.generationStartedAt,
    registeredAt: input.registeredAt,
    parentClaimedAt: input.parentClaimedAt,
    halt,
    memberCount: input.memberCount,
    pendingCount: input.pendingCount,
    failedCount: input.failedCount,
    stillFindingCount: input.stillFindingCount,
    retryableMemberCount: input.retryableMemberCount,
    activeAttemptCount: input.activeAttemptCount,
    retryEligibility,
    productFigure,
  };
}

function parseWork(
  input: unknown,
  observedAt: string,
): EnrichmentMemberWorkFact | null {
  if (
    !enrichmentRecord(input, [
      "workItemId",
      "membershipId",
      "generation",
      "requestOutboxId",
      "state",
      "reasonCode",
      "currentAttemptId",
      "nextEligibleAt",
      "leaseExpiresAt",
      "updatedAt",
    ]) ||
    !enrichmentUuid(input.workItemId) ||
    !enrichmentUuid(input.membershipId) ||
    !enrichmentNatural(input.generation) ||
    !enrichmentUuid(input.requestOutboxId) ||
    !nullableUuid(input.currentAttemptId) ||
    !nullableTime(input.nextEligibleAt) ||
    !nullableTime(input.leaseExpiresAt) ||
    !atOrBefore(input.updatedAt, observedAt)
  )
    return null;
  let reason: EnrichmentMemberWorkFact["reasonCode"];
  const state = input.state;
  if (
    (state === "queued" || state === "processing" || state === "completed") &&
    input.reasonCode === null
  )
    reason = null;
  else if (
    state === "waiting" &&
    enrichmentEnum(input.reasonCode, enrichmentWaitCodes)
  )
    reason = input.reasonCode;
  else if (
    state === "miss" &&
    enrichmentEnum(input.reasonCode, [
      "unverified",
      "invalid",
      "work_only",
      "not_found",
    ])
  )
    reason = input.reasonCode;
  else if (state === "blocked" && input.reasonCode === "suppressed")
    reason = input.reasonCode;
  else if (
    state === "held" &&
    enrichmentEnum(input.reasonCode, enrichmentHaltCodes)
  )
    reason = input.reasonCode;
  else if (
    state === "failed" &&
    enrichmentEnum(input.reasonCode, enrichmentWorkFailureCodes)
  )
    reason = input.reasonCode;
  else return null;
  if (
    state === "processing"
      ? input.currentAttemptId === null || input.leaseExpiresAt === null
      : input.leaseExpiresAt !== null
  )
    return null;
  if (
    state === "waiting"
      ? input.nextEligibleAt === null
      : state !== "failed" && input.nextEligibleAt !== null
  )
    return null;
  return {
    workItemId: input.workItemId,
    membershipId: input.membershipId,
    generation: input.generation,
    requestOutboxId: input.requestOutboxId,
    state,
    reasonCode: reason,
    currentAttemptId: input.currentAttemptId,
    nextEligibleAt: input.nextEligibleAt,
    leaseExpiresAt: input.leaseExpiresAt,
    updatedAt: input.updatedAt,
  };
}
function parseAttempt(
  input: unknown,
  observedAt: string,
): EnrichmentMemberAttemptFact | null {
  if (
    !enrichmentRecord(input, [
      "attemptId",
      "membershipId",
      "workItemId",
      "generation",
      "attemptNumber",
      "status",
      "outcome",
      "errorCode",
      "identityMatch",
      "requestedAt",
      "completedAt",
    ]) ||
    !enrichmentUuid(input.attemptId) ||
    !enrichmentUuid(input.membershipId) ||
    !enrichmentUuid(input.workItemId) ||
    !enrichmentNatural(input.generation) ||
    !enrichmentNatural(input.attemptNumber) ||
    input.attemptNumber < 1 ||
    !atOrBefore(input.requestedAt, observedAt) ||
    !(
      input.completedAt === null || atOrBefore(input.completedAt, observedAt)
    ) ||
    (input.completedAt !== null && input.completedAt < input.requestedAt)
  )
    return null;
  const common = {
    attemptId: input.attemptId,
    membershipId: input.membershipId,
    workItemId: input.workItemId,
    generation: input.generation,
    attemptNumber: input.attemptNumber,
    requestedAt: input.requestedAt,
  };
  if (
    (input.status === "pending" || input.status === "processing") &&
    input.completedAt === null &&
    input.outcome === null &&
    input.errorCode === null &&
    input.identityMatch === null
  )
    return {
      ...common,
      status: input.status,
      completedAt: null,
      outcome: null,
      errorCode: null,
      identityMatch: null,
    };
  if (
    input.status === "failed" &&
    input.completedAt !== null &&
    input.outcome === "error" &&
    input.identityMatch === null &&
    enrichmentEnum(input.errorCode, [
      ...enrichmentProviderFailureCodes,
      "ambiguous",
    ])
  )
    return {
      ...common,
      status: "failed",
      completedAt: input.completedAt,
      outcome: "error",
      errorCode: input.errorCode,
      identityMatch: null,
    };
  if (
    input.status === "succeeded" &&
    input.completedAt !== null &&
    input.errorCode === null &&
    enrichmentEnum(input.outcome, [
      "verified_personal",
      "work_only",
      "unverified",
      "not_found",
      "invalid",
    ]) &&
    enrichmentEnum(input.identityMatch, ["matched", "none", "uncertain"]) &&
    (input.identityMatch === "matched" || input.outcome === "not_found")
  )
    return {
      ...common,
      status: "succeeded",
      completedAt: input.completedAt,
      outcome: input.outcome,
      errorCode: null,
      identityMatch: input.identityMatch,
    };
  return null;
}
function parseFailure(input: unknown): EnrichmentMemberFailureFact | null {
  if (enrichmentRecord(input, ["kind"]) && input.kind === "none")
    return { kind: "none" };
  if (
    enrichmentRecord(input, ["kind", "reasonCode"]) &&
    input.kind === "work" &&
    enrichmentEnum(input.reasonCode, [
      ...enrichmentHaltCodes,
      ...enrichmentWorkFailureCodes,
    ])
  )
    return { kind: "work", reasonCode: input.reasonCode };
  if (
    enrichmentRecord(input, ["kind", "attemptId", "reasonCode"]) &&
    input.kind === "attempt" &&
    enrichmentUuid(input.attemptId) &&
    enrichmentEnum(input.reasonCode, [
      ...enrichmentProviderFailureCodes,
      "ambiguous",
    ])
  )
    return {
      kind: "attempt",
      attemptId: input.attemptId,
      reasonCode: input.reasonCode,
    };
  return null;
}

function parseDetail(
  input: unknown,
  member: EnrichmentMemberFacets["members"][number],
  batch: EnrichmentBatchFacet,
  observedAt: string,
): EnrichmentMemberDetail | null {
  if (
    !enrichmentRecord(input, [
      "membershipId",
      "currentWork",
      "attemptCount",
      "currentGenerationAttemptCount",
      "latestAttempt",
      "failure",
    ]) ||
    input.membershipId !== member.membershipId ||
    !enrichmentNatural(input.attemptCount) ||
    !enrichmentNatural(input.currentGenerationAttemptCount) ||
    input.currentGenerationAttemptCount > input.attemptCount
  )
    return null;
  const currentWork =
    input.currentWork === null
      ? null
      : parseWork(input.currentWork, observedAt);
  const latestAttempt =
    input.latestAttempt === null
      ? null
      : parseAttempt(input.latestAttempt, observedAt);
  const failure = parseFailure(input.failure);
  if (
    (currentWork === null && input.currentWork !== null) ||
    (latestAttempt === null && input.latestAttempt !== null) ||
    failure === null ||
    (latestAttempt === null) !== (input.attemptCount === 0) ||
    (currentWork === null && input.currentGenerationAttemptCount !== 0)
  )
    return null;
  if (
    currentWork !== null &&
    (currentWork.membershipId !== member.membershipId ||
      currentWork.generation !== batch.generation ||
      currentWork.requestOutboxId !== batch.requestOutboxId)
  )
    return null;
  if (
    latestAttempt !== null &&
    (latestAttempt.membershipId !== member.membershipId ||
      latestAttempt.generation > batch.generation ||
      (latestAttempt.generation === batch.generation) !==
        input.currentGenerationAttemptCount > 0)
  )
    return null;
  if (
    currentWork?.currentAttemptId != null &&
    (latestAttempt === null ||
      latestAttempt.attemptId !== currentWork.currentAttemptId ||
      latestAttempt.workItemId !== currentWork.workItemId ||
      latestAttempt.generation !== batch.generation)
  )
    return null;
  if (
    currentWork !== null &&
    (currentWork.currentAttemptId === null) !==
      (input.currentGenerationAttemptCount === 0)
  )
    return null;
  if (
    currentWork?.state === "processing" &&
    latestAttempt?.status !== "processing" &&
    latestAttempt?.status !== "pending"
  )
    return null;
  if (
    (latestAttempt?.status === "processing" ||
      latestAttempt?.status === "pending") &&
    (latestAttempt.generation !== batch.generation ||
      currentWork?.state !== "processing")
  )
    return null;
  const failed = member.summary?.bucket === "failed";
  if ((failure.kind !== "none") !== failed) return null;
  if (
    failure.kind === "work" &&
    (currentWork === null ||
      (currentWork.state !== "failed" && currentWork.state !== "held") ||
      currentWork.reasonCode !== failure.reasonCode)
  )
    return null;
  if (
    failure.kind === "attempt" &&
    (currentWork?.state !== "waiting" ||
      latestAttempt?.status !== "failed" ||
      currentWork.currentAttemptId !== failure.attemptId ||
      latestAttempt.attemptId !== failure.attemptId ||
      latestAttempt.errorCode !== failure.reasonCode)
  )
    return null;
  if (
    member.baseStatus === "pending_enrichment" &&
    currentWork !== null &&
    (currentWork.state === "failed" || currentWork.state === "held") &&
    failure.kind !== "work"
  )
    return null;
  if (
    member.baseStatus === "pending_enrichment" &&
    currentWork?.state === "waiting" &&
    latestAttempt?.status === "failed" &&
    currentWork.currentAttemptId === latestAttempt.attemptId &&
    failure.kind !== "attempt"
  )
    return null;
  return {
    membershipId: member.membershipId,
    currentWork,
    attemptCount: input.attemptCount,
    currentGenerationAttemptCount: input.currentGenerationAttemptCount,
    latestAttempt,
    failure,
  };
}

/** Strict content-free read boundary. SQL, not this parser, selects scopes, history and current failure. */
export function parseEnrichmentMemberFacets(
  input: unknown,
  queryInput: unknown,
): CampaignMembersOptionalRead<EnrichmentMemberFacets> | null {
  const query = parseEnrichmentMemberFacetsQuery(queryInput);
  if (query === null) return null;
  if (enrichmentRecord(input, ["kind"]) && input.kind === "unavailable")
    return { kind: "unavailable" };
  if (!enrichmentRecord(input, ["kind", "value"]) || input.kind !== "available")
    return null;
  const value = input.value;
  if (
    !enrichmentRecord(value, [
      "schemaVersion",
      "companyId",
      "roleId",
      "campaignId",
      "observedAt",
      "pendingSlowAfterMinutes",
      "members",
      "batches",
      "details",
      "summary",
    ]) ||
    value.schemaVersion !== 1 ||
    !enrichmentUuid(value.companyId) ||
    !enrichmentUuid(value.roleId) ||
    value.campaignId !== query.campaignId ||
    !enrichmentTimestamp(value.observedAt) ||
    !enrichmentNatural(value.pendingSlowAfterMinutes) ||
    value.pendingSlowAfterMinutes < 1 ||
    !Array.isArray(value.members) ||
    !Array.isArray(value.batches) ||
    !Array.isArray(value.details) ||
    !enrichmentRecord(value.summary, [
      "failedCount",
      "stillFindingCount",
      "productFigure",
    ]) ||
    !enrichmentNatural(value.summary.failedCount) ||
    !enrichmentNatural(value.summary.stillFindingCount)
  )
    return null;
  const productFigure = parseEnrichmentProductFigureOperands(
    value.summary.productFigure,
  );
  if (
    productFigure === null ||
    productFigure.scope.kind !== "campaign" ||
    productFigure.scope.campaignId !== query.campaignId ||
    productFigure.publishedCount !== value.members.length
  )
    return null;
  const batches = new Map<string, EnrichmentBatchFacet>();
  for (const inputBatch of value.batches) {
    const batch = parseBatch(inputBatch, query.campaignId, value.observedAt);
    if (batch === null || batches.has(batch.batchId)) return null;
    batches.set(batch.batchId, batch);
  }
  const members = new Map<string, EnrichmentMemberFacets["members"][number]>();
  const batchCounts = new Map<
    string,
    { total: number; pending: number; failed: number; blocked: number }
  >();
  for (const row of value.members) {
    if (
      !enrichmentRecord(row, [
        "membershipId",
        "batchId",
        "baseStatus",
        "summary",
      ]) ||
      !enrichmentUuid(row.membershipId) ||
      !enrichmentUuid(row.batchId) ||
      !batches.has(row.batchId) ||
      members.has(row.membershipId) ||
      !enrichmentEnum(row.baseStatus, campaignMembershipStatuses)
    )
      return null;
    let summary: CampaignMemberEnrichmentSummaryRow["summary"] = null;
    if (row.baseStatus === "pending_enrichment") {
      if (
        !enrichmentRecord(row.summary, ["baseStatus", "bucket"]) ||
        row.summary.baseStatus !== row.baseStatus ||
        !enrichmentEnum(row.summary.bucket, ["failed", "still_finding"])
      )
        return null;
      summary = {
        baseStatus: "pending_enrichment",
        bucket: row.summary.bucket,
      };
    } else if (row.summary !== null) return null;
    members.set(row.membershipId, {
      membershipId: row.membershipId,
      batchId: row.batchId,
      baseStatus: row.baseStatus,
      summary,
    });
    const counts = batchCounts.get(row.batchId) ?? {
      total: 0,
      pending: 0,
      failed: 0,
      blocked: 0,
    };
    counts.total++;
    if (row.baseStatus === "pending_enrichment") counts.pending++;
    if (summary?.bucket === "failed") counts.failed++;
    if (row.baseStatus === "blocked") counts.blocked++;
    batchCounts.set(row.batchId, counts);
  }
  let totalFailed = 0;
  let totalPending = 0;
  let totalExcluded = 0;
  let totalVerified = 0;
  let totalMissingHistory = 0;
  for (const batch of batches.values()) {
    const counts = batchCounts.get(batch.batchId);
    if (
      !counts ||
      counts.total !== batch.memberCount ||
      counts.pending !== batch.pendingCount ||
      counts.failed !== batch.failedCount ||
      batch.productFigure.excludedCount < counts.blocked
    )
      return null;
    totalFailed += counts.failed;
    totalPending += counts.pending;
    totalExcluded += batch.productFigure.excludedCount;
    totalVerified += batch.productFigure.verifiedCount;
    totalMissingHistory += batch.productFigure.missingHistoryCount;
  }
  if (
    value.summary.failedCount !== totalFailed ||
    value.summary.stillFindingCount !== totalPending - totalFailed ||
    productFigure.excludedCount !== totalExcluded ||
    productFigure.verifiedCount !== totalVerified ||
    productFigure.missingHistoryCount !== totalMissingHistory
  )
    return null;
  if (value.details.length !== query.pageMembershipIds.length) return null;
  const requested = new Set(query.pageMembershipIds);
  const seen = new Set<string>();
  const details: EnrichmentMemberDetail[] = [];
  for (const row of value.details) {
    if (
      typeof row !== "object" ||
      row === null ||
      !("membershipId" in row) ||
      !enrichmentUuid(row.membershipId) ||
      !requested.has(row.membershipId) ||
      seen.has(row.membershipId)
    )
      return null;
    const member = members.get(row.membershipId);
    const batch = member && batches.get(member.batchId);
    if (!member || !batch) return null;
    const detail = parseDetail(row, member, batch, value.observedAt);
    if (detail === null) return null;
    seen.add(row.membershipId);
    details.push(detail);
  }
  // The page is not a denominator, but its contained facts cannot contradict the
  // independent whole-batch aggregates. SQL remains the complete-set authority.
  for (const batch of batches.values()) {
    let retryable = 0;
    let nonretryablePending = 0;
    let active = 0;
    for (const detail of details) {
      const member = members.get(detail.membershipId);
      if (member?.batchId !== batch.batchId) continue;
      if (member.baseStatus === "pending_enrichment") {
        if (
          detail.currentWork?.state === "failed" ||
          detail.currentWork?.state === "held"
        )
          retryable++;
        else nonretryablePending++;
      }
      if (
        detail.latestAttempt?.status === "pending" ||
        detail.latestAttempt?.status === "processing"
      )
        active++;
    }
    if (
      retryable > batch.retryableMemberCount ||
      nonretryablePending > batch.pendingCount - batch.retryableMemberCount ||
      active > batch.activeAttemptCount
    )
      return null;
  }
  return {
    kind: "available",
    value: {
      schemaVersion: 1,
      companyId: value.companyId,
      roleId: value.roleId,
      campaignId: query.campaignId,
      observedAt: value.observedAt,
      pendingSlowAfterMinutes: value.pendingSlowAfterMinutes,
      members: [...members.values()],
      batches: [...batches.values()],
      details,
      summary: {
        failedCount: totalFailed,
        stillFindingCount: totalPending - totalFailed,
        productFigure,
      },
    },
  };
}
