import { describe, expect, it, vi } from "vitest";
import { decideCandidateImportLookup } from "@provena/application";
import { sourcingProfessionalSearchProjectionV1 } from "@provena/contracts";
import { createCrustCandidateImportLookup } from "../../src/crust/candidate-import-lookup.ts";

vi.mock("server-only", () => ({}));

const input = {
  company: "Analytical Engines",
  fullName: "Ada Lovelace",
  limit: 2 as const,
  maximumCreditsMilli: 60 as const,
};
const row = {
  ...input,
  linkedInUrl: null,
  location: null,
  profileText: null,
  title: null,
};
const profile = {
  crustdata_person_id: 42,
  basic_profile: { name: input.fullName, headline: "Computing pioneer" },
  social_handles: {
    professional_network_identifier: {
      profile_url: "https://linkedin.com/in/synthetic-ada",
    },
  },
  experience: {
    employment_details: {
      current: [
        { name: "Concurrent employer", title: "Advisor" },
        { name: input.company, title: "Principal Engineer" },
      ],
    },
  },
  email: "private-sentinel@example.test",
  contact_data: { phone: "+15555550123" },
};

function adapter(
  body: unknown,
  headers: Record<string, string> = { "x-credits-used": "0.030" },
) {
  const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json", ...headers },
    }),
  );
  return {
    fetchApi,
    lookup: createCrustCandidateImportLookup({
      apiKey: "synthetic-key",
      fetchApi,
    }),
  };
}

describe("bounded import name and company Search", () => {
  it("uses one fixed two-profile request and matches any current employment without exposing contacts", async () => {
    const { fetchApi, lookup } = adapter({
      profiles: [profile],
      total_count: 1,
      next_cursor: null,
    });
    const result = await lookup.lookupExactNameAndCompany(input);
    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, request] = fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.crustdata.com/person/search");
    expect(JSON.parse(String(request?.body))).toEqual({
      fields: sourcingProfessionalSearchProjectionV1.map((field) =>
        field === "professional_network.profile_picture_permalink"
          ? "basic_profile.profile_picture_permalink"
          : field,
      ),
      limit: 2,
      filters: {
        op: "and",
        conditions: [
          { field: "basic_profile.name", type: "=", value: input.fullName },
          {
            field: "experience.employment_details.current.company_name",
            type: "=",
            value: input.company,
          },
        ],
      },
      sorts: [{ field: "crustdata_person_id", order: "asc" }],
    });
    expect(result.receipt).toMatchObject({
      maximumCreditsMilli: 60,
      creditsUsedMilli: 30,
      requestCardinality: 2,
      usageOutcome: "known",
      providerDispatched: true,
    });
    expect(decideCandidateImportLookup(row, result.observation)).toMatchObject({
      outcome: "matched",
    });
    expect(JSON.stringify(result)).not.toMatch(
      /private-sentinel|15555550123|contact_data/,
    );
  });

  it.each([
    { profiles: [], total_count: 0, next_cursor: null, expected: "not_found" },
    {
      profiles: [
        profile,
        {
          ...profile,
          crustdata_person_id: 43,
          social_handles: {
            professional_network_identifier: {
              profile_url: "https://linkedin.com/in/synthetic-second-ada",
            },
          },
        },
      ],
      total_count: 2,
      next_cursor: null,
      expected: "ambiguous",
    },
    {
      profiles: [profile],
      total_count: 2,
      next_cursor: "private-cursor",
      expected: "ambiguous",
    },
    { profiles: [profile], expected: "ambiguous" },
  ])(
    "keeps bounded exhaustion and ambiguity distinct ($expected)",
    async ({ expected, ...body }) => {
      const { fetchApi, lookup } = adapter(body, {});
      const result = await lookup.lookupExactNameAndCompany(input);
      expect(decideCandidateImportLookup(row, result.observation).outcome).toBe(
        expected,
      );
      expect(result.receipt.usageOutcome).toBe("unknown");
      expect(fetchApi).toHaveBeenCalledOnce();
      expect(JSON.stringify(result)).not.toContain("private-cursor");
    },
  );

  it("refuses arbitrary filters, a URL or a larger ceiling before dispatch", async () => {
    const { fetchApi, lookup } = adapter({ profiles: [] });
    for (const invalid of [
      { ...input, limit: 3 },
      { ...input, maximumCreditsMilli: 61 },
      { ...input, url: "https://example.test" },
      { ...input, fullName: " Name " },
    ]) {
      const result = await lookup.lookupExactNameAndCompany(invalid as never);
      expect(result).toMatchObject({
        observation: { outcome: "failed" },
        receipt: { providerDispatched: false, usageOutcome: "not_dispatched" },
      });
    }
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("retains billing while rejecting over-cardinality or malformed professional rows", async () => {
    for (const profiles of [[profile, profile, profile], [{}]]) {
      const { fetchApi, lookup } = adapter(
        { profiles, total_count: profiles.length, next_cursor: null },
        { "x-credits-used": "0.090" },
      );
      const result = await lookup.lookupExactNameAndCompany(input);
      expect(result).toMatchObject({
        observation: { outcome: "failed" },
        receipt: {
          providerDispatched: true,
          creditsUsedMilli: 90,
          usageOutcome: "known",
        },
      });
      expect(fetchApi).toHaveBeenCalledOnce();
    }
  });

  it("preserves uncertain dispatch without a transport retry or fallback identity", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("private-network-detail"));
    const lookup = createCrustCandidateImportLookup({
      apiKey: "synthetic-key",
      fetchApi,
    });
    const result = await lookup.lookupExactNameAndCompany(input);
    expect(result).toMatchObject({
      observation: { outcome: "failed" },
      receipt: {
        providerDispatched: true,
        creditsUsedMilli: null,
        usageOutcome: "unknown",
      },
    });
    expect(fetchApi).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toContain("private-network-detail");
  });
  it("retains a provider throttle for the shared durable cooldown", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 429,
        headers: { "x-ratelimit-reset": "30", "x-ratelimit-remaining": "0" },
      }),
    );
    const lookup = createCrustCandidateImportLookup({
      apiKey: "synthetic-key",
      fetchApi,
      random: () => 0,
    });
    const result = await lookup.lookupExactNameAndCompany(input);
    expect(result.receipt).toMatchObject({
      providerDispatched: true,
      providerOutcome: "failed",
      retryAfterMs: 30000,
      rateRemaining: 0,
    });
    expect(fetchApi).toHaveBeenCalledOnce();
  });
});
