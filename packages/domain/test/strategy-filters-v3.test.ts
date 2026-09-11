import { describe, expect, it } from "vitest";

import {
  canonicalStrategyContentJsonV3,
  checksumStrategyContentV3,
  compareStrategyContentV3,
  deriveStrategyDirectEditGroundingV1,
  evaluateStrategyProposalV3,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyFiltersV1,
  normalizeStrategyFiltersV2,
  normalizeStrategyFiltersV3,
  normalizeStrategyGroundingManifestV3,
  renderStrategyFiltersV3,
  strategyEnumSetVocabularyV3,
  upgradeStrategyContentV2ToV3,
  upgradeStrategyFiltersV2ToV3,
  type StrategyContentV3,
  type StrategyFiltersV2,
  type StrategyGroundingManifestV1,
} from "../src/index.js";

const checksum = "b".repeat(64);

function headline(id = "headline", value = "software engineer") {
  return {
    field: "headline",
    id,
    kind: "text",
    match: "all_words",
    polarity: "include",
    value,
  } as const;
}

function filters(
  rootChildren: readonly unknown[],
  hardConstraints: readonly unknown[] = [],
  kind: "all" | "any" = "all",
) {
  return {
    hardConstraints,
    root: { children: rootChildren, id: "root", kind },
    schemaVersion: 3,
  };
}

function currentJob(children: readonly unknown[], id = "current_job") {
  return {
    id,
    kind: "same_employment",
    predicate: { children, id: `${id}_predicate`, kind: "all" },
    scope: "current",
  };
}

const positiveCriterion = {
  description: "Prioritize hands-on engineering ownership.",
  effect: "positive",
  hardConstraintFilterIds: [],
  id: "ownership",
  label: "Ownership",
  magnitude: 3,
  ordinal: 0,
  weightLabel: "high",
} as const;

const openToWork = {
  field: "open_to_work",
  id: "receptive",
  kind: "boolean",
  value: true,
} as const;

function seniorIcContent(): StrategyContentV3 {
  const result = normalizeStrategyContentV3({
    criteria: { items: [positiveCriterion], schemaVersion: 1 },
    filters: filters([
      currentJob([
        {
          field: "current_title",
          id: "engineer_title",
          kind: "set",
          polarity: "include",
          values: ["Software Engineer"],
        },
        {
          field: "current_seniority",
          id: "senior_level",
          kind: "enum_set",
          values: ["senior"],
        },
      ]),
      {
        comparison: "gte",
        field: "years_of_experience",
        id: "experienced",
        kind: "integer_bound",
        value: 5,
      },
      openToWork,
    ]),
  });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function groundingFor(content: StrategyContentV3): StrategyGroundingManifestV1 {
  return {
    entries: [
      ...["engineer_title", "experienced", "receptive", "senior_level"].map(
        (itemKey) => ({
          block: "filters" as const,
          itemKey,
          sources: [
            {
              contentChecksum: checksum,
              sourceKey: `role_brain.${itemKey}`,
              sourceKind: "role_brain_item" as const,
            },
          ],
        }),
      ),
      ...content.criteria.items.map((item) => ({
        block: "criteria" as const,
        itemKey: item.id,
        sources: [
          {
            contentChecksum: checksum,
            sourceKey: `role_brain.${item.id}`,
            sourceKind: "role_brain_item" as const,
          },
        ],
      })),
    ],
    schemaVersion: 1,
  };
}

describe("Filters V3 vocabulary", () => {
  it("maps closed-vocabulary literals onto canonical labels in UTF-8 order", () => {
    const result = normalizeStrategyFiltersV3(
      filters([
        headline(),
        {
          field: "any_function",
          id: "functions",
          kind: "enum_set",
          values: [" information technology ", "Engineering"],
        },
        {
          field: "current_company_status",
          id: "status",
          kind: "enum_set",
          values: ["Active"],
        },
      ]),
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.value.root.children.slice(1)).toEqual([
      {
        field: "any_function",
        id: "functions",
        kind: "enum_set",
        values: ["Engineering", "Information Technology"],
      },
      {
        field: "current_company_status",
        id: "status",
        kind: "enum_set",
        values: ["active"],
      },
    ]);
  });

  it("refuses unknown labels, case-folded duplicates and oversized sets", () => {
    const enumLeaf = (field: string, values: readonly unknown[]) =>
      filters([headline(), { field, id: "levels", kind: "enum_set", values }]);
    expect(
      normalizeStrategyFiltersV3(enumLeaf("any_seniority", ["Senior IC"])),
    ).toEqual({
      error: {
        code: "strategy_filter_invalid",
        kind: "validation",
        path: "filters.root.children.1.values.0",
      },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV3(
        enumLeaf("any_seniority", ["Senior", "senior"]),
      ),
    ).toMatchObject({ error: { code: "strategy_filter_invalid" }, ok: false });
    expect(
      normalizeStrategyFiltersV3(
        enumLeaf("any_seniority", [
          ...strategyEnumSetVocabularyV3("any_seniority"),
          "Unknown",
        ]),
      ),
    ).toMatchObject({ error: { code: "strategy_filter_invalid" }, ok: false });
    expect(
      normalizeStrategyFiltersV3(
        enumLeaf("current_company_status", ["Acquired"]),
      ),
    ).toMatchObject({ error: { code: "strategy_filter_invalid" }, ok: false });
  });

  it("bounds integers per field, recency months and field-of-study matching", () => {
    const bound = (field: string, value: number) =>
      filters([
        headline(),
        { comparison: "gte", field, id: "bound", kind: "integer_bound", value },
      ]);
    expect(normalizeStrategyFiltersV3(bound("years_of_experience", 0)).ok).toBe(
      true,
    );
    expect(
      normalizeStrategyFiltersV3(bound("years_of_experience", 61)).ok,
    ).toBe(false);
    expect(
      normalizeStrategyFiltersV3(
        filters([
          headline(),
          {
            id: "past_job",
            kind: "same_employment",
            predicate: {
              children: [
                {
                  comparison: "gte",
                  field: "past_company_headcount",
                  id: "past_headcount",
                  kind: "integer_bound",
                  value: 0,
                },
                {
                  field: "past_title",
                  id: "past_title",
                  kind: "set",
                  polarity: "include",
                  values: ["Engineer"],
                },
              ],
              id: "past_predicate",
              kind: "all",
            },
            scope: "past",
          },
        ]),
      ).ok,
    ).toBe(false);
    const recency = (months: number) =>
      filters([
        headline(),
        {
          field: "profile_updated_within",
          id: "updated",
          kind: "recency_months",
          months,
        },
      ]);
    expect(normalizeStrategyFiltersV3(recency(120)).ok).toBe(true);
    expect(normalizeStrategyFiltersV3(recency(0)).ok).toBe(false);
    expect(normalizeStrategyFiltersV3(recency(121)).ok).toBe(false);
    const study = (match: string) =>
      filters([
        headline(),
        {
          field: "education_field_of_study",
          id: "study",
          kind: "text",
          match,
          polarity: "include",
          value: "computer science",
        },
      ]);
    expect(normalizeStrategyFiltersV3(study("all_words")).ok).toBe(true);
    expect(normalizeStrategyFiltersV3(study("phrase")).ok).toBe(false);
    expect(
      normalizeStrategyFiltersV3(
        filters(
          [headline()],
          [
            {
              field: "education_field_of_study",
              id: "study",
              kind: "text",
              match: "phrase",
              polarity: "exclude",
              value: "computer science",
            },
          ],
        ),
      ).ok,
    ).toBe(false);
  });

  it("keeps new leaves out of the V1 and V2 vocabularies", () => {
    const v3Leaf = {
      field: "recently_changed_jobs",
      id: "changed",
      kind: "boolean",
      value: true,
    };
    expect(
      normalizeStrategyFiltersV1({
        ...filters([headline(), v3Leaf]),
        schemaVersion: 1,
      }),
    ).toMatchObject({ error: { code: "strategy_filter_invalid" }, ok: false });
    expect(
      normalizeStrategyFiltersV2({
        ...filters([headline(), v3Leaf]),
        schemaVersion: 2,
      }),
    ).toMatchObject({ error: { code: "strategy_filter_invalid" }, ok: false });
    expect(normalizeStrategyFiltersV3(filters([headline(), v3Leaf])).ok).toBe(
      true,
    );
  });

  it("applies employment scope and correlation to every new employment field", () => {
    expect(
      normalizeStrategyFiltersV3(
        filters([
          {
            field: "current_title",
            id: "title",
            kind: "set",
            polarity: "include",
            values: ["Engineer"],
          },
          {
            field: "current_seniority",
            id: "level",
            kind: "enum_set",
            values: ["Senior"],
          },
        ]),
      ),
    ).toEqual({
      error: {
        code: "strategy_employment_correlation_required",
        kind: "validation",
        path: "filters.root",
      },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV3(
        filters([
          {
            id: "past_job",
            kind: "same_employment",
            predicate: {
              children: [
                {
                  field: "current_seniority",
                  id: "level",
                  kind: "enum_set",
                  values: ["Senior"],
                },
                headline(),
              ],
              id: "past_predicate",
              kind: "all",
            },
            scope: "past",
          },
        ]),
      ),
    ).toMatchObject({
      error: { code: "strategy_employment_scope_mismatch" },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV3(
        filters(
          [headline()],
          [
            {
              field: "current_function",
              id: "function",
              kind: "enum_set",
              values: ["Engineering"],
            },
          ],
        ),
      ),
    ).toMatchObject({
      error: { code: "strategy_hard_constraint_invalid" },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV3(
        filters(
          [headline()],
          [
            {
              comparison: "lte",
              field: "years_of_experience",
              id: "years",
              kind: "integer_bound",
              value: 15,
            },
          ],
        ),
      ).ok,
    ).toBe(true);
  });
});

describe("Filters V3 conflict rule", () => {
  const noCurrentEmployment = {
    field: "no_current_employment",
    id: "between_roles",
    kind: "boolean",
    value: true,
  } as const;
  const currentTitle = {
    field: "current_title",
    id: "current_title",
    kind: "set",
    polarity: "include",
    values: ["Engineer"],
  } as const;

  it("refuses a route requiring and forbidding current employment", () => {
    expect(
      normalizeStrategyFiltersV3(filters([currentTitle, noCurrentEmployment])),
    ).toEqual({
      error: {
        code: "strategy_filter_conflict",
        kind: "validation",
        path: "filters.root.children.1",
      },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV3(filters([headline()], [noCurrentEmployment]))
        .ok,
    ).toBe(true);
    expect(
      normalizeStrategyFiltersV3(
        filters([currentTitle], [noCurrentEmployment]),
      ),
    ).toMatchObject({
      error: {
        code: "strategy_filter_conflict",
        path: "filters.hardConstraints.0",
      },
      ok: false,
    });
  });

  it("allows the contradiction only across alternative routes", () => {
    expect(
      normalizeStrategyFiltersV3(
        filters([currentTitle, noCurrentEmployment], [], "any"),
      ).ok,
    ).toBe(true);
    expect(
      normalizeStrategyFiltersV3(
        filters([
          noCurrentEmployment,
          {
            children: [currentTitle, headline()],
            id: "routes",
            kind: "any",
          },
        ]),
      ),
    ).toMatchObject({ error: { code: "strategy_filter_conflict" }, ok: false });
  });

  it("refuses disjoint bounds and disjoint closed-vocabulary sets in one route", () => {
    const years = (id: string, comparison: string, value: number) => ({
      comparison,
      field: "years_of_experience",
      id,
      kind: "integer_bound",
      value,
    });
    expect(
      normalizeStrategyFiltersV3(
        filters([headline(), years("floor", "gt", 10), years("cap", "lt", 11)]),
      ),
    ).toMatchObject({ error: { code: "strategy_filter_conflict" }, ok: false });
    expect(
      normalizeStrategyFiltersV3(
        filters([
          headline(),
          years("floor", "gte", 10),
          years("cap", "lte", 10),
        ]),
      ).ok,
    ).toBe(true);
    const level = (id: string, values: readonly string[]) => ({
      field: "current_seniority",
      id,
      kind: "enum_set",
      values,
    });
    expect(
      normalizeStrategyFiltersV3(
        filters([
          currentJob([level("a", ["Senior"]), level("b", ["Director"])]),
        ]),
      ),
    ).toMatchObject({ error: { code: "strategy_filter_conflict" }, ok: false });
    expect(
      normalizeStrategyFiltersV3(
        filters([
          currentJob([
            level("a", ["Director", "Senior"]),
            level("b", ["Director"]),
          ]),
        ]),
      ).ok,
    ).toBe(true);
  });
});

describe("Filters V3 upgrade and content", () => {
  const v2Filters: StrategyFiltersV2 = {
    hardConstraints: [
      {
        field: "headline",
        id: "exclude_agency",
        kind: "text",
        match: "phrase",
        polarity: "exclude",
        value: "agency recruiter",
      },
    ],
    root: {
      children: [
        {
          id: "current_job",
          kind: "same_employment",
          predicate: {
            children: [
              {
                field: "current_role_description",
                id: "description",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "platform engineering",
              },
              {
                comparison: "lt",
                field: "current_company_headcount",
                id: "headcount",
                kind: "integer_bound",
                value: 500,
              },
            ],
            id: "current_predicate",
            kind: "all",
          },
          scope: "current",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 2,
  };

  it("upgrades V2 losslessly: only the schema version changes", () => {
    const upgraded = upgradeStrategyFiltersV2ToV3(v2Filters);
    expect(upgraded).toMatchObject({ ok: true });
    if (!upgraded.ok) return;
    expect({ ...upgraded.value, schemaVersion: 2 }).toEqual(v2Filters);
    expect(upgraded.value.schemaVersion).toBe(3);

    const content = normalizeStrategyContentV2({
      criteria: {
        items: [
          positiveCriterion,
          {
            description: "Never an agency recruiter.",
            effect: "hard_exclude",
            hardConstraintFilterIds: ["exclude_agency"],
            id: "no_agency",
            label: "No agency",
            magnitude: null,
            ordinal: 1,
            weightLabel: null,
          },
        ],
        schemaVersion: 1,
      },
      filters: v2Filters,
    });
    if (!content.ok) throw new Error(content.error.code);
    const upgradedContent = upgradeStrategyContentV2ToV3(content.value);
    expect(upgradedContent).toMatchObject({ ok: true });
    if (!upgradedContent.ok) return;
    expect(upgradedContent.value.criteria).toEqual(content.value.criteria);
  });

  it("gives V3 content its own identity, rendering, comparison and grounding", async () => {
    const content = seniorIcContent();
    const mapping = "crust-person-search-2025-11-01.strategy-filters-v3";
    expect(canonicalStrategyContentJsonV3(content, mapping)).toContain(
      '"schemaVersion":3',
    );
    await expect(checksumStrategyContentV3(content, mapping)).resolves.toMatch(
      /^[0-9a-f]{64}$/u,
    );
    expect(renderStrategyFiltersV3(content.filters)).toBe(
      'Targeting: (same current employment (current title is any of "Software Engineer" AND current seniority is any of "Senior") AND years of experience gte 5 AND open to work)',
    );
    expect(compareStrategyContentV3(content, content)).toMatchObject({
      ok: true,
      value: { kind: "no_change" },
    });
    expect(
      normalizeStrategyGroundingManifestV3(
        groundingFor(content),
        content,
        "brain_generation",
      ),
    ).toMatchObject({ ok: true });
  });

  it("evaluates full V3 proposals and keeps unchanged item lineage", async () => {
    const base = seniorIcContent();
    const changedFilters = filters([
      base.filters.root.children[0],
      base.filters.root.children[1],
      {
        field: "recently_changed_jobs",
        id: "receptive",
        kind: "boolean",
        value: true,
      },
    ]);
    const evaluation = evaluateStrategyProposalV3(base, {
      changedBlocks: ["filters"],
      criteria: null,
      filters: changedFilters,
      schemaVersion: 1,
    });
    expect(evaluation).toMatchObject({
      ok: true,
      value: { changedBlocks: ["filters"], kind: "proposed_change" },
    });
    if (!evaluation.ok) return;
    const grounding = await deriveStrategyDirectEditGroundingV1({
      baseContent: base,
      baseGrounding: groundingFor(base),
      editedContent: evaluation.value.proposedContent,
      reason: "Prefer recent movers over the open-to-work card.",
    });
    expect(grounding).toMatchObject({ ok: true });
    if (!grounding.ok) return;
    const byKey = new Map(
      grounding.value.entries.map((entry) => [entry.itemKey, entry.sources]),
    );
    expect(byKey.get("senior_level")?.[0]?.sourceKind).toBe("role_brain_item");
    expect(byKey.get("receptive")?.[0]?.sourceKind).toBe("human_reason");
  });

  // supabase/tests/80_strategy_filters_v3.test.sql pins the same vector, so
  // the stored checksum and rendering cannot drift from this implementation.
  it("matches the database checksum and rendering parity vector", async () => {
    const parity = normalizeStrategyContentV3({
      criteria: {
        items: [
          {
            description: "Builds distributed systems.",
            effect: "positive",
            hardConstraintFilterIds: [],
            id: "systems",
            label: "Systems depth",
            magnitude: 3,
            ordinal: 0,
            weightLabel: "high",
          },
        ],
        schemaVersion: 1,
      },
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              id: "current_role",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    field: "current_title",
                    id: "title",
                    kind: "set",
                    polarity: "include",
                    values: ["Software Engineer"],
                  },
                  {
                    field: "current_seniority",
                    id: "seniority",
                    kind: "enum_set",
                    values: ["Senior", "Director"],
                  },
                  {
                    comparison: "gte",
                    field: "current_company_tenure_years",
                    id: "tenure",
                    kind: "integer_bound",
                    value: 2,
                  },
                ],
                id: "current_predicate",
                kind: "all",
              },
              scope: "current",
            },
            {
              comparison: "gte",
              field: "years_of_experience",
              id: "experience",
              kind: "integer_bound",
              value: 5,
            },
            {
              field: "profile_updated_within",
              id: "fresh",
              kind: "recency_months",
              months: 6,
            },
            {
              field: "education_field_of_study",
              id: "study",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "Computer Science",
            },
            { field: "open_to_work", id: "open", kind: "boolean", value: true },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 3,
      },
    });
    expect(parity.ok).toBe(true);
    if (!parity.ok) return;
    await expect(
      checksumStrategyContentV3(
        parity.value,
        "crust-person-search-2025-11-01.strategy-filters-v3",
      ),
    ).resolves.toBe(
      "a719fe6eb280b7c33a2b2cdc66f7ef23eaca25eb280ddae22d2dc6f36491eb87",
    );
    expect(renderStrategyFiltersV3(parity.value.filters)).toBe(
      'Targeting: (same current employment (current title is any of "Software Engineer" AND current seniority is any of "Director", "Senior" AND current company tenure in years gte 2) AND years of experience gte 5 AND profile updated within 6 months AND education field of study includes all words "Computer Science" AND open to work)',
    );
  });
});
