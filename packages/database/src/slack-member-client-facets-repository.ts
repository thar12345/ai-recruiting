import {
  parseSendingMemberFacetsWithClientDecisions,
  parseSendingMemberFacetsQuery,
  type SendingMemberClientDecisionsPort,
} from "@provena/application";
import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import { isPublicationSerializationFailure } from "./publication-values.ts";

/** Bind to the supplied snapshot transaction when composing an Outreach page. */
export function createSlackMemberClientFacetsRepository(
  execute: CampaignPublicationQueryExecutor,
): SendingMemberClientDecisionsPort {
  const unavailable = Object.freeze({ kind: "unavailable" as const });
  return {
    async loadMemberSendingFacetsWithClientDecisions(input) {
      const p = parseSendingMemberFacetsQuery(input);
      if (p === null) return unavailable;
      try {
        const rows =
          await execute`select private.load_member_sending_facets_with_client_decisions(
          ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid,
          ${p.campaignId}::uuid, ${p.pageMembershipIds}::uuid[]) as result`;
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
        const value = parseSendingMemberFacetsWithClientDecisions(
          row.result,
          p,
        );
        return value === null
          ? unavailable
          : Object.freeze({ kind: "available" as const, value });
      } catch (error) {
        if (isPublicationSerializationFailure(error)) throw error;
        return unavailable;
      }
    },
  };
}
