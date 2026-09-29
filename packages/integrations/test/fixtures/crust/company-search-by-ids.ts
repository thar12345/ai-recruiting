/**
 * Synthetic `/company/search` by-id response shaped after the Step 0 probe
 * (owner-authorized, 2026-09-26, via the vendor's MCP wrapper,
 * `x-api-version 2025-11-01`, two real companies, 4.0 credits total for the
 * paired `/company/enrich` call this file's sibling fixture covers). All
 * values below -- ids, names, dates, figures -- are invented; no payload from
 * the probe is reproduced here.
 */
export function syntheticCompanySearchByIdsResponse() {
  return {
    companies: [
      {
        basic_info: { name: "Synthetic Anrok", year_founded: 2019 },
        crustdata_company_id: 900101,
        funding: {
          last_fundraise_date: "2024-06-01",
          last_round_type: "series_c",
          total_investment_usd: 90_000_000,
        },
        headcount: { growth_percent: { "12m": 42.5 }, total: 180 },
        revenue: { acquisition_status: "" },
      },
      {
        basic_info: { name: "Synthetic Daloopa", year_founded: 2018 },
        crustdata_company_id: 900102,
        funding: {
          last_fundraise_date: "2023-11-01",
          last_round_type: "series_b",
          total_investment_usd: 55_000_000,
        },
        headcount: { growth_percent: { "12m": 28.3 }, total: 543 },
        revenue: {
          acquisition_status: "",
          public_markets: { ipo_date: null },
        },
      },
    ],
  };
}
