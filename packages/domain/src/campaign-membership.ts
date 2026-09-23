import {
  publicationExactKeys,
  publicationRecord,
  publicationSha256,
  publicationUuid,
} from "./publication-validation.ts";

export const campaignMembershipStatuses = Object.freeze([
  "pending_enrichment",
  "email_eligible",
  "linkedin_only",
  "blocked",
  "enrolled",
  "completed",
] as const);
export type CampaignMembershipStatus =
  (typeof campaignMembershipStatuses)[number];

export type CampaignMembersCampaignStatus =
  "draft" | "ready" | "launched" | "paused" | "archived";

export const campaignMemberBlockedReasons = Object.freeze([
  "suppressed",
  "send_check_blocked",
  "send_check_unavailable",
  "lead_rejected",
  "email_bounced",
] as const);
export type CampaignMemberBlockedReason =
  (typeof campaignMemberBlockedReasons)[number];

export const campaignPublicationExclusionReasons = Object.freeze([
  "suppressed",
  "already_published",
  "not_in_ready_pool",
  "scoring_incomplete",
] as const);
export type CampaignPublicationExclusionReason =
  (typeof campaignPublicationExclusionReasons)[number];
export type CampaignPublicationExclusionsV1 = Readonly<{
  schemaVersion: 1;
  excluded: readonly Readonly<{
    candidacyId: string;
    reason: CampaignPublicationExclusionReason;
  }>[];
}>;

export type CampaignPublicationRequest = Readonly<{
  roleId: string;
  candidacyIds: readonly string[];
  idempotencyKey: string;
}>;

export function isCampaignMembershipStatus(
  value: unknown,
): value is CampaignMembershipStatus {
  return (
    typeof value === "string" &&
    campaignMembershipStatuses.some((status) => status === value)
  );
}

export function isCampaignMemberBlockedReason(
  value: unknown,
): value is CampaignMemberBlockedReason {
  return (
    typeof value === "string" &&
    campaignMemberBlockedReasons.some((reason) => reason === value)
  );
}

export function parseCampaignPublicationExclusionsV1(
  value: unknown,
): CampaignPublicationExclusionsV1 | null {
  if (
    !publicationRecord(value) ||
    !publicationExactKeys(value, ["schemaVersion", "excluded"]) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.excluded) ||
    value.excluded.length > 500
  )
    return null;
  const excluded: {
    candidacyId: string;
    reason: CampaignPublicationExclusionReason;
  }[] = [];
  const seen = new Set<string>();
  for (const item of value.excluded) {
    if (
      !publicationRecord(item) ||
      !publicationExactKeys(item, ["candidacyId", "reason"]) ||
      !publicationUuid(item.candidacyId)
    )
      return null;
    const reason = campaignPublicationExclusionReasons.find(
      (reason) => reason === item.reason,
    );
    const candidacyId = item.candidacyId.toLowerCase();
    if (reason === undefined || seen.has(candidacyId)) return null;
    seen.add(candidacyId);
    excluded.push(Object.freeze({ candidacyId, reason }));
  }
  return Object.freeze({ schemaVersion: 1, excluded: Object.freeze(excluded) });
}

export function parseCampaignPublicationRequest(
  value: unknown,
): CampaignPublicationRequest | null {
  if (
    !publicationRecord(value) ||
    !publicationExactKeys(value, [
      "roleId",
      "candidacyIds",
      "idempotencyKey",
    ]) ||
    !publicationUuid(value.roleId) ||
    !publicationUuid(value.idempotencyKey) ||
    !Array.isArray(value.candidacyIds) ||
    value.candidacyIds.length < 1 ||
    value.candidacyIds.length > 500
  )
    return null;
  const ids: string[] = [];
  for (const id of value.candidacyIds) {
    if (!publicationUuid(id)) return null;
    ids.push(id.toLowerCase());
  }
  if (new Set(ids).size !== ids.length) return null;
  return Object.freeze({
    roleId: value.roleId.toLowerCase(),
    candidacyIds: Object.freeze(ids.toSorted()),
    idempotencyKey: value.idempotencyKey.toLowerCase(),
  });
}

/** SQL hashes this compact, UUID-sorted array; neither caller order nor request key changes selection identity. */
export function canonicalCampaignPublicationSelection(
  request: CampaignPublicationRequest,
): string {
  const parsed = parseCampaignPublicationRequest(request);
  if (parsed === null)
    throw new TypeError("Invalid campaign publication request");
  return JSON.stringify(parsed.candidacyIds);
}

export async function checksumCampaignPublicationSelection(
  request: CampaignPublicationRequest,
): Promise<string> {
  return publicationSha256(canonicalCampaignPublicationSelection(request));
}

export type CampaignMembershipState = Readonly<{
  status: CampaignMembershipStatus;
  blockedReason: CampaignMemberBlockedReason | null;
}>;

export function parseCampaignMembershipState(
  value: unknown,
): CampaignMembershipState | null {
  if (
    !publicationRecord(value) ||
    !publicationExactKeys(value, ["status", "blockedReason"]) ||
    !isCampaignMembershipStatus(value.status) ||
    (value.blockedReason !== null &&
      !isCampaignMemberBlockedReason(value.blockedReason)) ||
    (value.status === "blocked" && value.blockedReason === null)
  )
    return null;
  return Object.freeze({
    status: value.status,
    blockedReason: value.blockedReason,
  });
}

/** Mirrors the selected-address obligations; it does not assert that an address is verified or safe to send. */
export function campaignMembershipSelectionIsCoherent(
  state: CampaignMembershipState,
  selectedContactMethodId: string | null,
  linkedinOnlyAt: string | null,
): boolean {
  if (
    parseCampaignMembershipState(state) === null ||
    (selectedContactMethodId !== null &&
      !publicationUuid(selectedContactMethodId))
  )
    return false;
  if (
    state.blockedReason === "email_bounced" &&
    selectedContactMethodId !== null
  )
    return false;
  if (state.status === "email_eligible")
    return selectedContactMethodId !== null;
  if (state.status === "linkedin_only")
    return (
      selectedContactMethodId === null &&
      linkedinOnlyAt !== null &&
      Number.isFinite(Date.parse(linkedinOnlyAt))
    );
  return true;
}

export const campaignMemberSummaryBuckets = Object.freeze([
  "email_eligible",
  "still_finding",
  "failed",
  "linkedin_only",
  "blocked",
  "bounced",
  "queued",
  "in_sequence",
  "replied",
  "no_response",
  "stopped",
  "status_unavailable",
] as const);
export type CampaignMemberSummaryBucket =
  (typeof campaignMemberSummaryBuckets)[number];
export type CampaignMemberBucketProjection = Readonly<{
  bucket: CampaignMemberSummaryBucket;
  refinement: "available" | "unavailable" | "not_required";
}>;
export type CampaignMemberEnrichmentSummaryFacet = Readonly<{
  baseStatus: "pending_enrichment";
  bucket: "still_finding" | "failed";
}>;
export type CampaignMemberSendingSummaryFacet = Readonly<{
  baseStatus: "email_eligible" | "enrolled" | "completed";
  bucket: "queued" | "in_sequence" | "replied" | "no_response" | "stopped";
}>;

const unavailableBucket: CampaignMemberBucketProjection = Object.freeze({
  bucket: "status_unavailable",
  refinement: "unavailable",
});

function refinementMatches(
  value: unknown,
  baseStatus: CampaignMembershipStatus,
): value is Record<string, unknown> {
  return (
    publicationRecord(value) &&
    publicationExactKeys(value, ["baseStatus", "bucket"]) &&
    value.baseStatus === baseStatus
  );
}

/** Only a summary refinement crosses this seam; provider states and capability evidence remain sibling-owned. */
export function projectCampaignMemberBucket(
  input: Readonly<{
    member: CampaignMembershipState;
    campaignStatus: CampaignMembersCampaignStatus;
    enrichment: unknown;
    sending: unknown;
  }>,
): CampaignMemberBucketProjection {
  const state = parseCampaignMembershipState(input.member);
  if (
    state === null ||
    !["draft", "ready", "launched", "paused", "archived"].includes(
      input.campaignStatus,
    )
  )
    return unavailableBucket;
  if (state.status === "blocked")
    return Object.freeze({
      bucket: state.blockedReason === "email_bounced" ? "bounced" : "blocked",
      refinement: "not_required",
    });
  if (state.status === "linkedin_only")
    return Object.freeze({
      bucket: "linkedin_only",
      refinement: "not_required",
    });
  if (state.status === "pending_enrichment") {
    // The stored status proves finding, but no absent facet proves failure or a slow threshold.
    if (input.enrichment === null)
      return Object.freeze({
        bucket: "still_finding",
        refinement: "unavailable",
      });
    if (
      !refinementMatches(input.enrichment, state.status) ||
      (input.enrichment.bucket !== "still_finding" &&
        input.enrichment.bucket !== "failed")
    )
      return unavailableBucket;
    return Object.freeze({
      bucket: input.enrichment.bucket,
      refinement: "available",
    });
  }
  if (
    state.status === "email_eligible" &&
    (input.campaignStatus === "draft" || input.campaignStatus === "ready")
  )
    return Object.freeze({
      bucket: "email_eligible",
      refinement: "not_required",
    });
  if (!refinementMatches(input.sending, state.status)) return unavailableBucket;
  const bucket = input.sending.bucket;
  if (
    (state.status === "email_eligible" && bucket === "queued") ||
    (state.status === "enrolled" && bucket === "in_sequence") ||
    (state.status === "completed" &&
      (bucket === "replied" ||
        bucket === "no_response" ||
        bucket === "stopped"))
  )
    return Object.freeze({ bucket, refinement: "available" });
  return unavailableBucket;
}

export type CampaignMemberSummaryCounts = Readonly<
  Record<CampaignMemberSummaryBucket, number>
>;

/** Use for a complete scoped snapshot, never to infer whole-Role totals from one visible page. */
export function countCampaignMemberBuckets(
  members: readonly Readonly<{
    membershipId: string;
    projection: CampaignMemberBucketProjection;
  }>[],
): CampaignMemberSummaryCounts {
  const counts = {
    email_eligible: 0,
    still_finding: 0,
    failed: 0,
    linkedin_only: 0,
    blocked: 0,
    bounced: 0,
    queued: 0,
    in_sequence: 0,
    replied: 0,
    no_response: 0,
    stopped: 0,
    status_unavailable: 0,
  };
  const seen = new Set<string>();
  for (const member of members) {
    if (
      !publicationUuid(member.membershipId) ||
      seen.has(member.membershipId.toLowerCase()) ||
      !campaignMemberSummaryBuckets.some(
        (bucket) => bucket === member.projection.bucket,
      )
    )
      throw new TypeError("Invalid or duplicate campaign member summary input");
    seen.add(member.membershipId.toLowerCase());
    counts[member.projection.bucket] += 1;
  }
  return Object.freeze(counts);
}
