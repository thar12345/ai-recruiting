import {
  campaignPublicationRefusalCodes,
  type PublishCampaignMembersPort,
  type ReadyPoolPort,
  type ReadyPoolMember,
  type PublicationBatchDismissalPort,
} from "@provena/application";
import {
  isCandidacyOrigin,
  parseCampaignPublicationExclusionsV1,
  parseCampaignPublicationRequest,
} from "@provena/domain";
import {
  publicationRows,
  publicationKeys,
  publicationUuid,
  publicationCount,
  publicationString,
  publicationNullable,
  publicationDate,
  retryPublicationSerialization,
} from "./publication-values.ts";

export type CampaignPublicationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

function readyMember(value: unknown): ReadyPoolMember {
  const row = publicationKeys(value, [
    "candidacyId",
    "personId",
    "fullName",
    "currentTitle",
    "currentCompanyName",
    "currentTier",
    "currentRankingReason",
    "origin",
    "scoringComplete",
    "updatedAt",
    "suppression",
    "otherRoleTitle",
  ]);
  const tier = publicationNullable(row.currentTier, publicationCount);
  if (tier !== null && (tier < 1 || tier > 3))
    throw new TypeError("Invalid publication tier.");
  if (!isCandidacyOrigin(row.origin))
    throw new TypeError("Invalid candidacy origin.");
  return Object.freeze({
    candidacyId: publicationUuid(row.candidacyId),
    personId: publicationUuid(row.personId),
    fullName: publicationString(row.fullName),
    currentTitle: publicationNullable(row.currentTitle, publicationString),
    currentCompanyName: publicationNullable(
      row.currentCompanyName,
      publicationString,
    ),
    currentTier: tier,
    currentRankingReason: publicationNullable(
      row.currentRankingReason,
      publicationString,
    ),
    origin: row.origin,
    scoringComplete:
      typeof row.scoringComplete === "boolean"
        ? row.scoringComplete
        : (() => {
            throw new TypeError("Invalid scoring completeness.");
          })(),
    updatedAt: publicationDate(row.updatedAt),
    otherRoleTitle: publicationNullable(row.otherRoleTitle, publicationString),
    suppression: publicationNullable(row.suppression, (value) => {
      const suppression = publicationKeys(value, [
        "id",
        "reason",
        "addedByName",
        "addedAt",
      ]);
      const reason = publicationString(suppression.reason);
      if (
        // M8 added `complaint` to the stored vocabulary, so a reader written
        // before it rejects a reason the database now permits and throws on the
        // first such row. `bounce` and `unsubscribe` are retired but stay
        // readable until the writer that still produces one is replaced.
        ![
          "bounce",
          "client_dnc",
          "complaint",
          "manual",
          "not_interested",
          "other",
          "unsubscribe",
        ].includes(reason)
      )
        throw new TypeError("Invalid suppression reason.");
      return Object.freeze({
        id: publicationUuid(suppression.id),
        reason,
        addedByName: publicationNullable(
          suppression.addedByName,
          publicationString,
        ),
        addedAt: publicationDate(suppression.addedAt),
      });
    }),
  });
}

export function createCampaignPublicationRepository(
  execute: CampaignPublicationQueryExecutor,
  createError: () => Error,
): PublishCampaignMembersPort & ReadyPoolPort & PublicationBatchDismissalPort {
  return {
    publishCampaignMembers: async (command) => {
      const request = parseCampaignPublicationRequest({
        roleId: command.roleId,
        candidacyIds: command.candidacyIds,
        idempotencyKey: command.idempotencyKey,
      });
      if (request === null) return { outcome: "invalid_request" };
      try {
        publicationUuid(command.actorMemberId);
        publicationUuid(command.actorAuthUserId);
        publicationUuid(command.correlationId);
        const rows = publicationRows(
          await retryPublicationSerialization(
            () => execute`
          select outcome, batch_id as "batchId", published_count as "publishedCount",
            excluded_json as "exclusions", campaign_version_id as "campaignVersionId"
          from private.publish_campaign_members(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${request.roleId}::uuid, ${request.candidacyIds}::uuid[], ${request.idempotencyKey}::text, ${command.correlationId}::uuid)
        `,
          ),
        );
        if (rows.length !== 1) throw createError();
        const row = publicationKeys(rows[0], [
          "outcome",
          "batchId",
          "publishedCount",
          "exclusions",
          "campaignVersionId",
        ]);
        for (const code of campaignPublicationRefusalCodes)
          if (row.outcome === code) {
            if (
              row.batchId !== null ||
              row.publishedCount !== null ||
              row.exclusions !== null ||
              row.campaignVersionId !== null
            )
              throw createError();
            return { outcome: code };
          }
        const exclusions = parseCampaignPublicationExclusionsV1(row.exclusions);
        if (
          exclusions === null ||
          exclusions.excluded.some(
            (item) => !request.candidacyIds.includes(item.candidacyId),
          )
        )
          throw createError();
        const count = publicationCount(row.publishedCount);
        if (count + exclusions.excluded.length !== request.candidacyIds.length)
          throw createError();
        if (row.outcome === "nothing_published") {
          if (
            count !== 0 ||
            row.batchId !== null ||
            row.campaignVersionId !== null
          )
            throw createError();
          return { outcome: "nothing_published", exclusions };
        }
        if (
          (row.outcome !== "published" && row.outcome !== "replayed") ||
          count === 0
        )
          throw createError();
        return {
          outcome: row.outcome,
          batchId: publicationUuid(row.batchId),
          campaignVersionId: publicationUuid(row.campaignVersionId),
          publishedCount: count,
          exclusions,
        };
      } catch {
        throw createError();
      }
    },
    loadReadyPool: async (query) => {
      try {
        publicationUuid(query.actorMemberId);
        publicationUuid(query.actorAuthUserId);
        publicationUuid(query.roleId);
        const rows = publicationRows(
          await execute`select outcome, row_json as "row" from private.load_ready_pool_v2(
          ${query.actorMemberId}::uuid, ${query.actorAuthUserId}::uuid, ${query.roleId}::uuid)`,
        );
        const head = publicationKeys(rows[0], ["outcome", "row"]);
        if (
          (head.outcome === "actor_forbidden" ||
            head.outcome === "role_not_found") &&
          rows.length === 1 &&
          head.row === null
        )
          return { outcome: head.outcome };
        if (head.outcome !== "loaded" || head.row !== null) throw createError();
        const members = rows.slice(1).map((value) => {
          const row = publicationKeys(value, ["outcome", "row"]);
          if (row.outcome !== "loaded") throw createError();
          return readyMember(row.row);
        });
        if (
          new Set(members.map((row) => row.candidacyId)).size !== members.length
        )
          throw createError();
        return { outcome: "loaded", rows: Object.freeze(members) };
      } catch {
        return { outcome: "unavailable" };
      }
    },
    dismissPublicationBatchSummary: async (command) => {
      try {
        publicationUuid(command.actorMemberId);
        publicationUuid(command.actorAuthUserId);
        publicationUuid(command.batchId);
        const rows = publicationRows(
          await execute`select private.dismiss_publication_batch_summary(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid, ${command.batchId}::uuid) as outcome`,
        );
        if (rows.length !== 1) throw createError();
        const row = publicationKeys(rows[0], ["outcome"]);
        if (
          row.outcome !== "dismissed" &&
          row.outcome !== "already_dismissed" &&
          row.outcome !== "not_found" &&
          row.outcome !== "actor_forbidden"
        )
          throw createError();
        return { outcome: row.outcome };
      } catch {
        throw createError();
      }
    },
  };
}
