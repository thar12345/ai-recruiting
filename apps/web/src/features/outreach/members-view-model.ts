import type {
  CampaignMembersSnapshot,
  ReadyPoolResult,
  SendingMemberFacetRow,
  SendingMemberFacets,
  SendingMemberClientDelivery,
  SendingMemberClientDecisionDelivery,
} from "@provena/application";
import {
  campaignMemberSummaryBuckets,
  projectCampaignMemberBucket,
  projectCampaignMembersAttention,
  type CampaignMemberBlockedReason,
  type CampaignMemberSummaryBucket,
  type CampaignMembershipStatus,
  type CampaignPublicationExclusionReason,
} from "@provena/domain";

import {
  projectEnrichmentMember,
  type EnrichmentBatchView,
  type EnrichmentFailureReason,
  type EnrichmentMissReason,
  type EnrichmentProjection,
} from "./enrichment-facet";
import type { CampaignSequenceData } from "./sequence-view-model";
import {
  projectSendingMember,
  type SendingMemberView,
} from "./sending-member-view";

export const membersPageSize = 50;

/** A bounded URL operand, never a client-selected SQL offset or page size. */
export function parseMembersPage(value: string | string[] | undefined): number {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,6}$/u.test(value)) return 1;
  return Number(value);
}

export type MembersGate =
  "open" | "brain_locked" | "no_sequence" | "review_needed" | "unavailable";

/** Presentation only. Publishing remains a separate protected command. */
export function toMembersGate(sequence: CampaignSequenceData): MembersGate {
  if (sequence.status !== "ready") return "unavailable";
  if (!sequence.view.roleBrainApproved) return "brain_locked";
  if (
    sequence.view.campaignId === null ||
    sequence.view.currentVersion === null ||
    sequence.view.currentVersion.steps.length === 0
  )
    return "no_sequence";
  if (sequence.view.clientReview.kind === "unavailable") return "unavailable";
  return sequence.view.clientReview.kind === "current"
    ? "open"
    : "review_needed";
}

export type MembersCount = Readonly<{
  bucket: CampaignMemberSummaryBucket;
  count: number;
}>;
export type MemberView = Readonly<{
  id: string;
  fullName: string;
  title: string | null;
  company: string | null;
  otherRoleTitle: string | null;
  bucket: CampaignMemberSummaryBucket;
  blockedReason: CampaignMemberBlockedReason | null;
  detailUnavailable: "enrichment" | "sending" | null;
  findingMinutes: number | null;
  /** PS19's signal, read from the stored policy threshold; false while it is unknown. */
  slowPending: boolean;
  /** PS20's and PS26's Enrichment-owned lines. Null keeps the row silent rather than guessing. */
  failureReason: EnrichmentFailureReason | null;
  failureAttempts: number;
  missReason: EnrichmentMissReason | null;
  exportId: string | null;
  exportedAt: string | null;
  /** Sending's rich, exact-page projection; unavailable never borrows base state. */
  sending: SendingMemberView;
  clientDelivery?:
    SendingMemberClientDelivery | SendingMemberClientDecisionDelivery | null;
  clientDeliveryObservedAt?: string;
}>;
export type MembersBatchView = Readonly<{
  id: string;
  confirmedAt: string;
  publishedByName: string | null;
  publishedCount: number;
  dismissed: boolean;
  counts: readonly Readonly<{
    status: CampaignMembershipStatus;
    count: number;
  }>[];
  exclusions: readonly Readonly<{
    candidacyId: string;
    fullName: string | null;
    reason: CampaignPublicationExclusionReason;
  }>[];
  /** Null whenever Enrichment supplies no readable facet for this exact batch. */
  enrichment: EnrichmentBatchView | null;
}>;
export type MembersOptionalView<T> =
  | Readonly<{ status: "available"; value: T }>
  | Readonly<{ status: "unavailable" }>;
/** Display metadata for one stored export. The artifact is read by its own route. */
export type MembersExportView = Readonly<{
  id: string;
  createdAt: string;
  createdByName: string | null;
  rowCount: number;
}>;
export type MembersSummary =
  | Readonly<{ kind: "empty"; readyCount: number | null }>
  | Readonly<{ kind: "archived"; total: number }>
  | Readonly<{
      kind: "members";
      total: number;
      counts: readonly MembersCount[];
      phase: "working" | "enriched" | "attention" | "live" | "unavailable";
      /** The rendered bounce set; non-null only when acknowledging clears Attention. */
      acknowledgeBouncesToken: string | null;
    }>;
export type MembersView = Readonly<{
  roleId: string;
  archived: boolean;
  preLaunch: boolean;
  campaignPaused: boolean;
  summary: MembersSummary;
  total: number;
  page: number;
  pageCount: number;
  pending: boolean;
  totals: readonly MembersCount[];
  rows: readonly MemberView[];
  enrichmentAvailable: boolean;
  sendingAvailable: boolean;
  /** Whole-Role persisted Sending reason; never inferred from this page. */
  notSendingReason: "all_mailboxes_halted" | "provider_disconnected" | null;
  unmatchedReplies: number | null;
  /** Whole-campaign protected operand; never derived from a visible page. */
  unexportedLinkedinOnlyCount: number;
  batches: MembersOptionalView<readonly MembersBatchView[]>;
  exports: MembersOptionalView<readonly MembersExportView[]>;
}>;
export type MembersData =
  | Readonly<{ status: "ready"; view: MembersView }>
  | Readonly<{ status: "unavailable" | "not_found" }>;

function positiveCounts(
  counts: Readonly<Record<CampaignMemberSummaryBucket, number>>,
): readonly MembersCount[] {
  return campaignMemberSummaryBuckets.flatMap((bucket) =>
    counts[bucket] > 0 ? [{ bucket, count: counts[bucket] }] : [],
  );
}

/** Keep protected global order verbatim; this projection neither sorts nor pages. */
export function toMembersView(
  snapshot: CampaignMembersSnapshot,
  readyPool: ReadyPoolResult,
  now: Date,
  enrichmentFacet: EnrichmentProjection | null,
  sendingFacet: SendingMemberFacets | null = null,
): MembersView {
  const { base } = snapshot;
  // A facet the snapshot published but Publish cannot read is unavailable to
  // Publish. Buckets stay as the validated reader computed them.
  const enrichmentReadable =
    snapshot.enrichment.kind === "available" && enrichmentFacet !== null;
  const sendingReadable =
    snapshot.sending.kind === "available" && sendingFacet !== null;
  const preLaunch =
    base.campaignStatus === "draft" || base.campaignStatus === "ready";
  const enrichment = new Map(
    snapshot.enrichment.kind === "available"
      ? snapshot.enrichment.value.members.map((row) => [row.membershipId, row])
      : [],
  );
  const sendingRows =
    sendingFacet === null
      ? []
      : (sendingFacet.members as readonly SendingMemberFacetRow[]);
  const sending = new Map(sendingRows.map((row) => [row.membershipId, row]));
  const counts = positiveCounts(snapshot.buckets);
  const rows = base.rows.map((row): MemberView => {
    const enrichmentRow = enrichment.get(row.membershipId);
    const sendingRow = sending.get(row.membershipId);
    const projection = projectCampaignMemberBucket({
      member: { status: row.status, blockedReason: row.blockedReason },
      campaignStatus: base.campaignStatus ?? "draft",
      enrichment:
        enrichmentRow?.baseStatus === row.status ? enrichmentRow.summary : null,
      sending:
        sendingRow?.baseStatus === row.status ? sendingRow.summary : null,
    });
    const findingMinutes =
      projection.bucket === "still_finding"
        ? Math.max(
            0,
            Math.floor((now.getTime() - row.publishedAt.getTime()) / 60_000),
          )
        : null;
    const awaitingEnrichment =
      row.status === "pending_enrichment" || row.status === "linkedin_only";
    const detail = enrichmentFacet?.members.get(row.membershipId) ?? null;
    const member =
      enrichmentFacet !== null && detail !== null
        ? projectEnrichmentMember(
            detail,
            enrichmentFacet.pendingSlowAfterMinutes,
            findingMinutes,
          )
        : null;
    const sendingView =
      !preLaunch &&
      sendingReadable &&
      sendingRow !== undefined &&
      !["blocked", "bounced"].includes(projection.bucket)
        ? projectSendingMember(sendingRow)
        : ({ kind: "unavailable" } as const);
    return {
      id: row.membershipId,
      fullName: row.fullName,
      title: row.currentTitle,
      company: row.currentCompanyName,
      otherRoleTitle: row.otherRoleTitle,
      bucket: projection.bucket,
      blockedReason: row.status === "blocked" ? row.blockedReason : null,
      // Sending summary facets still carry no mailbox or threading proof.
      detailUnavailable: awaitingEnrichment
        ? enrichmentReadable && member !== null
          ? null
          : "enrichment"
        : !preLaunch &&
            ["email_eligible", "enrolled", "completed"].includes(row.status)
          ? sendingReadable &&
            sendingRow !== undefined &&
            sendingView.kind !== "unavailable"
            ? null
            : "sending"
          : null,
      findingMinutes,
      slowPending: member?.slowPending ?? false,
      failureReason:
        projection.bucket === "failed" ? (member?.failureReason ?? null) : null,
      failureAttempts: member?.failureAttempts ?? 0,
      missReason:
        projection.bucket === "linkedin_only"
          ? (member?.missReason ?? null)
          : null,
      exportId: row.exportId,
      exportedAt: row.exportedAt?.toISOString() ?? null,
      sending: sendingView,
      clientDelivery:
        sendingReadable && sendingRow?.baseStatus === row.status
          ? (sendingRow.clientDelivery ?? null)
          : null,
      ...(sendingFacet === null
        ? {}
        : { clientDeliveryObservedAt: sendingFacet.observedAt }),
    };
  });
  const attention = projectCampaignMembersAttention({
    counts: snapshot.buckets,
    bounces:
      snapshot.bounceAcknowledgement.kind === "available"
        ? { kind: "available", ...snapshot.bounceAcknowledgement.value }
        : { kind: "unavailable" },
    roleArchived: base.roleArchived,
  });
  const summary: MembersSummary = base.roleArchived
    ? { kind: "archived", total: base.summary.totalMembers }
    : base.summary.totalMembers === 0
      ? {
          kind: "empty",
          readyCount:
            readyPool.outcome === "loaded" ? readyPool.rows.length : null,
        }
      : {
          kind: "members",
          total: base.summary.totalMembers,
          counts,
          phase: attention.attention
            ? "attention"
            : snapshot.buckets.status_unavailable > 0
              ? "unavailable"
              : !preLaunch
                ? "live"
                : base.summary.statusCounts.pending_enrichment > 0
                  ? "working"
                  : "enriched",
          acknowledgeBouncesToken: attention.acknowledgeToken,
        };
  return {
    roleId: base.roleId,
    archived: base.roleArchived,
    preLaunch,
    campaignPaused: base.campaignStatus === "paused",
    summary,
    total: base.summary.totalMembers,
    page: Math.floor(base.summary.offset / membersPageSize) + 1,
    pageCount: base.summary.pageCount,
    pending: base.summary.statusCounts.pending_enrichment > 0,
    // Retain the four signed figures at zero and every other nonzero bucket.
    // The panel must account for the whole campaign, including unknown outcomes.
    totals: campaignMemberSummaryBuckets
      .filter(
        (bucket) =>
          [
            "email_eligible",
            "linkedin_only",
            "still_finding",
            "blocked",
          ].includes(bucket) || snapshot.buckets[bucket] > 0,
      )
      .map((bucket) => ({ bucket, count: snapshot.buckets[bucket] })),
    rows,
    enrichmentAvailable: enrichmentReadable,
    sendingAvailable: sendingReadable,
    notSendingReason:
      sendingReadable && sendingFacet !== null
        ? sendingFacet.summary.notSendingReason
        : null,
    unmatchedReplies:
      sendingReadable && sendingFacet !== null
        ? sendingFacet.summary.unmatchedReplyCount
        : null,
    unexportedLinkedinOnlyCount: base.summary.unexportedLinkedinOnlyCount,
    batches:
      snapshot.batches.kind === "unavailable"
        ? { status: "unavailable" }
        : {
            status: "available",
            value: snapshot.batches.value.map((batch) => {
              const names = new Map(
                batch.excludedNames.map((row) => [
                  row.candidacyId,
                  row.fullName,
                ]),
              );
              // M2 exposes canonical per-batch counts, not sibling outcomes by batch.
              // Enrolled/completed must not become guessed replies or sequence positions.
              const batchCounts = (
                [
                  "pending_enrichment",
                  "email_eligible",
                  "linkedin_only",
                  "blocked",
                  "enrolled",
                  "completed",
                ] as const
              ).map((status) => ({
                status,
                count: batch.statusCounts[status],
              }));
              return {
                id: batch.batchId,
                confirmedAt: batch.confirmedAt.toISOString(),
                publishedByName: batch.publishedByName,
                publishedCount: batch.publishedCount,
                dismissed: batch.dismissed,
                counts: batchCounts.filter((count) => count.count > 0),
                exclusions: batch.exclusions.excluded.map((item) => ({
                  ...item,
                  fullName: names.get(item.candidacyId) ?? null,
                })),
                enrichment: enrichmentFacet?.batches.get(batch.batchId) ?? null,
              };
            }),
          },
    // Only display metadata crosses RSC. Storage paths and artifacts never do.
    exports:
      snapshot.exports.kind === "unavailable"
        ? { status: "unavailable" }
        : {
            status: "available",
            value: snapshot.exports.value.map((row) => ({
              id: row.exportId,
              createdAt: row.createdAt.toISOString(),
              createdByName: row.createdByName,
              rowCount: row.rowCount,
            })),
          },
  };
}
