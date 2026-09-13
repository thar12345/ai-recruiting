import { describe, expect, it } from "vitest";

import {
  checksumStrategyDirectEditReason,
  deriveStrategyDirectEditGroundingV1,
  evaluateStrategyDirectEditV1,
  evaluateStrategyReadiness,
  strategyDirectEditReasonSourceKey,
  type StrategyContentV1,
  type StrategyGroundingManifestV1,
  type StrategyReadinessInput,
} from "../src/index.js";

const sourceChecksum = "a".repeat(64);
const mappingContractId = "synthetic-mapping-v1";

function scalarContent(): StrategyContentV1 {
  return {
    criteria: {
      items: [
        {
          description: "Has built repeatable outbound motions.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "outbound_skill",
          label: "Outbound experience",
          magnitude: 3,
          ordinal: 0,
          weightLabel: "high",
        },
        {
          description: "Must not currently be an Account Executive.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["exclude_ae"],
          id: "avoid_ae",
          label: "Exclude current Account Executives",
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
  };
}

function scalarGrounding(): StrategyGroundingManifestV1 {
  const source = {
    contentChecksum: sourceChecksum,
    sourceKey: "role_brain.must_have.1",
    sourceKind: "role_brain_item" as const,
  };
  return {
    entries: [
      { block: "filters", itemKey: "country", sources: [source] },
      { block: "filters", itemKey: "exclude_ae", sources: [source] },
      { block: "criteria", itemKey: "avoid_ae", sources: [source] },
      { block: "criteria", itemKey: "outbound_skill", sources: [source] },
    ],
    schemaVersion: 1,
  };
}

function withSecondHardExclusion(
  content: StrategyContentV1,
): StrategyContentV1 {
  return {
    criteria: {
      items: [
        ...content.criteria.items,
        {
          description: "Must not have an agency recruiter headline.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["exclude_agency"],
          id: "avoid_agency",
          label: "Exclude agency recruiters",
          magnitude: null,
          ordinal: content.criteria.items.length,
          weightLabel: null,
        },
      ],
      schemaVersion: 1,
    },
    filters: {
      ...content.filters,
      hardConstraints: [
        ...content.filters.hardConstraints,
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
  };
}

function withSecondPositiveCriterion(
  content: StrategyContentV1,
): StrategyContentV1 {
  return {
    ...content,
    criteria: {
      ...content.criteria,
      items: [
        content.criteria.items[0]!,
        {
          description: "Has operated effectively in early-stage companies.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "early_stage",
          label: "Early-stage experience",
          magnitude: 2,
          ordinal: 1,
          weightLabel: "medium",
        },
        { ...content.criteria.items[1]!, ordinal: 2 },
      ],
    },
  };
}

function correlatedContent(): StrategyContentV1 {
  return {
    criteria: {
      items: [
        {
          description: "Has built repeatable outbound motions.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "outbound_skill",
          label: "Outbound experience",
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
            field: "person_country",
            id: "country",
            kind: "set",
            polarity: "include",
            values: ["Canada"],
          },
          {
            id: "current_fit",
            kind: "same_employment",
            predicate: {
              children: [
                {
                  field: "current_title",
                  id: "sdr_title",
                  kind: "text",
                  match: "phrase",
                  polarity: "include",
                  value: "Sales Development Representative",
                },
                {
                  comparison: "lt",
                  field: "current_company_headcount",
                  id: "small_company",
                  kind: "integer_bound",
                  value: 500,
                },
              ],
              id: "current_fit_all",
              kind: "all",
            },
            scope: "current",
          },
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 1,
    },
  };
}

function correlatedHardContent(): StrategyContentV1 {
  const base = correlatedContent();
  const moved = base.filters.root.children[1];
  if (moved?.kind !== "same_employment") {
    throw new TypeError("Expected correlated fixture");
  }
  return {
    criteria: {
      items: [
        ...base.criteria.items,
        {
          description: "Must currently work at a company below 500 people.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["small_company"],
          id: "company_size",
          label: "Early-stage scale",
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
          hardLeafIds: ["small_company"],
          id: moved.id,
          kind: "same_employment_hard",
          predicate: moved.predicate,
          scope: moved.scope,
        },
      ],
      root: {
        ...base.filters.root,
        children: [base.filters.root.children[0]!],
      },
      schemaVersion: 1,
    },
  };
}

describe("Strategy direct edit evaluation", () => {
  it("normalizes a one-block edit and returns a controlled no-op", () => {
    const base = scalarContent();
    const changedFilters = {
      ...base.filters,
      root: {
        ...base.filters.root,
        children: [
          {
            field: "person_country" as const,
            id: "country",
            kind: "set" as const,
            polarity: "include" as const,
            values: ["United States"],
          },
        ],
      },
    };
    expect(
      evaluateStrategyDirectEditV1(
        base,
        { changeKind: "filters", filters: changedFilters, schemaVersion: 1 },
        "  Geographic\n focus  ",
      ),
    ).toMatchObject({
      ok: true,
      value: {
        changedBlocks: ["filters"],
        kind: "changed",
        reason: "Geographic focus",
      },
    });
    expect(
      evaluateStrategyDirectEditV1(
        base,
        { changeKind: "filters", filters: base.filters, schemaVersion: 1 },
        "Reviewed and unchanged",
      ),
    ).toMatchObject({
      ok: true,
      value: { changedBlocks: [], kind: "no_change" },
    });
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: base.criteria,
          filters: base.filters,
          schemaVersion: 1,
        },
        "Reviewed linked exclusions",
      ),
    ).toMatchObject({
      ok: true,
      value: { changedBlocks: [], kind: "no_change" },
    });
  });

  it("rejects missing reasons and undeclared or partial block changes", () => {
    const base = scalarContent();
    expect(
      evaluateStrategyDirectEditV1(
        base,
        { changeKind: "criteria", criteria: base.criteria, schemaVersion: 1 },
        " \n ",
      ),
    ).toMatchObject({
      error: { code: "strategy_reason_invalid" },
      ok: false,
    });
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: withSecondHardExclusion(base).criteria,
          filters: base.filters,
          schemaVersion: 1,
        },
        "Add exclusion",
      ),
    ).toMatchObject({
      error: { code: "strategy_hard_leaf_partition_invalid" },
      ok: false,
    });
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "filters",
          criteria: base.criteria,
          filters: base.filters,
          schemaVersion: 1,
        },
        "Unknown extra block",
      ),
    ).toMatchObject({
      error: { code: "strategy_direct_edit_invalid" },
      ok: false,
    });
  });

  it("accepts linked scalar hard exclusions only as a two-block bundle", () => {
    const base = withSecondPositiveCriterion(scalarContent());
    const after = withSecondHardExclusion(base);
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: after.criteria,
          filters: after.filters,
          schemaVersion: 1,
        },
        "Exclude agency recruiters",
      ),
    ).toMatchObject({
      ok: true,
      value: {
        changedBlocks: ["filters", "criteria"],
        kind: "changed",
      },
    });
  });

  it("rejects a hard-exclusion bundle that reorders non-hard Criteria", () => {
    const base = withSecondPositiveCriterion(scalarContent());
    const after = withSecondHardExclusion(base);
    const reorderedCriteria: StrategyContentV1["criteria"] = {
      ...after.criteria,
      items: [
        { ...after.criteria.items[1]!, ordinal: 0 },
        { ...after.criteria.items[0]!, ordinal: 1 },
        ...after.criteria.items.slice(2),
      ],
    };

    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: reorderedCriteria,
          filters: after.filters,
          schemaVersion: 1,
        },
        "Exclude agency recruiters and reorder unrelated Criteria",
      ),
    ).toMatchObject({
      error: { code: "strategy_direct_edit_invalid" },
      ok: false,
    });
  });

  it("allows hard-Criterion removal to reindex otherwise stable Criteria", () => {
    const original = withSecondPositiveCriterion(scalarContent());
    const base: StrategyContentV1 = {
      ...original,
      criteria: {
        ...original.criteria,
        items: [
          original.criteria.items[0]!,
          { ...original.criteria.items[2]!, ordinal: 1 },
          { ...original.criteria.items[1]!, ordinal: 2 },
        ],
      },
    };
    const after: StrategyContentV1 = {
      criteria: {
        ...base.criteria,
        items: [
          base.criteria.items[0]!,
          { ...base.criteria.items[2]!, ordinal: 1 },
        ],
      },
      filters: { ...base.filters, hardConstraints: [] },
    };

    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: after.criteria,
          filters: after.filters,
          schemaVersion: 1,
        },
        "Remove the obsolete exclusion",
      ),
    ).toMatchObject({
      ok: true,
      value: {
        changedBlocks: ["filters", "criteria"],
        kind: "changed",
      },
    });
  });

  it("keeps hard Filter membership out of ordinary one-block edits", () => {
    const base = scalarContent();
    const changedHardFilters: StrategyContentV1["filters"] = {
      ...base.filters,
      hardConstraints: [
        {
          field: "current_title",
          id: "exclude_ae",
          kind: "set",
          polarity: "exclude",
          values: ["Senior Account Executive"],
        },
      ],
    };
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "filters",
          filters: changedHardFilters,
          schemaVersion: 1,
        },
        "Narrow the hard exclusion",
      ),
    ).toMatchObject({
      error: { code: "strategy_direct_edit_invalid" },
      ok: false,
    });

    const editedHardDescription: StrategyContentV1["criteria"] = {
      ...base.criteria,
      items: [
        base.criteria.items[0]!,
        {
          ...base.criteria.items[1]!,
          description: "Must not currently hold an Account Executive title.",
        },
      ],
    };
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "criteria",
          criteria: editedHardDescription,
          schemaVersion: 1,
        },
        "Clarify the readable exclusion",
      ),
    ).toMatchObject({
      ok: true,
      value: { changedBlocks: ["criteria"], kind: "changed" },
    });
  });

  it("permits one exact correlated same-employment move", () => {
    const base = correlatedContent();
    const after = correlatedHardContent();
    expect(
      evaluateStrategyDirectEditV1(
        base,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: after.criteria,
          filters: after.filters,
          schemaVersion: 1,
        },
        "Make company size mechanical",
      ),
    ).toMatchObject({ ok: true, value: { kind: "changed" } });
    expect(
      evaluateStrategyDirectEditV1(
        after,
        {
          changeKind: "hard_exclusion_bundle",
          criteria: base.criteria,
          filters: base.filters,
          schemaVersion: 1,
        },
        "Restore the preference",
      ),
    ).toMatchObject({ ok: true, value: { kind: "changed" } });
  });

  it("rejects a rewritten, partial, or unrelated correlated move", () => {
    const base = correlatedContent();
    const after = correlatedHardContent();
    const moved = after.filters.hardConstraints[0];
    if (moved?.kind !== "same_employment_hard") {
      throw new TypeError("Expected hard correlated fixture");
    }
    const rewritten: StrategyContentV1 = {
      ...after,
      filters: {
        ...after.filters,
        hardConstraints: [
          {
            ...moved,
            predicate: {
              ...moved.predicate,
              children: [
                {
                  field: "current_title",
                  id: "sdr_title",
                  kind: "text",
                  match: "phrase",
                  polarity: "include",
                  value: "Business Development Representative",
                },
                moved.predicate.children[1]!,
              ],
            },
          },
        ],
      },
    };
    const unrelated: StrategyContentV1 = {
      ...after,
      filters: {
        ...after.filters,
        root: {
          ...after.filters.root,
          children: [
            {
              field: "person_country",
              id: "country",
              kind: "set",
              polarity: "include",
              values: ["United States"],
            },
          ],
        },
      },
    };
    for (const candidate of [rewritten, unrelated]) {
      expect(
        evaluateStrategyDirectEditV1(
          base,
          {
            changeKind: "hard_exclusion_bundle",
            criteria: candidate.criteria,
            filters: candidate.filters,
            schemaVersion: 1,
          },
          "Attempt bundled rewrite",
        ),
      ).toMatchObject({
        error: { code: "strategy_direct_edit_invalid" },
        ok: false,
      });
    }
  });
});

describe("Strategy direct edit lineage", () => {
  it("copies byte-stable sources and attributes changed items only to the reason", async () => {
    const base = scalarContent();
    const edited: StrategyContentV1 = {
      ...base,
      criteria: {
        ...base.criteria,
        items: [
          {
            ...base.criteria.items[0]!,
            description: "Has personally led repeatable outbound motions.",
          },
          base.criteria.items[1]!,
        ],
      },
    };
    const result = await deriveStrategyDirectEditGroundingV1({
      baseContent: base,
      baseGrounding: scalarGrounding(),
      editedContent: edited,
      reason: "  More\naccurate evidence  ",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const changed = result.value.entries.find(
      (entry) => entry.itemKey === "outbound_skill",
    );
    const unchanged = result.value.entries.find(
      (entry) => entry.itemKey === "avoid_ae",
    );
    expect(changed?.sources).toEqual([
      {
        contentChecksum: await checksumStrategyDirectEditReason(
          "More accurate evidence",
        ),
        sourceKey: strategyDirectEditReasonSourceKey,
        sourceKind: "human_reason",
      },
    ]);
    expect(unchanged?.sources).toEqual([
      {
        contentChecksum: sourceChecksum,
        sourceKey: "role_brain.must_have.1",
        sourceKind: "role_brain_item",
      },
    ]);
  });

  it("retains Criteria lineage when an inserted Criterion only renumbers them", async () => {
    const base = scalarContent();
    const edited: StrategyContentV1 = {
      ...base,
      criteria: {
        ...base.criteria,
        items: [
          {
            description: "Has closed enterprise deals.",
            effect: "positive",
            hardConstraintFilterIds: [],
            id: "enterprise_deals",
            label: "Enterprise deals",
            magnitude: 2,
            ordinal: 0,
            weightLabel: "medium",
          },
          { ...base.criteria.items[0]!, ordinal: 1 },
          { ...base.criteria.items[1]!, ordinal: 2 },
        ],
      },
    };
    const result = await deriveStrategyDirectEditGroundingV1({
      baseContent: base,
      baseGrounding: scalarGrounding(),
      editedContent: edited,
      reason: "Add enterprise evidence",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sourcesFor = (itemKey: string) =>
      result.value.entries.find((entry) => entry.itemKey === itemKey)?.sources;
    const priorSources = scalarGrounding().entries[3]!.sources;
    expect(sourcesFor("outbound_skill")).toEqual(priorSources);
    expect(sourcesFor("avoid_ae")).toEqual(priorSources);
    expect(sourcesFor("enterprise_deals")).toEqual([
      {
        contentChecksum: await checksumStrategyDirectEditReason(
          "Add enterprise evidence",
        ),
        sourceKey: strategyDirectEditReasonSourceKey,
        sourceKind: "human_reason",
      },
    ]);
  });

  it("retains item lineage for a structural-only regrouping", async () => {
    const base = scalarContent();
    const edited: StrategyContentV1 = {
      ...base,
      filters: {
        ...base.filters,
        root: { ...base.filters.root, kind: "any" },
      },
    };
    const result = await deriveStrategyDirectEditGroundingV1({
      baseContent: base,
      baseGrounding: scalarGrounding(),
      editedContent: edited,
      reason: "Regroup targeting",
    });
    expect(result).toMatchObject({
      ok: true,
      value: { entries: scalarGrounding().entries },
    });
  });
});

function readinessInput(): StrategyReadinessInput {
  return {
    approvedStrategyContentChecksum: sourceChecksum,
    companyActive: true,
    companyBrainHasLegacyUnverified: false,
    companyBrainSchemaVersion: 2,
    currentCompanyBrainVersionId: "company-brain-v2",
    currentRoleBrainVersionId: "role-brain-v2",
    currentStrategyVersion: {
      companyBrainVersionId: "company-brain-v2",
      contentChecksum: sourceChecksum,
      creationChannel: "direct_edit",
      criteriaSchemaVersion: 1,
      filtersSchemaVersion: 1,
      groundingChecksum: sourceChecksum,
      mappingContractId,
      roleBrainVersionId: "role-brain-v2",
      schemaVersion: 2,
      versionId: "strategy-v2",
    },
    expectedMappingContractId: mappingContractId,
    latestApprovedRoleBrainVersionId: "role-brain-v2",
    latestApprovedStrategyVersionId: "strategy-v2",
    roleBrainSchemaVersion: 1,
    roleStatus: "active",
  };
}

describe("Strategy A5 readiness truth table", () => {
  it.each([
    ["role_or_company_inactive", { roleStatus: "draft" as const }],
    ["role_brain_schema_unsupported", { roleBrainSchemaVersion: 2 }],
    [
      "role_brain_not_approved",
      { latestApprovedRoleBrainVersionId: "role-brain-v1" },
    ],
    ["company_brain_missing", { currentCompanyBrainVersionId: null }],
    ["company_brain_schema_unsupported", { companyBrainSchemaVersion: 1 }],
    [
      "company_brain_legacy_unverified",
      { companyBrainHasLegacyUnverified: true },
    ],
    ["strategy_missing", { currentStrategyVersion: null }],
    [
      "strategy_schema_unsupported",
      {
        currentStrategyVersion: {
          ...readinessInput().currentStrategyVersion!,
          mappingContractId: "unsupported",
        },
      },
    ],
    ["strategy_unapproved", { latestApprovedStrategyVersionId: "strategy-v1" }],
    [
      "strategy_upstream_stale",
      { currentCompanyBrainVersionId: "company-brain-v3" },
    ],
  ] as const)("fails closed with %s", (reason, override) => {
    expect(
      evaluateStrategyReadiness({ ...readinessInput(), ...override }),
    ).toEqual({ reason, state: "not_ready" });
  });

  it("requires the Role lifecycle to be exactly active", () => {
    for (const roleStatus of ["draft", "paused", "archived"] as const) {
      expect(
        evaluateStrategyReadiness({ ...readinessInput(), roleStatus }),
      ).toEqual({
        reason: "role_or_company_inactive",
        state: "not_ready",
      });
    }
    expect(evaluateStrategyReadiness(readinessInput())).toEqual({
      state: "ready",
      versionId: "strategy-v2",
    });
  });

  it("covers every lifecycle, Brain, and approval mismatch operand", () => {
    const cases: readonly Readonly<{
      expected: StrategyReadinessInput;
      reason:
        | "company_brain_missing"
        | "company_brain_schema_unsupported"
        | "role_brain_not_approved"
        | "role_or_company_inactive"
        | "strategy_unapproved"
        | "strategy_upstream_stale";
    }>[] = [
      {
        expected: { ...readinessInput(), companyActive: false },
        reason: "role_or_company_inactive",
      },
      {
        expected: { ...readinessInput(), currentRoleBrainVersionId: null },
        reason: "role_brain_not_approved",
      },
      {
        expected: {
          ...readinessInput(),
          latestApprovedRoleBrainVersionId: null,
        },
        reason: "role_brain_not_approved",
      },
      {
        expected: { ...readinessInput(), companyBrainSchemaVersion: null },
        reason: "company_brain_schema_unsupported",
      },
      {
        expected: {
          ...readinessInput(),
          approvedStrategyContentChecksum: "b".repeat(64),
        },
        reason: "strategy_unapproved",
      },
      {
        expected: {
          ...readinessInput(),
          currentStrategyVersion: {
            ...readinessInput().currentStrategyVersion!,
            roleBrainVersionId: "role-brain-v1",
          },
        },
        reason: "strategy_upstream_stale",
      },
    ];
    for (const testCase of cases) {
      expect(evaluateStrategyReadiness(testCase.expected)).toEqual({
        reason: testCase.reason,
        state: "not_ready",
      });
    }
  });

  it("rejects every unsupported Strategy version operand", () => {
    const version = readinessInput().currentStrategyVersion!;
    const unsupported = [
      { ...version, schemaVersion: 1 },
      { ...version, filtersSchemaVersion: 2 },
      { ...version, criteriaSchemaVersion: 2 },
      { ...version, mappingContractId: "unsupported" },
      { ...version, contentChecksum: null },
      { ...version, contentChecksum: "not-a-checksum" },
      { ...version, groundingChecksum: null },
      { ...version, groundingChecksum: "not-a-checksum" },
      { ...version, creationChannel: null },
    ];
    for (const currentStrategyVersion of unsupported) {
      expect(
        evaluateStrategyReadiness({
          ...readinessInput(),
          currentStrategyVersion,
        }),
      ).toEqual({
        reason: "strategy_schema_unsupported",
        state: "not_ready",
      });
    }
  });
});
