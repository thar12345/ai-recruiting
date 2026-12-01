/**
 * Synthetic `/company/enrich` answers for one id with `fields: ["headcount", "funding", "hiring"]`. What is
 * proven and what is assumed is stated for each field, because the adapter stores only what the repository
 * has seen:
 *
 * - The envelope, a JSON array with one entry `{matched_on, match_type, matches: [{company_data}]}`, an
 *   empty `matches` for an id Crustdata does not know, and `matched_on` a string, is proven by the Step 0
 *   probe (2026-09-26) and the manual probe of 2026-11-22 (`x-api-version: 2025-11-01`).
 * - `funding.milestones[]` with `{round_type, is_fund, date, funding_date, amount_usd, investors,
 *   lead_investors, investors_detailed}` is probe-proven as to its field names. `lead_investors` as a string
 *   comes from the fixture of the earlier ticket, and the only `investors_detailed[].type` value the
 *   repository has seen is `person`; the firm type below is synthetic and injected by the tests, never
 *   shipped.
 * - `headcount.by_function_timeseries` is NOT proven. The object keyed by team name, with `{date,
 *   employee_count}` points, is the assumed shape; the first real call settles it.
 * - `hiring.open_jobs_timeseries` as `{date, open_jobs}` is synthetic (it appears only in an earlier
 *   ticket's synthetic fixture), not seen on the wire.
 * - `news` and `people` are not requested. The sections below hold `PRIVATE_*` sentinels so a test proves
 *   they never reach a result.
 *
 * Every name, id, date and count is invented: nothing here is a captured provider answer.
 */

export const privateSentinels = Object.freeze({
  investorPerson: "PRIVATE_INVESTOR_PERSON",
  newsHeadline: "PRIVATE_NEWS_HEADLINE",
  peopleName: "PRIVATE_PEOPLE_NAME",
});

export const syntheticFirmInvestorType = "synthetic_firm";

export function syntheticMarketCompanyEnrichmentFull(crustCompanyId = 900_101) {
  return [
    {
      matched_on: String(crustCompanyId),
      match_type: "crustdata_company_id",
      matches: [
        {
          company_data: {
            basic_info: { name: "Synthetic Fintech Co" },
            crustdata_company_id: crustCompanyId,
            funding: {
              milestones: [
                {
                  amount_usd: 2_000_000,
                  date: "2021-06-14",
                  funding_date: "2021-06-14",
                  investors: "Synthetic Ventures",
                  investors_detailed: [
                    {
                      name: "Synthetic Ventures",
                      type: syntheticFirmInvestorType,
                    },
                  ],
                  is_fund: false,
                  lead_investors: "Synthetic Ventures",
                  round_type: "seed",
                },
                {
                  amount_usd: 90_000_000,
                  date: "2024-06-01",
                  funding_date: "2024-06-01",
                  investors: [
                    "Synthetic Growth Partners",
                    privateSentinels.investorPerson,
                  ],
                  investors_detailed: [
                    {
                      name: "Synthetic Growth Partners",
                      type: syntheticFirmInvestorType,
                    },
                    { name: privateSentinels.investorPerson, type: "person" },
                  ],
                  is_fund: false,
                  lead_investors: [
                    "Synthetic Growth Partners",
                    privateSentinels.investorPerson,
                  ],
                  round_type: "Series C",
                },
                {
                  amount_usd: null,
                  date: "2022-03-01",
                  funding_date: null,
                  investors_detailed: [],
                  is_fund: false,
                  round_type: "series_a",
                },
                {
                  amount_usd: 500_000,
                  date: "2022-01-01",
                  funding_date: "2022-01-01",
                  investors_detailed: [],
                  is_fund: true,
                  lead_investors: "Synthetic Fund I",
                  round_type: "series_unknown",
                },
                { amount_usd: 1, date: "no day", round_type: "seed" },
              ],
            },
            headcount: {
              by_function_timeseries: {
                "Customer Success and Support": [
                  { date: "2026-09-07", employee_count: 8 },
                  { date: "2026-09-28", employee_count: 9 },
                ],
                Engineering: [
                  { date: "2026-09-07", employee_count: 40 },
                  { date: "not a day", employee_count: 41 },
                  { date: "2026-09-28", employee_count: -1 },
                ],
                "Synthetic Pottery": [
                  { date: "2026-10-05", employee_count: 2 },
                ],
              },
              timeseries: [{ date: "2026-09-08", employee_count: 180 }],
            },
            hiring: {
              open_jobs_timeseries: [
                { date: "2026-09-01T00:00:00Z", open_jobs: 11 },
                { date: "2026-10-01", open_jobs: 14 },
                { date: "2026-10-02", open_jobs: "many" },
              ],
              recent_openings: [{ title: privateSentinels.peopleName }],
            },
            news: [{ headline: privateSentinels.newsHeadline }],
            people: {
              decision_makers: [{ name: privateSentinels.peopleName }],
            },
          },
        },
      ],
    },
  ];
}

/** Funding only; the by-function series is an array, a shape that is not read. */
export function syntheticMarketCompanyEnrichmentPartial(
  crustCompanyId = 900_101,
) {
  return [
    {
      matched_on: String(crustCompanyId),
      match_type: "crustdata_company_id",
      matches: [
        {
          company_data: {
            crustdata_company_id: crustCompanyId,
            funding: { milestones: [] },
            headcount: {
              by_function_timeseries: [
                { date: "2026-09-07", employee_count: 8 },
              ],
            },
          },
        },
      ],
    },
  ];
}

/** An id Crustdata does not know: an empty `matches`. */
export function syntheticMarketCompanyEnrichmentNotFound(
  crustCompanyId = 900_101,
) {
  return [
    {
      matched_on: String(crustCompanyId),
      match_type: "crustdata_company_id",
      matches: [],
    },
  ];
}

/** Wrong `matched_on`, so the answer is not for the id asked about. */
export function syntheticMarketCompanyEnrichmentWrongId() {
  return syntheticMarketCompanyEnrichmentFull(900_999);
}

/** A body that is not an array. */
export const syntheticMarketCompanyEnrichmentNotAnArray = Object.freeze({
  matches: [],
});
