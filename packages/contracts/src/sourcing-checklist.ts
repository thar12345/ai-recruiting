import { z } from "zod";

import {
  maximumSourcingSearchCompanyIds,
  sourcingSearchCriterionSchema,
  sourcingSearchCriterionWeights,
  sourcingSearchFilterShape,
  sourcingSearchLegacySpecSchema,
  sourcingSearchSignals,
  sourcingSearchSorts,
  validateSourcingFilterSet,
  validateSourcingRankingSet,
  validateSourcingSearchCriterionFields,
  validateSourcingSearchFilterFields,
  wireLiteralSchema,
  type SourcingSearchCriterion,
  type SourcingSearchCriterionFields,
  type SourcingSearchCriterionWeight,
  type SourcingSearchFilter,
  type SourcingSearchSignal,
} from "./sourcing-search-spec.ts";
import {
  sourcingFieldCatalogRow,
  type SourcingFieldKey,
} from "./sourcing-field-catalog.ts";
import { sourcingProfileJudgementVerdicts } from "./sourcing-profile-judgement.ts";

/**
 * S1 (PRO-300): the checklist strategy version. A recall-safe search
 * `filters` pool, code-checked `requirements` a candidate must (near-)satisfy,
 * and `ranking` preferences that order what passes. `runSourcingRun` branches
 * on `isSourcingChecklistSpec` to call `evaluateSourcingChecklist`
 * (`@provena/application`) instead of the legacy code-signal scorer alone.
 *
 * The envelope key the agent returns stays `spec` (owner decision,
 * 2026-09-25): this file adds a second member to the union
 * `sourcing-search-spec.ts`'s legacy schema already anchors, discriminated by
 * `kind`, rather than renaming the field or the format.
 */

const maximumChecklistFilters = 40;
const maximumChecklistPoolFilterValues = 25;
const maximumChecklistRankingCriteria = 12;
const maximumChecklistRequirements = 12;
const maximumRequirementIdLength = 64;
const maximumRequirementLabelLength = 200;
const maximumRuleDepth = 3;
const maximumRuleGroupChildren = 8;
const maximumRequirementValues = 25;
const maximumAllowance = 120;
const maximumNotesLength = 500;
const maximumNotesCount = 20;
const maximumEvidenceBytes = 16_384;
const maximumDefinitionNameLength = 80;
const maximumDefinitions = 6;
const maximumHeadcountGrowthPctPerYear = 500;
const maximumRaisedWithinMonths = 120;
const defaultEmployerDefinitionAllowanceMin = 10;
/** S6 (PRO-305): the judge's output schema addresses a criterion by a 0..11
 * index (`sourcingProfileJudgementAssessmentSchema.criterion`), so
 * requirements and ranking together can carry at most this many judgement
 * criteria. */
const maximumTotalJudgementCriteria = 12;

/**
 * The closed recall-safe pool fields (plan §"Contracts"): text titles,
 * locations, `profile_updated_within`, and the closed seniority/function
 * enums. These are the only fields the model or a Member may author. A
 * company is never one of them: the model's guess at a company could hide a
 * true match ("Ramp or other high-growth startups" must not filter on Ramp),
 * so a company reaches the provider only through the derived keys below, which
 * code adds when every acceptable company is a named employer.
 */
export const sourcingChecklistPoolFieldKeys = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "person_city",
  "person_region",
  "person_country",
  "profile_updated_within",
  "current_seniority",
  "past_seniority",
  "any_seniority",
  "current_function",
  "past_function",
  "any_function",
] as const satisfies readonly SourcingFieldKey[]);

/**
 * The derived-only pool keys `deriveSafeNarrowing` (`@provena/application`)
 * may write, each one a loose, recall-safe bound computed from a checklist
 * requirement and never authored by the model or a Member:
 *
 * - `current_role_tenure_months` (S4, PRO-304): a widened bound on the
 *   person's *current* role start date, from a tenure requirement.
 * - `years_of_experience` (T5, PRO-312): a ceiling on career length, from an
 *   `estimated_age` maximum.
 * - `current_company`, `past_company`, `any_company` (PRO-460): the named
 *   companies of an `employer` requirement, when every possible match must
 *   pass it (a top-level or and-ed requirement, or every branch of an `or`
 *   is a named employer). The key follows the requirement's quantifier.
 *
 * These are derived keys only; the model-facing schema's pool-field enum is
 * `sourcingChecklistPoolFieldKeys`, which never listed any of them.
 *
 * Every bound is widened before it is sent, and a company filter is a union
 * over every acceptable company, so the filter can only admit more of the
 * pool than the requirement alone would pass, never fewer (see that module's
 * own doc comment for the proofs and their stated limits). No other field may
 * carry a `derived` filter.
 */
export const sourcingChecklistDerivedPoolFieldKeys = Object.freeze([
  "current_role_tenure_months",
  "years_of_experience",
  "current_company",
  "past_company",
  "any_company",
] as const satisfies readonly SourcingFieldKey[]);

/** `member` is reserved for a human edit; the model-facing JSON schema below
 * narrows to `agent|assumed|chosen` only. Hoisted above `checklistFiltersSchema`
 * because a filter's own optional `origin` (S4, PRO-304) needs it before the
 * requirement envelope that otherwise first introduced it. */
export const sourcingChecklistOrigins = Object.freeze([
  "agent",
  "assumed",
  "chosen",
  "member",
] as const);
export type SourcingChecklistRequirementOrigin =
  (typeof sourcingChecklistOrigins)[number];

/** Hoisted above `checklistFiltersSchema` below because a derived filter's
 * `fromRequirementIds` (S4, PRO-304) and `employer_definition`'s own
 * `definitionId` (S3, PRO-302) both need it before the requirement envelope
 * that otherwise first introduces it. */
const requirementIdSchema = z
  .string()
  .min(1)
  .max(maximumRequirementIdLength)
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "A requirement id must be a stable, lowercase, hyphenated slug.",
  );

const maximumDerivedFromRequirementIds = 12;

/**
 * S4 (PRO-304): what `deriveSafeNarrowing` stamps on each filter it
 * writes (at most one per derived key), naming the requirement(s) whose
 * bounds it merged. Never authored
 * by the model -- `sourcingChecklistSpecJsonSchema`'s `checklistFilter` `$def`
 * has no `derived` property at all, so the Structured Outputs contract cannot
 * produce one; `runSourcingChatTurn` also strips any `derived` a model or a
 * stale base spec carried before recomputing it fresh.
 */
export const sourcingChecklistDerivedSchema = z
  .object({
    fromRequirementIds: z
      .array(requirementIdSchema)
      .min(1)
      .max(maximumDerivedFromRequirementIds),
  })
  .strict();
export type SourcingChecklistDerived = z.infer<
  typeof sourcingChecklistDerivedSchema
>;

/**
 * PRO-460: a derived company filter is a union over every acceptable company,
 * so its ids and names are not one-to-one: two Crustdata ids can share a
 * canonical name, and the evaluator also admits a stint by name alone. The
 * parallel-length rule an authored company filter obeys therefore does not
 * apply; each array is validated on its own.
 */
function validateDerivedCompanyFilter(
  filter: Readonly<{
    companyIds: readonly number[] | null;
    field: string;
    max: number | null;
    min: number | null;
    mode: "exclude" | "include";
    radiusKm: number | null;
    values: readonly string[] | null;
  }>,
  context: z.RefinementCtx,
): void {
  const row = sourcingFieldCatalogRow(filter.field as SourcingFieldKey);
  // Only a requirement's named companies are derived, and a requirement says
  // who must have worked somewhere, never who must not.
  if (filter.mode !== "include") {
    context.addIssue({
      code: "custom",
      message: `A derived "${filter.field}" filter must use mode "include".`,
      path: ["mode"],
    });
  }
  for (const key of ["min", "max", "radiusKm"] as const) {
    if (filter[key] !== null) {
      context.addIssue({
        code: "custom",
        message: `Field "${filter.field}" does not use "${key}".`,
        path: [key],
      });
    }
  }
  const maximum = row.bounds === null ? 0 : row.bounds.max;
  if (filter.companyIds === null || filter.companyIds.length === 0) {
    context.addIssue({
      code: "custom",
      message: `A derived "${filter.field}" filter requires "companyIds".`,
      path: ["companyIds"],
    });
  } else {
    if (filter.companyIds.length > maximum) {
      context.addIssue({
        code: "custom",
        message: `Field "${filter.field}" accepts at most ${maximum} companies.`,
        path: ["companyIds"],
      });
    }
    if (new Set(filter.companyIds).size !== filter.companyIds.length) {
      context.addIssue({
        code: "custom",
        message: "Company ids must be unique.",
        path: ["companyIds"],
      });
    }
  }
  if (filter.values === null || filter.values.length === 0) {
    context.addIssue({
      code: "custom",
      message: `A derived "${filter.field}" filter requires "values".`,
      path: ["values"],
    });
  } else {
    if (filter.values.length > maximum) {
      context.addIssue({
        code: "custom",
        message: `Field "${filter.field}" accepts at most ${maximum} values.`,
        path: ["values"],
      });
    }
    const normalized = filter.values.map((value) => value.normalize("NFC"));
    if (new Set(normalized).size !== normalized.length) {
      context.addIssue({
        code: "custom",
        message: "Filter values must be unique.",
        path: ["values"],
      });
    }
  }
}

/**
 * S4 (PRO-304): `sourcingSearchFilterSchema` extended with an optional
 * `origin` (`sourcingChecklistOrigins`, above) and an optional,
 * nullable `derived`. Both are optional so every S1-S3 stored version, which
 * carries neither, still parses byte-for-byte. A non-derived filter must use
 * `sourcingChecklistPoolFieldKeys`; a derived filter may use only
 * `sourcingChecklistDerivedPoolFieldKeys`.
 */
export const sourcingChecklistFilterSchema = z
  .object({
    ...sourcingSearchFilterShape,
    // Widened from the shared shape's 25 so a derived company filter can
    // carry up to 50 names; every other filter keeps the 25 limit in the
    // refinement below.
    values: z
      .array(wireLiteralSchema)
      .max(maximumSourcingSearchCompanyIds)
      .nullable(),
    derived: sourcingChecklistDerivedSchema.nullable().optional(),
    origin: z.enum(sourcingChecklistOrigins).optional(),
  })
  .strict()
  .superRefine((filter, context) => {
    const isDerived = filter.derived !== null && filter.derived !== undefined;
    if (
      isDerived &&
      sourcingFieldCatalogRow(filter.field).valueType === "company"
    ) {
      validateDerivedCompanyFilter(filter, context);
    } else {
      validateSourcingSearchFilterFields(filter, context);
      if (
        filter.values !== null &&
        filter.values.length > maximumChecklistPoolFilterValues
      ) {
        context.addIssue({
          code: "too_big",
          inclusive: true,
          maximum: maximumChecklistPoolFilterValues,
          origin: "array",
          path: ["values"],
        });
      }
    }
    const allowedKeys = isDerived
      ? sourcingChecklistDerivedPoolFieldKeys
      : sourcingChecklistPoolFieldKeys;
    if (!(allowedKeys as readonly string[]).includes(filter.field)) {
      context.addIssue({
        code: "custom",
        message: isDerived
          ? `Field "${filter.field}" is not a derived-only checklist pool field.`
          : `Field "${filter.field}" is not a recall-safe checklist pool field; a company gates the pool only through a derived filter.`,
        path: ["field"],
      });
    }
  });
export type SourcingChecklistFilter = z.infer<
  typeof sourcingChecklistFilterSchema
>;

const checklistFiltersSchema = z
  .array(sourcingChecklistFilterSchema)
  .min(1, "A checklist search pool needs at least one filter.")
  .max(maximumChecklistFilters)
  .superRefine((filters, context) => {
    validateSourcingFilterSet(filters, context);
  });

const checklistRankingSchema = z
  .array(sourcingSearchCriterionSchema)
  .max(maximumChecklistRankingCriteria)
  .superRefine((ranking, context) => {
    validateSourcingRankingSet(ranking, context);
  });

// ---------------------------------------------------------------------------
// Requirement rules: a closed predicate set, or an and/or/not group of them
// nested at most three deep.
// ---------------------------------------------------------------------------

export const sourcingChecklistRuleKinds = Object.freeze([
  "group",
  "employer",
  "employer_definition",
  "role_tenure_months",
  "company_tenure_months",
  "promotion_count",
  "title_held",
  "school",
  "years_of_experience",
  "estimated_age",
  "years_since_graduation",
  "inferred_gender",
  "judgement",
] as const);
export type SourcingChecklistRuleKind =
  (typeof sourcingChecklistRuleKinds)[number];

/**
 * PRO-494. Rule kinds only a checklist v2 spec accepts. They stay out of
 * `sourcingChecklistRuleKinds` and out of both hand-written model-facing JSON
 * schemas, which `sourcing_chat_turn` prompt versions embed: the sourcing chat
 * cannot write one, the agent chat's search brief compiles them in code.
 */
export const sourcingChecklistRuleKindsV2Only = Object.freeze([
  "person_country",
] as const);
export type SourcingChecklistRuleKindV2Only =
  (typeof sourcingChecklistRuleKindsV2Only)[number];

export const sourcingChecklistEmployerQuantifiers = Object.freeze([
  "any",
  "current",
  "past",
] as const);
export type SourcingChecklistEmployerQuantifier =
  (typeof sourcingChecklistEmployerQuantifiers)[number];

export const sourcingChecklistTitleScopes = Object.freeze([
  "current",
  "any",
] as const);
export type SourcingChecklistTitleScope =
  (typeof sourcingChecklistTitleScopes)[number];

/**
 * PRO-308 (T1): the funding stages a company-class definition can name,
 * earliest to latest. `growth` and `ipo` are the two non-letter stages the
 * company-facts provider reports beyond the lettered rounds.
 */
export const sourcingChecklistFundingStages = Object.freeze([
  "pre_seed",
  "seed",
  "series_a",
  "series_b",
  "series_c",
  "series_d",
  "series_e",
  "series_f",
  "series_g",
  "series_h",
  "growth",
  "ipo",
] as const);
export type SourcingChecklistFundingStage =
  (typeof sourcingChecklistFundingStages)[number];

/** The two values a name-based gender inference can claim; "unknown" is an
 * unverified requirement, never a third value. */
export const sourcingChecklistInferredGenders = Object.freeze([
  "male",
  "female",
] as const);
export type SourcingChecklistInferredGender =
  (typeof sourcingChecklistInferredGenders)[number];

/** Which dated fact an estimated age was derived from, so the evidence can
 * say how rough the estimate is. */
export const sourcingChecklistAgeBases = Object.freeze([
  "degree_start",
  "degree_end",
  "high_school",
  "first_job",
] as const);
export type SourcingChecklistAgeBasis =
  (typeof sourcingChecklistAgeBases)[number];

export const sourcingChecklistGroupOperators = Object.freeze([
  "and",
  "or",
  "not",
] as const);
export type SourcingChecklistGroupOperator =
  (typeof sourcingChecklistGroupOperators)[number];

/**
 * How a requirement names a company: Crust-era specs (checklist v1) carry
 * numeric provider ids, checklist v2 carries string ids. The rule types below
 * take the id type as a parameter whose default is the v1 number, so every
 * existing import keeps meaning v1.
 */
export type SourcingChecklistCompanyId = number | string;

export interface SourcingChecklistGroupRule<
  Id extends SourcingChecklistCompanyId = number,
> {
  kind: "group";
  op: SourcingChecklistGroupOperator;
  rules: readonly SourcingChecklistRule<Id>[];
}

export interface SourcingChecklistEmployerRule<
  Id extends SourcingChecklistCompanyId = number,
> {
  kind: "employer";
  quantifier: SourcingChecklistEmployerQuantifier;
  companyIds: readonly Id[];
  values: readonly string[];
}

/**
 * S3 (PRO-302): "worked at a company meeting this editable definition",
 * evaluated against a person's employer *stints* (not a fixed company list)
 * so the agent never has to guess who counts. `quantifier` selects which
 * stints qualify exactly like `SourcingChecklistEmployerRule`'s own
 * `current`/`past`/`any`.
 */
export interface SourcingChecklistEmployerDefinitionRule {
  kind: "employer_definition";
  quantifier: SourcingChecklistEmployerQuantifier;
  definitionId: string;
  /** PRO-308 (T1): the stint must have lasted at least this many months;
   * `null` places no floor. */
  minMonths: number | null;
}

export interface SourcingChecklistNumericRule {
  kind:
    | "role_tenure_months"
    | "company_tenure_months"
    | "years_of_experience"
    | "estimated_age"
    | "years_since_graduation";
  min: number | null;
  max: number | null;
}

/** PRO-308 (T1): the person's name-inferred gender equals `value`. */
export interface SourcingChecklistInferredGenderRule {
  kind: "inferred_gender";
  value: SourcingChecklistInferredGender;
}

export interface SourcingChecklistPromotionCountRule {
  kind: "promotion_count";
  min: number | null;
  max: number | null;
}

export interface SourcingChecklistTitleHeldRule {
  kind: "title_held";
  values: readonly string[];
  scope: SourcingChecklistTitleScope;
}

export interface SourcingChecklistSchoolRule {
  kind: "school";
  values: readonly string[];
}

/**
 * S6 (PRO-305). A plain-English condition no catalog field, derived fact, or
 * company fact can answer in code -- "has worked on payments infrastructure".
 * D15 (owner decision): a judgement predicate is only ever a requirement's
 * whole top-level `rule`, never nested inside a `group`; the evaluator (below)
 * never scores it itself, only marks it `pending_judgement` for the AI judge
 * worker to resolve after code survivors are known.
 */
export interface SourcingChecklistJudgementRule {
  kind: "judgement";
  text: string;
}

/**
 * PRO-494. The person's own location text reads as one of these ISO 3166
 * alpha-2 countries. Spec v2 only: the Exa profile's `location` is a free-text
 * string, and a location that does not name a country stays unverified.
 */
export interface SourcingChecklistPersonCountryRule {
  kind: "person_country";
  countryCodes: readonly string[];
}

export type SourcingChecklistPredicateRule<
  Id extends SourcingChecklistCompanyId = number,
> =
  | SourcingChecklistPersonCountryRule
  | SourcingChecklistEmployerRule<Id>
  | SourcingChecklistEmployerDefinitionRule
  | SourcingChecklistNumericRule
  | SourcingChecklistPromotionCountRule
  | SourcingChecklistTitleHeldRule
  | SourcingChecklistSchoolRule
  | SourcingChecklistInferredGenderRule
  | SourcingChecklistJudgementRule;

export type SourcingChecklistRule<
  Id extends SourcingChecklistCompanyId = number,
> = SourcingChecklistGroupRule<Id> | SourcingChecklistPredicateRule<Id>;

/** The longest company id a checklist v2 spec or chat component carries. */
export const sourcingProviderCompanyIdMaximumLength = 64;

const numericCompanyIdSchema = z.number().int().min(1);
/** A v2 company id is whatever opaque identifier the search provider gives
 * the company, so it is bounded but not otherwise shaped. */
export const sourcingProviderCompanyIdSchema = z
  .string()
  .min(1)
  .max(sourcingProviderCompanyIdMaximumLength);

function employerRuleSchemaFor<Id extends SourcingChecklistCompanyId>(
  companyId: z.ZodType<Id>,
) {
  return z
    .object({
      kind: z.literal("employer"),
      quantifier: z.enum(sourcingChecklistEmployerQuantifiers),
      companyIds: z
        .array(companyId)
        .min(1)
        .max(maximumSourcingSearchCompanyIds),
      values: z
        .array(wireLiteralSchema)
        .min(1)
        .max(maximumSourcingSearchCompanyIds),
    })
    .strict()
    .superRefine((rule, context) => {
      if (rule.companyIds.length !== rule.values.length) {
        context.addIssue({
          code: "custom",
          message: '"companyIds" and "values" must be the same length.',
          path: ["companyIds"],
        });
      }
      if (new Set(rule.companyIds).size !== rule.companyIds.length) {
        context.addIssue({
          code: "custom",
          message: "Company ids must be unique.",
          path: ["companyIds"],
        });
      }
    });
}

const employerDefinitionRuleSchema = z
  .object({
    kind: z.literal("employer_definition"),
    quantifier: z.enum(sourcingChecklistEmployerQuantifiers),
    definitionId: requirementIdSchema,
    minMonths: z.number().int().positive().nullable().default(null),
  })
  .strict();

function numericPredicateSchema<Kind extends string>(kind: Kind) {
  return z
    .object({
      kind: z.literal(kind),
      min: z.number().int().nullable(),
      max: z.number().int().nullable(),
    })
    .strict()
    .superRefine((rule, context) => {
      if (rule.min === null && rule.max === null) {
        context.addIssue({
          code: "custom",
          message: `A "${kind}" requirement needs at least one bound.`,
          path: ["min"],
        });
      }
      if (rule.min !== null && rule.max !== null && rule.min > rule.max) {
        context.addIssue({
          code: "custom",
          message: '"min" must not exceed "max".',
          path: ["min"],
        });
      }
    });
}

const roleTenureMonthsRuleSchema = numericPredicateSchema("role_tenure_months");
const companyTenureMonthsRuleSchema = numericPredicateSchema(
  "company_tenure_months",
);
const yearsOfExperienceRuleSchema = numericPredicateSchema(
  "years_of_experience",
);
const promotionCountRuleSchema = numericPredicateSchema("promotion_count");
const estimatedAgeRuleSchema = numericPredicateSchema("estimated_age");
const yearsSinceGraduationRuleSchema = numericPredicateSchema(
  "years_since_graduation",
);

export const sourcingChecklistMaximumCountryCodes = 10;

const personCountryRuleSchema = z
  .object({
    kind: z.literal("person_country"),
    countryCodes: z
      .array(z.string().regex(/^[A-Z]{2}$/u))
      .min(1)
      .max(sourcingChecklistMaximumCountryCodes),
  })
  .strict()
  .superRefine((rule, context) => {
    if (new Set(rule.countryCodes).size !== rule.countryCodes.length) {
      context.addIssue({
        code: "custom",
        message: "Country codes must be unique.",
        path: ["countryCodes"],
      });
    }
  });

const inferredGenderRuleSchema = z
  .object({
    kind: z.literal("inferred_gender"),
    value: z.enum(sourcingChecklistInferredGenders),
  })
  .strict();

const titleHeldRuleSchema = z
  .object({
    kind: z.literal("title_held"),
    values: z.array(wireLiteralSchema).min(1).max(maximumRequirementValues),
    scope: z.enum(sourcingChecklistTitleScopes),
  })
  .strict();

const schoolRuleSchema = z
  .object({
    kind: z.literal("school"),
    values: z.array(wireLiteralSchema).min(1).max(maximumRequirementValues),
  })
  .strict();

const maximumJudgementTextLength = 300;
const controlCharacterPattern = /[\p{Cc}]/u;

const judgementRuleSchema = z
  .object({
    kind: z.literal("judgement"),
    text: z
      .string()
      .trim()
      .min(1)
      .max(maximumJudgementTextLength)
      .refine((value) => !controlCharacterPattern.test(value), {
        message: "Judgement text must not contain control characters.",
      }),
  })
  .strict();

/** Depth of a rule tree: a leaf predicate is 1, a group is one more than its
 * deepest child. Exported so the requirement schema's depth check and any
 * caller wanting to explain a refusal share one definition. */
export function sourcingChecklistRuleDepth<
  Id extends SourcingChecklistCompanyId,
>(rule: SourcingChecklistRule<Id>): number {
  if (rule.kind !== "group") return 1;
  let deepest = 0;
  for (const child of rule.rules) {
    deepest = Math.max(deepest, sourcingChecklistRuleDepth(child));
  }
  return 1 + deepest;
}

/** The keys each predicate kind uses. */
const predicateKeysByKind: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    employer: ["kind", "quantifier", "companyIds", "values"],
    employer_definition: ["kind", "quantifier", "definitionId", "minMonths"],
    role_tenure_months: ["kind", "min", "max"],
    company_tenure_months: ["kind", "min", "max"],
    promotion_count: ["kind", "min", "max"],
    title_held: ["kind", "values", "scope"],
    school: ["kind", "values"],
    years_of_experience: ["kind", "min", "max"],
    estimated_age: ["kind", "min", "max"],
    years_since_graduation: ["kind", "min", "max"],
    inferred_gender: ["kind", "value"],
    judgement: ["kind", "text"],
    person_country: ["kind", "countryCodes"],
  });

/**
 * The model-facing JSON Schema is one flat predicate object per rule, so a
 * model answers with every predicate key present and the ones its kind does
 * not use null. This drops those nulls so the strict predicate schemas below
 * see the shape they store. A key the kind does not use that is not null is
 * left in place, and the strict schema refuses it.
 */
function dropUnusedNullPredicateKeys(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const kind = (value as { kind?: unknown }).kind;
  const used = typeof kind === "string" ? predicateKeysByKind[kind] : undefined;
  if (used === undefined) return value;
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, entry]) => entry !== null || used.includes(key),
    ),
  );
}

/**
 * The rule tree for one company-id type. The tree (a closed predicate set or
 * an and/or/not group of them) is identical in checklist v1 and v2 except for
 * what an `employer` rule's `companyIds` hold, so both build it here.
 * `acceptNullPaddedPredicates` is set for v2, whose model output is parsed
 * directly; v1's callers normalize the raw output themselves first.
 */
function createChecklistRuleSchema<Id extends SourcingChecklistCompanyId>(
  companyId: z.ZodType<Id>,
  acceptNullPaddedPredicates: boolean,
  acceptV2OnlyKinds: boolean,
): z.ZodType<SourcingChecklistRule<Id>> {
  const sharedPredicates = [
    employerRuleSchemaFor(companyId),
    employerDefinitionRuleSchema,
    roleTenureMonthsRuleSchema,
    companyTenureMonthsRuleSchema,
    promotionCountRuleSchema,
    titleHeldRuleSchema,
    schoolRuleSchema,
    yearsOfExperienceRuleSchema,
    estimatedAgeRuleSchema,
    yearsSinceGraduationRuleSchema,
    inferredGenderRuleSchema,
    judgementRuleSchema,
  ] as const;
  const strictPredicate = z.discriminatedUnion(
    "kind",
    acceptV2OnlyKinds
      ? [personCountryRuleSchema, ...sharedPredicates]
      : sharedPredicates,
  );
  const predicate = acceptNullPaddedPredicates
    ? z.preprocess(dropUnusedNullPredicateKeys, strictPredicate)
    : strictPredicate;
  const group: z.ZodType<SourcingChecklistGroupRule<Id>> = z
    .object({
      kind: z.literal("group"),
      op: z.enum(sourcingChecklistGroupOperators),
      rules: z
        .array(z.lazy(() => rule))
        .min(1)
        .max(maximumRuleGroupChildren),
    })
    .strict()
    .superRefine((groupRule, context) => {
      if (groupRule.op === "not" && groupRule.rules.length !== 1) {
        context.addIssue({
          code: "custom",
          message: 'A "not" group takes exactly one rule.',
          path: ["rules"],
        });
      }
    });
  const rule: z.ZodType<SourcingChecklistRule<Id>> = z.lazy(() =>
    z.union([group, predicate]),
  );
  return rule;
}

export const sourcingChecklistRuleSchema: z.ZodType<SourcingChecklistRule> =
  createChecklistRuleSchema(numericCompanyIdSchema, false, false);

const sourcingChecklistRuleV2Schema: z.ZodType<SourcingChecklistRule<string>> =
  createChecklistRuleSchema(sourcingProviderCompanyIdSchema, true, true);

const allowanceSchema = z
  .object({
    min: z.number().int().nonnegative().max(maximumAllowance).nullable(),
    max: z.number().int().nonnegative().max(maximumAllowance).nullable(),
  })
  .strict();
export type SourcingChecklistAllowance = z.infer<typeof allowanceSchema>;

/**
 * S3 (PRO-302): a company-fact definition ("high-growth startups") the agent
 * or a Member writes once and an `employer_definition` requirement applies
 * to whichever employers actually appear in scanned profiles, rather than a
 * guessed company list. `predicate` is a closed, structured shape so the
 * Checklist card can render and edit it with inline fields (owner decision
 * S3-2) instead of free text. Every categorical field is a hard 0/1 gate;
 * `minHeadcountGrowthPctPerYear` is the one field with partial credit
 * (`sourcingChecklistDefaultAllowance`'s `employer_definition` tolerance).
 */
export const sourcingChecklistDefinitionMeasured = Object.freeze([
  "while_there",
  "today",
] as const);
export type SourcingChecklistDefinitionMeasured =
  (typeof sourcingChecklistDefinitionMeasured)[number];

const fundingStagesSchema = z
  .array(z.enum(sourcingChecklistFundingStages))
  .min(1)
  .max(sourcingChecklistFundingStages.length)
  .refine((stages) => new Set(stages).size === stages.length, {
    message: "Funding stages must be unique.",
  });

function validateHeadcountRange(
  predicate: Readonly<{
    maxHeadcount: number | null;
    minHeadcount: number | null;
  }>,
  context: z.RefinementCtx,
): void {
  if (
    predicate.minHeadcount !== null &&
    predicate.maxHeadcount !== null &&
    predicate.minHeadcount > predicate.maxHeadcount
  ) {
    context.addIssue({
      code: "custom",
      message: '"minHeadcount" must not exceed "maxHeadcount".',
      path: ["minHeadcount"],
    });
  }
}

const companyClassPredicateSchema = z
  .object({
    notAcquired: z.boolean(),
    notPublic: z.boolean(),
    foundedAfter: z.number().int().nullable(),
    minTotalRaisedUsd: z.number().int().nonnegative(),
    minHeadcountGrowthPctPerYear: z
      .number()
      .int()
      .min(0)
      .max(maximumHeadcountGrowthPctPerYear),
    measured: z.enum(sourcingChecklistDefinitionMeasured),
    // PRO-308 (T1): stage and size gates. `null` places no condition. The
    // evaluator does not read them until the company-facts ticket (T4).
    fundingStages: fundingStagesSchema.nullable().default(null),
    minHeadcount: z.number().int().nonnegative().nullable().default(null),
    maxHeadcount: z.number().int().nonnegative().nullable().default(null),
    // PRO-316 (M1): "raised a round within the last N months". `null` places
    // no condition. Set with `fundingStages`, a round at one of those stages;
    // with `fundingStages` null, any equity round; `fundingStages: ["ipo"]`
    // reads the IPO date. Evaluated per employer from
    // company facts (PRO-317).
    raisedWithinMonths: z
      .number()
      .int()
      .min(1)
      .max(maximumRaisedWithinMonths)
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine(validateHeadcountRange);
export type SourcingChecklistCompanyClassPredicate = z.infer<
  typeof companyClassPredicateSchema
>;

/**
 * Checklist v2's company-class predicate: the v1 predicate without the
 * conditions a search-provider company record cannot answer
 * (`notAcquired`, `notPublic`, `minHeadcountGrowthPctPerYear`, `measured`).
 * Every field is required and nullable, so the shape pairs one-to-one with
 * its strict JSON Schema. `fundingStages` names the stage of the company's
 * latest funding round.
 */
const companyClassPredicateV2Schema = z
  .object({
    foundedAfter: z.number().int().nullable(),
    minTotalRaisedUsd: z.number().int().nonnegative(),
    fundingStages: fundingStagesSchema.nullable(),
    minHeadcount: z.number().int().nonnegative().nullable(),
    maxHeadcount: z.number().int().nonnegative().nullable(),
    raisedWithinMonths: z
      .number()
      .int()
      .min(1)
      .max(maximumRaisedWithinMonths)
      .nullable(),
  })
  .strict()
  .superRefine(validateHeadcountRange);
export type SourcingChecklistCompanyClassPredicateV2 = z.infer<
  typeof companyClassPredicateV2Schema
>;

export const sourcingChecklistDefinitionSchema = z
  .object({
    id: requirementIdSchema,
    name: z.string().trim().min(1).max(maximumDefinitionNameLength),
    kind: z.literal("company_class"),
    predicate: companyClassPredicateSchema,
  })
  .strict();
export type SourcingChecklistDefinition = z.infer<
  typeof sourcingChecklistDefinitionSchema
>;

export const sourcingChecklistDefinitionV2Schema = z
  .object({
    id: requirementIdSchema,
    name: z.string().trim().min(1).max(maximumDefinitionNameLength),
    kind: z.literal("company_class"),
    predicate: companyClassPredicateV2Schema,
  })
  .strict();
export type SourcingChecklistDefinitionV2 = z.infer<
  typeof sourcingChecklistDefinitionV2Schema
>;

/**
 * Visits every leaf predicate in a rule tree, descending through `group`
 * nodes. Shared by the spec's own `definitionId` grounding/uniqueness check
 * below and by `packages/application/src/sourcing-chat-tools.ts`'s three
 * employer walkers (S3, PRO-302), so the tree-walking shape is written once.
 */
export function forEachSourcingChecklistPredicate<
  Id extends SourcingChecklistCompanyId,
>(
  rule: SourcingChecklistRule<Id>,
  visit: (predicate: SourcingChecklistPredicateRule<Id>) => void,
): void {
  if (rule.kind === "group") {
    rule.rules.forEach((child) =>
      forEachSourcingChecklistPredicate(child, visit),
    );
    return;
  }
  visit(rule);
}

/**
 * The unit a requirement's `allowance` is expressed in, driven by its rule's
 * predicate kind: the tenure predicates tolerate months, `promotion_count` an
 * exact count (still rendered "mo" today), `years_of_experience`,
 * `estimated_age` and `years_since_graduation` years (PRO-308), and
 * `employer_definition` growth-percentage points. A membership predicate
 * (`inferred_gender`, `judgement`, ...) has no allowance. Descends into a
 * group's first child exactly like `sourcingChecklistDefaultAllowance`, since
 * a requirement's allowance is rendered once, not per nested predicate.
 */
export function sourcingChecklistAllowanceUnit<
  Id extends SourcingChecklistCompanyId,
>(rule: SourcingChecklistRule<Id>): "months" | "years" | "points" | "none" {
  if (rule.kind === "group") {
    const first = rule.rules[0];
    return first === undefined
      ? "months"
      : sourcingChecklistAllowanceUnit(first);
  }
  switch (rule.kind) {
    case "judgement":
    case "inferred_gender":
    case "person_country":
      return "none";
    case "employer_definition":
      return "points";
    case "years_of_experience":
    case "estimated_age":
    case "years_since_graduation":
      return "years";
    default:
      return "months";
  }
}

/**
 * `null` on either side of a requirement's stored `allowance` means "use the
 * default for this rule", conditioned on which bound the rule actually sets:
 * 3 months of tolerance below a floor and 12 above a ceiling for the two
 * tenure predicates, 0 (exact) for `promotion_count`, 1 year below a floor and
 * 2 above a ceiling for `years_of_experience`, 2 years either way for
 * `estimated_age` and `years_since_graduation`, and none
 * for a membership predicate. For a group rule this inspects the first
 * predicate reachable by descending into `not`/single-child groups, since the
 * acceptance examples never nest heterogeneous numeric predicates under one
 * requirement's allowance.
 */
export function sourcingChecklistDefaultAllowance<
  Id extends SourcingChecklistCompanyId,
>(rule: SourcingChecklistRule<Id>): SourcingChecklistAllowance {
  switch (rule.kind) {
    case "group": {
      const first = rule.rules[0];
      return first === undefined
        ? { min: null, max: null }
        : sourcingChecklistDefaultAllowance(first);
    }
    case "employer":
    case "title_held":
    case "school":
    case "judgement":
    case "inferred_gender":
    case "person_country":
      return { min: null, max: null };
    case "employer_definition":
      return { min: defaultEmployerDefinitionAllowanceMin, max: null };
    case "promotion_count":
      return {
        min: rule.min !== null ? 0 : null,
        max: rule.max !== null ? 0 : null,
      };
    case "role_tenure_months":
    case "company_tenure_months":
      return {
        min: rule.min !== null ? 3 : null,
        max: rule.max !== null ? 12 : null,
      };
    case "years_of_experience":
      return {
        min: rule.min !== null ? 1 : null,
        max: rule.max !== null ? 2 : null,
      };
    case "estimated_age":
      return {
        min: rule.min !== null ? 2 : null,
        max: rule.max !== null ? 2 : null,
      };
    case "years_since_graduation":
      return {
        min: rule.min !== null ? 2 : null,
        max: rule.max !== null ? 2 : null,
      };
  }
}

function createRequirementSchema<Id extends SourcingChecklistCompanyId>(
  ruleSchema: z.ZodType<SourcingChecklistRule<Id>>,
) {
  return z
    .object({
      id: requirementIdSchema,
      label: z.string().trim().min(1).max(maximumRequirementLabelLength),
      rule: ruleSchema,
      allowance: allowanceSchema,
      origin: z.enum(sourcingChecklistOrigins),
    })
    .strict()
    .superRefine((requirement, context) => {
      if (sourcingChecklistRuleDepth(requirement.rule) > maximumRuleDepth) {
        context.addIssue({
          code: "custom",
          message: `A requirement's rule may nest at most ${String(maximumRuleDepth)} levels deep.`,
          path: ["rule"],
        });
      }
      // D15 (S6, PRO-305): a judgement predicate is only ever a requirement's
      // whole top-level rule, never nested inside a group -- the evaluator
      // never re-runs inside the judge worker, so a nested judgement leaf
      // would have no code path that could ever resolve it.
      if (requirement.rule.kind !== "judgement") {
        forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
          if (predicate.kind === "judgement") {
            context.addIssue({
              code: "custom",
              message:
                "A judgement predicate may only be a requirement's whole rule, never nested inside a group.",
              path: ["rule"],
            });
          }
        });
      }
      if (
        requirement.rule.kind === "judgement" &&
        (requirement.allowance.min !== null ||
          requirement.allowance.max !== null)
      ) {
        context.addIssue({
          code: "custom",
          message:
            "A judgement requirement's allowance must be {min:null,max:null}.",
          path: ["allowance"],
        });
      }
    });
}

const requirementSchema = createRequirementSchema(sourcingChecklistRuleSchema);
const requirementV2Schema = createRequirementSchema(
  sourcingChecklistRuleV2Schema,
);

export const sourcingChecklistRequirementSchema = requirementSchema;
export type SourcingChecklistRequirement = z.infer<typeof requirementSchema>;

export const sourcingChecklistRequirementV2Schema = requirementV2Schema;
export type SourcingChecklistRequirementV2 = z.infer<
  typeof requirementV2Schema
>;

// ---------------------------------------------------------------------------
// The checklist spec envelope
// ---------------------------------------------------------------------------

const checklistNotesSchema = z
  .object({
    assumptions: z
      .array(z.string().trim().min(1).max(maximumNotesLength))
      .max(maximumNotesCount),
    answers: z
      .array(z.string().trim().min(1).max(maximumNotesLength))
      .max(maximumNotesCount),
  })
  .strict();

type ChecklistSpecRequirementFields = Readonly<{
  allowance: Readonly<{ max: number | null }>;
  id: string;
  rule: SourcingChecklistRule<SourcingChecklistCompanyId>;
}>;

/**
 * The refinements v1 and v2 share about `requirements` and `definitions`:
 * unique ids, and every `employer_definition` naming a defined definition.
 * Returns the requirement ids so v1 can ground its derived filters on them.
 */
function validateChecklistRequirementsAndDefinitions(
  spec: Readonly<{
    definitions: readonly Readonly<{ id: string }>[];
    requirements: readonly ChecklistSpecRequirementFields[];
  }>,
  context: z.RefinementCtx,
): ReadonlySet<string> {
  const seenIds = new Set<string>();
  spec.requirements.forEach((requirement, index) => {
    if (seenIds.has(requirement.id)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate requirement id "${requirement.id}".`,
        path: ["requirements", index, "id"],
      });
    }
    seenIds.add(requirement.id);
  });

  const definitionIds = new Set<string>();
  spec.definitions.forEach((definition, index) => {
    if (definitionIds.has(definition.id)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate definition id "${definition.id}".`,
        path: ["definitions", index, "id"],
      });
    }
    definitionIds.add(definition.id);
  });

  spec.requirements.forEach((requirement, index) => {
    let referencesDefinition = false;
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (predicate.kind !== "employer_definition") return;
      referencesDefinition = true;
      if (!definitionIds.has(predicate.definitionId)) {
        context.addIssue({
          code: "custom",
          message: `Requirement "${requirement.id}" references unknown definition "${predicate.definitionId}".`,
          path: ["requirements", index, "rule"],
        });
      }
    });
    if (referencesDefinition && requirement.allowance.max !== null) {
      context.addIssue({
        code: "custom",
        message:
          'An "employer_definition" requirement\'s allowance.max must be null.',
        path: ["requirements", index, "allowance", "max"],
      });
    }
  });
  return seenIds;
}

/**
 * S6 (PRO-305): requirement judgement texts are unique, ranking judgement
 * texts are unique (each is its own namespace -- a requirement and a
 * preference may share wording), and the two arrays together carry at most
 * twelve judgement criteria, because the judge's own output schema addresses a
 * criterion by a 0..11 index.
 */
function validateChecklistJudgementCriteria(
  spec: Readonly<{
    ranking: readonly Pick<SourcingSearchCriterionFields, "kind" | "text">[];
    requirements: readonly ChecklistSpecRequirementFields[];
  }>,
  context: z.RefinementCtx,
): void {
  const seenRequirementJudgementTexts = new Set<string>();
  spec.requirements.forEach((requirement, index) => {
    if (requirement.rule.kind !== "judgement") return;
    if (seenRequirementJudgementTexts.has(requirement.rule.text)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate requirement judgement text "${requirement.rule.text}".`,
        path: ["requirements", index, "rule", "text"],
      });
    }
    seenRequirementJudgementTexts.add(requirement.rule.text);
  });

  const seenRankingJudgementTexts = new Set<string>();
  spec.ranking.forEach((criterion, index) => {
    if (criterion.kind !== "judgement" || criterion.text === null) return;
    if (seenRankingJudgementTexts.has(criterion.text)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate ranking judgement text "${criterion.text}".`,
        path: ["ranking", index, "text"],
      });
    }
    seenRankingJudgementTexts.add(criterion.text);
  });

  const totalJudgementCriteria =
    seenRequirementJudgementTexts.size +
    spec.ranking.filter(
      (criterion) => criterion.kind === "judgement" && criterion.text !== null,
    ).length;
  if (totalJudgementCriteria > maximumTotalJudgementCriteria) {
    context.addIssue({
      code: "custom",
      message: `A checklist version may carry at most ${String(maximumTotalJudgementCriteria)} judgement criteria across requirements and preferences.`,
      path: ["requirements"],
    });
  }
}

export const sourcingChecklistSpecSchema = z
  .object({
    kind: z.literal("checklist"),
    schemaVersion: z.literal(1),
    filters: checklistFiltersSchema,
    ranking: checklistRankingSchema,
    sort: z.enum(sourcingSearchSorts),
    requirements: z.array(requirementSchema).max(maximumChecklistRequirements),
    // S3 (PRO-302): editable company-fact definitions an `employer_definition`
    // requirement can reference; empty through S1/S2.
    definitions: z
      .array(sourcingChecklistDefinitionSchema)
      .max(maximumDefinitions),
    notes: checklistNotesSchema,
  })
  .strict()
  .superRefine((spec, context) => {
    const seenIds = validateChecklistRequirementsAndDefinitions(spec, context);

    // S4 (PRO-304): a derived filter's `fromRequirementIds` must each name an
    // existing requirement -- only visible here, where both `filters` and
    // `requirements` are in scope together.
    spec.filters.forEach((filter, index) => {
      if (filter.derived === null || filter.derived === undefined) return;
      filter.derived.fromRequirementIds.forEach((requirementId) => {
        if (!seenIds.has(requirementId)) {
          context.addIssue({
            code: "custom",
            message: `Derived filter references unknown requirement "${requirementId}".`,
            path: ["filters", index, "derived", "fromRequirementIds"],
          });
        }
      });
    });

    validateChecklistJudgementCriteria(spec, context);
  });

export type SourcingChecklistSpec = z.infer<typeof sourcingChecklistSpecSchema>;

// ---------------------------------------------------------------------------
// Checklist spec v2: the persona's machine form for search-provider sourcing.
// The pool `filters`, derived filters and `sort` are gone; a `queryPlan` of
// natural-language search variants replaces them, company ids are opaque
// strings, and the conditions a search-provider company record cannot answer
// are dropped from definitions and ranking signals.
// ---------------------------------------------------------------------------

export const sourcingQueryPlanMaximumVariants = 25;
export const sourcingQueryPlanMaximumQueryLength = 500;
export const sourcingQueryPlanMaximumResultsPerVariant = 100;

/** Micro-USD price of one variant's search, which returns up to
 * `sourcingQueryPlanIncludedResults` results, and of each further result. */
export const sourcingQueryPlanBaseCostMicroUsd = 7_000;
export const sourcingQueryPlanExtraResultCostMicroUsd = 1_000;
export const sourcingQueryPlanIncludedResults = 10;

export const sourcingQueryPlanVariantSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(sourcingQueryPlanMaximumQueryLength)
      .refine((value) => !controlCharacterPattern.test(value), {
        message: "A query variant must not contain control characters.",
      }),
    numResults: z
      .number()
      .int()
      .min(1)
      .max(sourcingQueryPlanMaximumResultsPerVariant),
  })
  .strict();
export type SourcingQueryPlanVariant = z.infer<
  typeof sourcingQueryPlanVariantSchema
>;

export const sourcingQueryPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    variants: z
      .array(sourcingQueryPlanVariantSchema)
      .min(1)
      .max(sourcingQueryPlanMaximumVariants),
  })
  .strict();
export type SourcingQueryPlan = z.infer<typeof sourcingQueryPlanSchema>;

/** What running the plan's searches costs, in micro-USD: each variant pays
 * the base price plus the extra-result price for every result past the
 * included ten. */
export function sourcingQueryPlanProjectedCostMicroUsd(
  plan: Readonly<{
    variants: readonly Readonly<{ numResults: number }>[];
  }>,
): number {
  let total = 0;
  for (const variant of plan.variants) {
    total +=
      sourcingQueryPlanBaseCostMicroUsd +
      Math.max(0, variant.numResults - sourcingQueryPlanIncludedResults) *
        sourcingQueryPlanExtraResultCostMicroUsd;
  }
  return total;
}

// `\b` only knows ASCII letters, so a word beside an accented letter would
// count as a whole word; these lookarounds use Unicode letters and digits.
const wordStart = String.raw`(?<![\p{L}\p{N}_])`;
const wordEnd = String.raw`(?![\p{L}\p{N}_])`;

function wordPattern(source: string, flags: string): RegExp {
  return new RegExp(`${wordStart}(?:${source})${wordEnd}`, flags);
}

const protectedGenderPattern = wordPattern(
  "male|males|female|females|men|woman|women|womens|mens|gender|genders|gentleman|gentlemen|lady|ladies|guy|guys|girl|girls|boy|boys|sex|sexes|transgender|non[\\s-]?binary|cisgender",
  "u",
);

/** Words that make a person's age (or generation) the thing being asked for. */
const protectedAgeWordPattern = wordPattern(
  String.raw`young|younger|youngest|youngster|youngsters|youthful|youth|elderly|older|oldest|middle[\s-]aged|teens?|teenagers?|millennials?|gen[\s-]?(?:x|y|z|alpha)|boomers?|digital\s+natives?|age[\s-](?:range|group|bracket|limit)|[2-6]0s|twenties|thirties|forties|fifties|sixties|(?:twenty|thirty|forty|fifty|sixty)[\s-]?somethings?|junior\s+in\s+age|senior\s+in\s+age|old(?!\s+(?:navy|school|money|guard|economy|world|republic|national|dominion|mutual|spice|town|city|tech|line))|retirement[\s-]age|(?:near|nearing|close\s+to)\s+retirement|born\s+(?:in|before|after|between|around|since)\s+(?:19|20)\d{2}`,
  "u",
);

/** A bound on an age: "under 28", "aged 35", "over the age of 40". A number
 * followed by a unit that is not a person's age ("under 50 employees",
 * "over 10 years of experience") is not matched. */
const protectedAgeBoundPattern = new RegExp(
  String.raw`${wordStart}(?:under|below|over|above|younger than|older than|ages?|aged?)\s+(?:of\s+|between\s+|the\s+age\s+of\s+)?(\d{2})(?![\p{L}\p{N}_])(?!\s*(?:%|k\b|m\b|b\b|million|billion|thousand|employees|people|staff|headcount|engineers|reps|members|minutes|hours|days|weeks|months|miles|km|years?\s+(?:of|in|at|exp)|yrs?\s+(?:of|in|at|exp)))`,
  "gu",
);

/** "28 years old", "25-35 year olds", "30yo". */
const protectedAgeStatedPattern = new RegExp(
  String.raw`${wordStart}(\d{1,3})(?:\s*(?:-|to)\s*(\d{1,3}))?[\s-]*(?:(?:years?|yrs?)[\s-]*olds?|yo|y/o)${wordEnd}`,
  "gu",
);

/** "50+ year olds", "40 plus olds". */
const protectedAgePlusPattern = new RegExp(
  String.raw`${wordStart}(\d{2})\s*(?:\+|plus)\s*(?:(?:years?|yrs?)[\s-]*)?olds?${wordEnd}`,
  "gu",
);

/** "35 years of age". */
const protectedAgeYearsOfAgePattern = new RegExp(
  String.raw`${wordStart}(\d{2})\s*(?:years?|yrs?)\s+of\s+age${wordEnd}`,
  "gu",
);

const minimumPlausibleAge = 16;
const maximumPlausibleAge = 79;

function isPlausibleAge(value: string | undefined): boolean {
  if (value === undefined) return false;
  const age = Number(value);
  return age >= minimumPlausibleAge && age <= maximumPlausibleAge;
}

/**
 * True when a piece of text asks for, or states, a person's age, generation or
 * gender. It leans to refusing: a company or school name that happens to
 * contain one of the words is flagged too. A number of years of experience is
 * not an age.
 */
export function textMentionsProtectedAttribute(text: string): boolean {
  const normalized = text.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'");
  if (
    protectedGenderPattern.test(normalized) ||
    protectedAgeWordPattern.test(normalized)
  ) {
    return true;
  }
  for (const match of normalized.matchAll(protectedAgeBoundPattern)) {
    if (isPlausibleAge(match[1])) return true;
  }
  for (const match of normalized.matchAll(protectedAgeStatedPattern)) {
    if (isPlausibleAge(match[1]) || isPlausibleAge(match[2])) return true;
  }
  for (const match of normalized.matchAll(protectedAgeYearsOfAgePattern)) {
    if (isPlausibleAge(match[1])) return true;
  }
  for (const match of normalized.matchAll(protectedAgePlusPattern)) {
    if (isPlausibleAge(match[1])) return true;
  }
  return false;
}

/**
 * D4: age and gender are checked in code and never sent to the search
 * provider. True when any variant's text asks for an age or a gender ("under
 * 30", "young", "female", "women"), so the application can refuse the plan.
 * It leans to refusing: a company or school name that happens to contain one
 * of the words is flagged too. A number of years of experience is not an age.
 */
export function queryPlanMentionsProtectedAttribute(
  plan: Readonly<{ variants: readonly Readonly<{ query: string }>[] }>,
): boolean {
  return plan.variants.some((variant) =>
    textMentionsProtectedAttribute(variant.query),
  );
}

/** One place a checklist v2 spec decides a person's age or gender itself
 * rather than on the Member's say-so. */
export type SourcingChecklistProtectedAttributeFinding = Readonly<{
  /** `requirements[2].rule`, `requirements[0].rule.text` or `ranking[1].text`. */
  path: string;
  reason: "protected_predicate" | "protected_text";
}>;

/**
 * D4 for the rest of a checklist v2 spec, beside the query plan's own rule:
 * age and gender are requirements the Member asked for (origin `member`) and
 * nothing else. A requirement the agent, an assumption or a chosen option
 * authored may not use an `inferred_gender` or `estimated_age` predicate nor
 * a judgement text that asks for an age or a gender, and no preference may,
 * because a preference carries no origin to show the Member asked. A requirement
 * with origin `member` is the Member's own explicit rule and is left alone.
 */
export function sourcingChecklistV2ProtectedAttributeFindings(
  spec: Pick<SourcingChecklistSpecV2, "ranking" | "requirements">,
): readonly SourcingChecklistProtectedAttributeFinding[] {
  const findings: SourcingChecklistProtectedAttributeFinding[] = [];
  spec.requirements.forEach((requirement, index) => {
    if (requirement.origin === "member") return;
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (
        predicate.kind === "inferred_gender" ||
        predicate.kind === "estimated_age"
      ) {
        findings.push({
          path: `requirements[${String(index)}].rule`,
          reason: "protected_predicate",
        });
      } else if (
        predicate.kind === "judgement" &&
        textMentionsProtectedAttribute(predicate.text)
      ) {
        findings.push({
          path: `requirements[${String(index)}].rule.text`,
          reason: "protected_text",
        });
      }
    });
  });
  spec.ranking.forEach((criterion, index) => {
    if (
      criterion.kind === "judgement" &&
      criterion.text !== null &&
      textMentionsProtectedAttribute(criterion.text)
    ) {
      findings.push({
        path: `ranking[${String(index)}].text`,
        reason: "protected_text",
      });
    }
  });
  return Object.freeze(findings);
}

/** Ranking signals checklist v2 can score: every signal but
 * `employer_growth`, which needs a growth figure a search-provider company
 * record does not carry. */
export const sourcingChecklistV2Signals = Object.freeze(
  sourcingSearchSignals.filter(
    (signal): signal is Exclude<SourcingSearchSignal, "employer_growth"> =>
      signal !== "employer_growth",
  ),
);
export type SourcingChecklistV2Signal =
  (typeof sourcingChecklistV2Signals)[number];

const maximumChecklistCriterionValues = 25;

/**
 * The v2 ranking criterion: the v1 criterion with string company ids and
 * without `employer_growth`. Every field is required and nullable, so it pairs
 * one-to-one with its strict JSON Schema.
 */
const checklistRankingCriterionV2Schema = z
  .object({
    companyIds: z
      .array(sourcingProviderCompanyIdSchema)
      .max(maximumSourcingSearchCompanyIds)
      .nullable(),
    kind: z.enum(["signal", "judgement"]),
    max: z.number().int().nullable(),
    min: z.number().int().nullable(),
    signal: z.enum(sourcingChecklistV2Signals).nullable(),
    text: z
      .string()
      .trim()
      .min(1)
      .max(maximumJudgementTextLength)
      .refine((value) => !controlCharacterPattern.test(value), {
        message: "Judgement text must not contain control characters.",
      })
      .nullable(),
    values: z
      .array(wireLiteralSchema)
      .max(maximumChecklistCriterionValues)
      .nullable(),
    weight: z.enum(sourcingSearchCriterionWeights),
  })
  .strict()
  .superRefine(validateSourcingSearchCriterionFields);
export type SourcingChecklistCriterionV2 = z.infer<
  typeof checklistRankingCriterionV2Schema
>;

export const sourcingChecklistSpecV2Schema = z
  .object({
    kind: z.literal("checklist"),
    schemaVersion: z.literal(2),
    queryPlan: sourcingQueryPlanSchema,
    ranking: z
      .array(checklistRankingCriterionV2Schema)
      .max(maximumChecklistRankingCriteria)
      .superRefine((ranking, context) => {
        validateSourcingRankingSet(ranking, context);
      }),
    requirements: z
      .array(requirementV2Schema)
      .max(maximumChecklistRequirements),
    definitions: z
      .array(sourcingChecklistDefinitionV2Schema)
      .max(maximumDefinitions),
    notes: checklistNotesSchema,
  })
  .strict()
  .superRefine((spec, context) => {
    validateChecklistRequirementsAndDefinitions(spec, context);
    validateChecklistJudgementCriteria(spec, context);
  });

export type SourcingChecklistSpecV2 = z.infer<
  typeof sourcingChecklistSpecV2Schema
>;

// ---------------------------------------------------------------------------
// S6 (PRO-305): every judgement criterion a checklist version carries,
// across both requirements and preferences -- the one TypeScript source of
// truth `private.sourcing_version_judgement_criteria` (the SQL migration)
// mirrors.
// ---------------------------------------------------------------------------

export const sourcingChecklistJudgementCriterionRoles = Object.freeze([
  "requirement",
  "preference",
] as const);
export type SourcingChecklistJudgementCriterionRole =
  (typeof sourcingChecklistJudgementCriterionRoles)[number];

/** `requirement|<text>` or `judgement|<text>` (the latter matching
 * `sourcingSearchCriterionKey`'s own template for a legacy/preference
 * judgement criterion, so the two never drift). A requirement criterion
 * carries no weight -- it is a hard pass/fail admission gate, never blended
 * by magnitude the way a preference is. */
export type SourcingChecklistJudgementCriterion = Readonly<{
  key: string;
  role: SourcingChecklistJudgementCriterionRole;
  text: string;
  weight: SourcingSearchCriterionWeight | null;
}>;

export function sourcingChecklistJudgementCriteria(
  spec: SourcingChecklistSpec | SourcingChecklistSpecV2,
): readonly SourcingChecklistJudgementCriterion[] {
  const requirementCriteria: SourcingChecklistJudgementCriterion[] = [];
  for (const requirement of spec.requirements) {
    if (requirement.rule.kind !== "judgement") continue;
    requirementCriteria.push(
      Object.freeze({
        key: `requirement|${requirement.rule.text}`,
        role: "requirement" as const,
        text: requirement.rule.text,
        weight: null,
      }),
    );
  }
  const preferenceCriteria: SourcingChecklistJudgementCriterion[] = [];
  for (const criterion of spec.ranking) {
    if (criterion.kind !== "judgement" || criterion.text === null) continue;
    preferenceCriteria.push(
      Object.freeze({
        key: `judgement|${criterion.text}`,
        role: "preference" as const,
        text: criterion.text,
        weight: criterion.weight,
      }),
    );
  }
  return Object.freeze([...requirementCriteria, ...preferenceCriteria]);
}

// ---------------------------------------------------------------------------
// The public union: every sourcing search spec this codebase can persist.
// ---------------------------------------------------------------------------

export const sourcingSearchSpecSchema = z.union([
  sourcingSearchLegacySpecSchema,
  sourcingChecklistSpecSchema,
  sourcingChecklistSpecV2Schema,
]);

export type SourcingSearchSpec = z.infer<typeof sourcingSearchSpecSchema>;

/**
 * Every spec the Crust-era chat, compiler and scan can run: legacy or checklist
 * v1. A v2 spec has no pool `filters` to compile and carries string company
 * ids, so code that reads `filters`, `sort` or numeric ids takes this type, and
 * a schema that must keep refusing v2 (a tool argument, a spec a Crust-era turn
 * proposes) parses with this schema rather than `sourcingSearchSpecSchema`.
 */
export const sourcingCrustSearchSpecSchema = z.union([
  sourcingSearchLegacySpecSchema,
  sourcingChecklistSpecSchema,
]);

export type SourcingCrustSearchSpec = z.infer<
  typeof sourcingCrustSearchSpecSchema
>;

export function isSourcingCrustSearchSpec(
  spec: SourcingSearchSpec,
): spec is SourcingCrustSearchSpec {
  return !("kind" in spec) || spec.schemaVersion === 1;
}

/** True for a checklist v1 spec only: a v2 spec has no pool `filters` or
 * `sort` and carries string company ids, so code written against v1 must not
 * see one. Use `isSourcingChecklistV2Spec` for v2. */
export function isSourcingChecklistSpec(
  spec: SourcingSearchSpec,
): spec is SourcingChecklistSpec {
  return (
    "kind" in spec && spec.kind === "checklist" && spec.schemaVersion === 1
  );
}

export function isSourcingChecklistV2Spec(
  spec: SourcingSearchSpec,
): spec is SourcingChecklistSpecV2 {
  return (
    "kind" in spec && spec.kind === "checklist" && spec.schemaVersion === 2
  );
}

/** A checklist spec of either schema version: the specs the evaluator and
 * the scan can score, whichever provider's pool they came from. */
export type SourcingChecklistAnySpec =
  SourcingChecklistSpec | SourcingChecklistSpecV2;

export function isSourcingChecklistAnySpec(
  spec: SourcingSearchSpec,
): spec is SourcingChecklistAnySpec {
  return isSourcingChecklistSpec(spec) || isSourcingChecklistV2Spec(spec);
}

// ---------------------------------------------------------------------------
// Band and evidence: what `evaluateSourcingChecklist`
// (`@provena/application`) produces per row.
// ---------------------------------------------------------------------------

export const sourcingChecklistBands = Object.freeze([
  "match",
  "near_miss",
  "hidden",
] as const);
export type SourcingChecklistBand = (typeof sourcingChecklistBands)[number];

export const sourcingChecklistRequirementStatuses = Object.freeze([
  "pass",
  "near",
  "fail",
  "unverified",
  "pending_judgement",
] as const);
export type SourcingChecklistRequirementStatus =
  (typeof sourcingChecklistRequirementStatuses)[number];

/** Data only -- no English -- so the UI renders the words from copy keys
 * rather than storing display strings. Every key is present (nullable)
 * regardless of which predicate produced the evidence, keeping the shape
 * closed rather than a per-kind union the UI would need to switch on. This
 * is the S1 (pre-S3) shape, kept only so the reader union below can still
 * accept a historical row; nothing writes it any more. */
const sourcingChecklistEvidenceDetailV1Schema = z
  .object({
    employer: z.string().min(1).max(300).nullable(),
    months: z.number().int().nullable(),
    promotions: z.number().int().nonnegative().nullable(),
    truncated: z.boolean().nullable(),
  })
  .strict();

/**
 * S3 (PRO-302) evidence v2/v3 detail: adds the company-fact growth figure,
 * whether it was measured while the person was there or today, and which
 * definition (if any) decided the requirement -- what the Sourcing tab's
 * `WhyChips` needs to render "measured while there" / "measured today"
 * without a second read. Kept so the v2 and v3 requirement schemas still
 * accept a historical row; nothing writes it any more.
 */
const sourcingChecklistEvidenceDetailV3Schema = z
  .object({
    employer: z.string().min(1).max(300).nullable(),
    months: z.number().int().nullable(),
    promotions: z.number().int().nonnegative().nullable(),
    truncated: z.boolean().nullable(),
    growthPctPerYear: z.number().nullable(),
    growthMeasured: z.enum(sourcingChecklistDefinitionMeasured).nullable(),
    definitionId: requirementIdSchema.nullable(),
  })
  .strict();

/** PRO-308 (T1) evidence v4 detail. Historical: kept so the v4 requirement
 * schema still accepts a stored row; nothing writes it any more. */
const sourcingChecklistEvidenceDetailV4Schema = z
  .object({
    employer: z.string().min(1).max(300).nullable(),
    months: z.number().int().nullable(),
    promotions: z.number().int().nonnegative().nullable(),
    truncated: z.boolean().nullable(),
    growthPctPerYear: z.number().nullable(),
    growthMeasured: z.enum(sourcingChecklistDefinitionMeasured).nullable(),
    definitionId: requirementIdSchema.nullable(),
    years: z.number().nullable(),
    estimatedAge: z.number().int().nullable(),
    graduationYear: z.number().int().nullable(),
    companyHeadcount: z.number().int().nullable(),
    ageBasis: z.enum(sourcingChecklistAgeBases).nullable(),
    inferredGender: z.enum(sourcingChecklistInferredGenders).nullable(),
    companyStage: z.enum(sourcingChecklistFundingStages).nullable(),
    stageMeasured: z.enum(sourcingChecklistDefinitionMeasured).nullable(),
  })
  .strict();

/**
 * PRO-316 (M1) evidence v5 detail: the v4 keys plus `companyRoundOn`, the
 * ISO day (`YYYY-MM-DD`) of the funding round a "raised within" requirement
 * was decided on. Every key is present (nullable) so the shape stays closed;
 * `companyRoundOn` is set only for a "raised within" requirement, with
 * `stageMeasured` null.
 * `sourcingRunScoredRowSchema.checklistEvidence` (`sourcing-run.ts`)
 * validates against the v5 envelope only; every fresh evaluation writes it.
 */
const sourcingChecklistEvidenceDetailSchema = z
  .object({
    ...sourcingChecklistEvidenceDetailV4Schema.shape,
    companyRoundOn: z.iso.date().nullable(),
  })
  .strict();
export type SourcingChecklistEvidenceDetail = z.infer<
  typeof sourcingChecklistEvidenceDetailSchema
>;

const sourcingChecklistRequirementEvidenceV1Schema = z
  .object({
    id: requirementIdSchema,
    status: z.enum(sourcingChecklistRequirementStatuses),
    closeness: z.number().min(0).max(1).nullable(),
    evidence: sourcingChecklistEvidenceDetailV1Schema,
  })
  .strict();

const sourcingChecklistRequirementEvidenceV2Schema = z
  .object({
    id: requirementIdSchema,
    status: z.enum(sourcingChecklistRequirementStatuses),
    closeness: z.number().min(0).max(1).nullable(),
    evidence: sourcingChecklistEvidenceDetailV3Schema,
  })
  .strict();

/** S6 (PRO-305): a judged requirement's verdict and the judge's own
 * one-sentence explanation; `null` for a requirement the judge never
 * resolved (every non-judgement requirement, or a judgement requirement on
 * a row admitted through the "not fully scored" fallback). */
const sourcingChecklistRequirementJudgementSchema = z
  .object({
    explanation: z.string().trim().min(1).max(400),
    verdict: z.enum(sourcingProfileJudgementVerdicts),
  })
  .strict();

const sourcingChecklistRequirementEvidenceV3Schema = z
  .object({
    id: requirementIdSchema,
    status: z.enum(sourcingChecklistRequirementStatuses),
    closeness: z.number().min(0).max(1).nullable(),
    evidence: sourcingChecklistEvidenceDetailV3Schema,
    judgement: sourcingChecklistRequirementJudgementSchema.nullable(),
  })
  .strict();

const sourcingChecklistRequirementEvidenceV4Schema = z
  .object({
    id: requirementIdSchema,
    status: z.enum(sourcingChecklistRequirementStatuses),
    closeness: z.number().min(0).max(1).nullable(),
    evidence: sourcingChecklistEvidenceDetailV4Schema,
    judgement: sourcingChecklistRequirementJudgementSchema.nullable(),
  })
  .strict();

const sourcingChecklistRequirementEvidenceV5Schema = z
  .object({
    id: requirementIdSchema,
    status: z.enum(sourcingChecklistRequirementStatuses),
    closeness: z.number().min(0).max(1).nullable(),
    evidence: sourcingChecklistEvidenceDetailSchema,
    judgement: sourcingChecklistRequirementJudgementSchema.nullable(),
  })
  .strict();

/** S6 (PRO-305): whether this evidence's judgement-kind requirements (if
 * any) have been resolved -- "none" when the version carries no judgement
 * criterion at all (byte-identical to the pre-S6 immediate-open path),
 * "complete" once the judge worker settled every one, "unavailable" for the
 * finalize-time "not fully scored" fallback. */
export const sourcingChecklistEvidenceJudgementStates = Object.freeze([
  "complete",
  "unavailable",
  "none",
] as const);
export type SourcingChecklistEvidenceJudgementState =
  (typeof sourcingChecklistEvidenceJudgementStates)[number];

function checklistEvidenceByteLimitCheck(
  evidence: unknown,
  context: z.RefinementCtx,
): void {
  const byteLength = new TextEncoder().encode(JSON.stringify(evidence)).length;
  if (byteLength > maximumEvidenceBytes) {
    context.addIssue({
      code: "custom",
      message: `Checklist evidence must be at most ${String(maximumEvidenceBytes)} bytes.`,
    });
  }
}

const sourcingChecklistEvidenceV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    closeness: z.number().min(0).max(1),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV1Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV1 = z.infer<
  typeof sourcingChecklistEvidenceV1Schema
>;

/** The S3 evidence envelope. Nothing in this codebase writes v2 evidence any
 * more (see `sourcingChecklistEvidenceV6Schema` below); kept only so the
 * reader union can still accept a historical row. */
export const sourcingChecklistEvidenceV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    closeness: z.number().min(0).max(1),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV2Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV2 = z.infer<
  typeof sourcingChecklistEvidenceV2Schema
>;

/** The S6 evidence envelope. Historical: nothing in this codebase writes v3
 * evidence any more, but rows staged or stored before PRO-308 still carry it,
 * so the reader union accepts it and the database repositories upgrade it. */
export const sourcingChecklistEvidenceV3Schema = z
  .object({
    schemaVersion: z.literal(3),
    closeness: z.number().min(0).max(1),
    judgement: z
      .object({ state: z.enum(sourcingChecklistEvidenceJudgementStates) })
      .strict(),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV3Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV3 = z.infer<
  typeof sourcingChecklistEvidenceV3Schema
>;

/** The PRO-308 evidence envelope. Historical: nothing in this codebase writes
 * v4 evidence any more, but rows staged or stored before PRO-316 still carry
 * it, so the reader union accepts it and the database repositories upgrade
 * it. */
export const sourcingChecklistEvidenceV4Schema = z
  .object({
    schemaVersion: z.literal(4),
    closeness: z.number().min(0).max(1),
    judgement: z
      .object({ state: z.enum(sourcingChecklistEvidenceJudgementStates) })
      .strict(),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV4Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV4 = z.infer<
  typeof sourcingChecklistEvidenceV4Schema
>;

/** The PRO-316 evidence envelope. Historical: nothing in this codebase writes
 * v5 evidence any more, but rows staged or stored before PRO-343 still carry
 * it, so the reader union accepts it and the database repositories upgrade
 * it. */
export const sourcingChecklistEvidenceV5Schema = z
  .object({
    schemaVersion: z.literal(5),
    closeness: z.number().min(0).max(1),
    judgement: z
      .object({ state: z.enum(sourcingChecklistEvidenceJudgementStates) })
      .strict(),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV5Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV5 = z.infer<
  typeof sourcingChecklistEvidenceV5Schema
>;

/**
 * Version of the code checklist evaluator (`evaluateSourcingChecklist` in
 * `@provena/application`) that produced a piece of evidence. Written as
 * `evaluatorVersion` into every fresh evidence envelope, so a stored decision
 * can be tied to the exact evaluator logic that scored it. Any change to the
 * evaluator that can change its output for the same inputs must bump this
 * constant. Version 3 added the `person_country` rule, which turns a
 * requirement that was unverified or absent into a pass or a fail. Version 4
 * counts `years_of_experience` from professional work, leaving out
 * internships, student jobs and time before graduation.
 */
export const sourcingChecklistEvaluatorVersion = 4 as const;

/** The PRO-343 evidence envelope, which the database read boundary also
 * produces from a stored v1 to v5 row. Fresh evidence is v7
 * (`sourcingChecklistEvidenceV7Schema`); this schema now only validates what
 * an older evaluator stored. `evaluatorVersion` is null only for a v1 to v5
 * row upgraded at the database read boundary, which was written before the
 * evaluator was versioned. */
export const sourcingChecklistEvidenceV6Schema = z
  .object({
    schemaVersion: z.literal(6),
    closeness: z.number().min(0).max(1),
    evaluatorVersion: z.number().int().positive().nullable(),
    judgement: z
      .object({ state: z.enum(sourcingChecklistEvidenceJudgementStates) })
      .strict(),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV5Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV6 = z.infer<
  typeof sourcingChecklistEvidenceV6Schema
>;

/** Where the candidate's profile came from. Crust-era rows predate the field
 * and stay v6 (which carries no provider). */
export const sourcingChecklistEvidenceProviders = Object.freeze([
  "crust",
  "exa",
  "import",
] as const);
export type SourcingChecklistEvidenceProvider =
  (typeof sourcingChecklistEvidenceProviders)[number];

const maximumEvidenceProfileSchemaVersion = 5;

/**
 * The current evidence envelope: v6 plus the `provider` the profile came from
 * and the `profileSchemaVersion` it was normalized to. Evaluator version 2
 * writes it for every provider, and `sourcingRunScoredRowSchema` accepts only
 * this shape; the `candidate_evaluations` check constraint requires
 * `evaluatorVersion` of at least 2 with it.
 */
export const sourcingChecklistEvidenceV7Schema = z
  .object({
    schemaVersion: z.literal(7),
    closeness: z.number().min(0).max(1),
    evaluatorVersion: z.number().int().positive().nullable(),
    provider: z.enum(sourcingChecklistEvidenceProviders),
    profileSchemaVersion: z
      .number()
      .int()
      .min(1)
      .max(maximumEvidenceProfileSchemaVersion),
    judgement: z
      .object({ state: z.enum(sourcingChecklistEvidenceJudgementStates) })
      .strict(),
    requirements: z
      .array(sourcingChecklistRequirementEvidenceV5Schema)
      .max(maximumChecklistRequirements),
  })
  .strict()
  .superRefine(checklistEvidenceByteLimitCheck);
export type SourcingChecklistEvidenceV7 = z.infer<
  typeof sourcingChecklistEvidenceV7Schema
>;

/** Evidence as every reader sees it: the stored v7 shape, or v6 for a row an
 * earlier evaluator wrote (the database read boundary upgrades v1 to v5 to
 * v6). Fresh evidence is `SourcingChecklistEvidenceV7`. */
export type SourcingChecklistEvidence =
  SourcingChecklistEvidenceV6 | SourcingChecklistEvidenceV7;

/**
 * Reader union: accepts a historical v1 to v5 row, a v6 row, or a v7 row,
 * discriminated by `schemaVersion`. Nothing in this codebase writes v1 to v5
 * evidence any more (see `sourcingChecklistEvidenceV6Schema` above);
 * `packages/database` is the one caller that may read an old row, and it
 * upgrades it to the v6 shape (new fields null, `judgement.state` "none" for
 * v1/v2, `evaluatorVersion` null) at that single boundary so every other
 * reader sees `SourcingChecklistEvidence` (v6) only.
 */
export const sourcingChecklistEvidenceSchema = z.discriminatedUnion(
  "schemaVersion",
  [
    sourcingChecklistEvidenceV1Schema,
    sourcingChecklistEvidenceV2Schema,
    sourcingChecklistEvidenceV3Schema,
    sourcingChecklistEvidenceV4Schema,
    sourcingChecklistEvidenceV5Schema,
    sourcingChecklistEvidenceV6Schema,
    sourcingChecklistEvidenceV7Schema,
  ],
);
export type SourcingChecklistEvidenceEither = z.infer<
  typeof sourcingChecklistEvidenceSchema
>;

// ---------------------------------------------------------------------------
// JSON Schema for OpenAI Structured Outputs (prompt v9's `spec` slot).
// ---------------------------------------------------------------------------

const ruleJsonSchemaDef = {
  $ref: "#/$defs/checklistRule",
} as const;

/**
 * A nullable array is written as `anyOf: [array, null]`, never as
 * `type: ["array", "null"]`: a live 2026-09-29 call showed OpenAI strict
 * Structured Outputs rejecting the two-member `type` form for these
 * properties inside the recursive rule definition (`400 invalid_json_schema`
 * for the chat envelope, `invalid_function_parameters` for the estimate
 * tool). Both forms accept exactly the same instances.
 *
 * The array branch carries `minItems: 1` because every place the zod schemas
 * take one of these arrays rejects an empty one (a filter or criterion that
 * uses `values`/`companyIds` needs at least one, and a predicate that does not
 * use them takes null), so the model is held to null rather than to `[]`. The
 * zod `superRefine` rules JSON Schema cannot express stay the application's to
 * enforce.
 */
const nullableCompanyIdsJsonSchema = {
  anyOf: [
    {
      items: { type: "integer" },
      maxItems: maximumSourcingSearchCompanyIds,
      minItems: 1,
      type: "array",
    },
    { type: "null" },
  ],
} as const;

const nullableFundingStagesJsonSchema = {
  anyOf: [
    {
      items: { enum: [...sourcingChecklistFundingStages], type: "string" },
      maxItems: sourcingChecklistFundingStages.length,
      minItems: 1,
      type: "array",
    },
    { type: "null" },
  ],
} as const;

const nullableValuesJsonSchema = {
  anyOf: [
    {
      items: { maxLength: 200, minLength: 1, type: "string" },
      maxItems: 25,
      minItems: 1,
      type: "array",
    },
    { type: "null" },
  ],
} as const;

/**
 * Hand-written strict JSON Schema mirroring `sourcingChecklistSpecSchema`,
 * following the legacy `sourcingSearchSpecJsonSchema`'s own conventions
 * (`additionalProperties: false` everywhere, every property required,
 * a nullable scalar expressed as a two-member `type` array and a nullable
 * array as `anyOf`, see `nullableValuesJsonSchema`). OpenAI Structured
 * Outputs supports `$ref` recursion for the rule tree.
 */
export const sourcingChecklistSpecJsonSchema = Object.freeze({
  $defs: {
    checklistFilter: {
      additionalProperties: false,
      properties: {
        companyIds: nullableCompanyIdsJsonSchema,
        field: {
          enum: [...sourcingChecklistPoolFieldKeys],
          type: "string",
        },
        max: { type: ["integer", "null"] },
        min: { type: ["integer", "null"] },
        mode: { enum: ["include", "exclude"], type: "string" },
        // S4 (PRO-304): the model may only ever claim `agent`, `assumed` or
        // `chosen` for a pool filter it authors -- `member` is reserved for a
        // human edit, and `derived` is never in this model-facing schema at
        // all: the model cannot write a derived filter, only
        // `deriveSafeNarrowing` (`@provena/application`) can.
        origin: { enum: ["agent", "assumed", "chosen"], type: "string" },
        radiusKm: { type: ["number", "null"] },
        values: nullableValuesJsonSchema,
      },
      required: [
        "field",
        "mode",
        "origin",
        "values",
        "companyIds",
        "min",
        "max",
        "radiusKm",
      ],
      type: "object",
    },
    checklistRankingCriterion: {
      additionalProperties: false,
      properties: {
        companyIds: nullableCompanyIdsJsonSchema,
        kind: { enum: ["signal", "judgement"], type: "string" },
        max: { type: ["integer", "null"] },
        min: { type: ["integer", "null"] },
        signal: {
          enum: [
            "company_set",
            "title_match",
            "promotion_velocity",
            "tenure_stability",
            "experience_fit",
            "school_set",
            "job_change_recency",
            "promoted_into_current_role",
            "named_company_experience",
            "employer_growth",
            "current_company_tenure_sweet_spot",
            null,
          ],
          type: ["string", "null"],
        },
        text: {
          maxLength: maximumJudgementTextLength,
          type: ["string", "null"],
        },
        values: nullableValuesJsonSchema,
        weight: { enum: ["high", "medium", "low"], type: "string" },
      },
      required: [
        "kind",
        "signal",
        "text",
        "weight",
        "values",
        "companyIds",
        "min",
        "max",
      ],
      type: "object",
    },
    checklistRule: {
      anyOf: [
        { $ref: "#/$defs/checklistRuleGroup" },
        { $ref: "#/$defs/checklistRulePredicate" },
      ],
    },
    checklistRuleGroup: {
      additionalProperties: false,
      properties: {
        kind: { const: "group", type: "string" },
        op: { enum: ["and", "or", "not"], type: "string" },
        rules: {
          items: ruleJsonSchemaDef,
          maxItems: 8,
          minItems: 1,
          type: "array",
        },
      },
      required: ["kind", "op", "rules"],
      type: "object",
    },
    checklistRulePredicate: {
      additionalProperties: false,
      properties: {
        kind: {
          enum: [
            "employer",
            "employer_definition",
            "role_tenure_months",
            "company_tenure_months",
            "promotion_count",
            "title_held",
            "school",
            "years_of_experience",
            "estimated_age",
            "years_since_graduation",
            "inferred_gender",
            "judgement",
          ],
          type: "string",
        },
        quantifier: {
          enum: ["any", "current", "past", null],
          type: ["string", "null"],
        },
        definitionId: {
          maxLength: maximumRequirementIdLength,
          type: ["string", "null"],
        },
        companyIds: nullableCompanyIdsJsonSchema,
        values: nullableValuesJsonSchema,
        scope: { enum: ["current", "any", null], type: ["string", "null"] },
        min: { type: ["integer", "null"] },
        max: { type: ["integer", "null"] },
        text: {
          maxLength: maximumJudgementTextLength,
          type: ["string", "null"],
        },
        minMonths: { type: ["integer", "null"] },
        value: {
          enum: [...sourcingChecklistInferredGenders, null],
          type: ["string", "null"],
        },
      },
      required: [
        "kind",
        "quantifier",
        "definitionId",
        "companyIds",
        "values",
        "scope",
        "min",
        "max",
        "text",
        "minMonths",
        "value",
      ],
      type: "object",
    },
    checklistDefinition: {
      additionalProperties: false,
      properties: {
        id: {
          maxLength: maximumRequirementIdLength,
          minLength: 1,
          type: "string",
        },
        name: {
          maxLength: maximumDefinitionNameLength,
          minLength: 1,
          type: "string",
        },
        kind: { const: "company_class", type: "string" },
        predicate: {
          additionalProperties: false,
          properties: {
            notAcquired: { type: "boolean" },
            notPublic: { type: "boolean" },
            foundedAfter: { type: ["integer", "null"] },
            minTotalRaisedUsd: { type: "integer" },
            minHeadcountGrowthPctPerYear: { type: "integer" },
            measured: { enum: ["while_there", "today"], type: "string" },
            fundingStages: nullableFundingStagesJsonSchema,
            minHeadcount: { type: ["integer", "null"] },
            maxHeadcount: { type: ["integer", "null"] },
            raisedWithinMonths: { type: ["integer", "null"] },
          },
          required: [
            "notAcquired",
            "notPublic",
            "foundedAfter",
            "minTotalRaisedUsd",
            "minHeadcountGrowthPctPerYear",
            "measured",
            "fundingStages",
            "minHeadcount",
            "maxHeadcount",
            "raisedWithinMonths",
          ],
          type: "object",
        },
      },
      required: ["id", "name", "kind", "predicate"],
      type: "object",
    },
    checklistRequirement: {
      additionalProperties: false,
      properties: {
        allowance: {
          additionalProperties: false,
          properties: {
            max: { type: ["integer", "null"] },
            min: { type: ["integer", "null"] },
          },
          required: ["min", "max"],
          type: "object",
        },
        id: {
          maxLength: maximumRequirementIdLength,
          minLength: 1,
          type: "string",
        },
        label: {
          maxLength: maximumRequirementLabelLength,
          minLength: 1,
          type: "string",
        },
        origin: {
          enum: ["agent", "assumed", "chosen", "member"],
          type: "string",
        },
        rule: ruleJsonSchemaDef,
      },
      required: ["id", "label", "rule", "allowance", "origin"],
      type: "object",
    },
  },
  additionalProperties: false,
  properties: {
    definitions: {
      items: { $ref: "#/$defs/checklistDefinition" },
      maxItems: maximumDefinitions,
      type: "array",
    },
    filters: {
      items: { $ref: "#/$defs/checklistFilter" },
      maxItems: maximumChecklistFilters,
      minItems: 1,
      type: "array",
    },
    kind: { const: "checklist", type: "string" },
    notes: {
      additionalProperties: false,
      properties: {
        answers: {
          items: {
            maxLength: maximumNotesLength,
            minLength: 1,
            type: "string",
          },
          maxItems: maximumNotesCount,
          type: "array",
        },
        assumptions: {
          items: {
            maxLength: maximumNotesLength,
            minLength: 1,
            type: "string",
          },
          maxItems: maximumNotesCount,
          type: "array",
        },
      },
      required: ["assumptions", "answers"],
      type: "object",
    },
    ranking: {
      items: { $ref: "#/$defs/checklistRankingCriterion" },
      maxItems: maximumChecklistRankingCriteria,
      type: "array",
    },
    requirements: {
      items: { $ref: "#/$defs/checklistRequirement" },
      maxItems: maximumChecklistRequirements,
      type: "array",
    },
    schemaVersion: { const: 1, type: "integer" },
    sort: {
      enum: [...sourcingSearchSorts],
      type: "string",
    },
  },
  required: [
    "kind",
    "schemaVersion",
    "filters",
    "ranking",
    "sort",
    "requirements",
    "definitions",
    "notes",
  ],
  type: "object",
} as const);

const nullableProviderCompanyIdsJsonSchema = {
  anyOf: [
    {
      items: {
        maxLength: sourcingProviderCompanyIdMaximumLength,
        minLength: 1,
        type: "string",
      },
      maxItems: maximumSourcingSearchCompanyIds,
      minItems: 1,
      type: "array",
    },
    { type: "null" },
  ],
} as const;

/**
 * Hand-written strict JSON Schema mirroring `sourcingChecklistSpecV2Schema`,
 * with the same conventions as `sourcingChecklistSpecJsonSchema` (which it
 * leaves untouched): `additionalProperties: false` everywhere, every property
 * required, a nullable scalar as a `type` array and a nullable array as
 * `anyOf`. The rule tree, requirement and group definitions are shared with
 * v1 because they never mention a company id; the predicate, ranking
 * criterion and definition are v2's own.
 */
export const sourcingChecklistSpecV2JsonSchema = Object.freeze({
  $defs: {
    checklistRankingCriterion: {
      additionalProperties: false,
      properties: {
        companyIds: nullableProviderCompanyIdsJsonSchema,
        kind: { enum: ["signal", "judgement"], type: "string" },
        max: { type: ["integer", "null"] },
        min: { type: ["integer", "null"] },
        signal: {
          enum: [...sourcingChecklistV2Signals, null],
          type: ["string", "null"],
        },
        text: {
          maxLength: maximumJudgementTextLength,
          type: ["string", "null"],
        },
        values: nullableValuesJsonSchema,
        weight: { enum: ["high", "medium", "low"], type: "string" },
      },
      required: [
        "kind",
        "signal",
        "text",
        "weight",
        "values",
        "companyIds",
        "min",
        "max",
      ],
      type: "object",
    },
    checklistRule: sourcingChecklistSpecJsonSchema.$defs.checklistRule,
    checklistRuleGroup:
      sourcingChecklistSpecJsonSchema.$defs.checklistRuleGroup,
    checklistRulePredicate: {
      ...sourcingChecklistSpecJsonSchema.$defs.checklistRulePredicate,
      properties: {
        ...sourcingChecklistSpecJsonSchema.$defs.checklistRulePredicate
          .properties,
        companyIds: nullableProviderCompanyIdsJsonSchema,
      },
    },
    checklistDefinition: {
      additionalProperties: false,
      properties: {
        id: {
          maxLength: maximumRequirementIdLength,
          minLength: 1,
          type: "string",
        },
        name: {
          maxLength: maximumDefinitionNameLength,
          minLength: 1,
          type: "string",
        },
        kind: { const: "company_class", type: "string" },
        predicate: {
          additionalProperties: false,
          properties: {
            foundedAfter: { type: ["integer", "null"] },
            minTotalRaisedUsd: { type: "integer" },
            fundingStages: {
              ...nullableFundingStagesJsonSchema,
              description:
                "The stage of the company's latest funding round; null places no condition.",
            },
            minHeadcount: { type: ["integer", "null"] },
            maxHeadcount: { type: ["integer", "null"] },
            raisedWithinMonths: { type: ["integer", "null"] },
          },
          required: [
            "foundedAfter",
            "minTotalRaisedUsd",
            "fundingStages",
            "minHeadcount",
            "maxHeadcount",
            "raisedWithinMonths",
          ],
          type: "object",
        },
      },
      required: ["id", "name", "kind", "predicate"],
      type: "object",
    },
    checklistRequirement:
      sourcingChecklistSpecJsonSchema.$defs.checklistRequirement,
    queryPlan: {
      additionalProperties: false,
      properties: {
        schemaVersion: { const: 1, type: "integer" },
        variants: {
          items: {
            additionalProperties: false,
            properties: {
              numResults: {
                maximum: sourcingQueryPlanMaximumResultsPerVariant,
                minimum: 1,
                type: "integer",
              },
              query: {
                maxLength: sourcingQueryPlanMaximumQueryLength,
                minLength: 1,
                type: "string",
              },
            },
            required: ["query", "numResults"],
            type: "object",
          },
          maxItems: sourcingQueryPlanMaximumVariants,
          minItems: 1,
          type: "array",
        },
      },
      required: ["schemaVersion", "variants"],
      type: "object",
    },
  },
  additionalProperties: false,
  properties: {
    definitions: {
      items: { $ref: "#/$defs/checklistDefinition" },
      maxItems: maximumDefinitions,
      type: "array",
    },
    kind: { const: "checklist", type: "string" },
    notes: sourcingChecklistSpecJsonSchema.properties.notes,
    queryPlan: { $ref: "#/$defs/queryPlan" },
    ranking: {
      items: { $ref: "#/$defs/checklistRankingCriterion" },
      maxItems: maximumChecklistRankingCriteria,
      type: "array",
    },
    requirements: {
      items: { $ref: "#/$defs/checklistRequirement" },
      maxItems: maximumChecklistRequirements,
      type: "array",
    },
    schemaVersion: { const: 2, type: "integer" },
  },
  required: [
    "kind",
    "schemaVersion",
    "queryPlan",
    "ranking",
    "requirements",
    "definitions",
    "notes",
  ],
  type: "object",
} as const);

// Re-exported so `sourcing-checklist.ts` alone answers "what filter/criterion
// shapes can a checklist carry", without every caller needing a second import
// from `sourcing-search-spec.ts` for the same underlying schema.
export type { SourcingSearchCriterion, SourcingSearchFilter };
