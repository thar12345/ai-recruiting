/**
 * S6 (PRO-305). Resolves a checklist row's final band, evidence, score and
 * tier once the AI judge worker has verdicts for its judgement criteria --
 * the checklist-shaped counterpart to F13's legacy `sourcing-judgement-blend.ts`,
 * reused here rather than restated: a preference judgement criterion's
 * verdict blends into `matchScore` through the exact same weighted arithmetic
 * a legacy run's ranking judgement criterion already used, so F13's own
 * behaviour for a legacy run is untouched by this module's existence.
 *
 * Pure and deterministic: no clock, no fetch, no database. `runSourcingJudgementBatch`
 * (`sourcing-run-evaluation.ts`) is the one caller, joining a batch's
 * returned verdicts against the row's own staged `code_checklist_evidence_json`
 * before calling in.
 */

import {
  type SourcingChecklistBand,
  type SourcingChecklistEvidence,
  type SourcingProfileJudgementVerdict,
  type SourcingSearchCriterionWeight,
  type SourcingSignalScores,
} from "@provena/contracts";

import {
  computeBand,
  nearMissDisplayCloseness,
  type RequirementResult,
} from "./sourcing-checklist-evaluator.ts";
import {
  blendSourcingJudgement,
  sourcingJudgementVerdictOutcome,
  type SourcingJudgementAssessmentInput,
  type SourcingJudgementCriterionBlend,
} from "./sourcing-judgement-blend.ts";

/** One judged criterion's verdict, already joined against its persisted
 * `app.strategy_criteria` identity by the caller. `requirementId` is set
 * (and meaningful) only for `role: "requirement"`, naming which
 * `codeEvidence.requirements[i].id` this verdict resolves; a preference
 * criterion carries no requirement id, since it never appears in
 * `codeEvidence.requirements` at all. */
export type SourcingChecklistJudgementAssessmentInput = Readonly<{
  explanation: string;
  requirementId: string | null;
  role: "requirement" | "preference";
  strategyCriterionId: string;
  verdict: SourcingProfileJudgementVerdict;
  weight: SourcingSearchCriterionWeight;
}>;

export type SourcingChecklistJudgementResolution = Readonly<{
  band: SourcingChecklistBand;
  checklistEvidence: SourcingChecklistEvidence;
  matchScore: number | null;
  /** The row's preference-role verdicts blended into `matchScore`, ready to
   * write as `criterion_evaluations` -- a requirement-role verdict never
   * appears here, since it lives entirely inside `checklistEvidence`
   * instead (see the module doc comment). */
  preferenceAssessments: readonly SourcingJudgementCriterionBlend[];
  /** One row per judgement requirement, for the same admitted rows: the
   * verdict as a criterion outcome with a zero score contribution, since a
   * requirement gates the band instead of blending into the score. */
  requirementAssessments: readonly SourcingJudgementCriterionBlend[];
  tier: 1 | 2 | null;
}>;

/** met -> pass, partly -> near, not -> fail, not_enough_evidence ->
 * unverified -- the same fulfilment ladder a code-scored requirement uses.
 * Banding differs in one way: an unverified judged requirement is left out of
 * the band (see `resolveSourcingChecklistJudgement`), where an unverified
 * code rule still counts. */
function verdictRequirementStatus(
  verdict: SourcingProfileJudgementVerdict,
): Readonly<{ closeness: number | null; status: RequirementResult["status"] }> {
  switch (verdict) {
    case "met":
      return { closeness: 1, status: "pass" };
    case "partly":
      return { closeness: 0.5, status: "near" };
    case "not":
      return { closeness: 0, status: "fail" };
    case "not_enough_evidence":
      return { closeness: null, status: "unverified" };
  }
}

function tierForBand(band: SourcingChecklistBand): 1 | 2 | null {
  if (band === "match") return 1;
  if (band === "near_miss") return 2;
  return null;
}

/**
 * `codeEvidence` is the row's own staged evidence (`code_checklist_evidence_json`,
 * schemaVersion 6 once the database reader has upgraded a staged v3 to v5
 * row, every judgement-kind requirement carrying
 * `status: "pending_judgement"`); the resolved evidence keeps its
 * `evaluatorVersion`, since the code evaluator, not the judge, produced
 * the requirement results; `assessments` is every judged criterion
 * this batch resolved for this row -- a requirement-role assessment
 * overwrites its matching code entry's status/closeness/judgement, a
 * preference-role one blends into `matchScore` alongside the row's own
 * already-persisted F7 signal scores. A requirement whose id has no
 * matching assessment (not a judgement requirement, or a caller bug) keeps
 * its code result untouched.
 */
export function resolveSourcingChecklistJudgement(
  input: Readonly<{
    assessments: readonly SourcingChecklistJudgementAssessmentInput[];
    codeEvidence: SourcingChecklistEvidence;
    /** PRO-462. A LinkedIn import run's rows are never hidden: a verdict that
     * would hide one floors it at Near miss instead (see `floorImportBand`).
     * The evidence keeps every verdict and requirement status as judged. */
    hiddenFloor?: boolean;
    signalScores: SourcingSignalScores;
  }>,
): SourcingChecklistJudgementResolution {
  const requirementAssessments = new Map(
    input.assessments
      .filter((assessment) => assessment.role === "requirement")
      .map((assessment) => [assessment.requirementId, assessment] as const),
  );

  const results: RequirementResult[] = input.codeEvidence.requirements.map(
    (requirement) => {
      const assessment = requirementAssessments.get(requirement.id);
      if (assessment === undefined) {
        return {
          closeness: requirement.closeness,
          evidence: requirement.evidence,
          id: requirement.id,
          status: requirement.status,
        };
      }
      const { closeness, status } = verdictRequirementStatus(
        assessment.verdict,
      );
      return {
        closeness,
        evidence: requirement.evidence,
        id: requirement.id,
        status,
      };
    },
  );

  // A judged requirement the profile could not decide says nothing against
  // the person, so it never counts toward hiding them: the band is taken over
  // every other requirement. It also never counts toward a Match, so a person
  // who would otherwise match is a near miss while any of them is open.
  const unconfirmedJudgedIds = new Set(
    results
      .filter(
        (result) =>
          requirementAssessments.has(result.id) &&
          result.status === "unverified",
      )
      .map((result) => result.id),
  );
  const decided = computeBand(
    results.filter((result) => !unconfirmedJudgedIds.has(result.id)),
  );
  const computed =
    decided.band === "match" && unconfirmedJudgedIds.size > 0
      ? { band: "near_miss" as const, closeness: nearMissDisplayCloseness }
      : decided;
  const closeness = computed.closeness;
  const band: SourcingChecklistBand =
    input.hiddenFloor === true && computed.band === "hidden"
      ? "near_miss"
      : computed.band;

  // A hidden row is never admitted (no Candidacy, no evaluation), so its
  // preferences are never blended or reported -- resolveSourcingChecklistJudgement's
  // caller must not write criterion_evaluations for one.
  const preferenceAssessments =
    band === "hidden"
      ? []
      : input.assessments.filter(
          (assessment) => assessment.role === "preference",
        );
  const scorableSignalCount = input.signalScores.criteria.filter(
    (criterion) => criterion.status !== "not_scorable",
  ).length;
  const hasScorableCriterion =
    scorableSignalCount > 0 || preferenceAssessments.length > 0;

  const blendInputs: SourcingJudgementAssessmentInput[] =
    preferenceAssessments.map((assessment) => ({
      explanation: assessment.explanation,
      strategyCriterionId: assessment.strategyCriterionId,
      verdict: assessment.verdict,
      weight: assessment.weight,
    }));
  const blend = blendSourcingJudgement(input.signalScores, blendInputs);
  const matchScore =
    band === "hidden" ? null : hasScorableCriterion ? blend.score : null;

  // The judge decides requirements, not where the profile came from: a v7
  // staged envelope keeps its provider and profile schema version.
  const envelope =
    input.codeEvidence.schemaVersion === 7
      ? {
          profileSchemaVersion: input.codeEvidence.profileSchemaVersion,
          provider: input.codeEvidence.provider,
          schemaVersion: 7 as const,
        }
      : { schemaVersion: 6 as const };
  const checklistEvidence: SourcingChecklistEvidence = {
    ...envelope,
    closeness,
    evaluatorVersion: input.codeEvidence.evaluatorVersion,
    judgement: { state: "complete" },
    requirements: results.map((result) => {
      const assessment = requirementAssessments.get(result.id);
      return {
        closeness: result.closeness,
        evidence: result.evidence,
        id: result.id,
        judgement:
          assessment === undefined
            ? null
            : {
                explanation: assessment.explanation,
                verdict: assessment.verdict,
              },
        status: result.status,
      };
    }),
  };

  return Object.freeze({
    band,
    checklistEvidence,
    matchScore,
    preferenceAssessments: blend.criteria,
    requirementAssessments:
      band === "hidden"
        ? []
        : input.assessments
            .filter((assessment) => assessment.role === "requirement")
            .map((assessment) =>
              Object.freeze({
                explanation: assessment.explanation,
                outcome: sourcingJudgementVerdictOutcome(assessment.verdict),
                scoreContribution: 0,
                strategyCriterionId: assessment.strategyCriterionId,
              }),
            ),
    tier: tierForBand(band),
  });
}

/**
 * The finalize-time fallback for a row an exhausted batch or a fatal
 * provider failure never judged: the row's already-staged code evidence,
 * with only the top-level `judgement.state` flipped to "unavailable" --
 * every requirement (judged or not) keeps its code-time status, so a
 * pending judgement requirement still reads "pending_judgement" rather than
 * a fabricated verdict. The band, score and tier this row was admitted
 * under are its provisional code-time ones, unchanged.
 */
export function notFullyScoredChecklistEvaluation(
  codeEvidence: SourcingChecklistEvidence,
): SourcingChecklistEvidence {
  return { ...codeEvidence, judgement: { state: "unavailable" } };
}
