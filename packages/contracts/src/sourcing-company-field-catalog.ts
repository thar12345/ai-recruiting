/**
 * F11 (PRO-261): the `find_companies` tool's closed company-search field
 * catalog. Mirrors `sourcing-field-catalog.ts`'s row shape -- `key`,
 * `valueType`, `operators`, `providerPath`, `vocabulary`, `bounds` -- plus one
 * extra column that catalog never needed: `role`, `"anchor" | "bound"`.
 * `packages/application/src/sourcing-company-search-compiler.ts` is the only
 * place that reads `role`: every anchor-role filter's compiled leaf is
 * grouped under one `or`, every bound-role filter's leaf is ANDed at the
 * root beside it -- the exact `and[ or[anchor leaves], …bound leaves ]` shape
 * the account proved (see that module's own doc comment for the evidence).
 *
 * Every row here is seeded only from provider facts this ticket's Step 0
 * probe or an earlier bounded probe proved executable:
 *
 * - `name`, `domain`, `industry`, `headcount`, `headcount_growth_3m|6m|12m`
 *   and `acquired` come from the 2026-09-12 A5-24 canary
 *   (`git show 4d29cc70^:docs/plans/a5-crustdata-sourcing/evidence/a5-24/company-cohort-account-shapes.json`),
 *   whose `cohort_filter_inventory` case confirmed Company Search accepts
 *   `basic_info.name`, `basic_info.primary_domain`,
 *   `taxonomy.professional_network_industry`, `headcount.total`,
 *   `headcount.growth_percent.3m/6m/12m`, `revenue.acquisition_status` and
 *   `funding.last_fundraise_date` as filter columns, and that an unknown
 *   column is refused unbilled rather than silently accepted. The same
 *   canary's `cohort_company_search` case proved an `or` group of
 *   name/domain/industry anchors beside company-level bounds, and the
 *   request shape recovered from
 *   `git show 9095f8ba^:packages/contracts/src/strategy-company-cohort.ts`
 *   is `and[ or[anchor leaves], …bound leaves ]` -- the shape this catalog's
 *   `role` column exists to reproduce.
 * - `last_fundraise`'s `=>` direction, `last_round_type` and `investors` come
 *   from this ticket's owner-authorized Step 0 probe (2026-09-19, via the
 *   vendor's MCP wrapper, `crustdata_company_search_db_v2`, limit 1 each,
 *   0.09 credits total): `funding.last_fundraise_date =>` combined with a
 *   `headcount.total` range inside one `and` (total_count 4753),
 *   `funding.last_round_type in ["series_a"]` (total_count 5690, matching
 *   row confirmed `series_a`), and `funding.investors in ["Sequoia
 *   Capital"]` (total_count 626, matching row's `funding.investors` array
 *   contained it). The same probe proved a
 *   `headcount.growth_percent.12m desc` + `crustdata_company_id asc` sort was
 *   accepted and visibly applied, but the tool ships with one fixed default
 *   sort rather than a model-selectable one -- see this module's own "Known
 *   gaps" note in `docs/plans/sourcing-chat.md`'s F11 row.
 *
 * Deliberately excluded: an exclude mode (no `not_in` company-search filter
 * was ever proven), `basic_info.website`/`basic_info.all_domains` (the
 * proven `primary_domain` column already covers "search by domain"), and a
 * free-text `description`/semantic-search argument (an owner decision
 * recorded in the plan's Known gaps, independent of what the account
 * supports).
 */

export type SourcingCompanyFieldRole = "anchor" | "bound";

type SourcingCompanyFieldBounds = Readonly<{ max: number; min: number }>;

type SourcingCompanyFieldRowBase<
  Kind extends string,
  Role extends SourcingCompanyFieldRole,
> = Readonly<{
  key: string;
  role: Role;
  valueType: Kind;
}>;

/** A closed set of wire-literal strings, matched with `in`. Every anchor row
 * is this shape; three bound rows (`last_round_type`, `investors`) share it. */
export type SourcingCompanySetFieldRow = SourcingCompanyFieldRowBase<
  "set",
  SourcingCompanyFieldRole
> &
  Readonly<{
    bounds: SourcingCompanyFieldBounds;
    operators: Readonly<{ include: "in" }>;
    providerPath: string;
    vocabulary: "free_text" | `resolve:${string}`;
  }>;

/** A numeric bound, `=>`/`=<`, at least one of `min`/`max` required. */
export type SourcingCompanyRangeFieldRow = SourcingCompanyFieldRowBase<
  "range",
  "bound"
> &
  Readonly<{
    bounds: SourcingCompanyFieldBounds;
    operators: Readonly<{ max: "=<"; min: "=>" }>;
    providerPath: string;
    vocabulary: "none";
  }>;

/** An ISO calendar-date bound, `=>`/`=<`, at least one of `min`/`max`
 * required -- the one row type whose bound is a date rather than a number. */
export type SourcingCompanyDateRangeFieldRow = SourcingCompanyFieldRowBase<
  "date_range",
  "bound"
> &
  Readonly<{
    bounds: null;
    operators: Readonly<{ max: "=<"; min: "=>" }>;
    providerPath: string;
    vocabulary: "none";
  }>;

/** A fixed equality the tool argument carries no value for -- `field` alone
 * selects it, mirroring `sourcing-field-catalog.ts`'s own flag row. */
export type SourcingCompanyFlagFieldRow = SourcingCompanyFieldRowBase<
  "flag",
  "bound"
> &
  Readonly<{
    bounds: null;
    operators: Readonly<{ include: "=" }>;
    providerPath: string;
    vocabulary: "none";
    wireValue: string;
  }>;

export type SourcingCompanyFieldCatalogRow =
  | SourcingCompanyDateRangeFieldRow
  | SourcingCompanyFlagFieldRow
  | SourcingCompanyRangeFieldRow
  | SourcingCompanySetFieldRow;

/**
 * One frozen literal array -- see `sourcing-field-catalog.ts`'s own doc
 * comment for why the whole expression carries `as const` rather than a
 * nested `Object.freeze`.
 */
export const sourcingCompanyFieldCatalog = Object.freeze([
  {
    bounds: { max: 25, min: 1 },
    key: "name",
    operators: { include: "in" },
    providerPath: "basic_info.name",
    role: "anchor",
    valueType: "set",
    vocabulary: "free_text",
  },
  {
    bounds: { max: 25, min: 1 },
    key: "domain",
    operators: { include: "in" },
    providerPath: "basic_info.primary_domain",
    role: "anchor",
    valueType: "set",
    vocabulary: "free_text",
  },
  {
    bounds: { max: 25, min: 1 },
    key: "industry",
    operators: { include: "in" },
    providerPath: "taxonomy.professional_network_industry",
    role: "anchor",
    valueType: "set",
    vocabulary: "resolve:industry",
  },
  {
    bounds: { max: 10_000_000, min: 1 },
    key: "headcount",
    operators: { max: "=<", min: "=>" },
    providerPath: "headcount.total",
    role: "bound",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 1000, min: -100 },
    key: "headcount_growth_3m",
    operators: { max: "=<", min: "=>" },
    providerPath: "headcount.growth_percent.3m",
    role: "bound",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 1000, min: -100 },
    key: "headcount_growth_6m",
    operators: { max: "=<", min: "=>" },
    providerPath: "headcount.growth_percent.6m",
    role: "bound",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: { max: 1000, min: -100 },
    key: "headcount_growth_12m",
    operators: { max: "=<", min: "=>" },
    providerPath: "headcount.growth_percent.12m",
    role: "bound",
    valueType: "range",
    vocabulary: "none",
  },
  {
    bounds: null,
    key: "acquired",
    operators: { include: "=" },
    providerPath: "revenue.acquisition_status",
    role: "bound",
    valueType: "flag",
    vocabulary: "none",
    wireValue: "acquired",
  },
  {
    bounds: null,
    key: "last_fundraise",
    operators: { max: "=<", min: "=>" },
    providerPath: "funding.last_fundraise_date",
    role: "bound",
    valueType: "date_range",
    vocabulary: "none",
  },
  {
    bounds: { max: 25, min: 1 },
    key: "last_round_type",
    operators: { include: "in" },
    providerPath: "funding.last_round_type",
    role: "bound",
    valueType: "set",
    vocabulary: "free_text",
  },
  {
    bounds: { max: 25, min: 1 },
    key: "investors",
    operators: { include: "in" },
    providerPath: "funding.investors",
    role: "bound",
    valueType: "set",
    vocabulary: "resolve:investor",
  },
] as const satisfies readonly SourcingCompanyFieldCatalogRow[]);

export type SourcingCompanyFieldKey =
  (typeof sourcingCompanyFieldCatalog)[number]["key"];

export const sourcingCompanyFieldKeys = Object.freeze(
  sourcingCompanyFieldCatalog.map((row) => row.key),
);

const catalogByKey = new Map<
  SourcingCompanyFieldKey,
  SourcingCompanyFieldCatalogRow
>(sourcingCompanyFieldCatalog.map((row) => [row.key, row]));

/** Every catalog key is present exactly once; a caller that already
 * validated `field` against `sourcingCompanyFieldKeys` can treat this as
 * total. */
export function sourcingCompanyFieldCatalogRow(
  key: SourcingCompanyFieldKey,
): SourcingCompanyFieldCatalogRow {
  const row = catalogByKey.get(key);
  if (row === undefined) {
    throw new Error(`Unknown sourcing company field catalog key: ${key}`);
  }
  return row;
}

function boundsText(row: SourcingCompanyFieldCatalogRow): string {
  return row.bounds === null
    ? "none"
    : `${String(row.bounds.min)}-${String(row.bounds.max)}`;
}

/**
 * Pure text rendering for the sourcing chat prompt: key, role, type, bounds
 * and vocabulary source for every `find_companies` field, and nothing else --
 * `providerPath` and `operators` stay off the wire exactly as
 * `renderSourcingFieldCatalogPrompt` withholds them. Snapshot-tested so a
 * catalog change is visible in review.
 */
export function renderSourcingCompanyFieldCatalogPrompt(): string {
  const rows = sourcingCompanyFieldCatalog
    .map(
      (row) =>
        `- ${row.key} | ${row.role} | ${row.valueType} | ${boundsText(row)} | ${row.vocabulary}`,
    )
    .join("\n");

  return [
    "Company field catalog (key | role | type | bounds | vocabulary):",
    rows,
  ].join("\n");
}
