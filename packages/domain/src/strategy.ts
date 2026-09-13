import type { RoleLifecycleStatus } from "./role-dashboard.ts";

export const strategyContentSchemaVersion = 2 as const;
export const strategyFiltersSchemaVersion = 1 as const;
export const strategyFiltersSchemaVersionV2 = 2 as const;
export const strategyFiltersSchemaVersionV3 = 3 as const;
export const strategyCriteriaSchemaVersion = 1 as const;
export const strategyGroundingSchemaVersion = 1 as const;
export const strategyProposalSchemaVersion = 1 as const;
export const strategyDirectEditSchemaVersion = 1 as const;

export const strategyDirectEditKinds = Object.freeze([
  "filters",
  "criteria",
  "hard_exclusion_bundle",
] as const);

export const strategyDirectEditReasonSourceKey =
  "strategy_direct_edit_reason" as const;
export const strategyExpansionReasonSourceKey =
  "strategy_expansion_confirmation_reason" as const;

export const strategyAgentInputMaximumUtf8Bytes = 900_000 as const;
export const strategyAgentInputMaximumCodePoints = 250_000 as const;
export const strategyAgentInputMaximumMessageCount = 1_000 as const;
export const strategyAgentInputMaximumStrategyVersionCount = 1_000 as const;
export const strategyAgentMemberMessageMaximumCodePoints = 500 as const;
export const strategyAgentAssistantMessageMaximumCodePoints = 4_000 as const;
export const strategyAgentMemberMessageSourceKey =
  "strategy_agent_member_message" as const;

export const strategyContentBlocks = Object.freeze([
  "filters",
  "criteria",
] as const);

export type StrategyContentBlock = (typeof strategyContentBlocks)[number];
export type FilterKey = string;
export type CriterionKey = string;

export const strategyTextFields = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "headline",
  "profile_summary",
  "current_role_description",
  "skill",
] as const);

export type StrategyTextFieldV1 = (typeof strategyTextFields)[number];

export const strategySetFields = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "current_company_name",
  "past_company_name",
  "any_company_name",
  "current_company_domain",
  "past_company_domain",
  "any_company_domain",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "current_company_type",
  "person_country",
  "person_region",
  "person_city",
] as const);

export type StrategySetFieldV1 = (typeof strategySetFields)[number];

export const strategyEmploymentFields = Object.freeze([
  "current_title",
  "past_title",
  "any_title",
  "current_company_name",
  "past_company_name",
  "any_company_name",
  "current_company_domain",
  "past_company_domain",
  "any_company_domain",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "current_company_type",
  "current_company_headcount",
  "current_role_tenure",
  "current_role_is_primary",
] as const);

export type StrategyEmploymentFieldV1 =
  (typeof strategyEmploymentFields)[number];
export const strategyEmploymentFieldsV2 = Object.freeze([
  ...strategyEmploymentFields,
  "current_role_description",
] as const);

export type StrategyEmploymentFieldV2 =
  (typeof strategyEmploymentFieldsV2)[number];
export type StrategyEmploymentScopeV1 = "any" | "current" | "past";
export type StrategyEmploymentScopeV2 = StrategyEmploymentScopeV1;

export type StrategyTextFilterLeafV1 = Readonly<{
  field: StrategyTextFieldV1;
  id: FilterKey;
  kind: "text";
  match: "all_words" | "phrase";
  polarity: "exclude" | "include";
  value: string;
}>;

export type StrategySetFilterLeafV1 = Readonly<{
  field: StrategySetFieldV1;
  id: FilterKey;
  kind: "set";
  polarity: "exclude" | "include";
  values: readonly string[];
}>;

export type StrategyIntegerBoundFilterLeafV1 = Readonly<{
  comparison: "gt" | "gte" | "lt" | "lte";
  field: "current_company_headcount";
  id: FilterKey;
  kind: "integer_bound";
  value: number;
}>;

export type StrategyTenureFilterLeafV1 = Readonly<{
  comparison: "gt" | "gte" | "lt" | "lte";
  field: "current_role_tenure";
  id: FilterKey;
  kind: "tenure_months";
  months: number;
}>;

export type StrategyRadiusFilterLeafV1 = Readonly<{
  center:
    | Readonly<{ kind: "coordinates"; latitude: number; longitude: number }>
    | Readonly<{ kind: "label"; value: string }>;
  field: "person_location";
  id: FilterKey;
  kind: "radius";
  radiusKm: number;
  relation: "outside" | "within";
}>;

export type StrategyBooleanFilterLeafV1 = Readonly<{
  field: "current_role_is_primary";
  id: FilterKey;
  kind: "boolean";
  value: true;
}>;

export type StrategyFilterLeafV1 =
  | StrategyBooleanFilterLeafV1
  | StrategyIntegerBoundFilterLeafV1
  | StrategyRadiusFilterLeafV1
  | StrategySetFilterLeafV1
  | StrategyTenureFilterLeafV1
  | StrategyTextFilterLeafV1;

type EmploymentTextFieldV1 = Extract<
  StrategyTextFieldV1,
  "any_title" | "current_title" | "past_title"
>;
type EmploymentSetFieldV1 = Extract<
  StrategySetFieldV1,
  StrategyEmploymentFieldV1
>;

export type StrategyEmploymentFilterLeafV1 =
  | (Omit<StrategyTextFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentTextFieldV1 }>)
  | (Omit<StrategySetFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentSetFieldV1 }>)
  | StrategyBooleanFilterLeafV1
  | StrategyIntegerBoundFilterLeafV1
  | StrategyTenureFilterLeafV1;

export type StrategyEmploymentPredicateGroupV1 = Readonly<{
  children: readonly (
    StrategyEmploymentFilterLeafV1 | StrategyEmploymentPredicateGroupV1
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentGroupV1 = Readonly<{
  id: FilterKey;
  kind: "same_employment";
  predicate: StrategyEmploymentPredicateGroupV1;
  scope: StrategyEmploymentScopeV1;
}>;

export type StrategyBooleanGroupV1 = Readonly<{
  children: readonly (
    | StrategyBooleanGroupV1
    | StrategyFilterLeafV1
    | StrategySameEmploymentGroupV1
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentHardConstraintV1 = Readonly<{
  hardLeafIds: readonly FilterKey[];
  id: FilterKey;
  kind: "same_employment_hard";
  predicate: StrategyEmploymentPredicateGroupV1;
  scope: StrategyEmploymentScopeV1;
}>;

export type StrategyHardConstraintV1 =
  StrategyFilterLeafV1 | StrategySameEmploymentHardConstraintV1;

export type StrategyFiltersV1 = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV1[];
  root: StrategyBooleanGroupV1;
  schemaVersion: 1;
}>;

export type StrategyFilterLeafV2 = StrategyFilterLeafV1;

type EmploymentTextFieldV2 = Extract<
  StrategyTextFieldV1,
  "any_title" | "current_role_description" | "current_title" | "past_title"
>;
type EmploymentSetFieldV2 = Extract<
  StrategySetFieldV1,
  StrategyEmploymentFieldV2
>;

export type StrategyEmploymentFilterLeafV2 =
  | (Omit<StrategyTextFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentTextFieldV2 }>)
  | (Omit<StrategySetFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentSetFieldV2 }>)
  | StrategyBooleanFilterLeafV1
  | StrategyIntegerBoundFilterLeafV1
  | StrategyTenureFilterLeafV1;

export type StrategyEmploymentPredicateGroupV2 = Readonly<{
  children: readonly (
    StrategyEmploymentFilterLeafV2 | StrategyEmploymentPredicateGroupV2
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentGroupV2 = Readonly<{
  id: FilterKey;
  kind: "same_employment";
  predicate: StrategyEmploymentPredicateGroupV2;
  scope: StrategyEmploymentScopeV2;
}>;

export type StrategyBooleanGroupV2 = Readonly<{
  children: readonly (
    | StrategyBooleanGroupV2
    | StrategyFilterLeafV2
    | StrategySameEmploymentGroupV2
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentHardConstraintV2 = Readonly<{
  hardLeafIds: readonly FilterKey[];
  id: FilterKey;
  kind: "same_employment_hard";
  predicate: StrategyEmploymentPredicateGroupV2;
  scope: StrategyEmploymentScopeV2;
}>;

export type StrategyHardConstraintV2 =
  StrategyFilterLeafV2 | StrategySameEmploymentHardConstraintV2;

export type StrategyFiltersV2 = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV2[];
  root: StrategyBooleanGroupV2;
  schemaVersion: 2;
}>;

export const strategyTextFieldsV3 = Object.freeze([
  ...strategyTextFields,
  "education_field_of_study",
] as const);

export type StrategyTextFieldV3 = (typeof strategyTextFieldsV3)[number];

/** Closed-vocabulary employment and company facts; every leaf is positive. */
export const strategyEnumSetFieldsV3 = Object.freeze([
  "current_seniority",
  "past_seniority",
  "any_seniority",
  "current_function",
  "past_function",
  "any_function",
  "current_company_status",
] as const);

export type StrategyEnumSetFieldV3 = (typeof strategyEnumSetFieldsV3)[number];

export const strategyIntegerBoundFieldsV3 = Object.freeze([
  "current_company_headcount",
  "past_company_headcount",
  "years_of_experience",
  "current_company_tenure_years",
] as const);

export type StrategyIntegerBoundFieldV3 =
  (typeof strategyIntegerBoundFieldsV3)[number];

export const strategyRecencyFieldsV3 = Object.freeze([
  "past_role_ended_within",
  "profile_updated_within",
] as const);

export type StrategyRecencyFieldV3 = (typeof strategyRecencyFieldsV3)[number];

export const strategyBooleanFieldsV3 = Object.freeze([
  "current_role_is_primary",
  "recently_changed_jobs",
  "open_to_work",
  "no_current_employment",
] as const);

export type StrategyBooleanFieldV3 = (typeof strategyBooleanFieldsV3)[number];

export const strategyEmploymentFieldsV3 = Object.freeze([
  ...strategyEmploymentFieldsV2,
  "current_seniority",
  "past_seniority",
  "any_seniority",
  "current_function",
  "past_function",
  "any_function",
  "current_company_status",
  "past_company_headcount",
  "current_company_tenure_years",
  "past_role_ended_within",
] as const);

export type StrategyEmploymentFieldV3 =
  (typeof strategyEmploymentFieldsV3)[number];
export type StrategyEmploymentScopeV3 = StrategyEmploymentScopeV1;

/**
 * Seniority labels the Crust account returned through Person Search
 * autocomplete on 2026-09-11. A bare "Manager" query returns only the two
 * manager levels, so a label outside this list is rejected rather than guessed.
 */
export const strategySeniorityVocabularyV3 = Object.freeze([
  "CXO",
  "Director",
  "Entry Level",
  "Entry Level Manager",
  "Experienced Manager",
  "In Training",
  "Owner / Partner",
  "Senior",
  "Strategic",
  "Vice President",
] as const);

/**
 * Job-function labels the Crust account returned through autocomplete on
 * 2026-09-11. Exact queries for the other published categories returned no
 * suggestion, so they stay unexecutable until the account proves them.
 */
export const strategyFunctionVocabularyV3 = Object.freeze([
  "Arts and Design",
  "Consulting",
  "Customer Success and Support",
  "Engineering",
  "Finance",
  "Human Resources",
  "Legal",
  "Marketing",
  "Operations",
  "Product Management",
  "Research",
  "Sales",
] as const);

export const strategyCompanyStatusVocabularyV3 = Object.freeze([
  "active",
  "deleted",
] as const);

export const strategyEnumSetMaximumValuesV3 = 12 as const;

/** Exact canonical vocabulary each closed-vocabulary field accepts. */
export function strategyEnumSetVocabularyV3(
  field: StrategyEnumSetFieldV3,
): readonly string[] {
  if (field === "current_company_status") {
    return strategyCompanyStatusVocabularyV3;
  }
  return field.endsWith("_seniority")
    ? strategySeniorityVocabularyV3
    : strategyFunctionVocabularyV3;
}

export type StrategyTextFilterLeafV3 = Readonly<{
  field: StrategyTextFieldV3;
  id: FilterKey;
  kind: "text";
  match: "all_words" | "phrase";
  polarity: "exclude" | "include";
  value: string;
}>;

export type StrategyEnumSetFilterLeafV3 = Readonly<{
  field: StrategyEnumSetFieldV3;
  id: FilterKey;
  kind: "enum_set";
  values: readonly string[];
}>;

export type StrategyIntegerBoundFilterLeafV3 = Readonly<{
  comparison: "gt" | "gte" | "lt" | "lte";
  field: StrategyIntegerBoundFieldV3;
  id: FilterKey;
  kind: "integer_bound";
  value: number;
}>;

export type StrategyRecencyFilterLeafV3 = Readonly<{
  field: StrategyRecencyFieldV3;
  id: FilterKey;
  kind: "recency_months";
  months: number;
}>;

export type StrategyBooleanFilterLeafV3 = Readonly<{
  field: StrategyBooleanFieldV3;
  id: FilterKey;
  kind: "boolean";
  value: true;
}>;

export type StrategyFilterLeafV3 =
  | StrategyBooleanFilterLeafV3
  | StrategyEnumSetFilterLeafV3
  | StrategyIntegerBoundFilterLeafV3
  | StrategyRadiusFilterLeafV1
  | StrategyRecencyFilterLeafV3
  | StrategySetFilterLeafV1
  | StrategyTenureFilterLeafV1
  | StrategyTextFilterLeafV3;

type EmploymentTextFieldV3 = EmploymentTextFieldV2;
type EmploymentIntegerBoundFieldV3 = Extract<
  StrategyIntegerBoundFieldV3,
  StrategyEmploymentFieldV3
>;

export type StrategyEmploymentFilterLeafV3 =
  | (Omit<StrategyTextFilterLeafV3, "field"> &
      Readonly<{ field: EmploymentTextFieldV3 }>)
  | (Omit<StrategySetFilterLeafV1, "field"> &
      Readonly<{ field: EmploymentSetFieldV2 }>)
  | (Omit<StrategyIntegerBoundFilterLeafV3, "field"> &
      Readonly<{ field: EmploymentIntegerBoundFieldV3 }>)
  | (Omit<StrategyRecencyFilterLeafV3, "field"> &
      Readonly<{ field: "past_role_ended_within" }>)
  | (Omit<StrategyBooleanFilterLeafV3, "field"> &
      Readonly<{ field: "current_role_is_primary" }>)
  | StrategyEnumSetFilterLeafV3
  | StrategyTenureFilterLeafV1;

export type StrategyEmploymentPredicateGroupV3 = Readonly<{
  children: readonly (
    StrategyEmploymentFilterLeafV3 | StrategyEmploymentPredicateGroupV3
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentGroupV3 = Readonly<{
  id: FilterKey;
  kind: "same_employment";
  predicate: StrategyEmploymentPredicateGroupV3;
  scope: StrategyEmploymentScopeV3;
}>;

export type StrategyBooleanGroupV3 = Readonly<{
  children: readonly (
    | StrategyBooleanGroupV3
    | StrategyFilterLeafV3
    | StrategySameEmploymentGroupV3
  )[];
  id: FilterKey;
  kind: "all" | "any";
}>;

export type StrategySameEmploymentHardConstraintV3 = Readonly<{
  hardLeafIds: readonly FilterKey[];
  id: FilterKey;
  kind: "same_employment_hard";
  predicate: StrategyEmploymentPredicateGroupV3;
  scope: StrategyEmploymentScopeV3;
}>;

export type StrategyHardConstraintV3 =
  StrategyFilterLeafV3 | StrategySameEmploymentHardConstraintV3;

/**
 * Named retrieval routes. Each route retrieves one direct child of an `any`
 * root under every hard constraint and receives its own share of the batch.
 * A filtered route reads that pool in a reviewed order; a ranked route lets
 * the provider rank the same exact pool by relevance to a grounded query.
 * `kind` is the extension point for later retrieval kinds.
 */
export const strategyRouteKindsV3 = Object.freeze([
  "filtered",
  "ranked",
  "company_cohort",
] as const);
export type StrategyRouteKindV3 = (typeof strategyRouteKindsV3)[number];

/**
 * A company-first route resolves a bounded company cohort before its person
 * Search. The query is provider-neutral: names and domains the Company Brain
 * grounds, plus company-level bounds. Provider company identifiers are
 * resolved per Run and never enter Strategy content.
 */
export const strategyCompanyCohortEmploymentsV3 = Object.freeze([
  "current",
  "recently_left",
] as const);
export type StrategyCompanyCohortEmploymentV3 =
  (typeof strategyCompanyCohortEmploymentsV3)[number];
export const strategyCompanyCohortGrowthWindowsV3 = Object.freeze([
  "3m",
  "6m",
  "12m",
] as const);
export type StrategyCompanyCohortGrowthWindowV3 =
  (typeof strategyCompanyCohortGrowthWindowsV3)[number];
export const strategyCompanyCohortAcquisitionStatusesV3 = Object.freeze([
  "acquired",
] as const);
export type StrategyCompanyCohortAcquisitionStatusV3 =
  (typeof strategyCompanyCohortAcquisitionStatusesV3)[number];
export const strategyCompanyCohortLimitMaximumV3 = 50 as const;
export const strategyCompanyCohortNameMaximumCountV3 = 10 as const;
export const strategyCompanyCohortNameMaximumCodePointsV3 = 120 as const;
export const strategyCompanyCohortIndustryMaximumCountV3 = 5 as const;
export const strategyCompanyCohortIndustryMaximumCodePointsV3 = 80 as const;
export const strategyCompanyCohortLeftWithinMonthsMaximumV3 = 24 as const;
export const strategyCompanyCohortFundraiseMonthsMaximumV3 = 240 as const;
export const strategyCompanyCohortHeadcountMaximumV3 = 10_000_000 as const;

export type StrategyCompanyCohortQueryV3 = Readonly<{
  acquisitionStatus: StrategyCompanyCohortAcquisitionStatusV3 | null;
  companyDomains: readonly string[];
  companyLimit: number;
  companyNames: readonly string[];
  headcountGrowth: Readonly<{
    comparison: "gte" | "lte";
    percent: number;
    window: StrategyCompanyCohortGrowthWindowV3;
  }> | null;
  headcountTotal: Readonly<{
    maximum: number | null;
    minimum: number | null;
  }> | null;
  industries: readonly string[];
  lastFundraiseBeforeMonths: number | null;
}>;

export const strategyRouteSortsV3 = Object.freeze([
  "provider_id",
  "recently_changed_jobs",
  "profile_updated",
  "role_started",
  "company_tenure",
] as const);
export type StrategyRouteSortV3 = (typeof strategyRouteSortsV3)[number];

/** Content without routes retrieves its whole root as one route in this order. */
export const strategyRouteDefaultSortV3 = "profile_updated" as const;
export const strategyRouteMaximumCountV3 = 4 as const;
export const strategyRouteMinimumSharePercentV3 = 10 as const;
export const strategyRouteIntentMaximumCodePointsV3 = 80 as const;
/**
 * A ranked query is one plain phrase of ASCII words: no operator, quote or
 * grouping syntax, so the provider's plain query syntax reads it literally and
 * the database validator applies the same rule byte for byte.
 */
export const strategyRankedRouteQueryMaximumCodePointsV3 = 200 as const;
export const strategyRankedRouteQueryWordLimitsV3 = Object.freeze({
  maximum: 24,
  minimum: 2,
} as const);

export type StrategyFilteredRouteV3 = Readonly<{
  childId: FilterKey;
  intent: string;
  kind: "filtered";
  share: number;
  sort: StrategyRouteSortV3;
}>;

export type StrategyRankedRouteV3 = Readonly<{
  childId: FilterKey;
  intent: string;
  kind: "ranked";
  query: string;
  share: number;
}>;

export type StrategyCompanyCohortRouteV3 = Readonly<{
  childId: FilterKey;
  companyQuery: StrategyCompanyCohortQueryV3;
  /** People currently at a cohort company, or who left one recently. */
  employment: StrategyCompanyCohortEmploymentV3;
  intent: string;
  kind: "company_cohort";
  /** Months since the cohort employment ended; null for current employment. */
  leftWithinMonths: number | null;
  share: number;
  sort: StrategyRouteSortV3;
}>;

export type StrategyRouteV3 =
  | StrategyFilteredRouteV3
  | StrategyRankedRouteV3
  | StrategyCompanyCohortRouteV3;

export type StrategyFiltersV3 = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV3[];
  root: StrategyBooleanGroupV3;
  /** Absent means one implicit route over the whole root. */
  routes?: readonly StrategyRouteV3[];
  schemaVersion: 3;
}>;

/**
 * The effective retrieval plan of Filters V3. `childId` and `intent` are null
 * only for the implicit whole-root route of content without named routes,
 * which is always filtered.
 */
export type StrategyRetrievalRouteV3 =
  | Readonly<{
      childId: FilterKey | null;
      intent: string | null;
      kind: "filtered";
      ordinal: number;
      share: number;
      sort: StrategyRouteSortV3;
    }>
  | Readonly<{
      childId: FilterKey;
      intent: string;
      kind: "ranked";
      ordinal: number;
      query: string;
      share: number;
    }>
  | (StrategyCompanyCohortRouteV3 & Readonly<{ ordinal: number }>);

export type StrategyCriterionEffectV1 = "hard_exclude" | "penalty" | "positive";
export type StrategyCriterionMagnitudeV1 = 1 | 2 | 3;
export type StrategyCriterionWeightLabelV1 =
  "heavy" | "high" | "low" | "medium";

export type StrategyCriterionV1 = Readonly<{
  description: string;
  effect: StrategyCriterionEffectV1;
  hardConstraintFilterIds: readonly FilterKey[];
  id: CriterionKey;
  label: string;
  magnitude: StrategyCriterionMagnitudeV1 | null;
  ordinal: number;
  weightLabel: StrategyCriterionWeightLabelV1 | null;
}>;

export type StrategyCriteriaV1 = Readonly<{
  items: readonly StrategyCriterionV1[];
  schemaVersion: 1;
}>;

export type StrategyContentV1 = Readonly<{
  criteria: StrategyCriteriaV1;
  filters: StrategyFiltersV1;
}>;

export type StrategyContentV2 = Readonly<{
  criteria: StrategyCriteriaV1;
  filters: StrategyFiltersV2;
}>;

export type StrategyContentV3 = Readonly<{
  criteria: StrategyCriteriaV1;
  filters: StrategyFiltersV3;
}>;

export type StrategyDirectEditV1 =
  | Readonly<{
      changeKind: "filters";
      filters: StrategyFiltersV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "criteria";
      criteria: StrategyCriteriaV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "hard_exclusion_bundle";
      criteria: StrategyCriteriaV1;
      filters: StrategyFiltersV1;
      schemaVersion: 1;
    }>;

/** The edit envelope stays at V1; only its nested Filters contract advances. */
export type StrategyDirectEditV2 =
  | Readonly<{
      changeKind: "filters";
      filters: StrategyFiltersV2;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "criteria";
      criteria: StrategyCriteriaV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "hard_exclusion_bundle";
      criteria: StrategyCriteriaV1;
      filters: StrategyFiltersV2;
      schemaVersion: 1;
    }>;

/** The edit envelope stays at V1; only its nested Filters contract advances. */
export type StrategyDirectEditV3 =
  | Readonly<{
      changeKind: "filters";
      filters: StrategyFiltersV3;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "criteria";
      criteria: StrategyCriteriaV1;
      schemaVersion: 1;
    }>
  | Readonly<{
      changeKind: "hard_exclusion_bundle";
      criteria: StrategyCriteriaV1;
      filters: StrategyFiltersV3;
      schemaVersion: 1;
    }>;

export type StrategyContentSourceKindV1 =
  "company_brain_item" | "human_reason" | "member_message" | "role_brain_item";

export type StrategyGroundingSourceV1 = Readonly<{
  contentChecksum: string;
  sourceKey: string;
  sourceKind: StrategyContentSourceKindV1;
}>;

export type StrategyGroundingEntryV1 = Readonly<{
  block: StrategyContentBlock;
  itemKey: FilterKey | CriterionKey;
  sources: readonly StrategyGroundingSourceV1[];
}>;

export type StrategyGroundingManifestV1 = Readonly<{
  entries: readonly StrategyGroundingEntryV1[];
  schemaVersion: 1;
}>;

export type StrategyCreationChannel =
  | "agent_confirmed"
  | "brain_generation"
  | "compatibility_review"
  | "direct_edit"
  | "expansion_confirmed"
  | "feedback_confirmed";

export type StrategyValidationErrorCode =
  | "strategy_agent_history_invalid"
  | "strategy_content_invalid"
  | "strategy_criteria_invalid"
  | "strategy_depth_exceeded"
  | "strategy_direct_edit_invalid"
  | "strategy_duplicate_key"
  | "strategy_employment_correlation_required"
  | "strategy_employment_scope_mismatch"
  | "strategy_filter_conflict"
  | "strategy_filter_invalid"
  | "strategy_filters_invalid"
  | "strategy_grounding_invalid"
  | "strategy_group_invalid"
  | "strategy_hard_constraint_invalid"
  | "strategy_hard_leaf_partition_invalid"
  | "strategy_hard_leaf_reference_invalid"
  | "strategy_positive_criterion_required"
  | "strategy_proposal_invalid"
  | "strategy_reason_invalid"
  | "strategy_route_invalid";

export type StrategyValidationResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{
      error: Readonly<{
        code: StrategyValidationErrorCode;
        kind: "validation";
        path: string;
      }>;
      ok: false;
    }>;

const filterKeyPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const disallowedTextPattern = /[\p{Cc}\p{Cs}]/u;
const executableTextPattern =
  /(?:\(\.\)|\[\.\]|\(!\)|=>|=<|\||\b[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+\b)/u;
/**
 * The field vocabulary one Filters schema version admits. Every structural
 * rule is shared; a later version only widens which leaves may appear.
 */
type StrategyFilterVocabulary = Readonly<{
  booleanFields: ReadonlySet<string>;
  employmentFields: ReadonlySet<string>;
  enumSetFields: ReadonlySet<string>;
  integerBoundFields: ReadonlySet<string>;
  recencyFields: ReadonlySet<string>;
  schemaVersion: 1 | 3;
  setFields: ReadonlySet<string>;
  textFields: ReadonlySet<string>;
}>;

const strategyFilterVocabularyV1: StrategyFilterVocabulary = Object.freeze({
  booleanFields: new Set<string>(["current_role_is_primary"]),
  employmentFields: new Set<string>(strategyEmploymentFields),
  enumSetFields: new Set<string>(),
  integerBoundFields: new Set<string>(["current_company_headcount"]),
  recencyFields: new Set<string>(),
  schemaVersion: 1,
  setFields: new Set<string>(strategySetFields),
  textFields: new Set<string>(strategyTextFields),
});

const strategyFilterVocabularyV3: StrategyFilterVocabulary = Object.freeze({
  booleanFields: new Set<string>(strategyBooleanFieldsV3),
  employmentFields: new Set<string>(strategyEmploymentFieldsV3),
  enumSetFields: new Set<string>(strategyEnumSetFieldsV3),
  integerBoundFields: new Set<string>(strategyIntegerBoundFieldsV3),
  recencyFields: new Set<string>(strategyRecencyFieldsV3),
  schemaVersion: 3,
  setFields: new Set<string>(strategySetFields),
  textFields: new Set<string>(strategyTextFieldsV3),
});

const comparisonSet: ReadonlySet<string> = new Set(["gt", "gte", "lt", "lte"]);
const scopeSet: ReadonlySet<string> = new Set(["any", "current", "past"]);
const contentBlockSet: ReadonlySet<string> = new Set(strategyContentBlocks);
const contentSourceKindSet: ReadonlySet<string> = new Set([
  "company_brain_item",
  "human_reason",
  "member_message",
  "role_brain_item",
]);

function valid<T>(value: T): StrategyValidationResult<T> {
  return Object.freeze({ ok: true as const, value });
}

function invalid<T>(
  code: StrategyValidationErrorCode,
  path: string,
): StrategyValidationResult<T> {
  return Object.freeze({
    error: Object.freeze({ code, kind: "validation" as const, path }),
    ok: false as const,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

function codePointLength(value: string): number {
  return [...value].length;
}

function normalizeBoundedText(
  value: unknown,
  maximumCodePoints: number,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFC").trim();
  const length = codePointLength(normalized);
  return length >= 1 &&
    length <= maximumCodePoints &&
    !disallowedTextPattern.test(normalized)
    ? normalized
    : null;
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const length = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    const difference = leftBytes[index]! - rightBytes[index]!;
    if (difference !== 0) return difference;
  }
  return leftBytes.length - rightBytes.length;
}

function normalizeKey(value: unknown): FilterKey | null {
  return typeof value === "string" && filterKeyPattern.test(value)
    ? value
    : null;
}

function normalizeFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Object.is(value, -0) ? 0 : value;
}

function normalizeInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

function normalizeDomain(value: unknown): string | null {
  const text = normalizeBoundedText(value, 200)?.toLowerCase() ?? null;
  if (
    text === null ||
    text.length > 253 ||
    !text.includes(".") ||
    /[\s\/:?#@\[\]]/u.test(text)
  ) {
    return null;
  }
  const labels = text.split(".");
  const finalLabel = labels.at(-1);
  if (
    finalLabel === undefined ||
    !/^[a-z]/u.test(finalLabel) ||
    labels.some(
      (label) =>
        label.length === 0 ||
        new TextEncoder().encode(label).length > 63 ||
        label.startsWith("-") ||
        label.endsWith("-") ||
        !/^[a-z0-9-]+$/u.test(label),
    )
  ) {
    return null;
  }
  return text;
}

function registerKey(
  value: unknown,
  keys: Set<string>,
  path: string,
): StrategyValidationResult<FilterKey> {
  const key = normalizeKey(value);
  if (key === null) return invalid("strategy_filter_invalid", path);
  if (keys.has(key)) return invalid("strategy_duplicate_key", path);
  keys.add(key);
  return valid(key);
}

function integerBoundRangeV3(
  field: string,
): readonly [minimum: number, maximum: number] {
  return field === "years_of_experience" ||
    field === "current_company_tenure_years"
    ? [0, 60]
    : [1, 10_000_000];
}

/** Map a literal onto its canonical label, tolerating case only. */
function canonicalEnumSetValueV3(
  field: StrategyEnumSetFieldV3,
  value: unknown,
): string | null {
  const normalized = normalizeBoundedText(value, 200);
  if (normalized === null) return null;
  const vocabulary = strategyEnumSetVocabularyV3(field);
  const exact = vocabulary.find((label) => label === normalized);
  if (exact !== undefined) return exact;
  const folded = normalized.toLowerCase();
  return vocabulary.find((label) => label.toLowerCase() === folded) ?? null;
}

function normalizeLeafWithVocabulary(
  input: unknown,
  keys: Set<string>,
  path: string,
  vocabulary: StrategyFilterVocabulary,
): StrategyValidationResult<StrategyFilterLeafV3> {
  if (!isRecord(input) || typeof input.kind !== "string") {
    return invalid("strategy_filter_invalid", path);
  }
  const idResult = registerKey(input.id, keys, `${path}.id`);
  if (!idResult.ok) return idResult;

  if (input.kind === "text") {
    if (
      !hasExactKeys(input, [
        "id",
        "kind",
        "field",
        "match",
        "polarity",
        "value",
      ]) ||
      typeof input.field !== "string" ||
      !vocabulary.textFields.has(input.field) ||
      (input.match !== "all_words" && input.match !== "phrase") ||
      (input.polarity !== "include" && input.polarity !== "exclude") ||
      (input.polarity === "exclude" && input.match !== "phrase") ||
      // Field of study is tokenized prose, not a label: all words only.
      (input.field === "education_field_of_study" &&
        (input.match !== "all_words" || input.polarity !== "include"))
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    const value = normalizeBoundedText(input.value, 200);
    if (value === null || value.includes("|"))
      return invalid("strategy_filter_invalid", `${path}.value`);
    return valid(
      Object.freeze({
        field: input.field as StrategyTextFieldV3,
        id: idResult.value,
        kind: "text" as const,
        match: input.match,
        polarity: input.polarity,
        value,
      }),
    );
  }

  if (input.kind === "enum_set") {
    if (
      !hasExactKeys(input, ["id", "kind", "field", "values"]) ||
      typeof input.field !== "string" ||
      !vocabulary.enumSetFields.has(input.field) ||
      !Array.isArray(input.values) ||
      input.values.length < 1 ||
      input.values.length > strategyEnumSetMaximumValuesV3
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    const field = input.field as StrategyEnumSetFieldV3;
    const values: string[] = [];
    const seen = new Set<string>();
    for (const [index, rawValue] of input.values.entries()) {
      const value = canonicalEnumSetValueV3(field, rawValue);
      if (value === null || seen.has(value)) {
        return invalid("strategy_filter_invalid", `${path}.values.${index}`);
      }
      seen.add(value);
      values.push(value);
    }
    values.sort(compareUtf8);
    return valid(
      Object.freeze({
        field,
        id: idResult.value,
        kind: "enum_set" as const,
        values: Object.freeze(values),
      }),
    );
  }

  if (input.kind === "recency_months") {
    const months = normalizeInteger(input.months, 1, 120);
    if (
      !hasExactKeys(input, ["id", "kind", "field", "months"]) ||
      typeof input.field !== "string" ||
      !vocabulary.recencyFields.has(input.field) ||
      months === null
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    return valid(
      Object.freeze({
        field: input.field as StrategyRecencyFieldV3,
        id: idResult.value,
        kind: "recency_months" as const,
        months,
      }),
    );
  }

  if (input.kind === "set") {
    if (
      !hasExactKeys(input, ["id", "kind", "field", "polarity", "values"]) ||
      typeof input.field !== "string" ||
      !vocabulary.setFields.has(input.field) ||
      (input.polarity !== "include" && input.polarity !== "exclude") ||
      !Array.isArray(input.values) ||
      input.values.length < 1 ||
      input.values.length > 25
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    const isDomain = input.field.endsWith("_company_domain");
    const values: string[] = [];
    const seen = new Set<string>();
    for (const [index, rawValue] of input.values.entries()) {
      const value = isDomain
        ? normalizeDomain(rawValue)
        : normalizeBoundedText(rawValue, 200);
      if (value === null || value.includes("|") || seen.has(value)) {
        return invalid("strategy_filter_invalid", `${path}.values.${index}`);
      }
      seen.add(value);
      values.push(value);
    }
    values.sort(compareUtf8);
    return valid(
      Object.freeze({
        field: input.field as StrategySetFieldV1,
        id: idResult.value,
        kind: "set" as const,
        polarity: input.polarity,
        values: Object.freeze(values),
      }),
    );
  }

  if (input.kind === "integer_bound") {
    const [minimum, maximum] = integerBoundRangeV3(String(input.field));
    const value = normalizeInteger(input.value, minimum, maximum);
    if (
      !hasExactKeys(input, ["id", "kind", "field", "comparison", "value"]) ||
      typeof input.field !== "string" ||
      !vocabulary.integerBoundFields.has(input.field) ||
      typeof input.comparison !== "string" ||
      !comparisonSet.has(input.comparison) ||
      value === null
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    return valid(
      Object.freeze({
        comparison: input.comparison as "gt" | "gte" | "lt" | "lte",
        field: input.field as StrategyIntegerBoundFieldV3,
        id: idResult.value,
        kind: "integer_bound" as const,
        value,
      }),
    );
  }

  if (input.kind === "tenure_months") {
    const months = normalizeInteger(input.months, 0, 600);
    if (
      !hasExactKeys(input, ["id", "kind", "field", "comparison", "months"]) ||
      input.field !== "current_role_tenure" ||
      typeof input.comparison !== "string" ||
      !comparisonSet.has(input.comparison) ||
      months === null
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    return valid(
      Object.freeze({
        comparison: input.comparison as "gt" | "gte" | "lt" | "lte",
        field: "current_role_tenure" as const,
        id: idResult.value,
        kind: "tenure_months" as const,
        months,
      }),
    );
  }

  if (input.kind === "radius") {
    const radiusKm = normalizeFiniteNumber(input.radiusKm);
    if (
      !hasExactKeys(input, [
        "id",
        "kind",
        "field",
        "relation",
        "center",
        "radiusKm",
      ]) ||
      input.field !== "person_location" ||
      (input.relation !== "within" && input.relation !== "outside") ||
      radiusKm === null ||
      radiusKm < 1 ||
      radiusKm > 500 ||
      !isRecord(input.center) ||
      typeof input.center.kind !== "string"
    ) {
      return invalid("strategy_filter_invalid", path);
    }
    let center: StrategyRadiusFilterLeafV1["center"];
    if (input.center.kind === "label") {
      const value = normalizeBoundedText(input.center.value, 200);
      if (
        !hasExactKeys(input.center, ["kind", "value"]) ||
        value === null ||
        value.includes("|")
      ) {
        return invalid("strategy_filter_invalid", `${path}.center`);
      }
      center = Object.freeze({ kind: "label" as const, value });
    } else if (input.center.kind === "coordinates") {
      const latitude = normalizeFiniteNumber(input.center.latitude);
      const longitude = normalizeFiniteNumber(input.center.longitude);
      if (
        !hasExactKeys(input.center, ["kind", "latitude", "longitude"]) ||
        latitude === null ||
        longitude === null ||
        latitude < -90 ||
        latitude > 90 ||
        Number(latitude.toFixed(6)) !== latitude ||
        longitude < -180 ||
        longitude > 180 ||
        Number(longitude.toFixed(6)) !== longitude
      ) {
        return invalid("strategy_filter_invalid", `${path}.center`);
      }
      center = Object.freeze({
        kind: "coordinates" as const,
        latitude,
        longitude,
      });
    } else {
      return invalid("strategy_filter_invalid", `${path}.center`);
    }
    return valid(
      Object.freeze({
        center,
        field: "person_location" as const,
        id: idResult.value,
        kind: "radius" as const,
        radiusKm,
        relation: input.relation,
      }),
    );
  }

  if (
    input.kind === "boolean" &&
    hasExactKeys(input, ["id", "kind", "field", "value"]) &&
    typeof input.field === "string" &&
    vocabulary.booleanFields.has(input.field) &&
    input.value === true
  ) {
    return valid(
      Object.freeze({
        field: input.field as StrategyBooleanFieldV3,
        id: idResult.value,
        kind: "boolean" as const,
        value: true as const,
      }),
    );
  }

  return invalid("strategy_filter_invalid", path);
}

function employmentScopeForField(field: string): StrategyEmploymentScopeV1 {
  if (field.startsWith("past_")) return "past";
  if (field.startsWith("any_")) return "any";
  return "current";
}

function isEmploymentLeaf(
  leaf: StrategyFilterLeafV3,
  vocabulary: StrategyFilterVocabulary,
): leaf is StrategyEmploymentFilterLeafV3 {
  return vocabulary.employmentFields.has(leaf.field);
}

function isPositiveLeaf(leaf: StrategyFilterLeafV3): boolean {
  if (leaf.kind === "text" || leaf.kind === "set") {
    return leaf.polarity === "include";
  }
  if (leaf.kind === "radius") return leaf.relation === "within";
  return true;
}

function normalizeEmploymentPredicate(
  input: unknown,
  keys: Set<string>,
  path: string,
  scope: StrategyEmploymentScopeV1,
  depth: number,
  leafPaths: Map<string, readonly ("all" | "any")[]>,
  vocabulary: StrategyFilterVocabulary,
  ancestors: readonly ("all" | "any")[] = [],
): StrategyValidationResult<StrategyEmploymentPredicateGroupV3> {
  if (depth > 4) return invalid("strategy_depth_exceeded", path);
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["id", "kind", "children"]) ||
    (input.kind !== "all" && input.kind !== "any") ||
    !Array.isArray(input.children) ||
    input.children.length < 1 ||
    input.children.length > 20
  ) {
    return invalid("strategy_group_invalid", path);
  }
  const idResult = registerKey(input.id, keys, `${path}.id`);
  if (!idResult.ok) return idResult;
  const nextAncestors: readonly ("all" | "any")[] = Object.freeze([
    ...ancestors,
    input.kind,
  ]);
  const children: (
    StrategyEmploymentFilterLeafV3 | StrategyEmploymentPredicateGroupV3
  )[] = [];
  for (const [index, child] of input.children.entries()) {
    const childPath = `${path}.children.${index}`;
    if (isRecord(child) && (child.kind === "all" || child.kind === "any")) {
      const group = normalizeEmploymentPredicate(
        child,
        keys,
        childPath,
        scope,
        depth + 1,
        leafPaths,
        vocabulary,
        nextAncestors,
      );
      if (!group.ok) return group;
      children.push(group.value);
      continue;
    }
    const leaf = normalizeLeafWithVocabulary(
      child,
      keys,
      childPath,
      vocabulary,
    );
    if (!leaf.ok) return leaf;
    if (
      !isEmploymentLeaf(leaf.value, vocabulary) ||
      !isPositiveLeaf(leaf.value) ||
      employmentScopeForField(leaf.value.field) !== scope
    ) {
      return invalid("strategy_employment_scope_mismatch", childPath);
    }
    leafPaths.set(leaf.value.id, nextAncestors);
    children.push(leaf.value);
  }
  return valid(
    Object.freeze({
      children: Object.freeze(children),
      id: idResult.value,
      kind: input.kind,
    }),
  );
}

function collectDocumentScopes(
  node:
    | StrategyBooleanGroupV3
    | StrategyFilterLeafV3
    | StrategySameEmploymentGroupV3,
  vocabulary: StrategyFilterVocabulary,
): ReadonlySet<StrategyEmploymentScopeV1> {
  if (node.kind === "same_employment") return new Set([node.scope]);
  if (node.kind === "all" || node.kind === "any") {
    const scopes = new Set<StrategyEmploymentScopeV1>();
    for (const child of node.children) {
      for (const scope of collectDocumentScopes(child, vocabulary)) {
        scopes.add(scope);
      }
    }
    return scopes;
  }
  const leaf = node as StrategyFilterLeafV3;
  return isEmploymentLeaf(leaf, vocabulary) && isPositiveLeaf(leaf)
    ? new Set([employmentScopeForField(leaf.field)])
    : new Set();
}

function validateDocumentCorrelation(
  group: StrategyBooleanGroupV3,
  path: string,
  vocabulary: StrategyFilterVocabulary,
): StrategyValidationResult<StrategyBooleanGroupV3> {
  for (const [index, child] of group.children.entries()) {
    if (child.kind === "all" || child.kind === "any") {
      const nested = validateDocumentCorrelation(
        child as StrategyBooleanGroupV3,
        `${path}.children.${index}`,
        vocabulary,
      );
      if (!nested.ok) return nested;
    }
  }
  if (group.kind === "all") {
    const seen = new Set<StrategyEmploymentScopeV1>();
    for (const child of group.children) {
      for (const scope of collectDocumentScopes(child, vocabulary)) {
        if (seen.has(scope)) {
          return invalid("strategy_employment_correlation_required", path);
        }
        seen.add(scope);
      }
    }
  }
  return valid(group);
}

function normalizeDocumentGroup(
  input: unknown,
  keys: Set<string>,
  path: string,
  depth: number,
  vocabulary: StrategyFilterVocabulary,
): StrategyValidationResult<StrategyBooleanGroupV3> {
  if (depth > 4) return invalid("strategy_depth_exceeded", path);
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["id", "kind", "children"]) ||
    (input.kind !== "all" && input.kind !== "any") ||
    !Array.isArray(input.children) ||
    input.children.length < 1 ||
    input.children.length > 20
  ) {
    return invalid("strategy_group_invalid", path);
  }
  const idResult = registerKey(input.id, keys, `${path}.id`);
  if (!idResult.ok) return idResult;
  const children: StrategyBooleanGroupV3["children"][number][] = [];
  for (const [index, child] of input.children.entries()) {
    const childPath = `${path}.children.${index}`;
    if (isRecord(child) && (child.kind === "all" || child.kind === "any")) {
      const group = normalizeDocumentGroup(
        child,
        keys,
        childPath,
        depth + 1,
        vocabulary,
      );
      if (!group.ok) return group;
      children.push(group.value);
      continue;
    }
    if (isRecord(child) && child.kind === "same_employment") {
      if (
        depth >= 4 ||
        !hasExactKeys(child, ["id", "kind", "scope", "predicate"]) ||
        typeof child.scope !== "string" ||
        !scopeSet.has(child.scope)
      ) {
        return invalid("strategy_group_invalid", childPath);
      }
      const sameId = registerKey(child.id, keys, `${childPath}.id`);
      if (!sameId.ok) return sameId;
      const leafPaths = new Map<string, readonly ("all" | "any")[]>();
      const predicate = normalizeEmploymentPredicate(
        child.predicate,
        keys,
        `${childPath}.predicate`,
        child.scope as StrategyEmploymentScopeV1,
        depth + 1,
        leafPaths,
        vocabulary,
      );
      if (!predicate.ok) return predicate;
      if (leafPaths.size < 2 || leafPaths.size > 20) {
        return invalid("strategy_group_invalid", `${childPath}.predicate`);
      }
      children.push(
        Object.freeze({
          id: sameId.value,
          kind: "same_employment" as const,
          predicate: predicate.value,
          scope: child.scope as StrategyEmploymentScopeV1,
        }),
      );
      continue;
    }
    const leaf = normalizeLeafWithVocabulary(
      child,
      keys,
      childPath,
      vocabulary,
    );
    if (!leaf.ok) return leaf;
    if (!isPositiveLeaf(leaf.value)) {
      return invalid("strategy_hard_constraint_invalid", childPath);
    }
    children.push(leaf.value);
  }
  const group = Object.freeze({
    children: Object.freeze(children),
    id: idResult.value,
    kind: input.kind,
  });
  return validateDocumentCorrelation(group, path, vocabulary);
}

function collectLeavesFromPredicate(
  group: StrategyEmploymentPredicateGroupV3,
): readonly StrategyEmploymentFilterLeafV3[] {
  const leaves: StrategyEmploymentFilterLeafV3[] = [];
  for (const child of group.children) {
    if (child.kind === "all" || child.kind === "any") {
      leaves.push(
        ...collectLeavesFromPredicate(
          child as StrategyEmploymentPredicateGroupV3,
        ),
      );
    } else {
      leaves.push(child as StrategyEmploymentFilterLeafV3);
    }
  }
  return leaves;
}

function collectLeavesFromDocument(
  group: StrategyBooleanGroupV3,
): readonly StrategyFilterLeafV3[] {
  const leaves: StrategyFilterLeafV3[] = [];
  for (const child of group.children) {
    if (child.kind === "all" || child.kind === "any") {
      leaves.push(
        ...collectLeavesFromDocument(child as StrategyBooleanGroupV3),
      );
    } else if (child.kind === "same_employment") {
      leaves.push(...collectLeavesFromPredicate(child.predicate));
    } else {
      leaves.push(child as StrategyFilterLeafV3);
    }
  }
  return leaves;
}

type VocabularyFilters = Readonly<{
  hardConstraints: readonly StrategyHardConstraintV3[];
  root: StrategyBooleanGroupV3;
  schemaVersion: StrategyFilterVocabulary["schemaVersion"];
}>;

/** Normalize and validate the complete provider-neutral Filters AST. */
export function normalizeStrategyFiltersV1(
  input: unknown,
): StrategyValidationResult<StrategyFiltersV1> {
  // The V1 vocabulary admits only V1 leaves, so the wider result is exactly V1.
  return normalizeStrategyFiltersWithVocabulary(
    input,
    strategyFilterVocabularyV1,
  ) as StrategyValidationResult<StrategyFiltersV1>;
}

function normalizeStrategyFiltersWithVocabulary(
  input: unknown,
  vocabulary: StrategyFilterVocabulary,
): StrategyValidationResult<VocabularyFilters> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "root", "hardConstraints"]) ||
    input.schemaVersion !== vocabulary.schemaVersion ||
    !Array.isArray(input.hardConstraints) ||
    input.hardConstraints.length > 20
  ) {
    return invalid("strategy_filters_invalid", "filters");
  }

  const keys = new Set<string>();
  const root = normalizeDocumentGroup(
    input.root,
    keys,
    "filters.root",
    1,
    vocabulary,
  );
  if (!root.ok) return root;
  const hardConstraints: StrategyHardConstraintV3[] = [];
  const correlatedHardScopes = new Set<StrategyEmploymentScopeV1>();
  let logicalHardLeafCount = 0;

  for (const [index, clause] of input.hardConstraints.entries()) {
    const path = `filters.hardConstraints.${index}`;
    if (isRecord(clause) && clause.kind === "same_employment_hard") {
      if (
        !hasExactKeys(clause, [
          "id",
          "kind",
          "scope",
          "predicate",
          "hardLeafIds",
        ]) ||
        typeof clause.scope !== "string" ||
        !scopeSet.has(clause.scope) ||
        !Array.isArray(clause.hardLeafIds) ||
        clause.hardLeafIds.length < 1 ||
        clause.hardLeafIds.length > 20 ||
        correlatedHardScopes.has(clause.scope as StrategyEmploymentScopeV1)
      ) {
        return invalid("strategy_hard_constraint_invalid", path);
      }
      const id = registerKey(clause.id, keys, `${path}.id`);
      if (!id.ok) return id;
      const leafPaths = new Map<string, readonly ("all" | "any")[]>();
      const predicate = normalizeEmploymentPredicate(
        clause.predicate,
        keys,
        `${path}.predicate`,
        clause.scope as StrategyEmploymentScopeV1,
        2,
        leafPaths,
        vocabulary,
      );
      if (!predicate.ok) return predicate;
      if (leafPaths.size < 1 || leafPaths.size > 20) {
        return invalid("strategy_hard_constraint_invalid", `${path}.predicate`);
      }
      const hardLeafIds: string[] = [];
      const seenHardIds = new Set<string>();
      for (const [hardIndex, rawId] of clause.hardLeafIds.entries()) {
        const hardId = normalizeKey(rawId);
        const ancestors = hardId === null ? undefined : leafPaths.get(hardId);
        if (
          hardId === null ||
          ancestors === undefined ||
          ancestors.includes("any") ||
          seenHardIds.has(hardId)
        ) {
          return invalid(
            "strategy_hard_leaf_reference_invalid",
            `${path}.hardLeafIds.${hardIndex}`,
          );
        }
        seenHardIds.add(hardId);
        hardLeafIds.push(hardId);
      }
      hardLeafIds.sort(compareUtf8);
      logicalHardLeafCount += hardLeafIds.length;
      correlatedHardScopes.add(clause.scope as StrategyEmploymentScopeV1);
      hardConstraints.push(
        Object.freeze({
          hardLeafIds: Object.freeze(hardLeafIds),
          id: id.value,
          kind: "same_employment_hard" as const,
          predicate: predicate.value,
          scope: clause.scope as StrategyEmploymentScopeV1,
        }),
      );
      continue;
    }

    const leaf = normalizeLeafWithVocabulary(clause, keys, path, vocabulary);
    if (!leaf.ok) return leaf;
    if (
      isEmploymentLeaf(leaf.value, vocabulary) &&
      isPositiveLeaf(leaf.value)
    ) {
      return invalid("strategy_hard_constraint_invalid", path);
    }
    hardConstraints.push(leaf.value);
    logicalHardLeafCount += 1;
  }

  if (logicalHardLeafCount > 20) {
    return invalid(
      "strategy_hard_constraint_invalid",
      "filters.hardConstraints",
    );
  }

  const rootScopes = collectDocumentScopes(root.value, vocabulary);
  for (const scope of correlatedHardScopes) {
    if (rootScopes.has(scope)) {
      return invalid(
        "strategy_employment_correlation_required",
        "filters.hardConstraints",
      );
    }
  }

  const totalLeaves =
    collectLeavesFromDocument(root.value).length +
    hardConstraints.reduce(
      (count, clause) =>
        count +
        (clause.kind === "same_employment_hard"
          ? collectLeavesFromPredicate(clause.predicate).length
          : 1),
      0,
    );
  if (totalLeaves < 1 || totalLeaves > 40) {
    return invalid("strategy_filters_invalid", "filters");
  }

  return valid(
    Object.freeze({
      hardConstraints: Object.freeze(hardConstraints),
      root: root.value,
      schemaVersion: vocabulary.schemaVersion,
    }),
  );
}

type ConflictLeafContext = Readonly<{
  ancestors: readonly Readonly<{ id: string; kind: "all" | "any" }>[];
  leaf: StrategyFilterLeafV3;
  path: string;
}>;

/** Root and every hard constraint are conjoined by the implicit top group. */
const implicitTopConjunction = Object.freeze({
  id: "~top",
  kind: "all" as const,
});

function collectConflictContexts(
  filters: VocabularyFilters,
): readonly ConflictLeafContext[] {
  const contexts: ConflictLeafContext[] = [];
  const visitPredicate = (
    group: StrategyEmploymentPredicateGroupV3,
    ancestors: ConflictLeafContext["ancestors"],
    path: string,
  ): void => {
    const next = [...ancestors, { id: group.id, kind: group.kind }];
    group.children.forEach((child, index) => {
      const childPath = `${path}.children.${index}`;
      if (child.kind === "all" || child.kind === "any") {
        visitPredicate(
          child as StrategyEmploymentPredicateGroupV3,
          next,
          childPath,
        );
      } else {
        contexts.push({
          ancestors: next,
          leaf: child as StrategyFilterLeafV3,
          path: childPath,
        });
      }
    });
  };
  const visitDocument = (
    group: StrategyBooleanGroupV3,
    ancestors: ConflictLeafContext["ancestors"],
    path: string,
  ): void => {
    const next = [...ancestors, { id: group.id, kind: group.kind }];
    group.children.forEach((child, index) => {
      const childPath = `${path}.children.${index}`;
      if (child.kind === "all" || child.kind === "any") {
        visitDocument(child as StrategyBooleanGroupV3, next, childPath);
      } else if (child.kind === "same_employment") {
        visitPredicate(child.predicate, next, `${childPath}.predicate`);
      } else {
        contexts.push({
          ancestors: next,
          leaf: child as StrategyFilterLeafV3,
          path: childPath,
        });
      }
    });
  };
  visitDocument(filters.root, [implicitTopConjunction], "filters.root");
  filters.hardConstraints.forEach((constraint, index) => {
    const path = `filters.hardConstraints.${index}`;
    if (constraint.kind === "same_employment_hard") {
      visitPredicate(
        constraint.predicate,
        [implicitTopConjunction],
        `${path}.predicate`,
      );
    } else {
      contexts.push({
        ancestors: [implicitTopConjunction],
        leaf: constraint,
        path,
      });
    }
  });
  return contexts;
}

/**
 * Two leaves share a retrieval route exactly when their lowest common group is
 * a conjunction: every disjunction on the way down can choose their branches.
 */
function leavesShareRoute(
  left: ConflictLeafContext,
  right: ConflictLeafContext,
): boolean {
  let kind: "all" | "any" = "all";
  const shared = Math.min(left.ancestors.length, right.ancestors.length);
  for (let index = 0; index < shared; index += 1) {
    if (left.ancestors[index]!.id !== right.ancestors[index]!.id) break;
    kind = left.ancestors[index]!.kind;
  }
  return kind === "all";
}

function integerBoundInterval(
  leaf: StrategyIntegerBoundFilterLeafV3,
): readonly [number, number] {
  switch (leaf.comparison) {
    case "gt":
      return [leaf.value + 1, Number.POSITIVE_INFINITY];
    case "gte":
      return [leaf.value, Number.POSITIVE_INFINITY];
    case "lt":
      return [Number.NEGATIVE_INFINITY, leaf.value - 1];
    case "lte":
      return [Number.NEGATIVE_INFINITY, leaf.value];
  }
}

const conflictCheckedIntegerBoundFieldsV3: ReadonlySet<string> = new Set([
  "past_company_headcount",
  "years_of_experience",
  "current_company_tenure_years",
]);

function requiresNoCurrentEmployment(leaf: StrategyFilterLeafV3): boolean {
  return leaf.kind === "boolean" && leaf.field === "no_current_employment";
}

function requiresCurrentEmployment(leaf: StrategyFilterLeafV3): boolean {
  return (
    isEmploymentLeaf(leaf, strategyFilterVocabularyV3) &&
    isPositiveLeaf(leaf) &&
    employmentScopeForField(leaf.field) === "current"
  );
}

/**
 * The V3 conflict rule covers only V3-introduced leaves, so every valid V2
 * document stays valid when upgraded.
 */
function leavesContradict(
  left: StrategyFilterLeafV3,
  right: StrategyFilterLeafV3,
): boolean {
  if (
    (requiresNoCurrentEmployment(left) && requiresCurrentEmployment(right)) ||
    (requiresNoCurrentEmployment(right) && requiresCurrentEmployment(left))
  ) {
    return true;
  }
  if (
    left.kind === "integer_bound" &&
    right.kind === "integer_bound" &&
    left.field === right.field &&
    conflictCheckedIntegerBoundFieldsV3.has(left.field)
  ) {
    const [leftMinimum, leftMaximum] = integerBoundInterval(left);
    const [rightMinimum, rightMaximum] = integerBoundInterval(right);
    return (
      Math.max(leftMinimum, rightMinimum) > Math.min(leftMaximum, rightMaximum)
    );
  }
  if (
    left.kind === "enum_set" &&
    right.kind === "enum_set" &&
    left.field === right.field
  ) {
    const rightValues = new Set(right.values);
    return !left.values.some((value) => rightValues.has(value));
  }
  return false;
}

function findStrategyFilterConflictV3(
  filters: VocabularyFilters,
): string | null {
  const contexts = collectConflictContexts(filters);
  for (let later = 1; later < contexts.length; later += 1) {
    for (let earlier = 0; earlier < later; earlier += 1) {
      const left = contexts[earlier]!;
      const right = contexts[later]!;
      if (
        leavesShareRoute(left, right) &&
        leavesContradict(left.leaf, right.leaf)
      ) {
        return right.path;
      }
    }
  }
  return null;
}

/**
 * Normalize Filters V3: the V2 structure with a superset field vocabulary and
 * a conflict rule that refuses a route no profile could satisfy.
 */
export function normalizeStrategyFiltersV3(
  input: unknown,
): StrategyValidationResult<StrategyFiltersV3> {
  if (!isRecord(input)) return invalid("strategy_filters_invalid", "filters");
  const { routes: rawRoutes, ...document } = input;
  const hasRoutes = Object.hasOwn(input, "routes");
  const normalized = normalizeStrategyFiltersWithVocabulary(
    document,
    strategyFilterVocabularyV3,
  );
  if (!normalized.ok) return normalized;
  const conflictPath = findStrategyFilterConflictV3(normalized.value);
  if (conflictPath !== null) {
    return invalid("strategy_filter_conflict", conflictPath);
  }
  if (!hasRoutes) return valid(normalized.value as StrategyFiltersV3);
  const routes = normalizeStrategyRoutesV3(rawRoutes, normalized.value.root);
  if (!routes.ok) return routes;
  return valid(
    Object.freeze({
      hardConstraints: normalized.value.hardConstraints,
      root: normalized.value.root,
      routes: routes.value,
      schemaVersion: strategyFiltersSchemaVersionV3,
    }),
  );
}

/**
 * Named routes partition an `any` root exactly: one route per direct child,
 * shares of at least ten percent summing to one hundred. Routes are stored in
 * root-child order so a reorder is never a material change.
 */
function normalizeStrategyRoutesV3(
  input: unknown,
  root: StrategyBooleanGroupV3,
): StrategyValidationResult<readonly StrategyRouteV3[]> {
  if (
    !Array.isArray(input) ||
    input.length < 1 ||
    input.length > strategyRouteMaximumCountV3 ||
    root.kind !== "any" ||
    root.children.length !== input.length
  ) {
    return invalid("strategy_route_invalid", "filters.routes");
  }
  const childOrder = new Map(
    root.children.map((child, index) => [child.id, index]),
  );
  const sorts: ReadonlySet<string> = new Set(strategyRouteSortsV3);
  const seen = new Set<string>();
  const routes: StrategyRouteV3[] = [];
  let shareTotal = 0;
  for (const [index, route] of input.entries()) {
    const path = `filters.routes.${index}`;
    if (!isRecord(route)) return invalid("strategy_route_invalid", path);
    const cohort = route.kind === "company_cohort";
    const ordered =
      (route.kind === "filtered" &&
        hasExactKeys(route, ["childId", "intent", "kind", "share", "sort"])) ||
      (cohort &&
        hasExactKeys(route, [
          "childId",
          "companyQuery",
          "employment",
          "intent",
          "kind",
          "leftWithinMonths",
          "share",
          "sort",
        ]));
    const filtered =
      ordered && typeof route.sort === "string" && sorts.has(route.sort);
    const query =
      route.kind === "ranked" &&
      hasExactKeys(route, ["childId", "intent", "kind", "query", "share"])
        ? normalizeStrategyRankedRouteQueryV3(route.query)
        : null;
    if (!filtered && query === null) {
      return invalid("strategy_route_invalid", path);
    }
    const childId = normalizeKey(route.childId);
    const intent = normalizeBoundedText(
      route.intent,
      strategyRouteIntentMaximumCodePointsV3,
    );
    const share = normalizeInteger(
      route.share,
      strategyRouteMinimumSharePercentV3,
      100,
    );
    if (
      childId === null ||
      !childOrder.has(childId) ||
      seen.has(childId) ||
      intent === null ||
      share === null
    ) {
      return invalid("strategy_route_invalid", path);
    }
    seen.add(childId);
    shareTotal += share;
    if (!cohort) {
      routes.push(
        query === null
          ? Object.freeze({
              childId,
              intent,
              kind: "filtered" as const,
              share,
              sort: route.sort as StrategyRouteSortV3,
            })
          : Object.freeze({
              childId,
              intent,
              kind: "ranked" as const,
              query,
              share,
            }),
      );
      continue;
    }
    const employments: ReadonlySet<string> = new Set(
      strategyCompanyCohortEmploymentsV3,
    );
    const employment =
      typeof route.employment === "string" && employments.has(route.employment)
        ? (route.employment as StrategyCompanyCohortEmploymentV3)
        : null;
    const leftWithinMonths =
      route.leftWithinMonths === null
        ? null
        : normalizeInteger(
            route.leftWithinMonths,
            1,
            strategyCompanyCohortLeftWithinMonthsMaximumV3,
          );
    if (
      employment === null ||
      (employment === "current") !== (route.leftWithinMonths === null) ||
      (employment === "recently_left" && leftWithinMonths === null)
    ) {
      return invalid("strategy_route_invalid", path);
    }
    const companyQuery = normalizeStrategyCompanyCohortQueryV3(
      route.companyQuery,
      `${path}.companyQuery`,
    );
    if (!companyQuery.ok) return companyQuery;
    routes.push(
      Object.freeze({
        childId,
        companyQuery: companyQuery.value,
        employment,
        intent,
        kind: "company_cohort" as const,
        leftWithinMonths,
        share,
        sort: route.sort as StrategyRouteSortV3,
      }),
    );
  }
  if (shareTotal !== 100) {
    return invalid("strategy_route_invalid", "filters.routes");
  }
  routes.sort(
    (left, right) =>
      (childOrder.get(left.childId) ?? 0) -
      (childOrder.get(right.childId) ?? 0),
  );
  return valid(Object.freeze(routes));
}

function normalizeSortedUniqueTexts(
  input: unknown,
  maximumCount: number,
  normalize: (value: unknown) => string | null,
): readonly string[] | null {
  if (!Array.isArray(input) || input.length > maximumCount) return null;
  const values: string[] = [];
  for (const item of input) {
    const value = normalize(item);
    if (value === null) return null;
    values.push(value);
  }
  values.sort(compareUtf8);
  return values.some((value, index) => index > 0 && value === values[index - 1])
    ? null
    : Object.freeze(values);
}

/**
 * A digits-only company name is refused so a provider company identifier can
 * never be smuggled into Strategy content as a name.
 */
function normalizeCompanyCohortName(value: unknown): string | null {
  const name = normalizeBoundedText(
    value,
    strategyCompanyCohortNameMaximumCodePointsV3,
  );
  return name === null || /^[\p{N}\s.,_-]+$/u.test(name) ? null : name;
}

/**
 * Normalize one provider-neutral company cohort query. At least one anchor
 * (a name, a domain or an industry) keeps a cohort from being "any company";
 * list order is canonical so a reorder is never a material change.
 */
export function normalizeStrategyCompanyCohortQueryV3(
  input: unknown,
  path = "companyQuery",
): StrategyValidationResult<StrategyCompanyCohortQueryV3> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, [
      "acquisitionStatus",
      "companyDomains",
      "companyLimit",
      "companyNames",
      "headcountGrowth",
      "headcountTotal",
      "industries",
      "lastFundraiseBeforeMonths",
    ])
  ) {
    return invalid("strategy_route_invalid", path);
  }
  const companyNames = normalizeSortedUniqueTexts(
    input.companyNames,
    strategyCompanyCohortNameMaximumCountV3,
    normalizeCompanyCohortName,
  );
  if (companyNames === null) {
    return invalid("strategy_route_invalid", `${path}.companyNames`);
  }
  const companyDomains = normalizeSortedUniqueTexts(
    input.companyDomains,
    strategyCompanyCohortNameMaximumCountV3,
    normalizeDomain,
  );
  if (companyDomains === null) {
    return invalid("strategy_route_invalid", `${path}.companyDomains`);
  }
  const industries = normalizeSortedUniqueTexts(
    input.industries,
    strategyCompanyCohortIndustryMaximumCountV3,
    (value) =>
      normalizeBoundedText(
        value,
        strategyCompanyCohortIndustryMaximumCodePointsV3,
      ),
  );
  if (industries === null) {
    return invalid("strategy_route_invalid", `${path}.industries`);
  }
  if (companyNames.length + companyDomains.length + industries.length === 0) {
    return invalid("strategy_route_invalid", path);
  }
  const companyLimit = normalizeInteger(
    input.companyLimit,
    1,
    strategyCompanyCohortLimitMaximumV3,
  );
  if (companyLimit === null) {
    return invalid("strategy_route_invalid", `${path}.companyLimit`);
  }
  const acquisitionStatuses: ReadonlySet<unknown> = new Set(
    strategyCompanyCohortAcquisitionStatusesV3,
  );
  if (
    input.acquisitionStatus !== null &&
    !acquisitionStatuses.has(input.acquisitionStatus)
  ) {
    return invalid("strategy_route_invalid", `${path}.acquisitionStatus`);
  }
  const lastFundraiseBeforeMonths =
    input.lastFundraiseBeforeMonths === null
      ? null
      : normalizeInteger(
          input.lastFundraiseBeforeMonths,
          1,
          strategyCompanyCohortFundraiseMonthsMaximumV3,
        );
  if (
    input.lastFundraiseBeforeMonths !== null &&
    lastFundraiseBeforeMonths === null
  ) {
    return invalid(
      "strategy_route_invalid",
      `${path}.lastFundraiseBeforeMonths`,
    );
  }
  let headcountTotal: StrategyCompanyCohortQueryV3["headcountTotal"] = null;
  if (input.headcountTotal !== null) {
    const bounds = input.headcountTotal;
    const bound = (value: unknown) =>
      value === null
        ? null
        : normalizeInteger(value, 1, strategyCompanyCohortHeadcountMaximumV3);
    const minimum = isRecord(bounds) ? bound(bounds.minimum) : null;
    const maximum = isRecord(bounds) ? bound(bounds.maximum) : null;
    if (
      !isRecord(bounds) ||
      !hasExactKeys(bounds, ["maximum", "minimum"]) ||
      (bounds.minimum !== null && minimum === null) ||
      (bounds.maximum !== null && maximum === null) ||
      (minimum === null && maximum === null) ||
      (minimum !== null && maximum !== null && minimum > maximum)
    ) {
      return invalid("strategy_route_invalid", `${path}.headcountTotal`);
    }
    headcountTotal = Object.freeze({ maximum, minimum });
  }
  let headcountGrowth: StrategyCompanyCohortQueryV3["headcountGrowth"] = null;
  if (input.headcountGrowth !== null) {
    const growth = input.headcountGrowth;
    const windows: ReadonlySet<unknown> = new Set(
      strategyCompanyCohortGrowthWindowsV3,
    );
    const percent = isRecord(growth)
      ? normalizeInteger(growth.percent, -100, 1000)
      : null;
    if (
      !isRecord(growth) ||
      !hasExactKeys(growth, ["comparison", "percent", "window"]) ||
      (growth.comparison !== "gte" && growth.comparison !== "lte") ||
      !windows.has(growth.window) ||
      percent === null
    ) {
      return invalid("strategy_route_invalid", `${path}.headcountGrowth`);
    }
    headcountGrowth = Object.freeze({
      comparison: growth.comparison,
      percent,
      window: growth.window as StrategyCompanyCohortGrowthWindowV3,
    });
  }
  return valid(
    Object.freeze({
      acquisitionStatus:
        input.acquisitionStatus as StrategyCompanyCohortAcquisitionStatusV3 | null,
      companyDomains,
      companyLimit,
      companyNames,
      headcountGrowth,
      headcountTotal,
      industries,
      lastFundraiseBeforeMonths,
    }),
  );
}

/** The routes a Run executes: the named routes, or the whole root as one. */
export function strategyRetrievalRoutesV3(
  filters: StrategyFiltersV3,
): readonly StrategyRetrievalRouteV3[] {
  if (filters.routes === undefined) {
    return Object.freeze([
      Object.freeze({
        childId: null,
        intent: null,
        kind: "filtered" as const,
        ordinal: 0,
        share: 100,
        sort: strategyRouteDefaultSortV3,
      }),
    ]);
  }
  return Object.freeze(
    filters.routes.map((route, ordinal) =>
      Object.freeze({ ...route, ordinal }),
    ),
  );
}

const rankedRouteQueryWordPattern = /^[A-Za-z0-9][A-Za-z0-9.,'&/+#-]*$/u;

/** A canonical ranked query: trimmed NFC words joined by single spaces. */
function normalizeStrategyRankedRouteQueryV3(value: unknown): string | null {
  const text = normalizeBoundedText(
    value,
    strategyRankedRouteQueryMaximumCodePointsV3,
  );
  if (text === null) return null;
  const words = text.split(/ +/u);
  return words.length >= strategyRankedRouteQueryWordLimitsV3.minimum &&
    words.length <= strategyRankedRouteQueryWordLimitsV3.maximum &&
    words.every((word) => rankedRouteQueryWordPattern.test(word))
    ? words.join(" ")
    : null;
}

const rankedRouteQueryStopWords: ReadonlySet<string> = new Set([
  "and",
  "are",
  "for",
  "from",
  "has",
  "have",
  "into",
  "not",
  "our",
  "that",
  "the",
  "their",
  "this",
  "via",
  "who",
  "with",
  "within",
]);

function rankedRouteTextTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#]+/u)
    .filter(
      (term) =>
        /[a-z0-9]/u.test(term) && (term.length >= 3 || /[+#]/u.test(term)),
    );
}

/** The lowercase search terms of a ranked query, in first-seen order. */
export function strategyRankedRouteQueryTermsV3(
  query: string,
): readonly string[] {
  return Object.freeze([
    ...new Set(
      rankedRouteTextTerms(query).filter(
        (term) => !rankedRouteQueryStopWords.has(term),
      ),
    ),
  ]);
}

/**
 * Ranked query terms no source text contains. A term is grounded by the same
 * term or its singular or plural form in any source; the caller chooses the
 * sources (Brain items and the Strategy's own literals).
 */
export function ungroundedStrategyRankedRouteQueryTermsV3(
  query: string,
  sources: readonly string[],
): readonly string[] {
  const vocabulary = new Set(sources.flatMap(rankedRouteTextTerms));
  return Object.freeze(
    strategyRankedRouteQueryTermsV3(query).filter(
      (term) =>
        !vocabulary.has(term) &&
        !vocabulary.has(`${term}s`) &&
        !(term.endsWith("s") && vocabulary.has(term.slice(0, -1))),
    ),
  );
}

/**
 * Upgrade reviewed Filters V2 without changing a single leaf: every V2 field
 * keeps its exact V3 meaning, so only the schema version advances.
 */
export function upgradeStrategyFiltersV2ToV3(
  filters: StrategyFiltersV2,
): StrategyValidationResult<StrategyFiltersV3> {
  const current = normalizeStrategyFiltersV2(filters);
  if (!current.ok) return current;
  return normalizeStrategyFiltersV3({
    ...current.value,
    schemaVersion: strategyFiltersSchemaVersionV3,
  });
}

function translateDescriptionEmploymentForV1(
  input: unknown,
  descriptionLeafIds: Set<string>,
): unknown {
  if (Array.isArray(input)) {
    return input.map((child) =>
      translateDescriptionEmploymentForV1(child, descriptionLeafIds),
    );
  }
  if (!isRecord(input)) return input;
  const translated = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [
      key,
      translateDescriptionEmploymentForV1(value, descriptionLeafIds),
    ]),
  );
  if (
    input.kind === "text" &&
    input.field === "current_role_description" &&
    typeof input.id === "string"
  ) {
    descriptionLeafIds.add(input.id);
    translated.field = "current_title";
  }
  return translated;
}

function restoreDescriptionLeafV2(
  leaf: StrategyFilterLeafV1,
  descriptionLeafIds: ReadonlySet<string>,
): StrategyFilterLeafV2 {
  return leaf.kind === "text" && descriptionLeafIds.has(leaf.id)
    ? Object.freeze({ ...leaf, field: "current_role_description" as const })
    : leaf;
}

function restoreDescriptionPredicateV2(
  group: StrategyEmploymentPredicateGroupV1,
  descriptionLeafIds: ReadonlySet<string>,
): StrategyEmploymentPredicateGroupV2 {
  return Object.freeze({
    children: Object.freeze(
      group.children.map((child) =>
        "children" in child
          ? restoreDescriptionPredicateV2(child, descriptionLeafIds)
          : (restoreDescriptionLeafV2(
              child,
              descriptionLeafIds,
            ) as StrategyEmploymentFilterLeafV2),
      ),
    ),
    id: group.id,
    kind: group.kind,
  });
}

function restoreDescriptionDocumentV2(
  group: StrategyBooleanGroupV1,
  descriptionLeafIds: ReadonlySet<string>,
): StrategyBooleanGroupV2 {
  return Object.freeze({
    children: Object.freeze(
      group.children.map((child) => {
        if ("children" in child) {
          return restoreDescriptionDocumentV2(child, descriptionLeafIds);
        }
        if (child.kind === "same_employment") {
          return Object.freeze({
            id: child.id,
            kind: child.kind,
            predicate: restoreDescriptionPredicateV2(
              child.predicate,
              descriptionLeafIds,
            ),
            scope: child.scope,
          });
        }
        return restoreDescriptionLeafV2(child, descriptionLeafIds);
      }),
    ),
    id: group.id,
    kind: group.kind,
  });
}

/**
 * Normalize Filters V2. Its sole semantic delta is that current-role
 * description participates in the same current-employment correlation rules
 * as title, company, headcount, tenure and primary-role predicates.
 */
export function normalizeStrategyFiltersV2(
  input: unknown,
): StrategyValidationResult<StrategyFiltersV2> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "root", "hardConstraints"]) ||
    input.schemaVersion !== strategyFiltersSchemaVersionV2
  ) {
    return invalid("strategy_filters_invalid", "filters");
  }
  const descriptionLeafIds = new Set<string>();
  const translated = translateDescriptionEmploymentForV1(
    { ...input, schemaVersion: strategyFiltersSchemaVersion },
    descriptionLeafIds,
  );
  const normalized = normalizeStrategyFiltersV1(translated);
  if (!normalized.ok) return normalized;
  return valid(
    Object.freeze({
      hardConstraints: Object.freeze(
        normalized.value.hardConstraints.map((constraint) =>
          constraint.kind === "same_employment_hard"
            ? Object.freeze({
                hardLeafIds: constraint.hardLeafIds,
                id: constraint.id,
                kind: constraint.kind,
                predicate: restoreDescriptionPredicateV2(
                  constraint.predicate,
                  descriptionLeafIds,
                ),
                scope: constraint.scope,
              })
            : restoreDescriptionLeafV2(constraint, descriptionLeafIds),
        ),
      ),
      root: restoreDescriptionDocumentV2(
        normalized.value.root,
        descriptionLeafIds,
      ),
      schemaVersion: strategyFiltersSchemaVersionV2,
    }),
  );
}

function logicalHardLeafIds(
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3,
): readonly FilterKey[] {
  return filters.hardConstraints.flatMap((clause) =>
    clause.kind === "same_employment_hard" ? clause.hardLeafIds : [clause.id],
  );
}

export function deriveStrategyWeightLabel(
  effect: Exclude<StrategyCriterionEffectV1, "hard_exclude">,
  magnitude: StrategyCriterionMagnitudeV1,
): StrategyCriterionWeightLabelV1 {
  if (magnitude === 1) return "low";
  if (magnitude === 2) return "medium";
  return effect === "penalty" ? "heavy" : "high";
}

/** Normalize Criteria and prove its hard-exclusion partition against Filters. */
export function normalizeStrategyCriteriaV1(
  input: unknown,
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3,
): StrategyValidationResult<StrategyCriteriaV1> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "items"]) ||
    input.schemaVersion !== strategyCriteriaSchemaVersion ||
    !Array.isArray(input.items) ||
    input.items.length < 1 ||
    input.items.length > 20
  ) {
    return invalid("strategy_criteria_invalid", "criteria");
  }

  const expectedHardIds = new Set(logicalHardLeafIds(filters));
  const referencedHardIds = new Set<string>();
  const criterionIds = new Set<string>();
  const items: StrategyCriterionV1[] = [];
  let positiveCount = 0;

  for (const [index, rawItem] of input.items.entries()) {
    const path = `criteria.items.${index}`;
    if (
      !isRecord(rawItem) ||
      !hasExactKeys(rawItem, [
        "id",
        "label",
        "description",
        "effect",
        "magnitude",
        "weightLabel",
        "hardConstraintFilterIds",
        "ordinal",
      ]) ||
      !Array.isArray(rawItem.hardConstraintFilterIds) ||
      rawItem.ordinal !== index
    ) {
      return invalid("strategy_criteria_invalid", path);
    }
    const id = normalizeKey(rawItem.id);
    const label = normalizeBoundedText(rawItem.label, 120);
    const description = normalizeBoundedText(rawItem.description, 500);
    if (
      id === null ||
      criterionIds.has(id) ||
      label === null ||
      description === null ||
      executableTextPattern.test(label) ||
      executableTextPattern.test(description) ||
      (rawItem.effect !== "positive" &&
        rawItem.effect !== "penalty" &&
        rawItem.effect !== "hard_exclude")
    ) {
      return invalid("strategy_criteria_invalid", path);
    }
    criterionIds.add(id);

    const hardConstraintFilterIds: string[] = [];
    const localHardIds = new Set<string>();
    for (const [
      hardIndex,
      rawId,
    ] of rawItem.hardConstraintFilterIds.entries()) {
      const hardId = normalizeKey(rawId);
      if (
        hardId === null ||
        localHardIds.has(hardId) ||
        referencedHardIds.has(hardId) ||
        !expectedHardIds.has(hardId)
      ) {
        return invalid(
          "strategy_hard_leaf_partition_invalid",
          `${path}.hardConstraintFilterIds.${hardIndex}`,
        );
      }
      localHardIds.add(hardId);
      referencedHardIds.add(hardId);
      hardConstraintFilterIds.push(hardId);
    }
    hardConstraintFilterIds.sort(compareUtf8);

    let magnitude: StrategyCriterionMagnitudeV1 | null = null;
    let weightLabel: StrategyCriterionWeightLabelV1 | null = null;
    if (rawItem.effect === "hard_exclude") {
      if (
        rawItem.magnitude !== null ||
        rawItem.weightLabel !== null ||
        hardConstraintFilterIds.length === 0
      ) {
        return invalid("strategy_criteria_invalid", path);
      }
    } else {
      if (
        rawItem.magnitude !== 1 &&
        rawItem.magnitude !== 2 &&
        rawItem.magnitude !== 3
      ) {
        return invalid("strategy_criteria_invalid", path);
      }
      magnitude = rawItem.magnitude;
      weightLabel = deriveStrategyWeightLabel(rawItem.effect, magnitude);
      if (
        rawItem.weightLabel !== weightLabel ||
        hardConstraintFilterIds.length !== 0
      ) {
        return invalid("strategy_criteria_invalid", path);
      }
      if (rawItem.effect === "positive") positiveCount += 1;
    }

    items.push(
      Object.freeze({
        description,
        effect: rawItem.effect,
        hardConstraintFilterIds: Object.freeze(hardConstraintFilterIds),
        id,
        label,
        magnitude,
        ordinal: index,
        weightLabel,
      }),
    );
  }

  if (positiveCount === 0) {
    return invalid("strategy_positive_criterion_required", "criteria.items");
  }
  if (
    referencedHardIds.size !== expectedHardIds.size ||
    [...expectedHardIds].some((id) => !referencedHardIds.has(id))
  ) {
    return invalid("strategy_hard_leaf_partition_invalid", "criteria.items");
  }

  return valid(
    Object.freeze({
      items: Object.freeze(items),
      schemaVersion: strategyCriteriaSchemaVersion,
    }),
  );
}

/** Normalize both blocks and enforce their cross-block invariants. */
export function normalizeStrategyContentV1(
  input: unknown,
): StrategyValidationResult<StrategyContentV1> {
  if (!isRecord(input) || !hasExactKeys(input, ["filters", "criteria"])) {
    return invalid("strategy_content_invalid", "content");
  }
  const filters = normalizeStrategyFiltersV1(input.filters);
  if (!filters.ok) return filters;
  const criteria = normalizeStrategyCriteriaV1(input.criteria, filters.value);
  if (!criteria.ok) return criteria;
  return valid(
    Object.freeze({ criteria: criteria.value, filters: filters.value }),
  );
}

/** Normalize complete Strategy content carrying the Filters V2 contract. */
export function normalizeStrategyContentV2(
  input: unknown,
): StrategyValidationResult<StrategyContentV2> {
  if (!isRecord(input) || !hasExactKeys(input, ["filters", "criteria"])) {
    return invalid("strategy_content_invalid", "content");
  }
  const filters = normalizeStrategyFiltersV2(input.filters);
  if (!filters.ok) return filters;
  const criteria = normalizeStrategyCriteriaV1(input.criteria, filters.value);
  if (!criteria.ok) return criteria;
  return valid(
    Object.freeze({ criteria: criteria.value, filters: filters.value }),
  );
}

/** Normalize complete Strategy content carrying the Filters V3 contract. */
export function normalizeStrategyContentV3(
  input: unknown,
): StrategyValidationResult<StrategyContentV3> {
  if (!isRecord(input) || !hasExactKeys(input, ["filters", "criteria"])) {
    return invalid("strategy_content_invalid", "content");
  }
  const filters = normalizeStrategyFiltersV3(input.filters);
  if (!filters.ok) return filters;
  const criteria = normalizeStrategyCriteriaV1(input.criteria, filters.value);
  if (!criteria.ok) return criteria;
  return valid(
    Object.freeze({ criteria: criteria.value, filters: filters.value }),
  );
}

/** Carry reviewed V2 content to V3 with byte-identical leaves and Criteria. */
export function upgradeStrategyContentV2ToV3(
  content: StrategyContentV2,
): StrategyValidationResult<StrategyContentV3> {
  const current = normalizeStrategyContentV2(content);
  if (!current.ok) return current;
  const filters = upgradeStrategyFiltersV2ToV3(current.value.filters);
  if (!filters.ok) return filters;
  return normalizeStrategyContentV3({
    criteria: current.value.criteria,
    filters: filters.value,
  });
}

/** Normalize content for the exact Filters schema version it declares. */
export function normalizeStrategyContentForFiltersSchemaVersion(
  input: unknown,
  filtersSchemaVersion: number,
): StrategyValidationResult<
  StrategyContentV1 | StrategyContentV2 | StrategyContentV3
> {
  switch (filtersSchemaVersion) {
    case strategyFiltersSchemaVersion:
      return normalizeStrategyContentV1(input);
    case strategyFiltersSchemaVersionV2:
      return normalizeStrategyContentV2(input);
    case strategyFiltersSchemaVersionV3:
      return normalizeStrategyContentV3(input);
    default:
      return invalid("strategy_filters_invalid", "filters");
  }
}

function strategyItemOrder(
  content: StrategyContentV1 | StrategyContentV2 | StrategyContentV3,
): readonly Readonly<{
  block: StrategyContentBlock;
  itemKey: string;
}>[] {
  const filterKeys: Readonly<{
    block: "filters";
    itemKey: string;
  }>[] = [];
  const visit = (value: unknown): void => {
    if (!isRecord(value)) return;
    if (
      typeof value.kind === "string" &&
      !["all", "any", "same_employment", "same_employment_hard"].includes(
        value.kind,
      ) &&
      typeof value.id === "string"
    ) {
      filterKeys.push(
        Object.freeze({ block: "filters" as const, itemKey: value.id }),
      );
      return;
    }
    if (Array.isArray(value.children)) value.children.forEach(visit);
    if (isRecord(value.predicate)) visit(value.predicate);
  };
  visit(content.filters.root);
  content.filters.hardConstraints.forEach(visit);
  const criterionKeys = content.criteria.items.map((item) =>
    Object.freeze({ block: "criteria" as const, itemKey: item.id }),
  );
  return Object.freeze(
    [...filterKeys, ...criterionKeys].sort((left, right) => {
      if (left.block !== right.block) {
        return left.block === "filters" ? -1 : 1;
      }
      return compareUtf8(left.itemKey, right.itemKey);
    }),
  );
}

/**
 * Validate complete, ordered lineage. Generation may cite only either Brain;
 * human channels can additionally cite their exact normalized reason/message.
 */
function normalizeStrategyGroundingManifest(
  input: unknown,
  content: StrategyContentV1 | StrategyContentV2 | StrategyContentV3,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, ["schemaVersion", "entries"]) ||
    input.schemaVersion !== strategyGroundingSchemaVersion ||
    !Array.isArray(input.entries)
  ) {
    return invalid("strategy_grounding_invalid", "grounding");
  }
  const expected = strategyItemOrder(content);
  if (input.entries.length !== expected.length) {
    return invalid("strategy_grounding_invalid", "grounding.entries");
  }
  const entries: StrategyGroundingEntryV1[] = [];
  const inputByIdentity = new Map<string, unknown>();
  for (const rawEntry of input.entries) {
    if (
      !isRecord(rawEntry) ||
      typeof rawEntry.block !== "string" ||
      typeof rawEntry.itemKey !== "string"
    ) {
      return invalid("strategy_grounding_invalid", "grounding.entries");
    }
    const identity = `${rawEntry.block}\u0000${rawEntry.itemKey}`;
    if (inputByIdentity.has(identity)) {
      return invalid("strategy_grounding_invalid", "grounding.entries");
    }
    inputByIdentity.set(identity, rawEntry);
  }
  for (const [index, expectedEntry] of expected.entries()) {
    const identity = `${expectedEntry.block}\u0000${expectedEntry.itemKey}`;
    const rawEntry = inputByIdentity.get(identity);
    const path = `grounding.entries.${index}`;
    if (
      !isRecord(rawEntry) ||
      !hasExactKeys(rawEntry, ["block", "itemKey", "sources"]) ||
      typeof rawEntry.block !== "string" ||
      !contentBlockSet.has(rawEntry.block) ||
      rawEntry.block !== expectedEntry.block ||
      rawEntry.itemKey !== expectedEntry.itemKey ||
      !Array.isArray(rawEntry.sources) ||
      rawEntry.sources.length < 1 ||
      rawEntry.sources.length > 20
    ) {
      return invalid("strategy_grounding_invalid", path);
    }
    const sources: StrategyGroundingSourceV1[] = [];
    const sourceIdentities = new Set<string>();
    for (const [sourceIndex, rawSource] of rawEntry.sources.entries()) {
      const sourcePath = `${path}.sources.${sourceIndex}`;
      if (
        !isRecord(rawSource) ||
        !hasExactKeys(rawSource, [
          "sourceKind",
          "sourceKey",
          "contentChecksum",
        ]) ||
        typeof rawSource.sourceKind !== "string" ||
        !contentSourceKindSet.has(rawSource.sourceKind) ||
        typeof rawSource.contentChecksum !== "string" ||
        !checksumPattern.test(rawSource.contentChecksum)
      ) {
        return invalid("strategy_grounding_invalid", sourcePath);
      }
      const sourceKey = normalizeBoundedText(rawSource.sourceKey, 200);
      if (
        sourceKey === null ||
        (creationChannel === "brain_generation" &&
          rawSource.sourceKind !== "role_brain_item" &&
          rawSource.sourceKind !== "company_brain_item")
      ) {
        return invalid("strategy_grounding_invalid", sourcePath);
      }
      const sourceIdentity = `${rawSource.sourceKind}\u0000${sourceKey}\u0000${rawSource.contentChecksum}`;
      if (sourceIdentities.has(sourceIdentity)) {
        return invalid("strategy_grounding_invalid", sourcePath);
      }
      sourceIdentities.add(sourceIdentity);
      sources.push(
        Object.freeze({
          contentChecksum: rawSource.contentChecksum,
          sourceKey,
          sourceKind: rawSource.sourceKind as StrategyContentSourceKindV1,
        }),
      );
    }
    entries.push(
      Object.freeze({
        block: expectedEntry.block,
        itemKey: expectedEntry.itemKey,
        sources: Object.freeze(sources),
      }),
    );
  }
  return valid(
    Object.freeze({
      entries: Object.freeze(entries),
      schemaVersion: strategyGroundingSchemaVersion,
    }),
  );
}

export function normalizeStrategyGroundingManifestV1(
  input: unknown,
  content: StrategyContentV1,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  return normalizeStrategyGroundingManifest(input, content, creationChannel);
}

export function normalizeStrategyGroundingManifestV2(
  input: unknown,
  content: StrategyContentV2,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  return normalizeStrategyGroundingManifest(input, content, creationChannel);
}

export function normalizeStrategyGroundingManifestV3(
  input: unknown,
  content: StrategyContentV3,
  creationChannel?: StrategyCreationChannel,
): StrategyValidationResult<StrategyGroundingManifestV1> {
  return normalizeStrategyGroundingManifest(input, content, creationChannel);
}

function canonicalJsonValue(value: unknown): string {
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("Non-finite canonical number");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonValue(item)).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort(compareUtf8);
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJsonValue(value[key])}`)
      .join(",")}}`;
  }
  throw new TypeError("Unsupported canonical JSON value");
}

/** Recursively render JSON with UTF-8/C-ordered object keys and compact syntax. */
export function canonicalStrategyJson(value: unknown): string {
  return canonicalJsonValue(value);
}

function normalizeMappingContractId(value: string): string {
  const normalized = normalizeBoundedText(value, 200);
  if (normalized === null || normalized !== value) {
    throw new TypeError("Invalid Strategy mapping contract ID");
  }
  return normalized;
}

/** Stable JSON hashed by both TypeScript and PostgreSQL Strategy writers. */
export function canonicalStrategyContentJson(
  content: StrategyContentV1,
  mappingContractId: string,
): string {
  const normalized = normalizeStrategyContentV1(content);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  return canonicalJsonValue({
    content: normalized.value,
    mappingContractId: normalizeMappingContractId(mappingContractId),
    schemaVersion: strategyContentSchemaVersion,
  });
}

/** Stable JSON for Strategy content carrying Filters V2. */
export function canonicalStrategyContentJsonV2(
  content: StrategyContentV2,
  mappingContractId: string,
): string {
  const normalized = normalizeStrategyContentV2(content);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  return canonicalJsonValue({
    content: normalized.value,
    mappingContractId: normalizeMappingContractId(mappingContractId),
    schemaVersion: strategyContentSchemaVersion,
  });
}

/** Stable JSON for the ordered leaf/item lineage manifest. */
export function canonicalStrategyGroundingJson(
  grounding: StrategyGroundingManifestV1,
): string {
  const entries = [...grounding.entries].sort((left, right) => {
    if (left.block !== right.block) return left.block === "filters" ? -1 : 1;
    return compareUtf8(left.itemKey, right.itemKey);
  });
  return canonicalJsonValue({ ...grounding, entries });
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function checksumStrategyContentV1(
  content: StrategyContentV1,
  mappingContractId: string,
): Promise<string> {
  return sha256Hex(canonicalStrategyContentJson(content, mappingContractId));
}

export async function checksumStrategyContentV2(
  content: StrategyContentV2,
  mappingContractId: string,
): Promise<string> {
  return sha256Hex(canonicalStrategyContentJsonV2(content, mappingContractId));
}

/** Stable JSON for Strategy content carrying Filters V3. */
export function canonicalStrategyContentJsonV3(
  content: StrategyContentV3,
  mappingContractId: string,
): string {
  const normalized = normalizeStrategyContentV3(content);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  return canonicalJsonValue({
    content: normalized.value,
    mappingContractId: normalizeMappingContractId(mappingContractId),
    schemaVersion: strategyContentSchemaVersion,
  });
}

export async function checksumStrategyContentV3(
  content: StrategyContentV3,
  mappingContractId: string,
): Promise<string> {
  return sha256Hex(canonicalStrategyContentJsonV3(content, mappingContractId));
}

export async function checksumStrategyGroundingV1(
  grounding: StrategyGroundingManifestV1,
): Promise<string> {
  return sha256Hex(canonicalStrategyGroundingJson(grounding));
}

export function normalizeStrategyReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "")
    .normalize("NFC")
    .replace(/\p{White_Space}+/gu, " ");
  const length = codePointLength(normalized);
  return length >= 1 &&
    length <= strategyAgentMemberMessageMaximumCodePoints &&
    !disallowedTextPattern.test(normalized)
    ? normalized
    : null;
}

/** Canonicalize a Member chat message using the exact persisted reason rule. */
export function normalizeStrategyAgentMemberMessage(
  value: unknown,
): string | null {
  return normalizeStrategyReason(value);
}

const displayFieldLabels = Object.freeze({
  any_company_domain: "company domain in any employment",
  any_company_industry: "company industry in any employment",
  any_company_name: "company in any employment",
  any_title: "title in any employment",
  current_company_domain: "current company domain",
  current_company_headcount: "current company headcount",
  current_company_industry: "current company industry",
  current_company_name: "current company",
  current_company_type: "current company type",
  current_role_description: "current role description",
  current_role_is_primary: "current role is primary",
  current_role_tenure: "current role tenure",
  current_title: "current title",
  headline: "headline",
  past_company_domain: "past company domain",
  past_company_industry: "past company industry",
  past_company_name: "past company",
  past_title: "past title",
  person_city: "city",
  person_country: "country",
  person_location: "location",
  person_region: "region",
  profile_summary: "profile summary",
  skill: "skill",
} as const satisfies Record<StrategyFilterLeafV1["field"], string>);

function quoted(value: string): string {
  return JSON.stringify(value);
}

const displayFieldLabelsV3 = Object.freeze({
  ...displayFieldLabels,
  any_function: "function in any employment",
  any_seniority: "seniority in any employment",
  current_company_status: "current company status",
  current_company_tenure_years: "current company tenure in years",
  current_function: "current function",
  current_seniority: "current seniority",
  education_field_of_study: "education field of study",
  no_current_employment: "no current employment",
  open_to_work: "open to work",
  past_company_headcount: "past company headcount",
  past_function: "past function",
  past_role_ended_within: "past role ended",
  past_seniority: "past seniority",
  profile_updated_within: "profile updated",
  recently_changed_jobs: "recently changed jobs",
  years_of_experience: "years of experience",
} as const satisfies Record<StrategyFilterLeafV3["field"], string>);

function renderLeaf(leaf: StrategyFilterLeafV3): string {
  const label = displayFieldLabelsV3[leaf.field];
  switch (leaf.kind) {
    case "text":
      return `${label} ${
        leaf.polarity === "exclude"
          ? "excludes phrase"
          : leaf.match === "phrase"
            ? "includes phrase"
            : "includes all words"
      } ${quoted(leaf.value)}`;
    case "set":
      return `${label} ${leaf.polarity === "include" ? "is any of" : "is none of"} ${leaf.values.map(quoted).join(", ")}`;
    case "enum_set":
      return `${label} is any of ${leaf.values.map(quoted).join(", ")}`;
    case "integer_bound":
      return `${label} ${leaf.comparison} ${leaf.value}`;
    case "tenure_months":
      return `${label} ${leaf.comparison} ${leaf.months} months`;
    case "recency_months":
      return `${label} within ${leaf.months} months`;
    case "radius": {
      const center =
        leaf.center.kind === "label"
          ? quoted(leaf.center.value)
          : `${leaf.center.latitude},${leaf.center.longitude}`;
      return `${label} is ${leaf.relation} ${leaf.radiusKm} km of ${center}`;
    }
    case "boolean":
      return label;
  }
}

function renderPredicate(group: StrategyEmploymentPredicateGroupV3): string {
  const joiner = group.kind === "all" ? " AND " : " OR ";
  return `(${group.children
    .map((child) =>
      child.kind === "all" || child.kind === "any"
        ? renderPredicate(child as StrategyEmploymentPredicateGroupV3)
        : renderLeaf(child as StrategyEmploymentFilterLeafV3),
    )
    .join(joiner)})`;
}

function renderDocumentGroup(group: StrategyBooleanGroupV3): string {
  const joiner = group.kind === "all" ? " AND " : " OR ";
  return `(${group.children
    .map((child) => {
      if (child.kind === "all" || child.kind === "any") {
        return renderDocumentGroup(child as StrategyBooleanGroupV3);
      }
      if (child.kind === "same_employment") {
        return `same ${child.scope} employment ${renderPredicate(child.predicate)}`;
      }
      return renderLeaf(child as StrategyFilterLeafV3);
    })
    .join(joiner)})`;
}

export function renderStrategyFiltersV3(filters: StrategyFiltersV3): string {
  const normalized = normalizeStrategyFiltersV3(filters);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  const lines = [`Targeting: ${renderDocumentGroup(normalized.value.root)}`];
  for (const clause of normalized.value.hardConstraints) {
    lines.push(
      `Hard constraint: ${
        clause.kind === "same_employment_hard"
          ? `same ${clause.scope} employment ${renderPredicate(clause.predicate)} [hard: ${clause.hardLeafIds.join(", ")}]`
          : renderLeaf(clause)
      }`,
    );
  }
  for (const route of normalized.value.routes ?? []) {
    if (route.kind === "ranked") {
      lines.push(
        `Route: ${quoted(route.intent)} ranks ${route.childId} by relevance to ${quoted(route.query)} for ${route.share}% of the batch`,
      );
      continue;
    }
    const base = `Route: ${quoted(route.intent)} retrieves ${route.childId} by ${route.sort} for ${route.share}% of the batch`;
    lines.push(
      route.kind === "company_cohort"
        ? `${base} ${renderCompanyCohortRouteV3(route)}`
        : base,
    );
  }
  return lines.join("\n");
}

/**
 * One deterministic clause per cohort route. The database renderer mirrors it
 * byte for byte, so absent bounds are omitted rather than printed as null.
 */
function renderCompanyCohortRouteV3(route: StrategyCompanyCohortRouteV3) {
  const query = route.companyQuery;
  const anchors: string[] = [];
  if (query.companyNames.length > 0) {
    anchors.push(`names ${query.companyNames.map(quoted).join(", ")}`);
  }
  if (query.companyDomains.length > 0) {
    anchors.push(`domains ${query.companyDomains.join(", ")}`);
  }
  if (query.industries.length > 0) {
    anchors.push(`industries ${query.industries.map(quoted).join(", ")}`);
  }
  const clauses: string[] = [];
  if (query.headcountTotal?.minimum != null) {
    clauses.push(`headcount at least ${query.headcountTotal.minimum}`);
  }
  if (query.headcountTotal?.maximum != null) {
    clauses.push(`headcount at most ${query.headcountTotal.maximum}`);
  }
  if (query.headcountGrowth !== null) {
    clauses.push(
      `${query.headcountGrowth.window} headcount growth ${
        query.headcountGrowth.comparison === "gte" ? "at least" : "at most"
      } ${query.headcountGrowth.percent}%`,
    );
  }
  if (query.acquisitionStatus !== null) {
    clauses.push(`acquisition status ${query.acquisitionStatus}`);
  }
  if (query.lastFundraiseBeforeMonths !== null) {
    clauses.push(
      `last fundraise more than ${query.lastFundraiseBeforeMonths} months ago`,
    );
  }
  const cohort = `one of up to ${query.companyLimit} companies`;
  const who =
    route.employment === "current"
      ? `currently at ${cohort}`
      : `who left ${cohort} within ${route.leftWithinMonths} months`;
  const bounds = clauses.length === 0 ? "" : ` and ${clauses.join("; ")}`;
  return `from people ${who} with any of ${anchors.join("; ")}${bounds}`;
}

export function renderStrategyFiltersV1(filters: StrategyFiltersV1): string {
  const normalized = normalizeStrategyFiltersV1(filters);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  const lines = [`Targeting: ${renderDocumentGroup(normalized.value.root)}`];
  for (const clause of normalized.value.hardConstraints) {
    lines.push(
      `Hard constraint: ${
        clause.kind === "same_employment_hard"
          ? `same ${clause.scope} employment ${renderPredicate(clause.predicate)} [hard: ${clause.hardLeafIds.join(", ")}]`
          : renderLeaf(clause)
      }`,
    );
  }
  return lines.join("\n");
}

export function renderStrategyFiltersV2(filters: StrategyFiltersV2): string {
  const normalized = normalizeStrategyFiltersV2(filters);
  if (!normalized.ok) throw new TypeError(normalized.error.code);
  const root = normalized.value.root as unknown as StrategyBooleanGroupV1;
  const lines = [`Targeting: ${renderDocumentGroup(root)}`];
  for (const clause of normalized.value.hardConstraints) {
    lines.push(
      `Hard constraint: ${
        clause.kind === "same_employment_hard"
          ? `same ${clause.scope} employment ${renderPredicate(
              clause.predicate as unknown as StrategyEmploymentPredicateGroupV1,
            )} [hard: ${clause.hardLeafIds.join(", ")}]`
          : renderLeaf(clause)
      }`,
    );
  }
  return lines.join("\n");
}

export function renderStrategyCriteriaV1(criteria: StrategyCriteriaV1): string {
  return criteria.items
    .map((item) => {
      const effect =
        item.effect === "hard_exclude"
          ? `hard exclude: ${item.hardConstraintFilterIds.join(", ")}`
          : `${item.effect}: ${item.weightLabel}`;
      return `${item.ordinal + 1}. [${effect}] ${item.label} — ${item.description}`;
    })
    .join("\n");
}

export type StrategyBlockDiffV1 = Readonly<{
  afterCanonicalJson: string;
  beforeCanonicalJson: string;
  block: StrategyContentBlock;
}>;

export type StrategyContentComparison =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      normalizedContent: StrategyContentV1;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "changed";
      normalizedContent: StrategyContentV1;
    }>;

export type StrategyContentComparisonV2 =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      normalizedContent: StrategyContentV2;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "changed";
      normalizedContent: StrategyContentV2;
    }>;

export function compareStrategyContentV1(
  current: StrategyContentV1,
  proposed: unknown,
): StrategyValidationResult<StrategyContentComparison> {
  const normalizedCurrent = normalizeStrategyContentV1(current);
  const normalizedProposed = normalizeStrategyContentV1(proposed);
  if (!normalizedCurrent.ok) return normalizedCurrent;
  if (!normalizedProposed.ok) return normalizedProposed;
  const diffs: StrategyBlockDiffV1[] = [];
  for (const block of strategyContentBlocks) {
    const beforeCanonicalJson = canonicalJsonValue(
      normalizedCurrent.value[block],
    );
    const afterCanonicalJson = canonicalJsonValue(
      normalizedProposed.value[block],
    );
    if (beforeCanonicalJson !== afterCanonicalJson) {
      diffs.push(
        Object.freeze({ afterCanonicalJson, beforeCanonicalJson, block }),
      );
    }
  }
  if (diffs.length === 0) {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        normalizedContent: normalizedProposed.value,
      }),
    );
  }
  return valid(
    Object.freeze({
      changedBlocks: Object.freeze(diffs.map((diff) => diff.block)),
      diffs: Object.freeze(diffs),
      kind: "changed" as const,
      normalizedContent: normalizedProposed.value,
    }),
  );
}

export function compareStrategyContentV2(
  current: StrategyContentV2,
  proposed: unknown,
): StrategyValidationResult<StrategyContentComparisonV2> {
  const normalizedCurrent = normalizeStrategyContentV2(current);
  const normalizedProposed = normalizeStrategyContentV2(proposed);
  if (!normalizedCurrent.ok) return normalizedCurrent;
  if (!normalizedProposed.ok) return normalizedProposed;
  const diffs: StrategyBlockDiffV1[] = [];
  for (const block of strategyContentBlocks) {
    const beforeCanonicalJson = canonicalJsonValue(
      normalizedCurrent.value[block],
    );
    const afterCanonicalJson = canonicalJsonValue(
      normalizedProposed.value[block],
    );
    if (beforeCanonicalJson !== afterCanonicalJson) {
      diffs.push(
        Object.freeze({ afterCanonicalJson, beforeCanonicalJson, block }),
      );
    }
  }
  if (diffs.length === 0) {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        normalizedContent: normalizedProposed.value,
      }),
    );
  }
  return valid(
    Object.freeze({
      changedBlocks: Object.freeze(diffs.map((diff) => diff.block)),
      diffs: Object.freeze(diffs),
      kind: "changed" as const,
      normalizedContent: normalizedProposed.value,
    }),
  );
}

export type StrategyDirectEditEvaluation =
  | Readonly<{
      changedBlocks: readonly [];
      content: StrategyContentV1;
      edit: StrategyDirectEditV1;
      kind: "no_change";
      reason: string;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      content: StrategyContentV1;
      diffs: readonly StrategyBlockDiffV1[];
      edit: StrategyDirectEditV1;
      kind: "changed";
      reason: string;
    }>;

type SameEmploymentNode = StrategySameEmploymentGroupV1;

function criterionWithoutOrdinal(
  criterion: StrategyCriterionV1,
): Readonly<Omit<StrategyCriterionV1, "ordinal">> {
  return Object.freeze({
    description: criterion.description,
    effect: criterion.effect,
    hardConstraintFilterIds: criterion.hardConstraintFilterIds,
    id: criterion.id,
    label: criterion.label,
    magnitude: criterion.magnitude,
    weightLabel: criterion.weightLabel,
  });
}

function hardCriteriaProjection(
  criteria: StrategyCriteriaV1,
): readonly Readonly<Omit<StrategyCriterionV1, "ordinal">>[] {
  return Object.freeze(
    criteria.items
      .filter((item) => item.effect === "hard_exclude")
      .map(criterionWithoutOrdinal),
  );
}

function nonHardCriteriaAreStable(
  before: StrategyCriteriaV1,
  after: StrategyCriteriaV1,
): boolean {
  const project = (criteria: StrategyCriteriaV1) =>
    criteria.items
      .filter((item) => item.effect !== "hard_exclude")
      .map(criterionWithoutOrdinal);
  return (
    canonicalJsonValue(project(before)) === canonicalJsonValue(project(after))
  );
}

function hardCriterionLinks(criteria: StrategyCriteriaV1): readonly Readonly<{
  hardConstraintFilterIds: readonly FilterKey[];
  id: CriterionKey;
}>[] {
  return Object.freeze(
    criteria.items
      .filter((item) => item.effect === "hard_exclude")
      .map((item) =>
        Object.freeze({
          hardConstraintFilterIds: item.hardConstraintFilterIds,
          id: item.id,
        }),
      )
      .sort((left, right) => compareUtf8(left.id, right.id)),
  );
}

function collectSameEmploymentNodes(
  group: StrategyBooleanGroupV1,
): readonly SameEmploymentNode[] {
  const nodes: SameEmploymentNode[] = [];
  for (const child of group.children) {
    if (child.kind === "all" || child.kind === "any") {
      nodes.push(
        ...collectSameEmploymentNodes(child as StrategyBooleanGroupV1),
      );
    } else if (child.kind === "same_employment") {
      nodes.push(child);
    }
  }
  return Object.freeze(nodes);
}

function removeSameEmploymentNode(
  group: StrategyBooleanGroupV1,
  nodeId: string,
): Readonly<{
  count: number;
  root: StrategyBooleanGroupV1;
}> {
  let count = 0;
  const children: StrategyBooleanGroupV1["children"][number][] = [];
  for (const child of group.children) {
    if (child.kind === "same_employment" && child.id === nodeId) {
      count += 1;
      continue;
    }
    if (child.kind === "all" || child.kind === "any") {
      const nested = removeSameEmploymentNode(
        child as StrategyBooleanGroupV1,
        nodeId,
      );
      count += nested.count;
      children.push(nested.root);
      continue;
    }
    children.push(child);
  }
  return Object.freeze({
    count,
    root: Object.freeze({
      children: Object.freeze(children),
      id: group.id,
      kind: group.kind,
    }),
  });
}

function movedNodeMatchesHardConstraint(
  node: SameEmploymentNode,
  constraint: StrategyHardConstraintV1,
): constraint is StrategySameEmploymentHardConstraintV1 {
  return (
    constraint.kind === "same_employment_hard" &&
    constraint.id === node.id &&
    constraint.scope === node.scope &&
    canonicalJsonValue(constraint.predicate) ===
      canonicalJsonValue(node.predicate)
  );
}

function hardConstraintsWithout(
  filters: StrategyFiltersV1,
  id: string,
): readonly StrategyHardConstraintV1[] {
  return Object.freeze(
    filters.hardConstraints.filter((constraint) => constraint.id !== id),
  );
}

function isExactSameEmploymentMove(
  before: StrategyFiltersV1,
  after: StrategyFiltersV1,
): boolean {
  const forwardMatches = collectSameEmploymentNodes(before.root).filter(
    (node) => {
      const moved = after.hardConstraints.find((constraint) =>
        movedNodeMatchesHardConstraint(node, constraint),
      );
      if (moved === undefined) return false;
      const removed = removeSameEmploymentNode(before.root, node.id);
      return (
        removed.count === 1 &&
        canonicalJsonValue(removed.root) === canonicalJsonValue(after.root) &&
        canonicalJsonValue(hardConstraintsWithout(before, node.id)) ===
          canonicalJsonValue(hardConstraintsWithout(after, node.id))
      );
    },
  );
  const reverseMatches = collectSameEmploymentNodes(after.root).filter(
    (node) => {
      const moved = before.hardConstraints.find((constraint) =>
        movedNodeMatchesHardConstraint(node, constraint),
      );
      if (moved === undefined) return false;
      const removed = removeSameEmploymentNode(after.root, node.id);
      return (
        removed.count === 1 &&
        canonicalJsonValue(removed.root) === canonicalJsonValue(before.root) &&
        canonicalJsonValue(hardConstraintsWithout(before, node.id)) ===
          canonicalJsonValue(hardConstraintsWithout(after, node.id))
      );
    },
  );
  return forwardMatches.length + reverseMatches.length === 1;
}

function isBoundedHardExclusionBundle(
  before: StrategyContentV1,
  after: StrategyContentV1,
): boolean {
  if (
    canonicalJsonValue(before.filters.hardConstraints) ===
      canonicalJsonValue(after.filters.hardConstraints) ||
    canonicalJsonValue(hardCriteriaProjection(before.criteria)) ===
      canonicalJsonValue(hardCriteriaProjection(after.criteria)) ||
    !nonHardCriteriaAreStable(before.criteria, after.criteria)
  ) {
    return false;
  }
  if (
    canonicalJsonValue(before.filters.root) ===
    canonicalJsonValue(after.filters.root)
  ) {
    return true;
  }
  return isExactSameEmploymentMove(before.filters, after.filters);
}

function normalizedDirectEdit(
  changeKind: StrategyDirectEditV1["changeKind"],
  content: StrategyContentV1,
): StrategyDirectEditV1 {
  if (changeKind === "filters") {
    return Object.freeze({
      changeKind,
      filters: content.filters,
      schemaVersion: strategyDirectEditSchemaVersion,
    });
  }
  if (changeKind === "criteria") {
    return Object.freeze({
      changeKind,
      criteria: content.criteria,
      schemaVersion: strategyDirectEditSchemaVersion,
    });
  }
  return Object.freeze({
    changeKind,
    criteria: content.criteria,
    filters: content.filters,
    schemaVersion: strategyDirectEditSchemaVersion,
  });
}

/**
 * Reconstruct and validate a direct edit against the exact full base content.
 * The only two-block edit is the mechanically bounded hard-exclusion bundle.
 */
export function evaluateStrategyDirectEditV1(
  base: StrategyContentV1,
  edit: unknown,
  reasonInput: unknown,
): StrategyValidationResult<StrategyDirectEditEvaluation> {
  const normalizedBase = normalizeStrategyContentV1(base);
  if (!normalizedBase.ok) return normalizedBase;
  const reason = normalizeStrategyReason(reasonInput);
  if (reason === null) return invalid("strategy_reason_invalid", "reason");
  if (
    !isRecord(edit) ||
    typeof edit.changeKind !== "string" ||
    edit.schemaVersion !== strategyDirectEditSchemaVersion
  ) {
    return invalid("strategy_direct_edit_invalid", "edit");
  }

  let proposed: unknown;
  if (
    edit.changeKind === "filters" &&
    hasExactKeys(edit, ["changeKind", "filters", "schemaVersion"])
  ) {
    proposed = {
      criteria: normalizedBase.value.criteria,
      filters: edit.filters,
    };
  } else if (
    edit.changeKind === "criteria" &&
    hasExactKeys(edit, ["changeKind", "criteria", "schemaVersion"])
  ) {
    proposed = {
      criteria: edit.criteria,
      filters: normalizedBase.value.filters,
    };
  } else if (
    edit.changeKind === "hard_exclusion_bundle" &&
    hasExactKeys(edit, ["changeKind", "criteria", "filters", "schemaVersion"])
  ) {
    proposed = { criteria: edit.criteria, filters: edit.filters };
  } else {
    return invalid("strategy_direct_edit_invalid", "edit");
  }

  const comparison = compareStrategyContentV1(normalizedBase.value, proposed);
  if (!comparison.ok) return comparison;
  const changeKind = edit.changeKind as StrategyDirectEditV1["changeKind"];
  const normalizedEdit = normalizedDirectEdit(
    changeKind,
    comparison.value.normalizedContent,
  );
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        content: comparison.value.normalizedContent,
        edit: normalizedEdit,
        kind: "no_change" as const,
        reason,
      }),
    );
  }

  const expectedBlocks: readonly StrategyContentBlock[] =
    changeKind === "hard_exclusion_bundle"
      ? strategyContentBlocks
      : Object.freeze([changeKind]);
  if (
    comparison.value.changedBlocks.length !== expectedBlocks.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== expectedBlocks[index],
    ) ||
    (changeKind === "filters" &&
      canonicalJsonValue(normalizedBase.value.filters.hardConstraints) !==
        canonicalJsonValue(
          comparison.value.normalizedContent.filters.hardConstraints,
        )) ||
    (changeKind === "criteria" &&
      canonicalJsonValue(hardCriterionLinks(normalizedBase.value.criteria)) !==
        canonicalJsonValue(
          hardCriterionLinks(comparison.value.normalizedContent.criteria),
        )) ||
    (changeKind === "hard_exclusion_bundle" &&
      !isBoundedHardExclusionBundle(
        normalizedBase.value,
        comparison.value.normalizedContent,
      ))
  ) {
    return invalid("strategy_direct_edit_invalid", "edit.changeKind");
  }

  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      content: comparison.value.normalizedContent,
      diffs: comparison.value.diffs,
      edit: normalizedEdit,
      kind: "changed" as const,
      reason,
    }),
  );
}

function strategyContentItems(
  content: StrategyContentV1 | StrategyContentV2 | StrategyContentV3,
): ReadonlyMap<string, unknown> {
  const items = new Map<string, unknown>();
  const filters = content.filters as StrategyFiltersV1;
  for (const leaf of collectLeavesFromDocument(filters.root)) {
    items.set(`filters\u0000${leaf.id}`, leaf);
  }
  for (const constraint of filters.hardConstraints) {
    if (constraint.kind === "same_employment_hard") {
      for (const leaf of collectLeavesFromPredicate(constraint.predicate)) {
        items.set(`filters\u0000${leaf.id}`, leaf);
      }
    } else {
      items.set(`filters\u0000${constraint.id}`, constraint);
    }
  }
  // An ordinal is a Criterion's rank, so removing or inserting an earlier one
  // renumbers it without changing it; lineage follows the id and content.
  for (const criterion of content.criteria.items) {
    items.set(
      `criteria\u0000${criterion.id}`,
      criterionWithoutOrdinal(criterion),
    );
  }
  return items;
}

export async function checksumStrategyDirectEditReason(
  reasonInput: unknown,
): Promise<string> {
  const reason = normalizeStrategyReason(reasonInput);
  if (reason === null) throw new TypeError("strategy_reason_invalid");
  return sha256Hex(reason);
}

export async function checksumStrategyAgentMemberMessage(
  messageInput: unknown,
): Promise<string> {
  const message = normalizeStrategyAgentMemberMessage(messageInput);
  if (message === null) throw new TypeError("strategy_reason_invalid");
  return sha256Hex(message);
}

async function deriveStrategyHumanGroundingV1(
  input: Readonly<{
    baseContent: StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
    reason: unknown;
  }>,
  source: Readonly<{
    creationChannel: "agent_confirmed" | "direct_edit" | "expansion_confirmed";
    sourceKey: string;
    sourceKind: "human_reason" | "member_message";
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  const filtersSchemaVersion = input.baseContent.filters.schemaVersion;
  const base = normalizeStrategyContentForFiltersSchemaVersion(
    input.baseContent,
    filtersSchemaVersion,
  );
  if (!base.ok) return base;
  const edited = normalizeStrategyContentForFiltersSchemaVersion(
    input.editedContent,
    filtersSchemaVersion,
  );
  if (!edited.ok) return edited;
  const grounding = normalizeStrategyGroundingManifest(
    input.baseGrounding,
    base.value,
  );
  if (!grounding.ok) return grounding;
  const reason = normalizeStrategyReason(input.reason);
  if (reason === null) return invalid("strategy_reason_invalid", "reason");
  const reasonChecksum = await sha256Hex(reason);
  const beforeItems = strategyContentItems(base.value);
  const afterItems = strategyContentItems(edited.value);
  const priorSources = new Map(
    grounding.value.entries.map((entry) => [
      `${entry.block}\u0000${entry.itemKey}`,
      entry.sources,
    ]),
  );
  const entries = strategyItemOrder(edited.value).map((item) => {
    const identity = `${item.block}\u0000${item.itemKey}`;
    const before = beforeItems.get(identity);
    const after = afterItems.get(identity);
    const sources =
      before !== undefined &&
      after !== undefined &&
      canonicalJsonValue(before) === canonicalJsonValue(after)
        ? priorSources.get(identity)
        : undefined;
    return Object.freeze({
      block: item.block,
      itemKey: item.itemKey,
      sources:
        sources ??
        Object.freeze([
          Object.freeze({
            contentChecksum: reasonChecksum,
            sourceKey: source.sourceKey,
            sourceKind: source.sourceKind,
          }),
        ]),
    });
  });
  const manifest = Object.freeze({
    entries: Object.freeze(entries),
    schemaVersion: strategyGroundingSchemaVersion,
  });
  return normalizeStrategyGroundingManifest(
    manifest,
    edited.value,
    source.creationChannel,
  );
}

/** Copy byte-stable item lineage and attribute every changed/new item to reason. */
export async function deriveStrategyDirectEditGroundingV1(
  input: Readonly<{
    baseContent: StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
    reason: unknown;
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  return deriveStrategyHumanGroundingV1(input, {
    creationChannel: "direct_edit",
    sourceKey: strategyDirectEditReasonSourceKey,
    sourceKind: "human_reason",
  });
}

/** Attribute changed proposal items only to the exact originating Member message. */
export async function deriveStrategyAgentConfirmedGroundingV1(
  input: Readonly<{
    baseContent: StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV1 | StrategyContentV2 | StrategyContentV3;
    memberMessage: unknown;
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  return deriveStrategyHumanGroundingV1(
    {
      baseContent: input.baseContent,
      baseGrounding: input.baseGrounding,
      editedContent: input.editedContent,
      reason: input.memberMessage,
    },
    {
      creationChannel: "agent_confirmed",
      sourceKey: strategyAgentMemberMessageSourceKey,
      sourceKind: "member_message",
    },
  );
}

/** Preserve unchanged lineage and attribute only accepted expansion changes. */
export async function deriveStrategyExpansionConfirmedGroundingV2(
  input: Readonly<{
    baseContent: StrategyContentV2 | StrategyContentV3;
    baseGrounding: StrategyGroundingManifestV1;
    editedContent: StrategyContentV2 | StrategyContentV3;
    reason: unknown;
  }>,
): Promise<StrategyValidationResult<StrategyGroundingManifestV1>> {
  return deriveStrategyHumanGroundingV1(input, {
    creationChannel: "expansion_confirmed",
    sourceKey: strategyExpansionReasonSourceKey,
    sourceKind: "human_reason",
  });
}

export type StrategyBlockProposalV1 = Readonly<{
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  filters: StrategyFiltersV1 | null;
  schemaVersion: 1;
}>;

export type StrategyProposalEvaluation =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      proposedContent: StrategyContentV1;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "proposed_change";
      proposedContent: StrategyContentV1;
    }>;

export type StrategyBlockProposalV2 = Readonly<{
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  filters: StrategyFiltersV2 | null;
  schemaVersion: 1;
}>;

export type StrategyProposalEvaluationV2 =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      proposedContent: StrategyContentV2;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "proposed_change";
      proposedContent: StrategyContentV2;
    }>;

/** Rebuild and compare a full after-state; a proposal never applies itself. */
export function evaluateStrategyProposalV1(
  base: StrategyContentV1,
  proposal: unknown,
): StrategyValidationResult<StrategyProposalEvaluation> {
  if (
    !isRecord(proposal) ||
    !hasExactKeys(proposal, [
      "schemaVersion",
      "changedBlocks",
      "filters",
      "criteria",
    ]) ||
    proposal.schemaVersion !== strategyProposalSchemaVersion ||
    !Array.isArray(proposal.changedBlocks) ||
    proposal.changedBlocks.length < 1 ||
    proposal.changedBlocks.length > 2 ||
    proposal.changedBlocks.some(
      (block) => typeof block !== "string" || !contentBlockSet.has(block),
    ) ||
    new Set(proposal.changedBlocks).size !== proposal.changedBlocks.length
  ) {
    return invalid("strategy_proposal_invalid", "proposal");
  }
  const submittedBlocks = proposal.changedBlocks as StrategyContentBlock[];
  const declared = strategyContentBlocks.filter((block) =>
    submittedBlocks.includes(block),
  );
  if (
    declared.some((block, index) => submittedBlocks[index] !== block) ||
    declared.includes("filters") !== (proposal.filters !== null) ||
    declared.includes("criteria") !== (proposal.criteria !== null)
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  const proposed = {
    criteria: declared.includes("criteria") ? proposal.criteria : base.criteria,
    filters: declared.includes("filters") ? proposal.filters : base.filters,
  };
  const comparison = compareStrategyContentV1(base, proposed);
  if (!comparison.ok) return comparison;
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        proposedContent: comparison.value.normalizedContent,
      }),
    );
  }
  if (
    comparison.value.changedBlocks.length !== declared.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== declared[index],
    )
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      diffs: comparison.value.diffs,
      kind: "proposed_change" as const,
      proposedContent: comparison.value.normalizedContent,
    }),
  );
}

/** V1 proposal envelope carrying a complete Filters V2 after-state. */
export function evaluateStrategyProposalV2(
  base: StrategyContentV2,
  proposal: unknown,
): StrategyValidationResult<StrategyProposalEvaluationV2> {
  if (
    !isRecord(proposal) ||
    !hasExactKeys(proposal, [
      "schemaVersion",
      "changedBlocks",
      "filters",
      "criteria",
    ]) ||
    proposal.schemaVersion !== strategyProposalSchemaVersion ||
    !Array.isArray(proposal.changedBlocks) ||
    proposal.changedBlocks.length < 1 ||
    proposal.changedBlocks.length > 2 ||
    proposal.changedBlocks.some(
      (block) => typeof block !== "string" || !contentBlockSet.has(block),
    ) ||
    new Set(proposal.changedBlocks).size !== proposal.changedBlocks.length
  ) {
    return invalid("strategy_proposal_invalid", "proposal");
  }
  const submittedBlocks = proposal.changedBlocks as StrategyContentBlock[];
  const declared = strategyContentBlocks.filter((block) =>
    submittedBlocks.includes(block),
  );
  if (
    declared.some((block, index) => submittedBlocks[index] !== block) ||
    declared.includes("filters") !== (proposal.filters !== null) ||
    declared.includes("criteria") !== (proposal.criteria !== null)
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  const proposed = {
    criteria: declared.includes("criteria") ? proposal.criteria : base.criteria,
    filters: declared.includes("filters") ? proposal.filters : base.filters,
  };
  const comparison = compareStrategyContentV2(base, proposed);
  if (!comparison.ok) return comparison;
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        proposedContent: comparison.value.normalizedContent,
      }),
    );
  }
  if (
    comparison.value.changedBlocks.length !== declared.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== declared[index],
    )
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      diffs: comparison.value.diffs,
      kind: "proposed_change" as const,
      proposedContent: comparison.value.normalizedContent,
    }),
  );
}

export type StrategyContentComparisonV3 =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      normalizedContent: StrategyContentV3;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "changed";
      normalizedContent: StrategyContentV3;
    }>;

export function compareStrategyContentV3(
  current: StrategyContentV3,
  proposed: unknown,
): StrategyValidationResult<StrategyContentComparisonV3> {
  const normalizedCurrent = normalizeStrategyContentV3(current);
  const normalizedProposed = normalizeStrategyContentV3(proposed);
  if (!normalizedCurrent.ok) return normalizedCurrent;
  if (!normalizedProposed.ok) return normalizedProposed;
  const diffs: StrategyBlockDiffV1[] = [];
  for (const block of strategyContentBlocks) {
    const beforeCanonicalJson = canonicalJsonValue(
      normalizedCurrent.value[block],
    );
    const afterCanonicalJson = canonicalJsonValue(
      normalizedProposed.value[block],
    );
    if (beforeCanonicalJson !== afterCanonicalJson) {
      diffs.push(
        Object.freeze({ afterCanonicalJson, beforeCanonicalJson, block }),
      );
    }
  }
  if (diffs.length === 0) {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        normalizedContent: normalizedProposed.value,
      }),
    );
  }
  return valid(
    Object.freeze({
      changedBlocks: Object.freeze(diffs.map((diff) => diff.block)),
      diffs: Object.freeze(diffs),
      kind: "changed" as const,
      normalizedContent: normalizedProposed.value,
    }),
  );
}

export type StrategyBlockProposalV3 = Readonly<{
  changedBlocks: readonly StrategyContentBlock[];
  criteria: StrategyCriteriaV1 | null;
  filters: StrategyFiltersV3 | null;
  schemaVersion: 1;
}>;

export type StrategyProposalEvaluationV3 =
  | Readonly<{
      changedBlocks: readonly [];
      kind: "no_change";
      proposedContent: StrategyContentV3;
    }>
  | Readonly<{
      changedBlocks: readonly StrategyContentBlock[];
      diffs: readonly StrategyBlockDiffV1[];
      kind: "proposed_change";
      proposedContent: StrategyContentV3;
    }>;

/** V1 proposal envelope carrying a complete Filters V3 after-state. */
export function evaluateStrategyProposalV3(
  base: StrategyContentV3,
  proposal: unknown,
): StrategyValidationResult<StrategyProposalEvaluationV3> {
  if (
    !isRecord(proposal) ||
    !hasExactKeys(proposal, [
      "schemaVersion",
      "changedBlocks",
      "filters",
      "criteria",
    ]) ||
    proposal.schemaVersion !== strategyProposalSchemaVersion ||
    !Array.isArray(proposal.changedBlocks) ||
    proposal.changedBlocks.length < 1 ||
    proposal.changedBlocks.length > 2 ||
    proposal.changedBlocks.some(
      (block) => typeof block !== "string" || !contentBlockSet.has(block),
    ) ||
    new Set(proposal.changedBlocks).size !== proposal.changedBlocks.length
  ) {
    return invalid("strategy_proposal_invalid", "proposal");
  }
  const submittedBlocks = proposal.changedBlocks as StrategyContentBlock[];
  const declared = strategyContentBlocks.filter((block) =>
    submittedBlocks.includes(block),
  );
  if (
    declared.some((block, index) => submittedBlocks[index] !== block) ||
    declared.includes("filters") !== (proposal.filters !== null) ||
    declared.includes("criteria") !== (proposal.criteria !== null)
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  const proposed = {
    criteria: declared.includes("criteria") ? proposal.criteria : base.criteria,
    filters: declared.includes("filters") ? proposal.filters : base.filters,
  };
  const comparison = compareStrategyContentV3(base, proposed);
  if (!comparison.ok) return comparison;
  if (comparison.value.kind === "no_change") {
    return valid(
      Object.freeze({
        changedBlocks: Object.freeze([] as const),
        kind: "no_change" as const,
        proposedContent: comparison.value.normalizedContent,
      }),
    );
  }
  if (
    comparison.value.changedBlocks.length !== declared.length ||
    comparison.value.changedBlocks.some(
      (block, index) => block !== declared[index],
    )
  ) {
    return invalid("strategy_proposal_invalid", "proposal.changedBlocks");
  }
  return valid(
    Object.freeze({
      changedBlocks: comparison.value.changedBlocks,
      diffs: comparison.value.diffs,
      kind: "proposed_change" as const,
      proposedContent: comparison.value.normalizedContent,
    }),
  );
}

export const strategyReadinessFailureReasons = Object.freeze([
  "role_or_company_inactive",
  "role_brain_not_approved",
  "role_brain_schema_unsupported",
  "company_brain_missing",
  "company_brain_schema_unsupported",
  "company_brain_legacy_unverified",
  "strategy_missing",
  "strategy_schema_unsupported",
  "strategy_unapproved",
  "strategy_upstream_stale",
] as const);

export type StrategyReadinessFailureReason =
  (typeof strategyReadinessFailureReasons)[number];

export type StrategyVersionReadinessFacts = Readonly<{
  companyBrainVersionId: string | null;
  contentChecksum: string | null;
  creationChannel: StrategyCreationChannel | null;
  criteriaSchemaVersion: number | null;
  filtersSchemaVersion: number | null;
  groundingChecksum: string | null;
  mappingContractId: string | null;
  roleBrainVersionId: string | null;
  schemaVersion: number;
  versionId: string;
}>;

export type StrategyReadinessInput = Readonly<{
  approvedStrategyContentChecksum: string | null;
  companyActive: boolean;
  companyBrainHasLegacyUnverified: boolean;
  companyBrainSchemaVersion: number | null;
  currentCompanyBrainVersionId: string | null;
  currentRoleBrainVersionId: string | null;
  currentStrategyVersion: StrategyVersionReadinessFacts | null;
  expectedMappingContractId: string;
  latestApprovedRoleBrainVersionId: string | null;
  latestApprovedStrategyVersionId: string | null;
  roleStatus: RoleLifecycleStatus;
  roleBrainSchemaVersion: number | null;
}>;

export type StrategyReadinessProjection =
  | Readonly<{ state: "ready"; versionId: string }>
  | Readonly<{
      reason: StrategyReadinessFailureReason;
      state: "not_ready";
    }>;

function notReady(
  reason: StrategyReadinessFailureReason,
): StrategyReadinessProjection {
  return Object.freeze({ reason, state: "not_ready" as const });
}

/** Apply the exact A5 fail-closed predicate to trusted current-row facts. */
export function evaluateStrategyReadiness(
  input: StrategyReadinessInput,
): StrategyReadinessProjection {
  if (input.roleStatus !== "active" || !input.companyActive) {
    return notReady("role_or_company_inactive");
  }
  if (input.roleBrainSchemaVersion !== 1) {
    return notReady("role_brain_schema_unsupported");
  }
  if (
    input.currentRoleBrainVersionId === null ||
    input.latestApprovedRoleBrainVersionId !== input.currentRoleBrainVersionId
  ) {
    return notReady("role_brain_not_approved");
  }
  if (input.currentCompanyBrainVersionId === null) {
    return notReady("company_brain_missing");
  }
  if (input.companyBrainSchemaVersion !== 2) {
    return notReady("company_brain_schema_unsupported");
  }
  if (input.companyBrainHasLegacyUnverified) {
    return notReady("company_brain_legacy_unverified");
  }
  const version = input.currentStrategyVersion;
  if (version === null) return notReady("strategy_missing");
  if (
    version.schemaVersion !== strategyContentSchemaVersion ||
    version.filtersSchemaVersion !== strategyFiltersSchemaVersion ||
    version.criteriaSchemaVersion !== strategyCriteriaSchemaVersion ||
    version.mappingContractId !== input.expectedMappingContractId ||
    version.contentChecksum === null ||
    !checksumPattern.test(version.contentChecksum) ||
    version.groundingChecksum === null ||
    !checksumPattern.test(version.groundingChecksum) ||
    version.creationChannel === null
  ) {
    return notReady("strategy_schema_unsupported");
  }
  if (
    input.latestApprovedStrategyVersionId !== version.versionId ||
    input.approvedStrategyContentChecksum !== version.contentChecksum
  ) {
    return notReady("strategy_unapproved");
  }
  if (
    version.roleBrainVersionId !== input.currentRoleBrainVersionId ||
    version.companyBrainVersionId !== input.currentCompanyBrainVersionId
  ) {
    return notReady("strategy_upstream_stale");
  }
  return Object.freeze({
    state: "ready" as const,
    versionId: version.versionId,
  });
}

export const strategyWorkspaceStates = Object.freeze([
  "not_started",
  "queued",
  "processing",
  "retrying",
  "generated_unreviewed",
  "changed_unreviewed",
  "approved",
  "stale",
  "failed",
  "unavailable",
  "conflict",
] as const);

export type StrategyWorkspaceState = (typeof strategyWorkspaceStates)[number];

/**
 * Why an exact-current Strategy may still be regenerated: its lineage came
 * from a prompt other than the active generation prompt, or its Filters
 * contract is older than the execution contract the active prompt targets.
 */
export const strategyRegenerationReasons = Object.freeze([
  "prompt_superseded",
  "contract_superseded",
] as const);

export type StrategyRegenerationReason =
  (typeof strategyRegenerationReasons)[number];

export type StrategyWorkspaceInput = Readonly<{
  availability: "available" | "unavailable";
  currentVersion: Readonly<{
    creationChannel: StrategyCreationChannel;
    supported: boolean;
    upstreamCurrent: boolean;
  }> | null;
  lastCommandConflict: boolean;
  latestGenerationJob: Readonly<{
    attemptNumber: number;
    executionAttemptCount: number;
    retryScheduled: boolean;
    status:
      | "cancelled"
      | "dead_lettered"
      | "failed"
      | "pending"
      | "processing"
      | "succeeded";
  }> | null;
  prerequisitesAvailable: boolean;
  readiness: StrategyReadinessProjection;
}>;

/** Derive the workspace label; no duplicate mutable Strategy status exists. */
export function deriveStrategyWorkspaceState(
  input: StrategyWorkspaceInput,
): StrategyWorkspaceState {
  if (input.lastCommandConflict) return "conflict";
  if (input.availability === "unavailable" || !input.prerequisitesAvailable) {
    return "unavailable";
  }
  const job = input.latestGenerationJob;
  if (job?.status === "pending" || job?.status === "processing") {
    if (
      job.attemptNumber > 1 ||
      job.executionAttemptCount > 1 ||
      job.retryScheduled
    ) {
      return "retrying";
    }
    return job.status === "pending" ? "queued" : "processing";
  }
  const version = input.currentVersion;
  if (version !== null) {
    if (!version.supported || !version.upstreamCurrent) return "stale";
    if (
      input.readiness.state === "not_ready" &&
      input.readiness.reason !== "strategy_unapproved"
    ) {
      return "stale";
    }
    if (input.readiness.state === "ready") return "approved";
    return version.creationChannel === "brain_generation"
      ? "generated_unreviewed"
      : "changed_unreviewed";
  }
  if (job?.status === "failed" || job?.status === "dead_lettered") {
    return "failed";
  }
  return "not_started";
}
