import { describe, expect, it, vi } from "vitest";

import { unavailableSourcingFindCompanies } from "@provena/application";

import { createSourcingChatFindCompanies } from "./sourcing-chat-find-companies";

vi.mock("server-only", () => ({}));

/**
 * PRO-299 (P0b). Company rows shaped like
 * `company-cohort-search.test.ts`'s own `company()` helper, but built by
 * hand here rather than imported, since this is the `find_companies` tool
 * adapter's own `toModelCompany` boundary, not the generic cohort
 * projection `company-cohort-search.test.ts` already covers.
 */
function pipeNamedRow() {
  return {
    basic_info: {
      name: "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
    },
    crustdata_company_id: 900_411,
    funding: { last_fundraise_date: "2026-01-15", last_round_type: "seed" },
    headcount: {
      growth_percent: { "1m": 8, "3m": 25, "6m": 60, "12m": 150 },
      total: 45,
    },
    revenue: { acquisition_status: "" },
  };
}

function cleanRow() {
  return {
    basic_info: { name: "Synthetic Clean Co" },
    crustdata_company_id: 900_412,
    funding: { last_fundraise_date: "2026-03-12", last_round_type: "series_a" },
    headcount: {
      growth_percent: { "1m": 12, "3m": 40, "6m": 90, "12m": 220 },
      total: 120,
    },
    revenue: { acquisition_status: null },
  };
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "x-credits-used": "0.06",
    },
    status: 200,
  });
}

const context = () =>
  Object.freeze({
    correlationId: "sourcing-chat-find-companies-test",
    deadline: new Date(Date.now() + 10_000),
  });

const request = Object.freeze({
  compiled: Object.freeze({
    filters: Object.freeze({ conditions: Object.freeze([]), op: "and" }),
    sorts: Object.freeze([
      Object.freeze({ field: "headcount.total", order: "desc" as const }),
    ]),
  }),
  limit: 15,
});

describe("workflows find_companies composition (PRO-299)", () => {
  it("does not construct an adapter or request without configuration", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const port = createSourcingChatFindCompanies({}, { fetchApi });

    expect(port).toBe(unavailableSourcingFindCompanies);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("drops a company row whose name fails the filter-value literal rule, counting it and keeping the clean row", async () => {
    const fetchApi = vi.fn(async () =>
      json({
        companies: [pipeNamedRow(), cleanRow()],
        total_count: 2,
      }),
    );
    const port = createSourcingChatFindCompanies(
      { crustDataApiKey: "synthetic-key" },
      { fetchApi: fetchApi as unknown as typeof fetch },
    );

    const outcome = await port.findCompanies(request, context());

    expect(fetchApi).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({
      companies: [{ companyId: 900_412, name: "Synthetic Clean Co" }],
      creditsUsedMilli: 60,
      droppedCount: 1,
      outcome: "accepted",
      totalCount: 2,
    });
    if (outcome.outcome === "accepted") {
      expect(outcome.companies).toHaveLength(1);
      expect(
        outcome.companies.some((company) => company.companyId === 900_411),
      ).toBe(false);
    }
  });

  it("drops a nameless row without counting it", async () => {
    const fetchApi = vi.fn(async () =>
      json({
        companies: [
          {
            ...cleanRow(),
            basic_info: { name: null },
            crustdata_company_id: 900_413,
          },
          cleanRow(),
        ],
        total_count: 2,
      }),
    );
    const port = createSourcingChatFindCompanies(
      { crustDataApiKey: "synthetic-key" },
      { fetchApi: fetchApi as unknown as typeof fetch },
    );

    const outcome = await port.findCompanies(request, context());

    expect(outcome).toMatchObject({
      companies: [{ companyId: 900_412 }],
      droppedCount: 0,
      outcome: "accepted",
    });
  });
});
