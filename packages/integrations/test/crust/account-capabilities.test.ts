import { afterEach, describe, expect, it, vi } from "vitest";

import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
} from "@provena/application";
import { employerFactsAccountRequirementsV1 } from "@provena/contracts";
import {
  createCrustCapabilityDiscovery,
  parseCrustAccountCapabilityInventory,
  parseCrustCompanyEndpointGrants,
  projectContactEnrichmentAccountAccess,
} from "@provena/integrations/crust";

vi.mock("server-only", () => ({}));
afterEach(() => vi.useRealTimers());

function endpoint(
  path: string,
  effectiveRateLimitRpm: number | null,
  enabled: readonly string[],
  status: "enabled" | "disabled" = "enabled",
  disabled: readonly string[] = [],
) {
  return {
    path,
    status,
    effective_rate_limit_rpm: effectiveRateLimitRpm,
    fields: { enabled: [...enabled], disabled: [...disabled] },
  };
}

function permissions(tokenLimitRpm: number | null = null) {
  return {
    api_version: "2025-11-01",
    token_limit_rpm: tokenLimitRpm,
    endpoints: [
      endpoint(
        "/person/search",
        30,
        crustSearchCapabilityFields.map((field) =>
          field === "professional_network.profile_picture_permalink"
            ? "basic_profile.profile_picture_permalink"
            : field,
        ),
      ),
      endpoint("/person/enrich", 15, crustKnownResponseFields),
      endpoint("/person/contact/enrich", 10, crustContactCapabilityFields),
    ],
  };
}

const response = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(body), { status, headers });

const context = () => ({
  correlationId: "synthetic-capability-discovery",
  deadline: new Date(Date.now() + 30_000),
  tokenLimitRpm: null,
});

describe("neutral Crust account inventory", () => {
  it.each([
    {
      enabled: ["basic_profile.profile_picture_permalink"],
      disabled: [],
      expected: "enabled",
    },
    {
      enabled: ["professional_network.profile_picture_permalink"],
      disabled: [],
      expected: "unknown",
    },
    { enabled: ["basic_profile"], disabled: [], expected: "unknown" },
    {
      enabled: ["basic_profile.profile_picture_permalink"],
      disabled: ["basic_profile"],
      expected: "disabled",
    },
    {
      enabled: ["basic_profile.profile_picture_permalink"],
      disabled: ["basic_profile.profile_picture_permalink"],
      expected: "disabled",
    },
  ])(
    "maps the exact Search photo grant with $expected evidence",
    ({ enabled, disabled, expected }) => {
      const body = permissions();
      body.endpoints[0]!.fields = { enabled, disabled };
      const parsed = parseCrustAccountCapabilityInventory(body);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(
        parsed.value.endpoints.search.fields.find(
          (entry) =>
            entry.field === "professional_network.profile_picture_permalink",
        )?.availability,
      ).toBe(expected);
      expect(
        parsed.value.endpoints.profileEnrich.fields.find(
          (entry) =>
            entry.field === "professional_network.profile_picture_permalink",
        )?.availability,
      ).toBe("enabled");
    },
  );

  it("projects three independent endpoint grants and strips unknown fields", () => {
    const body = permissions();
    body.endpoints[0]?.fields.enabled.push("private.unknown_provider_field");
    body.endpoints[2] = endpoint("/person/contact/enrich", 10, [], "disabled");
    const parsed = parseCrustAccountCapabilityInventory(body);
    expect(parsed).toMatchObject({
      ok: true,
      value: {
        tokenLimitRpm: null,
        endpoints: {
          search: { access: "granted", effectiveRateLimitRpm: 30 },
          profileEnrich: { access: "granted", effectiveRateLimitRpm: 15 },
          contactEnrichment: { access: "denied" },
        },
      },
    });
    if (!parsed.ok) return;
    expect(JSON.stringify(parsed.value)).not.toContain("private.unknown");
    expect(projectContactEnrichmentAccountAccess(parsed.value)).toBeNull();
  });

  it("does not fabricate missing endpoints or implicit leaf grants", () => {
    const parsed = parseCrustAccountCapabilityInventory({
      ...permissions(),
      endpoints: [
        endpoint("/person/contact/enrich", 10, ["contact.personal_emails"]),
      ],
    });
    expect(parsed).toMatchObject({
      ok: true,
      value: {
        endpoints: {
          search: { access: "unknown", effectiveRateLimitRpm: null },
          profileEnrich: { access: "unknown", effectiveRateLimitRpm: null },
          contactEnrichment: { access: "granted" },
        },
      },
    });
    if (!parsed.ok) return;
    expect(projectContactEnrichmentAccountAccess(parsed.value)).toBeNull();
  });

  it("rejects duplicate or malformed inventory rather than choosing a row", () => {
    expect(
      parseCrustAccountCapabilityInventory({
        ...permissions(),
        endpoints: [
          ...permissions().endpoints,
          endpoint("/person/search", 29, crustSearchCapabilityFields),
        ],
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(
      parseCrustAccountCapabilityInventory({
        ...permissions(),
        token_limit_rpm: "none",
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });
});

/**
 * Company rows shaped like the selected account's inventory on 2026-09-11:
 * Search grants response paths under `companies.` while listing unprefixed
 * paths as disabled, and Enrich disables only `hiring.recent_openings`.
 */
function companyPermissions() {
  const body = permissions();
  return {
    ...body,
    endpoints: [
      ...body.endpoints,
      endpoint(
        "/company/search",
        30,
        [
          ...employerFactsAccountRequirementsV1.search.responseFields,
          "companies.hiring.openings_count",
        ],
        "enabled",
        ["basic_info.name", "headcount", "headcount.total", "funding"],
      ),
      endpoint(
        "/company/enrich",
        15,
        [...employerFactsAccountRequirementsV1.enrich.responseFields, "people"],
        "enabled",
        ["hiring.recent_openings", "social_posts"],
      ),
      endpoint("/company/professional_network/search/live", 10, [], "disabled"),
    ],
  };
}

describe("company endpoint grants for employer facts", () => {
  it("grants both tiers when the exact response fields are enabled", () => {
    expect(parseCrustCompanyEndpointGrants(companyPermissions())).toEqual({
      ok: true,
      value: {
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
      },
    });
  });

  it("does not grant a tier with a missing, covered or ungranted field", () => {
    const missing = companyPermissions();
    missing.endpoints[4]!.fields.enabled =
      missing.endpoints[4]!.fields.enabled.filter(
        (field) => field !== "funding.milestones.is_fund",
      );
    const covered = companyPermissions();
    covered.endpoints[4]!.fields.disabled.push("news");
    const denied = companyPermissions();
    denied.endpoints[3]!.status = "disabled";
    const parsedMissing = parseCrustCompanyEndpointGrants(missing);
    const parsedCovered = parseCrustCompanyEndpointGrants(covered);
    const parsedDenied = parseCrustCompanyEndpointGrants(denied);
    expect(
      parsedMissing.ok && parsedMissing.value.enrich.requiredFieldsEnabled,
    ).toBe(false);
    expect(
      parsedCovered.ok && parsedCovered.value.enrich.requiredFieldsEnabled,
    ).toBe(false);
    expect(parsedDenied.ok && parsedDenied.value.search.access).toBe("denied");
  });

  it("treats absent company rows as unknown and duplicate rows as malformed", () => {
    expect(parseCrustCompanyEndpointGrants(permissions())).toEqual({
      ok: true,
      value: {
        search: {
          access: "unknown",
          effectiveRateLimitRpm: null,
          requiredFieldsEnabled: false,
        },
        enrich: {
          access: "unknown",
          effectiveRateLimitRpm: null,
          requiredFieldsEnabled: false,
        },
      },
    });
    const duplicated = companyPermissions();
    duplicated.endpoints.push(duplicated.endpoints[3]!);
    expect(parseCrustCompanyEndpointGrants(duplicated)).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
  });

  it("carries company grants through the same free discovery", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(companyPermissions()))
      .mockResolvedValueOnce(response({ account: { credits: 350 } }));
    await expect(
      createCrustCapabilityDiscovery({
        apiKey: "synthetic",
        fetchApi,
      }).discover(context()),
    ).resolves.toMatchObject({
      outcome: "available",
      value: {
        companyAccess: {
          search: { access: "granted", requiredFieldsEnabled: true },
          enrich: { access: "granted", requiredFieldsEnabled: true },
        },
      },
    });
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });
});

describe("neutral Crust capability discovery", () => {
  it("is inert, uses one unfiltered inventory read and continues past Contact denial", async () => {
    const body = permissions();
    body.endpoints[2] = endpoint("/person/contact/enrich", 10, [], "disabled");
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(body))
      .mockResolvedValueOnce(response({ account: { credits: 350 } }));
    const discovery = createCrustCapabilityDiscovery({
      apiKey: "synthetic-crust-key",
      fetchApi,
      random: () => 0,
    });
    expect(fetchApi).not.toHaveBeenCalled();
    const result = await discovery.discover(context());
    expect(result).toMatchObject({
      outcome: "available",
      value: {
        creditsRemaining: 350,
        inventory: {
          endpoints: {
            search: { access: "granted" },
            contactEnrichment: { access: "denied" },
          },
        },
      },
    });
    expect(fetchApi.mock.calls.map(([url]) => url)).toEqual([
      "https://api.crustdata.com/account/endpoints",
      "https://api.crustdata.com/account/credits",
    ]);
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it("preserves a null token cap and observed endpoint RPM without defaults", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(permissions()))
      .mockResolvedValueOnce(response({ account: { credits: null } }));
    const result = await createCrustCapabilityDiscovery({
      apiKey: "synthetic",
      fetchApi,
    }).discover(context());
    expect(result).toMatchObject({
      outcome: "available",
      value: {
        inventory: {
          tokenLimitRpm: null,
          endpoints: {
            search: { effectiveRateLimitRpm: 30 },
            profileEnrich: { effectiveRateLimitRpm: 15 },
          },
        },
        creditsRemaining: null,
      },
    });
  });

  it("fails closed without a key and stops on positive discovery usage", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    expect(
      await createCrustCapabilityDiscovery({ apiKey: null, fetchApi }).discover(
        context(),
      ),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      observedInventory: null,
    });
    expect(fetchApi).not.toHaveBeenCalled();

    fetchApi.mockResolvedValueOnce(
      response(permissions(), 200, { "x-credits-used": "0.25" }),
    );
    expect(
      await createCrustCapabilityDiscovery({
        apiKey: "synthetic",
        fetchApi,
      }).discover(context()),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_discovery_billed",
      receipts: [{ metadata: { creditsUsed: 0.25 } }],
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch credits when a restrictive durable or newly observed aggregate cap cannot fit the shared deadline", async () => {
    for (const capSource of ["durable", "observed"] as const) {
      const body = permissions(capSource === "observed" ? 1 : null);
      const fetchApi = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(response(body))
        .mockResolvedValueOnce(response({ account: { credits: 350 } }));
      const result = await createCrustCapabilityDiscovery({
        apiKey: "synthetic",
        fetchApi,
      }).discover({
        ...context(),
        tokenLimitRpm: capSource === "durable" ? 1 : null,
      });
      expect(result).toMatchObject({
        outcome: "failed",
        errorCode: "provider_rate_limited",
        observedInventory: { tokenLimitRpm: body.token_limit_rpm },
      });
      expect(fetchApi).toHaveBeenCalledTimes(1);
    }
  });

  it("paces the second credentialed read by the strictest known aggregate cap", async () => {
    let clock = 200;
    const dispatchedAt: number[] = [];
    const body = permissions(600);
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      dispatchedAt.push(clock);
      return dispatchedAt.length === 1
        ? response(body)
        : response({ account: { credits: 350 } });
    });
    const result = await createCrustCapabilityDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => clock,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "synthetic-capability-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: 120,
    });
    expect(result.outcome).toBe("available");
    expect(dispatchedAt).toEqual([200, 700]);
  });

  it("paces from the actual first dispatch when its response is delayed", async () => {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      dispatchedAt.push(clock);
      if (dispatchedAt.length === 1) {
        clock = 2_000;
        return response(permissions(120));
      }
      return response({ account: { credits: 350 } });
    });
    const result = await createCrustCapabilityDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => clock,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "synthetic-capability-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: 120,
    });
    expect(result.outcome).toBe("available");
    expect(dispatchedAt).toEqual([0, 2_000]);
  });

  it("honors successful permissions Retry-After before reading credits", async () => {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      dispatchedAt.push(clock);
      return dispatchedAt.length === 1
        ? response(permissions(), 200, { "x-ratelimit-reset": "2" })
        : response({ account: { credits: 350 } });
    });
    const result = await createCrustCapabilityDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => clock,
      random: () => 0,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "synthetic-capability-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: null,
    });
    expect(result.outcome).toBe("available");
    expect(dispatchedAt).toEqual([0, 2_000]);
  });
});
