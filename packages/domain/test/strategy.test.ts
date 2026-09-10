import { describe, expect, it } from "vitest";

import {
  canonicalStrategyContentJson,
  canonicalStrategyContentJsonV2,
  checksumStrategyContentV1,
  checksumStrategyContentV2,
  checksumStrategyGroundingV1,
  compareStrategyContentV1,
  compareStrategyContentV2,
  deriveStrategyWeightLabel,
  deriveStrategyWorkspaceState,
  evaluateStrategyProposalV1,
  evaluateStrategyProposalV2,
  evaluateStrategyReadiness,
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyFiltersV1,
  normalizeStrategyFiltersV2,
  normalizeStrategyGroundingManifestV1,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyReason,
  renderStrategyCriteriaV1,
  renderStrategyFiltersV1,
  renderStrategyFiltersV2,
  type StrategyContentV1,
  type StrategyContentV2,
  type StrategyGroundingManifestV1,
  type StrategyReadinessInput,
} from "../src/index.js";

function descriptionFilters(schemaVersion: 1 | 2, correlated: boolean) {
  const description = {
    field: "current_role_description",
    id: "description",
    kind: "text",
    match: "phrase",
    polarity: "include",
    value: "enterprise expansion",
  } as const;
  const title = {
    field: "current_title",
    id: "title",
    kind: "set",
    polarity: "include",
    values: ["Sales Director"],
  } as const;
  return {
    hardConstraints: [],
    root: {
      children: correlated
        ? [
            {
              id: "current_employment",
              kind: "same_employment",
              predicate: {
                children: [description, title],
                id: "current_predicate",
                kind: "all",
              },
              scope: "current",
            },
          ]
        : [description, title],
      id: "root",
      kind: "all",
    },
    schemaVersion,
  };
}

function descriptionContent(): StrategyContentV2 {
  const result = normalizeStrategyContentV2({
    criteria: {
      items: [
        {
          description: "Prioritize relevant current-role ownership.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "current_ownership",
          label: "Current ownership",
          magnitude: 3,
          ordinal: 0,
          weightLabel: "high",
        },
      ],
      schemaVersion: 1,
    },
    filters: descriptionFilters(2, true),
  });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

const checksum = "a".repeat(64);
const mappingContractId = "synthetic-mapping-contract-v1";

function contentInput(): unknown {
  return {
    filters: {
      schemaVersion: 1,
      root: {
        id: "root",
        kind: "all",
        children: [
          {
            id: "countries",
            kind: "set",
            field: "person_country",
            polarity: "include",
            values: [" United States ", "Canada"],
          },
          {
            id: "typescript",
            kind: "text",
            field: "skill",
            match: "all_words",
            polarity: "include",
            value: " TypeScript ",
          },
        ],
      },
      hardConstraints: [
        {
          id: "current_fit",
          kind: "same_employment_hard",
          scope: "current",
          predicate: {
            id: "current_fit_all",
            kind: "all",
            children: [
              {
                id: "titles_any",
                kind: "any",
                children: [
                  {
                    id: "sdr_title",
                    kind: "text",
                    field: "current_title",
                    match: "phrase",
                    polarity: "include",
                    value: "Sales Development Representative",
                  },
                  {
                    id: "bdr_title",
                    kind: "text",
                    field: "current_title",
                    match: "phrase",
                    polarity: "include",
                    value: "Business Development Representative",
                  },
                ],
              },
              {
                id: "small_company",
                kind: "integer_bound",
                field: "current_company_headcount",
                comparison: "lt",
                value: 500,
              },
            ],
          },
          hardLeafIds: ["small_company"],
        },
      ],
    },
    criteria: {
      schemaVersion: 1,
      items: [
        {
          id: "outbound_skill",
          label: " Outbound experience ",
          description: "Has built repeatable outbound motions.",
          effect: "positive",
          magnitude: 3,
          weightLabel: "high",
          hardConstraintFilterIds: [],
          ordinal: 0,
        },
        {
          id: "company_size",
          label: "Early-stage scale",
          description: "Must currently work at a company below 500 people.",
          effect: "hard_exclude",
          magnitude: null,
          weightLabel: null,
          hardConstraintFilterIds: ["small_company"],
          ordinal: 1,
        },
      ],
    },
  };
}

function content(): StrategyContentV1 {
  const result = normalizeStrategyContentV1(contentInput());
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function groundingInput(): StrategyGroundingManifestV1 {
  return {
    schemaVersion: 1,
    entries: [
      ...[
        "countries",
        "typescript",
        "sdr_title",
        "bdr_title",
        "small_company",
      ].map((itemKey) => ({
        block: "filters" as const,
        itemKey,
        sources: [
          {
            contentChecksum: checksum,
            sourceKey: `brain:${itemKey}`,
            sourceKind: "role_brain_item" as const,
          },
        ],
      })),
      ...["outbound_skill", "company_size"].map((itemKey) => ({
        block: "criteria" as const,
        itemKey,
        sources: [
          {
            contentChecksum: checksum,
            sourceKey: `brain:${itemKey}`,
            sourceKind: "role_brain_item" as const,
          },
        ],
      })),
    ],
  };
}

describe("Strategy content normalization", () => {
  it("adds current-role description correlation only in immutable Filters V2", () => {
    expect(
      normalizeStrategyFiltersV1(descriptionFilters(1, false)),
    ).toMatchObject({ ok: true });
    expect(normalizeStrategyFiltersV2(descriptionFilters(2, false))).toEqual({
      error: {
        code: "strategy_employment_correlation_required",
        kind: "validation",
        path: "filters.root",
      },
      ok: false,
    });

    const correlated = normalizeStrategyFiltersV2(descriptionFilters(2, true));
    expect(correlated).toMatchObject({ ok: true });
    if (!correlated.ok) return;
    const wrapper = correlated.value.root.children[0];
    expect(wrapper).toMatchObject({
      kind: "same_employment",
      scope: "current",
    });
    if (wrapper?.kind !== "same_employment") return;
    expect(wrapper.predicate.children[0]).toMatchObject({
      field: "current_role_description",
      id: "description",
    });
    expect(Object.isFrozen(wrapper.predicate.children)).toBe(true);
  });

  it("keeps V2 content identity, rendering, comparison and grounding version-aware", async () => {
    const content = descriptionContent();
    const mapping = "crust-person-search-2025-11-01.strategy-filters-v2";
    expect(canonicalStrategyContentJsonV2(content, mapping)).toContain(
      '"schemaVersion":2',
    );
    await expect(checksumStrategyContentV2(content, mapping)).resolves.toMatch(
      /^[0-9a-f]{64}$/u,
    );
    expect(renderStrategyFiltersV2(content.filters)).toContain(
      'same current employment (current role description includes phrase "enterprise expansion" AND current title is any of "Sales Director")',
    );
    expect(compareStrategyContentV2(content, content)).toMatchObject({
      ok: true,
      value: { kind: "no_change" },
    });
    expect(
      normalizeStrategyGroundingManifestV2(
        {
          entries: [
            {
              block: "criteria",
              itemKey: "current_ownership",
              sources: [
                {
                  contentChecksum: checksum,
                  sourceKey: "role_brain.criteria",
                  sourceKind: "role_brain_item",
                },
              ],
            },
            {
              block: "filters",
              itemKey: "description",
              sources: [
                {
                  contentChecksum: checksum,
                  sourceKey: "role_brain.description",
                  sourceKind: "role_brain_item",
                },
              ],
            },
            {
              block: "filters",
              itemKey: "title",
              sources: [
                {
                  contentChecksum: checksum,
                  sourceKey: "role_brain.title",
                  sourceKind: "role_brain_item",
                },
              ],
            },
          ],
          schemaVersion: 1,
        },
        content,
        "compatibility_review",
      ),
    ).toMatchObject({ ok: true });
  });

  it("normalizes NFC text and UTF-8-sorts exact case-distinct set values", () => {
    const input = contentInput() as {
      filters: {
        root: { children: Array<Record<string, unknown>> };
      };
    };
    input.filters.root.children[0]!.values = ["vp", "VP", "Cafe\u0301", "Café"];
    const duplicate = normalizeStrategyContentV1(input);
    expect(duplicate).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });

    input.filters.root.children[0]!.values = ["vp", "VP", "Cafe\u0301"];
    const result = normalizeStrategyContentV1(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const country = result.value.filters.root.children[0];
    expect(country).toMatchObject({ values: ["Café", "VP", "vp"] });
    expect(result.value.criteria.items[0]?.label).toBe("Outbound experience");
    expect(Object.isFrozen(result.value.filters.root.children)).toBe(true);
  });

  it("normalizes bare domains to lower-case without rewriting other literals", () => {
    const input = contentInput() as {
      filters: {
        root: { children: Array<Record<string, unknown>> };
      };
    };
    input.filters.root.children[0] = {
      id: "domains",
      kind: "set",
      field: "current_company_domain",
      polarity: "include",
      values: ["EXAMPLE.COM"],
    };
    const result = normalizeStrategyContentV1(input);
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      error: { code: "strategy_employment_correlation_required" },
    });

    const filters = (contentInput() as { filters: Record<string, unknown> })
      .filters as {
      hardConstraints: unknown[];
      root: { children: Array<Record<string, unknown>> };
    };
    filters.hardConstraints = [];
    filters.root.children = [
      {
        id: "domains",
        kind: "set",
        field: "current_company_domain",
        polarity: "include",
        values: ["EXAMPLE.COM"],
      },
    ];
    const normalized = normalizeStrategyFiltersV1(filters);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.value.root.children[0]).toMatchObject({
        values: ["example.com"],
      });
    }
  });

  it("rejects unknown fields, negative targeting leaves, and loose bounds", () => {
    const unknown = contentInput() as {
      filters: { root: { children: Array<Record<string, unknown>> } };
    };
    unknown.filters.root.children[0]!.providerPath = "raw.path";
    expect(normalizeStrategyContentV1(unknown)).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });

    const excluded = contentInput() as {
      filters: { root: { children: Array<Record<string, unknown>> } };
    };
    excluded.filters.root.children[1]!.polarity = "exclude";
    expect(normalizeStrategyContentV1(excluded)).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });

    const loose = contentInput() as {
      filters: {
        hardConstraints: Array<{
          predicate: { children: Array<Record<string, unknown>> };
        }>;
      };
    };
    loose.filters.hardConstraints[0]!.predicate.children[1]!.value = 0;
    expect(normalizeStrategyContentV1(loose)).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });
  });

  it("rejects provider pipe syntax and non-ASCII domains while preserving numeric radii", () => {
    const base = {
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
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 1,
    };

    expect(
      normalizeStrategyFiltersV1({
        ...base,
        root: {
          ...base.root,
          children: [{ ...base.root.children[0], values: ["Canada|US"] }],
        },
      }),
    ).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV1({
        ...base,
        root: {
          ...base.root,
          children: [
            {
              field: "current_company_domain",
              id: "domain",
              kind: "set",
              polarity: "include",
              values: ["example.123"],
            },
          ],
        },
      }),
    ).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV1({
        ...base,
        root: {
          ...base.root,
          children: [
            {
              field: "current_company_domain",
              id: "domain",
              kind: "set",
              polarity: "include",
              values: ["café.example"],
            },
          ],
        },
      }),
    ).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });
    expect(
      normalizeStrategyFiltersV1({
        ...base,
        root: {
          ...base.root,
          children: [
            {
              center: {
                kind: "coordinates",
                latitude: 43.65,
                longitude: -79.38,
              },
              field: "person_location",
              id: "radius",
              kind: "radius",
              radiusKm: 25.5,
              relation: "within",
            },
          ],
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      normalizeStrategyFiltersV1({
        ...base,
        root: {
          ...base.root,
          children: [
            {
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
            },
          ],
        },
      }),
    ).toMatchObject({
      error: { code: "strategy_filter_invalid" },
      ok: false,
    });
  });

  it("requires same-record correlation and exact employment scope", () => {
    const split = contentInput() as {
      filters: { hardConstraints: unknown[]; root: { children: unknown[] } };
    };
    split.filters.hardConstraints = [];
    split.filters.root.children = [
      {
        id: "title",
        kind: "text",
        field: "current_title",
        match: "phrase",
        polarity: "include",
        value: "SDR",
      },
      {
        id: "company",
        kind: "set",
        field: "current_company_name",
        polarity: "include",
        values: ["Acme"],
      },
    ];
    expect(normalizeStrategyFiltersV1(split.filters)).toMatchObject({
      error: { code: "strategy_employment_correlation_required" },
      ok: false,
    });

    const scoped = contentInput() as {
      filters: {
        hardConstraints: Array<{
          predicate: { children: Array<Record<string, unknown>> };
        }>;
      };
    };
    scoped.filters.hardConstraints[0]!.predicate.children[0] = {
      id: "wrong_scope",
      kind: "set",
      field: "past_title",
      polarity: "include",
      values: ["SDR"],
    };
    expect(normalizeStrategyContentV1(scoped)).toMatchObject({
      error: { code: "strategy_employment_scope_mismatch" },
      ok: false,
    });
  });

  it("only permits unavoidable all-ancestor leaves in a correlated hard set", () => {
    const input = contentInput() as {
      filters: { hardConstraints: Array<Record<string, unknown>> };
    };
    input.filters.hardConstraints[0]!.hardLeafIds = ["sdr_title"];
    expect(normalizeStrategyContentV1(input)).toMatchObject({
      error: { code: "strategy_hard_leaf_reference_invalid" },
      ok: false,
    });
  });

  it("partitions every logical hard leaf exactly once across readable criteria", () => {
    const missing = contentInput() as {
      criteria: { items: Array<Record<string, unknown>> };
    };
    missing.criteria.items[1]!.hardConstraintFilterIds = [];
    expect(normalizeStrategyContentV1(missing)).toMatchObject({
      error: { code: "strategy_criteria_invalid" },
      ok: false,
    });

    const context = contentInput() as {
      criteria: { items: Array<Record<string, unknown>> };
    };
    context.criteria.items[1]!.hardConstraintFilterIds = ["sdr_title"];
    expect(normalizeStrategyContentV1(context)).toMatchObject({
      error: { code: "strategy_hard_leaf_partition_invalid" },
      ok: false,
    });
    expect(deriveStrategyWeightLabel("penalty", 3)).toBe("heavy");
    expect(deriveStrategyWeightLabel("positive", 3)).toBe("high");
  });

  it("rejects executable or provider-shaped syntax in readable Criteria", () => {
    for (const description of [
      "Use basic_profile.headline for this preference.",
      "Apply the (.) operator to this preference.",
      "Prefer VP|Director profiles.",
    ]) {
      const input = contentInput() as {
        criteria: { items: Array<Record<string, unknown>> };
      };
      input.criteria.items[0]!.description = description;
      expect(normalizeStrategyContentV1(input)).toMatchObject({
        error: { code: "strategy_criteria_invalid" },
        ok: false,
      });
    }
  });
});

describe("Strategy canonical representation", () => {
  it("renders the normalized blocks without provider syntax", () => {
    expect(renderStrategyFiltersV1(content().filters)).toContain(
      "same current employment",
    );
    expect(renderStrategyFiltersV1(content().filters)).toContain(
      "[hard: small_company]",
    );
    expect(renderStrategyCriteriaV1(content().criteria)).toBe(
      "1. [positive: high] Outbound experience — Has built repeatable outbound motions.\n" +
        "2. [hard exclude: small_company] Early-stage scale — Must currently work at a company below 500 people.",
    );
  });

  it("produces stable canonical JSON and portable lowercase SHA-256 digests", async () => {
    const canonical = canonicalStrategyContentJson(
      content(),
      mappingContractId,
    );
    expect(canonical).toContain(
      `\"mappingContractId\":\"${mappingContractId}\"`,
    );
    expect(canonical).not.toContain(" United States ");
    const contentDigest = await checksumStrategyContentV1(
      content(),
      mappingContractId,
    );
    const groundingDigest = await checksumStrategyGroundingV1(groundingInput());
    expect(contentDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(groundingDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(contentDigest).not.toBe(groundingDigest);
    expect(await checksumStrategyContentV1(content(), mappingContractId)).toBe(
      contentDigest,
    );
    expect(
      await checksumStrategyGroundingV1({
        ...groundingInput(),
        entries: [...groundingInput().entries].reverse(),
      }),
    ).toBe(groundingDigest);
  });

  it("normalizes and validates complete grounding in canonical item order", () => {
    const reversed = {
      ...groundingInput(),
      entries: [...groundingInput().entries].reverse(),
    };
    const result = normalizeStrategyGroundingManifestV1(
      reversed,
      content(),
      "brain_generation",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entries.map((entry) => entry.itemKey)).toEqual([
      "bdr_title",
      "countries",
      "sdr_title",
      "small_company",
      "typescript",
      "company_size",
      "outbound_skill",
    ]);

    const human = structuredClone(groundingInput()) as unknown as {
      entries: Array<{ sources: Array<{ sourceKind: string }> }>;
      schemaVersion: number;
    };
    human.entries[0]!.sources[0]!.sourceKind = "human_reason";
    expect(
      normalizeStrategyGroundingManifestV1(
        human,
        content(),
        "brain_generation",
      ),
    ).toMatchObject({
      error: { code: "strategy_grounding_invalid" },
      ok: false,
    });
  });

  it("normalizes one-line human reasons by Unicode code points", () => {
    expect(normalizeStrategyReason("  Cafe\u0301\n\tclarified  ")).toBe(
      "Café clarified",
    );
    expect(normalizeStrategyReason("😀".repeat(500))).toBe("😀".repeat(500));
    expect(normalizeStrategyReason("😀".repeat(501))).toBeNull();
    expect(normalizeStrategyReason("bad\u0000reason")).toBeNull();
    expect(normalizeStrategyReason(" one\u0085two ")).toBe("one two");
  });
});

describe("Strategy changes and proposals", () => {
  it("recognizes normalized no-ops and deterministic block diffs", () => {
    expect(compareStrategyContentV1(content(), contentInput())).toMatchObject({
      ok: true,
      value: { changedBlocks: [], kind: "no_change" },
    });

    const proposed = structuredClone(content()) as unknown as {
      criteria: { items: Array<Record<string, unknown>> };
    };
    proposed.criteria.items[0]!.description = "Built outbound teams.";
    expect(compareStrategyContentV1(content(), proposed)).toMatchObject({
      ok: true,
      value: { changedBlocks: ["criteria"], kind: "changed" },
    });
  });

  it("requires the proposal's declared blocks to equal its actual full after-state", () => {
    const noOp = evaluateStrategyProposalV1(content(), {
      schemaVersion: 1,
      changedBlocks: ["criteria"],
      filters: null,
      criteria: content().criteria,
    });
    expect(noOp).toMatchObject({
      ok: true,
      value: { changedBlocks: [], kind: "no_change" },
    });

    const criteria = structuredClone(content().criteria) as unknown as {
      items: Array<Record<string, unknown>>;
      schemaVersion: 1;
    };
    criteria.items[0]!.description = "Built outbound teams.";
    expect(
      evaluateStrategyProposalV1(content(), {
        schemaVersion: 1,
        changedBlocks: ["criteria"],
        filters: null,
        criteria,
      }),
    ).toMatchObject({
      ok: true,
      value: { changedBlocks: ["criteria"], kind: "proposed_change" },
    });
    expect(
      evaluateStrategyProposalV1(content(), {
        schemaVersion: 1,
        changedBlocks: ["filters", "criteria"],
        filters: content().filters,
        criteria,
      }),
    ).toMatchObject({
      error: { code: "strategy_proposal_invalid" },
      ok: false,
    });
  });

  it("evaluates a complete Filters V2 after-state without weakening correlation", () => {
    const base = descriptionContent();
    const filters = structuredClone(base.filters) as unknown as {
      hardConstraints: unknown[];
      root: {
        children: Array<{
          predicate: { children: Array<{ value: string }> };
        }>;
        id: string;
        kind: "all";
      };
      schemaVersion: 2;
    };
    filters.root.children[0]!.predicate.children[0]!.value =
      "enterprise platform expansion";
    expect(
      evaluateStrategyProposalV2(base, {
        changedBlocks: ["filters"],
        criteria: null,
        filters,
        schemaVersion: 1,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        changedBlocks: ["filters"],
        kind: "proposed_change",
        proposedContent: {
          filters: {
            root: {
              children: [
                {
                  kind: "same_employment",
                  scope: "current",
                },
              ],
            },
            schemaVersion: 2,
          },
        },
      },
    });
  });
});

function readinessInput(): StrategyReadinessInput {
  return {
    approvedStrategyContentChecksum: checksum,
    companyActive: true,
    companyBrainHasLegacyUnverified: false,
    companyBrainSchemaVersion: 2,
    currentCompanyBrainVersionId: "company-brain-2",
    currentRoleBrainVersionId: "role-brain-2",
    currentStrategyVersion: {
      companyBrainVersionId: "company-brain-2",
      contentChecksum: checksum,
      creationChannel: "brain_generation",
      criteriaSchemaVersion: 1,
      filtersSchemaVersion: 1,
      groundingChecksum: checksum,
      mappingContractId,
      roleBrainVersionId: "role-brain-2",
      schemaVersion: 2,
      versionId: "strategy-1",
    },
    expectedMappingContractId: mappingContractId,
    latestApprovedRoleBrainVersionId: "role-brain-2",
    latestApprovedStrategyVersionId: "strategy-1",
    roleStatus: "active",
    roleBrainSchemaVersion: 1,
  };
}

describe("Strategy readiness and workspace state", () => {
  it("returns ready only for exact approval, schemas, mapping, and upstreams", () => {
    expect(evaluateStrategyReadiness(readinessInput())).toEqual({
      state: "ready",
      versionId: "strategy-1",
    });
    expect(
      evaluateStrategyReadiness({
        ...readinessInput(),
        currentCompanyBrainVersionId: "company-brain-3",
      }),
    ).toEqual({
      reason: "strategy_upstream_stale",
      state: "not_ready",
    });
    expect(
      evaluateStrategyReadiness({
        ...readinessInput(),
        latestApprovedStrategyVersionId: "strategy-0",
      }),
    ).toEqual({ reason: "strategy_unapproved", state: "not_ready" });
    expect(
      evaluateStrategyReadiness({
        ...readinessInput(),
        currentStrategyVersion: {
          ...readinessInput().currentStrategyVersion!,
          schemaVersion: 1,
        },
      }),
    ).toEqual({
      reason: "strategy_schema_unsupported",
      state: "not_ready",
    });
  });

  it("derives queued/retrying/reviewed states without a second stored status", () => {
    const base = {
      availability: "available" as const,
      currentVersion: null,
      lastCommandConflict: false,
      latestGenerationJob: null,
      prerequisitesAvailable: true,
      readiness: {
        reason: "strategy_missing" as const,
        state: "not_ready" as const,
      },
    };
    expect(deriveStrategyWorkspaceState(base)).toBe("not_started");
    expect(
      deriveStrategyWorkspaceState({
        ...base,
        latestGenerationJob: {
          attemptNumber: 1,
          executionAttemptCount: 0,
          retryScheduled: false,
          status: "pending",
        },
      }),
    ).toBe("queued");
    expect(
      deriveStrategyWorkspaceState({
        ...base,
        latestGenerationJob: {
          attemptNumber: 1,
          executionAttemptCount: 2,
          retryScheduled: false,
          status: "processing",
        },
      }),
    ).toBe("retrying");
    expect(
      deriveStrategyWorkspaceState({
        ...base,
        latestGenerationJob: {
          attemptNumber: 1,
          executionAttemptCount: 0,
          retryScheduled: false,
          status: "cancelled",
        },
      }),
    ).toBe("not_started");
    expect(
      deriveStrategyWorkspaceState({
        ...base,
        latestGenerationJob: {
          attemptNumber: 2,
          executionAttemptCount: 0,
          retryScheduled: false,
          status: "pending",
        },
      }),
    ).toBe("retrying");
    expect(
      deriveStrategyWorkspaceState({
        ...base,
        currentVersion: {
          creationChannel: "direct_edit",
          supported: true,
          upstreamCurrent: true,
        },
        readiness: {
          reason: "strategy_unapproved",
          state: "not_ready",
        },
      }),
    ).toBe("changed_unreviewed");
    expect(
      deriveStrategyWorkspaceState({
        ...base,
        currentVersion: {
          creationChannel: "brain_generation",
          supported: true,
          upstreamCurrent: true,
        },
        readiness: {
          reason: "role_brain_not_approved",
          state: "not_ready",
        },
      }),
    ).toBe("stale");
  });
});
