import type {
  AcknowledgeCampaignBouncesCommand,
  CampaignBounceAcknowledgementPort,
  CampaignBounceAcknowledgementWrite,
} from "@provena/application";
import { isCampaignBounceAcknowledgementToken } from "@provena/domain";

import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import {
  publicationCount,
  publicationKeys,
  publicationRows,
  publicationUuid,
} from "./publication-values.ts";

const refusals = [
  "already_acknowledged",
  "stale",
  "archived",
  "not_found",
  "actor_forbidden",
  "invalid_request",
] as const;

function write(value: unknown): CampaignBounceAcknowledgementWrite {
  const rows = publicationRows(value);
  if (rows.length !== 1) throw new TypeError("Invalid acknowledgement result.");
  const row = publicationKeys(rows[0], ["outcome", "acknowledgedCount"]);
  const acknowledgedCount = publicationCount(row.acknowledgedCount);
  if (row.outcome === "acknowledged")
    return Object.freeze({ outcome: "acknowledged", acknowledgedCount });
  const refusal = refusals.find((outcome) => outcome === row.outcome);
  if (refusal === undefined || acknowledgedCount !== 0)
    throw new TypeError("Invalid acknowledgement outcome.");
  return Object.freeze({ outcome: refusal });
}

export function createCampaignBounceAcknowledgementRepository(
  execute: CampaignPublicationQueryExecutor,
  createError: () => Error,
): CampaignBounceAcknowledgementPort {
  return {
    acknowledgeCampaignBounces: async (
      command: AcknowledgeCampaignBouncesCommand,
    ) => {
      try {
        publicationUuid(command.actorMemberId);
        publicationUuid(command.actorAuthUserId);
        publicationUuid(command.roleId);
        publicationUuid(command.correlationId);
        if (!isCampaignBounceAcknowledgementToken(command.token))
          return { outcome: "invalid_request" };
        return write(
          await execute`select outcome, acknowledged_count as "acknowledgedCount" from private.acknowledge_campaign_bounces(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid, ${command.roleId}::uuid,
          ${command.token}::text, ${command.correlationId}::uuid)`,
        );
      } catch {
        throw createError();
      }
    },
  };
}
