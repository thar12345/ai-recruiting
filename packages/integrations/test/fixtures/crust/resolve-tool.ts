/**
 * F8 (PRO-258). Synthetic `/company/identify` and `/person/search/autocomplete`
 * responses shaped exactly like real ones -- confirmed 2026-09-19 by one
 * owner-authorized, bounded, free probe (`crustdata_credits_check_v2`,
 * `crustdata_company_identify_v2` for three names, `crustdata_autocomplete_person_v2`
 * for seven fields, `crustdata_autocomplete_company_v2` for two; credits
 * unchanged 103.84 -> 103.84). All names, company ids and URLs below are
 * invented; this is not a captured provider response and no real person's
 * or company's data crosses into this repository.
 *
 * The probe corrected two assumptions carried in from the deleted lane and
 * the plan's own wording:
 *
 *   * `/company/identify` answers a **bare JSON array**, one entry per input
 *     name in request order (`{matched_on, match_type, matches}`), never an
 *     object envelope with a top-level key. The provider never reports an
 *     explicit "no match": a nonsense query still returned twenty-five fuzzy
 *     candidates, the best at `confidence_score` 0.6, against Ramp and
 *     Robinhood's exact matches at 1.0 -- "no match" is this adapter's own
 *     0.8 confidence floor, not a provider signal. A real fifty-match
 *     response also carried one match with `basic_info.name: null`; a
 *     nameless match can never ground a company, so it is dropped during
 *     projection regardless of its confidence score rather than failing the
 *     whole response.
 *   * `/person/search/autocomplete` and `/company/search/autocomplete` were
 *     read through the vendor's MCP wrapper as answering a **bare JSON array
 *     of strings**. A later direct HTTP call against the raw API
 *     (2026-09-21, free, `x-credits-used: 0`) showed the wrapper reshapes
 *     that response: the real wire shape is the envelope
 *     `{ suggestions: [{ value: string }, ...] }`. `funding.investors` on
 *     the company endpoint answered empty for both a real query and an
 *     empty one; that field may be unindexed on this account.
 */

export const syntheticCompanyIdentifyResponse = Object.freeze([
  Object.freeze({
    matched_on: "Synthetic Fintech Co",
    match_type: "name",
    matches: Object.freeze([
      Object.freeze({
        confidence_score: 1,
        company_data: Object.freeze({
          crustdata_company_id: 900_101,
          basic_info: Object.freeze({
            name: "Synthetic Fintech Co",
            crustdata_company_id: 900_101,
            primary_domain: "syntheticfintech.example",
            industries: Object.freeze(["Financial Services"]),
          }),
        }),
      }),
      Object.freeze({
        confidence_score: 0.62,
        company_data: Object.freeze({
          crustdata_company_id: 900_202,
          basic_info: Object.freeze({
            name: "Synthetic Fintech Holdings",
            crustdata_company_id: 900_202,
            primary_domain: null,
            industries: Object.freeze(["Financial Services"]),
          }),
        }),
      }),
    ]),
  }),
  Object.freeze({
    matched_on: "Synthetic Robotics Inc",
    match_type: "name",
    matches: Object.freeze([
      Object.freeze({
        confidence_score: 1,
        company_data: Object.freeze({
          crustdata_company_id: 900_303,
          basic_info: Object.freeze({
            name: "Synthetic Robotics Inc",
            crustdata_company_id: 900_303,
            primary_domain: "syntheticrobotics.example",
            industries: Object.freeze(["Robotics"]),
          }),
        }),
      }),
    ]),
  }),
  Object.freeze({
    matched_on: "Zzz Unresolvable Synthetic Name",
    match_type: "name",
    matches: Object.freeze([
      Object.freeze({
        confidence_score: 0.6,
        company_data: Object.freeze({
          crustdata_company_id: 900_404,
          basic_info: Object.freeze({
            name: "Synthetic Unrelated Motors",
            crustdata_company_id: 900_404,
            primary_domain: "syntheticmotors.example",
            industries: Object.freeze(["Motor Vehicle Manufacturing"]),
          }),
        }),
      }),
    ]),
  }),
]);

/**
 * One query whose matches carry a null and an entirely absent
 * `basic_info.name`, mirroring the real fifty-match response that had a
 * single null-named match among forty-nine well-formed ones. Both must be
 * dropped during projection -- regardless of confidence, since a nameless
 * match can never ground a company -- without failing the rest of the
 * response.
 */
export const syntheticCompanyIdentifyResponseWithNamelessMatch = Object.freeze([
  Object.freeze({
    matched_on: "Synthetic Nameless Co",
    match_type: "name",
    matches: Object.freeze([
      Object.freeze({
        confidence_score: 1,
        company_data: Object.freeze({
          crustdata_company_id: 900_501,
          basic_info: Object.freeze({
            name: null,
            crustdata_company_id: 900_501,
            primary_domain: "syntheticnamelessone.example",
            industries: Object.freeze(["Software"]),
          }),
        }),
      }),
      Object.freeze({
        confidence_score: 0.95,
        company_data: Object.freeze({
          crustdata_company_id: 900_502,
          basic_info: Object.freeze({
            crustdata_company_id: 900_502,
            primary_domain: "syntheticnamelesstwo.example",
            industries: Object.freeze(["Software"]),
          }),
        }),
      }),
      Object.freeze({
        confidence_score: 0.9,
        company_data: Object.freeze({
          crustdata_company_id: 900_503,
          basic_info: Object.freeze({
            name: "Synthetic Nameless Survivor",
            crustdata_company_id: 900_503,
            primary_domain: "syntheticsurvivor.example",
            industries: Object.freeze(["Software"]),
          }),
        }),
      }),
    ]),
  }),
]);

export const syntheticTitleAutocompleteResponse = Object.freeze([
  "Head of Engineering",
  "Head of Engineering Operations",
  "Head of Engineering Services",
]);

export const syntheticIndustryAutocompleteResponse = Object.freeze([
  "Financial Services",
  "Fine Art",
]);

export const syntheticCityAutocompleteResponse = Object.freeze([
  "San Francisco",
  "San Francisco de Macorís",
]);

export const syntheticRegionAutocompleteResponse = Object.freeze([
  "California",
  "Baja California",
]);

export const syntheticCountryAutocompleteResponse = Object.freeze([
  "United States",
  "United Kingdom",
]);

export const syntheticSchoolAutocompleteResponse = Object.freeze([
  "Example State University",
  "Example State University Graduate School of Business",
]);

export const syntheticSkillAutocompleteResponse = Object.freeze([
  "Machine Learning",
  "Machine Learning Engineering",
]);

/** The empty answer this account's `funding.investors` field actually gave. */
export const syntheticInvestorAutocompleteResponse = Object.freeze([]);
