import type {
  StrategyFiltersV1,
  StrategyFiltersV2,
  StrategyFiltersV3,
} from "./strategy.ts";

/**
 * Visible Strategy retrieval warnings. They never reject a generated or edited
 * Strategy; they name a pool boundary a reviewer should confirm.
 */
export const strategyRetrievalWarningCodes = Object.freeze([
  "strategy_location_rule_uncovered",
] as const);

export type StrategyRetrievalWarningCode =
  (typeof strategyRetrievalWarningCodes)[number];

const personLocationSetFields: ReadonlySet<string> = new Set([
  "person_city",
  "person_country",
  "person_region",
]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocationBoundaryLeaf(node: Readonly<Record<string, unknown>>) {
  if (node.kind === "set")
    return (
      node.polarity === "include" &&
      typeof node.field === "string" &&
      personLocationSetFields.has(node.field) &&
      Array.isArray(node.values) &&
      node.values.length > 0
    );
  return (
    node.kind === "radius" &&
    node.field === "person_location" &&
    node.relation === "within"
  );
}

/**
 * A route is bounded when a positive person-location leaf lies on its
 * all-path; an `any` group is bounded only when every alternative is.
 */
function routeHasLocationBoundary(node: unknown): boolean {
  if (!isRecord(node)) return false;
  if (node.kind === "all" || node.kind === "any") {
    const children = Array.isArray(node.children) ? node.children : [];
    return node.kind === "all"
      ? children.some(routeHasLocationBoundary)
      : children.length > 0 && children.every(routeHasLocationBoundary);
  }
  return isLocationBoundaryLeaf(node);
}

/** True when every retrieval route obeys a person-location boundary. */
export function strategyFiltersBoundLocation(
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3,
): boolean {
  return (
    filters.hardConstraints.some(
      (constraint) =>
        isRecord(constraint) && isLocationBoundaryLeaf(constraint),
    ) || routeHasLocationBoundary(filters.root)
  );
}

export function strategyRetrievalWarnings(
  input: Readonly<{
    filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3;
    locationRuleCovered: boolean;
  }>,
): readonly StrategyRetrievalWarningCode[] {
  return Object.freeze(
    input.locationRuleCovered && !strategyFiltersBoundLocation(input.filters)
      ? ["strategy_location_rule_uncovered" as const]
      : [],
  );
}
