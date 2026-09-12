import {
  sourcingCrustSearchRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  strategyCrustdataApiVersion,
  strategyCrustdataGoldenVectors,
  strategyCrustdataGoldenVectorsV2,
  strategyCrustdataGoldenVectorsV3,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  strategyCrustdataMappingCoverageV3,
  strategyCrustdataRejectedVectors,
  strategyCrustdataRejectedVectorsV3,
} from "@provena/contracts";
import { upgradeStrategyFiltersV2ToV3 } from "@provena/domain";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildStrategyCrustdataSearchRequest,
  compileStrategyCrustdataFilters,
  strategyCrustdataCompilerId,
  strategyCrustdataCompilerIdV2,
  strategyCrustdataCompilerIdV3,
  type CompiledStrategyCrustdataFilters,
} from "../src/strategy-crustdata-compiler.ts";

const expectedFilterHashes: Readonly<Record<string, string>> = Object.freeze({
  all_fields_current_past_any:
    "014414ff8ecc920fbcaf82e9c5679a6418f35fcc3c831fff8d21df7793933f91",
  correlated_hard_and_coordinate_radius:
    "53c18888f401b9cf25a5168bca22a4896a87c5f82c12fecb060f9f244041b113",
  headcount_all_bounds:
    "4c4885c629b414880b728a43c3efac9b4a781c96503816fd620b6e0576531bc8",
  or_rescue_hard_exclusions:
    "2991c17c27a8d5e540103faba81fa16f1ba17c16f86dfa846806a7e63e2da4c1",
  remaining_positive_leaf_variants:
    "50f1314f3c0483c8de7df691ecc59126231a22bfcb6975a166fa9181bda333bf",
  remaining_set_exclusion_variants:
    "aab7eaaebb766648b079bc2152a1de085fe1b445974daa87a0014044c7e4c21a",
  remaining_text_and_radius_exclusions:
    "a6d1272c508d6d0c9aa1a7644b6c9fdb0875213444f6647a14dcf73d9da636a7",
  root_only_all_no_hard_constraints:
    "b28653088039ff29c382af4d5f8dc7457863dc39c9703df6013be7015135c0d4",
  root_only_all_one_hard_constraint:
    "a6747d952d00fabae3b412d1f0d6ecba0c31ccb2139864ddfd54c5190140c90f",
  tenure_all_bounds_leap_clamp:
    "0c86b30b847e25fb56eed7f5859db0eed58fe21163275be4d08d655af5a122ed",
  tenure_nonleap_month_end:
    "cf9350dec2623b117e0ca0a11a5247b55ef37053783eb2e6142fcc4d848b795a",
});

const expectedRequestHashes = Object.freeze({
  100: "db1ed3b7bd20a68d9b4c44da07c288c4772175f70454449254b98b5e0f288b30",
  300: "99f58ea8b20d1e28bda0cfc6ccf5ca7298b520ee4d878e59699167eef73fa971",
  499: "5ae55bff487b07c2cef0ac7ca411aa433f12f59c35874ca51ce479e314cd1608",
  500: "c28335caac39f28c842d8582f14109b511ca4a62d47ccf0ea12c465d6b8713eb",
});

const expectedProjectionHash =
  "6c67ac6600acd4bc19043f696c1d481c9e93d947d2a1a83c93dfc7c7a6879c83";
const expectedEmptyExclusionHash =
  "1901e846720c5c8307ea3a12fecbf95dc7ae3e36507387682ddcfe8a995033c3";

const expectedV2FilterHashes: Readonly<Record<string, string>> = Object.freeze({
  current_role_description_only:
    "0342ddaab754c4fc5703979779ea4e21c88ace809284c4b534574ee9d2b9d3b0",
  divergent_current_roles_or_with_outer_hard_constraint:
    "da703cecba712bde2fdcc7a5b80e6ac1ccd26d6f7e635984528b74e68d887453",
});

const expectedV3FilterHashes: Readonly<Record<string, string>> = Object.freeze({
  all_v3_fields:
    "2ea3192dd16628c60f09b48bafe8741b8a525d8b5efae73347184b82a359933b",
  nyc_senior_ic:
    "29d0a5fcf34ecb95ead03388b1031977a10fcc228b349b9770f24ab4e947293e",
  open_to_work:
    "49cd83473842dbd0a7262204ca2c16c9988bc243e6000fc644b1699a1e0fdbf9",
  recently_left:
    "9f24df5b0464dfbdee28cfd40faba42031ec4cfc31b7b6eb7bbcd695fba13787",
});

function vector(id: string) {
  const value = strategyCrustdataGoldenVectors.find(
    (candidate) => candidate.id === id,
  );
  if (value === undefined) throw new Error(`Missing vector ${id}`);
  return value;
}

async function compileVector(
  id = "root_only_all_no_hard_constraints",
): Promise<CompiledStrategyCrustdataFilters> {
  const fixture = vector(id);
  const result = await compileStrategyCrustdataFilters({
    asOfDateUtc: fixture.input.asOfDate,
    filters: fixture.input.filters,
    mappingContractId: strategyCrustdataMappingContractId,
  });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function collectLeafIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((child) => collectLeafIds(child, ids));
    return ids;
  }
  if (typeof value !== "object" || value === null) return ids;
  const record = value as Record<string, unknown>;
  if (typeof record.field === "string" && typeof record.id === "string") {
    ids.add(record.id);
  }
  Object.values(record).forEach((child) => collectLeafIds(child, ids));
  return ids;
}

function findWireLeaf(
  value: unknown,
  field: string,
  type?: string,
): Record<string, unknown> | null {
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = findWireLeaf(child, field, type);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.field === field && (type === undefined || record.type === type)) {
    return record;
  }
  return findWireLeaf(record.conditions, field, type);
}

function tenureFilters(
  comparison: "gt" | "gte" | "lt" | "lte",
  months: number,
) {
  return {
    hardConstraints: [],
    root: {
      children: [
        {
          comparison,
          field: "current_role_tenure",
          id: "tenure",
          kind: "tenure_months",
          months,
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 1,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Strategy Crustdata compiler", () => {
  it("compiles V2 description routes with same-employment correlation and outer hard constraints", async () => {
    expect(Object.keys(expectedV2FilterHashes).sort()).toEqual(
      strategyCrustdataGoldenVectorsV2.map(({ id }) => id).sort(),
    );
    for (const fixture of strategyCrustdataGoldenVectorsV2) {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: fixture.input.filters,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      });
      expect(result).toMatchObject({
        ok: true,
        value: {
          compilerId: strategyCrustdataCompilerIdV2,
          filterHash: expectedV2FilterHashes[fixture.id],
          mappingContractId: strategyCrustdataMappingContractIdV2,
          wireFilter: fixture.expected,
        },
      });
      if (!result.ok) continue;
      expect(result.value.filterHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(Object.keys(result.value.explanationsByFilterId).sort()).toEqual(
        [...collectLeafIds(fixture.input.filters)].sort(),
      );
    }

    const concurrent = strategyCrustdataGoldenVectorsV2.find(
      ({ id }) =>
        id === "divergent_current_roles_or_with_outer_hard_constraint",
    );
    if (concurrent === undefined)
      throw new Error("Missing concurrent V2 vector");
    const result = await compileStrategyCrustdataFilters({
      asOfDateUtc: concurrent.input.asOfDate,
      filters: concurrent.input.filters,
      mappingContractId: strategyCrustdataMappingContractIdV2,
    });
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.wireFilter.conditions[0]).toMatchObject({ op: "or" });
    expect(result.value.wireFilter.conditions[1]).toEqual({
      field: "basic_profile.headline",
      type: "(!)",
      value: "agency recruiter",
    });
    const prepared = await buildStrategyCrustdataSearchRequest({
      compiled: result.value,
      excludedLinkedInProfileUrls: [],
      maximumExclusions: 5_000,
      requestedBatchSize: 100,
    });
    expect(prepared).toMatchObject({
      ok: true,
      value: {
        compilerId: strategyCrustdataCompilerIdV2,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      },
    });
    await expect(
      compileStrategyCrustdataFilters({
        asOfDateUtc: "2026-09-08",
        filters: {
          hardConstraints: [],
          root: {
            children: [
              {
                field: "current_title",
                id: "title",
                kind: "set",
                polarity: "include",
                values: ["Sales Director"],
              },
              {
                field: "current_role_description",
                id: "description",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "enterprise expansion",
              },
            ],
            id: "root",
            kind: "all",
          },
          schemaVersion: 2,
        },
        mappingContractId: strategyCrustdataMappingContractIdV2,
      }),
    ).resolves.toMatchObject({
      error: {
        code: "invalid_filters",
        path: "filters.root",
      },
      ok: false,
    });
  });

  it("executes every supported golden vector to its exact tree and pinned hash", async () => {
    expect(Object.keys(expectedFilterHashes).sort()).toEqual(
      strategyCrustdataGoldenVectors.map(({ id }) => id).sort(),
    );
    for (const fixture of strategyCrustdataGoldenVectors) {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: fixture.input.filters as never,
        mappingContractId: strategyCrustdataMappingContractId,
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) continue;
      expect(result.value).toMatchObject({
        apiVersion: strategyCrustdataApiVersion,
        asOfDateUtc: fixture.input.asOfDate,
        compilerId: strategyCrustdataCompilerId,
        filterHash: expectedFilterHashes[fixture.id],
        mappingContractId: strategyCrustdataMappingContractId,
        wireFilter: fixture.expected,
      });
      expect(Object.keys(result.value.explanationsByFilterId).sort()).toEqual(
        [...collectLeafIds(fixture.input.filters)].sort(),
      );
      expect(Object.isFrozen(result.value.wireFilter)).toBe(true);
      expect(Object.isFrozen(result.value.explanationsByFilterId)).toBe(true);
    }
  });

  it("runs rejected vectors through validation and refuses unresolved descriptions", async () => {
    for (const fixture of strategyCrustdataRejectedVectors) {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate as string,
        filters: fixture.input.filters as never,
        mappingContractId: strategyCrustdataMappingContractId,
      });
      if (fixture.expectedReason === "ungrounded_generated_coordinates") {
        expect(result).toMatchObject({ ok: true });
      } else if (
        fixture.expectedReason === "strategy_requires_compatibility_review"
      ) {
        expect(result).toMatchObject({
          error: {
            code: "strategy_requires_compatibility_review",
            field: "current_role_description",
          },
          ok: false,
        });
      } else {
        expect(result).toMatchObject({
          error: {
            code:
              fixture.expectedReason === "invalid_as_of_date"
                ? "invalid_as_of_date"
                : "invalid_filters",
          },
          ok: false,
        });
      }
    }
  });

  it("rejects unknown schemas, mappings and command keys atomically", async () => {
    const fixture = vector("root_only_all_no_hard_constraints");
    await expect(
      compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: { ...fixture.input.filters, schemaVersion: 4 } as never,
        mappingContractId: strategyCrustdataMappingContractId,
      }),
    ).resolves.toMatchObject({
      error: { code: "unsupported_filters_schema_version" },
      ok: false,
    });
    await expect(
      compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: { ...fixture.input.filters, schemaVersion: 3 } as never,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      }),
    ).resolves.toMatchObject({
      error: { code: "unsupported_mapping_contract" },
      ok: false,
    });
    await expect(
      compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: { ...fixture.input.filters, schemaVersion: 2 } as never,
        mappingContractId: strategyCrustdataMappingContractId,
      }),
    ).resolves.toMatchObject({
      error: { code: "unsupported_mapping_contract" },
      ok: false,
    });
    await expect(
      compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: fixture.input.filters,
        mappingContractId: "unknown",
      }),
    ).resolves.toMatchObject({
      error: { code: "unsupported_mapping_contract" },
      ok: false,
    });
    await expect(
      compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: fixture.input.filters,
        mappingContractId: strategyCrustdataMappingContractId,
        query: "provider syntax",
      } as never),
    ).resolves.toEqual({
      error: {
        code: "invalid_filters",
        field: null,
        filterId: null,
        path: "command",
      },
      ok: false,
    });
  });

  it.each([
    ["2024-03-31", 1, "2024-02-29"],
    ["2023-03-31", 1, "2023-02-28"],
    ["2024-01-31", 1, "2023-12-31"],
    ["2024-02-29", 12, "2023-02-28"],
    ["2024-02-29", 0, "2024-02-29"],
  ])(
    "subtracts clamped UTC months from %s by %i",
    async (asOfDateUtc, months, boundary) => {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc,
        filters: tenureFilters("gte", months) as never,
        mappingContractId: strategyCrustdataMappingContractId,
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(
        findWireLeaf(
          result.value.wireFilter,
          "experience.employment_details.current.start_date",
        ),
      ).toMatchObject({ type: "=<", value: boundary });
      expect(result.value.explanationsByFilterId.tenure).toMatchObject({
        boundaryDateUtc: boundary,
        wireOperator: "=<",
      });
    },
  );

  it.each([
    ["gt", "<"],
    ["gte", "=<"],
    ["lt", ">"],
    ["lte", "=>"],
  ] as const)(
    "reverses tenure comparator %s to %s",
    async (comparison, type) => {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc: "2024-03-31",
        filters: tenureFilters(comparison, 1) as never,
        mappingContractId: strategyCrustdataMappingContractId,
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(
        findWireLeaf(
          result.value.wireFilter,
          "experience.employment_details.current.start_date",
        ),
      ).toMatchObject({ type, value: "2024-02-29" });
    },
  );

  it("preserves same-employment groups and keeps hard constraints outside occupational OR", async () => {
    const correlated = await compileVector("all_fields_current_past_any");
    const root = correlated.wireFilter.conditions[0];
    expect(root).toMatchObject({ op: "and" });
    if (root === undefined || !("conditions" in root)) {
      throw new Error("Expected root group");
    }
    expect(
      root.conditions
        .slice(0, 3)
        .map((node) => ("conditions" in node ? node.op : null)),
    ).toEqual(["and", "and", "or"]);

    const hard = await compileVector("or_rescue_hard_exclusions");
    expect(hard.wireFilter.conditions).toHaveLength(3);
    expect(hard.wireFilter.conditions[0]).toMatchObject({ op: "or" });
    expect(hard.wireFilter.conditions.slice(1)).toEqual([
      {
        field: "experience.employment_details.current.title",
        type: "not_in",
        value: ["Account Executive"],
      },
      {
        field: "basic_profile.headline",
        type: "(!)",
        value: "agency recruiter",
      },
    ]);
  });

  it("normalizes Unicode and domains but preserves deliberate literal case", async () => {
    const makeFilters = (value: string, field = "headline") => ({
      hardConstraints: [],
      root: {
        children: [
          field === "current_company_domain"
            ? {
                field,
                id: "literal",
                kind: "set",
                polarity: "include",
                values: [value],
              }
            : {
                field,
                id: "literal",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value,
              },
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 1,
    });
    const compile = (filters: unknown) =>
      compileStrategyCrustdataFilters({
        asOfDateUtc: "2026-09-03",
        filters: filters as never,
        mappingContractId: strategyCrustdataMappingContractId,
      });
    const composed = await compile(makeFilters("Caf\u00e9"));
    const decomposed = await compile(makeFilters("Cafe\u0301"));
    expect(composed).toMatchObject({ ok: true });
    expect(decomposed).toMatchObject({ ok: true });
    if (!composed.ok || !decomposed.ok) return;
    expect(decomposed.value.filterHash).toBe(composed.value.filterHash);
    expect(
      findWireLeaf(composed.value.wireFilter, "basic_profile.headline"),
    ).toMatchObject({ value: "Caf\u00e9" });

    const upperDomain = await compile(
      makeFilters("Example.TEST", "current_company_domain"),
    );
    const lowerDomain = await compile(
      makeFilters("example.test", "current_company_domain"),
    );
    expect(upperDomain).toMatchObject({ ok: true });
    expect(lowerDomain).toMatchObject({ ok: true });
    if (!upperDomain.ok || !lowerDomain.ok) return;
    expect(upperDomain.value.filterHash).toBe(lowerDomain.value.filterHash);

    const full = await compileVector("all_fields_current_past_any");
    expect(
      findWireLeaf(
        full.wireFilter,
        "experience.employment_details.current.title",
        "in",
      ),
    ).toMatchObject({ value: ["VP", "vp"] });
  });

  it("uses only captured inputs despite caller mutation and tomorrow's wall clock", async () => {
    const fixture = vector("root_only_all_no_hard_constraints");
    const mutable = structuredClone(fixture.input.filters);
    const promise = compileStrategyCrustdataFilters({
      asOfDateUtc: fixture.input.asOfDate,
      filters: mutable,
      mappingContractId: strategyCrustdataMappingContractId,
    });
    const mutableLeaf = mutable.root.children[0] as unknown as {
      values: string[];
    };
    mutableLeaf.values[0] = "Changed after invocation";
    const first = await promise;
    const second = await compileStrategyCrustdataFilters({
      asOfDateUtc: fixture.input.asOfDate,
      filters: fixture.input.filters,
      mappingContractId: strategyCrustdataMappingContractId,
    });
    expect(first).toEqual(second);

    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2099, 0, 1));
    const tomorrow = await compileStrategyCrustdataFilters({
      asOfDateUtc: fixture.input.asOfDate,
      filters: fixture.input.filters,
      mappingContractId: strategyCrustdataMappingContractId,
    });
    expect(tomorrow).toEqual(second);
  });

  it("performs no fetch and does not read the current clock", async () => {
    const fetch = vi.fn(() => {
      throw new Error("compiler attempted a fetch");
    });
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("compiler attempted to read the current clock");
    });
    await expect(compileVector()).resolves.toMatchObject({
      compilerId: strategyCrustdataCompilerId,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Strategy Crustdata compiler V3", () => {
  it("compiles every V3 golden vector to its exact tree and pinned hash", async () => {
    expect(Object.keys(expectedV3FilterHashes).sort()).toEqual(
      strategyCrustdataGoldenVectorsV3.map(({ id }) => id).sort(),
    );
    for (const fixture of strategyCrustdataGoldenVectorsV3) {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: fixture.input.filters,
        mappingContractId: strategyCrustdataMappingContractIdV3,
      });
      expect(result, fixture.id).toMatchObject({
        ok: true,
        value: {
          compilerId: strategyCrustdataCompilerIdV3,
          filterHash: expectedV3FilterHashes[fixture.id],
          mappingContractId: strategyCrustdataMappingContractIdV3,
          wireFilter: fixture.expected,
        },
      });
      if (!result.ok) continue;
      expect(Object.keys(result.value.explanationsByFilterId).sort()).toEqual(
        [...collectLeafIds(fixture.input.filters)].sort(),
      );
    }
  });

  it("exercises every V3 mapping in the golden corpus", () => {
    const covered = new Set(
      strategyCrustdataGoldenVectorsV3.flatMap(
        ({ mappingCoverage }) => mappingCoverage,
      ),
    );
    expect(
      strategyCrustdataMappingCoverageV3.filter((key) => !covered.has(key)),
    ).toEqual([]);
  });

  it("upgrades every V2 golden vector without changing its wire tree", async () => {
    for (const fixture of strategyCrustdataGoldenVectorsV2) {
      const upgraded = upgradeStrategyFiltersV2ToV3(fixture.input.filters);
      if (!upgraded.ok) throw new Error(upgraded.error.code);
      await expect(
        compileStrategyCrustdataFilters({
          asOfDateUtc: fixture.input.asOfDate,
          filters: upgraded.value,
          mappingContractId: strategyCrustdataMappingContractIdV3,
        }),
      ).resolves.toMatchObject({
        ok: true,
        value: {
          compilerId: strategyCrustdataCompilerIdV3,
          wireFilter: fixture.expected,
        },
      });
    }
  });

  it("refuses every rejected V3 vector before producing wire output", async () => {
    for (const fixture of strategyCrustdataRejectedVectorsV3) {
      const result = await compileStrategyCrustdataFilters({
        asOfDateUtc: fixture.input.asOfDate,
        filters: fixture.input.filters as never,
        mappingContractId: strategyCrustdataMappingContractIdV3,
      });
      expect(result, fixture.id).toMatchObject({
        error: { code: "invalid_filters" },
        ok: false,
      });
    }
  });

  it("explains recency boundaries and builds a recency-sorted V3 request", async () => {
    const fixture = strategyCrustdataGoldenVectorsV3.find(
      ({ id }) => id === "open_to_work",
    );
    if (fixture === undefined) throw new Error("Missing open_to_work vector");
    const compiled = await compileStrategyCrustdataFilters({
      asOfDateUtc: fixture.input.asOfDate,
      filters: fixture.input.filters,
      mappingContractId: strategyCrustdataMappingContractIdV3,
    });
    if (!compiled.ok) throw new Error(compiled.error.code);
    expect(compiled.value.explanationsByFilterId.active_profile).toEqual({
      boundaryDateUtc: "2024-02-29",
      sourceField: "profile_updated_within",
      sourceKind: "recency_months",
      wireField: "metadata.updated_at",
      wireOperator: "=>",
    });
    const prepared = await buildStrategyCrustdataSearchRequest({
      compiled: compiled.value,
      excludedLinkedInProfileUrls: [],
      maximumExclusions: 5_000,
      requestedBatchSize: 100,
    });
    expect(prepared).toMatchObject({
      ok: true,
      value: {
        compilerId: strategyCrustdataCompilerIdV3,
        mappingContractId: strategyCrustdataMappingContractIdV3,
      },
    });
    if (!prepared.ok) return;
    expect(prepared.value.request.sorts).toEqual([
      { field: "metadata.updated_at", order: "desc" },
      { field: "crustdata_person_id", order: "asc" },
    ]);
    expect(
      sourcingCrustSearchRequestSchema.safeParse(prepared.value.request)
        .success,
    ).toBe(true);
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled: {
          ...compiled.value,
          compilerId: strategyCrustdataCompilerIdV2,
          mappingContractId: strategyCrustdataMappingContractIdV2,
        },
        excludedLinkedInProfileUrls: [],
        maximumExclusions: 5_000,
        requestedBatchSize: 100,
      }),
    ).resolves.toEqual({
      error: { code: "invalid_compiled_filter" },
      ok: false,
    });
  });
});

describe("Strategy Crustdata request builder", () => {
  it.each([100, 300, 499, 500] as const)(
    "builds the exact projection and deterministic request for limit %i",
    async (requestedBatchSize) => {
      const compiled = await compileVector();
      const result = await buildStrategyCrustdataSearchRequest({
        compiled,
        excludedLinkedInProfileUrls: [],
        maximumExclusions: 5_000,
        requestedBatchSize,
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(result.value).toMatchObject({
        apiVersion: strategyCrustdataApiVersion,
        asOfDateUtc: compiled.asOfDateUtc,
        compilerId: strategyCrustdataCompilerId,
        exclusionHash: expectedEmptyExclusionHash,
        filterHash: compiled.filterHash,
        mappingContractId: strategyCrustdataMappingContractId,
        projectionHash: expectedProjectionHash,
        requestHash: expectedRequestHashes[requestedBatchSize],
        serializedRequestBytes: 597,
      });
      expect(result.value.request).toEqual({
        fields: [...sourcingProfessionalSearchProjectionV1],
        filters: compiled.wireFilter,
        limit: requestedBatchSize,
        sorts: [
          { field: "metadata.updated_at", order: "desc" },
          { field: "crustdata_person_id", order: "asc" },
        ],
      });
    },
  );

  it.each([99, 100.5, 501])("refuses invalid batch size %s", async (limit) => {
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled: await compileVector(),
        excludedLinkedInProfileUrls: [],
        maximumExclusions: 5_000,
        requestedBatchSize: limit,
      }),
    ).resolves.toEqual({
      error: { code: "invalid_requested_batch_size" },
      ok: false,
    });
  });

  it("canonicalizes, orders and hashes mechanical exclusions", async () => {
    const result = await buildStrategyCrustdataSearchRequest({
      compiled: await compileVector(),
      excludedLinkedInProfileUrls: [
        "https://linkedin.com/in/Zeta/",
        "https://www.linkedin.com/in/alpha",
      ],
      maximumExclusions: 2,
      requestedBatchSize: 300,
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        request: {
          post_processing: {
            exclude_profiles: [
              "https://www.linkedin.com/in/alpha",
              "https://www.linkedin.com/in/zeta",
            ],
          },
        },
        requestHash:
          "53bb5165c31d6ffc40e8e07dab9c58be73667fb2edfcaf76f92eaace6f7b1c34",
        exclusionHash:
          "21927b82000a72cc7526ae3a881b00e605f36dac84ff1015d8cf9d223156b3b3",
        projectionHash: expectedProjectionHash,
        serializedRequestBytes: 709,
      },
    });

    const reversed = await buildStrategyCrustdataSearchRequest({
      compiled: await compileVector(),
      excludedLinkedInProfileUrls: [
        "https://www.linkedin.com/in/alpha",
        "https://linkedin.com/in/Zeta/",
      ],
      maximumExclusions: 2,
      requestedBatchSize: 300,
    });
    expect(reversed).toMatchObject({
      ok: true,
      value: {
        exclusionHash:
          "21927b82000a72cc7526ae3a881b00e605f36dac84ff1015d8cf9d223156b3b3",
      },
    });
  });

  it("refuses duplicate, invalid and over-cap exclusions without truncating", async () => {
    const compiled = await compileVector();
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled,
        excludedLinkedInProfileUrls: [
          "https://linkedin.com/in/Example/",
          "https://www.linkedin.com/in/example",
        ],
        maximumExclusions: 2,
        requestedBatchSize: 300,
      }),
    ).resolves.toEqual({ error: { code: "duplicate_exclusion" }, ok: false });
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled,
        excludedLinkedInProfileUrls: ["http://linkedin.com/in/example"],
        maximumExclusions: 1,
        requestedBatchSize: 300,
      }),
    ).resolves.toEqual({ error: { code: "invalid_exclusion" }, ok: false });
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled,
        excludedLinkedInProfileUrls: [
          "https://linkedin.com/in/one",
          "https://linkedin.com/in/two",
        ],
        maximumExclusions: 1,
        requestedBatchSize: 300,
      }),
    ).resolves.toEqual({
      error: { code: "exclusion_capacity_reached" },
      ok: false,
    });
  });

  it.each([-1, 5_001, 1.5])(
    "refuses invalid exclusion limit %s",
    async (limit) => {
      await expect(
        buildStrategyCrustdataSearchRequest({
          compiled: await compileVector(),
          excludedLinkedInProfileUrls: [],
          maximumExclusions: limit,
          requestedBatchSize: 300,
        }),
      ).resolves.toEqual({
        error: { code: "invalid_exclusion_limit" },
        ok: false,
      });
    },
  );

  it("accepts exactly 5,000 exclusions but refuses a request over 256 KiB", async () => {
    const urls = Array.from(
      { length: 5_000 },
      (_, index) =>
        `https://www.linkedin.com/in/${"a".repeat(190)}${String(index).padStart(10, "0")}`,
    );
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled: await compileVector(),
        excludedLinkedInProfileUrls: urls,
        maximumExclusions: 5_000,
        requestedBatchSize: 500,
      }),
    ).resolves.toEqual({ error: { code: "request_too_large" }, ok: false });
  });

  it("rejects tampered compiled filters and ignores caller mutation after invocation", async () => {
    const compiled = await compileVector();
    await expect(
      buildStrategyCrustdataSearchRequest({
        compiled: { ...compiled, filterHash: "0".repeat(64) },
        excludedLinkedInProfileUrls: [],
        maximumExclusions: 5_000,
        requestedBatchSize: 300,
      }),
    ).resolves.toEqual({
      error: { code: "invalid_compiled_filter" },
      ok: false,
    });

    const exclusions = ["https://linkedin.com/in/original"];
    const promise = buildStrategyCrustdataSearchRequest({
      compiled,
      excludedLinkedInProfileUrls: exclusions,
      maximumExclusions: 2,
      requestedBatchSize: 300,
    });
    exclusions.push("https://linkedin.com/in/late-mutation");
    const result = await promise;
    expect(result).toMatchObject({
      ok: true,
      value: {
        request: {
          post_processing: {
            exclude_profiles: ["https://www.linkedin.com/in/original"],
          },
        },
      },
    });
  });
});
