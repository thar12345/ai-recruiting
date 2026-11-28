import type {
  LinkedInMembersPort,
  CampaignBounceAcknowledgementRead,
  CampaignMemberRow,
  CampaignMembersBaseRead,
  CampaignPublicationBatchRead,
  CampaignMembersQuery,
  CampaignMembersSnapshotPort,
  CampaignMembersOptionalRead,
  CampaignMemberEnrichmentFacetPort,
  CampaignMemberSendingFacetPort,
  CampaignMemberEnrichmentFacetRead,
  CampaignMemberSendingFacetRead,
} from "@provena/application";
import {
  campaignMembershipStatuses,
  parseCampaignMembershipState,
  parseCampaignPublicationExclusionsV1,
  projectCampaignMemberBucket,
  countCampaignMemberBuckets,
  isCampaignBounceAcknowledgementToken,
  type CampaignMembershipState,
  type CampaignMembershipStatus,
  type CampaignMembersCampaignStatus,
} from "@provena/domain";
import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import {
  publicationKeys,
  publicationRecord,
  publicationRows,
  publicationUuid,
  publicationCount,
  publicationString,
  publicationNullable,
  publicationDate,
  publicationBoolean,
  isPublicationSerializationFailure,
  retryPublicationSerialization,
} from "./publication-values.ts";

type SummaryMember = CampaignMembershipState &
  Readonly<{ membershipId: string }>;
export type CampaignMembersReadTransaction = <T>(
  read: (execute: CampaignPublicationQueryExecutor) => Promise<T>,
) => Promise<T>;
/** Factories are database adapters bound to this handle; never providers or second connections. */
export type CampaignMembersOptionalReaderFactories = Readonly<{
  linkedin?: (execute: CampaignPublicationQueryExecutor) => LinkedInMembersPort;
  enrichment?: (
    execute: CampaignPublicationQueryExecutor,
  ) => CampaignMemberEnrichmentFacetPort;
  sending?: (
    execute: CampaignPublicationQueryExecutor,
  ) => CampaignMemberSendingFacetPort;
}>;

function statusCounts(
  value: unknown,
): Readonly<Record<CampaignMembershipStatus, number>> {
  const row = publicationKeys(value, campaignMembershipStatuses);
  return Object.freeze({
    pending_enrichment: publicationCount(row.pending_enrichment),
    email_eligible: publicationCount(row.email_eligible),
    linkedin_only: publicationCount(row.linkedin_only),
    blocked: publicationCount(row.blocked),
    enrolled: publicationCount(row.enrolled),
    completed: publicationCount(row.completed),
  });
}
function membershipState(value: unknown): CampaignMembershipState {
  const state = parseCampaignMembershipState(value);
  if (state === null) throw new TypeError("Invalid stored membership state.");
  return state;
}
function campaignStatus(value: unknown): CampaignMembersCampaignStatus {
  if (
    value !== "draft" &&
    value !== "ready" &&
    value !== "launched" &&
    value !== "paused" &&
    value !== "archived"
  )
    throw new TypeError("Invalid campaign status.");
  return value;
}
function summaryMember(value: unknown): SummaryMember {
  const row = publicationKeys(value, [
    "membershipId",
    "status",
    "blockedReason",
  ]);
  return Object.freeze({
    membershipId: publicationUuid(row.membershipId),
    ...membershipState({
      status: row.status,
      blockedReason: row.blockedReason,
    }),
  });
}
function memberRow(value: unknown): CampaignMemberRow {
  const row = publicationKeys(value, [
    "membershipId",
    "managedLinkedIn",
    "candidacyId",
    "personId",
    "fullName",
    "currentTitle",
    "currentCompanyName",
    "status",
    "blockedReason",
    "publishedAt",
    "enrichmentCompletedAt",
    "linkedinOnlyAt",
    "batchId",
    "batchConfirmedAt",
    "exportId",
    "exportedAt",
    "otherRoleTitle",
  ]);
  return Object.freeze({
    ...membershipState({
      status: row.status,
      blockedReason: row.blockedReason,
    }),
    membershipId: publicationUuid(row.membershipId),
    managedLinkedIn: publicationBoolean(row.managedLinkedIn),
    candidacyId: publicationUuid(row.candidacyId),
    personId: publicationUuid(row.personId),
    fullName: publicationString(row.fullName),
    currentTitle: publicationNullable(row.currentTitle, publicationString),
    currentCompanyName: publicationNullable(
      row.currentCompanyName,
      publicationString,
    ),
    publishedAt: publicationDate(row.publishedAt),
    enrichmentCompletedAt: publicationNullable(
      row.enrichmentCompletedAt,
      publicationDate,
    ),
    linkedinOnlyAt: publicationNullable(row.linkedinOnlyAt, publicationDate),
    batchId: publicationUuid(row.batchId),
    batchConfirmedAt: publicationDate(row.batchConfirmedAt),
    otherRoleTitle: publicationNullable(row.otherRoleTitle, publicationString),
  });
}
/** Exactly the snapshot's bounced members, each with its current acknowledgement. */
function parseBounceAcknowledgement(
  value: unknown,
  members: readonly SummaryMember[],
  base: CampaignMembersBaseRead,
): CampaignBounceAcknowledgementRead {
  const rows = publicationRows(value);
  if (rows.length !== 1) throw new TypeError("Invalid bounce acknowledgement.");
  const head = publicationKeys(rows[0], ["outcome", "acknowledgement"]);
  if (head.outcome !== "loaded")
    throw new TypeError("Unavailable bounce acknowledgement.");
  const read = publicationKeys(head.acknowledgement, [
    "campaignId",
    "bounces",
    "token",
  ]);
  if (publicationNullable(read.campaignId, publicationUuid) !== base.campaignId)
    throw new TypeError("Bounce acknowledgement scope mismatch.");
  const bounced = new Set(
    members
      .filter(
        (member) =>
          member.status === "blocked" &&
          member.blockedReason === "email_bounced",
      )
      .map((member) => member.membershipId),
  );
  if (!Array.isArray(read.bounces) || read.bounces.length !== bounced.size)
    throw new TypeError("Incoherent bounce acknowledgement population.");
  const seen = new Set<string>();
  let acknowledgedCount = 0;
  for (const item of read.bounces) {
    const bounce = publicationKeys(item, ["membershipId", "acknowledged"]);
    const membershipId = publicationUuid(bounce.membershipId);
    if (!bounced.has(membershipId) || seen.has(membershipId))
      throw new TypeError("Incoherent bounce acknowledgement population.");
    seen.add(membershipId);
    if (publicationBoolean(bounce.acknowledged)) acknowledgedCount += 1;
  }
  const unacknowledgedCount = bounced.size - acknowledgedCount;
  const token = read.token;
  if (unacknowledgedCount > 0 && isCampaignBounceAcknowledgementToken(token))
    return Object.freeze({ acknowledgedCount, unacknowledgedCount, token });
  if (unacknowledgedCount === 0 && token === null)
    return Object.freeze({ acknowledgedCount, unacknowledgedCount, token });
  throw new TypeError("Incoherent bounce acknowledgement token.");
}
function parseBase(
  value: unknown,
  query: CampaignMembersQuery,
):
  | Readonly<{
      outcome: "loaded";
      base: CampaignMembersBaseRead;
      members: readonly SummaryMember[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }> {
  const rows = publicationRows(value);
  const head = publicationKeys(rows[0], ["outcome", "row", "summary"]);
  if (
    (head.outcome === "actor_forbidden" || head.outcome === "role_not_found") &&
    rows.length === 1 &&
    head.row === null &&
    head.summary === null
  )
    return { outcome: head.outcome };
  if (head.outcome !== "loaded" || head.row !== null)
    throw new TypeError("Missing publication summary.");
  const summary = publicationKeys(head.summary, [
    "companyId",
    "roleId",
    "campaignId",
    "campaignStatus",
    "roleArchived",
    "statusCounts",
    "unexportedLinkedinOnlyCount",
    "totalMembers",
    "offset",
    "limit",
    "pageCount",
    "members",
  ]);
  const members = publicationRows(summary.members).map(summaryMember);
  const counts = statusCounts(summary.statusCounts);
  const total = publicationCount(summary.totalMembers);
  const id = publicationUuid(summary.roleId);
  const campaignId = publicationNullable(summary.campaignId, publicationUuid);
  const status = publicationNullable(summary.campaignStatus, campaignStatus);
  const offset = publicationCount(summary.offset);
  const limit = publicationCount(summary.limit);
  const pageCount = publicationCount(summary.pageCount);
  if (
    id !== query.roleId ||
    offset !== query.offset ||
    limit !== query.limit ||
    limit < 1 ||
    limit > 100 ||
    pageCount !== Math.ceil(total / limit) ||
    members.length !== total ||
    new Set(members.map((row) => row.membershipId)).size !== total ||
    (campaignId === null) !== (status === null) ||
    (campaignId === null && total !== 0) ||
    campaignMembershipStatuses.some(
      (state) =>
        members.filter((member) => member.status === state).length !==
        counts[state],
    )
  )
    throw new TypeError("Incoherent publication summary.");
  const page = rows.slice(1).map((value) => {
    const row = publicationKeys(value, ["outcome", "row", "summary"]);
    if (row.outcome !== "loaded" || row.summary !== null)
      throw new TypeError("Invalid publication page.");
    return memberRow(row.row);
  });
  if (
    page.length !== Math.min(limit, Math.max(0, total - offset)) ||
    new Set(page.map((row) => row.membershipId)).size !== page.length ||
    page.some(
      (row) =>
        !members.some(
          (member) =>
            member.membershipId === row.membershipId &&
            member.status === row.status &&
            member.blockedReason === row.blockedReason,
        ),
    )
  )
    throw new TypeError("Incoherent publication page.");
  return {
    outcome: "loaded",
    members,
    base: Object.freeze({
      companyId: publicationUuid(summary.companyId),
      roleId: id,
      campaignId,
      campaignStatus: status,
      roleArchived: publicationBoolean(summary.roleArchived),
      rows: Object.freeze(page),
      summary: Object.freeze({
        statusCounts: counts,
        totalMembers: total,
        offset,
        limit,
        pageCount,
      }),
    }),
  };
}
function parseBatches(value: unknown): readonly CampaignPublicationBatchRead[] {
  const rows = publicationRows(value);
  const head = publicationKeys(rows[0], ["outcome", "row"]);
  if (head.outcome !== "loaded" || head.row !== null)
    throw new TypeError("Invalid publication batch read.");
  const batches = rows.slice(1).map((value) => {
    const envelope = publicationKeys(value, ["outcome", "row"]);
    if (envelope.outcome !== "loaded")
      throw new TypeError("Invalid publication batch read.");
    const row = publicationKeys(envelope.row, [
      "batchId",
      "confirmedAt",
      "publishedByName",
      "publishedCount",
      "exclusions",
      "excludedNames",
      "statusCounts",
      "dismissed",
    ]);
    const exclusions = parseCampaignPublicationExclusionsV1(row.exclusions);
    if (exclusions === null)
      throw new TypeError("Invalid publication exclusions.");
    const names = publicationRows(row.excludedNames).map((value) => {
      const name = publicationKeys(value, ["candidacyId", "fullName"]);
      return {
        candidacyId: publicationUuid(name.candidacyId),
        fullName: publicationNullable(name.fullName, publicationString),
      };
    });
    if (
      names.length !== exclusions.excluded.length ||
      new Set(names.map((row) => row.candidacyId)).size !== names.length ||
      names.some(
        (name) =>
          !exclusions.excluded.some(
            (item) => item.candidacyId === name.candidacyId,
          ),
      )
    )
      throw new TypeError("Unscoped exclusion name.");
    const counts = statusCounts(row.statusCounts);
    const publishedCount = publicationCount(row.publishedCount);
    if (
      publishedCount === 0 ||
      Object.values(counts).reduce((sum, count) => sum + count, 0) !==
        publishedCount
    )
      throw new TypeError("Incoherent batch counts.");
    return Object.freeze({
      batchId: publicationUuid(row.batchId),
      confirmedAt: publicationDate(row.confirmedAt),
      publishedByName: publicationNullable(
        row.publishedByName,
        publicationString,
      ),
      publishedCount,
      exclusions,
      excludedNames: Object.freeze(names),
      statusCounts: counts,
      dismissed: publicationBoolean(row.dismissed),
    });
  });
  if (new Set(batches.map((batch) => batch.batchId)).size !== batches.length)
    throw new TypeError("Duplicate publication batch.");
  return Object.freeze(batches);
}

const unavailable = Object.freeze({ kind: "unavailable" as const });
async function isolated<T>(
  execute: CampaignPublicationQueryExecutor,
  read: () => Promise<T>,
): Promise<CampaignMembersOptionalRead<T>> {
  await execute`savepoint publication_read`;
  try {
    const value = await read();
    await execute`release savepoint publication_read`;
    return { kind: "available", value };
  } catch (error) {
    await execute`rollback to savepoint publication_read`;
    await execute`release savepoint publication_read`;
    if (isPublicationSerializationFailure(error)) throw error;
    return unavailable;
  }
}

function readSnapshotWithRetries<T>(
  transaction: CampaignMembersReadTransaction,
  read: (execute: CampaignPublicationQueryExecutor) => Promise<T>,
): Promise<T> {
  // A known rollback discards the entire attempt. Never combine a base read
  // from one transaction with sibling facets retried in another snapshot.
  return retryPublicationSerialization(() => transaction(read));
}
function validateFacet<
  T extends CampaignMemberEnrichmentFacetRead | CampaignMemberSendingFacetRead,
>(
  facet: CampaignMembersOptionalRead<T>,
  members: readonly SummaryMember[],
  kind: "enrichment" | "sending",
  base: CampaignMembersBaseRead,
): CampaignMembersOptionalRead<T> {
  if (facet.kind !== "available") return unavailable;
  const value = publicationRecord(facet.value);
  const scopeFields = ["companyId", "roleId", "campaignId"] as const;
  if (scopeFields.some((field) => field in value)) {
    for (const field of scopeFields) {
      const identifier = publicationUuid(value[field]);
      if (
        !Object.hasOwn(value, field) ||
        identifier !== identifier.toLowerCase() ||
        identifier !== base[field]
      )
        throw new TypeError("Unscoped publication facet.");
    }
  }
  const summary = publicationRecord(value.summary);
  let failedCount = 0;
  const rows = publicationRows(
    kind === "sending" ? value.summaryMembers : value.members,
  );
  if (kind === "sending" && rows.length !== members.length)
    throw new TypeError("Incomplete sending summary population.");
  for (const collection of kind === "sending"
    ? [rows, publicationRows(value.members)]
    : [rows]) {
    const ids = new Set<string>();
    for (const row of collection) {
      const id = publicationUuid(row.membershipId);
      const base = members.find((member) => member.membershipId === id);
      if (!base || ids.has(id) || base.status !== row.baseStatus)
        throw new TypeError("Incoherent publication facet.");
      if (row.summary !== null) {
        const projection = projectCampaignMemberBucket({
          member: { status: base.status, blockedReason: base.blockedReason },
          campaignStatus: "launched",
          enrichment: kind === "enrichment" ? row.summary : null,
          sending: kind === "sending" ? row.summary : null,
        });
        if (projection.refinement !== "available")
          throw new TypeError("Invalid publication refinement.");
        if (projection.bucket === "failed") failedCount += 1;
      }
      ids.add(id);
    }
  }
  if (kind === "enrichment") {
    const pendingCount = members.filter(
      (member) => member.status === "pending_enrichment",
    ).length;
    if (
      publicationCount(summary.failedCount) !== failedCount ||
      publicationCount(summary.stillFindingCount) !== pendingCount - failedCount
    )
      throw new TypeError("Incoherent enrichment summary counts.");
  } else publicationNullable(summary.unmatchedReplyCount, publicationCount);

  return facet;
}

export function createCampaignMembersRepository(
  transaction: CampaignMembersReadTransaction,
  factories: CampaignMembersOptionalReaderFactories = {},
): CampaignMembersSnapshotPort {
  return {
    loadCampaignMembersSnapshot: async (query) => {
      try {
        publicationUuid(query.actorMemberId);
        publicationUuid(query.actorAuthUserId);
        publicationUuid(query.roleId);
        if (
          !Number.isSafeInteger(query.offset) ||
          query.offset < 0 ||
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > 100
        )
          return { outcome: "unavailable" };
        return await readSnapshotWithRetries(transaction, async (execute) => {
          const baseRead = await isolated(execute, async () =>
            parseBase(
              await execute`
          select outcome, row_json as "row", summary_json as "summary" from private.load_campaign_members_with_linkedin(
            ${query.actorMemberId}::uuid, ${query.actorAuthUserId}::uuid, ${query.roleId}::uuid, ${query.offset}::integer, ${query.limit}::integer)
        `,
              query,
            ),
          );
          if (baseRead.kind === "unavailable")
            return { outcome: "unavailable" as const };
          const parsed = baseRead.value;
          if (parsed.outcome !== "loaded") return parsed;
          const batches = await isolated(execute, async () =>
            parseBatches(
              await execute`
          select outcome, row_json as "row" from private.load_campaign_publication_batches(
            ${query.actorMemberId}::uuid, ${query.actorAuthUserId}::uuid, ${query.roleId}::uuid)
        `,
            ),
          );
          // Exactly the declared facet contract: a reader that validates its
          // input by exact key set must not be handed this snapshot's paging
          // operands or the Role it already resolved.
          const facetQuery =
            parsed.base.campaignId === null
              ? null
              : Object.freeze({
                  actorMemberId: query.actorMemberId,
                  actorAuthUserId: query.actorAuthUserId,
                  campaignId: parsed.base.campaignId,
                  pageMembershipIds: Object.freeze(
                    parsed.base.rows.map((row) => row.membershipId),
                  ),
                });
          const linkedin = factories.linkedin
            ? await isolated(execute, async () => {
                const read = await factories.linkedin!(
                  execute,
                ).loadLinkedInMemberFacts(
                  {
                    actorMemberId: query.actorMemberId,
                    actorAuthUserId: query.actorAuthUserId,
                  },
                  {
                    roleId: query.roleId,
                    membershipIds: parsed.base.rows.map(
                      (row) => row.membershipId,
                    ),
                  },
                );
                if (read.outcome !== "loaded")
                  throw new TypeError("LinkedIn facet unavailable.");
                if (
                  read.value.companyId !== parsed.base.companyId ||
                  read.value.roleId !== parsed.base.roleId ||
                  read.value.members.length !== parsed.base.rows.length ||
                  read.value.members.some(
                    (row) =>
                      !parsed.base.rows.some(
                        (base) =>
                          base.membershipId === row.membershipId &&
                          base.status === row.baseStatus &&
                          base.managedLinkedIn === (row.enrollment !== null),
                      ),
                  )
                )
                  throw new TypeError("Incoherent LinkedIn Members scope.");
                return read.value;
              })
            : unavailable;
          const enrichmentRead =
            facetQuery && factories.enrichment
              ? await isolated(execute, async () =>
                  validateFacet(
                    await factories.enrichment!(
                      execute,
                    ).loadEnrichmentMemberFacets(facetQuery),
                    parsed.members,
                    "enrichment",
                    parsed.base,
                  ),
                )
              : unavailable;
          const sendingRead =
            facetQuery && factories.sending
              ? await isolated(execute, async () =>
                  validateFacet(
                    await factories.sending!(execute).loadMemberSendingFacets(
                      facetQuery,
                    ),
                    parsed.members,
                    "sending",
                    parsed.base,
                  ),
                )
              : unavailable;
          const enrichment =
            enrichmentRead.kind === "available"
              ? enrichmentRead.value
              : unavailable;
          const sending =
            sendingRead.kind === "available" ? sendingRead.value : unavailable;
          const buckets = countCampaignMemberBuckets(
            parsed.members.map((member) => ({
              membershipId: member.membershipId,
              projection: projectCampaignMemberBucket({
                member: {
                  status: member.status,
                  blockedReason: member.blockedReason,
                },
                campaignStatus: parsed.base.campaignStatus ?? "draft",
                enrichment:
                  enrichment.kind === "available"
                    ? (enrichment.value.members.find(
                        (row) => row.membershipId === member.membershipId,
                      )?.summary ?? null)
                    : null,
                sending:
                  sending.kind === "available"
                    ? (sending.value.summaryMembers?.find(
                        (row) => row.membershipId === member.membershipId,
                      )?.summary ?? null)
                    : null,
              }),
            })),
          );
          const bounceAcknowledgement = await isolated(execute, async () =>
            parseBounceAcknowledgement(
              await execute`
          select outcome, acknowledgement_json as "acknowledgement" from private.load_campaign_bounce_acknowledgements(
            ${query.actorMemberId}::uuid, ${query.actorAuthUserId}::uuid, ${query.roleId}::uuid)
        `,
              parsed.members,
              parsed.base,
            ),
          );
          return {
            outcome: "loaded" as const,
            snapshot: Object.freeze({
              base: parsed.base,
              linkedin,
              batches,
              enrichment,
              sending,
              buckets,
              bounceAcknowledgement,
            }),
          };
        });
      } catch {
        return { outcome: "unavailable" };
      }
    },
  };
}
