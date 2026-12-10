import {
  parseCampaignSendingState,
  parseCampaignSendingStateQuery,
  type CampaignSendingStatePort,
} from "@provena/application";

export type CampaignSendingStateQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const unavailable = Object.freeze({ kind: "unavailable" as const });

export function createCampaignSendingStateRepository(
  execute: CampaignSendingStateQueryExecutor,
): CampaignSendingStatePort {
  return {
    async loadCampaignSendingState(input) {
      const query = parseCampaignSendingStateQuery(input);
      if (query === null) return unavailable;
      try {
        const rows =
          await execute`select private.load_campaign_sending_state_v3(
          ${query.actorMemberId}::uuid,
          ${query.actorAuthUserId}::uuid,
          ${query.roleId}::uuid
        ) as result`;
        if (!Array.isArray(rows) || rows.length !== 1) return unavailable;
        const row: unknown = rows[0];
        return typeof row === "object" &&
          row !== null &&
          !Array.isArray(row) &&
          Object.keys(row).length === 1 &&
          "result" in row
          ? parseCampaignSendingState(row.result, query)
          : unavailable;
      } catch {
        return unavailable;
      }
    },
  };
}
