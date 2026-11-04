import {
  isSourcingChecklistSpec,
  sourcingFieldCatalog,
  sourcingSearchCriterionKey,
  sourcingCrustSearchSpecSchema,
  type SourcingChecklistFilter,
  type SourcingChecklistRequirementOrigin,
  type SourcingChecklistSpec,
  type SourcingCrustSearchSpec,
  type SourcingFieldKey,
  type SourcingFilterDisplayGroup,
  type SourcingFilterMode,
  type SourcingSearchCriterion,
  type SourcingSearchFilter,
  type SourcingSearchSort,
} from "@provena/contracts";

import { deriveSafeNarrowing } from "./sourcing-safe-narrowing.ts";

/** The catalog's own element type, not the exported `SourcingFieldCatalogRow`
 * union: that type keeps `key: string` generic across variants, while every
 * row here carries its exact literal key. */
type SourcingCatalogRow = (typeof sourcingFieldCatalog)[number];

/**
 * Pure code that owns everything the sourcing chat agent must never write
 * itself: the Crustdata wire filter tree, the chip descriptors and the diff
 * between two spec versions ("Updated N filters"). No clock, no fetch, no
 * database — `asOfDateUtc` is supplied by the caller so this stays
 * deterministic and testable.
 */

const employmentScopeOrder = Object.freeze([
  "current_employment",
  "past_employment",
  "any_employment",
] as const);

export type CompiledSourcingWireLeaf = Readonly<{
  field: string;
  type: string;
  value: unknown;
}>;

export type CompiledSourcingWireNode =
  | CompiledSourcingWireLeaf
  | Readonly<{
      conditions: readonly CompiledSourcingWireNode[];
      op: "all_of" | "and" | "or";
    }>;

export type CompiledSourcingSortEntry = Readonly<{
  field: string;
  order: "asc" | "desc";
}>;

export type CompiledSourcingSort = readonly CompiledSourcingSortEntry[];

export type CompileSourcingSearchErrorCode =
  "empty_filters" | "invalid_as_of_date" | "invalid_spec";

export type CompileSourcingSearchError = Readonly<{
  code: CompileSourcingSearchErrorCode;
  path: string;
}>;

export type CompileSourcingSearchOptions = Readonly<{ asOfDateUtc: string }>;

export type CompiledSourcingSearch = Readonly<{
  filters: CompiledSourcingWireNode;
  sorts: CompiledSourcingSort;
}>;

export type CompileSourcingSearchResult =
  | Readonly<{ error: CompileSourcingSearchError; ok: false }>
  | Readonly<{ ok: true; value: CompiledSourcingSearch }>;

/**
 * Structural equality over a compiled wire filter tree. F9 (PRO-259) uses
 * this to decide whether a preview's compiled filters still match the final
 * saved spec's own compiled filters -- the one condition under which the
 * preview's samples are kept rather than discarded -- so it deliberately does
 * not depend on object key insertion order.
 */
export function sourcingCompiledFiltersEqual(
  left: CompiledSourcingWireNode,
  right: CompiledSourcingWireNode,
): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object") return false;
  if (left === null || right === null) return false;
  if ("conditions" in left !== "conditions" in right) return false;
  if ("conditions" in left && "conditions" in right) {
    if (left.op !== right.op) return false;
    if (left.conditions.length !== right.conditions.length) return false;
    return left.conditions.every((child, index) =>
      sourcingCompiledFiltersEqual(child, right.conditions[index]!),
    );
  }
  const leftLeaf = left as CompiledSourcingWireLeaf;
  const rightLeaf = right as CompiledSourcingWireLeaf;
  return (
    leftLeaf.field === rightLeaf.field &&
    leftLeaf.type === rightLeaf.type &&
    JSON.stringify(leftLeaf.value) === JSON.stringify(rightLeaf.value)
  );
}

function isDerivedChecklistFilter(
  filter: SourcingSearchFilter | SourcingChecklistFilter,
): boolean {
  return (
    "derived" in filter &&
    filter.derived !== null &&
    filter.derived !== undefined
  );
}

/**
 * Compared field by field, with `fromRequirementIds` order-independent, rather
 * than by a whole-array serialization: a spec round-tripped through `jsonb`
 * can reorder an object's own keys, which a naive `JSON.stringify` comparison
 * would treat as a spurious mismatch.
 */
function sameBoundsAndRequirementIds(
  stored: SourcingChecklistFilter,
  fresh: SourcingChecklistFilter,
): boolean {
  if (stored.min !== fresh.min || stored.max !== fresh.max) return false;
  if (
    !sameSortedItems(
      stored.companyIds ?? [],
      fresh.companyIds ?? [],
      (a, b) => a - b,
    ) ||
    !sameSortedItems(stored.values ?? [], fresh.values ?? [], compareUtf8)
  ) {
    return false;
  }
  return sameSortedItems(
    stored.derived?.fromRequirementIds ?? [],
    fresh.derived?.fromRequirementIds ?? [],
    (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  );
}

function sameSortedItems<T>(
  left: readonly T[],
  right: readonly T[],
  compare: (a: T, b: T) => number,
): boolean {
  if (left.length !== right.length) return false;
  const sortedLeft = [...left].sort(compare);
  const sortedRight = [...right].sort(compare);
  return sortedLeft.every(
    (item, index) => compare(item, sortedRight[index]!) === 0,
  );
}

/**
 * S4 (PRO-304), extended by T5 (PRO-312): every `derived` filter a checklist
 * spec stores (at most one per derived-only pool key, since
 * `validateSourcingFilterSet` refuses two filters on the same `(field, mode)`
 * pair) must equal what `deriveSafeNarrowing` would compute fresh right now
 * for that field, or the compile fails closed as stale narrowing rather than
 * silently running a pool bound nobody re-derived after an edit. A fresh
 * filter with no stored counterpart is allowed: every write path derives, so
 * only a version saved before a derived key existed lacks it, and a wider
 * pool never drops a match.
 */
function checklistDerivedFiltersAreFresh(spec: SourcingChecklistSpec): boolean {
  const stored = spec.filters.filter(isDerivedChecklistFilter);
  if (stored.length === 0) return true;
  const fresh = deriveSafeNarrowing(spec).filters.filter(
    isDerivedChecklistFilter,
  );
  return stored.every((candidate) => {
    const match = fresh.find(
      (entry) =>
        entry.field === candidate.field && entry.mode === candidate.mode,
    );
    return match !== undefined && sameBoundsAndRequirementIds(candidate, match);
  });
}

function isUtcCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function daysInMonthUtc(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
  );
}

/**
 * The same calendar day `months` earlier, clamped to that month's last day.
 * Copied from the deleted lane's `strategy-calendar.ts`
 * (`git show 29ff025d^1:packages/application/src/strategy-calendar.ts`); the
 * logic is reused, not the module.
 */
function subtractClampedUtcMonths(asOfDateUtc: string, months: number): string {
  const year = Number(asOfDateUtc.slice(0, 4));
  const month = Number(asOfDateUtc.slice(5, 7));
  const day = Number(asOfDateUtc.slice(8, 10));
  const targetMonthIndex = year * 12 + month - 1 - months;
  const targetYear = Math.floor(targetMonthIndex / 12);
  const zeroBasedTargetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const targetMonth = zeroBasedTargetMonth + 1;
  const targetDay = Math.min(day, daysInMonthUtc(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(
    2,
    "0",
  )}-${String(targetDay).padStart(2, "0")}`;
}

/** UTF-8 byte order, matching the deleted lane's `compareUtf8` — the ordering
 * Crustdata's own set-value canonicalization used. */
function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const sharedLength = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = (leftBytes[index] ?? 0) - (rightBytes[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return leftBytes.length - rightBytes.length;
}

/** Exported for `sourcing-company-search-compiler.ts` (F11, PRO-261); see
 * `leaf`'s own doc comment for why the primitive, not `compileFilterNode`
 * itself, is what crosses this module's boundary. */
export function sortedUtf8(values: readonly string[]): readonly string[] {
  return Object.freeze([...values].sort(compareUtf8));
}

/** Exported so `sourcing-company-search-compiler.ts` (F11, PRO-261) builds
 * its own leaves with the exact same wire-leaf shape, rather than
 * duplicating it: the company catalog's rows carry a different shape than
 * `SourcingCatalogRow` (no `mode`, `scope` or per-mode operator map), so
 * `compileFilterNode` below is not itself reusable, but the primitives it is
 * built from are. */
export function leaf(
  field: string,
  type: string,
  value: unknown,
): CompiledSourcingWireLeaf {
  return Object.freeze({ field, type, value });
}

export function group(
  op: "and" | "or",
  conditions: readonly CompiledSourcingWireNode[],
): CompiledSourcingWireNode {
  const first = conditions[0];
  return conditions.length === 1 && first !== undefined
    ? first
    : Object.freeze({ conditions: Object.freeze(conditions), op });
}

/**
 * `all_of` matches each child against any entry of the employment array
 * rather than correlating them to one entry (probes P2 and P4, 2026-10-19), so
 * it is exactly the combinator that lets a derived company condition match a
 * different job than the title beside it. It takes exactly two children and
 * never collapses, because a one-child `all_of` would be a bare `and`.
 */
function allOf(
  scopeIncludes: CompiledSourcingWireNode,
  companyNode: CompiledSourcingWireNode,
): CompiledSourcingWireNode {
  return Object.freeze({
    conditions: Object.freeze([scopeIncludes, companyNode]),
    op: "all_of" as const,
  });
}

/**
 * A derived company filter's tree: the company id or the company name, on the
 * row's own scope paths (probes P1 and P5, 2026-10-19). The name leaf lets a
 * stint with no linked company id still match; the requirement check
 * (`evaluateEmployerRule`) verifies each returned profile afterwards.
 */
function derivedCompanyNode(
  filter: SourcingSearchFilter,
  row: Extract<SourcingCatalogRow, { valueType: "company" }>,
): CompiledSourcingWireNode {
  const ids = Object.freeze(
    [...(filter.companyIds ?? [])].sort((left, right) => left - right),
  );
  return group("or", [
    leaf(row.providerPath.include, row.operators.include, ids),
    leaf(
      row.providerPath.name,
      row.operators.include,
      sortedUtf8(filter.values ?? []),
    ),
  ]);
}

function compileFilterNode(
  filter: SourcingSearchFilter,
  row: SourcingCatalogRow,
  asOfDateUtc: string,
): CompiledSourcingWireNode {
  switch (row.valueType) {
    case "text": {
      const operator = row.operators[filter.mode];
      const values = sortedUtf8(filter.values ?? []);
      // Excluding several values means matching none of them: an `or` of
      // negatives would admit anyone who misses just one. The caller flattens
      // this `and` into the root so each negative stays document-level.
      return group(
        filter.mode === "include" ? "or" : "and",
        values.map((value) => leaf(row.providerPath, operator, value)),
      );
    }
    case "set": {
      const operator = row.operators[filter.mode];
      return leaf(row.providerPath, operator, sortedUtf8(filter.values ?? []));
    }
    case "enum": {
      const values = sortedUtf8(filter.values ?? []);
      return group(
        "or",
        values.map((value) =>
          leaf(row.providerPath, row.operators.include, value),
        ),
      );
    }
    case "range": {
      const parts: CompiledSourcingWireNode[] = [];
      if (filter.min !== null) {
        parts.push(leaf(row.providerPath, row.operators.min, filter.min));
      }
      if (filter.max !== null) {
        parts.push(leaf(row.providerPath, row.operators.max, filter.max));
      }
      return group("and", parts);
    }
    case "tenure_months": {
      const parts: CompiledSourcingWireNode[] = [];
      if (filter.min !== null) {
        parts.push(
          leaf(
            row.providerPath,
            row.operators.min,
            subtractClampedUtcMonths(asOfDateUtc, filter.min),
          ),
        );
      }
      if (filter.max !== null) {
        parts.push(
          leaf(
            row.providerPath,
            row.operators.max,
            subtractClampedUtcMonths(asOfDateUtc, filter.max),
          ),
        );
      }
      return group("and", parts);
    }
    case "recency_months": {
      const months = filter.max ?? 0;
      return leaf(
        row.providerPath,
        row.operators.max,
        subtractClampedUtcMonths(asOfDateUtc, months),
      );
    }
    case "radius": {
      const operator = row.operators[filter.mode];
      const location = (filter.values ?? [])[0] ?? "";
      return leaf(
        row.providerPath,
        operator,
        Object.freeze({ distance: filter.radiusKm, location, unit: "km" }),
      );
    }
    case "flag": {
      return leaf(row.providerPath, row.operators.include, row.wireValue);
    }
    case "company": {
      if (filter.mode === "include") {
        const ids = Object.freeze(
          [...(filter.companyIds ?? [])].sort((left, right) => left - right),
        );
        return leaf(row.providerPath.include, row.operators.include, ids);
      }
      // `validateSourcingSearchFilterFields` refuses an exclude on a row that
      // lists only `include`, so a row without the exclude path is unreachable
      // here; failing closed beats compiling an unprobed negative.
      if (!("exclude" in row.providerPath && "exclude" in row.operators)) {
        throw new Error(`Field "${row.key}" has no exclude form.`);
      }
      const names = sortedUtf8(filter.values ?? []);
      return leaf(row.providerPath.exclude, row.operators.exclude, names);
    }
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

const identitySortEntry: CompiledSourcingSortEntry = Object.freeze({
  field: "crustdata_person_id",
  order: "asc",
});

/** The account's exact five sort tuples; `stable` is the identity sort alone,
 * the rest lead with one field then break ties on it. */
function compileSort(sort: SourcingSearchSort): CompiledSourcingSort {
  switch (sort) {
    case "stable":
      return Object.freeze([identitySortEntry]);
    case "recently_updated":
      return Object.freeze([
        Object.freeze({ field: "metadata.updated_at", order: "desc" as const }),
        identitySortEntry,
      ]);
    case "recently_changed_jobs":
      return Object.freeze([
        Object.freeze({
          field: "recently_changed_jobs",
          order: "desc" as const,
        }),
        identitySortEntry,
      ]);
    case "latest_role_start":
      return Object.freeze([
        Object.freeze({
          field: "experience.employment_details.start_date",
          order: "desc" as const,
        }),
        identitySortEntry,
      ]);
    case "longest_company_tenure":
      return Object.freeze([
        Object.freeze({
          field: "experience.employment_details.years_at_company_raw",
          order: "desc" as const,
        }),
        identitySortEntry,
      ]);
  }
}

/**
 * Compiles a search spec to the exact Crustdata filter tree and sort tuple.
 * Tree shape (pinned by the golden tests): root `{op:"and"}` holds every
 * person-scope leaf directly, then one node per employment scope, then every
 * employment-scope exclude leaf directly — so an exclusion can never be
 * narrowed into a same-employment group and escape. A scope's node is a
 * nested `{op:"and"}` group correlating its include leaves (same job). A
 * single-child `and`/`or` group collapses to its child; the catalog's row
 * order is what makes every part of this deterministic.
 *
 * A derived company filter (PRO-460) on a scope is an `or` of the company id
 * and company name on that scope's own paths. With no include leaves in the
 * scope it sits directly under the root at the scope's position. With include
 * leaves it replaces the scope's node with `{op:"all_of"}` over exactly two
 * children, the include group (or the bare leaf) then the company `or`, so the
 * company matches a different stint than the title beside it. Probe P1
 * (2026-10-19): a root `and` correlates leaves on one nested array to a single
 * entry, so `and` would only find a title and a company on the same job. Probe
 * P2 (2026-10-19): `all_of` decorrelates them. Probe P3 (2026-10-19): `all_of`
 * accepts only employment-array children (HTTP 400 for a person field), so it
 * never holds a person leaf. Probe P4 (2026-10-19): an `all_of` child may be
 * an `and` or `or` group. Probe P5 (2026-10-19): `current.*` and `past.*`
 * arrays do not correlate at the root, which is why a past company beside a
 * current title needs no `all_of`. Probes P6 and P7 (2026-10-19): the
 * unprefixed all-jobs array does not correlate with `current.*` either.
 * Probes P8-P10 (2026-10-19), with C = or(unprefixed company_id in [689494],
 * company_name in ["Ramp"]): C returned 7500; D = root and[C, unprefixed title
 * (!) "intern"] returned 6010; E = all_of[C, title (.) "intern"] returned 1490.
 * D = C - E exactly, so a root-level `(!)` is evaluated per person ("no entry
 * matches"), not correlated with a sibling on the same array. Root exclusions
 * therefore stay recall-safe beside the company node and beside `all_of`. A
 * legacy spec never produces `all_of`; only a derived filter does.
 *
 * A checklist v2 spec has no pool filters to compile, so it is refused as
 * `invalid_spec`.
 */
export function compileSourcingSearch(
  spec: unknown,
  options: CompileSourcingSearchOptions,
): CompileSourcingSearchResult {
  if (!isUtcCalendarDate(options.asOfDateUtc)) {
    return {
      error: { code: "invalid_as_of_date", path: "asOfDateUtc" },
      ok: false,
    };
  }

  const parsed = sourcingCrustSearchSpecSchema.safeParse(spec);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      error: {
        code: "invalid_spec",
        path: issue === undefined ? "" : issue.path.join("."),
      },
      ok: false,
    };
  }

  if (parsed.data.filters.length === 0) {
    return { error: { code: "empty_filters", path: "filters" }, ok: false };
  }

  if (
    isSourcingChecklistSpec(parsed.data) &&
    !checklistDerivedFiltersAreFresh(parsed.data)
  ) {
    return {
      error: { code: "invalid_spec", path: "filters" },
      ok: false,
    };
  }

  const personLeaves: CompiledSourcingWireNode[] = [];
  const scopeIncludeLeaves: Record<
    (typeof employmentScopeOrder)[number],
    CompiledSourcingWireNode[]
  > = {
    any_employment: [],
    current_employment: [],
    past_employment: [],
  };
  const derivedCompanyNodes: Partial<
    Record<(typeof employmentScopeOrder)[number], CompiledSourcingWireNode>
  > = {};
  const employmentExcludeLeaves: CompiledSourcingWireNode[] = [];

  for (const row of sourcingFieldCatalog) {
    for (const mode of ["include", "exclude"] as const) {
      const filter = parsed.data.filters.find(
        (candidate) => candidate.field === row.key && candidate.mode === mode,
      );
      if (filter === undefined) continue;
      if (
        row.valueType === "company" &&
        mode === "include" &&
        isDerivedChecklistFilter(filter)
      ) {
        // Never a scope include leaf: it must match a different stint than
        // the scope's own title or seniority leaves, so it is combined with
        // them below by `all_of` rather than the correlating `and`.
        derivedCompanyNodes[row.scope] = derivedCompanyNode(filter, row);
        continue;
      }
      const compiled = compileFilterNode(filter, row, options.asOfDateUtc);
      // A derived ceiling keeps people the provider has no figure for: the
      // row's `missing` operator pairs with the `=<` leaf (probe P3,
      // 2026-10-03). An authored legacy filter on the same row is not derived
      // and stays a single leaf. A derived filter never has a minimum, so
      // `compiled` is always the one `=<` leaf.
      const node =
        row.valueType === "range" &&
        "missing" in row.operators &&
        isDerivedChecklistFilter(filter)
          ? group("or", [
              compiled,
              leaf(row.providerPath, row.operators.missing, null),
            ])
          : compiled;
      const nodes =
        mode === "exclude" && "op" in node && node.op === "and"
          ? node.conditions
          : [node];
      if (row.scope === "person") {
        personLeaves.push(...nodes);
      } else if (mode === "include") {
        scopeIncludeLeaves[row.scope].push(...nodes);
      } else {
        employmentExcludeLeaves.push(...nodes);
      }
    }
  }

  const rootChildren: CompiledSourcingWireNode[] = [...personLeaves];
  for (const scope of employmentScopeOrder) {
    const nodes = scopeIncludeLeaves[scope];
    const companyNode = derivedCompanyNodes[scope];
    if (companyNode === undefined) {
      if (nodes.length > 0) rootChildren.push(group("and", nodes));
    } else if (nodes.length === 0) {
      rootChildren.push(companyNode);
    } else {
      rootChildren.push(allOf(group("and", nodes), companyNode));
    }
  }
  rootChildren.push(...employmentExcludeLeaves);

  return {
    ok: true,
    value: Object.freeze({
      filters: deepFreeze(group("and", rootChildren)),
      sorts: deepFreeze(compileSort(parsed.data.sort)),
    }),
  };
}

export type SourcingSearchChipFormat =
  "flag" | "months" | "radius" | "range" | "value";

export type SourcingSearchChip = Readonly<{
  displayGroup: SourcingFilterDisplayGroup;
  /** S4 (PRO-304), T5 (PRO-312), PRO-460. True exactly for
   * `deriveSafeNarrowing`'s own filters: `current_role_tenure_months`,
   * `years_of_experience`, `current_company`, `past_company` and
   * `any_company` — a checklist spec's derived-only pool keys. Never true for
   * a legacy spec, whose filters carry no `derived` field at all. */
  derived: boolean;
  field: SourcingFieldKey;
  format: SourcingSearchChipFormat;
  /** `field|mode|value` — stable across spec versions, which is what a chip
   * removal command (F2) removes by and what the diff below keys on. */
  key: string;
  max: number | null;
  min: number | null;
  mode: SourcingFilterMode;
  /** S4 (PRO-304). A checklist filter's own stamped origin, or null for a
   * legacy spec's filter (no such field exists) or a checklist filter that
   * carries none. Always null for a `derived` chip: the model never authors
   * narrowing, so `deriveSafeNarrowing`'s own output stamps no origin. */
  origin: SourcingChecklistRequirementOrigin | null;
  radiusKm: number | null;
  value: string | null;
}>;

function chip(
  row: SourcingCatalogRow,
  filter: SourcingSearchFilter | SourcingChecklistFilter,
  format: SourcingSearchChipFormat,
  value: string | null,
  min: number | null,
  max: number | null,
  radiusKm: number | null,
): SourcingSearchChip {
  const derived =
    "derived" in filter &&
    filter.derived !== null &&
    filter.derived !== undefined;
  const origin = derived
    ? null
    : "origin" in filter && filter.origin !== undefined
      ? filter.origin
      : null;
  return Object.freeze({
    displayGroup: row.displayGroup,
    derived,
    field: row.key,
    format,
    key: `${row.key}|${filter.mode}|${value ?? ""}`,
    max,
    min,
    mode: filter.mode,
    origin,
    radiusKm,
    value,
  });
}

/**
 * One chip per value for a multi-value row (text, set, enum, company), one
 * chip for the whole filter otherwise. Chips are data only — no English
 * crosses this boundary; `apps/web/messages/en.json` renders phrasing in F2.
 */
export function describeSourcingSearchChips(
  spec: SourcingCrustSearchSpec,
): readonly SourcingSearchChip[] {
  const chips: SourcingSearchChip[] = [];
  for (const row of sourcingFieldCatalog) {
    for (const filter of spec.filters) {
      if (filter.field !== row.key) continue;
      switch (row.valueType) {
        case "text":
        case "set":
        case "enum":
        case "company": {
          for (const value of sortedUtf8(filter.values ?? [])) {
            chips.push(chip(row, filter, "value", value, null, null, null));
          }
          break;
        }
        case "range": {
          chips.push(
            chip(row, filter, "range", null, filter.min, filter.max, null),
          );
          break;
        }
        case "tenure_months":
        case "recency_months": {
          chips.push(
            chip(row, filter, "months", null, filter.min, filter.max, null),
          );
          break;
        }
        case "radius": {
          const location = (filter.values ?? [])[0] ?? null;
          chips.push(
            chip(row, filter, "radius", location, null, null, filter.radiusKm),
          );
          break;
        }
        case "flag": {
          chips.push(chip(row, filter, "flag", null, null, null, null));
          break;
        }
      }
    }
  }
  return Object.freeze(chips);
}

export type SourcingSearchSpecDiff = Readonly<{
  changedFilterCount: number;
  filters: Readonly<{
    added: readonly string[];
    changed: readonly string[];
    removed: readonly string[];
  }>;
  /** S1 (PRO-300): true when the previous and next specs are different kinds
   * (legacy vs checklist) -- the one migration path from a legacy version to
   * a checklist version is a completed chat turn, never an in-place edit. */
  kindChanged: boolean;
  ranking: Readonly<{
    added: readonly string[];
    /** F7 (PRO-257): a kept criterion whose `values`/`companyIds`/`min`/`max`
     * changed without its weight moving -- reported separately from
     * `reweighted` because a Member re-scoping a signal's parameters is a
     * different edit than re-weighting it. */
    reparameterized: readonly string[];
    removed: readonly string[];
    reweighted: readonly string[];
  }>;
  /** S1 (PRO-300): empty for a legacy spec (and for a checklist spec's
   * previous version when it was legacy -- see `kindChanged`). Keyed by
   * requirement id, mirroring `filters`/`ranking`'s own key-based shape.
   * `changed` fires when the rule, allowance or label differs. */
  requirements: Readonly<{
    added: readonly string[];
    changed: readonly string[];
    removed: readonly string[];
  }>;
  sortChanged: boolean;
}>;

function sameValues(
  left: readonly string[] | null,
  right: readonly string[] | null,
): boolean {
  if (left === null || right === null) return left === right;
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function sameCompanyIds(
  left: readonly number[] | null,
  right: readonly number[] | null,
): boolean {
  if (left === null || right === null) return left === right;
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function sameCriterionParams(
  before: SourcingSearchCriterion,
  current: SourcingSearchCriterion,
): boolean {
  return (
    sameValues(before.values, current.values) &&
    sameCompanyIds(before.companyIds, current.companyIds) &&
    before.min === current.min &&
    before.max === current.max
  );
}

/**
 * Computed, never stored, styled after
 * `packages/domain/src/campaign-sequence-diff.ts`. A chip's key already
 * encodes its value, so only single-chip-per-filter formats (range, months,
 * radius, flag) can appear as "changed" rather than added/removed — the same
 * key persisting while its bound moved.
 */
export function diffSourcingSearchSpecs(
  previous: SourcingCrustSearchSpec | null,
  next: SourcingCrustSearchSpec,
): SourcingSearchSpecDiff {
  const previousChips =
    previous === null ? [] : describeSourcingSearchChips(previous);
  const nextChips = describeSourcingSearchChips(next);
  const previousByKey = new Map(
    previousChips.map((entry) => [entry.key, entry]),
  );
  const nextByKey = new Map(nextChips.map((entry) => [entry.key, entry]));

  const added: string[] = [];
  const changed: string[] = [];
  for (const [key, current] of nextByKey) {
    const before = previousByKey.get(key);
    if (before === undefined) {
      added.push(key);
      continue;
    }
    if (
      before.min !== current.min ||
      before.max !== current.max ||
      before.radiusKm !== current.radiusKm ||
      before.value !== current.value
    ) {
      changed.push(key);
    }
  }
  const removed = [...previousByKey.keys()].filter(
    (key) => !nextByKey.has(key),
  );

  const previousCriteria = previous === null ? [] : previous.ranking;
  const previousCriteriaByKey = new Map(
    previousCriteria.map((criterion) => [
      sourcingSearchCriterionKey(criterion),
      criterion,
    ]),
  );
  const nextCriteriaByKey = new Map(
    next.ranking.map((criterion) => [
      sourcingSearchCriterionKey(criterion),
      criterion,
    ]),
  );

  const rankingAdded: string[] = [];
  const reweighted: string[] = [];
  const reparameterized: string[] = [];
  for (const [key, current] of nextCriteriaByKey) {
    const before = previousCriteriaByKey.get(key);
    if (before === undefined) {
      rankingAdded.push(key);
      continue;
    }
    if (before.weight !== current.weight) reweighted.push(key);
    if (!sameCriterionParams(before, current)) reparameterized.push(key);
  }
  const rankingRemoved = [...previousCriteriaByKey.keys()].filter(
    (key) => !nextCriteriaByKey.has(key),
  );

  const previousKind =
    previous === null ? null : isSourcingChecklistSpec(previous);
  const nextKind = isSourcingChecklistSpec(next);
  const kindChanged = previousKind !== null && previousKind !== nextKind;

  const previousRequirements =
    previous !== null && isSourcingChecklistSpec(previous) && !kindChanged
      ? previous.requirements
      : [];
  const nextRequirements = isSourcingChecklistSpec(next)
    ? next.requirements
    : [];
  const previousRequirementsById = new Map(
    previousRequirements.map((requirement) => [requirement.id, requirement]),
  );
  const nextRequirementsById = new Map(
    nextRequirements.map((requirement) => [requirement.id, requirement]),
  );

  const requirementsAdded: string[] = [];
  const requirementsChanged: string[] = [];
  for (const [id, current] of nextRequirementsById) {
    const before = previousRequirementsById.get(id);
    if (before === undefined) {
      requirementsAdded.push(id);
      continue;
    }
    if (
      before.label !== current.label ||
      JSON.stringify(before.rule) !== JSON.stringify(current.rule) ||
      before.allowance.min !== current.allowance.min ||
      before.allowance.max !== current.allowance.max
    ) {
      requirementsChanged.push(id);
    }
  }
  const requirementsRemoved = [...previousRequirementsById.keys()].filter(
    (id) => !nextRequirementsById.has(id),
  );

  return Object.freeze({
    changedFilterCount: added.length + removed.length + changed.length,
    filters: Object.freeze({
      added: Object.freeze(added),
      changed: Object.freeze(changed),
      removed: Object.freeze(removed),
    }),
    kindChanged,
    ranking: Object.freeze({
      added: Object.freeze(rankingAdded),
      reparameterized: Object.freeze(reparameterized),
      removed: Object.freeze(rankingRemoved),
      reweighted: Object.freeze(reweighted),
    }),
    requirements: Object.freeze({
      added: Object.freeze(requirementsAdded),
      changed: Object.freeze(requirementsChanged),
      removed: Object.freeze(requirementsRemoved),
    }),
    sortChanged: previous !== null && previous.sort !== next.sort,
  });
}
