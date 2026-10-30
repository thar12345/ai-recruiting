import type {
  CampaignMemberRow,
  CampaignMembersSnapshot,
  EnrichmentBatchFacet,
  EnrichmentMemberDetail,
  EnrichmentMemberFacets,
  SendingMemberEnrollment,
  SendingMemberFacetRow,
  SendingMemberFacets,
} from "@provena/application";
import {
  countCampaignMemberBuckets,
  projectCampaignMemberBucket,
} from "@provena/domain";

export const membersRoleId = "00000000-0000-4000-8000-000000000301";
export const membersBatchId = "00000000-0000-4000-8000-000000000401";
/** The membership `memberFixture(1)` carries, shared with the facet fixtures. */
export const membersMembershipId = "10000000-0000-4000-8000-000000000001";
export const membersNow = new Date("2026-09-07T12:00:00.000Z");
export const membersCampaignId = "00000000-0000-4000-8000-000000000501";

export function memberFixture(
  index: number,
  overrides: Partial<CampaignMemberRow> = {},
): CampaignMemberRow {
  const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  return {
    membershipId: id,
    candidacyId: id,
    personId: id,
    status: "pending_enrichment",
    blockedReason: null,
    fullName: `Synthetic candidate ${index}`,
    currentTitle: "Engineer",
    currentCompanyName: "Synthetic Company",
    publishedAt: new Date("2026-09-07T11:40:00.000Z"),
    enrichmentCompletedAt: null,
    linkedinOnlyAt: null,
    batchId: membersBatchId,
    batchConfirmedAt: new Date("2026-09-07T11:40:00.000Z"),
    exportId: null,
    exportedAt: null,
    otherRoleTitle: null,
    ...overrides,
  };
}

const facetObservedAt = "2026-09-07T12:00:00.000Z";

export function enrichmentBatchFixture(
  overrides: Partial<EnrichmentBatchFacet> = {},
): EnrichmentBatchFacet {
  return {
    batchId: membersBatchId,
    generation: 1,
    requestOutboxId: "00000000-0000-4000-8000-000000000601",
    generationStartedAt: "2026-09-07T11:40:00.000Z",
    registeredAt: "2026-09-07T11:40:01.000Z",
    parentClaimedAt: "2026-09-07T11:40:02.000Z",
    halt: null,
    memberCount: 1,
    pendingCount: 1,
    failedCount: 0,
    stillFindingCount: 1,
    retryableMemberCount: 0,
    activeAttemptCount: 0,
    retryEligibility: {
      kind: "unavailable",
      expectedGeneration: 1,
      reasonCode: "batch_in_progress",
      retryAfter: null,
    },
    productFigure: {
      schemaVersion: 1,
      scope: {
        kind: "batch",
        campaignId: "00000000-0000-4000-8000-000000000501",
        batchId: membersBatchId,
      },
      publishedCount: 1,
      excludedCount: 0,
      verifiedCount: 0,
      missingHistoryCount: 0,
    },
    ...overrides,
  };
}

/**
 * A batch whose one member has failed and is retryable. The Enrichment parser
 * only accepts a non-`unavailable` eligibility on exactly this shape, so tests
 * cannot offer Retry on a batch the real reader would refuse.
 */
export function enrichmentRetryableBatchFixture(
  retryEligibility: EnrichmentBatchFacet["retryEligibility"],
  overrides: Partial<EnrichmentBatchFacet> = {},
): EnrichmentBatchFacet {
  return enrichmentBatchFixture({
    generation: retryEligibility.expectedGeneration,
    pendingCount: 1,
    failedCount: 1,
    stillFindingCount: 0,
    retryableMemberCount: 1,
    activeAttemptCount: 0,
    retryEligibility,
    ...overrides,
  });
}

export function enrichmentDetailFixture(
  membershipId: string,
  overrides: Partial<EnrichmentMemberDetail> = {},
): EnrichmentMemberDetail {
  return {
    membershipId,
    currentWork: null,
    attemptCount: 0,
    currentGenerationAttemptCount: 0,
    latestAttempt: null,
    failure: { kind: "none" },
    ...overrides,
  };
}

const stillFindingMember = {
  membershipId: membersMembershipId,
  batchId: membersBatchId,
  baseStatus: "pending_enrichment",
  summary: { baseStatus: "pending_enrichment", bucket: "still_finding" },
} as const;

export function enrichmentFacetsFixture(
  overrides: Partial<EnrichmentMemberFacets> = {},
): EnrichmentMemberFacets {
  return {
    schemaVersion: 1,
    companyId: "00000000-0000-4000-8000-000000000201",
    roleId: membersRoleId,
    campaignId: "00000000-0000-4000-8000-000000000501",
    observedAt: facetObservedAt,
    pendingSlowAfterMinutes: 15,
    // One still-finding member on one batch: the smallest whole-scope shape the
    // Enrichment parser accepts, so a fixture cannot pass a check the real
    // reader would reject.
    members: [stillFindingMember],
    batches: [enrichmentBatchFixture()],
    details: [],
    summary: {
      failedCount: 0,
      stillFindingCount: 1,
      productFigure: {
        schemaVersion: 1,
        scope: {
          kind: "campaign",
          campaignId: "00000000-0000-4000-8000-000000000501",
        },
        publishedCount: 1,
        excludedCount: 0,
        verifiedCount: 0,
        missingHistoryCount: 0,
      },
    },
    ...overrides,
  };
}

export function sendingEnrollmentFixture(
  overrides: Partial<SendingMemberEnrollment> = {},
): SendingMemberEnrollment {
  return {
    enrollmentId: "00000000-0000-4000-8000-000000000701",
    state: { kind: "known", value: "active" },
    createdAt: facetObservedAt,
    sendingInboxId: "00000000-0000-4000-8000-000000000702",
    mailboxEmail: "sender@synthetic.example",
    senderFirstName: "Synthetic",
    senderLastName: "Sender",
    candidateFirstName: "Synthetic",
    campaignPaused: false,
    mailboxReleasable: true,
    stepPosition: 2,
    stepCount: 3,
    repliedOnOtherRoleTitle: null,
    reassignedFromEnrollmentId: null,
    successorEnrollmentId: null,
    activeHolds: [],
    latestControl: null,
    pendingAttribution: false,
    identityConflict: false,
    reply: null,
    triageOutcome: null,
    ...overrides,
  };
}

export function sendingFacetRowFixture(
  membershipId = membersMembershipId,
  overrides: Partial<SendingMemberFacetRow> = {},
): SendingMemberFacetRow {
  return {
    membershipId,
    baseStatus: "enrolled",
    campaignPaused: false,
    candidateFirstName: "Synthetic",
    anyMailboxReleasable: true,
    summary: { baseStatus: "enrolled", bucket: "in_sequence" },
    enrollment: sendingEnrollmentFixture(),
    ...overrides,
  };
}

export function sendingFacetsFixture(
  rows: readonly SendingMemberFacetRow[] = [sendingFacetRowFixture()],
  overrides: Partial<SendingMemberFacets> = {},
): SendingMemberFacets {
  return {
    schemaVersion: 1,
    companyId: "00000000-0000-4000-8000-000000000201",
    roleId: membersRoleId,
    campaignId: membersCampaignId,
    observedAt: facetObservedAt,
    pageMembershipIds: rows.map((row) => row.membershipId),
    members: rows,
    summary: {
      unmatchedReplyCount: 0,
      pendingAttributionCount: 0,
      pendingHandoffCount: 0,
      identityConflictCount: 0,
      notSendingReason: null,
    },
    ...overrides,
  };
}

export const membersBounceToken = "9".repeat(64);

export function membersSnapshot(
  rows: readonly CampaignMemberRow[] = [memberFixture(1)],
  overrides: Partial<CampaignMembersSnapshot> = {},
): CampaignMembersSnapshot {
  const statusCounts = {
    pending_enrichment: 0,
    email_eligible: 0,
    linkedin_only: 0,
    blocked: 0,
    enrolled: 0,
    completed: 0,
  };
  for (const row of rows) statusCounts[row.status] += 1;
  // Buckets follow the supplied summary facet exactly as the reader computes them,
  // so a fixture cannot show a refined bucket the facet never named.
  const summaries = new Map(
    overrides.enrichment?.kind === "available"
      ? overrides.enrichment.value.members.map((row) => [
          row.membershipId,
          row.summary,
        ])
      : [],
  );
  const buckets = countCampaignMemberBuckets(
    rows.map((row) => ({
      membershipId: row.membershipId,
      projection: projectCampaignMemberBucket({
        member: { status: row.status, blockedReason: row.blockedReason },
        campaignStatus: "ready",
        enrichment: summaries.get(row.membershipId) ?? null,
        sending: null,
      }),
    })),
  );
  return {
    base: {
      companyId: "00000000-0000-4000-8000-000000000201",
      roleId: membersRoleId,
      campaignId: membersCampaignId,
      campaignStatus: "ready",
      roleArchived: false,
      rows,
      summary: {
        statusCounts,
        unexportedLinkedinOnlyCount: rows.filter(
          (row) => row.status === "linkedin_only" && row.exportedAt === null,
        ).length,
        totalMembers: rows.length,
        offset: 0,
        limit: 50,
        pageCount: Math.ceil(rows.length / 50),
      },
    },
    batches: {
      kind: "available",
      value: [
        {
          batchId: membersBatchId,
          confirmedAt: new Date("2026-09-07T11:40:00.000Z"),
          publishedByName: "Synthetic Member",
          publishedCount: rows.length,
          exclusions: { schemaVersion: 1, excluded: [] },
          excludedNames: [],
          statusCounts,
          dismissed: false,
        },
      ],
    },
    exports: { kind: "unavailable" },
    enrichment: { kind: "unavailable" },
    sending: { kind: "unavailable" },
    buckets,
    // Every fixture bounce starts unacknowledged, so the tag keeps its control.
    bounceAcknowledgement: {
      kind: "available",
      value: {
        acknowledgedCount: 0,
        unacknowledgedCount: buckets.bounced,
        token: buckets.bounced > 0 ? membersBounceToken : null,
      },
    },
    ...overrides,
  };
}
