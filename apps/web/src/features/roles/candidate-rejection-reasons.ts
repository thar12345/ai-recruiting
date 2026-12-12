import {
  candidateReviewStandardReasonCodes,
  type CandidateReviewRejectionPickInput,
} from "@provena/domain";
import { z } from "zod";
import { sourcingRejectionBrainReasonMaximum } from "@/features/roles/sourcing-cards-contract";

/**
 * PRO-518. The reasons a Member picked when rejecting a candidate, in pick
 * order, from the review standards and the current Role Brain's anti-patterns.
 * The Server Actions accept exactly one form field for them, a JSON array, so
 * a rejection carries all of its picks or none; the note travels beside it as
 * `reasonText`. The limit is structural only: each option can be picked once,
 * so a list cannot be longer than the options there are.
 */
export const rejectionReasonsField = "rejectionReasons";

export const rejectionReasonsMaximum =
  candidateReviewStandardReasonCodes.length +
  sourcingRejectionBrainReasonMaximum;

const pickSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("standard"),
    code: z.string().max(64),
    catalogVersion: z.number().int(),
  }),
  z.strictObject({
    kind: z.literal("brain"),
    itemId: z.string().max(64),
    versionId: z.string().max(64),
  }),
]);
const picksSchema = z.array(pickSchema).max(rejectionReasonsMaximum);

export function serializeRejectionReasons(
  picks: readonly CandidateReviewRejectionPickInput[],
): string {
  return JSON.stringify(
    picks.map((pick) =>
      pick.kind === "standard"
        ? {
            kind: "standard",
            code: pick.code,
            catalogVersion: pick.catalogVersion,
          }
        : { kind: "brain", itemId: pick.itemId, versionId: pick.versionId },
    ),
  );
}

/** The picks a form field carries, or null when it is not exactly a valid
 * list: not JSON, not an array, too long, or holding anything else. Whether
 * each pick is a real reason is the domain validator's and the database's
 * question. */
export function parseRejectionReasons(
  raw: string,
): readonly CandidateReviewRejectionPickInput[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = picksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
