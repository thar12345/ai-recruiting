import "server-only";

import {
  parseEnrichmentMemberFacets,
  type ReadyPoolResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";
import {
  projectEnrichmentFacet,
  type EnrichmentProjection,
} from "./enrichment-facet";
import {
  membersPageSize,
  toMembersView,
  type MembersData,
} from "./members-view-model";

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
    return {
      status: "ready",
      view: toMembersView(result.snapshot, readyPool, new Date(), enrichment),
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
