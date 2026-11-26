/**
 * Synthetic `/company/enrich` response shaped after the Step 0 probe
 * (owner-authorized, 2026-09-26, via the vendor's MCP wrapper,
 * `x-api-version 2025-11-01`, `crustdata_company_ids: [<Anrok id>, <Daloopa
 * id>]`, `fields: ["headcount", "funding"]`, 4.0 credits total i.e. 2 credits
 * per company). The probe confirmed the envelope is a JSON array, one entry
 * per requested id (`{matched_on, match_type, matches: [{company_data:
 * {basic_info, crustdata_company_id, funding, headcount}}]}`),
 * `headcount.timeseries` as `{date, employee_count}` weekly points (Anrok:
 * 242 points 2021-09-27 -> 2026-09-08, 9 -> 180; Daloopa: 224 points
 * 2022-05-30 -> 2026-09-05, 185 -> 543), and `funding.milestones` as
 * `{round_type, is_fund, date, funding_date, amount_usd, investors,
 * lead_investors, investors_detailed}` (Anrok: 4 rounds back to a
 * 2021-06-14 seed; Daloopa: 6 rounds back to a 2019-01-01 seed with a null
 * `amount_usd`). This fixture reproduces that *shape* with a short, hand-built
 * Anrok-like history (not the full 242-point series) and entirely invented
 * dates/counts -- no payload from the probe is reproduced here.
 *
 * The raw HTTP answer types `matched_on` as a string: Crustdata's public
 * 2025-11-01 reference (docs.crustdata.com/company-docs/enrichment/reference)
 * shows the quoted `"628895"` for `crustdata_company_ids` input. The first
 * entry below uses that documented form; the second keeps a numeric
 * `matched_on`, which the parser also reads. This is the documentation's
 * shape, not something the Step 0 probe observed on the wire.
 */
export function syntheticCompanyEnrichResponse() {
  return [
    {
      matched_on: "900101",
      match_type: "crustdata_company_id",
      matches: [
        {
          company_data: {
            basic_info: { name: "Synthetic Anrok" },
            crustdata_company_id: 900101,
            funding: {
              milestones: [
                {
                  amount_usd: 2_000_000,
                  date: "2021-06-14",
                  funding_date: "2021-06-14",
                  investors: "Synthetic Ventures",
                  investors_detailed: [],
                  is_fund: false,
                  lead_investors: "Synthetic Ventures",
                  round_type: "seed",
                },
                {
                  amount_usd: 90_000_000,
                  date: "2024-06-01",
                  funding_date: "2024-06-01",
                  investors: "Synthetic Growth Partners",
                  investors_detailed: [],
                  is_fund: false,
                  lead_investors: "Synthetic Growth Partners",
                  round_type: "series_c",
                },
                {
                  amount_usd: 500_000,
                  date: "2022-01-01",
                  funding_date: "2022-01-01",
                  investors: "Synthetic Fund I",
                  investors_detailed: [],
                  is_fund: true,
                  lead_investors: "Synthetic Fund I",
                  round_type: "series_unknown",
                },
              ],
            },
            headcount: {
              timeseries: [
                { date: "2021-09-27", employee_count: 9 },
                { date: "2023-01-02", employee_count: 60 },
                { date: "2026-09-08", employee_count: 180 },
              ],
            },
          },
        },
      ],
    },
    {
      matched_on: 900102,
      match_type: "crustdata_company_id",
      matches: [
        {
          company_data: {
            basic_info: { name: "Synthetic Daloopa" },
            crustdata_company_id: 900102,
            funding: {
              milestones: [
                {
                  amount_usd: null,
                  date: "2019-01-01",
                  funding_date: "2019-01-01",
                  investors: "Synthetic Angels",
                  investors_detailed: [],
                  is_fund: false,
                  lead_investors: "Synthetic Angels",
                  round_type: "seed",
                },
              ],
            },
            headcount: {
              timeseries: [
                { date: "2022-05-30", employee_count: 185 },
                { date: "2026-09-05", employee_count: 543 },
              ],
            },
          },
        },
      ],
    },
  ];
}

/** The same shape for a company id the account has never observed: an empty
 * `matches` array, not an absent entry (the probe's own envelope contract). */
export function syntheticCompanyEnrichNotFoundResponse(
  providerCompanyId: number,
) {
  return [
    {
      matched_on: String(providerCompanyId),
      match_type: "crustdata_company_id",
      matches: [],
    },
  ];
}
