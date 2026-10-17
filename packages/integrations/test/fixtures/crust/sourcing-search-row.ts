/**
 * One synthetic `/person/search` row shaped exactly like a real one -- key
 * names and date format confirmed 2026-09-19 by one owner-authorized,
 * bounded probe (`crustdata_people_search_db_v2`, limit 1, ~0.03 credit).
 * All names, company
 * ids and URLs below are invented; this is not a captured provider response
 * and no real person's data crosses into this repository.
 *
 * The probe corrected two things F6's original reading of this shape had
 * guessed wrong: an employment entry's company name is keyed `name`, not
 * `employer_name`, and `start_date`/`end_date` are ISO datetimes Crustdata
 * reports at month granularity (always the first calendar day of the
 * month) -- never a bare `YYYY-MM` string. A school entry carries only a
 * bare `start_year`/`end_year` integer, with no full date at all. The degree
 * key is additionally established by official Search response examples; it
 * was present in this synthetic fixture before PRO-269. The profile photo key
 * was observed under `basic_profile` on 2026-10-05 (one bounded Search probe,
 * 0.03 credit; the response had no `professional_network` object), so the
 * synthetic photo URL sits there too. Each employment entry's
 * `company_website` was observed in one bounded Search probe for PRO-459 as a
 * scheme-prefixed URL, with or without `www.` (`http://www.…`, `https://…`).
 * `packages/application/src/sourcing-run-normalizer.ts` reads exactly this
 * shape (`profileJson.schemaVersion: 4` since S1, PRO-300).
 */
export const syntheticSourcingSearchRow = Object.freeze({
  basic_profile: Object.freeze({
    current_title: "Staff Engineer",
    headline: "Staff Engineer @ Initech Labs",
    location: "Austin, TX",
    name: "Synthetic Example Person",
    profile_picture_permalink: "https://cdn.example.com/fixtures/synthetic.jpg",
  }),
  crustdata_person_id: "crust-synthetic-sourcing-1",
  education: Object.freeze({
    schools: Object.freeze([
      Object.freeze({
        degree: "Bachelor of Science",
        end_year: 2016,
        school: "Example State University",
        start_year: 2012,
      }),
    ]),
  }),
  experience: Object.freeze({
    employment_details: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          company_headcount_latest: 5200,
          company_website: "http://www.initech.example",
          crustdata_company_id: 9_001_001,
          end_date: null,
          name: "Initech Labs",
          seniority_level: "Senior",
          start_date: "2021-03-01T00:00:00",
          title: "Staff Engineer",
          years_at_company_raw: 3,
        }),
      ]),
      past: Object.freeze([
        Object.freeze({
          company_headcount_latest: 800,
          company_website: "https://exampleprior.example",
          crustdata_company_id: 9_001_002,
          end_date: "2021-02-01T00:00:00",
          name: "Example Prior Co",
          seniority_level: "Senior",
          start_date: "2018-06-01T00:00:00",
          title: "Senior Engineer",
          years_at_company_raw: 2,
        }),
        Object.freeze({
          company_headcount_latest: 800,
          company_website: "https://exampleprior.example",
          crustdata_company_id: 9_001_002,
          end_date: "2018-06-01T00:00:00",
          name: "Example Prior Co",
          seniority_level: "Entry Level",
          start_date: "2016-07-01T00:00:00",
          title: "Software Engineer",
          years_at_company_raw: 1,
        }),
      ]),
    }),
  }),
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({
      profile_url: "https://www.linkedin.com/in/synthetic-sourcing-person",
    }),
  }),
});
