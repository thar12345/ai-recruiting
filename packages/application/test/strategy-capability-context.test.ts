import { describe, expect, it } from "vitest";

import {
  checksumStrategyCrustCapabilityContextV1,
  crustEndpointPaths,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  parseStrategyCrustCapabilityContextV1,
  projectStrategyCrustCapabilityContextV1,
  strategyCrustdataValueCheckFieldsV1,
  type CrustAccountCapabilityObservation,
  type CrustCapability,
  type CrustEndpointCapability,
} from "../src/index.js";

const capturedAt = "2026-09-08T12:00:00.000Z";
const searchFieldSet = new Set<string>(crustSearchCapabilityFields);

function endpoint(
  capability: CrustCapability,
  access: CrustEndpointCapability["access"] = "granted",
): CrustEndpointCapability {
  return {
    access,
    capability,
    effectiveRateLimitRpm: 30,
    fields: crustKnownResponseFields.map((field) => ({
      availability:
        capability === "search" && searchFieldSet.has(field)
          ? "enabled"
          : "unknown",
      field,
    })),
    path: crustEndpointPaths[capability],
  };
}

function observation(
  patch: Partial<CrustAccountCapabilityObservation> = {},
): CrustAccountCapabilityObservation {
  return {
    apiVersion: "2025-11-01",
    billingEvidence: null,
    creditsRemaining: 1_000,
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
    ...patch,
  } as CrustAccountCapabilityObservation;
}

describe("Strategy Crust capability context", () => {
  it.each([0.03, 346.94, 1000.125, null])(
    "preserves the account's fractional or unknown balance %s without rounding",
    async (creditsRemaining) => {
      const context = projectStrategyCrustCapabilityContextV1({
        capturedAt,
        observation: observation({ creditsRemaining }),
      });
      expect(context?.search).toMatchObject({
        status: "available",
        creditsRemaining,
      });
      expect(parseStrategyCrustCapabilityContextV1(context)).toEqual(context);
      await expect(
        checksumStrategyCrustCapabilityContextV1(context!),
      ).resolves.toMatch(/^[0-9a-f]{64}$/u);
    },
  );

  it.each([
    -0.03,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    "346.94",
  ])("rejects invalid credit balances %s", (creditsRemaining) => {
    const context = projectStrategyCrustCapabilityContextV1({
      capturedAt,
      observation: observation(),
    })!;
    expect(
      parseStrategyCrustCapabilityContextV1({
        ...context,
        search: { ...context.search, creditsRemaining },
      }),
    ).toBeNull();
  });

  it("keeps rate limits integral and an empty account unavailable", () => {
    const context = projectStrategyCrustCapabilityContextV1({
      capturedAt,
      observation: observation(),
    })!;
    for (const field of ["effectiveRateLimitRpm", "tokenLimitRpm"] as const) {
      expect(
        parseStrategyCrustCapabilityContextV1({
          ...context,
          search: { ...context.search, [field]: 0.5 },
        }),
      ).toBeNull();
    }
    expect(
      projectStrategyCrustCapabilityContextV1({
        capturedAt,
        observation: observation({ creditsRemaining: 0 }),
      })?.search.status,
    ).toBe("unavailable");
  });

  it("keeps contexts pinned to the V2 target parseable for in-flight jobs", () => {
    const context = projectStrategyCrustCapabilityContextV1({
      capturedAt,
      observation: observation(),
    })!;
    const pinnedV2 = {
      ...context,
      target: {
        apiVersion: "2025-11-01",
        compilerContractId: "strategy-crustdata-compiler-v2",
        filtersSchemaVersion: 2,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
        preflightPolicyVersion: 2,
      },
    };
    expect(parseStrategyCrustCapabilityContextV1(pinnedV2)?.target).toEqual(
      pinnedV2.target,
    );
    expect(
      parseStrategyCrustCapabilityContextV1({
        ...pinnedV2,
        target: {
          ...pinnedV2.target,
          compilerContractId: "strategy-crustdata-compiler-v3",
        },
      }),
    ).toBeNull();
  });

  it("pins the exact V3 compiler target and independent evidence policy", async () => {
    const source = observation();
    Object.assign(source.endpoints.search, {
      fields: source.endpoints.search.fields.map((entry) =>
        entry.field === "experience.employment_details.current.description"
          ? { ...entry, availability: "disabled" }
          : entry,
      ),
    });
    const context = projectStrategyCrustCapabilityContextV1({
      capturedAt,
      observation: source,
    });

    expect(context).toMatchObject({
      provider: "crust",
      schemaVersion: 1,
      search: { endpointAccess: "granted", status: "available" },
      target: {
        apiVersion: "2025-11-01",
        compilerContractId: "strategy-crustdata-compiler-v3",
        filtersSchemaVersion: 3,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
        preflightPolicyVersion: 2,
      },
    });
    expect(context?.responseEvidence).toContainEqual({
      availability: "disabled",
      field: "experience.employment_details.current.description",
    });
    expect(context?.valueCheckSupport).toContainEqual({
      field: "current_role_description",
      support: "not_applicable",
    });
    expect(context?.valueCheckSupport.map(({ field }) => field)).toEqual(
      strategyCrustdataValueCheckFieldsV1,
    );
    await expect(
      checksumStrategyCrustCapabilityContextV1(context!),
    ).resolves.toMatch(/^[0-9a-f]{64}$/u);
  });

  it("reports stale, denied and missing account evidence without changing target semantics", () => {
    expect(
      projectStrategyCrustCapabilityContextV1({
        capturedAt,
        observation: observation({
          expiresAt: "2026-09-08T11:59:59.000Z",
        }),
      })?.search.status,
    ).toBe("stale");
    expect(
      projectStrategyCrustCapabilityContextV1({
        capturedAt,
        observation: observation({
          endpoints: {
            contactEnrichment: endpoint("contact_enrichment"),
            profileEnrich: endpoint("profile_enrich"),
            search: endpoint("search", "denied"),
          },
        }),
      })?.search.status,
    ).toBe("denied");
    expect(
      projectStrategyCrustCapabilityContextV1({
        capturedAt,
        observation: null,
      })?.search.status,
    ).toBe("not_configured");
  });

  it("rejects unknown keys, pair drift and forged availability", () => {
    const context = projectStrategyCrustCapabilityContextV1({
      capturedAt,
      observation: observation(),
    })!;
    expect(
      parseStrategyCrustCapabilityContextV1({ ...context, apiKey: "private" }),
    ).toBeNull();
    expect(
      parseStrategyCrustCapabilityContextV1({
        ...context,
        target: { ...context.target, filtersSchemaVersion: 1 },
      }),
    ).toBeNull();
    expect(
      parseStrategyCrustCapabilityContextV1({
        ...context,
        search: {
          ...context.search,
          endpointAccess: "unknown",
          status: "available",
        },
      }),
    ).toBeNull();
  });

  it("checksums an immutable parsed copy rather than mutable caller state", async () => {
    const context = projectStrategyCrustCapabilityContextV1({
      capturedAt,
      observation: observation(),
    })!;
    const mutable = structuredClone(context);
    const checksum = checksumStrategyCrustCapabilityContextV1(mutable);
    Object.assign(mutable.search, { creditsRemaining: 7 });
    await expect(checksum).resolves.not.toEqual(
      await checksumStrategyCrustCapabilityContextV1(mutable),
    );
  });
});
