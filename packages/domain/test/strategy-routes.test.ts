import { describe, expect, it } from "vitest";

import {
  allocateStrategyRouteLimits,
  canonicalStrategyJson,
  checksumStrategyContentV3,
  normalizeStrategyContentV3,
  normalizeStrategyFiltersV3,
  renderStrategyFiltersV3,
  strategyRetrievalRoutesV3,
  type StrategyFiltersV3,
} from "../src/index.js";

const mappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;

function title(id: string, value: string) {
  return {
    field: "current_title",
    id,
    kind: "set",
    polarity: "include",
    values: [value],
  } as const;
}

function routedFilters(routes?: unknown) {
  return {
    hardConstraints: [
      {
        field: "person_region",
        id: "nyc_region",
        kind: "set",
        polarity: "include",
        values: ["New York"],
      },
    ],
    root: {
      children: [
        title("core_ic", "Software Engineer"),
        {
          children: [
            title("mover_title", "Backend Engineer"),
            {
              field: "recently_changed_jobs",
              id: "mover_signal",
              kind: "boolean",
              value: true,
            },
          ],
          id: "active_movers",
          kind: "all",
        },
      ],
      id: "root",
      kind: "any",
    },
    ...(routes === undefined ? {} : { routes }),
    schemaVersion: 3,
  };
}

const namedRoutes = [
  {
    childId: "active_movers",
    intent: "Active movers",
    kind: "filtered",
    share: 40,
    sort: "recently_changed_jobs",
  },
  {
    childId: "core_ic",
    intent: "  Core NYC ICs ",
    kind: "filtered",
    share: 60,
    sort: "profile_updated",
  },
];

const criteria = {
  items: [
    {
      description: "Builds production systems.",
      effect: "positive",
      hardConstraintFilterIds: [],
      id: "systems",
      label: "Systems",
      magnitude: 2,
      ordinal: 0,
      weightLabel: "medium",
    },
    {
      description: "The Role is based in the New York area.",
      effect: "hard_exclude",
      hardConstraintFilterIds: ["nyc_region"],
      id: "nyc_area",
      label: "New York area",
      magnitude: null,
      ordinal: 1,
      weightLabel: null,
    },
  ],
  schemaVersion: 1,
};

describe("Filters V3 named routes", () => {
  it("keeps content without routes byte-identical and implies one whole-root route", async () => {
    const withoutRoutes = normalizeStrategyFiltersV3(routedFilters());
    expect(withoutRoutes.ok).toBe(true);
    if (!withoutRoutes.ok) return;
    expect(Object.hasOwn(withoutRoutes.value, "routes")).toBe(false);
    expect(strategyRetrievalRoutesV3(withoutRoutes.value)).toEqual([
      {
        childId: null,
        intent: null,
        kind: "filtered",
        ordinal: 0,
        share: 100,
        sort: "profile_updated",
      },
    ]);
    const content = normalizeStrategyContentV3({
      criteria,
      filters: routedFilters(),
    });
    expect(content.ok).toBe(true);
    if (!content.ok) return;
    // Pinned before routes existed: absent routes never change a checksum.
    expect(
      await checksumStrategyContentV3(content.value, mappingContractId),
    ).toBe(
      await checksumStrategyContentV3(
        {
          criteria: content.value.criteria,
          filters: {
            hardConstraints: content.value.filters.hardConstraints,
            root: content.value.filters.root,
            schemaVersion: 3,
          },
        },
        mappingContractId,
      ),
    );
  });

  it("normalizes routes into root-child order with trimmed intents", () => {
    const normalized = normalizeStrategyFiltersV3(routedFilters(namedRoutes));
    expect(normalized).toMatchObject({ ok: true });
    if (!normalized.ok) return;
    expect(normalized.value.routes).toEqual([
      {
        childId: "core_ic",
        intent: "Core NYC ICs",
        kind: "filtered",
        share: 60,
        sort: "profile_updated",
      },
      {
        childId: "active_movers",
        intent: "Active movers",
        kind: "filtered",
        share: 40,
        sort: "recently_changed_jobs",
      },
    ]);
    expect(
      strategyRetrievalRoutesV3(normalized.value).map((route) => [
        route.ordinal,
        route.childId,
      ]),
    ).toEqual([
      [0, "core_ic"],
      [1, "active_movers"],
    ]);
    expect(renderStrategyFiltersV3(normalized.value).split("\n")).toEqual([
      expect.stringMatching(/^Targeting: /u),
      'Hard constraint: region is any of "New York"',
      'Route: "Core NYC ICs" retrieves core_ic by profile_updated for 60% of the batch',
      'Route: "Active movers" retrieves active_movers by recently_changed_jobs for 40% of the batch',
    ]);
  });

  it.each([
    ["an empty route list", []],
    [
      "shares that do not sum to 100",
      [
        { ...namedRoutes[0], share: 30 },
        { ...namedRoutes[1], share: 60 },
      ],
    ],
    [
      "a share below ten percent",
      [
        { ...namedRoutes[0], share: 5 },
        { ...namedRoutes[1], share: 95 },
      ],
    ],
    ["an uncovered root child", [{ ...namedRoutes[1], share: 100 }]],
    ["a duplicate child", [namedRoutes[1], { ...namedRoutes[1], share: 40 }]],
    [
      "a nested child that is not a direct root child",
      [namedRoutes[1], { ...namedRoutes[0], childId: "mover_title" }],
    ],
    [
      "an unknown sort",
      [namedRoutes[1], { ...namedRoutes[0], sort: "salary" }],
    ],
    [
      "an unknown kind",
      [namedRoutes[1], { ...namedRoutes[0], kind: "ranked" }],
    ],
    ["a blank intent", [namedRoutes[1], { ...namedRoutes[0], intent: " " }]],
    ["an extra route key", [namedRoutes[1], { ...namedRoutes[0], limit: 50 }]],
    [
      "a non-integer share",
      [namedRoutes[1], { ...namedRoutes[0], share: 40.5 }],
    ],
  ])("refuses %s", (_label, routes) => {
    expect(normalizeStrategyFiltersV3(routedFilters(routes))).toMatchObject({
      error: { code: "strategy_route_invalid" },
      ok: false,
    });
  });

  it("refuses routes over an all root", () => {
    const filters = routedFilters(namedRoutes) as {
      root: { kind: string };
    };
    filters.root.kind = "all";
    expect(normalizeStrategyFiltersV3(filters)).toMatchObject({
      ok: false,
    });
  });

  it("refuses more than four routes", () => {
    const children = ["a", "b", "c", "d", "e"].map((id) =>
      title(`child_${id}`, `Engineer ${id}`),
    );
    const filters = {
      hardConstraints: [],
      root: { children, id: "root", kind: "any" },
      routes: children.map((child) => ({
        childId: child.id,
        intent: child.id,
        kind: "filtered",
        share: 20,
        sort: "provider_id",
      })),
      schemaVersion: 3,
    };
    expect(normalizeStrategyFiltersV3(filters)).toMatchObject({
      error: { code: "strategy_route_invalid", path: "filters.routes" },
      ok: false,
    });
  });

  it("changes the checksum when a route changes", async () => {
    const first = normalizeStrategyContentV3({
      criteria,
      filters: routedFilters(namedRoutes),
    });
    const second = normalizeStrategyContentV3({
      criteria,
      filters: routedFilters([
        { ...namedRoutes[0], share: 50 },
        { ...namedRoutes[1], share: 50 },
      ]),
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(
      await checksumStrategyContentV3(first.value, mappingContractId),
    ).not.toBe(
      await checksumStrategyContentV3(second.value, mappingContractId),
    );
    const filters: StrategyFiltersV3 = first.value.filters;
    expect(filters.routes).toHaveLength(2);
  });
});

describe("Filters V3 routes database parity", () => {
  // supabase/tests/82_strategy_filters_v3_routes.test.sql pins the same
  // vector, so the stored checksum and rendering cannot drift.
  it("matches the database checksum and rendering parity vector", async () => {
    const parity = normalizeStrategyContentV3({
      criteria,
      filters: routedFilters(namedRoutes),
    });
    expect(parity.ok).toBe(true);
    if (!parity.ok) return;
    expect(canonicalStrategyJson(parity.value.filters)).toMatchInlineSnapshot(
      `"{"hardConstraints":[{"field":"person_region","id":"nyc_region","kind":"set","polarity":"include","values":["New York"]}],"root":{"children":[{"field":"current_title","id":"core_ic","kind":"set","polarity":"include","values":["Software Engineer"]},{"children":[{"field":"current_title","id":"mover_title","kind":"set","polarity":"include","values":["Backend Engineer"]},{"field":"recently_changed_jobs","id":"mover_signal","kind":"boolean","value":true}],"id":"active_movers","kind":"all"}],"id":"root","kind":"any"},"routes":[{"childId":"core_ic","intent":"Core NYC ICs","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"active_movers","intent":"Active movers","kind":"filtered","share":40,"sort":"recently_changed_jobs"}],"schemaVersion":3}"`,
    );
    expect(
      await checksumStrategyContentV3(parity.value, mappingContractId),
    ).toBe("7ab9a24893edd9152c81df8480ad312912dad2757d279585fee6534d95022d38");
    expect(renderStrategyFiltersV3(parity.value.filters).split("\n")).toEqual([
      'Targeting: (current title is any of "Software Engineer" OR (current title is any of "Backend Engineer" AND recently changed jobs))',
      'Hard constraint: region is any of "New York"',
      'Route: "Core NYC ICs" retrieves core_ic by profile_updated for 60% of the batch',
      'Route: "Active movers" retrieves active_movers by recently_changed_jobs for 40% of the batch',
    ]);
  });
});

describe("allocateStrategyRouteLimits", () => {
  it.each([
    [300, [100], [300]],
    [300, [60, 40], [180, 120]],
    [100, [70, 10, 10, 10], [25, 25, 25, 25]],
    [100, [40, 30, 20, 10], [25, 25, 25, 25]],
    [200, [40, 30, 20, 10], [78, 58, 39, 25]],
    [101, [34, 33, 33], [35, 33, 33]],
    [100, [50, 50], [50, 50]],
    [120, [55, 45], [66, 54]],
    [500, [25, 25, 25, 25], [125, 125, 125, 125]],
  ])(
    "splits a batch of %i by shares %j into %j",
    (batchSize, shares, expected) => {
      const limits = allocateStrategyRouteLimits({
        batchSize,
        minimumLimit: 25,
        shares,
      });
      expect(limits).toEqual(expected);
      expect(limits?.reduce((total, limit) => total + limit, 0)).toBe(
        batchSize,
      );
    },
  );

  it("refuses a batch that cannot give every route its minimum", () => {
    expect(
      allocateStrategyRouteLimits({
        batchSize: 99,
        minimumLimit: 25,
        shares: [25, 25, 25, 25],
      }),
    ).toBeNull();
  });
});
