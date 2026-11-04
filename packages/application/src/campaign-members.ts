import type {
  CampaignMemberEnrichmentSummaryFacet,
  CampaignMemberSendingSummaryFacet,
  CampaignMemberSummaryCounts,
  CampaignMembershipState,
  CampaignMembershipStatus,
  CampaignMembersCampaignStatus,
  CampaignPublicationExclusionsV1,
} from "@provena/domain";

import type { CampaignPublicationActor } from "./campaign-publication.ts";

export type CampaignMembersQuery = CampaignPublicationActor &
  Readonly<{ roleId: string; offset: number; limit: number }>;
export type CampaignMemberRow = CampaignMembershipState &
  Readonly<{
    membershipId: string;
    candidacyId: string;
    personId: string;
    fullName: string;
    currentTitle: string | null;
    currentCompanyName: string | null;
    publishedAt: Date;
    enrichmentCompletedAt: Date | null;
    linkedinOnlyAt: Date | null;
    batchId: string;
    batchConfirmedAt: Date;
    /** Latest exact committed HeyReach export by created time and stable ID. */
    exportId: string | null;
    exportedAt: Date | null;
    otherRoleTitle: string | null;
  }>;

export type CampaignMembersBaseRead = Readonly<{
  companyId: string;
  roleId: string;
  campaignId: string | null;
  campaignStatus: CampaignMembersCampaignStatus | null;
  roleArchived: boolean;
  rows: readonly CampaignMemberRow[];
  /** Whole-campaign operands, present even when rows is empty or offset is beyond the last page. */
  summary: Readonly<{
    statusCounts: Readonly<Record<CampaignMembershipStatus, number>>;
    /** Current LinkedIn-only memberships with no immutable export-row lineage. */
    unexportedLinkedinOnlyCount: number;
    totalMembers: number;
    offset: number;
    limit: number;
    pageCount: number;
  }>;
}>;
export type CampaignPublicationBatchRead = Readonly<{
  batchId: string;
  confirmedAt: Date;
  publishedByName: string | null;
  publishedCount: number;
  exclusions: CampaignPublicationExclusionsV1;
  excludedNames: readonly Readonly<{
    candidacyId: string;
    fullName: string | null;
  }>[];
  statusCounts: Readonly<Record<CampaignMembershipStatus, number>>;
  dismissed: boolean;
}>;
export type HeyReachExportHistoryQuery = CampaignPublicationActor &
  Readonly<{ roleId: string }>;

export type HeyReachExportHistoryRow = Readonly<{
  exportId: string;
  createdAt: Date;
  createdByName: string | null;
  rowCount: number;
  formatVersion: 1;
  fileArtifactId: string;
  objectPath: string;
}>;

/** Whole-campaign bounce acknowledgement state; never derived from a visible page. */
export type CampaignBounceAcknowledgementRead = Readonly<{
  acknowledgedCount: number;
  unacknowledgedCount: number;
  /** Names exactly the unacknowledged bounces; null when there are none. */
  token: string | null;
}>;
export type CampaignMembersOptionalRead<T> =
  Readonly<{ kind: "available"; value: T }> | Readonly<{ kind: "unavailable" }>;
export type CampaignMembersFacetQuery = CampaignPublicationActor &
  Readonly<{
    /** Resolved by the protected Role read in this snapshot, never accepted directly from the browser. */
    campaignId: string;
    /** Optional until sibling integration; supplied only from the protected base page. */
    pageMembershipIds?: readonly string[];
  }>;
export type CampaignMemberEnrichmentSummaryRow = Readonly<{
  membershipId: string;
  baseStatus: CampaignMembershipStatus;
  summary: CampaignMemberEnrichmentSummaryFacet | null;
}>;
export type CampaignMemberSendingSummaryRow = Readonly<{
  membershipId: string;
  baseStatus: CampaignMembershipStatus;
  summary: CampaignMemberSendingSummaryFacet | null;
}>;

/** Rich sibling DTOs extend these summary envelopes; Publish does not own their attempts, eligibility or provider-state schema. */
export type CampaignMemberEnrichmentFacetRead = Readonly<{
  members: readonly CampaignMemberEnrichmentSummaryRow[];
  summary: Readonly<{ failedCount: number; stillFindingCount: number }>;
}>;
export type CampaignMemberSendingFacetRead = Readonly<{
  members: readonly CampaignMemberSendingSummaryRow[];
  /** Complete campaign status operands; personal details remain page-bounded. */
  summaryMembers?: readonly CampaignMemberSendingSummaryRow[];
  summary: Readonly<{ unmatchedReplyCount: number | null }>;
}>;

export interface CampaignMemberEnrichmentFacetPort<
  T extends CampaignMemberEnrichmentFacetRead =
    CampaignMemberEnrichmentFacetRead,
> {
  readonly loadEnrichmentMemberFacets: (
    query: CampaignMembersFacetQuery,
  ) => Promise<CampaignMembersOptionalRead<T>>;
}
export interface CampaignMemberSendingFacetPort<
  T extends CampaignMemberSendingFacetRead = CampaignMemberSendingFacetRead,
> {
  readonly loadMemberSendingFacets: (
    query: CampaignMembersFacetQuery,
  ) => Promise<CampaignMembersOptionalRead<T>>;
}

export type CampaignMembersSnapshot<
  E extends CampaignMemberEnrichmentFacetRead =
    CampaignMemberEnrichmentFacetRead,
  S extends CampaignMemberSendingFacetRead = CampaignMemberSendingFacetRead,
> = Readonly<{
  base: CampaignMembersBaseRead;
  batches: CampaignMembersOptionalRead<readonly CampaignPublicationBatchRead[]>;
  exports: CampaignMembersOptionalRead<readonly HeyReachExportHistoryRow[]>;
  enrichment: CampaignMembersOptionalRead<E>;
  sending: CampaignMembersOptionalRead<S>;
  /** Computed from the full scoped snapshot, independently of the paginated rows. */
  buckets: CampaignMemberSummaryCounts;
  /** Read in the same transaction and reconciled with the bounced members it counts. */
  bounceAcknowledgement: CampaignMembersOptionalRead<CampaignBounceAcknowledgementRead>;
}>;

/**
 * The database adapter owns one REPEATABLE READ READ ONLY transaction and binds
 * both facet adapters to its exact query executor. Reads are sequential, each
 * fallible read protected by a savepoint. A missing facet rolls back only its
 * read; no port opens a second connection or calls a provider. Application code
 * receives the completed snapshot, never a SQL executor or a transaction token.
 */
export interface CampaignMembersSnapshotPort<
  E extends CampaignMemberEnrichmentFacetRead =
    CampaignMemberEnrichmentFacetRead,
  S extends CampaignMemberSendingFacetRead = CampaignMemberSendingFacetRead,
> {
  readonly loadCampaignMembersSnapshot: (
    query: CampaignMembersQuery,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; snapshot: CampaignMembersSnapshot<E, S> }>
    | Readonly<{
        outcome: "actor_forbidden" | "role_not_found" | "unavailable";
      }>
  >;
}
