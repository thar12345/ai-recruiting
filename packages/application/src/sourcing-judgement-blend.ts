/**
 * F13 (PRO-263). The pure, deterministic blend that combines a row's already-
 * persisted F7 signal scores with a batch of freshly judged judgement
 * verdicts into one 0-100 score and a 1-3 tier -- the product's sourcing
 * weight/denominator semantics again (V1-SRC-8), the same shape
 * `sourcing-signal-scorer.ts` already uses: high/medium/low magnitudes 3/2/1
 * over one denominator of every scored-or-unknown signal criterion plus
 * every judgement criterion (a `not_scorable` signal criterion is excluded,
 * exactly as F7 excludes it; a judgement criterion always counts, since the
 * model always returns a verdict for it). No clock, no fetch, no database:
 * this module never talks to the AI provider or PostgreSQL, so a golden
 * vector pinned today reads the same tomorrow.
 *
 * `not_enough_evidence` fulfils zero but still occupies the denominator
 * (PRD V1-SRC-8): an unscored profile is never rewarded for a criterion
 * nobody could evaluate, mirroring `unknown` on the signal side.
 */

import {
  sourcingProfileJudgementThresholdsVersion,
  sourcingProfileJudgementTierHighScore,
  sourcingProfileJudgementTierMidScore,
  type SourcingProfileJudgementVerdict,
  type SourcingSearchCriterionWeight,
  type SourcingSignalScores,
} from "@provena/contracts";

import { weightMagnitude } from "./sourcing-signal-scorer.ts";

export type SourcingJudgementAssessmentInput = Readonly<{
  explanation: string;
  strategyCriterionId: string;
  verdict: SourcingProfileJudgementVerdict;
  weight: SourcingSearchCriterionWeight;
}>;

export type SourcingCriterionEvaluationOutcome =
  "matched" | "missed" | "partial" | "unknown";

export type SourcingJudgementCriterionBlend = Readonly<{
  explanation: string;
  outcome: SourcingCriterionEvaluationOutcome;
  scoreContribution: number;
  strategyCriterionId: string;
}>;

export type SourcingJudgementBlendResult = Readonly<{
  criteria: readonly SourcingJudgementCriterionBlend[];
  score: number;
  thresholdsVersion: typeof sourcingProfileJudgementThresholdsVersion;
  tier: 1 | 2 | 3;
}>;

function verdictFulfilment(verdict: SourcingProfileJudgementVerdict): number {
  switch (verdict) {
    case "met":
      return 1;
    case "partly":
      return 0.5;
    case "not":
    case "not_enough_evidence":
      return 0;
  }
}

export function sourcingJudgementVerdictOutcome(
  verdict: SourcingProfileJudgementVerdict,
): SourcingCriterionEvaluationOutcome {
  switch (verdict) {
    case "met":
      return "matched";
    case "partly":
      return "partial";
    case "not":
      return "missed";
    case "not_enough_evidence":
      return "unknown";
  }
}

function tierForScore(score: number): 1 | 2 | 3 {
  if (score >= sourcingProfileJudgementTierHighScore) return 1;
  if (score >= sourcingProfileJudgementTierMidScore) return 2;
  return 3;
}

function roundToFourPlaces(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Blends a row's persisted F7 `signalScores` with this run's freshly judged
 * assessments into one score, tier and per-judgement-criterion contribution.
 * `assessments` must cover every judgement criterion exactly once --
 * `sourcing-run-evaluation.ts` validates that against the batch's own
 * criteria list before this ever runs, so this module trusts its input.
 */
export function blendSourcingJudgement(
  signalScores: SourcingSignalScores,
  assessments: readonly SourcingJudgementAssessmentInput[],
): SourcingJudgementBlendResult {
  let weightedSum = 0;
  let weightTotal = 0;

  for (const criterion of signalScores.criteria) {
    if (criterion.status === "not_scorable") continue;
    const magnitude = weightMagnitude[criterion.weight];
    weightedSum += magnitude * criterion.fulfilment;
    weightTotal += magnitude;
  }

  const blendedCriteria: SourcingJudgementCriterionBlend[] = [];
  for (const assessment of assessments) {
    const magnitude = weightMagnitude[assessment.weight];
    const fulfilment = verdictFulfilment(assessment.verdict);
    weightedSum += magnitude * fulfilment;
    weightTotal += magnitude;
    blendedCriteria.push(
      Object.freeze({
        explanation: assessment.explanation,
        outcome: sourcingJudgementVerdictOutcome(assessment.verdict),
        // Reconciled to the run's actual total weight once it is known,
        // below -- weightTotal is still accumulating at this point.
        scoreContribution: magnitude * fulfilment,
        strategyCriterionId: assessment.strategyCriterionId,
      }),
    );
  }

  const rawScore = weightTotal === 0 ? 0 : (100 * weightedSum) / weightTotal;
  const clampedScore = Math.min(100, Math.max(0, rawScore));
  const score = roundToFourPlaces(clampedScore);

  const reconciledCriteria = blendedCriteria.map((criterion) =>
    Object.freeze({
      ...criterion,
      scoreContribution: roundToFourPlaces(
        weightTotal === 0
          ? 0
          : Math.min(
              100,
              Math.max(0, (100 * criterion.scoreContribution) / weightTotal),
            ),
      ),
    }),
  );

  return Object.freeze({
    criteria: Object.freeze(reconciledCriteria),
    score,
    thresholdsVersion: sourcingProfileJudgementThresholdsVersion,
    tier: tierForScore(score),
  });
}
