import {
  criterionVerdictCorrectionsSchema,
  sourcingProfileJudgementVerdicts,
  type CriterionVerdictCorrection,
  type SourcingProfileJudgementVerdict,
} from "@provena/contracts";

/**
 * PRO-347. A Member's disagreement with the judge about one criterion of a
 * candidate, held on the results screen until Approve or Reject sends it with
 * the decision. The Server Actions accept exactly one form field for them, a
 * JSON array, so a decision carries all of its corrections or none.
 */
export const criterionCorrectionsField = "criterionCorrections";

export type CriterionCorrectionDraft = CriterionVerdictCorrection;

/** The stored `criterion_evaluations.outcome` vocabulary, as the judge's
 * verdicts map to it (`partly` is stored as `partial`). */
export type CriterionJudgeOutcome =
  "matched" | "partial" | "missed" | "unknown" | "not_applicable";

const judgeVerdictByOutcome: Readonly<
  Record<CriterionJudgeOutcome, SourcingProfileJudgementVerdict | null>
> = {
  matched: "met",
  partial: "partly",
  missed: "not",
  unknown: "not_enough_evidence",
  not_applicable: null,
};

/** What the judge said, in the judge's own words, or null for an outcome the
 * judge never writes. */
export function judgeVerdictFromOutcome(
  outcome: CriterionJudgeOutcome,
): SourcingProfileJudgementVerdict | null {
  return judgeVerdictByOutcome[outcome];
}

/** The verdicts a Member can correct to: every one but the judge's own. */
export function otherVerdicts(
  judgeVerdict: SourcingProfileJudgementVerdict,
): readonly SourcingProfileJudgementVerdict[] {
  return sourcingProfileJudgementVerdicts.filter(
    (verdict) => verdict !== judgeVerdict,
  );
}

/** A note is kept only when it says something. */
export function normalizeCorrectionNote(note: string): string | null {
  const trimmed = note.trim();
  return trimmed === "" ? null : trimmed;
}

export function serializeCriterionCorrections(
  drafts: readonly CriterionCorrectionDraft[],
): string {
  return JSON.stringify(
    drafts.map((draft) => ({
      criterionEvaluationId: draft.criterionEvaluationId,
      humanVerdict: draft.humanVerdict,
      note: draft.note,
    })),
  );
}

/** The corrections a form field carries, or null when it is not exactly a
 * valid list: not JSON, not an array, too long, repeating a criterion, or
 * holding anything else. */
export function parseCriterionCorrections(
  raw: string,
): readonly CriterionVerdictCorrection[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = criterionVerdictCorrectionsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
