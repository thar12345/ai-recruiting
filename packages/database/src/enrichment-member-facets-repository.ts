import {
  parseEnrichmentMemberFacets,
  parseEnrichmentMemberFacetsQuery,
  type CampaignMemberEnrichmentFacetPort,
  type CampaignMembersOptionalRead,
  type EnrichmentMemberFacets,
} from "@provena/application";

import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import { isPublicationSerializationFailure } from "./publication-values.ts";

const unavailable = Object.freeze({ kind: "unavailable" as const });

/**
 * Unwired M7 reader. Publish alone owns transaction/savepoints/retries; this
 * factory uses its exact supplied executor and never opens a connection.
 */
export function createEnrichmentMemberFacetsRepository(
  execute: CampaignPublicationQueryExecutor,
): CampaignMemberEnrichmentFacetPort<EnrichmentMemberFacets> {
  return {
    async loadEnrichmentMemberFacets(
      input,
    ): Promise<CampaignMembersOptionalRead<EnrichmentMemberFacets>> {
      const query = parseEnrichmentMemberFacetsQuery(input);
      if (query === null) return unavailable;
      try {
        const rows = await execute`select private.load_enrichment_member_facets(
          ${query.actorMemberId}::uuid, ${query.actorAuthUserId}::uuid,
          ${query.campaignId}::uuid, ${query.pageMembershipIds}::uuid[]) as result`;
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
        return parseEnrichmentMemberFacets(row.result, query) ?? unavailable;
      } catch (error) {
        // Do not mask a proven whole-transaction abort behind optional-facet
        // unavailability. The coordinator must discard and repeat its snapshot.
        if (isPublicationSerializationFailure(error)) throw error;
        return unavailable;
      }
    },
  };
}
