/**
 * F9 (PRO-259). Synthetic `/person/search` envelopes shaped exactly like the
 * two real responses one owner-authorized, bounded probe returned on
 * 2026-09-19, via the Crustdata MCP tool `crustdata_people_search_db_v2`
 * (limit 1): one impossible filter set (free, zero results) and one ordinary
 * search (~0.03 credit; account credits 103.84 before, 103.81 after). All
 * names, ids, counts and messages below are invented; this is not a captured
 * provider response and no real person's or company's data crosses into this
 * repository.
 *
 * The probe corrected the plan's assumption that `remarks` is an array of
 * plain strings. Both observed shapes:
 *
 *   * A zero-result response carries `remarks`, an array of objects with a
 *     bounded-open `code` (`condition_eliminates_all` observed; the vendor
 *     tool description also documents `no_single_culprit`, not observed --
 *     `code` is therefore read as an open string, never a closed enum),
 *     optional `path` indexing the compiled filter tree (e.g.
 *     `filters.conditions[2]`), a human `message`, and an optional
 *     `matches_without` count and `hint`.
 *   * A non-empty response carries `remarks: []`.
 *   * `total_count_relation` was `null` in both responses, so it stays a
 *     nullable, optional, bounded string rather than a closed enum.
 *
 * The shape was observed through the vendor's own MCP wrapper (which adds its
 * own `credits` object this repository never reads), not by this adapter
 * calling `POST /person/search` directly, so
 * `packages/integrations/src/crust/professional-search-contract.ts` tolerates
 * a response with no `remarks` at all and drops an individual malformed or
 * oversized remark rather than failing an otherwise-valid response.
 *
 * The profile photo key was observed under `basic_profile` on 2026-10-05 (one
 * bounded Search probe, 0.03 credit; the response had no `professional_network`
 * object), so the synthetic envelope carries it there, null.
 */

export const syntheticPreviewPeopleZeroResultResponse = Object.freeze({
  next_cursor: null,
  profiles: Object.freeze([]),
  remarks: Object.freeze([
    Object.freeze({
      code: "condition_eliminates_all",
      hint: "Exact match needs the stored name. Use (.) for word matching, or resolve the company with POST /company/identify and filter by its company id.",
      matches_without: 479_428,
      message:
        "current_company_name = 'Synthetic Fintech Co' removes every result (479,428 match without it).",
      path: "filters.conditions[2]",
    }),
  ]),
  total_count: 0,
  total_count_relation: null,
});

export const syntheticPreviewPeopleMatchedResponse = Object.freeze({
  next_cursor: "synthetic-opaque-cursor-1",
  profiles: Object.freeze([
    Object.freeze({
      basic_profile: Object.freeze({
        current_title: "Founding Account Executive",
        headline: "Founding AE @ Synthetic Fintech Co",
        location: "New York, NY",
        name: "Synthetic Sample Person",
        profile_picture_permalink: null,
      }),
      crustdata_person_id: "crust-synthetic-preview-1",
      education: Object.freeze({ schools: Object.freeze([]) }),
      experience: Object.freeze({
        employment_details: Object.freeze({
          current: Object.freeze([
            Object.freeze({
              crustdata_company_id: 900_101,
              name: "Synthetic Fintech Co",
              start_date: "2024-02-01T00:00:00Z",
              title: "Founding Account Executive",
            }),
          ]),
          past: Object.freeze([]),
        }),
      }),
      social_handles: Object.freeze({
        professional_network_identifier: Object.freeze({
          profile_url: "https://www.linkedin.com/in/synthetic-sample-person",
        }),
      }),
    }),
  ]),
  remarks: Object.freeze([]),
  total_count: 1_240,
  total_count_relation: null,
});
