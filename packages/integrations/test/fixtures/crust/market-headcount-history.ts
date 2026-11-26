/**
 * Synthetic `/company/enrich` answer for one id with `fields: ["headcount"]`,
 * shaped after the owner-authorised manual probe of 2026-11-22
 * (`x-api-version: 2025-11-01`, one id, 2.0 credits): a JSON array with one entry
 * `{matched_on, match_type, matches: [{confidence_score, company_data: {basic_info,
 * crustdata_company_id, headcount: {timeseries: [{date, employee_count}]}}}]}`,
 * `matched_on` a string, and 241 weekly points from 2021-07-26. Every name, id and
 * count below is invented: this is not a captured provider answer, and no value of
 * the probe's report is reproduced.
 */

const weeklyPointCount = 241;
const firstWeek = Date.UTC(2021, 6, 26);
const weekMilliseconds = 7 * 24 * 60 * 60 * 1_000;

export function syntheticMarketHeadcountTimeseries() {
  return Array.from({ length: weeklyPointCount }, (_unused, index) => ({
    date: new Date(firstWeek + index * weekMilliseconds)
      .toISOString()
      .slice(0, 10),
    employee_count: 40 + index,
  }));
}

export function syntheticMarketHeadcountHistoryResponse(
  crustCompanyId = 900_101,
) {
  return [
    {
      matched_on: String(crustCompanyId),
      match_type: "crustdata_company_id",
      matches: [
        {
          confidence_score: 1,
          company_data: {
            basic_info: { name: "Synthetic Fintech Co" },
            crustdata_company_id: crustCompanyId,
            headcount: { timeseries: syntheticMarketHeadcountTimeseries() },
          },
        },
      ],
    },
  ];
}

/** A match that carries no `headcount` timeseries at all. */
export function syntheticMarketHeadcountEmptyMatchResponse(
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
