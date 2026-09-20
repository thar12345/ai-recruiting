import {
  sourcingCompanyFieldCatalogRow,
  sourcingCompanyFieldKeys,
  type FindCompaniesToolFilter,
  type SourcingCompanyFieldKey,
} from "@provena/contracts";

import {
  group,
  leaf,
  sortedUtf8,
  type CompiledSourcingSearch,
  type CompiledSourcingWireNode,
} from "./sourcing-search-compiler.ts";

/**
 * F11 (PRO-261): pure code that turns the `find_companies` tool's filter
 * list into the exact Crustdata Company Search request shape the account
 * proved -- `and[ or[anchor leaves], …bound leaves ]` -- reusing
 * `sourcing-search-compiler.ts`'s `leaf`/`group`/`sortedUtf8` primitives
 * rather than its person-scoped `compileFilterNode`, whose signature is tied
 * to `SourcingSearchFilter`/`SourcingCatalogRow` (mode, scope, per-mode
 * operator maps) the company catalog does not carry. No clock, no fetch, no
 * database.
 *
 * Root shape (pinned by the golden vectors): every anchor-role filter's
 * compiled leaf (`name`, `domain`, `industry`) is grouped under one `or` --
 * matching either identifies the same target cohort, the shape the 2026-09-12
 * A5-24 canary proved -- and every bound-role filter's leaf is ANDed at the
 * root beside that group. A filter set with no anchor omits the `or` group
 * entirely; `group`'s own single-child collapse is what makes one anchor
 * indistinguishable from a bound leaf at the root.
 */

export type CompileSourcingCompanySearchErrorCode =
  | "duplicate_field"
  | "empty_filters"
  | "invalid_bound"
  | "invalid_filter"
  | "too_many_conditions";

export type CompileSourcingCompanySearchError = Readonly<{
  code: CompileSourcingCompanySearchErrorCode;
  field: SourcingCompanyFieldKey | null;
}>;

export type CompileSourcingCompanySearchResult =
  | Readonly<{ error: CompileSourcingCompanySearchError; ok: false }>
  | Readonly<{ ok: true; value: CompiledSourcingSearch }>;

const maximumConditions = 7;

/** The one proven default sort: largest companies first, provider identity
 * breaking ties -- the 2026-09-12 A5-24 canary's own proven shape. The
 * `headcount.growth_percent.12m desc` sort this ticket's Step 0 probe also
 * proved is not exposed as a tool-selectable option in this slice; see
 * `docs/plans/sourcing-chat.md`'s F11 row. */
const fixedCompanySort: CompiledSourcingSearch["sorts"] = Object.freeze([
  Object.freeze({ field: "headcount.total", order: "desc" as const }),
  Object.freeze({ field: "crustdata_company_id", order: "asc" as const }),
]);

function isBoundedInteger(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function parsedNumericBound(raw: string): number | null {
  if (!/^-?\d{1,15}$/u.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function isIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** One filter's compiled leaf, or an error naming the exact field at fault. */
function compileCompanyFilterNode(filter: FindCompaniesToolFilter):
  | Readonly<{ node: CompiledSourcingWireNode; ok: true }>
  | Readonly<{
      error: Omit<CompileSourcingCompanySearchError, "field">;
      ok: false;
    }> {
  const row = sourcingCompanyFieldCatalogRow(filter.field);

  switch (row.valueType) {
    case "set": {
      if (
        filter.values === null ||
        filter.min !== null ||
        filter.max !== null
      ) {
        return { error: { code: "invalid_filter" }, ok: false };
      }
      return {
        node: leaf(
          row.providerPath,
          row.operators.include,
          sortedUtf8(filter.values),
        ),
        ok: true,
      };
    }
    case "range": {
      if (
        filter.values !== null ||
        (filter.min === null && filter.max === null)
      ) {
        return { error: { code: "invalid_filter" }, ok: false };
      }
      const parts: CompiledSourcingWireNode[] = [];
      if (filter.min !== null) {
        const min = parsedNumericBound(filter.min);
        if (
          min === null ||
          !isBoundedInteger(min, row.bounds.min, row.bounds.max)
        ) {
          return { error: { code: "invalid_bound" }, ok: false };
        }
        parts.push(leaf(row.providerPath, row.operators.min, min));
      }
      if (filter.max !== null) {
        const max = parsedNumericBound(filter.max);
        if (
          max === null ||
          !isBoundedInteger(max, row.bounds.min, row.bounds.max)
        ) {
          return { error: { code: "invalid_bound" }, ok: false };
        }
        parts.push(leaf(row.providerPath, row.operators.max, max));
      }
      return { node: group("and", parts), ok: true };
    }
    case "date_range": {
      if (
        filter.values !== null ||
        (filter.min === null && filter.max === null)
      ) {
        return { error: { code: "invalid_filter" }, ok: false };
      }
      const parts: CompiledSourcingWireNode[] = [];
      if (filter.min !== null) {
        if (!isIsoCalendarDate(filter.min)) {
          return { error: { code: "invalid_bound" }, ok: false };
        }
        parts.push(leaf(row.providerPath, row.operators.min, filter.min));
      }
      if (filter.max !== null) {
        if (!isIsoCalendarDate(filter.max)) {
          return { error: { code: "invalid_bound" }, ok: false };
        }
        parts.push(leaf(row.providerPath, row.operators.max, filter.max));
      }
      return { node: group("and", parts), ok: true };
    }
    case "flag": {
      if (
        filter.values !== null ||
        filter.min !== null ||
        filter.max !== null
      ) {
        return { error: { code: "invalid_filter" }, ok: false };
      }
      return {
        node: leaf(row.providerPath, row.operators.include, row.wireValue),
        ok: true,
      };
    }
  }
}

/**
 * Compiles `find_companies`' own filter list to the Crustdata Company
 * Search request shape. `asOfDateUtc` is accepted for interface parity with
 * `compileSourcingSearch` and validated exactly the same way, even though no
 * current catalog row is relative to it -- so a future relative-date row
 * (e.g. "founded within the last N months") needs no signature change.
 */
export function compileSourcingCompanySearch(
  filters: readonly FindCompaniesToolFilter[],
  options: Readonly<{ asOfDateUtc: string }>,
): CompileSourcingCompanySearchResult {
  if (!isIsoCalendarDate(options.asOfDateUtc)) {
    return {
      error: { code: "invalid_filter", field: null },
      ok: false,
    };
  }
  if (filters.length === 0) {
    return { error: { code: "empty_filters", field: null }, ok: false };
  }
  if (filters.length > maximumConditions) {
    return { error: { code: "too_many_conditions", field: null }, ok: false };
  }

  const seenFields = new Set<SourcingCompanyFieldKey>();
  for (const filter of filters) {
    if (
      !(sourcingCompanyFieldKeys as readonly string[]).includes(filter.field)
    ) {
      return { error: { code: "invalid_filter", field: null }, ok: false };
    }
    if (seenFields.has(filter.field)) {
      return {
        error: { code: "duplicate_field", field: filter.field },
        ok: false,
      };
    }
    seenFields.add(filter.field);
  }

  const anchorLeaves: CompiledSourcingWireNode[] = [];
  const boundLeaves: CompiledSourcingWireNode[] = [];
  for (const filter of filters) {
    const row = sourcingCompanyFieldCatalogRow(filter.field);
    const compiled = compileCompanyFilterNode(filter);
    if (!compiled.ok) {
      return { error: { ...compiled.error, field: filter.field }, ok: false };
    }
    if (row.role === "anchor") {
      anchorLeaves.push(compiled.node);
    } else {
      boundLeaves.push(compiled.node);
    }
  }

  const rootChildren: CompiledSourcingWireNode[] = [];
  if (anchorLeaves.length > 0) {
    rootChildren.push(group("or", anchorLeaves));
  }
  rootChildren.push(...boundLeaves);

  return {
    ok: true,
    value: Object.freeze({
      filters: group("and", rootChildren),
      sorts: fixedCompanySort,
    }),
  };
}
