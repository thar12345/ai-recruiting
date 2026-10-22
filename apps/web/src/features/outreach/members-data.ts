import "server-only";

import {
  parseEnrichmentMemberFacets,
  parseSendingMemberFacets,
  type ReadyPoolResult,
  type SendingMemberFacets,
  type SendingMemberFacetsWithClientDecisions,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";
import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import {
  projectEnrichmentFacet,
  type EnrichmentProjection,
} from "./enrichment-facet";
import {
  membersPageSize,
  toMembersView,
  type MembersData,
} from "./members-view-model";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function unwrapStoredEnums(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unwrapStoredEnums);
  const item = record(value);
  if (item === null) return value;
  const keys = Object.keys(item);
  if (keys.length === 2 && item.kind === "known" && keys.includes("value"))
    return item.value;
  if (keys.length === 2 && item.kind === "unknown" && keys.includes("raw"))
    return item.raw;
  return Object.fromEntries(
    Object.entries(item).map(([key, child]) => [key, unwrapStoredEnums(child)]),
  );
}

/** Revalidate the typed repository DTO after its generic snapshot envelope. */
function parseSnapshotSendingFacet(
  value: unknown,
  query: Parameters<typeof parseSendingMemberFacets>[1],
) {
  const raw = parseSendingMemberFacets(value, query);
  if (raw !== null) return raw;
  const item = record(value);
  const expected = [
    "schemaVersion",
    "companyId",
    "roleId",
    "campaignId",
    "observedAt",
    "pageMembershipIds",
    "members",
    "summary",
    ...(item !== null && Object.hasOwn(item, "summaryMembers")
      ? ["summaryMembers"]
      : []),
  ];
  if (
    item === null ||
    Object.keys(item).length !== expected.length ||
    !expected.every((key) => Object.hasOwn(item, key))
  )
    return null;
  const unwrapped = record(unwrapStoredEnums(item));
  return unwrapped === null
    ? null
    : parseSendingMemberFacets({ outcome: "loaded", ...unwrapped }, query);
}

export async function loadMembersData(
  roleId: string,
  page: number,
): Promise<MembersData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    // createDatabase supplies the Enrichment facet reader itself, bound to the
    // snapshot's own read-only handle and savepoint; an absent or failing facet
    // leaves every other snapshot read intact.
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const query = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    };
    const result = await database.loadCampaignMembersSnapshot({
      ...query,
      offset: (page - 1) * membersPageSize,
      limit: membersPageSize,
    });
    if (result.outcome === "role_not_found") return { status: "not_found" };
    if (result.outcome !== "loaded") return { status: "unavailable" };
    // The Ready pool is not a member count or an authority for the member snapshot.
    // Failure here leaves all stored members readable.
    let readyPool: ReadyPoolResult = { outcome: "unavailable" };
    if (
      result.snapshot.base.summary.totalMembers === 0 &&
      !result.snapshot.base.roleArchived
    ) {
      try {
        readyPool = await database.loadReadyPool(query);
      } catch {
        /* Independent optional read. */
      }
    }
    // Publish reads the sibling facet through Enrichment's own parser against
    // the exact page it asked for. A facet it cannot read is unavailable to
    // Publish; it never becomes a partial or assumed enrichment state.
    const { base } = result.snapshot;
    const parsed =
      base.campaignId === null
        ? null
        : parseEnrichmentMemberFacets(result.snapshot.enrichment, {
            actorAuthUserId: query.actorAuthUserId,
            actorMemberId: query.actorMemberId,
            campaignId: base.campaignId,
            pageMembershipIds: base.rows.map((row) => row.membershipId),
          });
    const enrichment: EnrichmentProjection | null =
      parsed?.kind === "available"
        ? projectEnrichmentFacet(parsed.value)
        : null;
    const parsedSending =
      base.campaignId === null || result.snapshot.sending.kind !== "available"
        ? null
        : parseSnapshotSendingFacet(result.snapshot.sending.value, {
            actorAuthUserId: query.actorAuthUserId,
            actorMemberId: query.actorMemberId,
            campaignId: base.campaignId,
            pageMembershipIds: base.rows.map((row) => row.membershipId),
          });
    const pageRows = new Map(
      base.rows.map((row) => [row.membershipId, row.status]),
    );
    const sending: SendingMemberFacets | null =
      result.snapshot.sending.kind === "available" &&
      parsedSending !== null &&
      parsedSending.companyId === base.companyId &&
      parsedSending.roleId === base.roleId &&
      parsedSending.members.length === base.rows.length &&
      parsedSending.members.every(
        (row) => pageRows.get(row.membershipId) === row.baseStatus,
      )
        ? parsedSending
        : null;
    let clientDecisions: SendingMemberFacetsWithClientDecisions | null = null;
    if (slackClientApprovalEnabled() && base.campaignId !== null) {
      try {
        const extra = await database.loadMemberSendingFacetsWithClientDecisions(
          {
            actorAuthUserId: query.actorAuthUserId,
            actorMemberId: query.actorMemberId,
            campaignId: base.campaignId,
            pageMembershipIds: base.rows.map((row) => row.membershipId),
          },
        );
        if (
          extra.kind === "available" &&
          extra.value.companyId === base.companyId &&
          extra.value.roleId === base.roleId &&
          extra.value.members.length === base.rows.length &&
          extra.value.members.every(
            (row) => pageRows.get(row.membershipId) === row.baseStatus,
          )
        )
          clientDecisions = extra.value;
      } catch {
        // Decision detail is an independent optional read.
      }
    }
    const view = toMembersView(
      result.snapshot,
      readyPool,
      new Date(),
      enrichment,
      sending,
    );
    const decisionsByMembership = new Map(
      clientDecisions?.members.map((row) => [
        row.membershipId,
        row.clientDelivery,
      ]) ?? [],
    );
    return {
      status: "ready",
      view:
        clientDecisions === null
          ? view
          : {
              ...view,
              rows: view.rows.map((row) => ({
                ...row,
                clientDelivery: decisionsByMembership.get(row.id) ?? null,
                clientDeliveryObservedAt: clientDecisions.observedAt,
              })),
            },
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
