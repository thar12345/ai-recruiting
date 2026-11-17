/**
 * S1 (PRO-300). A completed checklist run's rows are banded into Match, Near
 * miss and Hidden by checking each requirement's rule against the row's own
 * profile evidence -- never an AI judgement, the same "code-checked, not
 * AI-judged" posture F7's signal scorer already holds for ranking. Pure and
 * deterministic: no clock, no fetch, no database; `asOfDateUtc` is injected
 * exactly like the F1 compiler's and F7 scorer's option of that name.
 *
 * A checklist requirement never scores partial credit for a membership
 * predicate (employer/title/school: it matched or it didn't); only a
 * duration or count predicate degrades gracefully within its allowance.
 * "Unverified" is a third outcome, distinct from a partial score, for a
 * requirement genuinely missing evidence -- an unverified requirement can
 * never contribute to a Match: unverified never passes.
 */

import {
  personLocationCountry,
  type PartialCalendarDate,
} from "@provena/domain";
import { inferGenderFromFirstName } from "@provena/domain/first-name-gender";
import {
  isSourcingChecklistSpec,
  sourcingChecklistDefaultAllowance,
  sourcingChecklistEvaluatorVersion,
  type SourcingChecklistAllowance,
  type SourcingChecklistAnySpec,
  type SourcingChecklistBand,
  type SourcingChecklistCompanyId,
  type SourcingChecklistDefinition,
  type SourcingChecklistEvidenceDetail,
  type SourcingChecklistEvidenceProvider,
  type SourcingChecklistEvidenceV7,
  type SourcingChecklistRequirement,
  type SourcingChecklistRequirementV2,
  type SourcingChecklistRequirementStatus,
  type SourcingChecklistRule,
  type SourcingSignalScores,
} from "@provena/contracts";
import {
  buildEmployerStints,
  employerStintsForQuantifier,
  monthsBetween,
  readProfile,
  selectCurrentRoleEntry,
  type SourcingEmployerStint,
  type SourcingProfileEmploymentEntry,
  type SourcingReadProfile,
} from "./sourcing-profile-facts.ts";
import {
  calendarYearOf,
  estimateAge,
  graduationYear,
} from "./sourcing-age-estimate.ts";
import { professionalExperienceMonths } from "./sourcing-professional-experience.ts";
import { titleCloseness } from "./sourcing-title-match.ts";
import {
  employerDefinitionCloseness,
  employerDefinitionEvidence,
  toChecklistDefinition,
  type CompanyFactsView,
} from "./sourcing-company-facts.ts";
import {
  matchScoreFromSignalScores,
  scoreSourcingSignalsForRow,
} from "./sourcing-signal-scorer.ts";

export type EvaluateSourcingChecklistOptions = Readonly<{
  asOfDateUtc: string;
  /** S3 (PRO-302): the run's already-loaded company facts cache, keyed by
   * provider company id (as text). Absent (or a company missing from the map)
   * reads exactly like a company whose snapshot was never fetched -- an
   * `employer_definition` requirement over it is unverified. */
  companyFacts?: ReadonlyMap<string, CompanyFactsView>;
  /** The provider the evidence names. A LinkedIn import passes `import`;
   * otherwise it is read from each profile's own schema version. */
  provider?: SourcingChecklistEvidenceProvider;
}>;

type AnyRule = SourcingChecklistRule<SourcingChecklistCompanyId>;

export type SourcingChecklistEvaluatorInputRow = Readonly<{
  profileJson: unknown;
  providerRank: number;
}>;

export type SourcingChecklistEvaluatorOutputRow = Readonly<{
  band: SourcingChecklistBand;
  checklistEvidence: SourcingChecklistEvidenceV7;
  matchRank: number | null;
  matchScore: number | null;
  providerRank: number;
  signalScores: SourcingSignalScores;
}>;

// ---------------------------------------------------------------------------
// Per-requirement rule evaluation
// ---------------------------------------------------------------------------

type LeafOutcome = Readonly<{
  /** `null` means unverified -- genuinely undecidable, never a numeric
   * stand-in. Every other value is the predicate's closeness in `[0, 1]`. */
  closeness: number | null;
  evidence: SourcingChecklistEvidenceDetail;
}>;

const emptyEvidenceDetail: SourcingChecklistEvidenceDetail = Object.freeze({
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
});

function normalizedText(value: string): string {
  return value.trim().toLowerCase();
}

/** Plan §9.1: inside `[min, max]` scores 1; outside, `max(0, 1 -
 * distance/allowance)`; an allowance of exactly 0 means no partial credit at
 * all (the distance divisor is 0, so any distance outside the bound scores
 * 0 immediately). */
function numericCloseness(
  value: number,
  min: number | null,
  max: number | null,
  allowance: SourcingChecklistAllowance,
): number {
  if (min !== null && value < min) {
    const distance = min - value;
    const tolerance = allowance.min ?? 0;
    return tolerance <= 0 ? 0 : Math.max(0, 1 - distance / tolerance);
  }
  if (max !== null && value > max) {
    const distance = value - max;
    const tolerance = allowance.max ?? 0;
    return tolerance <= 0 ? 0 : Math.max(0, 1 - distance / tolerance);
  }
  return 1;
}

type RequirementEvaluationContext = Readonly<{
  allowance: SourcingChecklistAllowance;
  asOf: PartialCalendarDate;
  companyFacts: ReadonlyMap<string, CompanyFactsView>;
  definitionsById: ReadonlyMap<string, SourcingChecklistDefinition>;
  employmentTruncated: boolean | null;
  profile: SourcingReadProfile;
  stints: readonly SourcingEmployerStint[];
}>;

function matchesEmployerTarget(
  entry: SourcingProfileEmploymentEntry,
  targetIds: ReadonlySet<string>,
  targetNames: ReadonlySet<string>,
): boolean {
  if (
    entry.providerCompanyId !== null &&
    targetIds.has(entry.providerCompanyId)
  ) {
    return true;
  }
  if (
    entry.employerName !== null &&
    targetNames.has(normalizedText(entry.employerName))
  ) {
    return true;
  }
  return false;
}

function evaluateEmployerRule(
  rule: Extract<AnyRule, { kind: "employer" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  const targetIds = new Set(rule.companyIds.map(String));
  const targetNames = new Set(rule.values.map(normalizedText));
  const scope =
    rule.quantifier === "current"
      ? context.profile.currentEmployment
      : rule.quantifier === "past"
        ? context.profile.pastEmployment
        : [
            ...context.profile.currentEmployment,
            ...context.profile.pastEmployment,
          ];

  const match = scope.find((entry) =>
    matchesEmployerTarget(entry, targetIds, targetNames),
  );
  if (match !== undefined) {
    return {
      closeness: 1,
      evidence: {
        ...emptyEvidenceDetail,
        employer: match.employerName ?? rule.values[0] ?? null,
      },
    };
  }
  // No match among what was actually read. Truncated (or unknown) history
  // could still hold the match, so this stays unverified rather than a
  // confident fail; only a definitely-complete read can call it a fail.
  if (context.employmentTruncated !== false) {
    return {
      closeness: null,
      evidence: { ...emptyEvidenceDetail, truncated: true },
    };
  }
  return { closeness: 0, evidence: { ...emptyEvidenceDetail } };
}

/**
 * S3 (PRO-302): "any/current/past employer meets this editable definition",
 * evaluated over stints rather than a fixed company list. The best
 * (highest-closeness) stint decides a pass outright; otherwise a genuinely
 * unresolved stint (no snapshot yet) or truncated history keeps the whole
 * requirement unverified rather than confidently failing it, mirroring the
 * named-employer rule's own truncation guard above.
 */
function evaluateEmployerDefinitionRule(
  rule: Extract<AnyRule, { kind: "employer_definition" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  const definition = context.definitionsById.get(rule.definitionId);
  if (definition === undefined) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  const scope = employerStintsForQuantifier(context.stints, rule.quantifier);

  const outcomes = scope.map((stint) =>
    employerDefinitionCloseness(
      definition,
      stint.providerCompanyId === null
        ? undefined
        : context.companyFacts.get(stint.providerCompanyId),
      stint,
      context.allowance.min,
      context.asOf,
      rule.minMonths,
    ),
  );

  const passing = outcomes.find((outcome) => outcome.closeness === 1);
  if (passing !== undefined) {
    return {
      closeness: 1,
      evidence: {
        ...emptyEvidenceDetail,
        ...employerDefinitionEvidence(passing),
      },
    };
  }

  const unresolved = outcomes.some((outcome) => outcome.closeness === null);
  if (
    unresolved ||
    context.employmentTruncated !== false ||
    scope.length === 0
  ) {
    return {
      closeness: null,
      evidence: { ...emptyEvidenceDetail, definitionId: rule.definitionId },
    };
  }

  const best = outcomes.reduce(
    (winner, outcome) =>
      (outcome.closeness ?? 0) > (winner.closeness ?? 0) ? outcome : winner,
    outcomes[0]!,
  );
  return {
    closeness: best.closeness ?? 0,
    evidence: {
      ...emptyEvidenceDetail,
      ...employerDefinitionEvidence(best),
    },
  };
}

function evaluateRoleTenureRule(
  context: RequirementEvaluationContext,
  bounds: Readonly<{ min: number | null; max: number | null }>,
): LeafOutcome {
  const current = selectCurrentRoleEntry(context.profile);
  if (current === null || current.startDate === null) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  const months = monthsBetween(current.startDate, context.asOf);
  if (months === null) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  return {
    closeness: numericCloseness(
      months,
      bounds.min,
      bounds.max,
      context.allowance,
    ),
    evidence: { ...emptyEvidenceDetail, months },
  };
}

function evaluateCompanyTenureRule(
  context: RequirementEvaluationContext,
  bounds: Readonly<{ min: number | null; max: number | null }>,
): LeafOutcome {
  const currentStint = context.stints.find((stint) => stint.isCurrent) ?? null;
  if (currentStint === null || currentStint.knownSpanMonths === null) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  return {
    closeness: numericCloseness(
      currentStint.knownSpanMonths,
      bounds.min,
      bounds.max,
      context.allowance,
    ),
    evidence: { ...emptyEvidenceDetail, months: currentStint.knownSpanMonths },
  };
}

/**
 * A figure read from truncated employment history is a lower bound on the
 * true figure: it can prove a floor is met or a ceiling is exceeded, and
 * nothing else.
 */
function lowerBoundCloseness(
  value: number,
  bounds: Readonly<{ min: number | null; max: number | null }>,
  allowance: SourcingChecklistAllowance,
  lowerBoundOnly: boolean,
): number | null {
  if (bounds.max !== null && value > bounds.max) {
    return numericCloseness(value, bounds.min, bounds.max, allowance);
  }
  if (!lowerBoundOnly) {
    return numericCloseness(value, bounds.min, bounds.max, allowance);
  }
  if (bounds.min !== null && value < bounds.min) return null;
  return bounds.max === null ? 1 : null;
}

function evaluateYearsOfExperienceRule(
  context: RequirementEvaluationContext,
  bounds: Readonly<{ min: number | null; max: number | null }>,
): LeafOutcome {
  const spanMonths = professionalExperienceMonths(
    context.profile,
    context.asOf,
  );
  if (spanMonths === null) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  // The predicate's bounds are years and so is its allowance (the "years"
  // unit of `sourcingChecklistAllowanceUnit`; default 1 below a floor, 2
  // above a ceiling).
  const years = spanMonths / 12;
  // `=== true`, unlike the employer and promotion rules' `!== false`: a null
  // (pre-v4 snapshot or unknown collection evidence) is not read as lost
  // history here.
  const closeness = lowerBoundCloseness(
    years,
    bounds,
    context.allowance,
    context.employmentTruncated === true,
  );
  return {
    closeness,
    evidence: {
      ...emptyEvidenceDetail,
      months: spanMonths,
      truncated: closeness === null ? true : null,
      years: Math.round(years * 10) / 10,
    },
  };
}

function evaluateEstimatedAgeRule(
  context: RequirementEvaluationContext,
  bounds: Readonly<{ min: number | null; max: number | null }>,
): LeafOutcome {
  const estimate = estimateAge(context.profile, context.asOf);
  if (estimate === null) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  // An unread older job would make a first-job estimate older.
  const closeness = lowerBoundCloseness(
    estimate.age,
    bounds,
    context.allowance,
    estimate.basis === "first_job" && context.employmentTruncated === true,
  );
  return {
    closeness,
    evidence: {
      ...emptyEvidenceDetail,
      ageBasis: estimate.basis,
      estimatedAge: estimate.age,
      truncated: closeness === null ? true : null,
    },
  };
}

function evaluateYearsSinceGraduationRule(
  context: RequirementEvaluationContext,
  bounds: Readonly<{ min: number | null; max: number | null }>,
): LeafOutcome {
  const year = graduationYear(context.profile);
  const asOfYear = calendarYearOf(context.asOf);
  if (year === null || asOfYear === null) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  // A still-enrolled student (current or future end year) is zero years out.
  const years = Math.max(0, asOfYear - year);
  return {
    closeness: numericCloseness(
      years,
      bounds.min,
      bounds.max,
      context.allowance,
    ),
    evidence: { ...emptyEvidenceDetail, graduationYear: year },
  };
}

function evaluatePromotionCountRule(
  context: RequirementEvaluationContext,
  bounds: Readonly<{ min: number | null; max: number | null }>,
): LeafOutcome {
  const promotions = context.stints.reduce(
    (total, stint) => total + stint.promotions,
    0,
  );
  const closeness = numericCloseness(
    promotions,
    bounds.min,
    bounds.max,
    context.allowance,
  );
  if (closeness === 1) {
    return { closeness: 1, evidence: { ...emptyEvidenceDetail, promotions } };
  }
  // Mirrors the employer rule: a shortfall found in truncated (or unknown)
  // history might not be a true shortfall, so it stays unverified rather
  // than a confident near/fail.
  if (context.employmentTruncated !== false) {
    return {
      closeness: null,
      evidence: { ...emptyEvidenceDetail, promotions, truncated: true },
    };
  }
  return { closeness, evidence: { ...emptyEvidenceDetail, promotions } };
}

/**
 * T3 (PRO-310): owner decision D1. Neither provider has a gender field, so
 * this is an inference from the first name against US name statistics, in
 * code and never in a query. The given name is read when the profile has one,
 * else the full name's first token. A name that does not decide is
 * unverified, never a fail.
 */
function evaluateInferredGenderRule(
  rule: Extract<AnyRule, { kind: "inferred_gender" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  const inferred = inferGenderFromFirstName(
    context.profile.firstName ?? context.profile.fullName,
  );
  return {
    closeness: inferred === null ? null : inferred === rule.value ? 1 : 0,
    evidence: { ...emptyEvidenceDetail, inferredGender: inferred },
  };
}

/**
 * PRO-494: the person's own location text names a country in the list, or it
 * does not. A location that names no country ("Remote", a metro area, nothing
 * at all) is unverified, never a fail: one unverified requirement makes a near
 * miss and can never make a match.
 */
function evaluatePersonCountryRule(
  rule: Extract<AnyRule, { kind: "person_country" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  const country = personLocationCountry(context.profile.location);
  return {
    closeness:
      country === null ? null : rule.countryCodes.includes(country) ? 1 : 0,
    evidence: { ...emptyEvidenceDetail },
  };
}

function evaluateTitleHeldRule(
  rule: Extract<AnyRule, { kind: "title_held" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  const scope =
    rule.scope === "current"
      ? context.profile.currentEmployment
      : [
          ...context.profile.currentEmployment,
          ...context.profile.pastEmployment,
        ];
  const titled = scope.filter((entry) => entry.title !== null);
  if (titled.length === 0) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  // A title that names the same job in other words (an abbreviation, a
  // neighbouring seniority) is near, not a fail: a fail hides the person.
  const closeness = Math.max(
    ...titled.map((entry) => titleCloseness(entry.title!, rule.values)),
  );
  return { closeness, evidence: { ...emptyEvidenceDetail } };
}

function evaluateSchoolRule(
  rule: Extract<AnyRule, { kind: "school" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  if (context.profile.schools.length === 0) {
    return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
  const targets = rule.values.map(normalizedText);
  const matched = context.profile.schools.some((school) =>
    targets.some((target) => normalizedText(school.name).includes(target)),
  );
  return { closeness: matched ? 1 : 0, evidence: { ...emptyEvidenceDetail } };
}

/**
 * `not` = `1 - closeness` (an unverified operand stays unverified). `or`
 * answers 1 the moment any operand is exactly 1 -- an unverified sibling
 * cannot drag a genuine pass down -- and otherwise unverified propagates
 * before falling back to the highest operand; `and` mirrors this, answering
 * 0 the moment any operand is exactly 0. This is the S3 (PRO-302) fix: S1's
 * combinator let any unverified operand force the whole group unverified
 * even when another operand already decided it (plan §9.1's own
 * "unverified never passes" only ever meant a genuinely undecided group, not
 * one a sibling branch already settled).
 */
function evaluateRule(
  rule: AnyRule,
  context: RequirementEvaluationContext,
): LeafOutcome {
  if (rule.kind === "group") {
    const outcomes = rule.rules.map((child) => evaluateRule(child, context));
    if (rule.op === "not") {
      const only = outcomes[0]!;
      return {
        closeness: only.closeness === null ? null : 1 - only.closeness,
        evidence: only.evidence,
      };
    }

    const decisive = rule.op === "or" ? 1 : 0;
    const decided = outcomes.find((outcome) => outcome.closeness === decisive);
    if (decided !== undefined) {
      return { closeness: decisive, evidence: decided.evidence };
    }
    const unverified = outcomes.find((outcome) => outcome.closeness === null);
    if (unverified !== undefined) {
      return { closeness: null, evidence: unverified.evidence };
    }
    const closenessValues = outcomes.map((outcome) => outcome.closeness!);
    const combined =
      rule.op === "and"
        ? Math.min(...closenessValues)
        : Math.max(...closenessValues);
    const winner =
      rule.op === "and"
        ? outcomes.reduce((a, b) => (a.closeness! <= b.closeness! ? a : b))
        : outcomes.reduce((a, b) => (a.closeness! >= b.closeness! ? a : b));
    return { closeness: combined, evidence: winner.evidence };
  }

  switch (rule.kind) {
    case "employer":
      return evaluateEmployerRule(rule, context);
    case "employer_definition":
      return evaluateEmployerDefinitionRule(rule, context);
    case "role_tenure_months":
      return evaluateRoleTenureRule(context, rule);
    case "company_tenure_months":
      return evaluateCompanyTenureRule(context, rule);
    case "years_of_experience":
      return evaluateYearsOfExperienceRule(context, rule);
    case "promotion_count":
      return evaluatePromotionCountRule(context, rule);
    case "title_held":
      return evaluateTitleHeldRule(rule, context);
    case "school":
      return evaluateSchoolRule(rule, context);
    case "estimated_age":
      return evaluateEstimatedAgeRule(context, rule);
    case "years_since_graduation":
      return evaluateYearsSinceGraduationRule(context, rule);
    case "inferred_gender":
      return evaluateInferredGenderRule(rule, context);
    case "person_country":
      return evaluatePersonCountryRule(rule, context);
    case "judgement":
      // D15 (S6, PRO-305): the schema refuses a judgement predicate nested
      // inside a group, so this arm exists only for type exhaustiveness --
      // `evaluateRequirement` below short-circuits a top-level judgement
      // rule before it ever reaches here.
      return { closeness: null, evidence: { ...emptyEvidenceDetail } };
  }
}

function statusFromCloseness(
  closeness: number | null,
): SourcingChecklistRequirementStatus {
  if (closeness === null) return "unverified";
  if (closeness === 1) return "pass";
  if (closeness >= 0.5) return "near";
  return "fail";
}

export type RequirementResult = Readonly<{
  id: string;
  status: SourcingChecklistRequirementStatus;
  closeness: number | null;
  evidence: SourcingChecklistEvidenceDetail;
}>;

function evaluateRequirement(
  requirement: SourcingChecklistRequirement | SourcingChecklistRequirementV2,
  profile: SourcingReadProfile,
  stints: readonly SourcingEmployerStint[],
  asOf: PartialCalendarDate,
  companyFacts: ReadonlyMap<string, CompanyFactsView>,
  definitionsById: ReadonlyMap<string, SourcingChecklistDefinition>,
): RequirementResult {
  // S6 (PRO-305): a judgement predicate is never scored in code -- it
  // returns "pending_judgement" unconditionally, a provisional pass for
  // `computeBand` below, resolved only once the AI judge worker runs.
  if (requirement.rule.kind === "judgement") {
    return {
      closeness: null,
      evidence: { ...emptyEvidenceDetail },
      id: requirement.id,
      status: "pending_judgement",
    };
  }
  const rule: AnyRule = requirement.rule;
  const defaultAllowance = sourcingChecklistDefaultAllowance(rule);
  const allowance: SourcingChecklistAllowance = {
    min: requirement.allowance.min ?? defaultAllowance.min,
    max: requirement.allowance.max ?? defaultAllowance.max,
  };
  const context: RequirementEvaluationContext = {
    allowance,
    asOf,
    companyFacts,
    definitionsById,
    employmentTruncated: profile.employmentTruncated,
    profile,
    stints,
  };
  const outcome = evaluateRule(rule, context);
  return {
    closeness: outcome.closeness,
    evidence: outcome.evidence,
    id: requirement.id,
    status: statusFromCloseness(outcome.closeness),
  };
}

// ---------------------------------------------------------------------------
// Band: derived from the requirement results, never from a raw score
// ---------------------------------------------------------------------------

/** The closeness a near miss reads at when what holds it back is a requirement
 * nobody could decide, not one it fell short of. */
export const nearMissDisplayCloseness = 0.5;

/**
 * S6 (PRO-305): a "pending_judgement" requirement counts as a provisional
 * pass (D16) so a version with judgement criteria still bands its code
 * survivors before any AI verdict exists; the judge worker's own settle
 * path resolves the real band once verdicts land.
 */
export function computeBand(results: readonly RequirementResult[]): Readonly<{
  band: SourcingChecklistBand;
  closeness: number;
}> {
  const nonPassing = results.filter(
    (result) =>
      result.status !== "pass" && result.status !== "pending_judgement",
  );
  if (nonPassing.length === 0) return { band: "match", closeness: 1 };
  if (nonPassing.length === 1) {
    const only = nonPassing[0]!;
    if (only.status === "near") {
      return { band: "near_miss", closeness: only.closeness! };
    }
    if (only.status === "unverified") {
      return { band: "near_miss", closeness: nearMissDisplayCloseness };
    }
  }
  return { band: "hidden", closeness: 0 };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

const maximumEvidenceProfileSchemaVersion = 5;

/** The schema version of the profile the evidence was computed from; a
 * snapshot that declares none is a version 1 profile. */
function evidenceProfileSchemaVersion(profile: SourcingReadProfile): number {
  return Math.min(
    maximumEvidenceProfileSchemaVersion,
    Math.max(1, profile.schemaVersion ?? 1),
  );
}

export function evaluateSourcingChecklist(
  spec: SourcingChecklistAnySpec,
  rows: readonly SourcingChecklistEvaluatorInputRow[],
  options: EvaluateSourcingChecklistOptions,
): readonly SourcingChecklistEvaluatorOutputRow[] {
  const asOf: PartialCalendarDate = Object.freeze({
    precision: "day" as const,
    value: options.asOfDateUtc,
  });
  const companyFacts =
    options.companyFacts ?? new Map<string, CompanyFactsView>();
  const definitionsById = new Map<string, SourcingChecklistDefinition>(
    spec.definitions.map(
      (definition) =>
        [definition.id, toChecklistDefinition(definition)] as const,
    ),
  );

  const evaluated = rows.map((row) => {
    const profile = readProfile(row.profileJson);
    const stints = buildEmployerStints(profile, asOf);
    const results = spec.requirements.map((requirement) =>
      evaluateRequirement(
        requirement,
        profile,
        stints,
        asOf,
        companyFacts,
        definitionsById,
      ),
    );
    const { band, closeness } = computeBand(results);

    const signalScores = scoreSourcingSignalsForRow(
      spec,
      row.profileJson,
      asOf,
      companyFacts,
    );
    const matchScore = matchScoreFromSignalScores(signalScores);

    // S6 (PRO-305): the pure code evaluator never knows whether a
    // judgement-bearing survivor will ultimately be judged, so it always
    // writes "none" here -- this evidence is either the final answer (a
    // version with no judgement criteria, unchanged from S1-S5) or interim
    // staging data (`code_checklist_evidence_json`) that
    // `settle_sourcing_judgement_batch`/`finalize_sourcing_run_evaluation_unchecked`
    // replace wholesale with "complete"/"unavailable" once verdicts exist.
    const checklistEvidence: SourcingChecklistEvidenceV7 = {
      closeness,
      evaluatorVersion: sourcingChecklistEvaluatorVersion,
      judgement: { state: "none" },
      profileSchemaVersion: evidenceProfileSchemaVersion(profile),
      provider: options.provider ?? profile.provider ?? "crust",
      requirements: results.map((result) => ({
        closeness: result.closeness,
        evidence: result.evidence,
        id: result.id,
        judgement: null,
        status: result.status,
      })),
      schemaVersion: 7,
    };

    const displayedScore =
      matchScore === null
        ? null
        : matchScore * (band === "hidden" ? 0 : closeness);

    return {
      band,
      checklistEvidence,
      displayedScore,
      matchScore,
      providerRank: row.providerRank,
      signalScores,
    };
  });

  const ranked = evaluated
    .map((row, index) => ({ index, row }))
    .filter(({ row }) => row.band !== "hidden")
    .sort((left, right) => {
      const bandOrder = (band: SourcingChecklistBand) =>
        band === "match" ? 0 : 1;
      if (bandOrder(left.row.band) !== bandOrder(right.row.band)) {
        return bandOrder(left.row.band) - bandOrder(right.row.band);
      }
      if (left.row.displayedScore !== right.row.displayedScore) {
        if (left.row.displayedScore === null) return 1;
        if (right.row.displayedScore === null) return -1;
        return right.row.displayedScore - left.row.displayedScore;
      }
      return left.row.providerRank - right.row.providerRank;
    });

  const matchRankByIndex = new Map<number, number>();
  ranked.forEach(({ index }, position) => {
    matchRankByIndex.set(index, position + 1);
  });

  return Object.freeze(
    evaluated.map((row, index) =>
      Object.freeze({
        band: row.band,
        checklistEvidence: row.checklistEvidence,
        matchRank: matchRankByIndex.get(index) ?? null,
        matchScore: row.matchScore,
        providerRank: row.providerRank,
        signalScores: row.signalScores,
      }),
    ),
  );
}

// Re-exported purely so a caller that already imported the evaluator does
// not need a second import from `@provena/contracts` just to branch on spec
// kind before calling it.
export { isSourcingChecklistSpec };
