import { describe, expect, it, vi } from "vitest";

import {
  crustContactCapabilityFields,
  crustEndpointPaths,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  loadCrustCapabilitySummary,
  parseCrustCapabilityDiscoveryObservation,
  parseCrustCapabilitySummary,
  parseEmployerFactsAdmissionProof,
  parseSettleCrustCapabilityProbe,
  parseSourcingSearchAdmissionProofV2,
  projectCrustCapabilityDiscoveryObservation,
  projectSourcingSearchAdmissionProofV2,
  type CrustAccountCapabilityInventory,
  type CrustCapability,
  type CrustCompanyAccountAccess,
  type CrustEndpointCapability,
} from "../src/crust-capabilities.ts";

const observedAt = "2026-09-07T12:00:00.000Z";
const metadata = {
  creditsUsed: null,
  requestId: null,
  retryAfterMs: null,
  rateRemaining: null,
};
const receipts = [
  { endpoint: "permissions", httpStatus: 200, metadata },
  { endpoint: "credits", httpStatus: 200, metadata },
] as const;

function endpoint(
  capability: CrustCapability,
  access: CrustEndpointCapability["access"],
  rate: number | null,
  enabled: readonly string[],
): CrustEndpointCapability {
  return {
    capability,
    path: crustEndpointPaths[capability],
    access,
    effectiveRateLimitRpm: rate,
    fields: crustKnownResponseFields.map((field) => ({
      field,
      availability: enabled.includes(field) ? "enabled" : "unknown",
    })),
  };
}

function inventory(
  patch: Partial<CrustAccountCapabilityInventory["endpoints"]> = {},
  tokenLimitRpm: number | null = null,
): CrustAccountCapabilityInventory {
  return {
    apiVersion: "2025-11-01",
    tokenLimitRpm,
    endpoints: {
      search: endpoint("search", "granted", 30, crustSearchCapabilityFields),
      profileEnrich: endpoint(
        "profile_enrich",
        "granted",
        15,
        crustKnownResponseFields,
      ),
      contactEnrichment: endpoint(
        "contact_enrichment",
        "granted",
        10,
        crustContactCapabilityFields,
      ),
      ...patch,
    },
  };
}

function success(value: CrustAccountCapabilityInventory) {
  return {
    outcome: "available",
    value: { inventory: value, creditsRemaining: 350 },
    receipts,
  };
}

describe("shared Crust capability projection", () => {
  it("keeps a Search admission proof current past one late scheduled refresh", () => {
    const proof = projectSourcingSearchAdmissionProofV2(
      inventory(),
      350,
      observedAt,
    );
    const cadenceMs = 15 * 60_000;
    // A tick that fires a moment before discovery spacing allows is refused,
    // so the refresh lands on the tick after it, which may itself start late.
    const lateRefreshAt = Date.parse(observedAt) + 2 * cadenceMs + 5 * 60_000;
    expect(proof).not.toBeNull();
    expect(Date.parse(proof!.expiresAt)).toBeGreaterThan(lateRefreshAt);
    expect(proof!.expiresAt).toBe("2026-09-07T12:45:00.000Z");
    expect(
      parseSourcingSearchAdmissionProofV2({
        ...proof,
        expiresAt: "2026-09-07T12:45:00.001Z",
      }),
    ).toBeNull();
  });

  it("projects mapping-neutral V2 Search admission while preserving V1", () => {
    const value = inventory();
    const current = projectSourcingSearchAdmissionProofV2(
      value,
      350,
      observedAt,
    );
    expect(current).toEqual({
      schemaVersion: 2,
      apiVersion: "2025-11-01",
      observedAt,
      expiresAt: "2026-09-07T12:45:00.000Z",
      endpointGranted: true,
      selectedResponseFields: [
        "crustdata_person_id",
        "basic_profile.name",
        "basic_profile.headline",
        "basic_profile.current_title",
        "basic_profile.location",
        "professional_network.profile_picture_permalink",
        "social_handles.professional_network_identifier.profile_url",
        "experience.employment_details.current",
        "experience.employment_details.past",
        "education.schools",
      ],
      creditsRemaining: 350,
      effectiveRateLimitRpm: 30,
      tokenLimitRpm: null,
    });
    expect(parseSourcingSearchAdmissionProofV2(current)).toEqual(current);
    expect(
      parseSourcingSearchAdmissionProofV2({
        ...current,
        mappingContractId: "caller-controlled",
      }),
    ).toBeNull();

    const legacy = projectCrustCapabilityDiscoveryObservation(
      success(value),
      observedAt,
    );
    expect(legacy?.searchAdmissionProof).toMatchObject({
      schemaVersion: 1,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
    });
  });

  it("keeps Search available when Contact is denied", () => {
    const projected = projectCrustCapabilityDiscoveryObservation(
      success(
        inventory({
          contactEnrichment: endpoint("contact_enrichment", "denied", 10, []),
        }),
      ),
      observedAt,
    );
    expect(projected).toMatchObject({
      accountObservation: {
        globalStatus: "connected",
        globalErrorCode: null,
        tokenLimitRpm: null,
        endpoints: {
          search: { access: "granted", effectiveRateLimitRpm: 30 },
          contactEnrichment: { access: "denied" },
        },
      },
      searchAdmissionProof: {
        effectiveRateLimitRpm: 30,
        tokenLimitRpm: null,
      },
      contactObservation: {
        status: "degraded",
        errorCode: "provider_not_entitled",
        admissionProof: null,
      },
    });
  });

  it("keeps B contact admission when Search is denied", () => {
    const projected = projectCrustCapabilityDiscoveryObservation(
      success(
        inventory({
          search: endpoint("search", "denied", 30, []),
        }),
      ),
      observedAt,
    );
    expect(projected).toMatchObject({
      accountObservation: { globalStatus: "connected" },
      searchAdmissionProof: null,
      contactObservation: {
        status: "connected",
        errorCode: null,
        admissionProof: {
          endpointGranted: true,
          personalEmailGranted: true,
          personalEmailStatusGranted: true,
        },
      },
    });
  });

  it("retains a reported aggregate cap and refuses missing endpoint-rate evidence", () => {
    const projected = projectCrustCapabilityDiscoveryObservation(
      success(
        inventory(
          {
            search: endpoint(
              "search",
              "granted",
              null,
              crustSearchCapabilityFields,
            ),
          },
          12,
        ),
      ),
      observedAt,
    );
    expect(projected).toMatchObject({
      accountObservation: { tokenLimitRpm: 12 },
      searchAdmissionProof: null,
      profileAdmissionProof: { tokenLimitRpm: 12 },
    });
  });

  it("keeps the settlement bundle exact and fenced to canonical UUIDs", () => {
    const observation = projectCrustCapabilityDiscoveryObservation(
      success(inventory()),
      observedAt,
    );
    const command = {
      connectionId: "00000000-0000-4000-8000-000000000001",
      probeToken: "00000000-0000-4000-8000-000000000002",
      correlationId: "00000000-0000-4000-8000-000000000003",
      observation,
    };
    expect(parseSettleCrustCapabilityProbe(command)).toEqual(command);
    expect(
      parseSettleCrustCapabilityProbe({ ...command, apiKey: "private" }),
    ).toBeNull();
  });

  it("rejects nested proofs that do not exactly match the account observation", () => {
    const observation = projectCrustCapabilityDiscoveryObservation(
      success(inventory()),
      observedAt,
    );
    const differentProfile = projectCrustCapabilityDiscoveryObservation(
      success(
        inventory({
          profileEnrich: endpoint(
            "profile_enrich",
            "granted",
            16,
            crustKnownResponseFields,
          ),
        }),
      ),
      observedAt,
    );
    expect(observation?.searchAdmissionProof).not.toBeNull();
    expect(differentProfile?.profileAdmissionProof).not.toBeNull();
    const command = {
      connectionId: "00000000-0000-4000-8000-000000000001",
      probeToken: "00000000-0000-4000-8000-000000000002",
      correlationId: "00000000-0000-4000-8000-000000000003",
    };
    expect(
      parseSettleCrustCapabilityProbe({
        ...command,
        observation: {
          ...observation,
          searchAdmissionProof: {
            ...observation?.searchAdmissionProof,
            effectiveRateLimitRpm: 29,
          },
        },
      }),
    ).toBeNull();
    expect(
      parseSettleCrustCapabilityProbe({
        ...command,
        observation: {
          ...observation,
          profileAdmissionProof: differentProfile?.profileAdmissionProof,
        },
      }),
    ).toBeNull();
  });

  it("rejects a Contact proof borrowed from a differently entitled account", () => {
    const granted = projectCrustCapabilityDiscoveryObservation(
      success(inventory()),
      observedAt,
    );
    const denied = projectCrustCapabilityDiscoveryObservation(
      success(
        inventory({
          contactEnrichment: endpoint("contact_enrichment", "denied", 10, []),
        }),
      ),
      observedAt,
    );
    expect(
      parseSettleCrustCapabilityProbe({
        connectionId: "00000000-0000-4000-8000-000000000001",
        probeToken: "00000000-0000-4000-8000-000000000002",
        correlationId: "00000000-0000-4000-8000-000000000003",
        observation: {
          ...denied,
          contactObservation: granted?.contactObservation,
        },
      }),
    ).toBeNull();
  });
});

describe("employer-facts company endpoint proof", () => {
  const granted: CrustCompanyAccountAccess = {
    search: {
      access: "granted",
      effectiveRateLimitRpm: 30,
      requiredFieldsEnabled: true,
    },
    enrich: {
      access: "granted",
      effectiveRateLimitRpm: 15,
      requiredFieldsEnabled: true,
    },
  };
  function withCompany(access: CrustCompanyAccountAccess) {
    const base = success(inventory());
    return { ...base, value: { ...base.value, companyAccess: access } };
  }

  it("projects both company tiers into a settlement the probe can record", () => {
    const observation = projectCrustCapabilityDiscoveryObservation(
      withCompany(granted),
      observedAt,
    );
    expect(observation?.employerFactsAdmissionProof).toEqual({
      schemaVersion: 1,
      apiVersion: "2025-11-01",
      observedAt,
      expiresAt: "2026-09-07T12:45:00.000Z",
      creditsRemaining: 350,
      tokenLimitRpm: null,
      search: {
        endpointGranted: true,
        effectiveRateLimitRpm: 30,
        responseFields: expect.arrayContaining([
          "companies.headcount.growth_percent.12m",
        ]),
      },
      enrich: {
        endpointGranted: true,
        effectiveRateLimitRpm: 15,
        responseFields: expect.arrayContaining(["funding.milestones.is_fund"]),
      },
    });
    expect(
      parseSettleCrustCapabilityProbe({
        connectionId: "a5190000-0000-4000-8000-000000000001",
        probeToken: "a5190000-0000-4000-8000-000000000002",
        correlationId: "a5190000-0000-4000-8000-000000000003",
        observation,
      })?.observation.employerFactsAdmissionProof,
    ).toEqual(observation?.employerFactsAdmissionProof);
  });

  it("never lets the person Search grant stand in for a company grant", () => {
    const legacy = projectCrustCapabilityDiscoveryObservation(
      success(inventory()),
      observedAt,
    );
    expect(legacy?.searchAdmissionProof).not.toBeNull();
    expect(legacy).not.toHaveProperty("employerFactsAdmissionProof");
  });

  it.each([
    ["a denied endpoint", { access: "denied" as const }],
    ["an unknown endpoint", { access: "unknown" as const }],
    ["a slower rate than the call spacing", { effectiveRateLimitRpm: 14 }],
    ["an unreported rate", { effectiveRateLimitRpm: null }],
    ["a missing response field", { requiredFieldsEnabled: false }],
  ])("withholds the Enrich tier for %s", (_label, patch) => {
    const observation = projectCrustCapabilityDiscoveryObservation(
      withCompany({ ...granted, enrich: { ...granted.enrich, ...patch } }),
      observedAt,
    );
    expect(observation?.employerFactsAdmissionProof?.enrich).toBeNull();
    expect(observation?.employerFactsAdmissionProof?.search).not.toBeNull();
  });

  it("omits the proof when no tier is proven or the account is not connected", () => {
    const denied = { access: "denied" as const };
    expect(
      projectCrustCapabilityDiscoveryObservation(
        withCompany({
          search: { ...granted.search, ...denied },
          enrich: { ...granted.enrich, ...denied },
        }),
        observedAt,
      ),
    ).not.toHaveProperty("employerFactsAdmissionProof");
    const exhausted = withCompany(granted);
    const observation = projectCrustCapabilityDiscoveryObservation(
      { ...exhausted, value: { ...exhausted.value, creditsRemaining: 0 } },
      observedAt,
    );
    expect(observation?.accountObservation.globalStatus).toBe("degraded");
    expect(observation).not.toHaveProperty("employerFactsAdmissionProof");
  });

  it("rejects a proof that disagrees with its account observation or registry", () => {
    const observation = projectCrustCapabilityDiscoveryObservation(
      withCompany(granted),
      observedAt,
    );
    const proof = observation?.employerFactsAdmissionProof;
    expect(proof).toBeDefined();
    for (const changed of [
      { ...proof, creditsRemaining: 349 },
      { ...proof, observedAt: "2026-09-07T12:00:01.000Z" },
      { ...proof, search: null, enrich: null },
      {
        ...proof,
        search: {
          ...proof?.search,
          responseFields: ["companies.crustdata_company_id"],
        },
      },
    ])
      expect(
        parseCrustCapabilityDiscoveryObservation({
          ...observation,
          employerFactsAdmissionProof: changed,
        }),
      ).toBeNull();
    expect(
      parseEmployerFactsAdmissionProof({
        ...proof,
        enrich: { ...proof?.enrich, effectiveRateLimitRpm: 10 },
      }),
    ).toBeNull();
    expect(
      parseCrustCapabilityDiscoveryObservation({
        ...observation,
        extra: true,
      }),
    ).toBeNull();
  });
});

describe("independent Crust capability read", () => {
  const summary = {
    provider: "crust" as const,
    global: {
      status: "available" as const,
      observedAt,
      creditsRemaining: null,
      tokenLimitRpm: null,
    },
    capabilities: {
      search: { status: "available" as const, effectiveRateLimitRpm: 30 },
      profileEnrich: {
        status: "available" as const,
        effectiveRateLimitRpm: 15,
      },
      contactEnrichment: {
        status: "denied" as const,
        effectiveRateLimitRpm: 10,
      },
    },
  };

  it("parses only the safe exact summary", () => {
    expect(parseCrustCapabilitySummary(summary)).toEqual(summary);
    expect(
      parseCrustCapabilitySummary({ ...summary, credential: "private" }),
    ).toBeNull();
  });

  it("passes the actor to the protected port and contains failures", async () => {
    const actor = {
      actorMemberId: "00000000-0000-4000-8000-000000000010",
      actorAuthUserId: "00000000-0000-4000-8000-000000000011",
    };
    const read = vi.fn().mockResolvedValue(summary);
    expect(
      await loadCrustCapabilitySummary(
        { loadCrustCapabilitySummary: read },
        actor,
      ),
    ).toEqual(summary);
    expect(read).toHaveBeenCalledWith(actor);
    read.mockRejectedValueOnce(new Error("private database detail"));
    expect(
      await loadCrustCapabilitySummary(
        { loadCrustCapabilitySummary: read },
        actor,
      ),
    ).toBeNull();
  });
});
