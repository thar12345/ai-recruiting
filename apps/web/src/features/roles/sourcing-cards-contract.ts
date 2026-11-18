import { candidateReviewStandardReasonCodes } from "@provena/domain";
import {
  sourcingChecklistEvidenceV6Schema,
  sourcingChecklistEvidenceV7Schema,
  sourcingProfileJudgementVerdicts,
  sourcingResultsPageSizeSchema,
  sourcingRunResultEligibilities,
  sourcingSignalScoreFactsSchema,
  type SourcingChecklistEvidence,
} from "@provena/contracts";
import { z } from "zod";

import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";
import type {
  SourcingResultsPaginationView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";

/**
 * One page of a band's cards, as the chat's pack panel reads them (`Show more`).
 * The server and the browser both import this file, so it carries no
 * server-only code. The
 * browser parses every answer with it, because a profile is personal data drawn
 * into the page and its photo and links are followed.
 *
 * Each bound repeats what the server reads: an answer outside them did not come
 * from it. The profile is the same schema the Candidates detail answer uses.
 */
const uuid = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
const verdict = z.enum(sourcingProfileJudgementVerdicts);
const httpsUrl = z
  .string()
  .max(2048)
  .refine(
    (value) => URL.canParse(value) && new URL(value).protocol === "https:",
  );

/** The most Role Brain anti-patterns a results read offers as rejection
 * reasons. A rejection can cite each once, so this also bounds its picks. */
export const sourcingRejectionBrainReasonMaximum = 100;

const decisionSchema = z.strictObject({
  action: z.enum(["approve", "reject"]),
  actorDisplayName: z.string().max(300).nullable(),
  actorMemberId: uuid,
  note: z.string().max(2_000).nullable(),
  occurredAt: timestamp,
  reasonText: z.string().max(2_000).nullable(),
});

const criterionSchema = z.strictObject({
  correction: z
    .strictObject({
      humanVerdict: verdict,
      note: z.string().max(2_000).nullable(),
    })
    .nullable(),
  criterionEvaluationId: uuid,
  judgeVerdict: verdict.nullable(),
  requirementId: z.string().min(1).max(200).nullable(),
  role: z.enum(["requirement", "preference"]),
});

const reviewRowSchema = z.strictObject({
  candidacyId: uuid.nullable(),
  candidacyLockVersion: z
    .string()
    .regex(/^(0|[1-9]\d*)$/u)
    .nullable(),
  criteria: z.array(criterionSchema).max(100),
  decision: decisionSchema.nullable(),
  decisionRow: z.strictObject({ resultId: uuid, runId: uuid }).nullable(),
  // Always null on a card page, which reads no profile. Kept nullable only
  // because the client tests of the cards component still build rows with a
  // saved profile and send them through this schema.
  profile: sourcingProfileResponseSchema.nullable(),
  profileSnapshotId: uuid,
  resultId: uuid,
  reviewable: z.boolean(),
  reviewDisposition: z.enum([
    "pending",
    "approved",
    "rejected",
    "skipped",
    "not_reviewable",
  ]),
  strategyVersionId: uuid,
  unavailableReason: z
    .enum([
      "already_decided",
      "role_inactive",
      "role_brain_not_approved",
      "ineligible",
      "candidate_changed",
      "suppressed",
      "run_superseded",
    ])
    .nullable(),
});

const alsoInSchema = z.strictObject({
  decision: z.enum(["approved", "pending", "rejected", "skipped"]).nullable(),
  runId: uuid.nullable(),
  runNumber: z.number().int().nullable(),
  strategyId: uuid.nullable(),
  threadNumber: z.number().int().nullable(),
  threadTitle: z.string().max(500).nullable(),
});

const checklistEvidenceSchema = z.discriminatedUnion("schemaVersion", [
  sourcingChecklistEvidenceV6Schema,
  sourcingChecklistEvidenceV7Schema,
]) satisfies z.ZodType<SourcingChecklistEvidence>;

const cardRowSchema = z.strictObject({
  alsoIn: alsoInSchema.nullable(),
  band: z.enum(["match", "near_miss"]).nullable(),
  candidacyId: uuid.nullable(),
  checklistEvidence: checklistEvidenceSchema.nullable(),
  currentCompanyName: z.string().max(300).nullable(),
  currentTitle: z.string().max(300).nullable(),
  displayedScore: z.number().nullable(),
  eligibility: z.enum(sourcingRunResultEligibilities),
  evaluatedScore: z.number().nullable(),
  evaluationKind: z
    .enum(["judgement", "deterministic", "not_ranked", "checklist"])
    .nullable(),
  fullName: z.string().min(1).max(300),
  fullyScored: z.boolean(),
  headline: z.string().max(500).nullable(),
  judgementPending: z.number().int().min(0),
  linkedinUrl: httpsUrl.nullable(),
  location: z.string().max(300).nullable(),
  matchRank: z.number().int(),
  matchScore: z.number().nullable(),
  notFullyScored: z.boolean(),
  photoUrl: httpsUrl.nullable(),
  providerRank: z.number().int(),
  rankingReason: z.string().max(2_000).nullable(),
  resultId: uuid,
  review: reviewRowSchema.nullable(),
  scoringState: z.enum(["pending"]).nullable(),
  tenure: sourcingSignalScoreFactsSchema.shape.tenure,
  tier: z.number().int().nullable(),
  trajectory: sourcingSignalScoreFactsSchema.shape.trajectory,
}) satisfies z.ZodType<SourcingResultsRowView>;

const paginationSchema = z.strictObject({
  hasNext: z.boolean(),
  hasPrevious: z.boolean(),
  page: z.number().int().min(1),
  pageSize: sourcingResultsPageSizeSchema,
  rangeEnd: z.number().int().min(0),
  rangeStart: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  totalPages: z.number().int().min(0),
}) satisfies z.ZodType<SourcingResultsPaginationView>;

const reviewRunSchema = z.strictObject({
  approvedCount: z.number().int().min(0),
  readyCount: z.number().int().min(0),
  rejectedCount: z.number().int().min(0),
  rejectionReasons: z.strictObject({
    brain: z
      .array(
        z.strictObject({
          itemId: z.string().min(1),
          stableKey: z.string().min(1),
          text: z.string().min(1),
        }),
      )
      .max(sourcingRejectionBrainReasonMaximum),
    brainVersionId: uuid.nullable(),
    standardCatalogVersion: z.number().int().min(0),
    standards: z.array(z.enum(candidateReviewStandardReasonCodes)).max(20),
  }),
  roleActive: z.boolean(),
  roleBrainApproved: z.boolean(),
  runId: uuid,
  runSuperseded: z.boolean(),
  undecidedCount: z.number().int().min(0),
  unavailableCount: z.number().int().min(0),
}) satisfies z.ZodType<SourcingResultsReviewRunView>;

const count = z.number().int().min(0);

const runSchema = z.strictObject({
  batchSize: count,
  completedAt: timestamp.nullable(),
  createdAt: timestamp,
  eligibleCount: count,
  evaluationJobId: uuid.nullable(),
  failureCode: z.string().max(100).nullable(),
  hiddenCount: count,
  id: uuid,
  judgementCriteriaCount: count,
  kind: z.enum(["checklist", "legacy"]),
  matchCount: count,
  missingCount: count,
  nearMissCount: count,
  netNewCount: count,
  pendingJudgementCount: count,
  requestedByName: z.string().max(300).nullable(),
  returnedCount: count,
  runNumber: z.number().int().min(1),
  scoredCount: count,
  source: z.enum(["crust_search", "exa_search", "linkedin_url_import"]),
  status: z.string().min(1).max(50),
}) satisfies z.ZodType<SourcingResultsRunView>;

/** The bands the cards read. A run that never banded its rows (written before
 * the checklist) is one `all` group. */
export const sourcingCardsBands = ["match", "near_miss", "all"] as const;
export type SourcingCardsBand = (typeof sourcingCardsBands)[number];

/** Every page reads this many cards; a group shows its first page and adds the
 * next with Show more. One size serves both, because Show more asks for the
 * next page number and the cards' ordinals are counted in pages of this size.
 * A card's face is read with the page, so the page is kept small. */
export const sourcingCardsPageSize = 25;

/** Where a card's saved profile is read when its details open. */
export function sourcingCardProfilePath(
  roleId: string,
  runId: string,
  resultId: string,
): string {
  const query = new URLSearchParams({ result: resultId, run: runId });
  return `/api/roles/${roleId}/sourcing/profile?${query.toString()}`;
}

export const sourcingCardsPageResponseSchema = z.strictObject({
  band: z.enum(sourcingCardsBands),
  pagination: paginationSchema,
  /** The labels of the run's requirements, read for the version the run is
   * pinned to; null when they cannot be read, and the cards are then not drawn. */
  requirementLabels: z
    .record(z.string().min(1).max(200), z.string().max(500))
    .nullable(),
  review: reviewRunSchema,
  // The widest page the results door serves, so a page of any accepted size
  // parses.
  rows: z.array(cardRowSchema).max(100),
  run: runSchema,
});

export type SourcingCardsPageResponse = z.infer<
  typeof sourcingCardsPageResponseSchema
>;
