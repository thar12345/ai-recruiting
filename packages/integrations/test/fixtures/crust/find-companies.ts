/**
 * F11 (PRO-261). Synthetic `POST /company/search` envelopes shaped exactly
 * like the responses one owner-authorized, bounded probe returned on
 * 2026-09-19, via the Crustdata MCP tool `crustdata_company_search_db_v2`
 * (limit 1 each, 3 calls, 0.09 credits total, balance 103.81 -> ~103.72). All
 * names, ids, counts and dates below are invented; this is not a captured
 * provider response and no real company's data crosses into this repository.
 *
 * The probe's caveat: it was observed through the vendor's MCP wrapper,
 * which validates field paths locally, not by this repository's adapter
 * calling `POST /company/search` directly.
 *
 * Findings this fixture encodes:
 *
 *   * `funding.last_fundraise_date` with `=>` and an ISO date works as a
 *     filter (combined with a `headcount.total` range inside one `and`):
 *     `total_count` 4753.
 *   * A `headcount.growth_percent.12m desc` + `crustdata_company_id asc`
 *     sort was accepted and visibly applied (top row growth 12m = 5400%) --
 *     not used by this fixture's own response rows, which are sorted by
 *     `headcount.total desc` instead, the tool's one fixed default sort.
 *   * `funding.last_round_type` with `in` works: `total_count` 5690,
 *     returned row `last_round_type: "series_a"` (lowercase snake token
 *     vocabulary; only `series_a` observed).
 *   * `funding.investors` with `in` works: `total_count` 626, returned row's
 *     `funding.investors` array contained the queried investor name.
 *   * A non-acquired company's `revenue.acquisition_status` came back as an
 *     **empty string**, not `null` or absent. `company-cohort-search.ts`'s
 *     `token()` already maps an empty string to `null` (the same rule it
 *     applies to every other token field), so this fixture is also this
 *     ticket's regression proof that the existing projection tolerates it
 *     without failing the whole response.
 */

export const syntheticFindCompaniesResponse = Object.freeze({
  companies: Object.freeze([
    Object.freeze({
      basic_info: Object.freeze({ name: "Synthetic Fast Co" }),
      crustdata_company_id: 900_202,
      funding: Object.freeze({
        last_fundraise_date: "2026-03-12",
        last_round_type: "series_a",
      }),
      headcount: Object.freeze({
        growth_percent: Object.freeze({
          "1m": 12,
          "3m": 40,
          "6m": 90,
          "12m": 220,
        }),
        total: 120,
      }),
      // A non-acquired company's acquisition_status is an empty string, not
      // null or absent -- the shape this fixture exists to pin.
      revenue: Object.freeze({ acquisition_status: "" }),
    }),
    Object.freeze({
      basic_info: Object.freeze({ name: "Synthetic Steady Co" }),
      crustdata_company_id: 900_203,
      funding: Object.freeze({
        last_fundraise_date: "2025-11-01",
        last_round_type: "series_b",
      }),
      headcount: Object.freeze({
        growth_percent: Object.freeze({
          "1m": 1,
          "3m": 3,
          "6m": 6,
          "12m": 15,
        }),
        total: 480,
      }),
      revenue: Object.freeze({ acquisition_status: "acquired" }),
    }),
  ]),
  next_cursor: null,
  total_count: 4_753,
});

/**
 * PRO-299 (P0b). A third row whose `basic_info.name` fails the filter-value
 * literal rule (shaped after the real 2026-09-25 production case, Crustdata
 * company 1257933), alongside the same two clean rows above. This generic
 * Company Search projection has no opinion about the literal rule -- see
 * `company-cohort-search.test.ts`'s own regression proof that it keeps this
 * row -- the drop belongs to `apps/workflows/src/lib/sourcing-chat-find-companies.ts`'s
 * `toModelCompany` alone.
 */
export const syntheticFindCompaniesResponseWithPipeNamedRow = Object.freeze({
  companies: Object.freeze([
    ...syntheticFindCompaniesResponse.companies,
    Object.freeze({
      basic_info: Object.freeze({
        name: "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
      }),
      crustdata_company_id: 900_411,
      funding: Object.freeze({
        last_fundraise_date: "2026-01-15",
        last_round_type: "seed",
      }),
      headcount: Object.freeze({
        growth_percent: Object.freeze({
          "1m": 8,
          "3m": 25,
          "6m": 60,
          "12m": 150,
        }),
        total: 45,
      }),
      revenue: Object.freeze({ acquisition_status: "" }),
    }),
  ]),
  next_cursor: null,
  total_count: 4_753,
});

export const syntheticFindCompaniesInvestorFilteredResponse = Object.freeze({
  companies: Object.freeze([
    Object.freeze({
      basic_info: Object.freeze({ name: "Synthetic Sequoia Portfolio Co" }),
      crustdata_company_id: 900_204,
      funding: Object.freeze({
        last_fundraise_date: "2026-02-01",
        last_round_type: "series_a",
        investors: Object.freeze(["Sequoia Capital"]),
      }),
      headcount: Object.freeze({
        growth_percent: Object.freeze({
          "1m": 5,
          "3m": 20,
          "6m": 45,
          "12m": 130,
        }),
        total: 90,
      }),
      revenue: Object.freeze({ acquisition_status: "" }),
    }),
  ]),
  next_cursor: null,
  total_count: 626,
});
