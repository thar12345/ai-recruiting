import { describe, expect, it } from "vitest";

import {
  assessStrategyExecutionReadiness,
  compileAndValidateStrategyAfterState,
  crustEndpointPaths,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  projectStrategyCrustCapabilityContextV1,
  type CrustAccountCapabilityObservation,
  type CrustCapability,
  type CrustEndpointCapability,
} from "../src/index.js";

const versionId = "00000000-0000-4000-8000-000000000101";
const asOfDateUtc = "2026-09-08";
const searchFieldSet = new Set<string>(crustSearchCapabilityFields);

const criteria = {
  items: [
    {
      description: "Has led developer platform work.",
      effect: "positive",
      hardConstraintFilterIds: [],
      id: "platform",
      label: "Platform leadership",
      magnitude: 3,
      ordinal: 0,
      weightLabel: "high",
    },
  ],
  schemaVersion: 1,
} as const;

const legacyDescriptionContent = {
  criteria,
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          field: "current_role_description",
          id: "description",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "developer platform",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 1,
  },
} as const;

const executableContent = {
  criteria,
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          id: "current_job",
          kind: "same_employment",
          predicate: {
            children: [
              {
                field: "current_title",
                id: "title",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "VP Engineering",
              },
              {
                field: "current_role_description",
                id: "description",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "developer platform",
              },
            ],
            id: "current_job_predicate",
            kind: "all",
          },
          scope: "current",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 2,
  },
} as const;

function endpoint(capability: CrustCapability): CrustEndpointCapability {
  return {
    access: "granted",
    capability,
    effectiveRateLimitRpm: 30,
    fields: crustKnownResponseFields.map((field) => ({
      availability: searchFieldSet.has(field) ? "enabled" : "unknown",
      field,
    })),
    path: crustEndpointPaths[capability],
  };
}

function availableContext() {
  const observation: CrustAccountCapabilityObservation = {
    apiVersion: "2025-11-01",
    billingEvidence: null,
    creditsRemaining: 500,
    endpoints: {
      contactEnrichment: endpoint("contact_enrichment"),
      profileEnrich: endpoint("profile_enrich"),
      search: endpoint("search"),
    },
    expiresAt: "2026-09-08T12:10:00.000Z",
    globalErrorCode: null,
    globalStatus: "connected",
    observedAt: "2026-09-08T11:55:00.000Z",
    retryAfterMs: null,
    schemaVersion: 1,
    tokenLimitRpm: 60,
  };
  return projectStrategyCrustCapabilityContextV1({
    capturedAt: "2026-09-08T12:00:00.000Z",
    observation,
  });
}

function readinessInput() {
  return {
    accountContext: availableContext(),
    approved: true,
    asOfDateUtc,
    content: executableContent,
    exactVersionId: versionId,
    filtersSchemaVersion: 2,
    indexedValueChecks: [],
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
    roleActive: true,
    upstreamCurrent: true,
  } as const;
}

describe("shared Strategy execution policy", () => {
  it("compiles V2 title and description inside the same current employment", async () => {
    await expect(
      compileAndValidateStrategyAfterState({
        asOfDateUtc,
        content: executableContent,
        filtersSchemaVersion: 2,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
      }),
    ).resolves.toMatchObject({
      compiled: {
        compilerId: "strategy-crustdata-compiler-v2",
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
      },
      ok: true,
    });
  });

  it("preserves the controlled V1 description repair blocker", async () => {
    await expect(
      compileAndValidateStrategyAfterState({
        asOfDateUtc,
        content: legacyDescriptionContent,
        filtersSchemaVersion: 1,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
      }),
    ).resolves.toMatchObject({
      error: {
        code: "strategy_requires_compatibility_review",
        field: "current_role_description",
        filterId: "description",
      },
      ok: false,
    });
  });

  it("requires only documented indexed values and never substitutes a suggestion", async () => {
    const categorical = {
      ...readinessInput(),
      content: {
        ...executableContent,
        filters: {
          ...executableContent.filters,
          root: {
            id: "root",
            kind: "all",
            children: [
              {
                id: "title",
                kind: "set",
                field: "current_title",
                polarity: "include",
                values: ["VP Engineering"],
              },
            ],
          },
        },
      },
    };
    const pending = await assessStrategyExecutionReadiness(categorical);
    expect(pending).toMatchObject({
      checks: [
        {
          field: "current_title",
          filterId: "title",
          requestedValue: "VP Engineering",
          status: "unverified",
        },
      ],
      outcome: "value_check_required",
    });

    const mismatch = await assessStrategyExecutionReadiness({
      ...categorical,
      indexedValueChecks: [
        {
          field: "current_title",
          filterId: "title",
          requestedValue: "VP Engineering",
          status: "mismatch",
          suggestions: ["Vice President of Engineering"],
        },
      ],
    });
    expect(mismatch).toMatchObject({
      blockers: [
        {
          code: "indexed_value_mismatch",
          requestedValue: "VP Engineering",
          suggestions: ["Vice President of Engineering"],
        },
      ],
      outcome: "repair_required",
    });
    expect(JSON.stringify(mismatch)).not.toContain(
      '"requestedValue":"Vice President of Engineering"',
    );
  });

  it("does not turn a free-text phrase into a whole indexed label", async () => {
    const input = readinessInput();
    const result = await assessStrategyExecutionReadiness(input);
    expect(result.outcome).toBe("supported");
    // A differing autocomplete label cannot replace or invalidate this phrase.
    const withUnrelatedLabel = await assessStrategyExecutionReadiness({
      ...input,
      indexedValueChecks: [
        {
          field: "current_title",
          filterId: "title",
          requestedValue: "VP Engineering",
          status: "mismatch",
          suggestions: ["VP of Engineering"],
        },
      ],
    });
    expect(withUnrelatedLabel.outcome).toBe("supported");
  });

  it("keeps approval, lifecycle and account state independent", async () => {
    await expect(
      assessStrategyExecutionReadiness({
        ...readinessInput(),
        approved: false,
      }),
    ).resolves.toEqual({ exactVersionId: versionId, outcome: "unapproved" });
    await expect(
      assessStrategyExecutionReadiness({
        ...readinessInput(),
        roleActive: false,
      }),
    ).resolves.toEqual({
      exactVersionId: versionId,
      outcome: "activation_required",
    });
    await expect(
      assessStrategyExecutionReadiness({
        ...readinessInput(),
        accountContext: null,
      }),
    ).resolves.toMatchObject({
      blockers: [{ code: "account_unavailable" }],
      outcome: "account_unavailable",
    });
  });
});
