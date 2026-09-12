import {
  ungroundedStrategyRankedRouteQueryTermsV3,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
} from "@provena/domain";

function collectStrings(value: unknown, texts: string[]): void {
  if (typeof value === "string") {
    texts.push(value);
    return;
  }
  if (Array.isArray(value))
    value.forEach((item) => collectStrings(item, texts));
}

/** Literal values a Filters tree carries: titles, companies and locations. */
function collectFilterLiterals(value: unknown, texts: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectFilterLiterals(item, texts));
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, entry] of Object.entries(value)) {
    if (key === "value" || key === "values") collectStrings(entry, texts);
    collectFilterLiterals(entry, texts);
  }
}

/**
 * The root children whose ranked query has a term no reviewed source
 * contains. Sources are the caller's Brain evidence plus the Strategy's own
 * filter literals; a route intent or another query never grounds a query.
 */
export function strategyRankedRoutesWithUngroundedQueries(
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3,
  sources: readonly string[],
): readonly string[] {
  if (filters.schemaVersion !== 3 || filters.routes === undefined) {
    return Object.freeze([]);
  }
  const corpus = [...sources];
  collectFilterLiterals(
    { hardConstraints: filters.hardConstraints, root: filters.root },
    corpus,
  );
  return Object.freeze(
    filters.routes.flatMap((route) =>
      route.kind === "ranked" &&
      ungroundedStrategyRankedRouteQueryTermsV3(route.query, corpus).length > 0
        ? [route.childId]
        : [],
    ),
  );
}
