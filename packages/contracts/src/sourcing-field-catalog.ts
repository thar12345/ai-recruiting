/**
 * Every person-search field a sourcing chat turn may filter on, and nothing
 * else. Supporting a new kind of filter is a new row here, not a code branch:
 * `packages/application/src/sourcing-search-compiler.ts` switches on
 * `valueType` alone and reads every wire detail — provider path, operator and
 * bounds — off the matching row.
 *
 * Rows are seeded only from provider facts the deleted Strategy/Sourcing lane
 * (removed in #497) proved executable, copied verbatim with their dated
 * provenance rather than re-verified here — the precedent
 * `packages/application/src/crust-capabilities.ts:34-62` follows for the same
 * reason: resurrecting the deleted module would bring back its V1-V3 DSL,
 * routes and cohorts along with the facts. Sources:
 * `git show 29ff025d^1:packages/contracts/src/strategy-crustdata.ts` (paths,
 * operators, wire schemas), `git show 29ff025d^1:packages/domain/src/strategy.ts`
 * (closed vocabularies), `git show 29ff025d^1:packages/application/src/strategy-crustdata-compiler.ts`
 * and its `strategy-calendar.ts` helper (the tenure/recency month subtraction
 * this catalog's `tenure_months`/`recency_months` rows describe).
 *
 * Deliberately excluded because the deleted lane never proved them executable:
 * `current_role_description` (account refused the filter), company status
 * (the plan's verified enum list is seniority and function only),
 * `funding.last_round_type`, `has_all` correlation, and coordinates-based
 * radius (only the named-location form is kept). `all_of` is no longer
 * excluded as an operator: bounded probes on 2026-10-19 proved it for
 * nested-array children (P2, P4) and refused it for a person-scope child (P3,
 * HTTP 400 "all_of/has_all conditions require nested array fields"), so the
 * compiler may wrap employment-array children in it and never a person field.
 * It is an operator the compiler uses, not a field key a filter can name.
 */

/**
 * Seniority labels the Crust account returned through Person Search
 * autocomplete on 2026-09-11. A bare "Manager" query returns only the two
 * manager levels, so a label outside this list is rejected rather than
 * guessed.
 */
export const sourcingSeniorityVocabulary = Object.freeze([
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
export const sourcingFunctionVocabulary = Object.freeze([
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

export type SourcingSeniorityLabel =
  (typeof sourcingSeniorityVocabulary)[number];
export type SourcingFunctionLabel = (typeof sourcingFunctionVocabulary)[number];

export const sourcingFilterScopes = Object.freeze([
  "person",
  "current_employment",
  "past_employment",
  "any_employment",
] as const);
export type SourcingFilterScope = (typeof sourcingFilterScopes)[number];

export const sourcingFilterModes = Object.freeze([
  "include",
  "exclude",
] as const);
export type SourcingFilterMode = (typeof sourcingFilterModes)[number];

/**
 * The six groups the fixture-backed preview already shows
 * (`apps/web/src/features/roles/sourcing-preview-fixtures.ts`) plus the
 * groups the verified rows below need. Order is display order.
 */
export const sourcingFilterDisplayGroups = Object.freeze([
  "currentTitle",
  "pastTitle",
  "anyTitle",
  "currentCompany",
  "pastCompany",
  "anyCompany",
  "industry",
  "seniority",
  "function",
  "location",
  "companyHeadcount",
  "experience",
  "skills",
  "education",
  "signals",
  "profile",
] as const);
export type SourcingFilterDisplayGroup =
  (typeof sourcingFilterDisplayGroups)[number];

/**
 * `bounds` means different things by `valueType`: a numeric min/max for
 * `range`, `tenure_months` and `recency_months`; a kilometre bound for
 * `radius`; and an array-length bound for `set`, `enum` and `company`. It is
 * `null` where no row needs one (`text`, `flag`).
 */
type SourcingFieldBounds = Readonly<{ max: number; min: number }>;

type SourcingFieldRowBase<
  Kind extends string,
  Mode extends SourcingFilterMode,
> = Readonly<{
  displayGroup: SourcingFilterDisplayGroup;
  key: string;
  modes: readonly Mode[];
  scope: SourcingFilterScope;
  valueType: Kind;
}>;

export type SourcingTextFieldRow = SourcingFieldRowBase<
  "text",
  "include" | "exclude"
> &
  Readonly<{
    bounds: null;
    /** `(.)` all-words include, `(!)` phrase exclude. The exact-phrase `[.]`
     * include operator the deleted lane also proved is not used: multi-value
     * include compiles to an `or` group of `(.)` leaves instead. */
    operators: Readonly<{ exclude: "(!)"; include: "(.)" }>;
    providerPath: string;
    vocabulary: "free_text";
  }>;

export type SourcingSetFieldRow = SourcingFieldRowBase<
  "set",
  "include" | "exclude"
> &
  Readonly<{
    bounds: SourcingFieldBounds;
    operators: Readonly<{ exclude: "not_in"; include: "in" }>;
    providerPath: string;
    vocabulary: `autocomplete:${string}`;
  }>;

export type SourcingEnumFieldRow = SourcingFieldRowBase<"enum", "include"> &
  Readonly<{
    bounds: SourcingFieldBounds;
    /** Multiple values compile to an `or` group of `=` equalities. */
    operators: Readonly<{ include: "=" }>;
    providerPath: string;
    vocabulary: "closed:function" | "closed:seniority";
  }>;

export type SourcingRangeFieldRow = SourcingFieldRowBase<"range", "include"> &
  Readonly<{
    bounds: SourcingFieldBounds;
    /** `missing` is the operator a derived ceiling pairs with `max` so a
     * person with no value stays in the pool. Set on one row only. */
    operators: Readonly<{ max: "=<"; min: "=>"; missing?: "is_null" }>;
    providerPath: string;
    vocabulary: "none";
  }>;

export type SourcingTenureMonthsFieldRow = SourcingFieldRowBase<
  "tenure_months",
  "include"
> &
  Readonly<{
    bounds: SourcingFieldBounds;
    /** Inverted: more months of tenure means an earlier `start_date`, so "at
     * least" compiles to `=<` and "at most" to `=>` against the boundary date. */
    operators: Readonly<{ max: "=>"; min: "=<" }>;
    providerPath: string;
    vocabulary: "none";
  }>;

export type SourcingRecencyMonthsFieldRow = SourcingFieldRowBase<
  "recency_months",
  "include"
> &
  Readonly<{
    bounds: SourcingFieldBounds;
    /** Only "within the last N months" was ever executed; there is no
     * verified "at least N months ago" operator. */
    operators: Readonly<{ max: "=>" }>;
    providerPath: string;
    vocabulary: "none";
  }>;

export type SourcingRadiusFieldRow = SourcingFieldRowBase<
  "radius",
  "include" | "exclude"
> &
  Readonly<{
    /** Kilometres, 1-500. */
    bounds: SourcingFieldBounds;
    operators: Readonly<{ exclude: "geo_exclude"; include: "geo_distance" }>;
    providerPath: string;
    /** The named-location form only; coordinates were never executed. */
    vocabulary: "free_text";
  }>;

export type SourcingFlagFieldRow = SourcingFieldRowBase<"flag", "include"> &
  Readonly<{
    bounds: null;
    operators: Readonly<{ include: "=" | "in" }>;
    providerPath: string;
    vocabulary: "none";
    wireValue: readonly ["CAREER_INTEREST"] | true;
  }>;

export type SourcingCompanyFieldRow = SourcingFieldRowBase<
  "company",
  "include" | "exclude"
> &
  Readonly<{
    /** Company id count bound, 1-50. */
    bounds: SourcingFieldBounds;
    operators: Readonly<{ exclude: "not_in"; include: "in" }>;
    /** Include filters on the id; exclude filters on the name, because
     * `not_in` on company ids was never executed against this account.
     * `name` is the path a derived company filter pairs with `include` so a
     * stint with no linked company id still matches (`in` on the name is
     * case-insensitive, probe P1, 2026-10-19). It is explicit rather than an
     * alias of `exclude`: the two uses are independent facts. */
    providerPath: Readonly<{ exclude: string; include: string; name: string }>;
    vocabulary: "company_identify";
  }>;

/** A company row that can only be included: `not_in` on the unprefixed
 * `company_name` path was never probed, so the all-employment row offers no
 * exclusion. Its `name` path serves a derived filter only. */
export type SourcingIncludeOnlyCompanyFieldRow = SourcingFieldRowBase<
  "company",
  "include"
> &
  Readonly<{
    bounds: SourcingFieldBounds;
    operators: Readonly<{ include: "in" }>;
    providerPath: Readonly<{ include: string; name: string }>;
    vocabulary: "company_identify";
  }>;

export type SourcingFieldCatalogRow =
  | SourcingCompanyFieldRow
  | SourcingIncludeOnlyCompanyFieldRow
  | SourcingEnumFieldRow
  | SourcingFlagFieldRow
  | SourcingRadiusFieldRow
  | SourcingRangeFieldRow
  | SourcingRecencyMonthsFieldRow
  | SourcingSetFieldRow
  | SourcingTenureMonthsFieldRow
  | SourcingTextFieldRow;

/**
 * One frozen literal array. `as const` on the whole expression is what gives
 * every row, and every nested operator/provider-path object inside it, exact
 * literal types — a nested `Object.freeze` call here would defeat that,
 * because a const assertion cannot narrow the already-computed type of a call
 * expression. Runtime immutability is therefore shallow (the array itself),
 * matching this repository's other hand-written frozen catalogs.
 */
export const sourcingFieldCatalog = Object.freeze([
  {
    bounds: null,
    displayGroup: "currentTitle",
    key: "current_title",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "experience.employment_details.current.title",
    scope: "current_employment",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "pastTitle",
    key: "past_title",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "experience.employment_details.past.title",
    scope: "past_employment",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "anyTitle",
    key: "any_title",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "experience.employment_details.title",
    scope: "any_employment",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "profile",
    key: "headline",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "basic_profile.headline",
    scope: "person",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "profile",
    key: "profile_summary",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "basic_profile.summary",
    scope: "person",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "skills",
    key: "skill",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "skills.professional_network_skills",
    scope: "person",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "education",
    key: "education_field_of_study",
    modes: ["include", "exclude"],
    operators: { exclude: "(!)", include: "(.)" },
    providerPath: "education.schools.field_of_study",
    scope: "person",
    valueType: "text",
    vocabulary: "free_text",
  },
  {
    bounds: { max: 25, min: 1 },
    displayGroup: "industry",
    key: "current_company_industry",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    providerPath: "experience.employment_details.current.company_industries",
    scope: "current_employment",
    valueType: "set",
    vocabulary:
      "autocomplete:experience.employment_details.current.company_industries",
  },
  {
    bounds: { max: 25, min: 1 },
    displayGroup: "industry",
    key: "past_company_industry",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    providerPath: "experience.employment_details.past.company_industries",
    scope: "past_employment",
    valueType: "set",
    vocabulary:
      "autocomplete:experience.employment_details.past.company_industries",
  },
  {
    bounds: { max: 25, min: 1 },
    displayGroup: "industry",
    key: "any_company_industry",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    providerPath: "experience.employment_details.company_industries",
    scope: "any_employment",
    valueType: "set",
    vocabulary: "autocomplete:experience.employment_details.company_industries",
  },
  {
    bounds: { max: 25, min: 1 },
    displayGroup: "location",
    key: "person_city",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    providerPath: "basic_profile.location.city",
    scope: "person",
    valueType: "set",
    vocabulary: "autocomplete:basic_profile.location.city",
  },
  {
    bounds: { max: 25, min: 1 },
    displayGroup: "location",
    key: "person_region",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    providerPath: "basic_profile.location.state",
    scope: "person",
    valueType: "set",
    vocabulary: "autocomplete:basic_profile.location.state",
  },
  {
    bounds: { max: 25, min: 1 },
    displayGroup: "location",
    key: "person_country",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    providerPath: "basic_profile.location.country",
    scope: "person",
    valueType: "set",
    vocabulary: "autocomplete:basic_profile.location.country",
  },
  {
    bounds: { max: 12, min: 1 },
    displayGroup: "seniority",
    key: "current_seniority",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "experience.employment_details.current.seniority_level",
    scope: "current_employment",
    valueType: "enum",
    vocabulary: "closed:seniority",
  },
  {
    bounds: { max: 12, min: 1 },
    displayGroup: "seniority",
    key: "past_seniority",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "experience.employment_details.past.seniority_level",
    scope: "past_employment",
    valueType: "enum",
    vocabulary: "closed:seniority",
  },
  {
    bounds: { max: 12, min: 1 },
    displayGroup: "seniority",
    key: "any_seniority",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "experience.employment_details.seniority_level",
    scope: "any_employment",
    valueType: "enum",
    vocabulary: "closed:seniority",
  },
  {
    bounds: { max: 12, min: 1 },
    displayGroup: "function",
    key: "current_function",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "experience.employment_details.current.function_category",
    scope: "current_employment",
    valueType: "enum",
    vocabulary: "closed:function",
  },
  {
    bounds: { max: 12, min: 1 },
    displayGroup: "function",
    key: "past_function",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "experience.employment_details.past.function_category",
    scope: "past_employment",
    valueType: "enum",
    vocabulary: "closed:function",
  },
  {
    bounds: { max: 12, min: 1 },
    displayGroup: "function",
    key: "any_function",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "experience.employment_details.function_category",
    scope: "any_employment",
    valueType: "enum",
    vocabulary: "closed:function",
  },
  {
    bounds: { max: 60, min: 0 },
    displayGroup: "experience",
    key: "years_of_experience",
    modes: ["include"],
    // Probe P3 (2026-10-03): a plain range filter drops people with no
    // figure, an `is_null` leaf matches exactly them, and an `or` of the
    // two returned their exact union. A derived ceiling compiles with it.
    operators: { max: "=<", min: "=>", missing: "is_null" },
    providerPath: "years_of_experience_raw",
    scope: "person",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 10_000_000, min: 1 },
    displayGroup: "companyHeadcount",
    key: "current_company_headcount",
    modes: ["include"],
    operators: { max: "=<", min: "=>" },
    providerPath:
      "experience.employment_details.current.company_headcount_latest",
    scope: "current_employment",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 10_000_000, min: 1 },
    displayGroup: "companyHeadcount",
    key: "past_company_headcount",
    modes: ["include"],
    operators: { max: "=<", min: "=>" },
    providerPath: "experience.employment_details.past.company_headcount_latest",
    scope: "past_employment",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 60, min: 0 },
    displayGroup: "experience",
    key: "current_company_tenure_years",
    modes: ["include"],
    operators: { max: "=<", min: "=>" },
    providerPath: "experience.employment_details.current.years_at_company_raw",
    scope: "current_employment",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 600, min: 0 },
    displayGroup: "experience",
    key: "current_role_tenure_months",
    modes: ["include"],
    operators: { max: "=>", min: "=<" },
    providerPath: "experience.employment_details.current.start_date",
    scope: "current_employment",
    valueType: "tenure_months",
    vocabulary: "none",
  },
  {
    bounds: { max: 600, min: 0 },
    displayGroup: "experience",
    key: "past_role_ended_within",
    modes: ["include"],
    operators: { max: "=>" },
    providerPath: "experience.employment_details.end_date",
    scope: "past_employment",
    valueType: "recency_months",
    vocabulary: "none",
  },
  {
    bounds: { max: 600, min: 0 },
    displayGroup: "profile",
    key: "profile_updated_within",
    modes: ["include"],
    operators: { max: "=>" },
    providerPath: "metadata.updated_at",
    scope: "person",
    valueType: "recency_months",
    vocabulary: "none",
  },
  {
    bounds: { max: 500, min: 1 },
    displayGroup: "location",
    key: "person_location_radius",
    modes: ["include", "exclude"],
    operators: { exclude: "geo_exclude", include: "geo_distance" },
    providerPath: "professional_network.location.raw",
    scope: "person",
    valueType: "radius",
    vocabulary: "free_text",
  },
  {
    bounds: null,
    displayGroup: "signals",
    key: "recently_changed_jobs",
    modes: ["include"],
    operators: { include: "=" },
    providerPath: "recently_changed_jobs",
    scope: "person",
    valueType: "flag",
    vocabulary: "none",
    wireValue: true,
  },
  {
    bounds: null,
    displayGroup: "signals",
    key: "open_to_work",
    modes: ["include"],
    operators: { include: "in" },
    providerPath: "professional_network.open_to_cards",
    scope: "person",
    valueType: "flag",
    vocabulary: "none",
    wireValue: ["CAREER_INTEREST"],
  },
  {
    bounds: { max: 50, min: 1 },
    displayGroup: "currentCompany",
    key: "current_company",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    // Probe P5 (2026-10-19): `current.*` and `past.*` arrays do not
    // correlate at the root, and `in` on `current.company_name` is accepted.
    // Probe P6/P7 (2026-10-19): `current.*` does not correlate with the
    // unprefixed all-jobs array either, so a derived filter on this row pairs
    // only with `current.*` leaves.
    providerPath: {
      exclude: "experience.employment_details.current.company_name",
      include: "experience.employment_details.current.company_id",
      name: "experience.employment_details.current.company_name",
    },
    scope: "current_employment",
    valueType: "company",
    vocabulary: "company_identify",
  },
  {
    bounds: { max: 50, min: 1 },
    displayGroup: "pastCompany",
    key: "past_company",
    modes: ["include", "exclude"],
    operators: { exclude: "not_in", include: "in" },
    // Probe P5 (2026-10-19): see `current_company`; the same holds for
    // `past.*`.
    providerPath: {
      exclude: "experience.employment_details.past.company_name",
      include: "experience.employment_details.past.company_id",
      name: "experience.employment_details.past.company_name",
    },
    scope: "past_employment",
    valueType: "company",
    vocabulary: "company_identify",
  },
  {
    bounds: { max: 50, min: 1 },
    displayGroup: "anyCompany",
    key: "any_company",
    modes: ["include"],
    operators: { include: "in" },
    // Probe P1 (2026-10-19): `in` on the unprefixed company_name is
    // case-insensitive and admits homonym companies; a root `and` correlates
    // leaves on the same nested array to one entry. Probe P2 (2026-10-19):
    // the unprefixed company_id path works, and `all_of` decorrelates it from
    // a sibling title leaf (77 rows against 8). Probe P6/P7 (2026-10-19): the
    // unprefixed all-jobs array does not correlate with `current.*` at the
    // root. Probes P8-P10 (2026-10-19): a root-level `(!)` title beside the
    // company `or` returned exactly the company `or` minus the `all_of` with
    // that title (7500 - 1490 = 6010), so root exclusions are evaluated per
    // person and stay recall-safe beside it. Include-only: `not_in` on this
    // company_name path was never probed, and the row also enters the legacy
    // spec and tool enums.
    providerPath: {
      include: "experience.employment_details.company_id",
      name: "experience.employment_details.company_name",
    },
    scope: "any_employment",
    valueType: "company",
    vocabulary: "company_identify",
  },
] as const satisfies readonly SourcingFieldCatalogRow[]);

/**
 * Derived from the catalog literal itself, not from `SourcingFieldCatalogRow`
 * (whose `key: string` is intentionally generic across variants), so this
 * stays the exact 32-name union rather than widening to `string`.
 */
export type SourcingFieldKey = (typeof sourcingFieldCatalog)[number]["key"];

export const sourcingFieldKeys = Object.freeze(
  sourcingFieldCatalog.map((row) => row.key),
);

const catalogByKey = new Map<SourcingFieldKey, SourcingFieldCatalogRow>(
  sourcingFieldCatalog.map((row) => [row.key, row]),
);

/** Every catalog key is present exactly once; a caller that already validated
 * `field` against `sourcingFieldKeys` can treat this as total. */
export function sourcingFieldCatalogRow(
  key: SourcingFieldKey,
): SourcingFieldCatalogRow {
  const row = catalogByKey.get(key);
  if (row === undefined) {
    throw new Error(`Unknown sourcing field catalog key: ${key}`);
  }
  return row;
}

function boundsText(row: SourcingFieldCatalogRow): string {
  return row.bounds === null
    ? "none"
    : `${String(row.bounds.min)}-${String(row.bounds.max)}`;
}

/**
 * Pure text rendering of the field catalog for the sourcing chat agent's
 * cached prompt prefix: key, group, scope, modes, value type, bounds and
 * vocabulary source for every filterable field, followed by the two closed
 * vocabularies a model must match exactly. `providerPath` and `operators` are
 * deliberately absent -- the model never sees the wire format, only the
 * closed spec it may emit through `sourcingSearchSpecSchema`. Snapshot-tested
 * so a catalog change is visible in review rather than silently reshaping the
 * prompt.
 */
export function renderSourcingFieldCatalogPrompt(): string {
  const rows = sourcingFieldCatalog
    .map(
      (row) =>
        `- ${row.key} | ${row.displayGroup} | ${row.scope} | ${row.modes.join(",")} | ${row.valueType} | ${boundsText(row)} | ${row.vocabulary}`,
    )
    .join("\n");

  return [
    "Field catalog (key | group | scope | modes | type | bounds | vocabulary):",
    rows,
    "",
    `Closed seniority vocabulary: ${sourcingSeniorityVocabulary.join(", ")}`,
    `Closed function vocabulary: ${sourcingFunctionVocabulary.join(", ")}`,
  ].join("\n");
}
