import { describe, expect, it } from "vitest";

import { normalizeStrategyGroundingManifestV1 } from "@provena/domain";

import {
  proposedBlockChangeV1Schema,
  proposedBlockChangeV2Schema,
  parseStrategyCrustdataContractPair,
  strategyAgentOutcomeV1Schema,
  strategyAgentOutcomeV2Schema,
  strategyContentV1Schema,
  strategyContentV2Schema,
  strategyCriteriaV1Schema,
  strategyDirectEditV1Schema,
  strategyDirectEditV2Schema,
  strategyEmploymentPredicateGroupV1Schema,
  strategyFilterLeafV1Schema,
  strategyFiltersV1Schema,
  strategyFiltersV2Schema,
  strategyGenerationOutputV1Schema,
  strategyGenerationOutputV2Schema,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyGroundingManifestV1Schema,
  strategyReadinessDtoSchema,
  strategyReadyDtoSchema,
  strategyWorkspaceStateSchema,
} from "../src/index.js";

const source = {
  contentChecksum: "a".repeat(64),
  sourceKey: "role_brain.must_have.1",
  sourceKind: "role_brain_item",
} as const;

function validContent() {
  return {
    criteria: {
      items: [
        {
          description: "Prioritize people who have built outbound teams.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "outbound_builder",
          label: "Outbound builder",
          magnitude: 3,
          ordinal: 0,
          weightLabel: "high",
        },
        {
          description:
            "Exclude candidates currently working as Account Executives.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["exclude_ae"],
          id: "avoid_ae",
          label: "Current Account Executive",
          magnitude: null,
          ordinal: 1,
          weightLabel: null,
        },
      ],
      schemaVersion: 1,
    },
    filters: {
      hardConstraints: [
        {
          field: "current_title",
          id: "exclude_ae",
          kind: "set",
          polarity: "exclude",
          values: ["Account Executive"],
        },
      ],
      root: {
        children: [
          {
            field: "person_country",
            id: "country",
            kind: "set",
            polarity: "include",
            values: ["Canada"],
          },
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 1,
    },
  } as const;
}

function validGrounding() {
  return {
    entries: [
      { block: "filters", itemKey: "country", sources: [source] },
      { block: "filters", itemKey: "exclude_ae", sources: [source] },
      { block: "criteria", itemKey: "avoid_ae", sources: [source] },
      { block: "criteria", itemKey: "outbound_builder", sources: [source] },
    ],
    schemaVersion: 1,
  } as const;
}

describe("Strategy content contracts", () => {
  it("parses only exact Filters/mapping pairs and keeps V1 distinct", () => {
    expect(
      parseStrategyCrustdataContractPair({
        filtersSchemaVersion: 1,
        mappingContractId: strategyCrustdataMappingContractId,
      }),
    ).toEqual({
      filtersSchemaVersion: 1,
      mappingContractId: strategyCrustdataMappingContractId,
    });
    expect(
      parseStrategyCrustdataContractPair({
        filtersSchemaVersion: 2,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      }),
    ).toEqual({
      filtersSchemaVersion: 2,
      mappingContractId: strategyCrustdataMappingContractIdV2,
    });
    expect(
      parseStrategyCrustdataContractPair({
        filtersSchemaVersion: 2,
        mappingContractId: strategyCrustdataMappingContractId,
      }),
    ).toBeNull();
    expect(
      parseStrategyCrustdataContractPair({
        filtersSchemaVersion: 1,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      }),
    ).toBeNull();
  });

  it("accepts strict Filters, Criteria, content, and complete Brain grounding", () => {
    const content = validContent();
    const grounding = validGrounding();

    expect(strategyFiltersV1Schema.parse(content.filters)).toEqual(
      content.filters,
    );
    expect(strategyCriteriaV1Schema.parse(content.criteria)).toEqual(
      content.criteria,
    );
    expect(strategyContentV1Schema.parse(content)).toEqual(content);
    expect(strategyGroundingManifestV1Schema.parse(grounding)).toEqual(
      grounding,
    );
    expect(
      strategyGenerationOutputV1Schema.parse({
        content,
        grounding,
        schemaVersion: 1,
      }),
    ).toBeDefined();
  });

  it("validates V2 description correlation across content, edit and generation envelopes", () => {
    const filters = {
      hardConstraints: [],
      root: {
        children: [
          {
            id: "current_employment",
            kind: "same_employment",
            predicate: {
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
    } as const;
    const content = { criteria: validContent().criteria, filters };
    const grounding = {
      entries: [
        { block: "filters", itemKey: "description", sources: [source] },
        { block: "filters", itemKey: "title", sources: [source] },
        { block: "criteria", itemKey: "avoid_ae", sources: [source] },
        { block: "criteria", itemKey: "outbound_builder", sources: [source] },
      ],
      schemaVersion: 1,
    } as const;

    // This content intentionally has no hard constraint, so remove the V1
    // criterion that referenced one before validating the cross-block pair.
    const compatibleContent = {
      criteria: {
        items: [validContent().criteria.items[0]],
        schemaVersion: 1,
      },
      filters,
    } as const;
    const compatibleGrounding = {
      entries: grounding.entries.filter(
        (entry) => entry.itemKey !== "avoid_ae",
      ),
      schemaVersion: 1,
    } as const;
    expect(strategyFiltersV2Schema.safeParse(filters).success).toBe(true);
    expect(strategyContentV2Schema.safeParse(compatibleContent).success).toBe(
      true,
    );
    expect(
      strategyDirectEditV2Schema.safeParse({
        changeKind: "filters",
        filters,
        schemaVersion: 1,
      }).success,
    ).toBe(true);
    expect(
      strategyGenerationOutputV2Schema.safeParse({
        content: compatibleContent,
        grounding: compatibleGrounding,
        schemaVersion: 1,
      }).success,
    ).toBe(true);
    const proposal = {
      changedBlocks: ["filters"],
      criteria: null,
      filters,
      schemaVersion: 1,
      sources: [
        {
          claimKey: "description",
          sourceKey: "role_brain.description",
          sourceKind: "role_brain_item",
        },
      ],
    } as const;
    expect(proposedBlockChangeV2Schema.safeParse(proposal).success).toBe(true);
    expect(
      strategyAgentOutcomeV2Schema.safeParse({
        kind: "proposed_change",
        message: "Correlate the description with the exact current role.",
        proposal,
        schemaVersion: 1,
        sources: proposal.sources,
      }).success,
    ).toBe(true);

    const ready = {
      approvalId: "00000000-0000-4000-8000-000000000001",
      approvedAt: "2026-09-08T00:00:00Z",
      companyBrainVersionId: "00000000-0000-4000-8000-000000000002",
      companyId: "00000000-0000-4000-8000-000000000003",
      content: compatibleContent,
      contentChecksum: "b".repeat(64),
      criteriaSchemaVersion: 1,
      filtersSchemaVersion: 2,
      grounding: compatibleGrounding,
      groundingChecksum: "c".repeat(64),
      mappingContractId: strategyCrustdataMappingContractIdV2,
      outcome: "ready",
      roleBrainVersionId: "00000000-0000-4000-8000-000000000004",
      roleId: "00000000-0000-4000-8000-000000000005",
      strategyId: "00000000-0000-4000-8000-000000000006",
      strategyRootLockVersion: 3,
      strategyVersionId: "00000000-0000-4000-8000-000000000007",
    } as const;
    expect(strategyReadyDtoSchema.safeParse(ready).success).toBe(true);
    expect(strategyReadinessDtoSchema.safeParse(ready).success).toBe(true);
    expect(
      strategyReadyDtoSchema.safeParse({
        ...ready,
        mappingContractId: strategyCrustdataMappingContractId,
      }).success,
    ).toBe(false);

    expect(strategyFiltersV1Schema.safeParse(filters).success).toBe(false);
    expect(strategyContentV1Schema.safeParse(content).success).toBe(false);
    expect(
      strategyDirectEditV1Schema.safeParse({
        changeKind: "filters",
        filters,
        schemaVersion: 1,
      }).success,
    ).toBe(false);
  });

  it("rejects unknown/provider-shaped fields, beta syntax, and invalid bounds", () => {
    const valid = validContent().filters;
    const invalidChildren = [
      {
        field: "basic_profile.normalized_title.matched_title",
        id: "normalized_title",
        kind: "set",
        polarity: "include",
        values: ["Seller"],
      },
      {
        field: "headline",
        id: "pipe",
        kind: "text",
        match: "all_words",
        polarity: "include",
        value: "VP|Director",
      },
      {
        comparison: "lt",
        field: "current_company_headcount",
        id: "zero_headcount",
        kind: "integer_bound",
        value: 0,
      },
    ];

    invalidChildren.forEach((child) => {
      expect(
        strategyFiltersV1Schema.safeParse({
          ...valid,
          root: { children: [child], id: "root", kind: "all" },
        }).success,
      ).toBe(false);
    });
    expect(
      strategyFiltersV1Schema.safeParse({ ...valid, providerRequest: {} })
        .success,
    ).toBe(false);
  });

  it("enforces the shared depth, literal, radius, and domain boundary", () => {
    const leaf = {
      field: "current_title",
      id: "title",
      kind: "set",
      polarity: "include",
      values: ["SDR"],
    } as const;
    let predicate: Record<string, unknown> = {
      children: [leaf, { ...leaf, id: "title_peer" }],
      id: "predicate_3",
      kind: "all",
    };
    for (const id of ["predicate_2", "predicate_1", "predicate_0"]) {
      predicate = { children: [predicate], id, kind: "all" };
    }

    expect(
      strategyFiltersV1Schema.safeParse({
        hardConstraints: [],
        root: {
          children: [
            {
              id: "current_employment",
              kind: "same_employment",
              predicate,
              scope: "current",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      }).success,
    ).toBe(false);

    let adversarialPredicate: Record<string, unknown> = {
      children: [leaf],
      id: "deep_99",
      kind: "all",
    };
    for (let depth = 98; depth >= 0; depth -= 1) {
      adversarialPredicate = {
        children: [adversarialPredicate],
        id: `deep_${depth}`,
        kind: "all",
      };
    }
    expect(() =>
      strategyEmploymentPredicateGroupV1Schema.safeParse(adversarialPredicate),
    ).not.toThrow();
    expect(
      strategyEmploymentPredicateGroupV1Schema.safeParse(adversarialPredicate)
        .success,
    ).toBe(false);

    expect(
      strategyFilterLeafV1Schema.safeParse({
        center: { kind: "label", value: "Toronto | Canada" },
        field: "person_location",
        id: "radius",
        kind: "radius",
        radiusKm: 25.5,
        relation: "within",
      }).success,
    ).toBe(false);
    expect(
      strategyFilterLeafV1Schema.safeParse({
        center: { kind: "coordinates", latitude: 43.65, longitude: -79.38 },
        field: "person_location",
        id: "radius",
        kind: "radius",
        radiusKm: 25.5,
        relation: "within",
      }).success,
    ).toBe(true);
    expect(
      strategyFilterLeafV1Schema.safeParse({
        center: {
          kind: "coordinates",
          latitude: 0.0000001,
          longitude: -79.38,
        },
        field: "person_location",
        id: "over_precise_radius",
        kind: "radius",
        radiusKm: 25.5,
        relation: "within",
      }).success,
    ).toBe(false);
    expect(
      strategyFilterLeafV1Schema.safeParse({
        field: "current_company_domain",
        id: "domain",
        kind: "set",
        polarity: "include",
        values: ["café.example"],
      }).success,
    ).toBe(false);
    expect(
      strategyFilterLeafV1Schema.safeParse({
        field: "current_company_domain",
        id: "domain",
        kind: "set",
        polarity: "include",
        values: ["xn--caf-dma.example"],
      }).success,
    ).toBe(true);
    expect(
      strategyFilterLeafV1Schema.safeParse({
        field: "current_company_domain",
        id: "domain",
        kind: "set",
        polarity: "include",
        values: ["example.xn--caf-"],
      }).success,
    ).toBe(false);
  });

  it("rejects C1 controls and unpaired surrogates without banning assistant punctuation", () => {
    for (const value of ["bad\u0085value", "bad\ud800value"]) {
      expect(
        strategyFilterLeafV1Schema.safeParse({
          field: "headline",
          id: "headline",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value,
        }).success,
      ).toBe(false);
    }

    expect(
      strategyAgentOutcomeV1Schema.safeParse({
        kind: "grounded_explanation",
        message: "The current choice is VP | Director.",
        proposal: null,
        schemaVersion: 1,
        sources: [
          {
            claimKey: "claim",
            sourceKey: "role_brain.must_have.1",
            sourceKind: "role_brain_item",
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("requires negative leaves at top-level hard constraints", () => {
    const filters = validContent().filters;
    expect(
      strategyFiltersV1Schema.safeParse({
        ...filters,
        hardConstraints: [],
        root: {
          children: [filters.hardConstraints[0]],
          id: "root",
          kind: "any",
        },
      }).success,
    ).toBe(false);
  });

  it("requires one same-employment wrapper for a conjunctive scope", () => {
    const split = {
      hardConstraints: [],
      root: {
        children: [
          {
            field: "current_title",
            id: "title",
            kind: "set",
            polarity: "include",
            values: ["SDR"],
          },
          {
            comparison: "lt",
            field: "current_company_headcount",
            id: "headcount",
            kind: "integer_bound",
            value: 500,
          },
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 1,
    };
    expect(strategyFiltersV1Schema.safeParse(split).success).toBe(false);

    const correlated = {
      ...split,
      root: {
        children: [
          {
            id: "current_employment",
            kind: "same_employment",
            predicate: {
              children: split.root.children,
              id: "predicate",
              kind: "all",
            },
            scope: "current",
          },
        ],
        id: "root",
        kind: "all",
      },
    };
    expect(strategyFiltersV1Schema.safeParse(correlated).success).toBe(true);
  });

  it("requires correlated hard IDs to be unavoidable and Criteria-complete", () => {
    const hard = {
      hardConstraints: [
        {
          hardLeafIds: ["sdr"],
          id: "current_hard",
          kind: "same_employment_hard",
          predicate: {
            children: [
              {
                children: [
                  {
                    field: "current_title",
                    id: "bdr",
                    kind: "set",
                    polarity: "include",
                    values: ["BDR"],
                  },
                  {
                    field: "current_title",
                    id: "sdr",
                    kind: "set",
                    polarity: "include",
                    values: ["SDR"],
                  },
                ],
                id: "title_any",
                kind: "any",
              },
              {
                comparison: "lt",
                field: "current_company_headcount",
                id: "headcount",
                kind: "integer_bound",
                value: 500,
              },
            ],
            id: "predicate",
            kind: "all",
          },
          scope: "current",
        },
      ],
      root: {
        children: [
          {
            field: "person_country",
            id: "country",
            kind: "set",
            polarity: "include",
            values: ["Canada"],
          },
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 1,
    };
    expect(strategyFiltersV1Schema.safeParse(hard).success).toBe(false);

    const incomplete = validContent();
    expect(
      strategyContentV1Schema.safeParse({
        ...incomplete,
        criteria: {
          ...incomplete.criteria,
          items: [incomplete.criteria.items[0]],
        },
      }).success,
    ).toBe(false);
  });

  it("derives exact effect-sensitive labels and contiguous ordinals", () => {
    const criteria = validContent().criteria;
    expect(
      strategyCriteriaV1Schema.safeParse({
        ...criteria,
        items: [
          {
            ...criteria.items[0],
            effect: "penalty",
            weightLabel: "high",
          },
          criteria.items[1],
        ],
      }).success,
    ).toBe(false);
    expect(
      strategyCriteriaV1Schema.safeParse({
        ...criteria,
        items: criteria.items.map((item) => ({ ...item, ordinal: 1 })),
      }).success,
    ).toBe(false);
  });

  it("rejects executable or provider-shaped syntax in readable Criteria", () => {
    for (const description of [
      "Use basic_profile.headline for this preference.",
      "Apply the (.) operator to this preference.",
      "Prefer VP|Director profiles.",
    ]) {
      const content = structuredClone(validContent()) as unknown as {
        criteria: { items: Array<{ description: string }> };
      };
      content.criteria.items[0]!.description = description;
      expect(strategyContentV1Schema.safeParse(content).success).toBe(false);
    }
  });
});

describe("Strategy agent and read DTO contracts", () => {
  const agentSource = {
    claimKey: "claim",
    sourceKey: "role_brain.must_have.1",
    sourceKind: "role_brain_item",
  } as const;

  it("keeps all four assistant outcomes mutually exclusive", () => {
    const outcomes = [
      {
        kind: "grounded_explanation",
        message: "The Strategy prioritizes outbound-building experience.",
        proposal: null,
        schemaVersion: 1,
        sources: [agentSource],
      },
      {
        kind: "pushback_warning",
        message: "That request conflicts with the current Role Brain.",
        proposal: null,
        schemaVersion: 1,
        sources: [agentSource],
        warningCode: "brain_contradiction",
      },
      {
        kind: "out_of_scope_refusal",
        message: "Candidate diagnosis is outside Strategy scope.",
        proposal: null,
        schemaVersion: 1,
        sources: [],
        topic: "rejection_diagnosis",
      },
      {
        kind: "proposed_change",
        message: "I can update the Criteria block.",
        proposal: {
          changedBlocks: ["criteria"],
          criteria: validContent().criteria,
          filters: null,
          schemaVersion: 1,
          sources: [agentSource],
        },
        schemaVersion: 1,
        sources: [agentSource],
      },
    ];

    expect(
      outcomes.map(
        (outcome) => strategyAgentOutcomeV1Schema.parse(outcome).kind,
      ),
    ).toEqual([
      "grounded_explanation",
      "pushback_warning",
      "out_of_scope_refusal",
      "proposed_change",
    ]);
    expect(
      strategyAgentOutcomeV1Schema.safeParse({
        ...outcomes[2],
        sources: [agentSource],
      }).success,
    ).toBe(false);
  });

  it("requires exact canonical after-state for every declared proposal block", () => {
    expect(
      proposedBlockChangeV1Schema.safeParse({
        changedBlocks: ["filters"],
        criteria: validContent().criteria,
        filters: null,
        schemaVersion: 1,
        sources: [agentSource],
      }).success,
    ).toBe(false);

    expect(
      proposedBlockChangeV1Schema.safeParse({
        changedBlocks: ["filters", "criteria"],
        criteria: validContent().criteria,
        filters: {
          ...validContent().filters,
          hardConstraints: [
            ...validContent().filters.hardConstraints,
            {
              field: "headline",
              id: "exclude_agency",
              kind: "text",
              match: "phrase",
              polarity: "exclude",
              value: "agency recruiter",
            },
          ],
        },
        schemaVersion: 1,
        sources: [agentSource],
      }).success,
    ).toBe(false);
  });

  it("accepts only strict discriminated direct-edit block shapes", () => {
    const content = validContent();
    expect(
      strategyDirectEditV1Schema.parse({
        changeKind: "filters",
        filters: content.filters,
        schemaVersion: 1,
      }),
    ).toEqual({
      changeKind: "filters",
      filters: content.filters,
      schemaVersion: 1,
    });
    expect(
      strategyDirectEditV1Schema.safeParse({
        changeKind: "criteria",
        criteria: content.criteria,
        filters: content.filters,
        schemaVersion: 1,
      }).success,
    ).toBe(false);
    expect(
      strategyDirectEditV1Schema.safeParse({
        changeKind: "hard_exclusion_bundle",
        criteria: {
          ...content.criteria,
          items: content.criteria.items.filter(
            (item) => item.effect !== "hard_exclude",
          ),
        },
        filters: content.filters,
        schemaVersion: 1,
      }).success,
    ).toBe(false);
    expect(
      strategyDirectEditV1Schema.safeParse({
        changeKind: "hard_exclusion_bundle",
        criteria: content.criteria,
        filters: content.filters,
        schemaVersion: 1,
      }).success,
    ).toBe(true);
  });

  it("accepts every derived workspace state and fails readiness closed", () => {
    [
      "not_started",
      "queued",
      "processing",
      "retrying",
      "generated_unreviewed",
      "changed_unreviewed",
      "approved",
      "stale",
      "failed",
      "unavailable",
      "conflict",
    ].forEach((state) =>
      expect(strategyWorkspaceStateSchema.parse(state)).toBe(state),
    );

    expect(
      strategyReadinessDtoSchema.parse({ outcome: "strategy_unapproved" }),
    ).toEqual({ outcome: "strategy_unapproved" });
    expect(
      strategyReadinessDtoSchema.safeParse({
        content: validContent(),
        outcome: "strategy_unapproved",
      }).success,
    ).toBe(false);
  });
});

describe("Strategy contract/domain alignment", () => {
  it("uses the same canonical grounding item order", () => {
    const normalized = normalizeStrategyGroundingManifestV1(
      {
        ...validGrounding(),
        entries: [...validGrounding().entries].reverse(),
      },
      validContent(),
      "brain_generation",
    );

    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.value).toEqual(validGrounding());
    expect(
      strategyGroundingManifestV1Schema.safeParse(normalized.value).success,
    ).toBe(true);
  });
});
