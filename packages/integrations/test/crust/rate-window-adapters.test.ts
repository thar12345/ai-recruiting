import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
} from "@provena/application";
import {
  crustCompanyCohortSearchRequestSchema,
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  strategyCrustdataGoldenVectors,
  strategyPoolProbeWireRequestSchema,
} from "@provena/contracts";

import { createCrustCapabilityDiscovery } from "../../src/crust/account.ts";
import { createCrustCandidateImportLookup } from "../../src/crust/candidate-import-lookup.ts";
import { createCrustCompanyCohortSearch } from "../../src/crust/company-cohort-search.ts";
import { createCrustEmployerFacts } from "../../src/crust/company-facts.ts";
import { createCrustPersonEnrich } from "../../src/crust/person-enrich.ts";
import { createCrustStrategyPoolProbe } from "../../src/crust/pool-probe.ts";
import { createCrustProfessionalSearch } from "../../src/crust/professional-search.ts";
import { createCrustSignalProbe } from "../../src/crust/signal-probe.ts";
import { createCrustStrategyAutocomplete } from "../../src/crust/strategy-autocomplete.ts";
import {
  crustRateWindowCases,
  rateWindowResponse,
  type CrustRateWindowCase,
} from "./rate-window-cases.ts";

const apiKey = "synthetic-key";
const zeroJitter = () => 0;
const context = () =>
  Object.freeze({
    correlationId: "rate-window-test",
    deadline: new Date(Date.now() + 10_000),
  });

const headlineCondition = {
  op: "and",
  conditions: [
    { field: "basic_profile.headline", type: "(.)", value: "engineer" },
  ],
} as const;
const indexedSearch = sourcingCrustSearchTransportRequestSchema.parse({
  filters: { op: "and", conditions: [headlineCondition] },
  fields: [...sourcingProfessionalSearchProjectionV1],
  limit: 100,
  sorts: [{ field: "crustdata_person_id", order: "asc" }],
});
const rankedSearch = {
  fields: [...sourcingProfessionalSearchProjectionV1, "fit"],
  filters: indexedSearch.filters,
  limit: 3,
  mode: "exact",
  search: { mode: "hybrid", query: "Backend engineer distributed systems" },
};
/** A resolved company cohort route: the person template inside the cohort. */
const cohortPersonSearch = sourcingCrustSearchTransportRequestSchema.parse({
  ...indexedSearch,
  filters: {
    op: "and",
    conditions: [
      headlineCondition,
      {
        field: "experience.employment_details.current.company_id",
        type: "in",
        value: [10, 20, 30],
      },
    ],
  },
});
const poolProbeFilters = strategyCrustdataGoldenVectors[0]?.expected;
if (!poolProbeFilters) throw new Error("Expected a Strategy vector");
const poolProbe = strategyPoolProbeWireRequestSchema.parse({
  fields: ["crustdata_person_id"],
  filters: poolProbeFilters,
  limit: 1,
  sorts: [{ field: "crustdata_person_id", order: "asc" }],
});
const cohortCompanySearch = crustCompanyCohortSearchRequestSchema.parse({
  fields: [
    "crustdata_company_id",
    "basic_info.name",
    "headcount.total",
    "headcount.growth_percent",
    "funding.last_round_type",
    "funding.last_fundraise_date",
    "revenue.acquisition_status",
  ],
  filters: {
    conditions: [
      {
        conditions: [
          {
            field: "basic_info.primary_domain",
            type: "in",
            value: ["synthetic-a.test"],
          },
        ],
        op: "or",
      },
      { field: "headcount.total", type: "=>", value: 50 },
    ],
    op: "and",
  },
  limit: 2,
  sorts: [
    { field: "headcount.total", order: "desc" },
    { field: "crustdata_company_id", order: "asc" },
  ],
});
const profileUrl = "https://www.linkedin.com/in/synthetic-candidate";
const enrichedPerson = [
  {
    matched_on: profileUrl,
    match_type: "professional_network_profile_url",
    match_status: "matched",
    matches: [
      { confidence_score: 1, person_data: { crustdata_person_id: 4242 } },
    ],
  },
];

type Observed = Readonly<{
  dispatches: number;
  retryAfterMs: number | null;
  refused: boolean;
}>;

function answering(body: unknown, rateCase: CrustRateWindowCase) {
  return vi.fn<typeof fetch>(async () => rateWindowResponse(body, rateCase));
}

const adapters: readonly Readonly<{
  adapter: string;
  observe: (rateCase: CrustRateWindowCase) => Promise<Observed>;
}>[] = [
  ...(
    [
      ["indexed", indexedSearch, false],
      ["ranked", rankedSearch, true],
      ["company-cohort person", cohortPersonSearch, false],
    ] as const
  ).map(([route, request, rankedRoutesEnabled]) => ({
    adapter: `professional Search (${route} route)`,
    observe: async (rateCase: CrustRateWindowCase) => {
      const fetchApi = answering({ profiles: [], total_count: 0 }, rateCase);
      const result = await createCrustProfessionalSearch({
        apiKey,
        fetchApi,
        random: zeroJitter,
        rankedRoutesEnabled,
      }).search(
        // The ranked shape is admitted by its gate, not by the indexed type.
        request as never,
        context(),
      );
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: result.metadata.retryAfterMs,
        refused:
          result.outcome !== "accepted" &&
          result.errorCode === "provider_rate_limited",
      };
    },
  })),
  {
    adapter: "Strategy pool probe",
    observe: async (rateCase) => {
      const fetchApi = answering({ profiles: [], total_count: 24 }, rateCase);
      const observation = await createCrustStrategyPoolProbe({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).probe(poolProbe);
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: observation.retryAfterMs,
        refused: observation.providerErrorCode === "provider_rate_limited",
      };
    },
  },
  {
    adapter: "candidate import lookup",
    observe: async (rateCase) => {
      const fetchApi = answering({ profiles: [], total_count: 0 }, rateCase);
      const { receipt } = await createCrustCandidateImportLookup({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).lookupExactNameAndCompany({
        company: "Analytical Engines",
        fullName: "Synthetic Person",
        limit: 2,
        maximumCreditsMilli: 60,
      });
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: receipt.retryAfterMs ?? null,
        refused: receipt.providerErrorCode === "provider_rate_limited",
      };
    },
  },
  {
    adapter: "signal probe",
    observe: async (rateCase) => {
      const fetchApi = answering(
        { profiles: [{ crustdata_person_id: 7 }], total_count: 1 },
        rateCase,
      );
      const result = await createCrustSignalProbe({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).probe({ flag: "open_to_work", providerPersonIds: [3, 7] }, context());
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: result.metadata.retryAfterMs,
        refused:
          result.outcome !== "accepted" &&
          result.errorCode === "provider_rate_limited",
      };
    },
  },
  ...(["profile", "dev_platform"] as const).map((phase) => ({
    adapter: `Person Enrich (${phase === "profile" ? "Stage 2 and manual profile" : "GitHub follow-up"})`,
    observe: async (rateCase: CrustRateWindowCase) => {
      const fetchApi = answering(enrichedPerson, rateCase);
      const result = await createCrustPersonEnrich({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).enrich({ phase, profileUrl }, context());
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: result.metadata.retryAfterMs,
        refused:
          result.outcome !== "accepted" &&
          result.errorCode === "provider_rate_limited",
      };
    },
  })),
  {
    adapter: "employer facts Company Search",
    observe: async (rateCase) => {
      const fetchApi = answering({ companies: [], total_count: 0 }, rateCase);
      const result = await createCrustEmployerFacts({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).searchCompanies({ providerCompanyIds: [101] }, context());
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: result.metadata.retryAfterMs,
        refused:
          result.outcome !== "accepted" &&
          result.errorCode === "provider_rate_limited",
      };
    },
  },
  {
    adapter: "employer facts Company Enrich",
    observe: async (rateCase) => {
      const fetchApi = answering([], rateCase);
      const result = await createCrustEmployerFacts({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).enrichCompany({ providerCompanyId: 101 }, context());
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: result.metadata.retryAfterMs,
        refused:
          result.outcome !== "accepted" &&
          result.errorCode === "provider_rate_limited",
      };
    },
  },
  {
    adapter: "company cohort Company Search",
    observe: async (rateCase) => {
      const fetchApi = answering({ companies: [], total_count: 0 }, rateCase);
      const result = await createCrustCompanyCohortSearch({
        apiKey,
        fetchApi,
        random: zeroJitter,
      }).searchCompanyCohort(cohortCompanySearch, context());
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: result.metadata.retryAfterMs,
        refused:
          result.outcome !== "accepted" &&
          result.errorCode === "provider_rate_limited",
      };
    },
  },
  {
    adapter: "Strategy indexed-value autocomplete",
    observe: async (rateCase) => {
      const fetchApi = vi.fn<typeof fetch>(async () =>
        rateWindowResponse(
          { suggestions: [{ value: "Synthetic Engines" }] },
          rateCase,
          { "x-credits-used": "0" },
        ),
      );
      const observation = await createCrustStrategyAutocomplete({
        apiKey,
        fetchApi,
      }).check({
        field: "current_company_name",
        requestedValue: "Synthetic Engines",
      });
      return {
        dispatches: fetchApi.mock.calls.length,
        retryAfterMs: observation.retryAfterMs,
        refused: observation.outcome === "unverified",
      };
    },
  },
];

describe.each(adapters)("$adapter rate window", ({ observe }) => {
  it.each(crustRateWindowCases)(
    "reports a cooldown only when $window",
    async (rateCase) => {
      expect(await observe(rateCase)).toEqual({
        dispatches: 1,
        retryAfterMs: rateCase.cooldownMs,
        refused: rateCase.status === 429,
      });
    },
  );
});

function permissions() {
  const endpoint = (
    path: string,
    effectiveRateLimitRpm: number,
    enabled: readonly string[],
  ) => ({
    path,
    status: "enabled",
    effective_rate_limit_rpm: effectiveRateLimitRpm,
    fields: { enabled: [...enabled], disabled: [] },
  });
  return {
    api_version: "2025-11-01",
    token_limit_rpm: null,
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

describe("capability discovery rate window", () => {
  async function discover(rateCase: CrustRateWindowCase) {
    let clock = 0;
    const dispatchedAt: number[] = [];
    const fetchApi = vi.fn<typeof fetch>(async () => {
      dispatchedAt.push(clock);
      return dispatchedAt.length === 1
        ? new Response(JSON.stringify(permissions()), {
            status: rateCase.status,
            headers: rateCase.headers,
          })
        : new Response(JSON.stringify({ account: { credits: 350 } }));
    });
    const outcome = await createCrustCapabilityDiscovery({
      apiKey,
      fetchApi,
      now: () => clock,
      random: zeroJitter,
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }).discover({
      correlationId: "rate-window-discovery",
      deadline: new Date(10_000),
      tokenLimitRpm: null,
    });
    return { dispatchedAt, outcome };
  }

  it("reads credits straight after permissions while requests remain", async () => {
    const [open] = crustRateWindowCases;
    const { dispatchedAt, outcome } = await discover(open);
    expect(outcome.outcome).toBe("available");
    expect(outcome.receipts[0]?.metadata.retryAfterMs).toBeNull();
    expect(dispatchedAt).toEqual([0, 0]);
  });

  it.each(crustRateWindowCases.slice(1))(
    "holds the credits read for the reset when $window",
    async (rateCase) => {
      const { dispatchedAt, outcome } = await discover(rateCase);
      // A reset longer than the ten-second deadline refuses the second read.
      expect(outcome).toMatchObject({
        outcome: "failed",
        errorCode: "provider_rate_limited",
      });
      expect(outcome.receipts[0]?.metadata.retryAfterMs).toBe(
        rateCase.cooldownMs,
      );
      expect(dispatchedAt).toEqual([0]);
    },
  );
});
