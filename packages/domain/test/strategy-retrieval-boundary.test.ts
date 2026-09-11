import { describe, expect, it } from "vitest";

import {
  strategyFiltersBoundLocation,
  strategyRetrievalWarnings,
  type StrategyFiltersV2,
} from "../src/index.ts";

const title = (id: string, value: string) =>
  ({
    field: "current_title",
    id,
    kind: "text",
    match: "all_words",
    polarity: "include",
    value,
  }) as const;
const region = {
  field: "person_region",
  id: "nyc_region",
  kind: "set",
  polarity: "include",
  values: ["Connecticut", "New Jersey", "New York"],
} as const;
const unitedStates = {
  field: "person_country",
  id: "united_states",
  kind: "set",
  polarity: "include",
  values: ["United States"],
} as const;

function filters(
  root: StrategyFiltersV2["root"],
  hardConstraints: StrategyFiltersV2["hardConstraints"] = [],
): StrategyFiltersV2 {
  return { schemaVersion: 2, root, hardConstraints };
}

describe("Strategy retrieval boundary", () => {
  it("accepts a location boundary in hard constraints", () => {
    expect(
      strategyFiltersBoundLocation(
        filters(
          { id: "titles", kind: "any", children: [title("swe", "software")] },
          [region],
        ),
      ),
    ).toBe(true);
  });

  it("requires every alternative route to carry the boundary", () => {
    const core = {
      id: "core",
      kind: "all" as const,
      children: [region, title("swe", "software engineer")],
    };
    const relocation = {
      id: "relocation",
      kind: "all" as const,
      children: [unitedStates, title("senior", "senior software engineer")],
    };
    expect(
      strategyFiltersBoundLocation(
        filters({ id: "routes", kind: "any", children: [core, relocation] }),
      ),
    ).toBe(true);
    expect(
      strategyFiltersBoundLocation(
        filters({
          id: "routes",
          kind: "any",
          children: [core, title("unbounded", "software engineer")],
        }),
      ),
    ).toBe(false);
  });

  it("does not treat an excluded or outside location as a boundary", () => {
    expect(
      strategyFiltersBoundLocation(
        filters(
          { id: "titles", kind: "any", children: [title("swe", "software")] },
          [{ ...unitedStates, polarity: "exclude" }],
        ),
      ),
    ).toBe(false);
    expect(
      strategyFiltersBoundLocation(
        filters(
          { id: "titles", kind: "any", children: [title("swe", "software")] },
          [
            {
              center: { kind: "label", value: "New York" },
              field: "person_location",
              id: "outside_nyc",
              kind: "radius",
              radiusKm: 50,
              relation: "outside",
            },
          ],
        ),
      ),
    ).toBe(false);
  });

  it("warns only when the pinned Role Brain covers a location rule", () => {
    const unbounded = filters({
      id: "titles",
      kind: "any",
      children: [title("swe", "software")],
    });
    expect(
      strategyRetrievalWarnings({
        filters: unbounded,
        locationRuleCovered: true,
      }),
    ).toEqual(["strategy_location_rule_uncovered"]);
    expect(
      strategyRetrievalWarnings({
        filters: unbounded,
        locationRuleCovered: false,
      }),
    ).toEqual([]);
  });
});
