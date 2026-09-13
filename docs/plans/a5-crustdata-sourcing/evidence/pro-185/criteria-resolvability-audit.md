# Criteria resolvability audit (PRO-185, 2026-09-12)

This note audits why only 1 of 13 scoreable criteria on String AI Strategy v3 `eb767fee-…`
resolved on Search under classifier `strategy-criterion-evidence-v2`, as found in the
[Phase 2 acceptance run](../pro-182/phase-2-string-ai-acceptance.md). The criteria text was
read from the main checkout's local database in a read-only transaction. It holds no
personal data.

## Rules the audit applies

A criterion resolves on Search when none of its classified evidence kinds is `prose`.
Keywords match whole normalized tokens. A criterion that names no keyword is filed as
`prose`, and so is one containing any prose keyword. The evidence a Search snapshot (profile
schema 2) can settle is:

- location: raw, city, region and country
- per-employment title, `basic_profile.normalized_title`, `seniority_level` and
  `function_category`
- employment dates, `years_at_company_raw`, and derived current-role and company tenure
- company headcount and headcount range, and company status
- industries

Summaries, skills and role descriptions are not returned by Search.

## Strategy `eb767fee-…` criteria

| Criterion key                          | Effect   | v2 kinds                | Verdict            | Reason                                                                                                                                                              |
| -------------------------------------- | -------- | ----------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `production_end_to_end_ownership`      | positive | prose                   | Correct            | Owning software from investigation through operations is stated only in descriptions.                                                                               |
| `backend_infrastructure_depth`         | positive | prose                   | Correct            | Depth of backend work needs descriptions; a backend title suggests it but does not establish it.                                                                    |
| `hands_on_ic_judgment`                 | positive | prose, title            | Correct            | IC status is visible in titles and seniority, but judgment and independence need prose. The criterion combines two facts.                                           |
| `senior_scope_and_collaboration`       | positive | prose, seniority, title | Correct            | The criterion itself rejects title and years-of-experience proxies.                                                                                                 |
| `reliable_systems_operations`          | positive | prose                   | Correct            | Queues, retries and failure handling appear only in descriptions.                                                                                                   |
| `web_data_collection_experience`       | positive | prose (no keyword)      | Correct            | No structured field names crawling, browser automation or extraction.                                                                                               |
| `adjacent_data_platform_background`    | positive | prose, title            | Correct            | An employer's product domain (developer tools, data infrastructure) is coarser than any industry label. `title` comes from "developer tools" and has no effect.     |
| `applied_ai_systems`                   | positive | prose                   | Correct            | Built, measured and handled model errors is prose.                                                                                                                  |
| `broad_small_team_ownership`           | positive | company_size, prose     | Correct            | Headcount settles the small-team setting, but broad responsibility is prose. The criterion combines two facts.                                                      |
| `frontend_without_backend`             | penalty  | prose (no keyword)      | Correct as written | "Meaningful backend engineering experience" is prose. The title form in the phrasing list resolves.                                                                 |
| `research_without_production_delivery` | penalty  | prose                   | Correct            | Shipping and maintaining production systems is prose.                                                                                                               |
| `system_administration_only`           | penalty  | prose                   | Correct            | "Rather than building software" is prose.                                                                                                                           |
| `nyc_office_participation`             | positive | location                | Correct by rule    | "City" matches location. The criterion actually asks about an office cadence to discuss, so only its NYC boundary is evidence. State the boundary directly instead. |

The classifier made no error on this Strategy. Its 1/13 comes from the criteria themselves:
eleven are prose facts, and two combine a structured fact with prose. The fix for this
Strategy is the phrasing below, which the next Strategy prompt row must produce.

## Classifier gaps fixed in `strategy-criterion-evidence-v3`

Probing well-formed structured phrasings showed four gaps. Under v2 each was filed as `prose`
although a snapshot v2 field settles it. Migration `20260912173300` adds v3 as keyword
additions only (no new kind, no removed keyword), mirrored exactly in
`private.classify_strategy_criterion_evidence_v3`. New Runs pin v3; Runs already pinned to v1
or v2 keep their pins. Every String AI criterion above classifies identically under v2 and
v3. Scorer prompts v4 and v5 read v3 pins unchanged, because the kinds are the same.

| Kind             | Added keywords                                                                                                                        | Snapshot evidence that settles it                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `company_status` | `company status`, `employer status`, `operating status`                                                                               | employment `company_status`                                                                     |
| `tenure`         | `months in`, `years in`, `years experience`, `years of experience as`, `years of professional experience`, `years of work experience` | employment start and end dates, `years_at_company_raw`, derived current-role and company tenure |
| `title`          | `engineering function`, `function category`, `functional area`, `job function`, `job functions`                                       | employment `function_category`, which scorer prompt v3 and later read with titles and seniority |

Bare `years of experience` is deliberately not a keyword. It would add a tenure kind to
`senior_scope_and_collaboration`, whose text rejects that proxy.

## Known gap not fixed

v3 only adds keywords, so a structured phrasing that contains a prose keyword stays
unresolvable. Examples are the industry label "Technology, Information and Internet"
(`technology`), "IT Services and IT Consulting" (`consulting`) and the seniority label
"Owner / Partner" (`owner`). Closing this needs a phrase-exclusion step in a later classifier,
not a keyword. Until then the Strategy prompt must avoid these labels in scored criteria. Such
labels can still be enforced as Filters.

## Criterion phrasings the Strategy prompt must produce

Each phrasing below is verified under v3 by the domain test and the pgTAP parity vectors
(`packages/domain/test/strategy-criterion-evidence.test.ts`,
`supabase/tests/72_candidate_evidence_classifier_v3.test.sql`). The rules:

- One structured fact per criterion.
- The label and description use only the structured vocabulary.
- No prose keyword appears anywhere in the criterion text. Examples: build, own, production,
  experience with, skills, infrastructure, scale, technology, consulting.
- Prose criteria stay separate criteria, so Person Enrich can resolve them at stage 2.

| Intent                                | Label                                | Description                                                                                 | v3 kinds             | Resolves from (snapshot schema 2 fields)                                                                         |
| ------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Location boundary                     | New York City metro location         | Currently located in the New York City metro area: New York, New Jersey or Connecticut.     | location             | `basic_profile.location_raw`, `location_city`, `location_region`, `location_country`                             |
| Location or relocation                | New York City location or relocation | Currently located in the New York City metro area, or willing to relocate to New York City. | location, relocation | the location fields above; the relocation alternative is never refuted on Search, so it stays matched or unknown |
| Current seniority level               | Senior individual contributor level  | Current seniority level is Senior, Staff or Principal individual contributor.               | seniority, title     | `employment.current.N.seniority_level`, `employment.current.N.title`, `basic_profile.normalized_title`           |
| Current title family                  | Software engineer title              | Current job title is a software, backend, platform or data engineer title.                  | title                | `employment.current.N.title`, `basic_profile.normalized_title`                                                   |
| Job function                          | Engineering job function             | Current job function is Engineering.                                                        | title                | `employment.current.N.function_category`                                                                         |
| Company headcount                     | Company headcount 11 to 500          | Current employer headcount is between 11 and 500 employees.                                 | company_size         | `employment.current.N.company_headcount`, `employment.current.N.company_headcount_range`                         |
| Company status                        | Operating employer                   | Current employer company status is operating, not acquired or shut down.                    | company_status       | `employment.current.N.company_status`                                                                            |
| Current-role tenure                   | Time in current role                 | At least 12 months in the current role.                                                     | tenure               | `basic_profile.derived_current_tenure_months`, `employment.current.N.start_date`                                 |
| Company tenure                        | Company tenure                       | Company tenure at the current employer is at least 24 months.                               | tenure               | `basic_profile.derived_company_tenure_months`, `employment.current.N.years_at_company_raw`                       |
| Years of experience                   | Professional experience              | At least 5 years of professional experience.                                                | tenure               | `employment.current.N.start_date` and `employment.past.N.start_date`/`end_date` across the retained roles        |
| Industry                              | Software industry                    | Current employer industry is Software Development.                                          | industry             | `employment.current.N.industries`                                                                                |
| Frontend-only penalty (on titles)     | Frontend-only titles                 | Every job title is a frontend or UI engineer title with no backend engineer title.          | title                | `employment.current.N.title`, `employment.past.N.title`                                                          |
| People-management penalty (on titles) | People management title              | Current title is Engineering Manager, Director, VP or Head of Engineering.                  | title                | `employment.current.N.title`, `employment.current.N.seniority_level`                                             |

For String AI, `nyc_office_participation` becomes the location-boundary row. The IC half of
`hands_on_ic_judgment` becomes the seniority row. The small-team half of
`broad_small_team_ownership` becomes the headcount row. `frontend_without_backend` gains the
title-based penalty. The prose halves stay as their own criteria.

No Strategy prompt row was added. This list is input for the next one.
