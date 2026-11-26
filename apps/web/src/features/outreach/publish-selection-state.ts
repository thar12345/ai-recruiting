import {
  campaignPublicationRefusalCodes,
  type PublishCampaignMembersResult,
  type ReadyPoolResult,
} from "@provena/application";
import {
  candidacyOrigins,
  isSuppressionReason,
  parseCampaignPublicationExclusionsV1,
  type CampaignPublicationRequest,
} from "@provena/domain";
import { z } from "zod";

export const publishSelectionLimit = 500;
const candidateSchema = z
  .object({
    candidacyId: z.uuid(),
    fullName: z.string().min(1),
    title: z.string().nullable(),
    company: z.string().nullable(),
    tier: z.number().int().nonnegative().nullable(),
    rankingReason: z.string().nullable(),
    origin: z.enum(candidacyOrigins),
    scoringComplete: z.boolean(),
    otherRoleTitle: z.string().nullable(),
    suppression: z
      .object({
        reason: z.enum([
          "bounce",
          "client_dnc",
          "manual",
          "not_interested",
          "other",
          "unsubscribe",
          "complaint",
          "unavailable",
        ]),
        addedByName: z.string().nullable(),
        addedAt: z.iso.datetime(),
      })
      .strict()
      .nullable(),
  })
  .strict();
const poolSchema = z
  .object({ outcome: z.literal("loaded"), rows: z.array(candidateSchema) })
  .strict();
export type PublishCandidate = z.infer<typeof candidateSchema>;
export type PublishReadyPool =
  | Readonly<{ outcome: "loaded"; rows: readonly PublishCandidate[] }>
  | Readonly<{ outcome: "unavailable" }>;

/** Preserve the protected reader's full order. No email, URL, Person or suppression identifier crosses this view boundary. */
export function toPublishReadyPool(result: ReadyPoolResult): PublishReadyPool {
  if (result.outcome !== "loaded") return { outcome: "unavailable" };
  try {
    return parsePublishReadyPool({
      outcome: "loaded",
      rows: result.rows.map((row) => ({
        candidacyId: row.candidacyId,
        fullName: row.fullName,
        title: row.currentTitle,
        company: row.currentCompanyName,
        tier: row.currentTier,
        rankingReason:
          row.currentRankingReason === "signal_criteria_only" ||
          row.currentRankingReason === "no_scorable_ranking_criteria"
            ? null
            : row.currentRankingReason,
        origin: row.origin,
        scoringComplete: row.scoringComplete,
        otherRoleTitle: row.otherRoleTitle,
        suppression:
          row.suppression === null
            ? null
            : {
                reason:
                  isSuppressionReason(row.suppression.reason) ||
                  row.suppression.reason === "complaint"
                    ? row.suppression.reason
                    : "unavailable",
                addedByName: row.suppression.addedByName,
                addedAt: row.suppression.addedAt.toISOString(),
              },
      })),
    });
  } catch {
    return { outcome: "unavailable" };
  }
}

export function parsePublishReadyPool(input: unknown): PublishReadyPool {
  const parsed = poolSchema.safeParse(input);
  if (
    !parsed.success ||
    new Set(parsed.data.rows.map((row) => row.candidacyId.toLowerCase()))
      .size !== parsed.data.rows.length
  )
    return { outcome: "unavailable" };
  return {
    outcome: "loaded",
    rows: parsed.data.rows.map((row) => ({
      ...row,
      candidacyId: row.candidacyId.toLowerCase(),
    })),
  };
}

export type PublishConfirmationResult =
  | PublishCampaignMembersResult
  | Readonly<{ outcome: "outcome_unknown" | "precommit_unavailable" }>;
export type PublishedSelection = Extract<
  PublishCampaignMembersResult,
  { outcome: "published" | "replayed" }
>;
const exclusionSchema = z.unknown().transform((value, context) => {
  const exclusions = parseCampaignPublicationExclusionsV1(value);
  if (exclusions !== null) return exclusions;
  context.addIssue({ code: "custom", message: "Invalid exclusions" });
  return z.NEVER;
});
const confirmationSchema = z.union([
  z
    .object({
      outcome: z.enum(["published", "replayed"]),
      batchId: z.uuid(),
      campaignVersionId: z.uuid(),
      publishedCount: z.number().int().min(1).max(publishSelectionLimit),
      exclusions: exclusionSchema,
    })
    .strict(),
  z
    .object({
      outcome: z.literal("nothing_published"),
      exclusions: exclusionSchema,
    })
    .strict(),
  z
    .object({
      outcome: z.enum([
        ...campaignPublicationRefusalCodes,
        "outcome_unknown",
        "precommit_unavailable",
      ]),
    })
    .strict(),
]);

/** An unreadable response cannot prove that a transaction did not commit. */
export function parsePublishConfirmation(
  input: unknown,
  request: CampaignPublicationRequest,
): PublishConfirmationResult {
  const result = confirmationSchema.safeParse(input);
  if (!result.success) return { outcome: "outcome_unknown" };
  if ("exclusions" in result.data) {
    const selected = new Set(request.candidacyIds);
    const count =
      "publishedCount" in result.data ? result.data.publishedCount : 0;
    if (
      result.data.exclusions.excluded.some(
        (row) => !selected.has(row.candidacyId),
      ) ||
      count + result.data.exclusions.excluded.length !== selected.size
    )
      return { outcome: "outcome_unknown" };
  }
  return result.data;
}
