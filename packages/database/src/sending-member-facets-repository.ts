import {
  parseSendingMemberFacets,
  parseSendingMemberFacetsQuery,
  parseRoleContactCounts,
  parseRoleContactCountsQuery,
  type CampaignMemberSendingFacetPort,
  type CampaignMembersOptionalRead,
  type SendingMemberFacets,
  type RoleContactCountsPort,
} from "@provena/application";

import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import { isPublicationSerializationFailure } from "./publication-values.ts";

const unavailable = Object.freeze({ kind: "unavailable" as const });

/**
 * M13's protected Sending facet, deliberately bound to Publish's supplied
 * transaction executor. It never opens a pool or combines another snapshot.
 */
export function createSendingMemberFacetsRepository(
  execute: CampaignPublicationQueryExecutor,
): CampaignMemberSendingFacetPort<SendingMemberFacets> {
  return {
    async loadMemberSendingFacets(
      input,
    ): Promise<CampaignMembersOptionalRead<SendingMemberFacets>> {
      const query = parseSendingMemberFacetsQuery(input);
      if (query === null) return unavailable;
      try {
        const rows =
          await execute`select private.load_member_sending_facets_with_summary(
          ${query.actorMemberId}::uuid,${query.actorAuthUserId}::uuid,
          ${query.campaignId}::uuid,${query.pageMembershipIds}::uuid[]
        ) as result`;
        if (!Array.isArray(rows) || rows.length !== 1) return unavailable;
        const row: unknown = rows[0];
        if (
          typeof row !== "object" ||
          row === null ||
          Array.isArray(row) ||
          Object.keys(row).length !== 1 ||
          !("result" in row)
        )
          return unavailable;
        const parsed = parseSendingMemberFacets(row.result, query);
        return parsed === null || parsed.summaryMembers === undefined
          ? unavailable
          : Object.freeze({ kind: "available" as const, value: parsed });
      } catch (error) {
        if (isPublicationSerializationFailure(error)) throw error;
        return unavailable;
      }
    },
  };
}

export function createRoleContactCountsRepository(
  execute: CampaignPublicationQueryExecutor,
): RoleContactCountsPort {
  return {
    async loadRoleContactCounts(input) {
      const query = parseRoleContactCountsQuery(input);
      if (query === null) return null;
      try {
        const rows = await execute`select private.load_role_contact_counts(
          ${query.actorMemberId}::uuid,${query.actorAuthUserId}::uuid,
          ${query.roleId}::uuid
        ) as result`;
        if (!Array.isArray(rows) || rows.length !== 1) return null;
        const row: unknown = rows[0];
        return typeof row === "object" &&
          row !== null &&
          !Array.isArray(row) &&
          Object.keys(row).length === 1 &&
          "result" in row
          ? parseRoleContactCounts(row.result, query)
          : null;
      } catch {
        return null;
      }
    },
  };
}
